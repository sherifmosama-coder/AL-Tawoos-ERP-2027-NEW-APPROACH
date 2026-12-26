import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  FileText,
  Building2,
  Users,
  Search,
  Filter,
  Calendar,
  RotateCcw,
  Printer,
  Download,
  Eye,
  CheckCircle2,
  Clock,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Scale,
  RefreshCw,
  ExternalLink,
  Check,
  X,
  Layers,
  Landmark,
  ArrowUpRight,
  ArrowDownLeft,
  FileSpreadsheet,
  Wallet
} from 'lucide-react';
import FilterToggleButton from './FilterToggleButton.jsx';
import {
  collection,
  doc,
  onSnapshot,
  query,
  orderBy
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import SearchableSelect from './SearchableSelect.jsx';
import PartnerStatementPrintSlip from './PartnerStatementPrintSlip.jsx';
import QuickDocumentPreviewModal from './shared/QuickDocumentPreviewModal.jsx';
import FolderTabs from './FolderTabs.jsx';
import CopyableCode from './CopyableCode';
import EtaPdfBadgeButton from './invoicing/EtaPdfBadgeButton.jsx';
import ClientAdvanceSettlementModal from './invoicing/ClientAdvanceSettlementModal.jsx';
import {
  DOC_TYPES,
  formatSerialWithPrefix,
  extractInvoiceSubtotalBreakdown
} from '../utils/salesInvoicingEngine.js';
import { resolveMainClientDisplayName } from '../utils/clientDirectoryHelpers.js';
import { tafqeetArabic } from '../utils/tafqeet.js';
import { triggerDatabaseRefresh } from '../utils/universalRefresh.js';
import { buildPartnerStatementData } from '../utils/partyStatementHelpers.js';
import { computeSupplierPaymentPools, computeClientReceiptPools } from '../utils/duesSyncHelpers.js';
import { useNotification } from '../context/NotificationContext';

// Predefined Period Filter Helpers
const getPeriodDates = (periodKey) => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const todayStr = now.toISOString().slice(0, 10);

  if (periodKey === 'today') {
    return { from: todayStr, to: todayStr };
  }
  if (periodKey === 'this_week') {
    const day = now.getDay(); // 0 is Sunday
    const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday start
    const monday = new Date(now.setDate(diff));
    return { from: monday.toISOString().slice(0, 10), to: todayStr };
  }
  if (periodKey === 'this_month') {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    return { from: firstDay.toISOString().slice(0, 10), to: lastDay.toISOString().slice(0, 10) };
  }
  if (periodKey === 'last_month') {
    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0);
    return { from: firstDay.toISOString().slice(0, 10), to: lastDay.toISOString().slice(0, 10) };
  }
  if (periodKey === 'this_quarter') {
    const quarter = Math.floor(month / 3);
    const firstDay = new Date(year, quarter * 3, 1);
    const lastDay = new Date(year, (quarter + 1) * 3, 0);
    return { from: firstDay.toISOString().slice(0, 10), to: lastDay.toISOString().slice(0, 10) };
  }
  if (periodKey === 'this_year') {
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  return { from: '', to: '' };
};

export default function PartnerStatementsMaster({ currentUser }) {
  const { showAlert, showPrompt } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  // 1. Data Collections State
  const [suppliersList, setSuppliersList] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [goodsReceipts, setGoodsReceipts] = useState([]);
  const [cashTransactions, setCashTransactions] = useState([]);
  const [journalEntries, setJournalEntries] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [salesInvoices, setSalesInvoices] = useState([]);
  const [clientAdvances, setClientAdvances] = useState([]);
  const [bankTransactions, setBankTransactions] = useState([]);
  const [accountingLinks, setAccountingLinks] = useState({});
  const [loading, setLoading] = useState(true);
  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin ||
    currentUser?.role === 'general_admin' ||
    currentUser?.role === 'admin'
  );

  // 2. Selection & Filter State (Synchronized with URL search/hash & cross-tab focus events)
  const [partyType, setPartyType] = useState(() => {
    if (typeof window !== 'undefined') {
      const focusObj = window.__appFocusPartyStatement;
      if (focusObj?.partyType === 'supplier' || focusObj?.partyType === 'client') {
        return focusObj.partyType;
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      const qPt = searchParams.get('partyType') || searchParams.get('subTab');
      if (qPt === 'supplier' || qPt === 'client') return qPt;
      const hashParams = getScopedHashParams(['party_statements', 'partner_statements', 'statements']);
      const hPt = hashParams.get('partyType') || hashParams.get('subTab');
      if (hPt === 'supplier' || hPt === 'client') return hPt;
    }
    return 'supplier';
  });

  const [selectedPartyId, setSelectedPartyId] = useState(() => {
    if (typeof window !== 'undefined') {
      const focusObj = window.__appFocusPartyStatement;
      if (focusObj?.partyId || focusObj?.id) {
        const target = String(focusObj.partyId || focusObj.id);
        window.__appFocusPartyStatement = null;
        return target;
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      const hashParams = getScopedHashParams(['party_statements', 'partner_statements', 'statements']);
      return (
        hashParams.get('partyId') ||
        hashParams.get('id') ||
        searchParams.get('partyId') ||
        searchParams.get('id') ||
        searchParams.get('supplierId') ||
        searchParams.get('clientId') ||
        ''
      );
    }
    return '';
  });

  const VALID_SCOPES = new Set(['combined', 'control', 'advances']);
  const [accountScope, setAccountScope] = useState(() => {
    if (typeof window !== 'undefined') {
      const focusObj = window.__appFocusPartyStatement;
      if (focusObj?.accountScope && VALID_SCOPES.has(focusObj.accountScope)) {
        return focusObj.accountScope;
      }
      const searchParams = new URLSearchParams(window.location.search || '');
      const hashParams = getScopedHashParams(['party_statements', 'partner_statements', 'statements']);
      const v =
        hashParams.get('subSubTab') ||
        hashParams.get('view') ||
        searchParams.get('subSubTab') ||
        searchParams.get('accountScope') ||
        '';
      if (VALID_SCOPES.has(v)) return v;
    }
    return 'combined';
  }); // 'combined' | 'control' | 'advances'

  // Sync partyType, accountScope & selectedPartyId into URL hash so refresh / deep-links preserve exact view
  useEffect(() => {
    syncTabHashParams(['party_statements', 'partner_statements', 'statements'], 'finance', (params) => {
      params.set('subTab', partyType);
      params.set('subSubTab', accountScope);
      params.delete('view');
      if (selectedPartyId) {
        params.set('partyId', selectedPartyId);
      } else {
        params.delete('partyId');
      }
    });
  }, [partyType, accountScope, selectedPartyId]);

  useEffect(() => {
    const syncFromHash = () => {
      const hp = getScopedHashParams(['party_statements', 'partner_statements', 'statements']);
      const hPt = hp.get('partyType') || hp.get('subTab');
      if (hPt === 'supplier' || hPt === 'client') {
        setPartyType(hPt);
      }
      const hScope = hp.get('subSubTab') || hp.get('view') || '';
      if (VALID_SCOPES.has(hScope)) {
        setAccountScope(hScope);
      }
      const hParty = hp.get('partyId') || hp.get('id');
      if (hParty !== null && hParty !== undefined && hParty !== '') {
        setSelectedPartyId(hParty);
      }
    };
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [periodPreset, setPeriodPreset] = useState('this_month');
  const [fromDate, setFromDate] = useState(() => getPeriodDates('this_month').from);
  const [toDate, setToDate] = useState(() => getPeriodDates('this_month').to);
  const [showReversed, setShowReversed] = useState(false);
  const [docTypeFilter, setDocTypeFilter] = useState('all'); // 'all' | 'grn' | 'disbursement' | 'collection' | 'journal'
  const [taxFilter, setTaxFilter] = useState('all'); // 'all' | 'tax' | 'non_tax'
  const [searchQuery, setSearchQuery] = useState('');

  // 3. Print Slip Modal & Advance Settlement State
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [quickDocPreview, setQuickDocPreview] = useState(null);
  const [settlingAdvance, setSettlingAdvance] = useState(null);
  const [reversingSettlementKey, setReversingSettlementKey] = useState('');

  // Real-time Firestore Subscriptions
  useEffect(() => {
    setLoading(true);
    const unsubSup = onSnapshot(collection(db, 'suppliers'), (snap) => {
      setSuppliersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubClients = onSnapshot(collection(db, 'clients'), (snap) => {
      setClientsList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubGrn = onSnapshot(collection(db, 'goods_receipts'), (snap) => {
      setGoodsReceipts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubCash = onSnapshot(collection(db, 'cash_transactions'), (snap) => {
      setCashTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubJe = onSnapshot(collection(db, 'journal_entries'), (snap) => {
      setJournalEntries(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubAdv = onSnapshot(collection(db, 'client_advances'), (snap) => {
      setClientAdvances(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubInv = onSnapshot(collection(db, 'sales_invoices'), (snap) => {
      setSalesInvoices(
        snap.docs
          .map((d) => ({ id: d.id, docId: d.id, ...d.data() }))
          .filter(
            (d) =>
              String(d.status || 'issued').toLowerCase() !== 'voided' &&
              String(d.status || 'issued').toLowerCase() !== 'superseded' &&
              d.isLatestVersion !== false
          )
      );
    });
    const unsubBankTxs = onSnapshot(collection(db, 'bank_transactions'), (snap) => {
      setBankTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const unsubAccLinks = onSnapshot(doc(db, 'system_config', 'accounting_links'), (snap) => {
      if (snap.exists()) setAccountingLinks(snap.data() || {});
    });
    const unsubPo = onSnapshot(collection(db, 'purchase_orders'), (snap) => {
      setPurchaseOrders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLoading(false);
    });

    const handleFocusEvent = (evt) => {
      const d = evt?.detail || {};
      if (d.partyType === 'supplier' || d.partyType === 'client') {
        setPartyType(d.partyType);
      }
      if (d.partyId || d.id) {
        setSelectedPartyId(String(d.partyId || d.id));
      }
      if (d.accountScope === 'combined' || d.accountScope === 'control' || d.accountScope === 'advances') {
        setAccountScope(d.accountScope);
      }
    };
    window.addEventListener('app_focus_party_statement', handleFocusEvent);

    return () => {
      window.removeEventListener('app_focus_party_statement', handleFocusEvent);
      unsubSup();
      unsubClients();
      unsubGrn();
      unsubCash();
      unsubJe();
      unsubAdv();
      unsubInv();
      unsubBankTxs();
      unsubAccLinks();
      unsubPo();
    };
  }, []);

  const { invoicesByOrderId, invoicesBySerial, invoicesById } = useMemo(() => {
    const byOrder = {};
    const bySerial = {};
    const byId = {};
    salesInvoices.forEach((inv) => {
      byId[inv.docId || inv.id] = inv;
      if (inv.orderId) {
        if (!byOrder[inv.orderId]) byOrder[inv.orderId] = [];
        byOrder[inv.orderId].push(inv);
      }
      const s = String(inv.serialNo || '').trim().toLowerCase();
      if (s && !bySerial[s]) bySerial[s] = inv;
    });
    return { invoicesByOrderId: byOrder, invoicesBySerial: bySerial, invoicesById: byId };
  }, [salesInvoices]);

  const clientOpenAdvances = useMemo(() => {
    if (partyType !== 'client' || !selectedPartyId) return [];
    return clientAdvances
      .filter(
        (adv) =>
          adv.clientId === selectedPartyId &&
          ['open', 'partially_applied'].includes(String(adv.status || '').toLowerCase()) &&
          Number(adv.remainingAmount || 0) > 0.01
      )
      .sort((a, b) => String(a.date || a.createdAt || '').localeCompare(String(b.date || b.createdAt || '')));
  }, [partyType, selectedPartyId, clientAdvances]);

  const clientRecentSettlements = useMemo(() => {
    if (partyType !== 'client' || !selectedPartyId) return [];
    const list = [];
    clientAdvances
      .filter((adv) => adv.clientId === selectedPartyId)
      .forEach((adv) => {
        (Array.isArray(adv.settlements) ? adv.settlements : []).forEach((s) => {
          if (!s.reversed) {
            list.push({ ...s, advanceId: adv.id });
          }
        });
      });
    return list.sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));
  }, [partyType, selectedPartyId, clientAdvances]);

  const clientOpenInvoicesForSettlement = useMemo(() => {
    if (partyType !== 'client' || !selectedPartyId) return [];
    const clientDocs = salesInvoices.filter((d) => d.clientId === selectedPartyId);
    const taxOrderIds = new Set(
      clientDocs
        .filter((d) => d.docType !== DOC_TYPES.DELIVERY_NOTE && d.orderId)
        .map((d) => String(d.orderId))
    );
    return clientDocs
      .filter((d) => !(d.docType === DOC_TYPES.DELIVERY_NOTE && d.orderId && taxOrderIds.has(String(d.orderId))))
      .map((d) => {
        const breakdown = extractInvoiceSubtotalBreakdown(d);
        const grandTotal = Math.round((Number(breakdown.grandTotal) || 0) * 100) / 100;
        const paidAmount = Math.round((Number(d.paidAmount) || 0) * 100) / 100;
        const remainingAmount =
          d.remainingAmount !== undefined
            ? Math.max(0, Math.round(Number(d.remainingAmount) * 100) / 100)
            : Math.max(0, Math.round((grandTotal - paidAmount) * 100) / 100);
        return {
          docId: d.docId || d.id,
          serialNo: d.serialNo,
          formattedSerial: formatSerialWithPrefix(d.serialNo, d.docType),
          docType: d.docType,
          orderNo: d.orderNo || '',
          date: d.invoiceDate || String(d.createdAt || '').slice(0, 10),
          remainingAmount,
        };
      })
      .filter((d) => d.remainingAmount > 0.01)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  }, [partyType, selectedPartyId, salesInvoices]);

  const handleReverseAdvanceSettlement = async (advanceId, settlementId) => {
    if (!isGeneralAdmin || reversingSettlementKey) return;
    const reason = await showPrompt({ message: isAr
        ? 'أدخل سبب عكس تسوية الدفعة المقدمة (إجراء إداري):'
        : 'Enter reason for reversing advance settlement (Admin action):', defaultValue: '' });
    if (reason === null) return;
    setReversingSettlementKey(`${advanceId}::${settlementId}`);
    try {
      const fn = httpsCallable(functions, 'financeReverseClientAdvanceSettlement');
      await fn({ advanceId, settlementId, reason: reason.trim(), currentUser });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر عكس تسوية الدفعة المقدمة' : 'Failed to reverse advance settlement'), variant: 'error' });
    } finally {
      setReversingSettlementKey('');
    }
  };

  // Update Period Dates when Preset changes
  const handlePeriodPresetChange = (presetKey) => {
    setPeriodPreset(presetKey);
    if (presetKey === 'all') {
      setFromDate('');
      setToDate('');
    } else if (presetKey !== 'custom') {
      const dates = getPeriodDates(presetKey);
      setFromDate(dates.from);
      setToDate(dates.to);
    }
  };

  // Options for SearchableSelect
  const partySelectOptions = useMemo(() => {
    const list = partyType === 'supplier' ? suppliersList : clientsList;
    return list
      .filter((p) => p && (partyType === 'supplier' || p.isActive !== false))
      .map((p) => {
        const name =
          partyType === 'supplier'
            ? p.name || p.tradeName || p.taxpayerLegalName || p.id
            : resolveMainClientDisplayName(p, isAr);
        const code = p.code || p.id;
        const taxId = p.taxNumber || p.vatNumber || p.taxCardNumber || '';
        const legal = partyType === 'client' ? String(p.legalName || p.taxpayerLegalName || '').trim() : '';
        return {
          value: p.id,
          label: name,
          sublabel: legal && legal !== name ? `${code} • ${legal}` : code,
          badgeText: taxId ? `ب.ض: ${taxId}` : '',
          specs: `${taxId} ${p.phone || ''} ${p.address || ''} ${p.tradeNameAr || ''} ${p.tradeNameEn || ''} ${p.legalName || ''}`,
          group: partyType === 'supplier' ? (isAr ? 'قائمة الموردين' : 'Suppliers List') : (isAr ? 'قائمة العملاء' : 'Clients List')
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));
  }, [partyType, suppliersList, clientsList, isAr]);

  // Active Selected Party Object
  const selectedParty = useMemo(() => {
    if (!selectedPartyId) return null;
    const list = partyType === 'supplier' ? suppliersList : clientsList;
    return list.find((p) => p.id === selectedPartyId) || null;
  }, [selectedPartyId, partyType, suppliersList, clientsList]);

  // Raw Unified Transaction Stream + Awaiting Approval/Clearing Items for the Selected Partner
  const { rawPartnerTransactions, pendingItems } = useMemo(() => {
    if (!selectedPartyId) return { rawPartnerTransactions: [], pendingItems: [] };
    const partyName =
      partyType === 'supplier'
        ? selectedParty?.name || selectedParty?.tradeName || ''
        : resolveMainClientDisplayName(selectedParty, isAr);
    const partyAliasSet = new Set(
      [
        selectedParty?.name,
        selectedParty?.tradeName,
        selectedParty?.tradeNameAr,
        selectedParty?.tradeNameEn,
        selectedParty?.legalName,
        selectedParty?.taxpayerLegalName,
      ]
        .filter(Boolean)
        .map((s) => String(s).trim())
    );
    const res = buildPartnerStatementData({
      partyType,
      partyId: selectedPartyId,
      partyName,
      partyAliasSet,
      accountScope,
      goodsReceipts,
      cashTransactions,
      journalEntries,
      bankTransactions,
      accountingLinks,
      isAr,
      formatClientSerial: formatSerialWithPrefix,
    });
    return {
      rawPartnerTransactions: res.transactions,
      pendingItems: res.pendingItems,
    };
  }, [
    selectedPartyId,
    partyType,
    selectedParty,
    accountScope,
    goodsReceipts,
    cashTransactions,
    journalEntries,
    bankTransactions,
    accountingLinks,
    isAr,
  ]);

  // Real-Time Sync with #dues_tracking Unallocated & Advance Pools
  const supplierPoolForSelected = useMemo(() => {
    if (partyType !== 'supplier' || !selectedPartyId) return null;
    const { bySupplier } = computeSupplierPaymentPools({
      bankTransactions,
      cashTransactions,
      suppliers: suppliersList,
    });
    return bySupplier[selectedPartyId] || null;
  }, [partyType, selectedPartyId, bankTransactions, cashTransactions, suppliersList]);

  const clientPoolForSelected = useMemo(() => {
    if (partyType !== 'client' || !selectedPartyId) return null;
    const { byClient } = computeClientReceiptPools({
      bankTransactions,
      cashTransactions,
      clientAdvances,
      clients: clientsList,
    });
    return byClient[selectedPartyId] || null;
  }, [partyType, selectedPartyId, bankTransactions, cashTransactions, clientAdvances, clientsList]);

  // Count reversed transactions for indicator badge
  const reversedCount = useMemo(() => {
    return rawPartnerTransactions.filter((tx) => tx.isReversed).length;
  }, [rawPartnerTransactions]);

  // Filter Stream based on Period, showReversed, docType, tax, and text search
  const { periodTransactions, openingBalance, closingBalance, totalDebit, totalCredit } = useMemo(() => {
    if (!selectedPartyId) {
      return { periodTransactions: [], openingBalance: 0, closingBalance: 0, totalDebit: 0, totalCredit: 0 };
    }

    let prePeriodBal = 0;
    const inPeriodList = [];

    rawPartnerTransactions.forEach((tx) => {
      // 1. Strict Reversal Exclusion if toggle is OFF
      if (!showReversed && tx.isReversed) {
        return;
      }

      const txDate = tx.date || '';

      // Check whether this transaction falls strictly prior to fromDate
      const isBeforePeriod = fromDate && txDate && txDate < fromDate;

      if (isBeforePeriod) {
        if (partyType === 'supplier') {
          // For Supplier: Credit increases payable, Debit decreases
          prePeriodBal += Number(tx.credit) - Number(tx.debit);
        } else {
          // For Client: Debit increases receivable, Credit decreases
          prePeriodBal += Number(tx.debit) - Number(tx.credit);
        }
        return;
      }

      // Check toDate bound
      const isAfterPeriod = toDate && txDate && txDate > toDate;
      if (isAfterPeriod) {
        return;
      }

      // Check docType filter
      if (docTypeFilter !== 'all' && tx.sourceDocType !== docTypeFilter) {
        return;
      }

      // Check tax filter
      if (taxFilter === 'tax' || taxFilter === 'tax_all') {
        if (!tx.isTaxOfficial || !tx.taxDocNumber) return;
      } else if (taxFilter === 'invoices') {
        if (tx.taxDocType !== 'invoice' || !tx.taxDocNumber) return;
      } else if (taxFilter === 'credit_notes') {
        if (tx.taxDocType !== 'credit_note' || !tx.taxDocNumber) return;
      } else if (taxFilter === 'debit_notes') {
        if (tx.taxDocType !== 'debit_note' || !tx.taxDocNumber) return;
      } else if (taxFilter === 'non_tax') {
        if (tx.isTaxOfficial || Boolean(tx.taxDocNumber)) return;
      }

      // Check search query (searches text, internal doc #, ref, tax invoice/credit/debit note #)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const d = (tx.description || '').toLowerCase();
        const docNo = (tx.docNo || '').toLowerCase();
        const ref = (tx.reference || '').toLowerCase();
        const taxNo = (tx.taxDocNumber || tx.taxInvoiceNo || '').toLowerCase();
        const taxType = (tx.taxDocType || '').toLowerCase();
        if (!d.includes(q) && !docNo.includes(q) && !ref.includes(q) && !taxNo.includes(q) && !taxType.includes(q)) {
          return;
        }
      }

      inPeriodList.push(tx);
    });

    // Compute Running Balances
    let running = prePeriodBal;
    let periodDebits = 0;
    let periodCredits = 0;

    const withRunning = inPeriodList.map((tx) => {
      const d = Number(tx.debit) || 0;
      const c = Number(tx.credit) || 0;
      periodDebits += d;
      periodCredits += c;

      if (partyType === 'supplier') {
        running = running + c - d;
      } else {
        running = running + d - c;
      }

      return {
        ...tx,
        runningBalance: running
      };
    });

    return {
      periodTransactions: withRunning,
      openingBalance: prePeriodBal,
      closingBalance: running,
      totalDebit: periodDebits,
      totalCredit: periodCredits
    };
  }, [
    rawPartnerTransactions,
    selectedPartyId,
    partyType,
    fromDate,
    toDate,
    showReversed,
    docTypeFilter,
    taxFilter,
    searchQuery
  ]);

  // Taxable Documents Summary Stats for Active Period
  const taxStats = useMemo(() => {
    let invoicesCount = 0;
    let invoicesTotal = 0;
    let creditNotesCount = 0;
    let creditNotesTotal = 0;
    let debitNotesCount = 0;
    let debitNotesTotal = 0;

    periodTransactions.forEach((tx) => {
      if (tx.isReversed) return;
      const amt = Math.max(Number(tx.debit) || 0, Number(tx.credit) || 0);
      if (tx.taxDocType === 'invoice') {
        invoicesCount++;
        invoicesTotal += amt;
      } else if (tx.taxDocType === 'credit_note') {
        creditNotesCount++;
        creditNotesTotal += amt;
      } else if (tx.taxDocType === 'debit_note') {
        debitNotesCount++;
        debitNotesTotal += amt;
      }
    });

    return {
      invoicesCount,
      invoicesTotal,
      creditNotesCount,
      creditNotesTotal,
      debitNotesCount,
      debitNotesTotal,
      totalTaxDocsCount: invoicesCount + creditNotesCount + debitNotesCount
    };
  }, [periodTransactions]);

  // Export to UTF-8 CSV with BOM for Excel
  const handleExportCSV = () => {
    if (!selectedParty || periodTransactions.length === 0) return;

    const headers = [
      '#',
      isAr ? 'التاريخ' : 'Date',
      isAr ? 'نوع المستند الضريبي' : 'Tax Doc Type',
      isAr ? 'رقم المستند الضريبي (فاتورة / إشعار دائن أو مدين)' : 'Tax Doc Number (Inv / CN / DN)',
      isAr ? 'منظومة الفاتورة الإلكترونية ETA' : 'ETA Registered',
      isAr ? 'نوع الحركة الداخلي' : 'Internal Doc Type',
      isAr ? 'رقم الإذن الداخلي' : 'Internal Doc No',
      isAr ? 'المرجع' : 'Reference',
      isAr ? 'البيان والشرح' : 'Description',
      isAr ? 'مدين (ج.م)' : 'Debit (EGP)',
      isAr ? 'دائن (ج.م)' : 'Credit (EGP)',
      isAr ? 'الرصيد التراكمي' : 'Running Balance',
      isAr ? 'الحالة' : 'Status'
    ];

    const getTaxDocTypeExportLabel = (tx) => {
      if (!tx.taxDocNumber) {
        if (tx.isPaymentDoc) {
          return `${tx.paymentVoucherType || tx.typeLabel}${tx.paymentVoucherNo ? ` #${tx.paymentVoucherNo}` : ''}`;
        }
        if (tx.sourceDocType === 'grn' && tx.isTaxOfficial) {
          return tx.isReturn
            ? (isAr ? 'بانتظار إشعار الدائن' : 'Credit Note Pending')
            : (isAr ? 'بانتظار رقم الفاتورة' : 'Invoice Pending');
        }
        if (tx.sourceDocType === 'grn') {
          const base = isAr ? 'إذن استلام / إيصال' : 'Receipt / D/N';
          return tx.supplierDeliveryNote ? `${base} #${tx.supplierDeliveryNote}` : base;
        }
        return tx.typeLabel || (isAr ? 'قيد' : 'Entry');
      }
      if (tx.taxDocType === 'credit_note') return isAr ? 'إشعار دائن (خصم)' : 'Credit Note';
      if (tx.taxDocType === 'debit_note') return isAr ? 'إشعار مدين (إضافة)' : 'Debit Note';
      return isAr ? 'فاتورة' : 'Invoice';
    };

    const rows = [
      [
        '0',
        fromDate || '—',
        '—',
        '—',
        '—',
        isAr ? 'الرصيد الافتتاحي' : 'Opening Balance',
        '—',
        '—',
        isAr ? 'الرصيد السابق للفترة' : 'Balance prior to period',
        '0.00',
        '0.00',
        openingBalance.toFixed(2),
        '—'
      ],
      ...periodTransactions.map((tx, idx) => [
        idx + 1,
        tx.date,
        getTaxDocTypeExportLabel(tx),
        tx.taxDocNumber || '—',
        tx.etaPortalRegistered ? (isAr ? 'نعم - مسجلة' : 'Yes') : (isAr ? 'لا' : 'No'),
        tx.typeLabel,
        tx.docNo,
        tx.reference,
        `"${(tx.description || '').replace(/"/g, '""')}"`,
        Number(tx.debit || 0).toFixed(2),
        Number(tx.credit || 0).toFixed(2),
        Number(tx.runningBalance || 0).toFixed(2),
        tx.isReversed ? (isAr ? 'معكوس / ملغي' : 'Reversed') : (isAr ? 'معتمد' : 'Posted')
      ]),
      [
        '—',
        toDate || '—',
        '—',
        '—',
        '—',
        isAr ? 'الإجمالي والختامي' : 'Totals & Closing',
        '—',
        '—',
        '—',
        totalDebit.toFixed(2),
        totalCredit.toFixed(2),
        closingBalance.toFixed(2),
        '—'
      ]
    ];

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `statement_${partyType}_${selectedParty.code || selectedParty.id}_${fromDate || 'all'}_${toDate || 'all'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleTriggerRefresh = async () => {
    setIsRefreshing(true);
    triggerDatabaseRefresh('party_statements', 'finance');
  };

  return (
    <div className={`space-y-4 font-sans ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Level-1 Folder-Style Partner Type Tabs (Suppliers vs Clients) + Merged Workspace Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'نوع الطرف لكشف الحساب' : 'Partner Statement Party Type'}
          activeId={partyType}
          onChange={(nextType) => {
            setPartyType(nextType);
            setSelectedPartyId('');
            setAccountScope('combined');
          }}
          tabs={[
            {
              id: 'supplier',
              icon: Building2,
              label: isAr ? 'الموردين' : 'Suppliers',
              count: suppliersList.length,
            },
            {
              id: 'client',
              icon: Users,
              label: isAr ? 'العملاء' : 'Clients',
              count: clientsList.length,
            },
          ]}
        />

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-5 relative z-10">
          {/* Selected Party Header & Selector */}
          <div className="space-y-4 pb-4 border-b border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <div
                className="text-xs font-extrabold text-slate-600"
                title={partyType === 'supplier' ? (isAr ? 'كشوف حسابات الموردين التفصيلية' : 'Detailed supplier sub-ledger statements') : (isAr ? 'كشوف حسابات العملاء التفصيلية' : 'Detailed client sub-ledger statements')}
              >
                {partyType === 'supplier' ? (isAr ? 'كشوف الموردين' : 'Supplier Statements') : (isAr ? 'كشوف العملاء' : 'Client Statements')}
              </div>
            </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
          <div className="md:col-span-2">
            <label
              className="block text-xs font-black text-slate-700 mb-1.5"
              title={partyType === 'supplier'
                ? (isAr ? 'اختر المورد لإنشاء كشف الحساب' : 'Select supplier to generate statement')
                : (isAr ? 'اختر العميل لإنشاء كشف الحساب' : 'Select client to generate statement')}
            >
              {partyType === 'supplier' ? (isAr ? 'المورد' : 'Supplier') : (isAr ? 'العميل' : 'Client')}
            </label>
            <SearchableSelect
              options={partySelectOptions}
              value={selectedPartyId}
              onChange={(val) => setSelectedPartyId(val)}
              placeholder={
                partyType === 'supplier'
                  ? (isAr ? 'بحث بالاسم أو الكود أو ب.ض' : 'Search name, code, or tax ID')
                  : (isAr ? 'بحث بالاسم أو الكود' : 'Search name or code')
              }
              isAr={isAr}
              className="w-full"
            />
          </div>

          {/* Quick Stats or Status */}
          <div
            className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between"
            title={isAr ? 'إجمالي الحركات المسجلة للطرف' : 'Total recorded transactions for this partner'}
          >
            <span className="text-xs text-slate-500 font-medium">
              {isAr ? 'الحركات' : 'Transactions'}
            </span>
            <span className="font-mono font-black text-slate-900 text-sm">
              {selectedPartyId ? rawPartnerTransactions.length : 0}
            </span>
          </div>
        </div>

        {/* Selected Party Profile Details Card */}
        {selectedParty && (
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-xl p-4 text-white shadow-md flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-col items-start gap-0.5">
                <h3 className="text-base font-black leading-tight">
                  {partyType === 'supplier'
                    ? (selectedParty.name || selectedParty.tradeName || selectedParty.id)
                    : resolveMainClientDisplayName(selectedParty, isAr)}
                </h3>
                <CopyableCode
                  code={selectedParty.code || selectedParty.id}
                  className="text-slate-300 hover:text-white"
                  iconClassName="text-slate-300"
                  title={isAr ? 'نسخ كود الطرف' : 'Copy partner code'}
                />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300 font-medium">
                {(selectedParty.taxNumber || selectedParty.vatNumber || selectedParty.taxCardNumber) && (
                  <span>
                    {isAr ? 'ب.ض:' : 'Tax ID:'} <strong className="font-mono text-white">{selectedParty.taxNumber || selectedParty.vatNumber || selectedParty.taxCardNumber}</strong>
                  </span>
                )}
                {selectedParty.phone && (
                  <span>{isAr ? 'هاتف:' : 'Phone:'} <strong className="font-mono text-white">{selectedParty.phone}</strong></span>
                )}
                {selectedParty.address && (
                  <span className="truncate max-w-xs">{selectedParty.address}</span>
                )}
              </div>
            </div>

            {/* Current Position Summary Pill */}
            <div
              className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/20 text-end"
              title={partyType === 'supplier'
                ? (isAr ? 'الرصيد المستحق الحالي للمورد' : 'Current net payable balance to supplier')
                : (isAr ? 'الرصيد المستحق الحالي على العميل' : 'Current net receivable balance from client')}
            >
              <span className="text-[10px] text-slate-300 block font-medium">
                {partyType === 'supplier'
                  ? (isAr ? 'صافي المستحق' : 'Net Payable')
                  : (isAr ? 'صافي المستحق' : 'Net Receivable')}
              </span>
              <div className="text-lg font-black font-mono text-amber-300">
                {closingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Level-2 Folder-Style Account Scope Switcher & Comprehensive Filter Bar */}
      <div>
        <FolderTabs
          size="sm"
          ariaLabel={isAr ? 'نطاق حساب كشف الطرف' : 'Account Scope Views'}
          activeId={accountScope}
          onChange={setAccountScope}
          tabs={[
            {
              id: 'combined',
              icon: Layers,
              label: isAr ? 'كشف مدمج' : 'Combined',
              title: isAr ? 'كشف مدمج يعرض صافي الموقف (ذمم + دفعات مقدمة)' : 'Combined statement showing net position (control + advances)',
            },
            {
              id: 'control',
              label:
                partyType === 'supplier'
                  ? (isAr ? 'ذمم الموردين' : 'AP Control')
                  : (isAr ? 'ذمم العملاء' : 'AR Control'),
              title:
                partyType === 'supplier'
                  ? (isAr ? 'حساب مراقبة ذمم الموردين (2020101)' : 'Accounts Payable control account (2020101)')
                  : (isAr ? 'حساب مراقبة عملاء مبيعات (1020301)' : 'Accounts Receivable control account (1020301)'),
            },
            {
              id: 'advances',
              label: isAr ? 'دفعات مقدمة' : 'Advances',
              title:
                partyType === 'supplier'
                  ? (isAr ? 'دفعات مقدمة للموردين (1020407)' : 'Supplier advances account (1020407)')
                  : (isAr ? 'دفعات عملاء مقدمة (2020205)' : 'Customer advances account (2020205)'),
            },
          ]}
        />

        {(() => {
          const psFilterCount = [
            searchQuery.trim() !== '',
            periodPreset !== 'this_month',
            docTypeFilter !== 'all',
            taxFilter !== 'all',
            showReversed,
          ].filter(Boolean).length;

          return (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-2xs space-y-4 relative z-10">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div
                  className="text-xs text-slate-500 font-medium"
                  title={isAr ? 'عدد الحركات المعروضة خلال الفترة المحددة' : 'Transactions shown in the selected period'}
                >
                  <strong className="font-mono text-slate-900">{periodTransactions.length}</strong>{' '}
                  {isAr ? 'حركة' : 'records'}
                </div>

                <div className="flex items-center gap-2 flex-wrap ms-auto">
                  {psFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        handlePeriodPresetChange('this_month');
                        setDocTypeFilter('all');
                        setTaxFilter('all');
                        setSearchQuery('');
                        setShowReversed(false);
                      }}
                      title={isAr ? 'إعادة ضبط جميع الفلاتر' : 'Reset all filters'}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{isAr ? 'ضبط' : 'Reset'}</span>
                    </button>
                  )}

                  <FilterToggleButton
                    isOpen={isFiltersOpen}
                    onClick={() => setIsFiltersOpen((v) => !v)}
                    activeCount={psFilterCount}
                    isAr={isAr}
                  />

                  <button
                    type="button"
                    disabled={!selectedParty || periodTransactions.length === 0}
                    onClick={handleExportCSV}
                    title={isAr ? 'تصدير كشف الحساب إلى ملف CSV متوافق مع إكسل' : 'Export statement to Excel-compatible CSV'}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!selectedParty}
                    onClick={() => setIsPrintModalOpen(true)}
                    title={isAr ? 'طباعة كشف الحساب الرسمي بمقاس A4' : 'Print formal A4 partner statement'}
                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black transition cursor-pointer shadow-md hover:shadow-indigo-600/30 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Printer className="h-4 w-4" />
                    <span>{isAr ? 'طباعة A4' : 'Print A4'}</span>
                  </button>
                </div>
              </div>

              {isFiltersOpen && (
                <div className="pt-3 border-t border-slate-100 space-y-3 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                      <span className="text-slate-400 font-bold shrink-0 text-[11px]">{isAr ? 'الفترة:' : 'Period:'}</span>
                      {[
                        { id: 'today', labelAr: 'اليوم', labelEn: 'Today', titleAr: 'حركات اليوم فقط', titleEn: 'Today only' },
                        { id: 'this_week', labelAr: 'الأسبوع', labelEn: 'Week', titleAr: 'هذا الأسبوع', titleEn: 'This week' },
                        { id: 'this_month', labelAr: 'الشهر', labelEn: 'Month', titleAr: 'هذا الشهر', titleEn: 'This month' },
                        { id: 'last_month', labelAr: 'الشهر الماضي', labelEn: 'Last Month', titleAr: 'الشهر السابق بالكامل', titleEn: 'Full previous month' },
                        { id: 'this_quarter', labelAr: 'الربع', labelEn: 'Quarter', titleAr: 'الربع الحالي', titleEn: 'Current quarter' },
                        { id: 'this_year', labelAr: 'السنة', labelEn: 'Year', titleAr: 'السنة المالية الحالية', titleEn: 'Current fiscal year' },
                        { id: 'all', labelAr: 'الكل', labelEn: 'All', titleAr: 'كامل المدة المسجلة', titleEn: 'All recorded time' },
                        { id: 'custom', labelAr: 'مخصص', labelEn: 'Custom', titleAr: 'نطاق تاريخ مخصص', titleEn: 'Custom date range' }
                      ].map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handlePeriodPresetChange(preset.id)}
                          title={isAr ? preset.titleAr : preset.titleEn}
                          className={`px-3 py-1.5 rounded-xl font-bold transition cursor-pointer shrink-0 border ${
                            periodPreset === preset.id
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isAr ? preset.labelAr : preset.labelEn}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowReversed(!showReversed)}
                      title={isAr ? 'إظهار العمليات المعكوسة والملغاة ضمن الكشف' : 'Include reversed and cancelled transactions'}
                      className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                        showReversed
                          ? 'bg-rose-50 border-rose-300 text-rose-800 ring-2 ring-rose-400/30'
                          : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center ${
                        showReversed ? 'bg-rose-600 text-white' : 'bg-slate-300 text-slate-600'
                      }`}>
                        {showReversed ? <Check className="h-2.5 w-2.5" /> : null}
                      </div>
                      <span>
                        {isAr ? 'إظهار المعكوسة' : 'Show Reversed'}
                      </span>
                      {reversedCount > 0 && (
                        <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                          showReversed ? 'bg-rose-200 text-rose-900' : 'bg-slate-200 text-slate-700'
                        }`}>
                          {reversedCount}
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Filter Inputs Grid: Dates, Doc Types, Tax, Search */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1" title={isAr ? 'من تاريخ' : 'From date'}>
                        {isAr ? 'من' : 'From'}
                      </label>
                      <input
                        type="date"
                        value={fromDate}
                        onChange={(e) => {
                          setFromDate(e.target.value);
                          setPeriodPreset('custom');
                        }}
                        className="w-full p-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 font-mono text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1" title={isAr ? 'إلى تاريخ' : 'To date'}>
                        {isAr ? 'إلى' : 'To'}
                      </label>
                      <input
                        type="date"
                        value={toDate}
                        onChange={(e) => {
                          setToDate(e.target.value);
                          setPeriodPreset('custom');
                        }}
                        className="w-full p-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 font-mono text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1" title={isAr ? 'تصفية حسب نوع المستند الداخلي' : 'Filter by internal document type'}>
                        {isAr ? 'نوع المستند' : 'Doc Type'}
                      </label>
                      <select
                        value={docTypeFilter}
                        onChange={(e) => setDocTypeFilter(e.target.value)}
                        className="w-full p-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 font-bold text-xs"
                      >
                        <option value="all">{isAr ? 'الكل' : 'All'}</option>
                        {partyType === 'supplier' && (
                          <option value="grn">{isAr ? 'أذون استلام' : 'GRN'}</option>
                        )}
                        <option value="disbursement">{isAr ? 'سندات صرف' : 'Disbursements'}</option>
                        <option value="collection">{isAr ? 'سندات قبض' : 'Collections'}</option>
                        <option value="journal">{isAr ? 'قيود يومية' : 'Journal'}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1" title={isAr ? 'التصنيف الضريبي للمستند' : 'Document tax classification'}>
                        {isAr ? 'التصنيف الضريبي' : 'Tax Type'}
                      </label>
                      <select
                        value={taxFilter}
                        onChange={(e) => setTaxFilter(e.target.value)}
                        className="w-full p-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 font-bold text-xs"
                      >
                        <option value="all">{isAr ? 'الكل' : 'All'}</option>
                        <option value="tax_all">{isAr ? 'مستندات ضريبية' : 'All Taxable'}</option>
                        <option value="invoices">{isAr ? 'فواتير' : 'Invoices'}</option>
                        <option value="credit_notes">{isAr ? 'إشعارات دائنة' : 'Credit Notes'}</option>
                        <option value="debit_notes">{isAr ? 'إشعارات مدينة' : 'Debit Notes'}</option>
                        <option value="non_tax">{isAr ? 'إيصالات فقط' : 'Receipts Only'}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1" title={isAr ? 'بحث في البيان أو رقم المستند أو المرجع الضريبي' : 'Search description, doc number, or tax reference'}>
                        {isAr ? 'بحث' : 'Search'}
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={isAr ? 'رقم أو بيان...' : 'No. or notes...'}
                          className="w-full p-2 ps-7 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 text-xs"
                        />
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute start-2 top-2.5" />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* 4. Financial KPI Cards */}
      {selectedParty && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Card 1: Opening Balance */}
          <div
            className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-1"
            title={isAr ? 'الرصيد التراكمي قبل تاريخ بداية الفترة المحددة' : 'Balance prior to the selected period start date'}
          >
            <span className="text-[11px] font-bold text-slate-500 block">
              {isAr ? 'الرصيد الافتتاحي' : 'Opening Balance'}
            </span>
            <div className="text-base sm:text-lg font-black font-mono text-slate-900">
              {openingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="text-xs text-slate-400 ms-1 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[10px] text-slate-400 font-mono block">
              {fromDate ? (isAr ? `حتى ${fromDate}` : `Before ${fromDate}`) : (isAr ? 'بداية التعامل' : 'Inception')}
            </span>
          </div>

          {/* Card 2: Period Debits */}
          <div
            className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-1"
            title={isAr ? 'إجمالي الحركات المدينة خلال الفترة المحددة' : 'Total debit movements during the selected period'}
          >
            <span className="text-[11px] font-bold text-rose-600 flex items-center gap-1">
              <ArrowUpRight className="h-3.5 w-3.5" />
              <span>{isAr ? 'إجمالي المدين' : 'Period Debits'}</span>
            </span>
            <div className="text-base sm:text-lg font-black font-mono text-rose-700">
              {totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="text-xs text-rose-400 ms-1 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[10px] text-slate-400 font-sans block">
              {partyType === 'supplier' ? (isAr ? 'سدادات ومردودات' : 'Payments & Returns') : (isAr ? 'فواتير ومبيعات' : 'Invoices & Sales')}
            </span>
          </div>

          {/* Card 3: Period Credits */}
          <div
            className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-1"
            title={isAr ? 'إجمالي الحركات الدائنة خلال الفترة المحددة' : 'Total credit movements during the selected period'}
          >
            <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
              <ArrowDownLeft className="h-3.5 w-3.5" />
              <span>{isAr ? 'إجمالي الدائن' : 'Period Credits'}</span>
            </span>
            <div className="text-base sm:text-lg font-black font-mono text-emerald-700">
              {totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="text-xs text-emerald-400 ms-1 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[10px] text-slate-400 font-sans block">
              {partyType === 'supplier' ? (isAr ? 'استلامات ومشتريات' : 'Receipts & Purchases') : (isAr ? 'تحصيلات ودفعات' : 'Receipts & Deposits')}
            </span>
          </div>

          {/* Card 4: Net Movement */}
          <div
            className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs space-y-1"
            title={isAr ? 'صافي التغير في الرصيد خلال الفترة المحددة' : 'Net balance change during the selected period'}
          >
            <span className="text-[11px] font-bold text-indigo-600 flex items-center gap-1">
              <Scale className="h-3.5 w-3.5" />
              <span>{isAr ? 'صافي الحركة' : 'Net Movement'}</span>
            </span>
            <div className="text-base sm:text-lg font-black font-mono text-indigo-900">
              {partyType === 'supplier'
                ? (totalCredit - totalDebit).toLocaleString(undefined, { minimumFractionDigits: 2 })
                : (totalDebit - totalCredit).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="text-xs text-indigo-400 ms-1 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[10px] text-slate-400 font-sans block">
              {isAr ? 'التغير في الرصيد' : 'Balance delta'}
            </span>
          </div>

          {/* Card 5: Closing Balance */}
          <div
            className="bg-gradient-to-br from-indigo-900 to-slate-900 text-white rounded-2xl p-4 shadow-md space-y-1 col-span-2 lg:col-span-1"
            title={isAr ? 'الرصيد الختامي المستحق في نهاية الفترة' : 'Closing balance due at end of period'}
          >
            <span className="text-[11px] font-extrabold text-indigo-200 block">
              {isAr ? 'الرصيد الختامي' : 'Closing Balance'}
            </span>
            <div className="text-base sm:text-xl font-black font-mono text-amber-300">
              {closingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              <span className="text-xs text-amber-200/70 ms-1 font-sans">{isAr ? 'ج.م' : 'EGP'}</span>
            </div>
            <span className="text-[10px] text-indigo-200 truncate block">
              {tafqeetArabic(Math.abs(closingBalance), 'EGP')}
            </span>
          </div>
        </div>
      )}

      {/* Taxable Documents Audit & Fiscal Summary Ribbon */}
      {selectedParty && taxStats.totalTaxDocsCount > 0 && (
        <div
          className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-3.5 border border-indigo-900/50 shadow-md flex flex-wrap items-center justify-between gap-3"
          title={isAr ? 'ملخص الفواتير والإشعارات الضريبية خلال الفترة المحددة' : 'Summary of tax invoices, credit notes, and debit notes during the period'}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <span className="text-xs font-black text-white block">
                {isAr ? 'الملخص الضريبي' : 'Tax Summary'}
              </span>
              <span className="text-[10px] text-indigo-200/80 font-medium">
                {taxStats.totalTaxDocsCount} {isAr ? 'مستند مطابق' : 'matched docs'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            {/* Invoices Badge */}
            <div className="bg-slate-800/80 border border-indigo-500/30 rounded-xl px-3 py-1.5 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-indigo-400"></span>
              <span className="text-slate-300 text-[11px]">{isAr ? 'فواتير:' : 'Invoices:'}</span>
              <span className="font-mono font-bold text-white text-xs">{taxStats.invoicesCount}</span>
              <span className="text-indigo-300 font-mono text-[11px] font-bold">
                ({taxStats.invoicesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'})
              </span>
            </div>

            {/* Credit Notes Badge */}
            <div className="bg-slate-800/80 border border-emerald-500/30 rounded-xl px-3 py-1.5 flex items-center gap-2" title={isAr ? 'إشعارات دائنة (خصم)' : 'Credit notes (deduction)'}>
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span className="text-slate-300 text-[11px]">{isAr ? 'إشعارات دائنة:' : 'Credit Notes:'}</span>
              <span className="font-mono font-bold text-emerald-300 text-xs">{taxStats.creditNotesCount}</span>
              <span className="text-emerald-400 font-mono text-[11px] font-bold">
                ({taxStats.creditNotesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'})
              </span>
            </div>

            {/* Debit Notes Badge */}
            <div className="bg-slate-800/80 border border-amber-500/30 rounded-xl px-3 py-1.5 flex items-center gap-2" title={isAr ? 'إشعارات مدينة (إضافة)' : 'Debit notes (addition)'}>
              <span className="w-2 h-2 rounded-full bg-amber-400"></span>
              <span className="text-slate-300 text-[11px]">{isAr ? 'إشعارات مدينة:' : 'Debit Notes:'}</span>
              <span className="font-mono font-bold text-amber-300 text-xs">{taxStats.debitNotesCount}</span>
              <span className="text-amber-400 font-mono text-[11px] font-bold">
                ({taxStats.debitNotesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'})
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 4B-Supplier. Open In-Advance (1020407) & Unlinked Bank/Cash Payments Card */}
      {partyType === 'supplier' && selectedParty && supplierPoolForSelected && (
        supplierPoolForSelected.totalReadyToAllocate > 0.01 || supplierPoolForSelected.totalPending > 0.01
      ) && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h4
                  className="text-xs font-black text-amber-950"
                  title={isAr
                    ? 'دفعات مقدمة ومدفوعات غير مربوطة بمستندات استلام (1020407 / بنوك وخزائن)'
                    : 'Open in-advance and unlinked payments (Account 1020407 / Banks & Safes)'}
                >
                  {isAr ? 'دفعات غير مربوطة' : 'Unlinked Payments'}
                </h4>
                <p className="text-[11px] text-amber-800 font-bold">
                  {isAr
                    ? `جاهز للربط: ${supplierPoolForSelected.totalReadyToAllocate.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م (بنوك: ${supplierPoolForSelected.clearedBankUnalloc.toLocaleString(undefined, { minimumFractionDigits: 2 })} • خزائن: ${supplierPoolForSelected.postedCashUnalloc.toLocaleString(undefined, { minimumFractionDigits: 2 })})`
                    : `Ready: ${supplierPoolForSelected.totalReadyToAllocate.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP (Banks: ${supplierPoolForSelected.clearedBankUnalloc.toLocaleString(undefined, { minimumFractionDigits: 2 })} • Cash: ${supplierPoolForSelected.postedCashUnalloc.toLocaleString(undefined, { minimumFractionDigits: 2 })})`}
                </p>
              </div>
            </div>

            {supplierPoolForSelected.totalReadyToAllocate > 0.01 && (
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent('navigate_to_tab', {
                      detail: { module: 'finance', tab: 'dues_tracking', subTab: 'suppliers' },
                    })
                  );
                  setTimeout(() => {
                    window.dispatchEvent(
                      new CustomEvent('app_focus_dues_tracking', {
                        detail: { subTab: 'suppliers', supplierId: selectedPartyId, openAllocModal: true },
                      })
                    );
                  }, 350);
                }}
                title={isAr ? 'ربط بمستندات الاستلام في متابعة المستحقات' : 'Link to GRNs in #dues_tracking'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] shadow-xs cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{isAr ? 'ربط بالمستحقات' : 'Link in Dues'}</span>
              </button>
            )}
          </div>

          {supplierPoolForSelected.unallocatedSources?.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {supplierPoolForSelected.unallocatedSources.slice(0, 6).map((src) => (
                <div
                  key={`${src.sourceType}-${src.sourceId}`}
                  className="bg-white border border-amber-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-slate-900">{src.date}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${src.sourceType === 'bank_tx' ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                        {src.sourceType === 'bank_tx' ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'خزينة' : 'Cash')}
                      </span>
                    </div>
                    <CopyableCode code={src.ref || src.sourceId} className="mt-0.5" />
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{src.accountLabel}</div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="font-mono font-black text-amber-800">
                      {Number(src.availableAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'}
                    </div>
                    {src.allocatedAmount > 0.01 && (
                      <div className="text-[10px] text-slate-400 font-mono">
                        {isAr ? 'من' : 'of'} {Number(src.grossAmount || 0).toLocaleString()}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4B. Open Customer Advances (2020205) & Unallocated Receipts Card for Clients */}
      {partyType === 'client' && selectedParty && (
        clientOpenAdvances.length > 0 ||
        clientRecentSettlements.length > 0 ||
        (clientPoolForSelected && (clientPoolForSelected.bankUnalloc > 0.01 || clientPoolForSelected.cashUnalloc > 0.01))
      ) && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h4
                  className="text-xs font-black text-amber-950"
                  title={isAr ? 'دفعات العملاء المقدمة وتحصيلات غير مربوطة (2020205 / بنوك وخزائن)' : 'Open customer advances and unlinked receipts (2020205 / Banks & Safes)'}
                >
                  {isAr ? 'دفعات العملاء' : 'Customer Advances'}
                </h4>
                <p className="text-[11px] text-amber-800 font-bold">
                  {isAr
                    ? `رصيد المقدم: ${clientOpenAdvances.reduce((s, a) => s + Number(a.remainingAmount || 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م${clientPoolForSelected && (clientPoolForSelected.bankUnalloc + clientPoolForSelected.cashUnalloc > 0.01) ? ` • غير مربوط: ${(clientPoolForSelected.bankUnalloc + clientPoolForSelected.cashUnalloc).toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م` : ''}`
                    : `Advances: ${clientOpenAdvances.reduce((s, a) => s + Number(a.remainingAmount || 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP${clientPoolForSelected && (clientPoolForSelected.bankUnalloc + clientPoolForSelected.cashUnalloc > 0.01) ? ` • Unlinked: ${(clientPoolForSelected.bankUnalloc + clientPoolForSelected.cashUnalloc).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP` : ''}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent('navigate_to_tab', {
                    detail: { module: 'finance', tab: 'dues_tracking', subTab: 'clients' },
                  })
                );
                setTimeout(() => {
                  window.dispatchEvent(
                    new CustomEvent('app_focus_dues_tracking', {
                      detail: { subTab: 'clients', clientId: selectedPartyId },
                    })
                  );
                }, 350);
              }}
              title={isAr ? 'تسوية في متابعة المستحقات' : 'Reconcile in #dues_tracking'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 font-black text-[11px] shadow-2xs cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{isAr ? 'تسوية المستحقات' : 'Reconcile Dues'}</span>
            </button>
          </div>

          {clientOpenAdvances.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {clientOpenAdvances.map((adv) => (
                <div
                  key={adv.id}
                  className="bg-white border border-amber-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="flex flex-col items-start gap-0.5">
                      <span className="font-mono font-bold text-slate-900">{adv.date}</span>
                      <CopyableCode code={adv.id} />
                    </div>
                    <div className="text-[11px] text-slate-600 font-bold mt-0.5">
                      {isAr ? 'المتاح:' : 'Available:'}{' '}
                      <strong className="font-mono text-amber-800">
                        {Number(adv.remainingAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                      </strong>
                      {Number(adv.appliedAmount || 0) > 0 && (
                        <span className="text-slate-400 mx-1">
                          ({isAr ? 'مُسوّى:' : 'Applied:'} {Number(adv.appliedAmount || 0).toLocaleString()})
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettlingAdvance(adv)}
                    title={isAr ? 'تسوية هذه الدفعة المقدمة على فواتير مفتوحة' : 'Settle this advance against open invoices'}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] shadow-xs cursor-pointer"
                  >
                    {isAr ? 'تسوية فواتير' : 'Settle Invoices'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {isGeneralAdmin && clientRecentSettlements.length > 0 && (
            <div className="pt-2 border-t border-amber-200/70 space-y-1.5">
              <div
                className="text-[10px] font-black text-amber-900 uppercase tracking-wide"
                title={isAr ? 'التسويات المنفذة — إمكانية العكس متاحة للإدارة العامة فقط' : 'Applied settlements — reversal available to General Admin only'}
              >
                {isAr ? 'تسويات منفذة' : 'Applied Settlements'}
              </div>
              <div className="flex flex-wrap gap-2">
                {clientRecentSettlements.slice(0, 6).map((s) => (
                  <div
                    key={s.settlementId}
                    className="inline-flex items-center gap-2 bg-white border border-amber-200 rounded-lg px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-mono font-bold text-slate-800">{s.date}</span>
                    <span className="font-mono font-black text-emerald-700">
                      {Number(s.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                    </span>
                    <button
                      type="button"
                      disabled={reversingSettlementKey === `${s.advanceId}::${s.settlementId}`}
                      onClick={() => handleReverseAdvanceSettlement(s.advanceId, s.settlementId)}
                      className="text-rose-600 hover:text-rose-800 font-black underline cursor-pointer disabled:opacity-50"
                    >
                      {isAr ? 'عكس' : 'Reverse'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4C. Awaiting Approval / Clearing Banner (Non-Posted Treasury Items) */}
      {selectedParty && pendingItems.length > 0 && (
        <div className="bg-slate-50 border border-amber-300/80 rounded-2xl p-4 shadow-2xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 border border-amber-300 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <h4
                  className="text-xs font-black text-slate-900"
                  title={isAr
                    ? 'هذه المستندات بانتظار الاعتماد الإداري أو التحصيل/الصرف البنكي الفعلي ولا تدخل ضمن الرصيد الختامي المرحّل أعلاه.'
                    : 'These vouchers/cheques are awaiting approval or actual bank clearing and are excluded from the posted closing balance.'}
                >
                  {isAr
                    ? `قيد الاعتماد (${pendingItems.length})`
                    : `Pending Items (${pendingItems.length})`}
                </h4>
              </div>
            </div>
            <div className="font-mono text-xs font-black text-amber-800 bg-amber-100/80 border border-amber-300 rounded-lg px-2.5 py-1">
              {pendingItems.reduce((s, p) => s + Number(p.amount || 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} {isAr ? 'ج.م' : 'EGP'}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {pendingItems.map((p) => {
              const isBank = p.channel !== 'cash_voucher';
              const isForecast = p.status === 'expected' || Boolean(p.isForecast);
              const statusLabel =
                p.status === 'pending_approval'
                  ? (isAr ? 'قيد الاعتماد' : 'Pending')
                  : isForecast
                  ? (isAr ? 'متوقع' : 'Forecast')
                  : (isAr ? 'قيد التحصيل' : 'Clearing');
              const statusTitle =
                p.status === 'pending_approval'
                  ? (isAr ? 'بانتظار الاعتماد الإداري' : 'Awaiting approval')
                  : isForecast
                  ? (isAr ? 'متوقع (غير ملزم)' : 'Expected (non-binding forecast)')
                  : (isAr ? 'معلق — قيد التسوية البنكية' : 'Not yet cleared (under bank clearing)');
              const badgeClasses = isForecast
                ? 'bg-sky-50 text-sky-800 border-sky-200'
                : 'bg-amber-50 text-amber-800 border-amber-200';
              const channelLabel =
                p.channel === 'cash_voucher'
                  ? (isAr ? 'سند خزينة' : 'Cash Safe')
                  : p.channel === 'bank_cheque'
                  ? (isAr ? 'شيك بنكي' : 'Bank Cheque')
                  : (isAr ? 'تحويل بنكي' : 'Bank Transfer');

              return (
                <div
                  key={p.uid || p.id}
                  className={`border rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                    isForecast ? 'bg-sky-50/35 border-sky-200' : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-slate-900">{p.date}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${badgeClasses}`}
                        title={statusTitle}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <CopyableCode code={p.ref || p.id} className="mt-0.5" />
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {channelLabel}{p.accountLabel ? ` (${p.accountLabel})` : ''}
                    </div>
                  </div>
                  <div className="text-end shrink-0 flex items-center gap-2">
                    <span className="font-mono font-black text-slate-900">
                      {Number(p.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isBank) {
                          window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }));
                          setTimeout(() => {
                            window.dispatchEvent(new CustomEvent('app_focus_bank_tx', { detail: { txId: p.id, subTab: 'journal' } }));
                          }, 350);
                        } else {
                          window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }));
                          setTimeout(() => {
                            window.dispatchEvent(new CustomEvent('app_focus_transaction', { detail: { voucherId: p.id, recordId: p.id } }));
                          }, 350);
                        }
                      }}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 transition cursor-pointer"
                      title={isAr ? 'فتح في الخزائن / البنوك' : 'Open in Safes / Banks'}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. Main Statement Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        {!selectedParty ? (
          <div className="py-16 px-4 text-center space-y-3">
            <div className="w-16 h-16 rounded-3xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mx-auto">
              <FileText className="h-8 w-8" />
            </div>
            <h4
              className="text-base font-black text-slate-800"
              title={isAr
                ? 'استخدم قائمة البحث السريع في الأعلى لاختيار المورد أو العميل واستخراج جدول الحركات التفصيلية والرصيد التراكمي.'
                : 'Use the searchable dropdown above to select a partner and view chronological double-entry records.'}
            >
              {isAr ? 'اختر المورد أو العميل لعرض كشف الحساب' : 'Select a partner to view statement'}
            </h4>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-white font-bold text-[11px]">
                  <th className="py-3 px-2.5 text-center w-10">#</th>
                  <th className="py-3 px-2.5 text-start w-28">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="py-3 px-2.5 text-start min-w-[200px]" title={isAr ? 'نوع ورقم المستند أو الفاتورة الضريبية' : 'Document or tax invoice type and number'}>{isAr ? 'المستند' : 'Document'}</th>
                  <th className="py-3 px-2.5 text-start w-28" title={isAr ? 'نوع الحركة الداخلي' : 'Internal document type'}>{isAr ? 'النوع' : 'Type'}</th>
                  <th className="py-3 px-2.5 text-start w-28" title={isAr ? 'رقم الإذن الداخلي والمرجع' : 'Internal doc number and reference'}>{isAr ? 'المرجع' : 'Reference'}</th>
                  <th className="py-3 px-2.5 text-start min-w-[200px]">{isAr ? 'البيان' : 'Description'}</th>
                  <th className="py-3 px-2.5 text-end w-24" title={isAr ? 'مدين (ج.م)' : 'Debit (EGP)'}>{isAr ? 'مدين' : 'Debit'}</th>
                  <th className="py-3 px-2.5 text-end w-24" title={isAr ? 'دائن (ج.م)' : 'Credit (EGP)'}>{isAr ? 'دائن' : 'Credit'}</th>
                  <th className="py-3 px-2.5 text-end w-28" title={isAr ? 'الرصيد التراكمي' : 'Running balance'}>{isAr ? 'الرصيد' : 'Balance'}</th>
                  <th className="py-3 px-2.5 text-center w-24">{isAr ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {/* Opening Balance Row */}
                <tr className="bg-indigo-50/70 font-extrabold text-slate-900">
                  <td className="py-2.5 px-2.5 text-center font-mono">0</td>
                  <td className="py-2.5 px-2.5 font-mono">{fromDate || '—'}</td>
                  <td
                    className="py-2.5 px-2.5 text-indigo-950 font-bold"
                    colSpan={4}
                    title={isAr ? 'الرصيد الافتتاحي السابق للفترة المحددة' : 'Opening balance prior to selected period'}
                  >
                    {isAr ? 'الرصيد الافتتاحي' : 'Opening Balance'}
                  </td>
                  <td className="py-2.5 px-2.5 text-end font-mono">—</td>
                  <td className="py-2.5 px-2.5 text-end font-mono">—</td>
                  <td className="py-2.5 px-2.5 text-end font-mono font-black text-indigo-950 text-xs">
                    {openingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-2.5 px-2.5 text-center">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800">
                      {isAr ? 'افتتاحي' : 'Opening'}
                    </span>
                  </td>
                </tr>

                {/* Period Transactions */}
                {periodTransactions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="py-12 text-center text-slate-400"
                      title={isAr ? 'لا توجد حركات مسجلة تطابق الفلاتر المحددة' : 'No transactions matching the active filters'}
                    >
                      {isAr ? 'لا توجد حركات' : 'No records'}
                    </td>
                  </tr>
                ) : (
                  periodTransactions.map((tx, idx) => {
                    const isRev = tx.isReversed;
                    const primaryCode =
                      tx.taxDocNumber ||
                      tx.paymentVoucherNo ||
                      tx.supplierDeliveryNote ||
                      (tx.docNo && tx.docNo !== '—' ? tx.docNo : '');
                    return (
                      <tr
                        key={tx.id || idx}
                        className={`transition ${
                          isRev
                            ? 'bg-rose-50/40 text-slate-400 hover:bg-rose-50/60'
                            : idx % 2 === 0
                            ? 'bg-white hover:bg-slate-50/80'
                            : 'bg-slate-50/40 hover:bg-slate-50/90'
                        }`}
                      >
                        <td className="py-2.5 px-2.5 text-center font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-0.5">
                            <span className="font-mono font-bold text-xs text-slate-900">{tx.date}</span>
                            {primaryCode && (
                              <CopyableCode code={primaryCode} prefix="#" />
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          {tx.taxDocNumber ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border ${
                                    tx.taxDocType === 'credit_note'
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                      : tx.taxDocType === 'debit_note'
                                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                                      : 'bg-indigo-50 text-indigo-800 border-indigo-300'
                                  }`}
                                  title={
                                    tx.taxDocType === 'credit_note'
                                      ? (isAr ? 'إشعار دائن (خصم)' : 'Credit Note (deduction)')
                                      : tx.taxDocType === 'debit_note'
                                      ? (isAr ? 'إشعار مدين (إضافة)' : 'Debit Note (addition)')
                                      : (isAr ? 'فاتورة ضريبية' : 'Tax Invoice')
                                  }
                                >
                                  {tx.taxDocType === 'credit_note' ? (
                                    <>
                                      <ArrowDownLeft className="h-3 w-3 text-emerald-600" />
                                      <span>{isAr ? 'إشعار دائن' : 'Credit Note'}</span>
                                    </>
                                  ) : tx.taxDocType === 'debit_note' ? (
                                    <>
                                      <ArrowUpRight className="h-3 w-3 text-amber-600" />
                                      <span>{isAr ? 'إشعار مدين' : 'Debit Note'}</span>
                                    </>
                                  ) : (
                                    <>
                                      <FileText className="h-3 w-3 text-indigo-600" />
                                      <span>{isAr ? 'فاتورة ضريبية' : 'Tax Invoice'}</span>
                                    </>
                                  )}
                                </span>

                                {tx.etaPortalRegistered && (
                                  <span
                                    className="px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                                    title={isAr ? 'موثقة ومسجلة بمنظومة الفاتورة الإلكترونية ETA' : 'Verified on ETA'}
                                  >
                                    ETA
                                  </span>
                                )}
                              </div>
                              {(() => {
                                const cleanSerialKey = String(tx.taxDocNumber || '')
                                  .trim()
                                  .replace(/^(INV|PL|DN)-/i, '')
                                  .toLowerCase();
                                const matchedInv =
                                  partyType === 'client' && tx.taxDocType === 'invoice'
                                    ? (tx.raw?.orderId && invoicesByOrderId[tx.raw.orderId]?.[0]) ||
                                      invoicesBySerial[cleanSerialKey] ||
                                      null
                                    : null;
                                const canOpenClientDoc =
                                  partyType === 'client' && tx.taxDocType === 'invoice' && Boolean(matchedInv || tx.raw?.orderId);
                                return (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {canOpenClientDoc ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setQuickDocPreview({
                                            kind: 'invoice',
                                            docId: matchedInv?.id || '',
                                            orderId: tx.raw?.orderId || matchedInv?.orderId || '',
                                            serialNo: tx.taxDocNumber,
                                            docNumber: `#${tx.taxDocNumber}`,
                                            routeHash: (tx.raw?.orderId || matchedInv?.orderId)
                                              ? `#sales_invoicing?highlight=${encodeURIComponent(tx.raw?.orderId || matchedInv?.orderId)}`
                                              : '#sales_invoicing',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 font-mono font-black text-xs text-indigo-700 hover:text-indigo-900 hover:underline tracking-tight cursor-pointer"
                                        title={isAr ? 'فتح المستند المُنشأ (مع إمكانية الطباعة)' : 'Open generated invoice document'}
                                      >
                                        <span>#{tx.taxDocNumber}</span>
                                        <ExternalLink className="w-3 h-3 opacity-70" />
                                      </button>
                                    ) : (
                                      <CopyableCode
                                        code={tx.taxDocNumber}
                                        prefix="#"
                                        className="text-xs font-bold text-slate-900 hover:text-slate-700"
                                      />
                                    )}
                                    {matchedInv && (
                                      <EtaPdfBadgeButton
                                        docItem={matchedInv}
                                        isAr={isAr}
                                        currentUser={currentUser}
                                        size="xs"
                                      />
                                    )}
                                  </div>
                                );
                              })()}
                              {tx.taxDocDate && tx.taxDocDate !== tx.date && (
                                <div className="text-[10px] text-slate-400 font-mono" title={isAr ? 'تاريخ المستند الضريبي' : 'Tax document date'}>
                                  {isAr ? 'المستند:' : 'Doc:'} {tx.taxDocDate}
                                </div>
                              )}
                            </div>
                          ) : tx.isPaymentDoc ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                                {tx.paymentVoucherType || tx.typeLabel}
                              </span>
                              {tx.paymentVoucherNo && (
                                <div>
                                  <CopyableCode
                                    code={tx.paymentVoucherNo}
                                    prefix="#"
                                    className="text-[11px] font-bold text-slate-800"
                                  />
                                </div>
                              )}
                            </div>
                          ) : tx.sourceDocType === 'grn' && tx.isTaxOfficial ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 text-[10px] font-bold"
                              title={tx.isReturn ? (isAr ? 'بانتظار إشعار الدائن' : 'Credit note pending') : (isAr ? 'بانتظار رقم الفاتورة' : 'Invoice number pending')}
                            >
                              {tx.isReturn
                                ? (isAr ? 'بانتظار إشعار' : 'CN Pending')
                                : (isAr ? 'بانتظار فاتورة' : 'Inv Pending')}
                            </span>
                          ) : tx.sourceDocType === 'grn' ? (
                            <div className="space-y-0.5">
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold"
                                title={isAr ? 'إذن استلام / إيصال' : 'Receipt / Delivery note'}
                              >
                                {isAr ? 'إذن استلام' : 'Receipt'}
                              </span>
                              {tx.supplierDeliveryNote && (
                                <div>
                                  <CopyableCode
                                    code={tx.supplierDeliveryNote}
                                    prefix="#"
                                    className="text-[11px] font-bold text-slate-700"
                                  />
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium">
                                {tx.typeLabel}
                              </span>
                              {tx.docNo && (
                                <div>
                                  <CopyableCode code={tx.docNo} prefix="#" />
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 font-bold whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            tx.sourceDocType === 'grn'
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : tx.sourceDocType === 'disbursement'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : tx.sourceDocType === 'collection'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          }`}>
                            {tx.typeLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-0.5">
                            {tx.docNo && tx.docNo !== '—' ? (
                              <CopyableCode code={tx.docNo} className="text-slate-600" />
                            ) : (
                              <span className="font-mono text-[10px] text-slate-400">{tx.docNo || '—'}</span>
                            )}
                            {tx.reference && tx.reference !== '—' && tx.reference !== tx.docNo && (
                              <CopyableCode code={tx.reference} className="text-[9.5px] text-slate-400" />
                            )}
                          </div>
                        </td>
                        <td className={`py-2.5 px-2.5 text-slate-800 break-words ${isRev ? 'line-through text-slate-400' : ''}`}>
                          <div className="leading-relaxed whitespace-pre-wrap">{tx.description}</div>
                          {partyType === 'client' && (() => {
                            const allocList =
                              tx.raw?.clientAllocation?.allocations ||
                              (tx.raw?.sourceDocType === 'client_advance_settlement' ? tx.raw?.allocations : null) ||
                              [];
                            const advAmt = Number(tx.raw?.clientAllocation?.advanceAmount || 0);
                            if (allocList.length === 0 && advAmt <= 0) return null;
                            return (
                              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                                {allocList.map((a, aIdx) => {
                                  const linkedInv = invoicesById[a.docId] || null;
                                  const label = a.formattedSerial || (linkedInv ? formatSerialWithPrefix(linkedInv.serialNo, linkedInv.docType) : a.serialNo || a.docId);
                                  return (
                                    <button
                                      key={`${a.docId}-${aIdx}`}
                                      type="button"
                                      onClick={() =>
                                        setQuickDocPreview({
                                          kind: 'invoice',
                                          docId: a.docId,
                                          orderId: a.orderId || linkedInv?.orderId || '',
                                          serialNo: a.serialNo || linkedInv?.serialNo || '',
                                          docNumber: `#${label}`,
                                          routeHash: (a.orderId || linkedInv?.orderId)
                                            ? `#sales_invoicing?highlight=${encodeURIComponent(a.orderId || linkedInv?.orderId)}`
                                            : '#sales_invoicing',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-mono font-bold cursor-pointer"
                                    >
                                      <span>#{label}:</span>
                                      <span>{Number(a.amount || 0).toLocaleString()}</span>
                                    </button>
                                  );
                                })}
                                {advAmt > 0 && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold"
                                    title={isAr ? 'دفعة عملاء مقدمة (حساب 2020205)' : 'Customer advance (Account 2020205)'}
                                  >
                                    {isAr
                                      ? `دفعة مقدمة: ${advAmt.toLocaleString()} ج.م`
                                      : `Advance: ${advAmt.toLocaleString()} EGP`}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className={`py-2.5 px-2.5 text-end font-mono ${isRev ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          {Number(tx.debit) > 0 ? Number(tx.debit).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}
                        </td>
                        <td className={`py-2.5 px-2.5 text-end font-mono ${isRev ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          {Number(tx.credit) > 0 ? Number(tx.credit).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}
                        </td>
                        <td className={`py-2.5 px-2.5 text-end font-mono font-bold text-xs ${
                          isRev
                            ? 'text-slate-400'
                            : tx.runningBalance >= 0
                            ? 'text-slate-900'
                            : 'text-rose-700'
                        }`}>
                          {Number(tx.runningBalance).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                          {isRev ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"
                              title={tx.reversalReason || (isAr ? 'معكوس / ملغي' : 'Reversed / Cancelled')}
                            >
                              <X className="h-3 w-3" />
                              <span>{isAr ? 'معكوس' : 'Reversed'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{isAr ? 'معتمد' : 'Posted'}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}

                {/* Closing Summary Row */}
                <tr className="bg-slate-900 text-white font-extrabold text-xs">
                  <td
                    colSpan={6}
                    className="py-3 px-2.5 text-start"
                    title={isAr ? 'إجمالي حركة الفترة والرصيد الختامي' : 'Total period movement and closing balance'}
                  >
                    <span>{isAr ? 'الإجمالي والختامي' : 'Totals & Closing'}</span>
                  </td>
                  <td className="py-3 px-2.5 text-end font-mono">
                    {totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-2.5 text-end font-mono">
                    {totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-2.5 text-end font-mono font-black text-amber-300 text-sm">
                    {closingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-2.5 text-center">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-400/20 text-amber-300">
                      {isAr ? 'ختامي' : 'Closing'}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
        </div>
      </div>

      {/* 6. Printable Slip Portal Modal */}
      {isPrintModalOpen && selectedParty && (
        <PartnerStatementPrintSlip
          partyType={partyType}
          party={selectedParty}
          fromDate={fromDate}
          toDate={toDate}
          openingBalance={openingBalance}
          transactions={periodTransactions}
          closingBalance={closingBalance}
          totalDebit={totalDebit}
          totalCredit={totalCredit}
          showReversed={showReversed}
          currentUser={currentUser}
          onClose={() => setIsPrintModalOpen(false)}
        />
      )}

      <QuickDocumentPreviewModal
        previewState={quickDocPreview}
        onClose={() => setQuickDocPreview(null)}
        isAr={isAr}
      />

      <ClientAdvanceSettlementModal
        isOpen={Boolean(settlingAdvance)}
        onClose={() => setSettlingAdvance(null)}
        advance={settlingAdvance}
        openInvoices={clientOpenInvoicesForSettlement}
        isAr={isAr}
        currentUser={currentUser}
      />
    </div>
  );
}
