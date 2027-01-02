import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import HairlineEmptyState from './HairlineEmptyState';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  serverTimestamp
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, fileToDataUrl } from '../firebase';
import {
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  FileText,
  Printer,
  Search,
  Filter,
  PlusCircle,
  Wallet,
  Landmark,
  Coins,
  Building2,
  Users,
  ArrowDownLeft,
  ArrowUpRight,
  Layers,
  CheckSquare,
  Square,
  X,
  Paperclip,
  Trash2,
  ShieldCheck,
  Sparkles,
  History,
  Info,
  Lock,
  ArrowRightLeft,
  Vault,
  ChevronUp,
  ChevronDown
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import AdaptiveSelect from './banks/AdaptiveSelect';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import WhtNotePrintSlip from './WhtNotePrintSlip';
import SupplierPaymentPrintSlip from './SupplierPaymentPrintSlip';
import ConsolidatedGrnPaymentPrintSlip from './ConsolidatedGrnPaymentPrintSlip';
import AttachmentViewerModal from './AttachmentViewerModal';
import { partitionRecordAttachments } from '../utils/printedReceiptArchiveHelpers';
import FolderTabs from './FolderTabs';
import CashVoucherModal from './CashVoucherModal';
import ClientReceivablesSubTab from './ClientReceivablesSubTab';
import SupplierPaymentsAllocationModal from './SupplierPaymentsAllocationModal';
import PeacockLoader from './PeacockLoader';
import RowActionMenu from './RowActionMenu';
import SplitUploadQrButton from './SplitUploadQrButton';
import { RowCommentButton, useRecordComments } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import { useNotification } from '../context/NotificationContext';
import { sortBankAccountsCurrentNonCpsFirst } from '../utils/bankEngine';
import { round2 } from '../utils/numberUtils';
import {
  computeSupplierPaymentPools,
  buildSupplierPaymentsFeed,
} from '../utils/duesSyncHelpers';

// Helper: Calculate Due Date from Source Date, Base Date Rule, and Grace Days
const computeDueDate = (sourceDateStr, baseDateType, graceDays) => {
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const rawStr = sourceDateStr ? String(sourceDateStr).slice(0, 10) : fallbackDate;
  const parts = rawStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return fallbackDate;

  let baseDate = new Date(parts[0], parts[1] - 1, parts[2]);
  if (baseDateType === 'end_of_month') {
    // Move to last calendar day of that month
    baseDate = new Date(parts[0], parts[1], 0);
  }
  const daysToAdd = Number(graceDays) || 0;
  baseDate.setDate(baseDate.getDate() + daysToAdd);

  const yyyy = baseDate.getFullYear();
  const mm = String(baseDate.getMonth() + 1).padStart(2, '0');
  const dd = String(baseDate.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export default function DuesTrackingMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showAlert, showToast } = useNotification();
  const { registerRowActions } = useRecordComments();

  const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
  const canSettleDues = isGeneralAdmin || (permissions?.actions?.canSettleDues !== false);
  const canGenerateWhtNote = isGeneralAdmin || (permissions?.actions?.canGenerateWhtNote !== false);
  const canViewPrices = isGeneralAdmin || (permissions?.sensitive?.canViewPrices !== false);
  const canViewTotals = isGeneralAdmin || (permissions?.sensitive?.canViewTotals !== false);

  const currentUserName = isAr
    ? (currentUser?.nameAr || currentUser?.name || 'المسؤول المالي')
    : (currentUser?.name || currentUser?.nameAr || 'Finance Officer');

  // Active Subtab: 'suppliers' | 'clients' & Level-2 View Mode ('subSubTab')
  const VALID_SUPPLIER_VIEWS = new Set(['tranches', 'all_payments']);
  const VALID_CLIENT_VIEWS = new Set(['invoices', 'clients_forecast', 'all_receipts']);

  const [activeSubTab, setActiveSubTab] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    if (pre?.subTab === 'clients' || pre?.subTab === 'suppliers') return pre.subTab;
    const hp = getScopedHashParams(['dues_tracking', 'dues']);
    const hashSub = hp.get('subTab');
    if (hashSub === 'clients' || hashSub === 'suppliers') return hashSub;
    const hashSubSub = hp.get('subSubTab') || hp.get('view') || '';
    return VALID_CLIENT_VIEWS.has(hashSubSub) ? 'clients' : 'suppliers';
  });

  const [supplierViewMode, setSupplierViewMode] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    const preSubSub = pre?.subSubTab || '';
    if (VALID_SUPPLIER_VIEWS.has(preSubSub)) return preSubSub;
    const hp = getScopedHashParams(['dues_tracking', 'dues']);
    const hashSubSub = hp.get('subSubTab') || hp.get('view') || '';
    return VALID_SUPPLIER_VIEWS.has(hashSubSub) ? hashSubSub : 'tranches';
  });

  const [clientViewMode, setClientViewMode] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    const preSubSub = pre?.subSubTab || '';
    if (VALID_CLIENT_VIEWS.has(preSubSub)) return preSubSub;
    const hp = getScopedHashParams(['dues_tracking', 'dues']);
    const hashSubSub = hp.get('subSubTab') || hp.get('view') || '';
    return VALID_CLIENT_VIEWS.has(hashSubSub) ? hashSubSub : 'invoices';
  });

  useEffect(() => {
    const activeSubSub = activeSubTab === 'clients' ? clientViewMode : supplierViewMode;
    syncTabHashParams(['dues_tracking', 'dues'], 'finance', (params) => {
      params.set('subTab', activeSubTab);
      params.set('subSubTab', activeSubSub);
      params.delete('view');
    });
  }, [activeSubTab, supplierViewMode, clientViewMode]);

  const [focusedClientTarget, setFocusedClientTarget] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    return pre?.clientId ? { clientId: pre.clientId, ts: Date.now() } : null;
  });

  // Live Firestore Data
  const [suppliers, setSuppliers] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [goodsReceipts, setGoodsReceipts] = useState([]);
  const [cashSafes, setCashSafes] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [bankConfig, setBankConfig] = useState(null);
  const [bankTransactions, setBankTransactions] = useState([]);
  const [cashTransactions, setCashTransactions] = useState([]);
  const [settlementsMap, setSettlementsMap] = useState({});
  const [paymentBatches, setPaymentBatches] = useState([]);
  const [whtNotesMap, setWhtNotesMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [onlyUnlinkedFeed, setOnlyUnlinkedFeed] = useState(false);
  const [cancellingPreparedId, setCancellingPreparedId] = useState('');
  const [isAllocModalOpen, setIsAllocModalOpen] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    return Boolean(pre?.subTab === 'suppliers' && pre?.openAllocModal);
  });
  const [allocInitialSupplierId, setAllocInitialSupplierId] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    return pre?.supplierId || '';
  });

  // Filters State
  const [selectedSupplierFilter, setSelectedSupplierFilter] = useState(() => {
    const pre = window.__appFocusDuesTracking;
    return pre?.subTab === 'suppliers' && pre?.supplierId ? pre.supplierId : '';
  });
  const [docTypeFilter, setDocTypeFilter] = useState('all'); // 'all' | 'receipt' | 'return' | 'po_advance'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'open' | 'overdue' | 'partially_closed' | 'closed'
  const [taxFilter, setTaxFilter] = useState('all'); // 'all' | 'taxable_wht' | 'non_taxable'
  const [dueDateFrom, setDueDateFrom] = useState('');
  const [dueDateTo, setDueDateTo] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);
  const [showPreparedDrawer, setShowPreparedDrawer] = useState(false);

  useRecordDeepLinkTarget({
    routeTabId: 'dues_tracking',
    extraIdParams: ['id'],
    loading,
    hasRecord: (id) => allDuesRecords.some((r) => r.id === id),
    onSubTabChange: (sub) => {
      if (sub === 'clients' || sub === 'suppliers') setActiveSubTab(sub);
    },
    onRevealRecord: (id) => {
      setActiveSubTab('suppliers');
      setSupplierViewMode('tranches');
      const hadFilters = Boolean(
        searchTerm.trim() ||
          selectedSupplierFilter ||
          docTypeFilter !== 'all' ||
          statusFilter !== 'all' ||
          taxFilter !== 'all' ||
          dueDateFrom ||
          dueDateTo
      );
      setSearchTerm('');
      setSelectedSupplierFilter('');
      setDocTypeFilter('all');
      setStatusFilter('all');
      setTaxFilter('all');
      setDueDateFrom('');
      setDueDateTo('');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار سجل الاستحقاق' : 'Filters cleared to show the target due record', 'info');
      }
    },
    onNotFound: (id) => {
      showToast?.(isAr ? `سجل الاستحقاق (${id}) غير موجود` : `Due record (${id}) was not found`, 'warning');
    },
  });

  // Table Row Multi-Select Checkboxes
  const [checkedRowIds, setCheckedRowIds] = useState([]);

  // Batch Payment Execution Modal State
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [modalSupplierId, setModalSupplierId] = useState('');
  const [modalSelectedIds, setModalSelectedIds] = useState([]);
  const [modalReleaseAmounts, setModalReleaseAmounts] = useState({});
  const [isRecordDropdownOpen, setIsRecordDropdownOpen] = useState(false);
  const [recordDropdownSearch, setRecordDropdownSearch] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState('transfer'); // 'cash' | 'transfer' | 'cheque'
  const [sourceSafeId, setSourceSafeId] = useState('');
  const [sourceBankId, setSourceBankId] = useState('');
  const [transferRefNumber, setTransferRefNumber] = useState('');
  const [chequeBookId, setChequeBookId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDueDate, setChequeDueDate] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentAttachment, setPaymentAttachment] = useState(null);
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [inlineClampWarning, setInlineClampWarning] = useState('');

  // Optional Cash Voucher Modal Link
  const [cashVoucherModalSafe, setCashVoucherModalSafe] = useState(null);
  const [cashVoucherModalContext, setCashVoucherModalContext] = useState({
    initialType: 'disbursement',
    initialClientId: '',
    clientsList: []
  });

  // WHT Certificate Print Modal State
  const [activeWhtSlip, setActiveWhtSlip] = useState(null);

  // Supplier Payment Acknowledgment Printout & Preview State
  const [activePaymentSlip, setActivePaymentSlip] = useState(null);
  const [activeConsolidatedGrnSlip, setActiveConsolidatedGrnSlip] = useState(null);
  const [previewAttachmentState, setPreviewAttachmentState] = useState({ att: null, recordAttachments: [] });
  const [pendingPrintRequest, setPendingPrintRequest] = useState(() => {
    const pre = typeof window !== 'undefined' ? window.__appFocusDuesTracking : null;
    if (pre?.printVoucher) {
      const req = { id: pre.printVoucher, src: pre.printSrc || '' };
      delete pre.printVoucher;
      delete pre.printSrc;
      return req;
    }
    const hp = getScopedHashParams(['dues_tracking', 'dues']);
    const pv = hp.get('printVoucher');
    return pv ? { id: pv, src: hp.get('printSrc') || '' } : null;
  });
  const [pendingConsolidatedRequest, setPendingConsolidatedRequest] = useState(() => {
    const pre = typeof window !== 'undefined' ? window.__appFocusDuesTracking : null;
    if (pre?.printConsolidatedGrn) {
      const req = { grnId: pre.printConsolidatedGrn, date: pre.printConsolidatedDate || '' };
      delete pre.printConsolidatedGrn;
      delete pre.printConsolidatedDate;
      return req;
    }
    const hp = getScopedHashParams(['dues_tracking', 'dues']);
    const grnId = hp.get('printConsolidatedGrn');
    return grnId ? { grnId, date: hp.get('printConsolidatedDate') || '' } : null;
  });

  // Payment History Drawer/Modal for a specific Tranche
  const [historyModalTranche, setHistoryModalTranche] = useState(null);

  // Subscribe to Firestore Collections
  useEffect(() => {
    const unsubSuppliers = onSnapshot(collection(db, 'suppliers'), (snap) => {
      setSuppliers(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubPos = onSnapshot(collection(db, 'purchase_orders'), (snap) => {
      setPurchaseOrders(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubGrns = onSnapshot(collection(db, 'goods_receipts'), (snap) => {
      setGoodsReceipts(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
      setLoading(false);
    });

    const unsubSafes = onSnapshot(collection(db, 'cash_safes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((s) => !s.isDeleted && s.isActive !== false);
      setCashSafes(list);
    });

    const unsubBanks = onSnapshot(collection(db, 'corporate_banks'), (snap) => {
      const list = snap.docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((b) => !b.isDeleted && b.isActive !== false && b.status !== 'inactive');
      setBankAccounts(sortBankAccountsCurrentNonCpsFirst(list));
    });

    const unsubBankConfig = onSnapshot(doc(db, 'system_config', 'bank_configuration'), (snap) => {
      setBankConfig(snap.exists() ? snap.data() : null);
    });

    const unsubBankTxs = onSnapshot(collection(db, 'bank_transactions'), (snap) => {
      setBankTransactions(snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((t) => !t.isDeleted));
    });

    const unsubCashTxs = onSnapshot(collection(db, 'cash_transactions'), (snap) => {
      setCashTransactions(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubSettlements = onSnapshot(collection(db, 'dues_settlements'), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = { ...d.data(), id: d.id };
      });
      setSettlementsMap(map);
    });

    const unsubBatches = onSnapshot(collection(db, 'dues_batches'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      setPaymentBatches(list);
    });

    const unsubWht = onSnapshot(collection(db, 'wht_notes'), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = { ...d.data(), id: d.id };
      });
      setWhtNotesMap(map);
    });

    const handleFocusEvent = (evt) => {
      const d = evt?.detail || {};
      if (d.subTab === 'clients' || d.subTab === 'suppliers') {
        setActiveSubTab(d.subTab);
      }
      if (d.subSubTab) {
        if (VALID_CLIENT_VIEWS.has(d.subSubTab)) {
          setActiveSubTab('clients');
          setClientViewMode(d.subSubTab);
        } else if (VALID_SUPPLIER_VIEWS.has(d.subSubTab)) {
          setActiveSubTab('suppliers');
          setSupplierViewMode(d.subSubTab);
        }
      }
      if (d.clientId) {
        setActiveSubTab('clients');
        setFocusedClientTarget({ clientId: d.clientId, ts: Date.now() });
      }
      if (d.supplierId) {
        setActiveSubTab('suppliers');
        setSelectedSupplierFilter(d.supplierId);
        if (d.openAllocModal) {
          setAllocInitialSupplierId(d.supplierId);
          setIsAllocModalOpen(true);
        }
      }
      if (d.printVoucher) {
        setActiveSubTab('suppliers');
        setPendingPrintRequest({ id: d.printVoucher, src: d.printSrc || '' });
      }
      if (d.printConsolidatedGrn) {
        setActiveSubTab('suppliers');
        setPendingConsolidatedRequest({
          grnId: d.printConsolidatedGrn,
          date: d.printConsolidatedDate || '',
        });
      }
    };
    window.addEventListener('app_focus_dues_tracking', handleFocusEvent);

    return () => {
      window.removeEventListener('app_focus_dues_tracking', handleFocusEvent);
      unsubSuppliers();
      unsubPos();
      unsubGrns();
      unsubSafes();
      unsubBanks();
      unsubBankConfig();
      unsubBankTxs();
      unsubCashTxs();
      unsubSettlements();
      unsubBatches();
      unsubWht();
    };
  }, []);

  const suppliersById = useMemo(() => {
    const map = {};
    suppliers.forEach((s) => {
      map[s.id] = s;
    });
    return map;
  }, [suppliers]);

  // Deep-link auto-open for Supplier Payment Voucher Printout (from Mobile QR Scan)
  useEffect(() => {
    if (!pendingPrintRequest?.id) return undefined;
    const targetId = String(pendingPrintRequest.id).trim();
    const src = String(pendingPrintRequest.src || '').trim();

    const openWithBankTx = (bTx, linkedBatch = null) => {
      setActiveSubTab('suppliers');
      setActivePaymentSlip({
        voucherTarget: {
          sourceType: 'bank_tx',
          sourceId: bTx.id,
          bankTxId: bTx.id,
          duesBatchId: bTx.duesBatchId || linkedBatch?.id || '',
          channel: String(bTx.tranxType || '').includes('cheque')
            ? 'bank_cheque'
            : 'bank_transfer',
          tranxType: bTx.tranxType || '',
          amount: Math.max(Number(bTx.credit) || 0, Number(bTx.debit) || 0),
          currency: bTx.currency || 'EGP',
          paymentDate: bTx.postingDate || '',
          dueDate: bTx.chequeDueDate || bTx.expectedValueDate || '',
          refNumber: bTx.chequeSerial || bTx.refNumber || '',
          accountLabel: bTx.bankAccountNameAr || bTx.bankAccountId || '',
          supplierId: bTx.partnerId || '',
          supplierName: bTx.partnerName || '',
          notes: bTx.description || '',
          attachments: bTx.attachments || [],
          allocatedItems: bTx.duesItems || linkedBatch?.allocatedItems || [],
        },
        supplier: suppliersById[bTx.partnerId] || null,
      });
      setPendingPrintRequest(null);
    };

    const openWithCashTx = (cTx, linkedBatch = null) => {
      setActiveSubTab('suppliers');
      setActivePaymentSlip({
        voucherTarget: {
          sourceType: 'cash_voucher',
          sourceId: cTx.id,
          bankTxId: '',
          cashTxId: cTx.id,
          duesBatchId: cTx.duesBatchId || linkedBatch?.id || '',
          channel: 'cash_voucher',
          amount: Number(cTx.amount || 0),
          currency: cTx.currency || 'EGP',
          paymentDate: cTx.date || '',
          dueDate: '',
          refNumber: cTx.refNumber || cTx.id || '',
          accountLabel: cTx.safeName || '',
          supplierId: cTx.partnerId || '',
          supplierName: cTx.partnerName || '',
          notes: cTx.notes || cTx.description || '',
          attachments: cTx.attachments || [],
          allocatedItems: linkedBatch?.allocatedItems || [],
        },
        supplier: suppliersById[cTx.partnerId] || null,
      });
      setPendingPrintRequest(null);
    };

    const openWithBatch = (b) => {
      setActiveSubTab('suppliers');
      setActivePaymentSlip({
        voucherTarget: {
          sourceType: b.linkedBankTxId ? 'bank_tx' : b.linkedCashTxId ? 'cash_voucher' : 'dues_batch',
          sourceId: b.linkedBankTxId || b.linkedCashTxId || b.id,
          bankTxId: b.linkedBankTxId || '',
          cashTxId: b.linkedCashTxId || '',
          duesBatchId: b.id,
          channel:
            b.paymentMethod === 'cheque'
              ? 'bank_cheque'
              : b.paymentMethod === 'cash'
              ? 'cash_voucher'
              : 'bank_transfer',
          amount: Number(b.netReleaseAmount || 0),
          paymentDate: b.paymentDate || '',
          dueDate: b.chequeDueDate || '',
          refNumber: b.chequeNumber || b.transferRefNumber || '',
          accountLabel: b.sourceLabel || '',
          supplierId: b.supplierId || '',
          supplierName: b.supplierName || '',
          notes: b.notes || '',
          allocatedItems: b.allocatedItems || [],
        },
        supplier: suppliersById[b.supplierId] || null,
      });
      setPendingPrintRequest(null);
    };

    const matchedBank = bankTransactions.find((t) => t.id === targetId);
    const matchedCash = cashTransactions.find((c) => c.id === targetId);
    const matchedBatch = paymentBatches.find(
      (b) => b.id === targetId || b.linkedBankTxId === targetId || b.linkedCashTxId === targetId
    );

    if (src === 'bank_tx' && matchedBank) {
      openWithBankTx(matchedBank, matchedBatch || null);
      return undefined;
    }
    if ((src === 'cash_voucher' || src === 'cash_tx') && matchedCash) {
      openWithCashTx(matchedCash, matchedBatch || null);
      return undefined;
    }
    if (matchedBank) {
      openWithBankTx(matchedBank, matchedBatch || null);
      return undefined;
    }
    if (matchedCash) {
      openWithCashTx(matchedCash, matchedBatch || null);
      return undefined;
    }
    if (matchedBatch) {
      openWithBatch(matchedBatch);
      return undefined;
    }

    if (loading) return undefined;
    const timer = setTimeout(() => {
      const inferredBankId = src === 'bank_tx' || targetId.startsWith('BNK-') ? targetId : '';
      const inferredCashId = src === 'cash_voucher' || src === 'cash_tx' || targetId.startsWith('CSH-') || targetId.startsWith('VCH-') ? targetId : '';
      const inferredBatchId = !inferredBankId && !inferredCashId ? targetId : '';
      setActiveSubTab('suppliers');
      setActivePaymentSlip({
        voucherTarget: {
          sourceType: src || (inferredBankId ? 'bank_tx' : inferredCashId ? 'cash_voucher' : 'dues_batch'),
          sourceId: targetId,
          bankTxId: inferredBankId,
          cashTxId: inferredCashId,
          duesBatchId: inferredBatchId,
          channel: inferredCashId ? 'cash_voucher' : 'bank_transfer',
        },
        supplier: null,
      });
      setPendingPrintRequest(null);
    }, 600);
    return () => clearTimeout(timer);
  }, [pendingPrintRequest, bankTransactions, cashTransactions, paymentBatches, suppliersById, loading]);

  // Core Tranche Allocation & Anti-Repayment Engine
  const allDuesRecords = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const records = [];

    // 1. Group active approved GRNs by poId to know how much has been delivered per PO
    const activeGrns = goodsReceipts.filter(
      (g) =>
        g.status !== 'cancelled' &&
        g.status !== 'reversed' &&
        g.status !== 'draft' &&
        !g.isReversed
    );

    const grnsByPoId = {};
    activeGrns.forEach((g) => {
      if (g.docType !== 'return' && g.poId) {
        if (!grnsByPoId[g.poId]) grnsByPoId[g.poId] = [];
        grnsByPoId[g.poId].push(g);
      }
    });

    // Helper to compute financials for a GRN/RTN or PO
    const computeDocFinancials = (docObj, supplier) => {
      if (docObj.financials && typeof docObj.financials.netPayable === 'number') {
        return {
          subtotal: round2(docObj.financials.subtotal || 0),
          totalVat: round2(docObj.financials.totalVat || 0),
          totalWht: round2(docObj.financials.totalWht || 0),
          netPayable: round2(docObj.financials.netPayable || 0)
        };
      }
      const isTax = Boolean(docObj.isTaxOfficial);
      const whtComp = docObj.whtComplianceSnapshot || supplier?.whtCompliance || 'credit_notes';
      let subtotal = 0;
      let totalVat = 0;
      let totalWht = 0;

      (docObj.lines || []).forEach((line) => {
        const qty = Number(line.receivedSmallUnits ?? line.qty) || 0;
        const price = Number(line.unitPrice) || 0;
        if (qty > 0 && price > 0) {
          const lineSub = qty * price;
          const vatRate = isTax ? (Number(line.vatPercent ?? 14) / 100) : 0;
          const whtRate = isTax && whtComp !== 'advance_payment' ? (Number(line.whtPercent ?? 1) / 100) : 0;
          subtotal += lineSub;
          totalVat += lineSub * vatRate;
          totalWht += lineSub * whtRate;
        }
      });

      const netPayable = subtotal + totalVat - totalWht;
      return {
        subtotal: round2(subtotal),
        totalVat: round2(totalVat),
        totalWht: round2(totalWht),
        netPayable: round2(netPayable)
      };
    };

    // Track paid PO Advance pool per poId so incoming GRNs immediately deduct paid PO advances
    const paidPoAdvancePoolByPoId = {};

    // 2. Process Approved / Partially Delivered POs for Advance Payment records
    purchaseOrders.forEach((po) => {
      if (po.status !== 'approved' && po.status !== 'partially_delivered' && po.status !== 'delivered') return;
      const supplier = suppliersById[po.supplierId] || null;
      const terms = po.paymentTermsSnapshot || supplier?.paymentTerms || {
        tranchesCount: 1,
        tranches: [{ percent: 100, days: 0, baseDate: 'delivery_date' }]
      };
      const fin = computeDocFinancials(po, supplier);
      if (fin.netPayable <= 0) return;

      const advTrancheId = `${po.id}-ADV`;
      const existingAdvSettlement = settlementsMap[advTrancheId];
      const paidOnPoAdv = round2(existingAdvSettlement?.paidAmount || 0);

      if (paidOnPoAdv > 0) {
        paidPoAdvancePoolByPoId[po.id] = paidOnPoAdv;
      }

      // Check scheduled advance % in payment terms
      const advanceTranches = (terms.tranches || []).filter((t) => t.baseDate === 'advance_payment');
      const scheduledAdvPercent = advanceTranches.reduce((s, t) => s + (Number(t.percent) || 0), 0);
      const advGraceDays = advanceTranches[0]?.days || 0;

      // Calculate how much of this PO has already been received via GRNs
      const linkedGrns = grnsByPoId[po.id] || [];
      const totalReceivedNet = round2(
        linkedGrns.reduce((sum, g) => sum + computeDocFinancials(g, supplier).netPayable, 0)
      );
      const unreceivedPoNet = Math.max(0, round2(fin.netPayable - totalReceivedNet));
      const isFullyReceived = po.status === 'delivered' || unreceivedPoNet <= 0.01;

      // Anti-Repayment Absorption Rule:
      // Any unpaid portion of PO Advance is only open against the unreceived portion of the PO.
      // Once GRNs arrive, unpaid PO advance is absorbed into the GRN tranches so it is never open twice.
      const baseScheduledAdvAmount =
        scheduledAdvPercent > 0
          ? round2(fin.netPayable * (scheduledAdvPercent / 100))
          : round2(fin.netPayable);

      // Cap unpaid PO advance by unreceived PO value so delivered value is never open on both PO and GRN
      const effectiveOriginalDue = isFullyReceived
        ? paidOnPoAdv
        : scheduledAdvPercent > 0
        ? Math.max(paidOnPoAdv, round2(unreceivedPoNet * (scheduledAdvPercent / 100)))
        : Math.max(paidOnPoAdv, unreceivedPoNet);

      // Show PO Advance record if:
      // (a) Supplier/PO has a scheduled advance_payment tranche, OR
      // (b) An advance payment was already recorded on this PO, OR
      // (c) PO is approved & unreceived/partially-received (available for ad-hoc advance payment)
      if (effectiveOriginalDue <= 0.01 && paidOnPoAdv <= 0.01) return;

      const poDateStr =
        po.approvedAt?.slice(0, 10) ||
        (po.createdAt?.seconds
          ? new Date(po.createdAt.seconds * 1000).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10));

      const dueDate = computeDueDate(poDateStr, 'advance_payment', advGraceDays);
      const remainingAmount = Math.max(0, round2(effectiveOriginalDue - paidOnPoAdv));

      // Only display in main table by default if scheduledAdvPercent > 0 or paidOnPoAdv > 0,
      // while keeping ad-hoc POs available in the modal & when filtering by 'po_advance'
      const isAdHocUnpaidPo = scheduledAdvPercent === 0 && paidOnPoAdv === 0;

      let status = 'open';
      if (remainingAmount <= 0.01 && paidOnPoAdv > 0) {
        status = 'closed';
      } else if (paidOnPoAdv > 0 && remainingAmount > 0.01) {
        status = 'partially_closed';
      }

      records.push({
        id: advTrancheId,
        docId: po.id,
        docType: 'po_advance',
        isAdHocUnpaidPo,
        poId: po.id,
        supplierId: po.supplierId,
        supplierName: supplier?.name || po.supplierName || '—',
        trancheIndex: 1,
        tranchesCount: terms.tranchesCount || 1,
        percent: scheduledAdvPercent > 0 ? scheduledAdvPercent : 100,
        baseDateType: 'advance_payment',
        graceDays: advGraceDays,
        sourceDate: poDateStr,
        dueDate,
        isOverdue: status !== 'closed' && !isAdHocUnpaidPo && dueDate < todayStr,
        isTaxOfficial: Boolean(po.isTaxOfficial),
        invoiceNumber: '—',
        invoiceDate: poDateStr,
        docSubtotal: fin.subtotal,
        docTotalVat: fin.totalVat,
        docTotalWht: fin.totalWht,
        docNetPayable: fin.netPayable,
        originalDueAmount: effectiveOriginalDue,
        prePaidViaPoAdvanceAmount: 0,
        paidAmount: paidOnPoAdv,
        remainingAmount,
        status,
        paymentsHistory: existingAdvSettlement?.paymentsHistory || [],
        lastPaymentMethod: existingAdvSettlement?.lastPaymentMethod || '',
        lastPaymentSource: existingAdvSettlement?.lastPaymentSource || '',
        lastPaymentDate: existingAdvSettlement?.lastPaymentDate || '',
        absorbedIntoGrns: isFullyReceived && baseScheduledAdvAmount > paidOnPoAdv
      });
    });

    // 3. Process Approved GRNs (+) and Independent RTNs (-)
    // Sort chronologically by receiptDate so earlier GRNs on the same PO consume the PO Advance pool first
    const sortedGrns = [...activeGrns].sort((a, b) =>
      String(a.receiptDate || '').localeCompare(String(b.receiptDate || ''))
    );

    sortedGrns.forEach((grn) => {
      const isReturn = grn.docType === 'return';
      const sign = isReturn ? -1 : 1;
      const supplier = suppliersById[grn.supplierId] || null;
      const terms = grn.paymentTermsSnapshot || supplier?.paymentTerms || {
        tranchesCount: 1,
        tranches: [{ percent: 100, days: 0, baseDate: 'delivery_date' }]
      };
      const tranchesList =
        Array.isArray(terms.tranches) && terms.tranches.length > 0
          ? terms.tranches
          : [{ percent: 100, days: 0, baseDate: 'delivery_date' }];

      const fin = computeDocFinancials(grn, supplier);
      const signedNetPayable = round2(sign * fin.netPayable);
      if (Math.abs(signedNetPayable) <= 0.009) return;

      const sourceDate =
        grn.receiptDate ||
        (grn.createdAt?.seconds
          ? new Date(grn.createdAt.seconds * 1000).toISOString().slice(0, 10)
          : todayStr);

      let allocatedSoFar = 0;

      tranchesList.forEach((tranche, idx) => {
        const isLast = idx === tranchesList.length - 1;
        const pct = Number(tranche.percent) || 0;
        const rawTrancheAmount = isLast
          ? round2(signedNetPayable - allocatedSoFar)
          : round2(signedNetPayable * (pct / 100));
        allocatedSoFar = round2(allocatedSoFar + rawTrancheAmount);

        const trancheId = `${grn.id}-T${idx + 1}`;
        const explicitObDue =
          grn.isOpeningBalance && (grn.explicitDueDate || grn.dueDate)
            ? String(grn.explicitDueDate || grn.dueDate).slice(0, 10)
            : '';
        const dueDate = explicitObDue || computeDueDate(sourceDate, tranche.baseDate, tranche.days);
        const settlement = settlementsMap[trancheId];
        const directPaidAmount = round2(settlement?.paidAmount || 0);

        // Immediate Anti-Repayment Deduction from Paid PO Advance Pool (for positive GRNs linked to a PO)
        let prePaidViaPoAdv = 0;
        if (!isReturn && grn.poId && (paidPoAdvancePoolByPoId[grn.poId] || 0) > 0) {
          const availableAdv = paidPoAdvancePoolByPoId[grn.poId];
          const maxCoverable = Math.max(0, round2(rawTrancheAmount - directPaidAmount));
          prePaidViaPoAdv = round2(Math.min(availableAdv, maxCoverable));
          paidPoAdvancePoolByPoId[grn.poId] = round2(availableAdv - prePaidViaPoAdv);
        }

        const totalSettledAmount = round2(directPaidAmount + prePaidViaPoAdv);
        const remainingAmount = isReturn
          ? Math.min(0, round2(rawTrancheAmount - directPaidAmount)) // negative remaining for RTN
          : Math.max(0, round2(rawTrancheAmount - totalSettledAmount));

        let status = 'open';
        if (Math.abs(remainingAmount) <= 0.009) {
          status = 'closed';
        } else if (Math.abs(totalSettledAmount) > 0.009) {
          status = 'partially_closed';
        }

        const invoiceOrCreditNo = isReturn
          ? grn.creditNoteNumber || ''
          : grn.taxInvoiceNumber || '';
        const invoiceOrCreditDate = isReturn
          ? grn.creditNoteDate || sourceDate
          : grn.taxInvoiceDate || sourceDate;

        const whtComp = grn.whtComplianceSnapshot || supplier?.whtCompliance || 'credit_notes';
        const isWhtApplicable =
          Boolean(grn.isTaxOfficial) && whtComp === 'credit_notes' && fin.totalWht > 0;

        records.push({
          id: trancheId,
          docId: grn.id,
          docType: isReturn ? 'return' : grn.docType === 'opening_balance_bill' ? 'opening_balance_bill' : 'receipt',
          isOpeningBalance: Boolean(grn.isOpeningBalance),
          isAdHocUnpaidPo: false,
          poId: grn.poId || '',
          supplierId: grn.supplierId,
          supplierName: supplier?.name || grn.supplierName || '—',
          trancheIndex: idx + 1,
          tranchesCount: tranchesList.length,
          percent: pct,
          baseDateType: tranche.baseDate || 'delivery_date',
          graceDays: Number(tranche.days) || 0,
          sourceDate,
          dueDate,
          isOverdue: status !== 'closed' && !isReturn && dueDate < todayStr,
          isTaxOfficial: Boolean(grn.isTaxOfficial),
          isWhtApplicable,
          invoiceNumber: invoiceOrCreditNo,
          invoiceDate: invoiceOrCreditDate,
          supplierDeliveryNote: grn.supplierDeliveryNote || '',
          docSubtotal: round2(sign * fin.subtotal),
          docTotalVat: round2(sign * fin.totalVat),
          docTotalWht: round2(sign * fin.totalWht),
          docNetPayable: signedNetPayable,
          trancheWhtShare: round2(sign * fin.totalWht * (pct / 100)),
          originalDueAmount: rawTrancheAmount,
          prePaidViaPoAdvanceAmount: prePaidViaPoAdv,
          paidAmount: totalSettledAmount,
          directPaidAmount,
          remainingAmount,
          status,
          paymentsHistory: settlement?.paymentsHistory || [],
          lastPaymentMethod:
            settlement?.lastPaymentMethod ||
            (prePaidViaPoAdv > 0 ? 'po_advance_auto' : ''),
          lastPaymentSource:
            settlement?.lastPaymentSource ||
            (prePaidViaPoAdv > 0 ? `${isAr ? 'خصم تلقائي من دفعة مقدمة لأمر الشراء' : 'Auto-deducted from PO Advance'} (${grn.poId})` : ''),
          lastPaymentDate: settlement?.lastPaymentDate || ''
        });
      });
    });

    // Sort chronologically by dueDate ascending
    records.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
    return records;
  }, [goodsReceipts, purchaseOrders, suppliersById, settlementsMap, isAr]);

  // Build & open Consolidated GRN Payment Voucher strictly grouped by paymentDate
  const openConsolidatedGrnVoucherById = (grnId, initialDate = '') => {
    const grnTranches = allDuesRecords.filter((r) => r.docId === grnId);
    if (grnTranches.length === 0) return false;
    const primaryRec = grnTranches[0];
    const byBatch = new Map();

    grnTranches.forEach((tr) => {
      (tr.paymentsHistory || []).forEach((p) => {
        if (p.reversed) return;
        const batchId = p.batchId || `${p.paymentDate || 'nodate'}_${p.linkedBankTxId || p.linkedCashVoucherId || Math.random()}`;
        const existing = byBatch.get(batchId);
        if (existing) {
          existing.amount = round2(existing.amount + (Number(p.amount) || 0));
          return;
        }
        const batchDoc = paymentBatches.find((b) => b.id === p.batchId);
        const bankTxId = p.linkedBankTxId || batchDoc?.linkedBankTxId || '';
        const cashVoucherId = p.linkedCashVoucherId || batchDoc?.linkedCashVoucherId || '';
        const bankDoc = bankTxId ? bankTransactions.find((b) => b.id === bankTxId) : null;
        const cashDoc = cashVoucherId ? cashTransactions.find((c) => c.id === cashVoucherId) : null;
        const bankObj = bankDoc?.bankId
          ? bankAccounts.find((b) => b.id === bankDoc.bankId)
          : batchDoc?.sourceBankId
          ? bankAccounts.find((b) => b.id === batchDoc.sourceBankId)
          : null;
        const attachments = [
          ...(Array.isArray(bankDoc?.attachments) ? bankDoc.attachments : []),
          ...(Array.isArray(cashDoc?.attachments) ? cashDoc.attachments : []),
          ...(Array.isArray(batchDoc?.attachments) ? batchDoc.attachments : []),
        ];
        const chequeAtt = attachments.find(
          (a) =>
            a?.kind === 'cheque_copy' ||
            (String(a?.fileType || a?.type || '').startsWith('image/') && !String(a?.kind || '').startsWith('recipient_id'))
        );
        const chequeImageUrl = chequeAtt?.dataUrl || chequeAtt?.url || '';
        const isCheque =
          Boolean(bankDoc?.chequeSerial || batchDoc?.chequeNumber) ||
          bankDoc?.tranxType === 'cheque_out' ||
          p.method === 'cheque' ||
          batchDoc?.paymentMethod === 'cheque';
        const paymentDate = String(p.paymentDate || batchDoc?.paymentDate || '').trim() || '—';

        byBatch.set(batchId, {
          paymentKey: batchId,
          batchId: p.batchId || '',
          bankTxId,
          cashVoucherId,
          paymentDate,
          sourceLabel: p.sourceLabel || batchDoc?.sourceLabel || '',
          bankName: bankObj?.nameAr || bankObj?.bankNameAr || bankDoc?.bankName || p.sourceLabel || '',
          isCheque,
          chequeSerial: bankDoc?.chequeSerial || batchDoc?.chequeNumber || '',
          chequeDueDate: bankDoc?.chequeDueDate || batchDoc?.chequeDueDate || '',
          amount: round2(Number(p.amount) || 0),
          attachments,
          chequeImageUrl,
        });
      });
    });

    const groupsMap = new Map();
    byBatch.forEach((entry) => {
      if (!groupsMap.has(entry.paymentDate)) {
        groupsMap.set(entry.paymentDate, []);
      }
      groupsMap.get(entry.paymentDate).push(entry);
    });

    const dateGroups = Array.from(groupsMap.entries())
      .map(([paymentDate, payments]) => ({
        paymentDate,
        payments: payments.sort((a, b) =>
          String(a.chequeDueDate || a.batchId).localeCompare(String(b.chequeDueDate || b.batchId))
        ),
      }))
      .sort((a, b) => String(b.paymentDate).localeCompare(String(a.paymentDate)));

    if (dateGroups.length === 0) return false;

    const grnTotalAmount = round2(grnTranches.reduce((s, r) => s + (Number(r.originalDueAmount) || 0), 0));
    const grnRemainingAmount = round2(grnTranches.reduce((s, r) => s + (Number(r.remainingAmount) || 0), 0));

    setActiveConsolidatedGrnSlip({
      grnId: primaryRec.docId,
      invoiceNumber: primaryRec.invoiceNumber || '',
      supplier: suppliersById[primaryRec.supplierId] || { id: primaryRec.supplierId, name: primaryRec.supplierName },
      grnTotalAmount,
      grnRemainingAmount,
      dateGroups,
      initialDate: initialDate || '',
    });
    return true;
  };

  const handleOpenConsolidatedGrnVoucher = (rec) => {
    openConsolidatedGrnVoucherById(rec.docId, '');
  };

  // Deep-link auto-open for Consolidated GRN Payment Voucher (from Mobile QR Scan)
  useEffect(() => {
    if (!pendingConsolidatedRequest?.grnId) return undefined;
    const { grnId, date } = pendingConsolidatedRequest;
    const opened = openConsolidatedGrnVoucherById(grnId, date);
    if (opened) {
      setActiveSubTab('suppliers');
      setPendingConsolidatedRequest(null);
      return undefined;
    }
    if (loading) return undefined;
    // Wait briefly in case settlements/batches snapshots are still arriving
    const timer = setTimeout(() => {
      const retryOpened = openConsolidatedGrnVoucherById(grnId, date);
      if (retryOpened) setActiveSubTab('suppliers');
      setPendingConsolidatedRequest(null);
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingConsolidatedRequest, allDuesRecords, paymentBatches, bankTransactions, cashTransactions, bankAccounts, suppliersById, loading]);

  // Visible Table Records (Applying Filters)
  const filteredRecords = useMemo(() => {
    return allDuesRecords.filter((r) => {
      // Hide unscheduled ad-hoc unpaid POs from main list unless user filters by 'po_advance'
      if (r.isAdHocUnpaidPo && docTypeFilter !== 'po_advance') return false;

      if (selectedSupplierFilter && r.supplierId !== selectedSupplierFilter) return false;
      if (docTypeFilter !== 'all' && r.docType !== docTypeFilter) return false;

      if (statusFilter === 'overdue') {
        if (!r.isOverdue) return false;
      } else if (statusFilter !== 'all' && r.status !== statusFilter) {
        return false;
      }

      if (taxFilter === 'taxable_wht' && !r.isWhtApplicable) return false;
      if (taxFilter === 'non_taxable' && r.isTaxOfficial) return false;

      if (dueDateFrom && r.dueDate < dueDateFrom) return false;
      if (dueDateTo && r.dueDate > dueDateTo) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const matchDoc = r.docId?.toLowerCase().includes(q);
        const matchPo = r.poId?.toLowerCase().includes(q);
        const matchSup = r.supplierName?.toLowerCase().includes(q);
        const matchInv = r.invoiceNumber?.toLowerCase().includes(q);
        const matchWht = whtNotesMap[r.docId]?.serialNumber?.toLowerCase().includes(q);
        if (!matchDoc && !matchPo && !matchSup && !matchInv && !matchWht) return false;
      }

      return true;
    });
  }, [
    allDuesRecords,
    selectedSupplierFilter,
    docTypeFilter,
    statusFilter,
    taxFilter,
    dueDateFrom,
    dueDateTo,
    searchTerm,
    whtNotesMap
  ]);

  const supplierPaymentPools = useMemo(
    () =>
      computeSupplierPaymentPools({
        bankTransactions,
        cashTransactions,
        suppliers,
      }),
    [bankTransactions, cashTransactions, suppliers]
  );

  const supplierPaymentsFeed = useMemo(() => {
    const all = buildSupplierPaymentsFeed({
      bankTransactions,
      cashTransactions,
      suppliers,
    });
    const q = searchTerm.trim().toLowerCase();
    return all.filter((row) => {
      if (selectedSupplierFilter && row.supplierId !== selectedSupplierFilter) return false;
      if (onlyUnlinkedFeed && row.allocationState === 'allocated') return false;
      if (dueDateFrom && row.date < dueDateFrom) return false;
      if (dueDateTo && row.date > dueDateTo) return false;
      if (q) {
        const hay = `${row.sourceId} ${row.ref} ${row.supplierName} ${row.accountLabel} ${row.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bankTransactions, cashTransactions, suppliers, selectedSupplierFilter, onlyUnlinkedFeed, dueDateFrom, dueDateTo, searchTerm]);

  const preparedSupplierVouchers = useMemo(
    () =>
      (paymentBatches || []).filter(
        (b) =>
          b.executionStatus === 'prepared_for_treasury' &&
          b.voucherKind !== 'client_collection' &&
          (!selectedSupplierFilter || b.supplierId === selectedSupplierFilter)
      ),
    [paymentBatches, selectedSupplierFilter]
  );

  const handleCancelPreparedVoucher = async (batch) => {
    setCancellingPreparedId(batch.id);
    try {
      const fn = httpsCallable(functions, 'financeCancelPreparedDuesVoucher');
      await fn({ batchId: batch.id, currentUser });
      toast.success(
        isAr ? `تم إلغاء الإذن المُجهز (${batch.id}) بنجاح.` : `Prepared voucher ${batch.id} cancelled.`
      );
    } catch (err) {
      showAlert(
        isAr ? 'خطأ' : 'Error',
        err?.message || (isAr ? 'تعذر إلغاء الإذن المُجهز.' : 'Failed to cancel prepared voucher.')
      );
    } finally {
      setCancellingPreparedId('');
    }
  };

  // KPI Metrics for Suppliers Subtab
  const kpiStats = useMemo(() => {
    let totalOpenPayables = 0;
    let totalOverdue = 0;
    let totalOpenReturns = 0;
    let partiallyClosedCount = 0;
    let totalPrePaidAdvances = 0;

    allDuesRecords.forEach((r) => {
      if (r.isAdHocUnpaidPo) return;
      if (r.docType === 'return') {
        if (r.status !== 'closed') {
          totalOpenReturns += Math.abs(r.remainingAmount);
        }
      } else {
        if (r.status !== 'closed') {
          totalOpenPayables += r.remainingAmount;
          if (r.isOverdue) totalOverdue += r.remainingAmount;
        }
        if (r.prePaidViaPoAdvanceAmount > 0) {
          totalPrePaidAdvances += r.prePaidViaPoAdvanceAmount;
        }
      }
      if (r.status === 'partially_closed') {
        partiallyClosedCount += 1;
      }
    });

    return {
      totalOpenPayables: round2(totalOpenPayables),
      totalOverdue: round2(totalOverdue),
      totalOpenReturns: round2(totalOpenReturns),
      netPayableAfterReturns: round2(totalOpenPayables - totalOpenReturns),
      partiallyClosedCount,
      totalPrePaidAdvances: round2(totalPrePaidAdvances),
      issuedWhtCount: Object.keys(whtNotesMap).length
    };
  }, [allDuesRecords, whtNotesMap]);

  // Open Payment Execution Modal (Single Row, Multi-Checked Rows, or Top Header Button)
  const handleOpenPaymentModal = (preselectedRows = []) => {
    if (!canSettleDues) {
      showAlert(
        isAr ? 'صلاحية غير متوفرة' : 'Permission Denied',
        isAr ? 'ليس لديك صلاحية تسجيل أو تسوية دفعات الموردين.' : 'You do not have permission to settle supplier dues.'
      );
      return;
    }

    const openPreselected = preselectedRows.filter((r) => r.status !== 'closed');
    const initialSupId =
      openPreselected[0]?.supplierId ||
      selectedSupplierFilter ||
      suppliers[0]?.id ||
      '';

    const sameSupplierRows = openPreselected.filter((r) => r.supplierId === initialSupId);
    const initIds = sameSupplierRows.map((r) => r.id);
    const initAmounts = {};
    sameSupplierRows.forEach((r) => {
      initAmounts[r.id] = r.remainingAmount;
    });

    setModalSupplierId(initialSupId);
    setModalSelectedIds(initIds);
    setModalReleaseAmounts(initAmounts);
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentMethod('transfer');
    setSourceSafeId(cashSafes[0]?.id || '');
    setSourceBankId('');
    setTransferRefNumber('');
    setChequeBookId('');
    setChequeNumber('');
    const defaultDueDates = sameSupplierRows
      .map((r) => String(r?.dueDate || '').trim().slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    setChequeDueDate(defaultDueDates[0] || '');
    setPaymentNotes('');
    setPaymentAttachment(null);
    setInlineClampWarning('');
    setIsRecordDropdownOpen(false);
    setRecordDropdownSearch('');
    setIsPaymentModalOpen(true);
  };

  // Active Cheque Books & Unused Leaves for Selected Bank in Batch Modal
  const accountChequeBooks = useMemo(() => {
    return (bankConfig?.chequeBookRanges || []).filter(
      (b) => b.isActive !== false && b.accountId === sourceBankId
    );
  }, [bankConfig?.chequeBookRanges, sourceBankId]);

  const availableChequeLeaves = useMemo(() => {
    if (!chequeBookId) return [];
    const book = accountChequeBooks.find((b) => b.id === chequeBookId);
    if (!book) return [];
    const from = Number(book.fromSerial) || 0;
    const to = Number(book.toSerial) || 0;
    if (!from || to < from || to - from > 500) return [];
    const usedSet = new Set(
      (bankTransactions || [])
        .filter((t) => !t.isDeleted && t.status !== 'cancelled' && t.chequeSerial)
        .map((t) => String(t.chequeSerial).trim())
    );
    const leaves = [];
    for (let s = from; s <= to; s += 1) {
      const str = String(s);
      leaves.push({ serial: str, used: usedSet.has(str) });
    }
    return leaves;
  }, [chequeBookId, accountChequeBooks, bankTransactions]);

  // Eligible Unpaid / Incomplete Records for Modal Supplier
  const supplierOpenRecords = useMemo(() => {
    if (!modalSupplierId) return [];
    return allDuesRecords
      .filter((r) => r.supplierId === modalSupplierId && r.status !== 'closed' && Math.abs(r.remainingAmount) > 0.009)
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  }, [allDuesRecords, modalSupplierId]);

  // Selected Records inside Modal (Strictly Sorted Chronologically by Due Date)
  const modalChronologicalRows = useMemo(() => {
    const selectedSet = new Set(modalSelectedIds);
    return supplierOpenRecords
      .filter((r) => selectedSet.has(r.id))
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  }, [supplierOpenRecords, modalSelectedIds]);

  // Toggle Record Selection inside Modal Multi-Select Dropdown
  const handleToggleModalRecord = (record) => {
    setInlineClampWarning('');
    setModalSelectedIds((prev) => {
      const exists = prev.includes(record.id);
      if (exists) {
        const next = prev.filter((id) => id !== record.id);
        setModalReleaseAmounts((prevAmts) => {
          const copy = { ...prevAmts };
          delete copy[record.id];
          return copy;
        });
        return next;
      } else {
        setModalReleaseAmounts((prevAmts) => ({
          ...prevAmts,
          [record.id]: record.remainingAmount
        }));
        return [...prev, record.id];
      }
    });
  };

  // Handle per-row "Amount to be Released" input with Strict Overpayment Prevention
  const handleReleaseAmountChange = (record, rawValue) => {
    setInlineClampWarning('');
    if (rawValue === '' || rawValue === '-') {
      setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: rawValue }));
      return;
    }

    const numVal = Number(rawValue);
    if (isNaN(numVal)) return;

    if (record.docType === 'return') {
      // Negative RTN deduction record: must be between remainingAmount (e.g. -5000) and 0
      const absMax = Math.abs(record.remainingAmount);
      const absEntered = Math.abs(numVal);
      if (absEntered > absMax) {
        setInlineClampWarning(
          isAr
            ? `تم تقييد مبلغ خصم المرتجع (${record.id}) عند الحد الأقصى المتبقي (${absMax.toLocaleString()} ج.م).`
            : `Return deduction for ${record.id} clamped to maximum remaining (${absMax.toLocaleString()} EGP).`
        );
        setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: record.remainingAmount }));
        return;
      }
      setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: -absEntered }));
    } else {
      // Positive GRN or PO Advance record: Strictly prevent overpayment (> remainingAmount)
      const maxDue = record.remainingAmount;
      if (numVal > maxDue) {
        setInlineClampWarning(
          isAr
            ? `يُمنع تجاوز القيمة المستحقة! تم ضبط المبلغ للسجل (${record.id}) عند الحد الأقصى المتبقي (${maxDue.toLocaleString()} ج.م).`
            : `Overpayment is strictly prevented! Amount for (${record.id}) capped at remaining balance (${maxDue.toLocaleString()} EGP).`
        );
        setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: maxDue }));
        return;
      }
      if (numVal < 0) {
        setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: 0 }));
        return;
      }
      setModalReleaseAmounts((prev) => ({ ...prev, [record.id]: numVal }));
    }
  };

  // Computed Batch Summary inside Modal
  const modalBatchSummary = useMemo(() => {
    let totalPositiveRelease = 0;
    let totalReturnDeduction = 0;

    modalChronologicalRows.forEach((r) => {
      const val = Number(modalReleaseAmounts[r.id]) || 0;
      if (r.docType === 'return') {
        totalReturnDeduction += Math.abs(val);
      } else {
        totalPositiveRelease += Math.max(0, val);
      }
    });

    const netReleaseAmount = round2(totalPositiveRelease - totalReturnDeduction);
    return {
      totalPositiveRelease: round2(totalPositiveRelease),
      totalReturnDeduction: round2(totalReturnDeduction),
      netReleaseAmount
    };
  }, [modalChronologicalRows, modalReleaseAmounts]);

  // Save Batch Payment & Update Selected Tranche Records
  const handleConfirmBatchPayment = async (e) => {
    e.preventDefault();
    if (modalChronologicalRows.length === 0) {
      showAlert(
        isAr ? 'لم يتم اختيار سجلات' : 'No Records Selected',
        isAr ? 'يرجى اختيار سجل استحقاق واحد على الأقل للتسوية.' : 'Please select at least one due record to settle.'
      );
      return;
    }

    // Validate each row's release amount
    for (const row of modalChronologicalRows) {
      const releaseVal = Number(modalReleaseAmounts[row.id]);
      if (isNaN(releaseVal) || Math.abs(releaseVal) <= 0) {
        showAlert(
          isAr ? 'قيمة غير صالحة' : 'Invalid Amount',
          isAr
            ? `يرجى إدخال مبلغ صحيح أكبر من الصفر للسجل (${row.id}).`
            : `Please enter a valid non-zero amount for record (${row.id}).`
        );
        return;
      }
      if (row.docType !== 'return' && releaseVal > row.remainingAmount + 0.009) {
        showAlert(
          isAr ? 'تجاوز القيمة المستحقة غير مسموح' : 'Overpayment Prevented',
          isAr
            ? `المبلغ المدخل للسجل (${row.id}) يتجاوز الرصيد المتبقي (${row.remainingAmount.toLocaleString()} ج.م).`
            : `Amount for (${row.id}) exceeds remaining due (${row.remainingAmount.toLocaleString()} EGP).`
        );
        return;
      }
    }

    if (modalBatchSummary.netReleaseAmount < 0) {
      showAlert(
        isAr ? 'صافي الدفعة بالسالب' : 'Negative Net Payment',
        isAr
          ? 'إجمالي المرتجعات المخصومة أكبر من إجمالي الدفعات المختارة. يرجى اختيار استحقاقات إضافية أو تقليل المبلغ المخصوم من المرتجع.'
          : 'Total selected return deductions exceed selected positive dues. Please select additional positive dues or adjust the deducted return amount.'
      );
      return;
    }

    const isPreparedMode = paymentMethod === 'prepared';

    // Validate Payment Source (only when direct execution via Safe or Bank)
    let resolvedSourceLabel = '';
    if (isPreparedMode) {
      resolvedSourceLabel = isAr ? 'إذن سداد مُجهز (بانتظار الخزينة / البنك)' : 'Prepared Voucher (Pick Safe/Bank Later)';
    } else if (paymentMethod === 'cash') {
      const safeObj = cashSafes.find((s) => s.id === sourceSafeId);
      if (!safeObj) {
        showAlert(isAr ? 'اختر الخزينة' : 'Select Safe', isAr ? 'يرجى اختيار الخزينة النقدية.' : 'Please select a cash safe.');
        return;
      }
      resolvedSourceLabel = `${isAr ? safeObj.nameAr : (safeObj.nameEn || safeObj.nameAr)} (${safeObj.id})`;
    } else if (paymentMethod === 'transfer') {
      const bankObj = bankAccounts.find((b) => b.id === sourceBankId);
      if (!bankObj) {
        showAlert(isAr ? 'اختر الحساب البنكي' : 'Select Bank Account', isAr ? 'يرجى اختيار الحساب البنكي المحوّل منه.' : 'Please select the source bank account.');
        return;
      }
      const bankTitle = bankObj
        ? (isAr ? (bankObj.bankNameAr || bankObj.accountLabel || bankObj.bankNameEn) : (bankObj.accountLabel || bankObj.bankNameEn || bankObj.bankNameAr))
        : (isAr ? 'تحويل بنكي' : 'Bank Transfer');
      resolvedSourceLabel = bankObj
        ? `${bankTitle}${bankObj.accountNumber ? ` - ${bankObj.accountNumber}` : ''}${transferRefNumber ? ` [مستند: ${transferRefNumber}]` : ''}`
        : transferRefNumber || (isAr ? 'تحويل بنكي' : 'Bank Transfer');
    } else if (paymentMethod === 'cheque') {
      if (!chequeNumber.trim()) {
        showAlert(isAr ? 'رقم الشيك مطلوب' : 'Cheque Number Required', isAr ? 'يرجى إدخال رقم الشيك البنكي.' : 'Please enter the cheque number.');
        return;
      }
      const bankObj = bankAccounts.find((b) => b.id === sourceBankId);
      if (!bankObj) {
        showAlert(isAr ? 'اختر الحساب البنكي' : 'Select Bank Account', isAr ? 'يرجى اختيار الحساب البنكي الصادر عليه الشيك.' : 'Please select the bank account for this cheque.');
        return;
      }
      const bankTitle = bankObj
        ? (isAr ? (bankObj.bankNameAr || bankObj.accountLabel || bankObj.bankNameEn) : (bankObj.accountLabel || bankObj.bankNameEn || bankObj.bankNameAr))
        : (isAr ? 'بنك' : 'Bank');
      resolvedSourceLabel = `${bankTitle} - شيك رقم ${chequeNumber.trim()}${
        chequeDueDate ? ` (استحقاق: ${chequeDueDate})` : ''
      }`;
    }

    setIsSavingPayment(true);
    try {
      const supplierObj = suppliersById[modalSupplierId];
      const releaseDuesFn = httpsCallable(functions, 'financeReleaseDuesBatchPayment');
      const res = await releaseDuesFn({
        mode: isPreparedMode ? 'prepared_for_treasury' : 'direct',
        supplierId: modalSupplierId,
        supplierName: supplierObj?.name || modalChronologicalRows[0]?.supplierName || '',
        paymentDate,
        paymentMethod,
        sourceLabel: resolvedSourceLabel,
        sourceSafeId: !isPreparedMode && paymentMethod === 'cash' ? sourceSafeId : null,
        sourceBankId: !isPreparedMode && paymentMethod !== 'cash' ? sourceBankId : null,
        transferRefNumber: !isPreparedMode && paymentMethod === 'transfer' ? transferRefNumber : null,
        chequeNumber: !isPreparedMode && paymentMethod === 'cheque' ? chequeNumber : null,
        chequeBookId: !isPreparedMode && paymentMethod === 'cheque' ? chequeBookId : '',
        chequeDueDate: !isPreparedMode && paymentMethod === 'cheque' ? chequeDueDate : null,
        paymentNotes: paymentNotes || '',
        paymentAttachment: paymentAttachment || null,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
        items: modalChronologicalRows.map((row) => ({
          id: row.id,
          docId: row.docId,
          docType: row.docType,
          poId: row.poId || null,
          trancheIndex: row.trancheIndex,
          dueDate: row.dueDate || null,
          isTaxOfficial: Boolean(row.isTaxOfficial),
          originalDueAmount: row.originalDueAmount,
          prePaidViaPoAdvanceAmount: row.prePaidViaPoAdvanceAmount || 0,
          releaseAmount: round2(Number(modalReleaseAmounts[row.id]) || 0)
        }))
      });

      const batchId = res?.data?.batchId || 'PAY-BATCH';
      const linkedBankTxId = res?.data?.linkedBankTxId || '';
      const netRelease = res?.data?.netReleaseAmount ?? modalBatchSummary.netReleaseAmount;

      setCheckedRowIds([]);
      setIsPaymentModalOpen(false);
      toast.success(
        linkedBankTxId
          ? isAr
            ? `تم تسجيل الدفعة (${batchId}) وإنشاء مسودة حركة بنكية (${linkedBankTxId}) بحالة Draft للمراجعة في تبويب البنوك ✓`
            : `Batch payment (${batchId}) saved & placed Draft bank tx (${linkedBankTxId}) in Banks for review ✓`
          : isAr
            ? `تم تسجيل الدفعة (${batchId}) بصافي ${Number(netRelease).toLocaleString()} ج.م بنجاح!`
            : `Batch payment (${batchId}) of ${Number(netRelease).toLocaleString()} EGP saved!`
      );
    } catch (err) {
      console.error('Error saving batch payment:', err);
      showAlert(
        isAr ? 'خطأ في الحفظ' : 'Save Error',
        err.message || (isAr ? 'تعذر حفظ بيانات الدفعة.' : 'Failed to save payment.')
      );
    } finally {
      setIsSavingPayment(false);
    }
  };

  // Issue or Open 1% WHT Certificate (A4 Dual-Half Slip) per Invoice/Credit Note
  const handleOpenOrIssueWhtNote = async (record) => {
    if (!canGenerateWhtNote) {
      showAlert(
        isAr ? 'صلاحية غير متوفرة' : 'Permission Denied',
        isAr ? 'ليس لديك صلاحية إصدار إشعارات الخصم والإضافة.' : 'You do not have permission to generate WHT notes.'
      );
      return;
    }

    const docId = record.docId;
    const existingWht = whtNotesMap[docId];
    const supplier = suppliersById[record.supplierId] || null;

    if (existingWht) {
      setActiveWhtSlip({
        whtData: existingWht,
        supplier
      });
      return;
    }

    try {
      const issueWhtFn = httpsCallable(functions, 'financeIssueWhtNote');
      const res = await issueWhtFn({
        record: {
          docId,
          docType: record.docType,
          supplierId: record.supplierId,
          supplierName: record.supplierName || '',
          invoiceNumber: record.invoiceNumber || '',
          invoiceDate: record.invoiceDate || '',
          sourceDate: record.sourceDate || '',
          docSubtotal: record.docSubtotal || 0,
          docTotalVat: record.docTotalVat || 0,
          docTotalWht: record.docTotalWht || 0,
          docNetPayable: record.docNetPayable || 0
        },
        supplier: supplier
          ? {
              name: supplier.name || '',
              taxpayerLegalName: supplier.taxpayerLegalName || '',
              taxCardNumber: supplier.taxCardNumber || '',
              taxFileNumber: supplier.taxFileNumber || '',
              taxDistrict: supplier.taxDistrict || ''
            }
          : null,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
      const issuedWht = res?.data?.whtData;
      const serialNumber = issuedWht?.serialNumber || '';
      setActiveWhtSlip({
        whtData: issuedWht,
        supplier
      });
      if (!res?.data?.existing) {
        toast.success(
          isAr
            ? `تم إصدار إشعار الخصم والإضافة رقم ${serialNumber}`
            : `Issued WHT Certificate ${serialNumber}`
        );
      }
    } catch (err) {
      console.error('Error issuing WHT note:', err);
      showAlert(isAr ? 'خطأ' : 'Error', err.message || 'Failed to issue WHT Note');
    }
  };

  const handleToggleWhtDelivered = async (whtData) => {
    try {
      const nextState = !whtData.isDeliveredToSupplier;
      const toggleWhtFn = httpsCallable(functions, 'financeToggleWhtNoteDelivered');
      await toggleWhtFn({
        whtNoteId: whtData.id,
        isDeliveredToSupplier: nextState,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
      setActiveWhtSlip((prev) =>
        prev ? { ...prev, whtData: { ...prev.whtData, isDeliveredToSupplier: nextState } } : null
      );
      toast.success(
        nextState
          ? isAr
            ? 'تم تأكيد تسليم أصل الإشعار للمورد وتوقيع الصورة'
            : 'Marked as handed to supplier & signed'
          : isAr
          ? 'تم إلغاء تأكيد التسليم'
          : 'Delivery status reverted'
      );
    } catch (err) {
      console.error('Error toggling WHT delivery status:', err);
    }
  };

  // Checkbox selection in main table (restricted to same supplier for batch payment)
  const handleToggleTableCheckbox = (record) => {
    if (record.status === 'closed') return;
    setCheckedRowIds((prev) => {
      if (prev.includes(record.id)) {
        return prev.filter((id) => id !== record.id);
      }
      if (prev.length > 0) {
        const firstChecked = allDuesRecords.find((r) => r.id === prev[0]);
        if (firstChecked && firstChecked.supplierId !== record.supplierId) {
          toast.warning(
            isAr
              ? 'يمكنك تجميع استحقاقات نفس المورد فقط في دفعة سداد واحدة.'
              : 'Batch payment selection is restricted to records of the same supplier.'
          );
          return prev;
        }
      }
      return [...prev, record.id];
    });
  };

  const supplierOptions = useMemo(() => {
    return [
      { value: '', label: isAr ? 'كل الموردين' : 'All Suppliers', sublabel: isAr ? 'عرض شامل' : 'All' },
      ...suppliers.map((s) => ({
        value: s.id,
        label: s.name || s.taxpayerLegalName || s.id,
        sublabel: s.id
      }))
    ];
  }, [suppliers, isAr]);

  const modalSupplierOptions = useMemo(() => {
    return suppliers.map((s) => ({
      value: s.id,
      label: s.name || s.taxpayerLegalName || s.id,
      sublabel: s.id
    }));
  }, [suppliers]);

  if (loading) {
    return <PeacockLoader />;
  }

  const activeSupplierFiltersCount = [
    searchTerm.trim(),
    selectedSupplierFilter,
    docTypeFilter !== 'all' ? docTypeFilter : '',
    statusFilter !== 'all' ? statusFilter : '',
    taxFilter !== 'all' ? taxFilter : '',
    dueDateFrom,
    dueDateTo,
  ].filter(Boolean).length;

  const openSuppliersCount = allDuesRecords.filter((r) => !r.isAdHocUnpaidPo && r.status !== 'closed').length;

  return (
    <div>
      {/* Browser/Folder-Style Level-1 Subtab Strip (active tab merges cleanly into canvas below) */}
      <FolderTabs
        size="md"
        ariaLabel={isAr ? 'أقسام متابعة المستحقات' : 'Dues Tracking Subtabs'}
        activeId={activeSubTab}
        onChange={setActiveSubTab}
        tabs={[
          {
            id: 'suppliers',
            label: isAr ? 'مستحقات الموردين' : 'Supplier Dues',
            icon: Building2,
            count: openSuppliersCount,
          },
          {
            id: 'clients',
            label: isAr ? 'مستحقات العملاء' : 'Client Dues',
            icon: Users,
          },
        ]}
      />

      {/* Merged Workspace Content Canvas */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 space-y-4 relative z-10">
        {activeSubTab === 'clients' ? (
          <ClientReceivablesSubTab
            cashSafes={cashSafes}
            bankAccounts={bankAccounts}
            bankTransactions={bankTransactions}
            cashTransactions={cashTransactions}
            paymentBatches={paymentBatches}
            focusedClientTarget={focusedClientTarget}
            viewMode={clientViewMode}
            onViewModeChange={setClientViewMode}
            currentUser={currentUser}
            onOpenClientCollection={(safeObj, clientId, clientsList) => {
              setCashVoucherModalContext({
                initialType: 'collection',
                initialClientId: clientId,
                clientsList: clientsList || []
              });
              setCashVoucherModalSafe(safeObj);
            }}
          />
        ) : (
          <>
            {/* Separated Workspace Header & Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
              <div>
                <h2
                  className="text-sm font-black text-slate-900"
                  title={isAr ? 'لوحة متابعة استحقاقات وسداد الموردين' : 'Suppliers Payables & Settlements Dashboard'}
                >
                  {isAr ? 'مستحقات الموردين' : 'Supplier Payables'}
                </h2>
                <p
                  className="text-[11px] text-slate-500 font-semibold mt-0.5"
                  title={isAr
                    ? 'صافي الالتزام بعد خصم المرتجعات والمدفوعات غير المخصصة'
                    : 'Net Exposure after Returns & Unallocated Paid'}
                >
                  {isAr ? 'الصافي:' : 'Net Exposure:'}{' '}
                  <span className="font-mono font-black text-slate-900">
                    {round2(
                      kpiStats.netPayableAfterReturns - supplierPaymentPools.totals.totalReadyUnallocated
                    ).toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                    {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {checkedRowIds.length > 0 && canSettleDues && (
                  <button
                    type="button"
                    onClick={() => {
                      const selectedObjs = allDuesRecords.filter((r) => checkedRowIds.includes(r.id));
                      handleOpenPaymentModal(selectedObjs);
                    }}
                    title={isAr ? 'تسوية السجلات المحددة' : 'Settle Selected Records'}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-xs animate-in fade-in"
                  >
                    <CheckSquare className="h-4 w-4" />
                    <span>
                      {isAr
                        ? `تسوية (${checkedRowIds.length})`
                        : `Settle (${checkedRowIds.length})`}
                    </span>
                  </button>
                )}

                {canSettleDues ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setAllocInitialSupplierId(selectedSupplierFilter || '');
                        setIsAllocModalOpen(true);
                      }}
                      title={isAr ? 'تخصيص دفعات من الخزينة أو البنوك على المستحقات المفتوحة' : 'Allocate existing cash/bank payments to open dues'}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-sky-50 text-sky-800 border border-sky-200 rounded-xl text-xs font-extrabold transition cursor-pointer shadow-2xs"
                    >
                      <ArrowRightLeft className="h-4 w-4 text-sky-600" />
                      <span>{isAr ? 'تخصيص دفعات' : 'Allocate'}</span>
                      {supplierPaymentPools.totals.totalReadyUnallocated > 0.01 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-mono">
                          {supplierPaymentPools.totals.totalReadyUnallocated.toLocaleString('en-US', {
                            maximumFractionDigits: 0,
                          })}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenPaymentModal([])}
                      title={isAr ? 'تسجيل دفعة أو تسوية مجمعة للمورد' : 'Record batch payment or settlement'}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-xs"
                    >
                      <PlusCircle className="h-4 w-4" />
                      <span>{isAr ? 'دفعة جديدة' : 'New Payment'}</span>
                    </button>
                  </>
                ) : (
                  <div
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-500 font-semibold"
                    title={isAr ? 'لا تملك صلاحية تسجيل أو تسوية دفعات الموردين' : 'You do not have permission to settle supplier dues'}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>{isAr ? 'للعرض فقط' : 'Read-Only'}</span>
                  </div>
                )}
              </div>
            </div>

            {/* 4-Column Interactive Executive KPI Strip */}
            {canViewTotals && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSupplierViewMode('tranches');
                    setDocTypeFilter('all');
                    setStatusFilter('all');
                  }}
                  title={isAr ? 'إجمالي الاستحقاقات المفتوحة — اضغط لعرض الكل' : 'Open GRN Payables — click to view all'}
                  className={`bg-slate-50/60 hover:bg-slate-50 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
                    supplierViewMode === 'tranches' && docTypeFilter === 'all' && statusFilter === 'all'
                      ? 'border-blue-300 ring-1 ring-blue-200'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-slate-600 font-bold mb-1">
                    <span>{isAr ? 'المفتوحة' : 'Open Dues'}</span>
                    <Wallet className="h-4 w-4 text-blue-600" />
                  </div>
                  <div className="text-lg font-black font-mono text-slate-900">
                    {kpiStats.totalOpenPayables.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                    <span className="text-xs font-normal text-slate-500">{isAr ? 'ج.م' : 'EGP'}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 mt-1">
                    <span>
                      {isAr ? 'الصافي:' : 'Net:'}{' '}
                      <span className="font-mono font-bold text-slate-800">
                        {kpiStats.netPayableAfterReturns.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </span>
                    </span>
                    <span className="text-indigo-700 font-semibold">
                      {isAr ? 'مقدم PO:' : 'PO Adv:'}{' '}
                      <span className="font-mono font-bold">
                        {kpiStats.totalPrePaidAdvances.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </span>
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSupplierViewMode('tranches');
                    setStatusFilter((prev) => (prev === 'overdue' ? 'all' : 'overdue'));
                  }}
                  title={isAr ? 'دفعات مستحقة متأخرة — اضغط للتصفية بالمتأخر' : 'Overdue installments — click to filter overdue'}
                  className={`bg-white hover:bg-rose-50/40 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
                    supplierViewMode === 'tranches' && statusFilter === 'overdue'
                      ? 'border-rose-400 ring-2 ring-rose-200 bg-rose-50/30'
                      : 'border-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-rose-700 font-bold mb-1">
                    <span>{isAr ? 'المتأخرة' : 'Overdue'}</span>
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  </div>
                  <div className="text-lg font-black font-mono text-rose-700">
                    {kpiStats.totalOverdue.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                    <span className="text-xs font-normal text-rose-500">{isAr ? 'ج.م' : 'EGP'}</span>
                  </div>
                  <div className="text-[11px] text-rose-600 mt-1 flex items-center justify-between">
                    <span>{isAr ? 'تصفية المتأخر' : 'Filter overdue'}</span>
                    {kpiStats.partiallyClosedCount > 0 && (
                      <span className="font-mono font-bold text-[10px] bg-rose-50 px-1.5 py-0.5 rounded">
                        {isAr ? `جزئي: ${kpiStats.partiallyClosedCount}` : `Part: ${kpiStats.partiallyClosedCount}`}
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSupplierViewMode('tranches');
                    setDocTypeFilter((prev) => (prev === 'return' ? 'all' : 'return'));
                  }}
                  title={isAr ? 'مرتجعات واجبة الخصم (RTN) — اضغط للتصفية' : 'Open returns to deduct (RTN) — click to filter'}
                  className={`bg-white hover:bg-amber-50/40 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
                    supplierViewMode === 'tranches' && docTypeFilter === 'return'
                      ? 'border-amber-400 ring-2 ring-amber-200 bg-amber-50/30'
                      : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-amber-800 font-bold mb-1">
                    <span>{isAr ? 'المرتجعات' : 'Open Returns'}</span>
                    <ArrowUpRight className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="text-lg font-black font-mono text-amber-700">
                    -{kpiStats.totalOpenReturns.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                    <span className="text-xs font-normal text-amber-600">{isAr ? 'ج.م' : 'EGP'}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                    <span>{isAr ? 'تصفية المرتجعات' : 'Filter returns'}</span>
                    <span
                      className="text-blue-700 font-bold font-mono text-[10px] bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200"
                      title={isAr ? 'عدد إشعارات الخصم والإضافة (1% WHT) الصادرة' : 'Issued 1% WHT certificates count'}
                    >
                      WHT: {kpiStats.issuedWhtCount}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (canSettleDues && supplierPaymentPools.totals.totalReadyUnallocated > 0.01) {
                      setAllocInitialSupplierId(selectedSupplierFilter || '');
                      setIsAllocModalOpen(true);
                    } else {
                      setSupplierViewMode('all_payments');
                    }
                  }}
                  title={isAr ? 'مدفوعات غير مخصصة من الخزينة أو البنوك' : 'Unallocated cash or bank payments'}
                  className="bg-sky-50/70 hover:bg-sky-50 p-3.5 rounded-2xl border border-sky-200 text-start transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs text-sky-900 font-bold mb-1">
                    <span>{isAr ? 'غير مخصصة' : 'Unallocated'}</span>
                    <ArrowRightLeft className="h-4 w-4 text-sky-600" />
                  </div>
                  <div className="text-lg font-black font-mono text-sky-800">
                    {supplierPaymentPools.totals.totalReadyUnallocated.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                    })}{' '}
                    <span className="text-xs font-normal text-sky-600">{isAr ? 'ج.م' : 'EGP'}</span>
                  </div>
                  <div
                    className="text-[11px] text-sky-700 mt-1"
                    title={isAr ? 'مدفوعات تحت التنفيذ أو الاعتماد' : 'Pending clearing or approval'}
                  >
                    {isAr ? 'معلقة:' : 'Pending:'}{' '}
                    <span className="font-mono font-bold">
                      {supplierPaymentPools.totals.totalPendingAll.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                </button>
              </div>
            )}

            {/* Collapsible Prepared Vouchers Pill-Drawer (collapsed by default) */}
            {preparedSupplierVouchers.length > 0 && (
              <div className="bg-indigo-50/65 border border-indigo-200 rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowPreparedDrawer((v) => !v)}
                  title={isAr ? 'أذون سداد مُجهزة بانتظار الخزينة أو البنك' : 'Prepared payment vouchers awaiting cash safe or bank'}
                  className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-indigo-900 hover:bg-indigo-100/50 transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-indigo-600 shrink-0" />
                    <span>
                      {isAr
                        ? `أذون مُجهزة (${preparedSupplierVouchers.length})`
                        : `Prepared Vouchers (${preparedSupplierVouchers.length})`}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white text-indigo-800 border border-indigo-200 font-mono text-[10px]">
                      {preparedSupplierVouchers
                        .reduce((s, b) => s + Number(b.netReleaseAmount || 0), 0)
                        .toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700">
                    <span>{showPreparedDrawer ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? 'عرض' : 'Show')}</span>
                    {showPreparedDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>
                {showPreparedDrawer && (
                  <div className="p-3 pt-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 border-t border-indigo-200/70">
                    {preparedSupplierVouchers.map((b) => (
                      <div key={b.id} className="bg-white border border-indigo-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{b.supplierName || b.supplierId}</div>
                          <CopyableCode code={b.id} />
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {b.paymentDate} • {(b.allocatedItems || []).length} {isAr ? 'مستند' : 'doc(s)'}
                          </div>
                        </div>
                        <div className="text-end shrink-0 space-y-1">
                          <div className="font-mono font-black text-emerald-700">
                            {Number(b.netReleaseAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                            <span className="text-[10px] font-normal">{isAr ? 'ج.م' : 'EGP'}</span>
                          </div>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setActivePaymentSlip({
                                  voucherTarget: {
                                    sourceType: b.linkedBankTxId ? 'bank_tx' : 'dues_batch',
                                    sourceId: b.linkedBankTxId || b.id,
                                    bankTxId: b.linkedBankTxId || '',
                                    duesBatchId: b.id,
                                    channel: b.paymentMethod === 'cheque' ? 'bank_cheque' : b.paymentMethod === 'cash' ? 'cash_voucher' : 'bank_transfer',
                                    amount: Number(b.netReleaseAmount || 0),
                                    paymentDate: b.paymentDate || '',
                                    dueDate: b.chequeDueDate || '',
                                    refNumber: b.chequeNumber || b.transferRefNumber || '',
                                    accountLabel: b.sourceLabel || '',
                                    supplierId: b.supplierId || '',
                                    supplierName: b.supplierName || '',
                                    notes: b.notes || '',
                                    allocatedItems: b.allocatedItems || [],
                                  },
                                  supplier: suppliersById[b.supplierId] || null,
                                })
                              }
                              title={isAr ? 'طباعة سند سداد المورد لإقرار الاستلام' : 'Print Supplier Payment Voucher'}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer"
                            >
                              <Printer className="h-2.5 w-2.5" />
                              <span>{isAr ? 'طباعة' : 'Print'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }))
                              }
                              className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold cursor-pointer"
                            >
                              {isAr ? 'البنوك' : 'Banks'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }))
                              }
                              className="px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold cursor-pointer"
                            >
                              {isAr ? 'الخزائن' : 'Safes'}
                            </button>
                            {canSettleDues && (
                              <button
                                type="button"
                                disabled={cancellingPreparedId === b.id}
                                onClick={() => handleCancelPreparedVoucher(b)}
                                className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                {isAr ? 'إلغاء' : 'Cancel'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Level-2 Folder-Style Sub-Subtab Strip & Merged Content Card */}
            <div>
              <FolderTabs
                size="sm"
                ariaLabel={isAr ? 'طرق عرض مستحقات الموردين' : 'Suppliers Sub-Views'}
                activeId={supplierViewMode}
                onChange={setSupplierViewMode}
                tabs={[
                  {
                    id: 'tranches',
                    label: isAr ? 'جدول الاستحقاقات' : 'Due Tranches',
                    icon: Receipt,
                    count: filteredRecords.length,
                  },
                  {
                    id: 'all_payments',
                    label: isAr ? 'سجل الدفعات' : 'Payments Ledger',
                    icon: Landmark,
                    count: supplierPaymentsFeed.length,
                  },
                ]}
              />

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden relative z-10">
                <div className="p-3 bg-white border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {supplierViewMode === 'all_payments' && (
                        <button
                          type="button"
                          onClick={() => setOnlyUnlinkedFeed((v) => !v)}
                          title={isAr ? 'تصفية الدفعات غير المربوطة بأقساط أو مستندات فقط' : 'Show unlinked payments only'}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                            onlyUnlinkedFeed
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isAr ? 'غير مربوطة' : 'Unlinked Only'}
                        </button>
                      )}
                    </div>

                    {/* Collapsed-by-Default Filter Toggler */}
                    <div className="flex flex-wrap items-center gap-2 ms-auto">
                      <FilterToggleButton
                        size="sm"
                        isOpen={showFiltersDrawer}
                        onClick={() => setShowFiltersDrawer((v) => !v)}
                        activeCount={activeSupplierFiltersCount}
                        isAr={isAr}
                      />
                    </div>
                  </div>

                {/* Collapsible Filter Drawer (including Search + All Advanced Filters) */}
                {showFiltersDrawer && (
                  <div className="pt-3 border-t border-slate-200/80 space-y-3 animate-in fade-in duration-100">
                    <div className="relative w-full">
                      <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 h-3.5 w-3.5" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        title={isAr ? 'بحث برقم GRN، المرتجع، PO، الفاتورة، أو إشعار الخصم' : 'Search by GRN, RTN, PO, Invoice, or WHT number'}
                        placeholder={isAr ? 'بحث...' : 'Search...'}
                        className="w-full ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'المورد' : 'Supplier'}
                        </label>
                        <SearchableSelect
                          options={supplierOptions}
                          value={selectedSupplierFilter}
                          onChange={(val) => setSelectedSupplierFilter(val)}
                          placeholder={isAr ? 'كل الموردين' : 'All Suppliers'}
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'النوع' : 'Type'}
                        </label>
                        <select
                          value={docTypeFilter}
                          onChange={(e) => setDocTypeFilter(e.target.value)}
                          className="w-full p-2 border border-slate-200 rounded-xl text-xs bg-white font-semibold"
                        >
                          <option value="all">{isAr ? 'الكل' : 'All'}</option>
                          <option value="receipt">{isAr ? 'استلام (GRN)' : 'Receipts (GRN)'}</option>
                          <option value="return">{isAr ? 'مرتجع (RTN)' : 'Returns (RTN)'}</option>
                          <option value="po_advance">{isAr ? 'مقدم PO' : 'PO Advances'}</option>
                          <option value="opening_balance_bill">{isAr ? 'رصيد افتتاحي' : 'Opening Balance'}</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'الحالة' : 'Status'}
                        </label>
                        <select
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                          className="w-full p-2 border border-slate-200 rounded-xl text-xs bg-white font-semibold"
                        >
                          <option value="all">{isAr ? 'الكل' : 'All'}</option>
                          <option value="open">{isAr ? 'مفتوح' : 'Open'}</option>
                          <option value="overdue">{isAr ? 'متأخر' : 'Overdue'}</option>
                          <option value="partially_closed">{isAr ? 'جزئي' : 'Partial'}</option>
                          <option value="closed">{isAr ? 'مغلق' : 'Closed'}</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'من تاريخ' : 'From'}
                        </label>
                        <input
                          type="date"
                          value={dueDateFrom}
                          onChange={(e) => setDueDateFrom(e.target.value)}
                          className="w-full p-2 border border-slate-200 rounded-xl text-xs font-mono bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'إلى تاريخ' : 'To'}
                        </label>
                        <input
                          type="date"
                          value={dueDateTo}
                          onChange={(e) => setDueDateTo(e.target.value)}
                          className="w-full p-2 border border-slate-200 rounded-xl text-xs font-mono bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
                      <select
                        value={taxFilter}
                        onChange={(e) => setTaxFilter(e.target.value)}
                        title={isAr ? 'تصفية حسب المعاملة الضريبية' : 'Filter by tax treatment'}
                        className="p-1.5 border border-slate-200 rounded-xl text-xs bg-white font-semibold"
                      >
                        <option value="all">{isAr ? 'كل الضرائب' : 'All Tax'}</option>
                        <option value="taxable_wht">{isAr ? 'خصم 1%' : '1% WHT'}</option>
                        <option value="non_taxable">{isAr ? 'غير ضريبي' : 'Non-Taxable'}</option>
                      </select>

                      {(activeSupplierFiltersCount > 0 || searchTerm) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSupplierFilter('');
                            setDocTypeFilter('all');
                            setStatusFilter('all');
                            setTaxFilter('all');
                            setDueDateFrom('');
                            setDueDateTo('');
                            setSearchTerm('');
                          }}
                          className="px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer"
                        >
                          {isAr ? 'إعادة ضبط' : 'Reset'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* SUPPLIERS DUES & INSTALLMENTS OR ALL PAYMENTS FEED */}
              {supplierViewMode === 'all_payments' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                      <th className="p-3 text-start">{isAr ? 'التاريخ / المرجع' : 'Date / Ref'}</th>
                      <th className="p-3 text-start">{isAr ? 'المورد' : 'Supplier'}</th>
                      <th className="p-3 text-start">{isAr ? 'الحساب' : 'Account'}</th>
                      <th className="p-3 text-start">{isAr ? 'القناة' : 'Channel'}</th>
                      <th className="p-3 text-start">{isAr ? 'الإجمالي' : 'Gross'}</th>
                      <th className="p-3 text-start">{isAr ? 'المخصص' : 'Allocated'}</th>
                      <th className="p-3 text-start">{isAr ? 'غير مخصص' : 'Unallocated'}</th>
                      <th className="p-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                      <th className="p-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {supplierPaymentsFeed.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-4">
                          <HairlineEmptyState
                            compact
                            isAr={isAr}
                            title={isAr ? 'لا توجد دفعات موردين مسجلة.' : 'No supplier payments found.'}
                          />
                        </td>
                      </tr>
                    ) : (
                      supplierPaymentsFeed.map((p) => (
                        <tr key={p.uid} className="hover:bg-slate-50/70">
                          <td className="p-3 align-top">
                            <div className="flex items-center gap-1.5 font-mono font-bold text-slate-900">
                              {p.sourceType === 'bank_tx' ? (
                                <Landmark className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                              ) : (
                                <Vault className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                              )}
                              <span>{p.date || '—'}</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <CopyableCode code={p.sourceId} />
                              {p.duesBatchId && <CopyableCode code={p.duesBatchId} />}
                              {p.isInAdvanceGl && (
                                <span
                                  className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold"
                                  title={isAr ? 'دفعة مقدمة على حساب 1020407' : 'In-Advance Payment (GL 1020407)'}
                                >
                                  {isAr ? 'مقدم 1020407' : 'Adv 1020407'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3 align-top">
                            <div className="font-bold text-slate-900">{p.supplierName || '—'}</div>
                            <CopyableCode code={p.supplierId} />
                          </td>
                          <td className="p-3 align-top text-slate-700 font-semibold">
                            <div>{p.accountLabel}</div>
                            {p.ref && p.ref !== p.sourceId && (
                              <CopyableCode code={p.ref} prefix="#" />
                            )}
                          </td>
                          <td className="p-3 align-top text-slate-600 font-semibold">
                            <span
                              title={
                                p.channel === 'bank_cheque'
                                  ? isAr ? 'شيك بنكي صادر' : 'Outgoing Bank Cheque'
                                  : p.channel === 'bank_transfer'
                                    ? isAr ? 'تحويل بنكي صادر' : 'Outgoing Bank Transfer'
                                    : isAr ? 'إذن صرف خزينة' : 'Cash Safe Disbursement'
                              }
                            >
                              {p.channel === 'bank_cheque'
                                ? isAr ? 'شيك صادر' : 'Out Cheque'
                                : p.channel === 'bank_transfer'
                                  ? isAr ? 'تحويل صادر' : 'Transfer Out'
                                  : isAr ? 'صرف خزينة' : 'Cash Out'}
                            </span>
                          </td>
                          <td className="p-3 align-top font-mono font-bold text-slate-900">
                            {p.grossAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="p-3 align-top font-mono font-semibold text-emerald-700">
                            {p.allocatedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="p-3 align-top font-mono font-black text-sky-700">
                            {p.unallocatedAmount > 0.01
                              ? p.unallocatedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })
                              : '—'}
                          </td>
                          <td className="p-3 align-top text-center">
                            {p.allocationState === 'draft' ? (
                              <span
                                title={isAr ? 'مسودة بالبنك قيد المراجعة' : 'Draft in Bank pending review'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-300 border-dashed"
                              >
                                <Clock className="h-3 w-3" />
                                {isAr ? 'مسودة' : 'Draft'}
                              </span>
                            ) : p.allocationState === 'awaiting_execution' ? (
                              <span
                                title={
                                  p.executionStatus === 'pending_approval'
                                    ? isAr ? 'بانتظار اعتماد الخزينة' : 'Pending Safe Approval'
                                    : isAr ? 'بانتظار التنفيذ البنكي' : 'Awaiting Bank Clearing'
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200"
                              >
                                <Clock className="h-3 w-3" />
                                {p.executionStatus === 'pending_approval'
                                  ? isAr ? 'بانتظار الاعتماد' : 'Pending'
                                  : isAr ? 'تحت التنفيذ' : 'Clearing'}
                              </span>
                            ) : p.allocationState === 'allocated' ? (
                              <span
                                title={isAr ? 'مخصص بالكامل' : 'Fully Allocated'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                {isAr ? 'مخصص' : 'Allocated'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
                                {p.allocationState === 'partial'
                                  ? isAr ? 'جزئي' : 'Partial'
                                  : isAr ? 'غير مخصص' : 'Unallocated'}
                              </span>
                            )}
                          </td>
                          <td className="p-3 align-top text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <RowActionMenu
                                isAr={isAr}
                                items={[
                                  {
                                    key: 'allocate',
                                    label: isAr ? 'تخصيص' : 'Allocate',
                                    icon: CheckCircle2,
                                    tone: 'info',
                                    hidden: !(p.unallocatedAmount > 0.01 && p.supplierId && canSettleDues),
                                    onClick: () => {
                                      setAllocInitialSupplierId(p.supplierId);
                                      setIsAllocModalOpen(true);
                                    },
                                  },
                                  {
                                    key: 'voucher',
                                    label: isAr ? 'طباعة السند' : 'Print Voucher',
                                    icon: Printer,
                                    tone: 'primary',
                                    onClick: () =>
                                      setActivePaymentSlip({
                                        voucherTarget: {
                                          sourceType: p.sourceType,
                                          sourceId: p.sourceId,
                                          bankTxId: p.sourceType === 'bank_tx' ? p.sourceId : '',
                                          duesBatchId: p.duesBatchId || '',
                                          cashTxId: p.sourceType === 'cash_voucher' ? p.sourceId : '',
                                          channel: p.channel,
                                          amount: p.grossAmount,
                                          paymentDate: p.date || '',
                                          dueDate: p.raw?.chequeDueDate || p.raw?.expectedValueDate || '',
                                          refNumber: p.ref || '',
                                          accountLabel: p.accountLabel || '',
                                          supplierId: p.supplierId || '',
                                          supplierName: p.supplierName || '',
                                          notes: p.description || '',
                                          attachments: p.raw?.attachments || [],
                                          tranxType: p.raw?.tranxType || '',
                                        },
                                        supplier: suppliersById[p.supplierId] || null,
                                      }),
                                  },
                                  {
                                    key: 'source',
                                    label: isAr ? 'فتح المصدر' : 'Open Source',
                                    icon: History,
                                    dividerBefore: true,
                                    onClick: () => {
                                      if (p.sourceType === 'bank_tx') {
                                        window.__appFocusBankTxId = p.sourceId;
                                        window.dispatchEvent(new CustomEvent('app_focus_bank_tx', { detail: { txId: p.sourceId } }));
                                        window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }));
                                      } else {
                                        window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }));
                                      }
                                    },
                                  },
                                ]}
                              />
                              {Array.isArray(p.raw?.attachments) && p.raw.attachments.length > 0 && (() => {
                                const { standaloneMedia, printedReceipts } = partitionRecordAttachments(p.raw.attachments);
                                return (
                                  <>
                                    {standaloneMedia.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewAttachmentState({
                                            att:
                                              standaloneMedia.find((a) => a.kind === 'cheque_copy') ||
                                              standaloneMedia.find((a) => String(a.kind || '').startsWith('recipient_id')) ||
                                              standaloneMedia[0],
                                            recordAttachments: p.raw.attachments,
                                          })
                                        }
                                        title={isAr ? 'معاينة صور الشيك / البطاقة المستقلة' : 'View standalone ID/Cheque media'}
                                        className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold cursor-pointer"
                                      >
                                        <Paperclip className="h-3 w-3" />
                                        <span>{standaloneMedia.length}</span>
                                      </button>
                                    )}
                                    {printedReceipts.map((prn) => (
                                      <button
                                        key={prn.id || prn.version}
                                        type="button"
                                        onClick={() =>
                                          setPreviewAttachmentState({
                                            att: prn,
                                            recordAttachments: p.raw.attachments,
                                          })
                                        }
                                        title={isAr ? `نسخة مطبوعة v${prn.version} — للمعاينة فقط` : `Printed Voucher v${prn.version} (Preview Only)`}
                                        className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-900 border border-violet-200 text-[10px] font-extrabold font-mono cursor-pointer"
                                      >
                                        <Printer className="h-2.5 w-2.5" />
                                        <span>v{prn.version}</span>
                                      </button>
                                    ))}
                                  </>
                                );
                              })()}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                    <th className="p-3 text-center w-10">
                      <span className="sr-only">Select</span>
                    </th>
                    <th className="p-3 text-start">{isAr ? 'الاستحقاق' : 'Due Date'}</th>
                    <th className="p-3 text-start">{isAr ? 'المورد' : 'Supplier'}</th>
                    <th className="p-3 text-start">{isAr ? 'الدفعة' : 'Tranche'}</th>
                    <th className="p-3 text-start">{isAr ? 'الفاتورة' : 'Invoice'}</th>
                    {canViewPrices && canViewTotals && (
                      <>
                        <th className="p-3 text-start">{isAr ? 'المستحق' : 'Due'}</th>
                        <th className="p-3 text-start">{isAr ? 'المسدد' : 'Paid'}</th>
                        <th className="p-3 text-start">{isAr ? 'المتبقي' : 'Remaining'}</th>
                      </>
                    )}
                    <th className="p-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="p-3 text-center">{isAr ? 'خصم 1%' : '1% WHT'}</th>
                    <th className="p-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={canViewPrices && canViewTotals ? 11 : 8} className="p-4">
                        <HairlineEmptyState
                          compact
                          isAr={isAr}
                          title={isAr ? 'لا توجد سجلات مطابقة.' : 'No matching due records.'}
                        />
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => {
                      const isReturn = rec.docType === 'return';
                      const isPoAdv = rec.docType === 'po_advance';
                      const isChecked = checkedRowIds.includes(rec.id);
                      const whtNote = whtNotesMap[rec.docId];
                      const recordTitle = `${rec.id} — ${rec.supplierName}`;

                      const rowContextActions = [
                        ...(rec.status !== 'closed' && canSettleDues
                          ? [
                              {
                                label: isAr ? 'تسوية' : 'Settle',
                                icon: Wallet,
                                onClick: () => handleOpenPaymentModal([rec])
                              }
                            ]
                          : []),
                        ...(rec.isWhtApplicable && canGenerateWhtNote
                          ? [
                              {
                                label: whtNote
                                  ? isAr
                                    ? `طباعة 1% (${whtNote.serialNumber})`
                                    : `Print WHT (${whtNote.serialNumber})`
                                  : isAr
                                  ? 'إصدار 1%'
                                  : 'Issue WHT',
                                icon: Printer,
                                onClick: () => handleOpenOrIssueWhtNote(rec)
                              }
                            ]
                          : [])
                      ];

                      registerRowActions(rec.id, rowContextActions);

                      return (
                        <tr
                          key={rec.id}
                          id={`row-${rec.id}`}
                          data-comment-doc={rec.id}
                          data-highlight-id={rec.id}
                          data-comment-number={rec.id}
                          data-comment-tab="dues_tracking"
                          data-comment-module="finance"
                          data-comment-type="table_row"
                          className={`transition ${
                            isChecked
                              ? 'bg-indigo-50/70'
                              : isReturn
                              ? 'bg-amber-50/30 hover:bg-amber-50/60'
                              : rec.isOverdue
                              ? 'bg-rose-50/30 hover:bg-rose-50/60'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* Multi-Select Checkbox */}
                          <td className="p-3 text-center align-middle">
                            {rec.status !== 'closed' && canSettleDues ? (
                              <button
                                type="button"
                                onClick={() => handleToggleTableCheckbox(rec)}
                                className="text-slate-400 hover:text-indigo-600 transition cursor-pointer"
                              >
                                {isChecked ? (
                                  <CheckSquare className="h-4 w-4 text-indigo-600" />
                                ) : (
                                  <Square className="h-4 w-4" />
                                )}
                              </button>
                            ) : (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 mx-auto" />
                            )}
                          </td>

                          {/* First-Column Hierarchy: Due Date bold on top, CopyableCode subtle below */}
                          <td className="p-3 align-top">
                            <div className="font-mono font-bold text-slate-900 flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span>{rec.dueDate}</span>
                              {rec.isOverdue && (
                                <span
                                  title={isAr ? 'متأخر السداد' : 'Overdue Payment'}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold bg-rose-100 text-rose-800 border border-rose-300"
                                >
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  {isAr ? 'متأخر' : 'Overdue'}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <CopyableCode code={rec.id} />
                              {isReturn ? (
                                <span
                                  title={isAr ? 'إذن مرتجع للمورد' : 'Supplier Return Document'}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300"
                                >
                                  {isAr ? 'مرتجع' : 'RTN -'}
                                </span>
                              ) : isPoAdv ? (
                                <span
                                  title={isAr ? 'دفعة مقدمة لأمر الشراء' : 'Purchase Order Advance Payment'}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-300"
                                >
                                  {isAr ? 'مقدم PO' : 'PO Adv'}
                                </span>
                              ) : (
                                <span
                                  title={isAr ? 'إذن استلام بضاعة' : 'Goods Receipt Note'}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300"
                                >
                                  {isAr ? 'استلام' : 'GRN +'}
                                </span>
                              )}
                              {rec.poId && !isPoAdv && (
                                <CopyableCode code={rec.poId} className="bg-slate-100 px-1 py-0.5 rounded" />
                              )}
                            </div>
                          </td>

                          {/* Supplier */}
                          <td className="p-3 align-top">
                            <div className="font-bold text-slate-900">{rec.supplierName}</div>
                            <CopyableCode code={rec.supplierId} />
                            {supplierPaymentPools.bySupplier[rec.supplierId]?.totalReadyToAllocate > 0.01 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAllocInitialSupplierId(rec.supplierId);
                                  setIsAllocModalOpen(true);
                                }}
                                title={isAr ? 'رصيد مدفوع غير مخصص — اضغط للتخصيص' : 'Unallocated paid balance — click to allocate'}
                                className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[10px] font-bold text-sky-800 transition cursor-pointer"
                              >
                                <ArrowRightLeft className="h-2.5 w-2.5" />
                                <span>
                                  {isAr ? 'غير مخصص:' : 'Unalloc:'}{' '}
                                  {supplierPaymentPools.bySupplier[
                                    rec.supplierId
                                  ].totalReadyToAllocate.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                                </span>
                              </button>
                            )}
                            {supplierPaymentPools.bySupplier[rec.supplierId]?.totalPending > 0.01 && (
                              <div
                                className="mt-1 text-[10px] font-semibold text-amber-700"
                                title={isAr ? 'دفعات قيد التنفيذ أو الاعتماد' : 'Payments pending clearing or approval'}
                              >
                                {isAr ? 'معلق:' : 'Pending:'}{' '}
                                {supplierPaymentPools.bySupplier[rec.supplierId].totalPending.toLocaleString('en-US', {
                                  maximumFractionDigits: 0,
                                })}
                              </div>
                            )}
                          </td>

                          {/* Tranche & Payment Terms */}
                          <td
                            className="p-3 align-top"
                            title={
                              rec.baseDateType === 'advance_payment'
                                ? isAr
                                  ? 'تستحق عند أمر الشراء / قبل التوريد'
                                  : 'Due upon PO / before delivery'
                                : rec.baseDateType === 'end_of_month'
                                ? isAr
                                  ? `${rec.graceDays} يوم من نهاية شهر التوريد`
                                  : `${rec.graceDays} days from end of supply month`
                                : isAr
                                ? `${rec.graceDays} يوم من تاريخ التوريد (${rec.sourceDate})`
                                : `${rec.graceDays} days from supply date (${rec.sourceDate})`
                            }
                          >
                            <div className="font-bold text-slate-800">
                              {isPoAdv
                                ? isAr
                                  ? `مقدم (${rec.percent}%)`
                                  : `Adv (${rec.percent}%)`
                                : isAr
                                ? `${rec.trancheIndex}/${rec.tranchesCount} (${rec.percent}%)`
                                : `${rec.trancheIndex}/${rec.tranchesCount} (${rec.percent}%)`}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {rec.baseDateType === 'advance_payment'
                                ? isAr
                                  ? 'أمر شراء'
                                  : 'On PO'
                                : rec.baseDateType === 'end_of_month'
                                ? isAr
                                  ? `+${rec.graceDays}ي نهاية شهر`
                                  : `+${rec.graceDays}d EOM`
                                : isAr
                                ? `+${rec.graceDays}ي توريد`
                                : `+${rec.graceDays}d supply`}
                            </div>
                          </td>

                          {/* Tax Invoice / Credit Note */}
                          <td className="p-3 align-top">
                            {rec.isTaxOfficial ? (
                              <div>
                                <span
                                  title={
                                    isReturn
                                      ? isAr ? 'إشعار دائن ضريبي' : 'Tax Credit Note'
                                      : isAr ? 'فاتورة ضريبية (14%)' : 'Tax Invoice (14%)'
                                  }
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200"
                                >
                                  {isReturn
                                    ? isAr ? 'إشعار دائن' : 'Credit Note'
                                    : isAr ? 'ضريبي 14%' : 'Tax 14%'}
                                </span>
                                <div className="mt-1">
                                  {rec.invoiceNumber ? (
                                    <CopyableCode code={rec.invoiceNumber} />
                                  ) : (
                                    <span className="text-[10px] text-slate-400">
                                      {isAr ? 'بدون رقم' : 'No Number'}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {isAr ? 'استلام' : 'Receipt'}
                              </span>
                            )}
                          </td>

                          {/* Financial Amounts */}
                          {canViewPrices && canViewTotals && (
                            <>
                              <td className="p-3 align-top font-mono">
                                <div
                                  className={`font-bold ${
                                    isReturn ? 'text-amber-700' : 'text-slate-900'
                                  }`}
                                >
                                  {rec.originalDueAmount.toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}{' '}
                                  <span className="text-[10px] font-sans font-normal text-slate-500">
                                    {isAr ? 'ج.م' : 'EGP'}
                                  </span>
                                </div>
                              </td>

                              <td className="p-3 align-top font-mono">
                                <div className="font-bold text-emerald-700">
                                  {rec.paidAmount.toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}
                                </div>
                                {rec.prePaidViaPoAdvanceAmount > 0 && (
                                  <div
                                    title={isAr ? 'مخصوم تلقائياً من دفعة مقدمة لأمر الشراء' : 'Auto-deducted from PO advance payment'}
                                    className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold bg-indigo-50 text-indigo-800 border border-indigo-200"
                                  >
                                    <ShieldCheck className="h-2.5 w-2.5" />
                                    <span>
                                      {isAr
                                        ? `مقدم PO: ${rec.prePaidViaPoAdvanceAmount.toLocaleString()}`
                                        : `PO Adv: ${rec.prePaidViaPoAdvanceAmount.toLocaleString()}`}
                                    </span>
                                  </div>
                                )}
                              </td>

                              <td className="p-3 align-top font-mono">
                                <div
                                  className={`font-black text-sm ${
                                    rec.status === 'closed'
                                      ? 'text-slate-400 line-through'
                                      : isReturn
                                      ? 'text-amber-700'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {rec.remainingAmount.toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}
                                </div>
                              </td>
                            </>
                          )}

                          {/* Status & Payment Method */}
                          <td className="p-3 align-top text-center">
                            {rec.status === 'closed' ? (
                              <span
                                title={isAr ? 'مغلق بالكامل' : 'Fully Closed'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                {isAr ? 'مغلق' : 'Closed'}
                              </span>
                            ) : rec.status === 'partially_closed' ? (
                              <span
                                title={isAr ? 'مغلق جزئياً' : 'Partially Closed'}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300"
                              >
                                <Clock className="h-3 w-3" />
                                {isAr ? 'جزئي' : 'Partial'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                                {isAr ? 'مفتوح' : 'Open'}
                              </span>
                            )}

                            {rec.lastPaymentSource && (
                              <div
                                className="text-[10px] text-slate-500 mt-1 max-w-[140px] mx-auto truncate"
                                title={rec.lastPaymentSource}
                              >
                                {rec.lastPaymentSource}
                              </div>
                            )}
                          </td>

                          {/* 1% WHT Certificate Column */}
                          <td className="p-3 align-top text-center">
                            {rec.isWhtApplicable ? (
                              <div className="space-y-1 flex flex-col items-center">
                                <div className="font-mono text-[11px] font-bold text-slate-700">
                                  {Math.abs(rec.docTotalWht).toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}{' '}
                                  {isAr ? 'ج.م' : 'EGP'}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleOpenOrIssueWhtNote(rec)}
                                  title={
                                    whtNote
                                      ? isAr ? `طباعة إشعار الخصم (${whtNote.serialNumber})` : `Print WHT Certificate (${whtNote.serialNumber})`
                                      : isAr ? 'إصدار إشعار خصم وإضافة 1%' : 'Issue 1% WHT Certificate'
                                  }
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer border ${
                                    whtNote
                                      ? 'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-300'
                                      : 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
                                  }`}
                                >
                                  <Printer className="h-3 w-3" />
                                  <span>
                                    {whtNote
                                      ? isAr ? 'طباعة' : 'Print'
                                      : isAr ? 'إصدار 1%' : 'Issue WHT'}
                                  </span>
                                </button>
                                {whtNote?.serialNumber && (
                                  <CopyableCode code={whtNote.serialNumber} />
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400">—</span>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="p-3 align-top text-center">
                            <div className="flex items-center justify-center gap-1">
                              <RowCommentButton
                                docId={rec.id}
                                docNumber={rec.id}
                                tab="dues_tracking"
                                module="finance"
                                subTab={activeSubTab}
                              />

                              <RowActionMenu
                                isAr={isAr}
                                items={[
                                  {
                                    key: 'settle',
                                    label: isAr ? 'تسوية' : 'Settle',
                                    icon: CheckCircle2,
                                    tone: 'success',
                                    hidden: !(rec.status !== 'closed' && canSettleDues),
                                    onClick: () => handleOpenPaymentModal([rec]),
                                  },
                                  {
                                    key: 'history',
                                    label: isAr ? 'السجل' : 'History',
                                    icon: History,
                                    tone: 'primary',
                                    hidden: !(rec.paymentsHistory?.length > 0 || rec.prePaidViaPoAdvanceAmount > 0),
                                    onClick: () => setHistoryModalTranche(rec),
                                  },
                                  {
                                    key: 'consolidated_voucher',
                                    label: isAr ? 'سند مجمع' : 'GRN Voucher',
                                    icon: Printer,
                                    tone: 'primary',
                                    hidden: !allDuesRecords.some(
                                      (r) =>
                                        r.docId === rec.docId &&
                                        (r.paymentsHistory || []).some((p) => !p.reversed)
                                    ),
                                    onClick: () => handleOpenConsolidatedGrnVoucher(rec),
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
            )}
            </div>
            </div>
          </>
        )}
      </div>

      {/* MULTI-RECORD BATCH PAYMENT & CHRONOLOGICAL ALLOCATION MODAL */}
      {isPaymentModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <Wallet className="h-5 w-5 text-emerald-400" />
                <div>
                  <h3
                    className="font-bold text-sm"
                    title={isAr
                      ? 'اختر السجلات المفتوحة ليتم ترتيبها زمنياً حسب تاريخ الاستحقاق مع إمكانية الإغلاق الجزئي ومنع الصرف الزائد'
                      : 'Select open records sorted chronologically by due date with partial closure support and strict overpayment prevention'}
                  >
                    {isAr ? 'تسوية مستحقات المورد' : 'Supplier Payment Settlement'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPaymentModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmBatchPayment} className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Step 1: Select Supplier & Multi-Select Unpaid/Incomplete Records */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="md:col-span-5">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {isAr ? 'المورد *' : 'Supplier *'}
                  </label>
                  <SearchableSelect
                    options={modalSupplierOptions}
                    value={modalSupplierId}
                    onChange={(newSupId) => {
                      setModalSupplierId(newSupId);
                      setModalSelectedIds([]);
                      setModalReleaseAmounts({});
                      setInlineClampWarning('');
                    }}
                    placeholder={isAr ? 'اختر المورد' : 'Select supplier'}
                  />
                </div>

                {/* Multi-Select Dropdown for Unpaid / Incomplete Records */}
                <div className="md:col-span-7 relative">
                  <label
                    className="block text-xs font-bold text-slate-700 mb-1.5"
                    title={isAr ? 'اختيار متعدد للسجلات والدفعات غير المكتملة للمورد' : 'Multi-select unpaid or incomplete records for supplier'}
                  >
                    {isAr ? 'السجلات المفتوحة *' : 'Open Records *'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsRecordDropdownOpen((o) => !o)}
                    className="w-full flex items-center justify-between px-3.5 py-2 bg-white border border-slate-300 hover:border-emerald-500 rounded-xl text-xs font-bold text-slate-800 transition cursor-pointer"
                  >
                    <span className="truncate">
                      {modalSelectedIds.length === 0
                        ? isAr
                          ? `اختر (${supplierOpenRecords.length})`
                          : `Select (${supplierOpenRecords.length})`
                        : isAr
                        ? `محدد (${modalSelectedIds.length})`
                        : `Selected (${modalSelectedIds.length})`}
                    </span>
                    <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                  </button>

                  {isRecordDropdownOpen && (
                    <div className="absolute z-30 mt-1 w-full bg-white border border-slate-300 rounded-xl shadow-xl max-h-64 flex flex-col overflow-hidden">
                      <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
                        <Search className="h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          value={recordDropdownSearch}
                          onChange={(e) => setRecordDropdownSearch(e.target.value)}
                          placeholder={isAr ? 'بحث...' : 'Search...'}
                          className="w-full text-xs bg-transparent focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const allIds = supplierOpenRecords.map((r) => r.id);
                            const allAmts = {};
                            supplierOpenRecords.forEach((r) => {
                              allAmts[r.id] = r.remainingAmount;
                            });
                            setModalSelectedIds(allIds);
                            setModalReleaseAmounts(allAmts);
                          }}
                          className="text-[10px] font-bold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
                        >
                          {isAr ? 'تحديد الكل' : 'Select All'}
                        </button>
                      </div>

                      <div className="overflow-y-auto divide-y divide-slate-100 p-1">
                        {supplierOpenRecords
                          .filter((r) => {
                            if (!recordDropdownSearch.trim()) return true;
                            const q = recordDropdownSearch.toLowerCase();
                            return (
                              r.id.toLowerCase().includes(q) ||
                              r.invoiceNumber?.toLowerCase().includes(q) ||
                              r.dueDate?.includes(q)
                            );
                          })
                          .map((rec) => {
                            const selected = modalSelectedIds.includes(rec.id);
                            const isRet = rec.docType === 'return';
                            const isPo = rec.docType === 'po_advance';
                            return (
                              <div
                                key={rec.id}
                                onClick={() => handleToggleModalRecord(rec)}
                                className={`flex items-center justify-between p-2 rounded-lg text-xs cursor-pointer transition ${
                                  selected ? 'bg-emerald-50 text-emerald-950 font-bold' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  {selected ? (
                                    <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                                  ) : (
                                    <Square className="h-4 w-4 text-slate-400 shrink-0" />
                                  )}
                                  <div>
                                    <div className="font-mono font-bold flex items-center gap-1.5">
                                      <span>{rec.dueDate}</span>
                                      <span
                                        className={`px-1.5 py-0.2 rounded font-sans text-[10px] ${
                                          isRet
                                            ? 'bg-amber-100 text-amber-800'
                                            : isPo
                                            ? 'bg-indigo-100 text-indigo-800'
                                            : 'bg-emerald-100 text-emerald-800'
                                        }`}
                                      >
                                        {isRet
                                          ? isAr ? 'مرتجع' : 'RTN'
                                          : isPo
                                          ? isAr ? 'مقدم PO' : 'PO Adv'
                                          : `GRN (${rec.trancheIndex}/${rec.tranchesCount})`}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                      <CopyableCode code={rec.id} />
                                      {rec.invoiceNumber && <CopyableCode code={rec.invoiceNumber} prefix="#" />}
                                    </div>
                                  </div>
                                </div>
                                <div
                                  className={`font-mono font-bold ${
                                    isRet ? 'text-amber-700' : 'text-slate-900'
                                  }`}
                                >
                                  {rec.remainingAmount.toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}{' '}
                                  {isAr ? 'ج.م' : 'EGP'}
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Inline Strict Overpayment Prevention Alert */}
              {inlineClampWarning && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-2 text-xs font-bold text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>{inlineClampWarning}</span>
                </div>
              )}

              {/* Step 2: Chronological Selected Records Breakdown Table */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <h4
                    className="text-xs font-extrabold text-slate-800"
                    title={isAr
                      ? 'الدفعات مرتبة زمنياً من الأقدم للأبعد استحقاقاً. يمكنك تعديل المبلغ لأي سجل للإغلاق الجزئي.'
                      : 'Sorted chronologically by due date. Adjust the amount on any row to leave a partial balance.'}
                  >
                    {isAr ? 'توزيع الدفعات' : 'Payment Allocation'}
                  </h4>
                  <span
                    title={isAr
                      ? 'الدفعات مرتبة زمنياً من الأقدم للأبعد استحقاقاً. يمكنك تعديل المبلغ لأي سجل للإغلاق الجزئي.'
                      : 'Sorted chronologically by due date. Adjust the amount on any row to leave a partial balance.'}
                    className="text-slate-400 hover:text-slate-600 cursor-help"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </span>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <th className="p-2.5 text-start">{isAr ? 'الاستحقاق / السجل' : 'Due / Record'}</th>
                        <th className="p-2.5 text-start">{isAr ? 'المرجع' : 'Reference'}</th>
                        <th
                          className="p-2.5 text-start"
                          title={isAr ? 'صافي المستحق أو المرتجع المتبقي (للقراءة فقط)' : 'Net remaining due or return (read-only)'}
                        >
                          {isAr ? 'المتبقي' : 'Remaining'}
                        </th>
                        <th
                          className="p-2.5 text-start w-48"
                          title={isAr ? 'المبلغ المراد صرفه أو خصمه من هذا السجل' : 'Amount to release or deduct'}
                        >
                          {isAr ? 'المبلغ *' : 'Amount *'}
                        </th>
                        <th className="p-2.5 text-center">{isAr ? 'الحالة' : 'Result'}</th>
                        <th className="p-2.5 text-center w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {modalChronologicalRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-400 font-semibold">
                            {isAr
                              ? 'اختر سجلاً واحداً على الأقل.'
                              : 'Select at least one record.'}
                          </td>
                        </tr>
                      ) : (
                        modalChronologicalRows.map((row, idx) => {
                          const isRet = row.docType === 'return';
                          const currentRelease = Number(modalReleaseAmounts[row.id]) || 0;
                          const remAfter = round2(row.remainingAmount - currentRelease);
                          const willBeClosed = Math.abs(remAfter) <= 0.009;

                          return (
                            <tr
                              key={row.id}
                              className={isRet ? 'bg-amber-50/40' : idx === modalChronologicalRows.length - 1 ? 'bg-slate-50/60' : ''}
                            >
                              <td className="p-2.5">
                                <div className="font-mono font-bold text-slate-900 flex items-center gap-1.5">
                                  <span>{row.dueDate}</span>
                                  {idx === modalChronologicalRows.length - 1 && modalChronologicalRows.length > 1 && (
                                    <span
                                      title={isAr ? 'الأبعد استحقاقاً' : 'Furthest Due Date'}
                                      className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-sans"
                                    >
                                      {isAr ? 'الأبعد' : 'Latest'}
                                    </span>
                                  )}
                                </div>
                                <CopyableCode code={row.id} />
                              </td>

                              <td className="p-2.5">
                                <div className="text-[11px] font-semibold text-slate-700">
                                  {isRet
                                    ? isAr ? 'مرتجع' : 'Return'
                                    : row.docType === 'po_advance'
                                    ? isAr ? 'مقدم PO' : 'PO Advance'
                                    : isAr
                                    ? `دفعة ${row.trancheIndex}/${row.tranchesCount}`
                                    : `Tranche ${row.trancheIndex}/${row.tranchesCount}`}
                                </div>
                                {(row.invoiceNumber || (row.docType === 'po_advance' && row.poId)) && (
                                  <CopyableCode code={row.docType === 'po_advance' ? row.poId : row.invoiceNumber} />
                                )}
                              </td>

                              <td className="p-2.5 font-mono font-bold">
                                <span className={isRet ? 'text-amber-700' : 'text-slate-900'}>
                                  {row.remainingAmount.toLocaleString('en-US', {
                                    minimumFractionDigits: 2
                                  })}{' '}
                                  {isAr ? 'ج.م' : 'EGP'}
                                </span>
                              </td>

                              <td className="p-2.5">
                                <input
                                  type="number"
                                  placeholder="0"
                                  step="0.01"
                                  value={modalReleaseAmounts[row.id] ?? ''}
                                  onChange={(e) => handleReleaseAmountChange(row, e.target.value)}
                                  className={`w-full p-1.5 border rounded-lg font-mono font-bold text-xs text-center focus:outline-none focus:ring-2 ${
                                    isRet
                                      ? 'border-amber-300 bg-amber-50 text-amber-900 focus:ring-amber-500'
                                      : 'border-emerald-300 bg-white text-slate-900 focus:ring-emerald-500'
                                  }`}
                                />
                              </td>

                              <td className="p-2.5 text-center">
                                {willBeClosed ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                    <CheckCircle2 className="h-3 w-3" />
                                    {isAr ? 'كلي' : 'Full'}
                                  </span>
                                ) : (
                                  <div className="space-y-0.5">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900">
                                      {isAr ? 'جزئي' : 'Partial'}
                                    </span>
                                    <div className="text-[10px] font-mono text-slate-500">
                                      {isAr ? 'يتبقى:' : 'Rem:'} {remAfter.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                    </div>
                                  </div>
                                )}
                              </td>

                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleToggleModalRecord(row)}
                                  className="text-slate-400 hover:text-rose-600 transition cursor-pointer"
                                  title={isAr ? 'إزالة من الدفعة' : 'Remove row'}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Summary Totals Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-900 text-white p-3.5 rounded-xl text-xs">
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      {isAr ? 'الاستحقاقات (+)' : 'Dues (+)'}
                    </span>
                    <span className="font-mono font-bold text-sm text-emerald-400">
                      {modalBatchSummary.totalPositiveRelease.toLocaleString('en-US', {
                        minimumFractionDigits: 2
                      })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      {isAr ? 'المرتجعات (-)' : 'Returns (-)'}
                    </span>
                    <span className="font-mono font-bold text-sm text-amber-400">
                      -{modalBatchSummary.totalReturnDeduction.toLocaleString('en-US', {
                        minimumFractionDigits: 2
                      })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </span>
                  </div>
                  <div className="sm:text-end">
                    <span className="text-slate-300 block text-[10px] font-bold">
                      {isAr ? 'صافي الدفعة' : 'Net Payment'}
                    </span>
                    <span className="font-mono font-black text-base text-white">
                      {modalBatchSummary.netReleaseAmount.toLocaleString('en-US', {
                        minimumFractionDigits: 2
                      })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Step 3: Payment Method, Source & Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'تاريخ السداد *' : 'Payment Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isAr ? 'طريقة السداد *' : 'Method *'}
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => {
                      const nextMethod = e.target.value;
                      setPaymentMethod(nextMethod);
                      if (nextMethod === 'cheque' && !chequeDueDate) {
                        const trancheDates = modalChronologicalRows
                          .map((r) => String(r?.dueDate || '').trim().slice(0, 10))
                          .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
                          .sort();
                        if (trancheDates[0]) {
                          setChequeDueDate(trancheDates[0]);
                        }
                      }
                    }}
                    className="w-full p-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value="transfer">{isAr ? 'تحويل بنكي' : 'Bank Transfer'}</option>
                    <option value="cheque">{isAr ? 'شيك بنكي' : 'Cheque'}</option>
                    <option value="cash">{isAr ? 'نقدي' : 'Cash'}</option>
                    <option value="prepared">{isAr ? 'إذن مُجهز' : 'Prepared Voucher'}</option>
                  </select>
                </div>

                {/* Dynamic Source Selector */}
                {paymentMethod === 'prepared' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isAr ? 'ملاحظات' : 'Notes'}
                    </label>
                    <input
                      type="text"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                      placeholder={isAr ? 'اختياري...' : 'Optional...'}
                      className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white"
                    />
                  </div>
                ) : paymentMethod === 'cash' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isAr ? 'الخزينة *' : 'Cash Safe *'}
                    </label>
                    <AdaptiveSelect
                      options={cashSafes.map((s) => ({
                        value: s.id,
                        label: `${isAr ? s.nameAr : s.nameEn || s.nameAr} (${s.id})`,
                        sublabel: `${Number(s.balances?.EGP?.currentBalance ?? s.currentBalance ?? 0).toLocaleString()} EGP`,
                      }))}
                      value={sourceSafeId}
                      onChange={(val) => setSourceSafeId(val)}
                      placeholder={isAr ? 'اختر الخزينة' : 'Select safe'}
                      isAr={isAr}
                      className="w-full p-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                    />
                  </div>
                ) : (
                  <div>
                    <label
                      className="block text-xs font-bold text-slate-700 mb-1"
                      title={isAr ? 'الحسابات الجارية غير المرتبطة بـ CPS معروضة أولاً' : 'Current non-CPS accounts listed first'}
                    >
                      {isAr ? 'الحساب البنكي *' : 'Bank Account *'}
                    </label>
                    <AdaptiveSelect
                      options={bankAccounts.map((b) => ({
                        value: b.id,
                        label: isAr
                          ? (b.bankNameAr || b.accountLabel || b.bankNameEn || b.id)
                          : (b.accountLabel || b.bankNameEn || b.bankNameAr || b.id),
                        sublabel: `${b.accountNumber || b.id} • ${b.currency || 'EGP'}${b.isCps ? ' • CPS' : ''}`,
                      }))}
                      value={sourceBankId}
                      onChange={(val) => {
                        setSourceBankId(val);
                        setChequeBookId('');
                      }}
                      placeholder={isAr ? 'اختر البنك' : 'Select bank'}
                      isAr={isAr}
                      className="w-full p-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                    />
                  </div>
                )}
              </div>

              {/* Execution Workflow Notice */}
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 font-semibold"
                title={
                  paymentMethod === 'prepared'
                    ? (isAr
                        ? 'سيتم حجز الأقساط وإصدار إذن سداد مُجهز (بدون اختيار خزينة أو بنك الآن) ليتمكن مسؤول الخزينة أو البنوك من اختياره وربطه تلقائياً عند السداد.'
                        : 'Tranches will be reserved and an Open Prepared Voucher will be issued so Cash Safe / Bank operators can select and pay it later.')
                    : paymentMethod === 'cash'
                    ? (isAr
                        ? 'سيتم حجز الأقساط فوراً وإنشاء إذن صرف نقدي معلق ومهمة اعتماد لأمين الخزينة في تبويب الخزائن لإتمام الصرف.'
                        : 'Tranches will be reserved and a pending Cash Voucher + Action Task will be created in Cash Safes for cashier approval.')
                    : (isAr
                        ? 'سيتم حجز الأقساط فوراً وإنشاء حركة بنكية معلقة (Not Yet) ومهمة تنفيذ في تبويب البنوك حتى تأكيد الصرف (Done). عند الرفض أو الإلغاء تعود الأقساط مفتوحة تلقائياً.'
                        : 'Tranches will be reserved and a pending Bank Transaction (Not Yet) + Action Task will be created in Banks until confirmed Done. Rejecting/cancelling automatically restores the tranches.')
                }
              >
                <Info className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                <span>
                  {paymentMethod === 'prepared'
                    ? (isAr ? 'إذن مُجهز يُربط لاحقاً عند الصرف' : 'Prepared voucher; linked on payout')
                    : paymentMethod === 'cash'
                    ? (isAr ? 'ينشئ إذن صرف معلق في الخزائن' : 'Creates pending voucher in Safes')
                    : (isAr ? 'ينشئ حركة معلقة في البنوك' : 'Creates pending tx in Banks')}
                </span>
              </div>

              {/* Extra Method Details: Transfer Reference or Cheque Number & Maturity Date */}
              {paymentMethod === 'transfer' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div>
                    <label
                      className="block text-xs font-bold text-slate-700 mb-1"
                      title={isAr ? 'رقم مرجع التحويل البنكي أو السويفت' : 'Bank transfer or SWIFT reference number'}
                    >
                      {isAr ? 'مرجع التحويل' : 'Transfer Ref'}
                    </label>
                    <input
                      type="text"
                      value={transferRefNumber}
                      onChange={(e) => setTransferRefNumber(e.target.value)}
                      placeholder="TRF-..."
                      className="w-full p-2 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {isAr ? 'ملاحظات' : 'Notes'}
                    </label>
                    <input
                      type="text"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                      placeholder={isAr ? 'اختياري...' : 'Optional...'}
                      className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white"
                    />
                  </div>
                </div>
              )}

              {paymentMethod === 'cheque' && (
                <div className="space-y-3 bg-amber-50/60 p-3 rounded-xl border border-amber-200">
                  {accountChequeBooks.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2.5 border-b border-amber-200/70">
                      <div>
                        <label
                          className="block text-xs font-bold text-amber-900 mb-1"
                          title={isAr ? 'اختيار دفتر الشيكات (اختياري)' : 'Select cheque book (optional)'}
                        >
                          {isAr ? 'دفتر الشيكات' : 'Cheque Book'}
                        </label>
                        <AdaptiveSelect
                          options={[
                            { value: '', label: isAr ? 'إدخال يدوي' : 'Manual Entry' },
                            ...accountChequeBooks.map((bk) => ({
                              value: bk.id,
                              label: `${bk.fromSerial} → ${bk.toSerial}`,
                              sublabel: bk.id,
                            })),
                          ]}
                          value={chequeBookId}
                          onChange={(val) => setChequeBookId(val)}
                          placeholder={isAr ? 'اختر الدفتر' : 'Select book'}
                          isAr={isAr}
                          className="w-full p-2 border border-amber-300 rounded-xl text-xs font-bold bg-white"
                        />
                      </div>
                      {availableChequeLeaves.length > 0 && (
                        <div>
                          <label
                            className="block text-xs font-bold text-amber-900 mb-1"
                            title={isAr ? 'اختر ورقة شيك غير مستخدمة' : 'Pick an unused cheque leaf'}
                          >
                            {isAr ? 'ورقة الشيك *' : 'Cheque Leaf *'}
                          </label>
                          <AdaptiveSelect
                            options={[
                              { value: '', label: isAr ? 'اختر الورقة' : 'Select serial' },
                              ...availableChequeLeaves.map((item) => ({
                                value: item.serial,
                                label: item.serial,
                                badgeText: item.used ? (isAr ? 'مستخدم' : 'Used') : '',
                                isLinked: item.used,
                                disabled: item.used,
                              })),
                            ]}
                            value={chequeNumber}
                            onChange={(val) => setChequeNumber(val)}
                            placeholder={isAr ? 'رقم الشيك...' : 'Cheque serial...'}
                            isAr={isAr}
                            className="w-full p-2 border border-amber-300 rounded-xl text-xs font-mono font-bold bg-white"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-amber-900 mb-1">
                        {isAr ? 'رقم الشيك *' : 'Cheque No. *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={chequeNumber}
                        onChange={(e) => setChequeNumber(e.target.value)}
                        placeholder={isAr ? 'رقم الشيك' : 'Cheque no.'}
                        className="w-full p-2 border border-amber-300 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-amber-900 mb-1">
                        {isAr ? 'تاريخ الاستحقاق' : 'Maturity Date'}
                      </label>
                      <input
                        type="date"
                        value={chequeDueDate}
                        onChange={(e) => setChequeDueDate(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-amber-900 mb-1">
                        {isAr ? 'ملاحظات' : 'Notes'}
                      </label>
                      <input
                        type="text"
                        value={paymentNotes}
                        onChange={(e) => setPaymentNotes(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-xl text-xs bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {paymentMethod === 'cash' && (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-emerald-50/60 p-3 rounded-xl border border-emerald-200 text-xs">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-xs font-bold text-emerald-900 mb-1">
                      {isAr ? 'ملاحظات' : 'Notes'}
                    </label>
                    <input
                      type="text"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                      placeholder={isAr ? 'اختياري...' : 'Optional...'}
                      className="w-full p-2 border border-emerald-300 rounded-xl text-xs bg-white"
                    />
                  </div>
                  {sourceSafeId && (
                    <button
                      type="button"
                      title={isAr ? 'فتح سند صرف خزينة بفئات النقدية' : 'Open cash safe denomination voucher'}
                      onClick={() => {
                        const safeObj = cashSafes.find((s) => s.id === sourceSafeId);
                        if (safeObj) setCashVoucherModalSafe(safeObj);
                      }}
                      className="px-3 py-2 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold transition cursor-pointer"
                    >
                      {isAr ? 'سند صرف خزينة' : 'Cash Voucher'}
                    </button>
                  )}
                </div>
              )}

              {/* Optional Receipt Attachment */}
              <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs">
                <div className="flex items-center gap-2">
                  <Paperclip className="h-4 w-4 text-slate-400" />
                  <span
                    className="font-semibold text-slate-700"
                    title={isAr ? 'إرفاق صورة التحويل أو الشيك أو الإيصال (اختياري)' : 'Attach transfer slip, cheque, or receipt (optional)'}
                  >
                    {paymentAttachment
                      ? paymentAttachment.fileName || (isAr ? 'تم الإرفاق' : 'Attached')
                      : isAr
                      ? 'إرفاق إيصال'
                      : 'Attach Receipt'}
                  </span>
                </div>
                <SplitUploadQrButton
                  isAr={isAr}
                  size="sm"
                  accept="image/*,.pdf"
                  label={isAr ? 'اختيار ملف' : 'Upload'}
                  sessionLabel={isAr ? 'مستند سداد المورد' : 'Supplier Payment Slip'}
                  currentUser={currentUser}
                  onFileSelect={async (file) => {
                    try {
                      const data = await fileToDataUrl(file);
                      if (data) setPaymentAttachment(data);
                    } catch (err) {
                      showAlert(
                        isAr ? 'تعذر إرفاق الملف' : 'Attachment Failed',
                        err?.message || (isAr ? 'حدث خطأ أثناء معالجة الملف.' : 'Failed to process file.')
                      );
                    }
                  }}
                  className="min-w-[130px]"
                />
              </div>

              {/* Modal Footer Buttons */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsPaymentModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSavingPayment || modalChronologicalRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-5 py-2 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-xs"
                >
                  {isSavingPayment && <PeacockLoader size="xxs" inline variant="white" />}
                  <span>
                    {isSavingPayment
                      ? isAr ? 'جاري الحفظ...' : 'Saving...'
                      : isAr
                      ? `اعتماد (${modalBatchSummary.netReleaseAmount.toLocaleString('en-US', {
                          minimumFractionDigits: 2
                        })} ج.م)`
                      : `Confirm (${modalBatchSummary.netReleaseAmount.toLocaleString('en-US', {
                          minimumFractionDigits: 2
                        })} EGP)`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PAYMENT HISTORY MODAL FOR A SPECIFIC TRANCHE */}
      {historyModalTranche && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-xl w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <History className="h-4 w-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-bold text-sm">{isAr ? 'سجل التسويات' : 'Settlement History'}</h3>
                  <CopyableCode code={historyModalTranche.id} className="text-slate-300 hover:text-white" />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalTranche(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto text-xs">
              {historyModalTranche.prePaidViaPoAdvanceAmount > 0 && (
                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-indigo-900">
                      {isAr ? 'مخصوم من مقدم PO' : 'PO Advance Applied'}
                    </div>
                    <CopyableCode code={historyModalTranche.poId} className="text-indigo-700" />
                    <div className="text-[11px] text-indigo-700 mt-0.5">
                      {isAr
                        ? 'خُصمت تلقائياً عند الاستلام لمنع التكرار'
                        : 'Auto-applied on receipt to prevent double payment'}
                    </div>
                  </div>
                  <span className="font-mono font-black text-indigo-900 text-sm shrink-0">
                    {historyModalTranche.prePaidViaPoAdvanceAmount.toLocaleString('en-US', {
                      minimumFractionDigits: 2
                    })}{' '}
                    {isAr ? 'ج.م' : 'EGP'}
                  </span>
                </div>
              )}

              {(historyModalTranche.paymentsHistory || []).map((p, idx) => {
                const batchDoc = paymentBatches.find((b) => b.id === p.batchId);
                const execStatus = p.reversed
                  ? 'reversed'
                  : batchDoc?.executionStatus || 'completed';
                const linkedBankTxId = p.linkedBankTxId || batchDoc?.linkedBankTxId;
                const linkedCashVoucherId = p.linkedCashVoucherId || batchDoc?.linkedCashVoucherId;
                return (
                  <div
                    key={idx}
                    className={`p-3 border rounded-xl flex items-center justify-between gap-2 ${
                      p.reversed ? 'bg-rose-50/50 border-rose-200 opacity-75' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                        <span>{p.paymentDate}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${
                            execStatus === 'completed'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : execStatus === 'pending_execution'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-rose-100 text-rose-800 border-rose-200'
                          }`}
                        >
                          {execStatus === 'completed'
                            ? isAr ? 'منفذة' : 'Done'
                            : execStatus === 'pending_execution'
                              ? isAr ? 'معلقة' : 'Pending'
                              : isAr ? 'ملغاة' : 'Reversed'}
                        </span>
                        <span className="text-slate-600 font-semibold truncate">{p.sourceLabel}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                        <CopyableCode code={p.batchId} />
                        <span>• {p.recordedBy}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setActivePaymentSlip({
                              voucherTarget: {
                                sourceType: linkedBankTxId ? 'bank_tx' : 'dues_batch',
                                sourceId: linkedBankTxId || p.batchId,
                                bankTxId: linkedBankTxId || '',
                                duesBatchId: p.batchId || '',
                                cashTxId: linkedCashVoucherId || '',
                                channel:
                                  (p.paymentMethod || batchDoc?.paymentMethod) === 'cheque'
                                    ? 'bank_cheque'
                                    : (p.paymentMethod || batchDoc?.paymentMethod) === 'cash'
                                    ? 'cash_voucher'
                                    : 'bank_transfer',
                                amount: Number(batchDoc?.netReleaseAmount || p.amount || 0),
                                paymentDate: p.paymentDate || '',
                                dueDate: batchDoc?.chequeDueDate || '',
                                refNumber: batchDoc?.chequeNumber || batchDoc?.transferRefNumber || '',
                                accountLabel: p.sourceLabel || '',
                                supplierId: historyModalTranche.supplierId || '',
                                supplierName: historyModalTranche.supplierName || '',
                                notes: p.notes || '',
                                allocatedItems: batchDoc?.allocatedItems || [],
                              },
                              supplier: suppliersById[historyModalTranche.supplierId] || null,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-bold cursor-pointer"
                        >
                          <Printer className="h-3 w-3" />
                          <span>{isAr ? 'السند' : 'Voucher'}</span>
                        </button>
                        {linkedBankTxId && (
                          <button
                            type="button"
                            title={isAr ? `فتح في البنوك (${linkedBankTxId})` : `Open in Banks (${linkedBankTxId})`}
                            onClick={() => {
                              window.__appFocusBankTxId = linkedBankTxId;
                              window.dispatchEvent(new CustomEvent('app_focus_bank_tx', { detail: { txId: linkedBankTxId } }));
                              window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }));
                              setHistoryModalTranche(null);
                            }}
                            className="text-indigo-700 hover:underline font-bold cursor-pointer"
                          >
                            {isAr ? 'البنك' : 'Bank'}
                          </button>
                        )}
                        {linkedCashVoucherId && (
                          <button
                            type="button"
                            title={isAr ? `فتح في الخزائن (${linkedCashVoucherId})` : `Open in Cash Safes (${linkedCashVoucherId})`}
                            onClick={() => {
                              window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }));
                              setHistoryModalTranche(null);
                            }}
                            className="text-emerald-700 hover:underline font-bold cursor-pointer"
                          >
                            {isAr ? 'الخزينة' : 'Safe'}
                          </button>
                        )}
                      </div>
                      {p.notes && <div className="text-[11px] text-slate-600">{p.notes}</div>}
                    </div>
                    <div className={`font-mono font-black text-sm shrink-0 ${p.reversed ? 'text-rose-600 line-through' : 'text-emerald-700'}`}>
                      {Number(p.amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                      {isAr ? 'ج.م' : 'EGP'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* OPTIONAL LINKED CASH SAFE VOUCHER MODAL */}
      {cashVoucherModalSafe && (
        <CashVoucherModal
          safe={cashVoucherModalSafe}
          allSafes={cashSafes}
          suppliersList={suppliers}
          clientsList={cashVoucherModalContext.clientsList || []}
          currentUser={currentUser}
          isOpen={Boolean(cashVoucherModalSafe)}
          initialType={cashVoucherModalContext.initialType || 'disbursement'}
          initialClientId={cashVoucherModalContext.initialClientId || ''}
          onClose={() => {
            setCashVoucherModalSafe(null);
            setCashVoucherModalContext({ initialType: 'disbursement', initialClientId: '', clientsList: [] });
          }}
          onSuccess={() => {
            setCashVoucherModalSafe(null);
            setCashVoucherModalContext({ initialType: 'disbursement', initialClientId: '', clientsList: [] });
          }}
        />
      )}

      {/* SUPPLIER EXISTING PAYMENTS ALLOCATION MODAL */}
      <SupplierPaymentsAllocationModal
        isOpen={isAllocModalOpen}
        onClose={() => setIsAllocModalOpen(false)}
        initialSupplierId={allocInitialSupplierId}
        suppliers={suppliers}
        allDuesRecords={allDuesRecords}
        supplierPaymentPools={supplierPaymentPools}
        paymentBatches={paymentBatches}
        currentUser={currentUser}
      />

      {/* A4 DUAL-HALF 1% WHT CERTIFICATE PRINT SLIP */}
      {activeWhtSlip && (
        <WhtNotePrintSlip
          isOpen={Boolean(activeWhtSlip)}
          onClose={() => setActiveWhtSlip(null)}
          whtData={activeWhtSlip.whtData}
          supplier={activeWhtSlip.supplier}
          isAr={isAr}
          onToggleDelivered={handleToggleWhtDelivered}
        />
      )}

      {/* A4 DUAL-HALF SUPPLIER PAYMENT VOUCHER & CHEQUE FRAME PRINT SLIP */}
      {activePaymentSlip && (
        <SupplierPaymentPrintSlip
          isOpen={Boolean(activePaymentSlip)}
          onClose={() => {
            setActivePaymentSlip(null);
            syncTabHashParams(['dues_tracking', 'dues'], 'finance', (params) => {
              params.delete('printVoucher');
              params.delete('printSrc');
            });
          }}
          originTab="dues_tracking"
          voucherTarget={activePaymentSlip.voucherTarget}
          supplier={activePaymentSlip.supplier}
          currentUser={currentUser}
          isAr={isAr}
        />
      )}

      {/* A4 CONSOLIDATED GRN PAYMENT VOUCHER (Strictly Grouped by Payment Date) */}
      {activeConsolidatedGrnSlip && (
        <ConsolidatedGrnPaymentPrintSlip
          isOpen={Boolean(activeConsolidatedGrnSlip)}
          onClose={() => {
            setActiveConsolidatedGrnSlip(null);
            syncTabHashParams(['dues_tracking', 'dues'], 'finance', (params) => {
              params.delete('printConsolidatedGrn');
              params.delete('printConsolidatedDate');
            });
          }}
          grnId={activeConsolidatedGrnSlip.grnId}
          invoiceNumber={activeConsolidatedGrnSlip.invoiceNumber}
          supplier={activeConsolidatedGrnSlip.supplier}
          grnTotalAmount={activeConsolidatedGrnSlip.grnTotalAmount}
          grnRemainingAmount={activeConsolidatedGrnSlip.grnRemainingAmount}
          dateGroups={activeConsolidatedGrnSlip.dateGroups}
          initialDate={activeConsolidatedGrnSlip.initialDate || ''}
          currentUser={currentUser}
          isAr={isAr}
        />
      )}

      {/* Standalone Cheque/ID & Archived Preview-Only Printed Receipt Modal */}
      <AttachmentViewerModal
        attachment={previewAttachmentState.att}
        recordAttachments={previewAttachmentState.recordAttachments}
        isOpen={Boolean(previewAttachmentState.att)}
        onClose={() => setPreviewAttachmentState({ att: null, recordAttachments: [] })}
      />
    </div>
  );
}
