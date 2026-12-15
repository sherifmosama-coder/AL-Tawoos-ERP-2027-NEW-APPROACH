import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { db, functions } from '../firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Wallet,
  Receipt,
  AlertTriangle,
  Clock,
  TrendingUp,
  Search,
  Building2,
  Calendar,
  Handshake,
  Coins,
  FileCheck2,
  ArrowUpRight,
  Vault,
  ArrowRightLeft,
  Landmark,
  CheckCircle2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import { useNotification } from '../context/NotificationContext';
import AdaptiveSelect from './banks/AdaptiveSelect';
import ClientManyToManySettlementModal from './ClientManyToManySettlementModal';
import {
  extractInvoiceSubtotalBreakdown,
  formatSerialWithPrefix,
  DOC_TYPES
} from '../utils/salesInvoicingEngine';
import {
  resolveActiveContractForClient,
  computeInvoiceDueDate,
  computeAutoDeductionVouchers,
  normalizeDateStr,
  round2
} from '../utils/clientContractsEngine';
import {
  computeClientReceiptPools,
  buildClientReceiptsFeed,
} from '../utils/duesSyncHelpers';

export default function ClientReceivablesSubTab({
  cashSafes = [],
  bankAccounts = [],
  bankTransactions = [],
  cashTransactions: propCashTransactions,
  paymentBatches = [],
  focusedClientTarget = null,
  currentUser = null,
  onOpenClientCollection
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast, showAlert } = useNotification();

  const [salesInvoices, setSalesInvoices] = useState([]);
  const [clients, setClients] = useState([]);
  const [contractDocs, setContractDocs] = useState([]);
  const [localCashTransactions, setLocalCashTransactions] = useState([]);
  const cashTransactions = propCashTransactions !== undefined ? propCashTransactions : localCashTransactions;
  const [clientAdvances, setClientAdvances] = useState([]);
  const [clientSettlements, setClientSettlements] = useState([]);
  const [loading, setLoading] = useState(true);

  const [isM2mModalOpen, setIsM2mModalOpen] = useState(false);
  const [m2mInitialClientId, setM2mInitialClientId] = useState('');
  const [m2mInitialTab, setM2mInitialTab] = useState('settle');
  const [onlyUnlinkedReceipts, setOnlyUnlinkedReceipts] = useState(false);
  const [cancellingClientPrepId, setCancellingClientPrepId] = useState('');

  const [viewMode, setViewMode] = useState('invoices'); // 'invoices' | 'clients_forecast' | 'all_receipts'
  const [searchTerm, setSearchTerm] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [dueStatusFilter, setDueStatusFilter] = useState('all'); // 'all' | 'overdue' | 'due_30d' | 'upcoming' | 'as_sold'
  const [dueDateFrom, setDueDateFrom] = useState('');
  const [dueDateTo, setDueDateTo] = useState('');
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);
  const [showPreparedDrawer, setShowPreparedDrawer] = useState(false);

  // Optional safe picker modal when multiple safes/banks exist
  const [safePickerTarget, setSafePickerTarget] = useState(null);

  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, 'sales_invoices'), (snap) => {
        setSalesInvoices(snap.docs.map((d) => ({ id: d.id, docId: d.id, ...d.data() })));
        setLoading(false);
      }),
      onSnapshot(collection(db, 'clients'), (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.tradeNameAr || a.nameAr || '').localeCompare(b.tradeNameAr || b.nameAr || '', 'ar'));
        setClients(list);
      }),
      onSnapshot(collection(db, 'client_contracts'), (snap) => {
        setContractDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      ...(propCashTransactions === undefined
        ? [
            onSnapshot(collection(db, 'cash_transactions'), (snap) => {
              setLocalCashTransactions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
            })
          ]
        : []),
      onSnapshot(collection(db, 'client_advances'), (snap) => {
        setClientAdvances(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'client_settlements'), (snap) => {
        setClientSettlements(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  useEffect(() => {
    if (!focusedClientTarget?.clientId) return;
    setClientFilter(focusedClientTarget.clientId);
    setM2mInitialClientId(focusedClientTarget.clientId);
    setIsM2mModalOpen(true);
  }, [focusedClientTarget]);

  const todayStr = normalizeDateStr(new Date());
  const currentYear = new Date().getFullYear();

  const contracts = useMemo(
    () => contractDocs.filter((d) => !d.recordType || d.recordType === 'contract'),
    [contractDocs]
  );

  const persistedDeductions = useMemo(
    () => contractDocs.filter((d) => d.recordType === 'deduction'),
    [contractDocs]
  );

  const clientsById = useMemo(() => {
    const map = {};
    clients.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [clients]);

  // 1. Open Client Invoices with Contractual Due Dates
  const openInvoiceRecords = useMemo(() => {
    const activeDocs = salesInvoices.filter(
      (d) =>
        !['voided', 'superseded', 'cancelled'].includes(String(d.status || 'issued').toLowerCase()) &&
        d.isLatestVersion !== false
    );

    const taxOrderIds = new Set(
      activeDocs
        .filter((d) => d.docType !== DOC_TYPES.DELIVERY_NOTE && d.orderId)
        .map((d) => String(d.orderId))
    );

    const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();

    return activeDocs
      .filter((d) => {
        if (d.docType === DOC_TYPES.DELIVERY_NOTE && d.orderId && taxOrderIds.has(String(d.orderId))) {
          return false;
        }
        return true;
      })
      .map((d) => {
        const breakdown = extractInvoiceSubtotalBreakdown(d);
        const grandTotal = round2(Number(breakdown.grandTotal) || 0);
        const paidAmount = round2(Number(d.paidAmount) || 0);
        const remainingAmount =
          d.remainingAmount !== undefined
            ? Math.max(0, round2(Number(d.remainingAmount)))
            : Math.max(0, round2(grandTotal - paidAmount));

        if (remainingAmount <= 0.01) return null;

        const clientId = String(d.clientId || d.modelSnapshot?.buyer?.clientId || '').trim();
        const clientObj = clientsById[clientId] || null;
        const clientName =
          d.clientName ||
          clientObj?.tradeNameAr ||
          clientObj?.nameAr ||
          clientObj?.name ||
          clientId ||
          '—';
        const branchName = d.branchName || d.modelSnapshot?.buyer?.branchName || '';
        const invoiceDate = normalizeDateStr(d.invoiceDate || d.createdAt);
        const brandLine =
          String(d.docType || '').toLowerCase() === 'pl' || d.isPrivateLabel ? 'private_label' : 'tawoos';

        const activeContract = resolveActiveContractForClient({
          clientId,
          brandLine,
          date: invoiceDate,
          contracts
        });

        const fallbackContract = activeContract || {
          creditDays: Number(clientObj?.creditDays ?? clientObj?.paymentTermsDays ?? 0),
          dueDateAnchor: 'invoice_date',
          payoutDayRule: ''
        };

        const dueInfo = computeInvoiceDueDate(invoiceDate, fallbackContract);
        let daysDelta = null;
        let dueBucket = 'as_sold';

        if (dueInfo.dueDate) {
          const dueMs = new Date(`${dueInfo.dueDate}T00:00:00Z`).getTime();
          daysDelta = Math.round((dueMs - todayMs) / 86400000);
          if (daysDelta < 0) dueBucket = 'overdue';
          else if (daysDelta <= 30) dueBucket = 'due_30d';
          else dueBucket = 'upcoming';
        }

        return {
          id: d.id,
          serialNo: d.serialNo,
          formattedSerial: formatSerialWithPrefix(d.serialNo, d.docType),
          docType: d.docType,
          orderNo: d.orderNo || '',
          clientId,
          clientName,
          branchName,
          brandLine,
          invoiceDate,
          grandTotal,
          paidAmount,
          remainingAmount,
          contractNumber: activeContract?.contractNumber || null,
          creditDays: dueInfo.creditDays,
          anchor: dueInfo.anchor,
          payoutDayRule: dueInfo.payoutDayRule,
          dueDate: dueInfo.dueDate,
          daysDelta,
          dueBucket
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (!a.dueDate && !b.dueDate) return String(a.invoiceDate).localeCompare(String(b.invoiceDate));
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return String(a.dueDate).localeCompare(String(b.dueDate));
      });
  }, [salesInvoices, clientsById, contracts, todayStr]);

  // 2. Open Deductions (currentYear + previous year carryovers)
  const openDeductionVouchers = useMemo(() => {
    const curr = computeAutoDeductionVouchers({
      contracts,
      salesInvoices,
      persistedDeductions,
      year: currentYear,
      todayStr
    });
    const prev = computeAutoDeductionVouchers({
      contracts,
      salesInvoices,
      persistedDeductions,
      year: currentYear - 1,
      todayStr
    });

    const byCode = new Map();
    [...prev, ...curr].forEach((v) => {
      if (v.status === 'settled' || Math.abs(Number(v.remainingAmount) || 0) <= 0.01) return;
      byCode.set(v.voucherCode, v);
    });
    return Array.from(byCode.values());
  }, [contracts, salesInvoices, persistedDeductions, currentYear, todayStr]);

  const openDeductionsByClient = useMemo(() => {
    const map = {};
    openDeductionVouchers.forEach((v) => {
      if (!v.clientId) return;
      if (!map[v.clientId]) {
        map[v.clientId] = { totalRemaining: 0, count: 0, pendingEtaCount: 0 };
      }
      map[v.clientId].totalRemaining = round2(map[v.clientId].totalRemaining + (Number(v.remainingAmount) || 0));
      map[v.clientId].count += 1;
      if (v.etaInvoice?.required && ['pending', 'discrepancy'].includes(v.etaInvoice?.status)) {
        map[v.clientId].pendingEtaCount += 1;
      }
    });
    return map;
  }, [openDeductionVouchers]);

  // 3. KPIs
  const kpis = useMemo(() => {
    let grossOpen = 0;
    let overdueTotal = 0;
    let due30dTotal = 0;
    openInvoiceRecords.forEach((r) => {
      grossOpen += r.remainingAmount;
      if (r.dueBucket === 'overdue') overdueTotal += r.remainingAmount;
      if (r.dueBucket === 'due_30d') due30dTotal += r.remainingAmount;
    });
    const openDeductionsTotal = openDeductionVouchers.reduce(
      (s, v) => s + (Number(v.remainingAmount) || 0),
      0
    );
    const netExpectedCollections = round2(grossOpen - openDeductionsTotal);

    return {
      grossOpen: round2(grossOpen),
      openDeductionsTotal: round2(openDeductionsTotal),
      netExpectedCollections,
      overdueTotal: round2(overdueTotal),
      due30dTotal: round2(due30dTotal)
    };
  }, [openInvoiceRecords, openDeductionVouchers]);

  // 4. Filtered Invoices
  const filteredInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return openInvoiceRecords.filter((r) => {
      if (clientFilter !== 'all' && r.clientId !== clientFilter) return false;
      if (brandFilter !== 'all' && r.brandLine !== brandFilter) return false;
      if (dueStatusFilter !== 'all' && r.dueBucket !== dueStatusFilter) return false;
      if (dueDateFrom && (!r.dueDate || r.dueDate < dueDateFrom)) return false;
      if (dueDateTo && (!r.dueDate || r.dueDate > dueDateTo)) return false;
      if (q) {
        const hay = `${r.formattedSerial} ${r.orderNo} ${r.clientName} ${r.branchName} ${r.contractNumber || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [openInvoiceRecords, clientFilter, brandFilter, dueStatusFilter, dueDateFrom, dueDateTo, searchTerm]);

  // 5. Client Forecast Summary Rows
  const clientForecastRows = useMemo(() => {
    const map = {};
    openInvoiceRecords.forEach((r) => {
      if (!map[r.clientId]) {
        map[r.clientId] = {
          clientId: r.clientId,
          clientName: r.clientName,
          invoiceCount: 0,
          grossOpen: 0,
          overdueTotal: 0,
          due30dTotal: 0,
          nextDueDate: null
        };
      }
      const entry = map[r.clientId];
      entry.invoiceCount += 1;
      entry.grossOpen = round2(entry.grossOpen + r.remainingAmount);
      if (r.dueBucket === 'overdue') entry.overdueTotal = round2(entry.overdueTotal + r.remainingAmount);
      if (r.dueBucket === 'due_30d') entry.due30dTotal = round2(entry.due30dTotal + r.remainingAmount);
      if (r.dueDate && (!entry.nextDueDate || r.dueDate < entry.nextDueDate)) {
        entry.nextDueDate = r.dueDate;
      }
    });

    // Include clients who may have open deductions even without invoices
    Object.keys(openDeductionsByClient).forEach((cid) => {
      if (!map[cid]) {
        const cl = clientsById[cid];
        map[cid] = {
          clientId: cid,
          clientName: cl?.tradeNameAr || cl?.nameAr || cl?.name || cid,
          invoiceCount: 0,
          grossOpen: 0,
          overdueTotal: 0,
          due30dTotal: 0,
          nextDueDate: null
        };
      }
    });

    const q = searchTerm.trim().toLowerCase();
    return Object.values(map)
      .map((row) => {
        const ded = openDeductionsByClient[row.clientId] || { totalRemaining: 0, count: 0, pendingEtaCount: 0 };
        return {
          ...row,
          openDeductions: ded.totalRemaining,
          deductionCount: ded.count,
          pendingEtaCount: ded.pendingEtaCount,
          netExpected: round2(row.grossOpen - ded.totalRemaining)
        };
      })
      .filter((row) => {
        if (clientFilter !== 'all' && row.clientId !== clientFilter) return false;
        if (q && !row.clientName.toLowerCase().includes(q) && !row.clientId.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.netExpected - a.netExpected);
  }, [openInvoiceRecords, openDeductionsByClient, clientsById, clientFilter, searchTerm]);

  // 5B. Per-Client Unallocated Receipts & Awaiting Clearing/Approval Pools (SSOT)
  const clientPoolResult = useMemo(
    () =>
      computeClientReceiptPools({
        bankTransactions,
        cashTransactions,
        clientAdvances,
        clients,
      }),
    [bankTransactions, cashTransactions, clientAdvances, clients]
  );

  const receiptPoolByClient = useMemo(() => {
    const out = {};
    Object.entries(clientPoolResult.byClient || {}).forEach(([cid, entry]) => {
      out[cid] = {
        ...entry,
        clearedUnalloc: entry.bankUnalloc,
        awaitingClearing: entry.totalPending,
      };
    });
    return out;
  }, [clientPoolResult]);

  const totalUnallocatedPoolAllClients = clientPoolResult.totals?.totalReadyUnallocated || 0;
  const totalPendingReceiptsAllClients = clientPoolResult.totals?.totalPendingReceipts || 0;

  const clientReceiptsFeed = useMemo(() => {
    const all = buildClientReceiptsFeed({
      bankTransactions,
      cashTransactions,
      clientAdvances,
      clients,
    });
    const q = searchTerm.trim().toLowerCase();
    return all.filter((row) => {
      if (clientFilter !== 'all' && row.clientId !== clientFilter) return false;
      if (onlyUnlinkedReceipts && row.allocationState === 'allocated') return false;
      if (dueDateFrom && row.date < dueDateFrom) return false;
      if (dueDateTo && row.date > dueDateTo) return false;
      if (q) {
        const hay = `${row.sourceId} ${row.ref} ${row.clientName} ${row.accountLabel} ${row.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bankTransactions, cashTransactions, clientAdvances, clients, clientFilter, onlyUnlinkedReceipts, dueDateFrom, dueDateTo, searchTerm]);

  const preparedClientVouchers = useMemo(
    () =>
      (paymentBatches || []).filter(
        (b) =>
          b.voucherKind === 'client_collection' &&
          b.executionStatus === 'prepared_for_treasury' &&
          (clientFilter === 'all' || b.clientId === clientFilter)
      ),
    [paymentBatches, clientFilter]
  );

  const handleCancelClientPrepared = async (batch) => {
    setCancellingClientPrepId(batch.id);
    try {
      const fn = httpsCallable(functions, 'financeCancelPreparedDuesVoucher');
      await fn({ batchId: batch.id, currentUser });
      toast.success(
        isAr ? `تم إلغاء إذن التحصيل المُجهز (${batch.id})` : `Prepared voucher ${batch.id} cancelled.`
      );
    } catch (err) {
      showAlert(isAr ? 'خطأ' : 'Error', err?.message || 'Failed to cancel voucher');
    } finally {
      setCancellingClientPrepId('');
    }
  };

  const openM2mSettlementModal = (cid = '', tab = 'settle') => {
    setM2mInitialClientId(cid || (clientFilter !== 'all' ? clientFilter : clients[0]?.id || ''));
    setM2mInitialTab(tab);
    setIsM2mModalOpen(true);
  };

  // Cash-only safes for client collection initiation from Dues Tracking
  // (Bank/cheque receipts must be recorded first in Finance -> Banks, then linked via Settle M2M)
  const allCollectionSafes = useMemo(() => {
    return (cashSafes || [])
      .filter((s) => !s.isDeleted && !String(s.id || '').startsWith('BANK-'))
      .map((s) => ({ ...s, __kind: 'safe' }));
  }, [cashSafes]);

  const triggerCollectForClient = (clientId) => {
    if (!onOpenClientCollection) return;
    if (allCollectionSafes.length === 0) {
      alert(
        isAr
          ? 'لا توجد خزائن نقدية نشطة. للتحصيلات البنكية يرجى تسجيلها أولاً في تبويب البنوك ثم تخصيصها من زر (تسوية).'
          : 'No active cash safes found. Bank receipts must be recorded first in Finance → Banks, then allocated via Settle (M2M).'
      );
      return;
    }
    if (allCollectionSafes.length === 1) {
      onOpenClientCollection(allCollectionSafes[0], clientId, clients);
    } else {
      setSafePickerTarget({
        clientId,
        clientName: clientsById[clientId]?.tradeNameAr || clientsById[clientId]?.nameAr || clientId,
      });
    }
  };

  const activeClientFiltersCount = [
    clientFilter && clientFilter !== 'all' ? clientFilter : '',
    brandFilter && brandFilter !== 'all' ? brandFilter : '',
    dueStatusFilter && dueStatusFilter !== 'all' ? dueStatusFilter : '',
    dueDateFrom,
    dueDateTo,
  ].filter(Boolean).length;

  return (
    <div className="space-y-4">
      {/* Separated Workspace Header & Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
        <div>
          <h2 className="text-sm font-black text-slate-900">
            {isAr ? 'لوحة متابعة استحقاقات وتحصيلات العملاء' : 'Clients Receivables & Collections'}
          </h2>
          <p className="text-[11px] text-slate-500 font-semibold mt-0.5">
            {isAr ? 'صافي التحصيل المتوقع بعد الخصومات:' : 'Net Expected Collections after Deductions:'}{' '}
            <span className="font-mono font-black text-emerald-700">
              {kpis.netExpectedCollections.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
              {isAr ? 'ج.م' : 'EGP'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openM2mSettlementModal(clientFilter !== 'all' ? clientFilter : '', 'prepare')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 text-xs font-extrabold transition cursor-pointer shadow-2xs"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>{isAr ? 'إعداد إذن تحصيل (مُجهز)' : 'Prepare Collection Voucher'}</span>
          </button>
          <button
            type="button"
            onClick={() => openM2mSettlementModal(clientFilter !== 'all' ? clientFilter : '', 'settle')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition cursor-pointer shadow-xs"
          >
            <ArrowRightLeft className="w-4 h-4" />
            <span>{isAr ? 'تسوية وتخصيص التحصيلات (M2M)' : 'Settle & Allocate Receipts (M2M)'}</span>
            {totalUnallocatedPoolAllClients > 0.01 && (
              <span className="px-2 py-0.5 rounded-full bg-white/20 font-mono text-[10px]">
                {totalUnallocatedPoolAllClients.toLocaleString()} EGP
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 4-Column Interactive Executive KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setViewMode('invoices');
            setDueStatusFilter('all');
          }}
          className={`bg-slate-50/60 hover:bg-slate-50 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
            viewMode === 'invoices' && dueStatusFilter === 'all'
              ? 'border-blue-300 ring-1 ring-blue-200'
              : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-600 font-bold mb-1">
            <span>{isAr ? 'إجمالي الفواتير المفتوحة' : 'Gross Open Receivables'}</span>
            <Wallet className="h-4 w-4 text-blue-600" />
          </div>
          <div className="text-lg font-black font-mono text-slate-900">
            {kpis.grossOpen.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
            <span className="text-xs font-normal text-slate-400">EGP</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] mt-1">
            <span className="text-violet-700 font-semibold">
              {isAr ? 'خصومات:' : 'Deductions:'}{' '}
              <span className="font-mono font-bold">-{kpis.openDeductionsTotal.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
            </span>
            <span className="text-emerald-700 font-bold">
              {isAr ? 'صافي:' : 'Net:'}{' '}
              <span className="font-mono">{kpis.netExpectedCollections.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span>
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('invoices');
            setDueStatusFilter((prev) => (prev === 'overdue' ? 'all' : 'overdue'));
          }}
          className={`bg-white hover:bg-rose-50/40 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
            viewMode === 'invoices' && dueStatusFilter === 'overdue'
              ? 'border-rose-400 ring-2 ring-rose-200 bg-rose-50/30'
              : 'border-rose-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-rose-700 font-bold mb-1">
            <span>{isAr ? 'فواتير متأخرة الاستحقاق' : 'Overdue Receivables'}</span>
            <AlertTriangle className="h-4 w-4 text-rose-600" />
          </div>
          <div className="text-lg font-black font-mono text-rose-700">
            {kpis.overdueTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
            <span className="text-xs font-normal text-rose-400">EGP</span>
          </div>
          <div className="text-[11px] text-rose-600 mt-1">
            {isAr ? 'اضغط للتصفية بالمتأخر' : 'Click to filter overdue'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('invoices');
            setDueStatusFilter((prev) => (prev === 'due_30d' ? 'all' : 'due_30d'));
          }}
          className={`bg-white hover:bg-amber-50/40 p-3.5 rounded-2xl border text-start transition cursor-pointer ${
            viewMode === 'invoices' && dueStatusFilter === 'due_30d'
              ? 'border-amber-400 ring-2 ring-amber-200 bg-amber-50/30'
              : 'border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-amber-800 font-bold mb-1">
            <span>{isAr ? 'مستحق خلال 30 يوم' : 'Due Within 30 Days'}</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="text-lg font-black font-mono text-amber-800">
            {kpis.due30dTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
            <span className="text-xs font-normal text-amber-500">EGP</span>
          </div>
          <div className="text-[11px] text-amber-700 mt-1">
            {isAr ? 'اضغط للتصفية بمستحق <=30 يوم' : 'Click to filter <= 30d'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => openM2mSettlementModal(clientFilter !== 'all' ? clientFilter : '')}
          className="bg-sky-50/70 hover:bg-sky-50 p-3.5 rounded-2xl border border-sky-200 text-start transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-sky-900 font-bold mb-1">
            <span>{isAr ? 'تحصيلات غير مخصصة (خزينة/بنوك)' : 'Unallocated Receipts'}</span>
            <ArrowRightLeft className="h-4 w-4 text-sky-600" />
          </div>
          <div className="text-lg font-black font-mono text-sky-800">
            {totalUnallocatedPoolAllClients.toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
            <span className="text-xs font-normal text-sky-600">EGP</span>
          </div>
          <div className="text-[11px] text-sky-700 mt-1">
            {isAr ? 'تحت التحصيل/الاعتماد:' : 'Pending Clearing/Appr:'}{' '}
            <span className="font-mono font-bold">
              {totalPendingReceiptsAllClients.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>
        </button>
      </div>

      {/* Collapsible Prepared Client Collection Vouchers Pill-Drawer (collapsed by default) */}
      {preparedClientVouchers.length > 0 && (
        <div className="bg-indigo-50/65 border border-indigo-200 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPreparedDrawer((v) => !v)}
            className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-indigo-900 hover:bg-indigo-100/50 transition cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600 shrink-0" />
              <span>
                {isAr
                  ? `أذون تحصيل عملاء مُجهزة بانتظار الخزينة أو البنك (${preparedClientVouchers.length})`
                  : `Prepared Client Collection Vouchers Awaiting Safe / Bank (${preparedClientVouchers.length})`}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white text-indigo-800 border border-indigo-200 font-mono text-[10px]">
                {preparedClientVouchers
                  .reduce((s, b) => s + Number(b.netReleaseAmount || 0), 0)
                  .toLocaleString('en-US', { minimumFractionDigits: 2 })}{' '}
                EGP
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700">
              <span>{showPreparedDrawer ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? 'عرض التفاصيل' : 'Show Queue')}</span>
              {showPreparedDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>
          {showPreparedDrawer && (
            <div className="p-3 pt-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 border-t border-indigo-200/70">
              {preparedClientVouchers.map((b) => (
                <div key={b.id} className="bg-white border border-indigo-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-black text-indigo-900 truncate">{b.id}</div>
                    <div className="font-bold text-slate-800 truncate">{b.clientName || b.clientId}</div>
                    <div className="text-[10px] text-slate-500">
                      {b.paymentDate} • {(b.allocations || []).length} {isAr ? 'فاتورة' : 'invoice(s)'}
                    </div>
                  </div>
                  <div className="text-end shrink-0 space-y-1">
                    <div className="font-mono font-black text-emerald-700">
                      {Number(b.netReleaseAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                    </div>
                    <div className="flex items-center justify-end gap-1">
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
                      <button
                        type="button"
                        disabled={cancellingClientPrepId === b.id}
                        onClick={() => handleCancelClientPrepared(b)}
                        className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Unified View Switcher, Search, Collapsible Filters & Content Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-3 bg-slate-50/70 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70">
                <button
                  type="button"
                  onClick={() => setViewMode('invoices')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    viewMode === 'invoices' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? `استحقاق الفواتير (${filteredInvoices.length})` : `Invoices & Due Dates (${filteredInvoices.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('clients_forecast')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    viewMode === 'clients_forecast' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? `توقعات التحصيل (${clientForecastRows.length})` : `Client Forecast (${clientForecastRows.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('all_receipts')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 ${
                    viewMode === 'all_receipts' ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>
                    {isAr
                      ? `سجل التحصيلات (${clientReceiptsFeed.length})`
                      : `Receipts Ledger (${clientReceiptsFeed.length})`}
                  </span>
                </button>
              </div>

              {viewMode === 'all_receipts' && (
                <button
                  type="button"
                  onClick={() => setOnlyUnlinkedReceipts((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                    onlyUnlinkedReceipts
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isAr
                    ? onlyUnlinkedReceipts ? '✓ غير المربوطة فقط' : 'تصفية: غير المربوطة'
                    : onlyUnlinkedReceipts ? '✓ Unlinked Only' : 'Filter: Unlinked'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              <div className="relative min-w-[200px] sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={isAr ? 'بحث بالفاتورة، أمر البيع، العميل...' : 'Search invoice #, order #, client...'}
                  className="w-full ps-8 pe-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowFiltersDrawer((v) => !v)}
                aria-expanded={showFiltersDrawer}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                  showFiltersDrawer || activeClientFiltersCount > 0
                    ? 'bg-blue-50 text-blue-800 border-blue-300'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>{isAr ? 'تصفية متقدمة' : 'Filters'}</span>
                {activeClientFiltersCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white font-mono text-[10px]">
                    {activeClientFiltersCount}
                  </span>
                )}
                {showFiltersDrawer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {showFiltersDrawer && (
            <div className="pt-3 border-t border-slate-200/80 space-y-2.5 animate-in fade-in duration-100">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-[220px] flex-1 max-w-xs">
                  <AdaptiveSelect
                    options={[
                      { value: 'all', label: isAr ? 'كل العملاء' : 'All Clients' },
                      ...clients.map((c) => ({
                        value: c.id,
                        label: isAr ? (c.tradeNameAr || c.nameAr || c.id) : (c.tradeNameEn || c.tradeNameAr || c.id),
                        sublabel: c.id,
                      })),
                    ]}
                    value={clientFilter}
                    onChange={(val) => setClientFilter(val || 'all')}
                    placeholder={isAr ? 'اختر العميل...' : 'Select client...'}
                    isAr={isAr}
                    className="px-3 py-2 text-xs font-bold bg-white border border-slate-200 rounded-xl"
                  />
                </div>

                {viewMode === 'invoices' && (
                  <>
                    <select
                      value={brandFilter}
                      onChange={(e) => setBrandFilter(e.target.value)}
                      className="px-3 py-2 text-xs font-bold bg-white border border-slate-200 rounded-xl"
                    >
                      <option value="all">{isAr ? 'كل البراندات' : 'All Brands'}</option>
                      <option value="tawoos">{isAr ? 'الطاووس' : 'Tawoos'}</option>
                      <option value="private_label">{isAr ? 'برايفت لابل' : 'Private Label'}</option>
                    </select>

                    <select
                      value={dueStatusFilter}
                      onChange={(e) => setDueStatusFilter(e.target.value)}
                      className="px-3 py-2 text-xs font-bold bg-white border border-slate-200 rounded-xl"
                    >
                      <option value="all">{isAr ? 'كل حالات الاستحقاق' : 'All Due Statuses'}</option>
                      <option value="overdue">{isAr ? 'متأخر السداد' : 'Overdue'}</option>
                      <option value="due_30d">{isAr ? 'مستحق خلال 30 يوم' : 'Due <= 30 Days'}</option>
                      <option value="upcoming">{isAr ? 'مستحق لاحقاً (>30 يوم)' : 'Upcoming (>30d)'}</option>
                      <option value="as_sold">{isAr ? 'حسب البيع (تصريف)' : 'As Sold'}</option>
                    </select>

                    <input
                      type="date"
                      value={dueDateFrom}
                      onChange={(e) => setDueDateFrom(e.target.value)}
                      className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-xl"
                      title={isAr ? 'استحقاق من' : 'Due From'}
                    />
                    <input
                      type="date"
                      value={dueDateTo}
                      onChange={(e) => setDueDateTo(e.target.value)}
                      className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-xl"
                      title={isAr ? 'استحقاق إلى' : 'Due To'}
                    />
                  </>
                )}

                {(activeClientFiltersCount > 0 || searchTerm) && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientFilter('all');
                      setBrandFilter('all');
                      setDueStatusFilter('all');
                      setDueDateFrom('');
                      setDueDateTo('');
                      setSearchTerm('');
                    }}
                    className="ms-auto px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer"
                  >
                    {isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Content Table */}
        {loading ? (
          <div className="p-10 text-center text-xs font-bold text-slate-400">
            {isAr ? 'جاري تحميل مستحقات العملاء والعقود...' : 'Loading client receivables & contracts...'}
          </div>
        ) : viewMode === 'invoices' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'المستند / التاريخ' : 'Document / Date'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل والبراند' : 'Client & Brand'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'شروط العقد' : 'Contract Terms'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'تاريخ الاستحقاق' : 'Due Date'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'الإجمالي' : 'Total'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المحصل' : 'Paid'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المتبقي' : 'Remaining'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'تحصيل' : 'Collect'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد فواتير عملاء مفتوحة مطابقة.' : 'No matching open client invoices.'}
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((r) => {
                    const dueBadge =
                      r.dueBucket === 'overdue'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : r.dueBucket === 'due_30d'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : r.dueBucket === 'as_sold'
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3">
                          <div className="font-mono font-black text-slate-900">#{r.formattedSerial}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {r.invoiceDate} {r.orderNo ? `• SO-${r.orderNo}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">{r.clientName}</div>
                          <div className="flex flex-wrap items-center gap-1 mt-0.5">
                            <span className={`px-1.5 py-0.2 rounded text-[9px] font-black border ${
                              r.brandLine === 'private_label'
                                ? 'bg-purple-50 text-purple-700 border-purple-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}>
                              {r.brandLine === 'private_label' ? 'PL' : (isAr ? 'طاووس' : 'Tawoos')}
                            </span>
                            {r.branchName && (
                              <span className="text-[10px] text-slate-500">{r.branchName}</span>
                            )}
                            {(receiptPoolByClient[r.clientId]?.totalReady || 0) > 0.01 && (
                              <button
                                type="button"
                                onClick={() => openM2mSettlementModal(r.clientId)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[9px] font-black font-mono cursor-pointer"
                              >
                                {isAr ? 'غير مخصص:' : 'Unalloc:'}{' '}
                                {receiptPoolByClient[r.clientId].totalReady.toLocaleString()}
                              </button>
                            )}
                            {(receiptPoolByClient[r.clientId]?.totalPending || 0) > 0.01 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold font-mono">
                                {isAr ? 'معلق:' : 'Pending:'}{' '}
                                {receiptPoolByClient[r.clientId].totalPending.toLocaleString()}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-[11px] font-bold text-slate-700">
                            {r.anchor === 'as_sold'
                              ? (isAr ? 'حسب البيع' : 'As Sold')
                              : `${r.creditDays} ${isAr ? 'يوم' : 'd'} (${r.anchor === 'end_of_supply_month' ? (isAr ? 'نهاية الشهر' : 'EOM') : (isAr ? 'تاريخ الفاتورة' : 'Inv Date')})`}
                          </div>
                          {r.payoutDayRule && <div className="text-[10px] text-slate-500">{r.payoutDayRule}</div>}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900">{r.dueDate || (isAr ? 'حسب البيع' : 'As Sold')}</div>
                          {r.daysDelta !== null && (
                            <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-black border ${dueBadge}`}>
                              {r.daysDelta < 0
                                ? (isAr ? `متأخر ${Math.abs(r.daysDelta)} يوم` : `${Math.abs(r.daysDelta)}d overdue`)
                                : (isAr ? `متبقي ${r.daysDelta} يوم` : `in ${r.daysDelta}d`)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-end font-mono text-slate-600">{r.grandTotal.toLocaleString()}</td>
                        <td className="py-3 px-3 text-end font-mono text-emerald-700">{r.paidAmount.toLocaleString()}</td>
                        <td className="py-3 px-3 text-end font-mono font-black text-slate-900">{r.remainingAmount.toLocaleString()}</td>
                        <td className="py-3 px-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => openM2mSettlementModal(r.clientId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-black cursor-pointer"
                              title={isAr ? 'تخصيص وتسوية تحصيلات العميل مع الفواتير' : 'Settle & Allocate Client Receipts'}
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>{isAr ? 'تسوية' : 'Settle'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerCollectForClient(r.clientId)}
                              title={isAr ? 'تحصيل نقدي في الخزينة (التحصيلات البنكية تُسجل من تبويب البنوك أولاً)' : 'Record Cash Safe Collection (Bank receipts are recorded in Banks first)'}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-black cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>{isAr ? 'تحصيل نقدي' : 'Cash Collect'}</span>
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
        ) : viewMode === 'all_receipts' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'المستند / القناة' : 'Source / Channel'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل' : 'Client'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'الحساب / الخزينة' : 'Account / Safe'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'إجمالي التحصيل' : 'Gross'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المخصص' : 'Allocated'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'غير مخصص' : 'Unallocated'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clientReceiptsFeed.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد تحصيلات أو دفعات مقدمة مطابقة.' : 'No matching client receipts or advances.'}
                    </td>
                  </tr>
                ) : (
                  clientReceiptsFeed.map((rc) => (
                    <tr key={rc.uid} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <div className="font-mono font-black text-slate-900">{rc.sourceId}</div>
                        <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1">
                          <span>
                            {rc.channel === 'bank_cheque'
                              ? isAr ? 'شيك وارد' : 'Incoming Cheque'
                              : rc.channel === 'bank_transfer'
                                ? isAr ? 'تحويل بنكي وارد' : 'Bank Transfer In'
                                : rc.channel === 'client_advance'
                                  ? isAr ? 'دفعة عميل مقدمة' : 'Client Advance'
                                  : isAr ? 'سند تحصيل خزينة' : 'Cash Receipt'}
                          </span>
                          {rc.isInAdvanceGl && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-bold">
                              {isAr ? 'دفعة مقدمة (2020205)' : 'In-Advance (2020205)'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">{rc.clientName || '—'}</div>
                        <div className="text-[10px] font-mono text-slate-400">{rc.clientId || '—'}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 font-semibold">
                        <div>{rc.accountLabel}</div>
                        {rc.ref && rc.ref !== rc.sourceId && (
                          <div className="text-[10px] font-mono text-slate-400">#{rc.ref}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600">{rc.date || '—'}</td>
                      <td className="py-3 px-3 text-end font-mono font-bold text-slate-900">
                        {rc.grossAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3 text-end font-mono font-semibold text-emerald-700">
                        {rc.allocatedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3 text-end font-mono font-black text-sky-700">
                        {rc.unallocatedAmount > 0.01
                          ? rc.unallocatedAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {rc.allocationState === 'draft' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-300 border-dashed">
                            <Clock className="w-3 h-3" />
                            {isAr ? 'مسودة بالبنك (Draft)' : 'Draft in Bank'}
                          </span>
                        ) : rc.allocationState === 'awaiting_clearing' || rc.allocationState === 'awaiting_approval' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            <Clock className="w-3 h-3" />
                            {rc.allocationState === 'awaiting_approval'
                              ? isAr ? 'بانتظار اعتماد الخزينة' : 'Pending Approval'
                              : isAr ? 'شيك/تحويل تحت التحصيل' : 'Awaiting Clearing'}
                          </span>
                        ) : rc.allocationState === 'allocated' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            {isAr ? 'مخصص بالكامل' : 'Fully Allocated'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
                            {rc.allocationState === 'partial'
                              ? isAr ? 'مخصص جزئياً' : 'Partial'
                              : isAr ? 'غير مخصص' : 'Unallocated'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {rc.unallocatedAmount > 0.01 && rc.clientId && (
                            <button
                              type="button"
                              onClick={() => openM2mSettlementModal(rc.clientId)}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition cursor-pointer"
                            >
                              {isAr ? 'تسوية' : 'Settle'}
                            </button>
                          )}
                          {(rc.sourceType === 'bank_tx' || rc.sourceType === 'cash_tx') && (
                            <button
                              type="button"
                              onClick={() => {
                                if (rc.sourceType === 'bank_tx') {
                                  window.__appFocusBankTxId = rc.sourceId;
                                  window.dispatchEvent(new CustomEvent('app_focus_bank_tx', { detail: { txId: rc.sourceId } }));
                                  window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }));
                                } else {
                                  window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }));
                                }
                              }}
                              className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold transition cursor-pointer"
                            >
                              {isAr ? 'المصدر' : 'Source'}
                            </button>
                          )}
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
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل' : 'Client'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'فواتير مفتوحة' : 'Open Invs'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'إجمالي المديونية' : 'Gross Open'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'خصومات عقود مفتوحة' : 'Open Deductions'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'صافي التحصيل المتوقع' : 'Net Expected'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'متأخر السداد' : 'Overdue'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'أقرب استحقاق' : 'Next Due'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'تحصيل ومطابقة' : 'Collect'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clientForecastRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد أرصدة عملاء مفتوحة.' : 'No open client balances.'}
                    </td>
                  </tr>
                ) : (
                  clientForecastRows.map((row) => (
                    <tr key={row.clientId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">{row.clientName}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          {row.pendingEtaCount > 0 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                              <FileCheck2 className="w-3 h-3" />
                              {row.pendingEtaCount} {isAr ? 'فاتورة ETA معلقة' : 'pending ETA inv'}
                            </span>
                          )}
                          {(receiptPoolByClient[row.clientId]?.totalReady || 0) > 0.01 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-black font-mono">
                              {isAr ? 'رصيد غير مخصص:' : 'Unallocated:'} {receiptPoolByClient[row.clientId].totalReady.toLocaleString()} EGP
                            </span>
                          )}
                          {(receiptPoolByClient[row.clientId]?.awaitingClearing || 0) > 0.01 && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold font-mono">
                              {isAr ? 'شيكات تحت التحصيل:' : 'Awaiting Clearing:'} {receiptPoolByClient[row.clientId].awaitingClearing.toLocaleString()}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-slate-700">{row.invoiceCount}</td>
                      <td className="py-3 px-3 text-end font-mono font-bold text-slate-800">{row.grossOpen.toLocaleString()}</td>
                      <td className="py-3 px-3 text-end font-mono font-bold text-violet-700">
                        {row.openDeductions !== 0 ? `-${row.openDeductions.toLocaleString()}` : '0'}
                        {row.deductionCount > 0 && (
                          <div className="text-[10px] text-slate-400">({row.deductionCount} {isAr ? 'بند' : 'vouchers'})</div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-end font-mono font-black text-emerald-700">{row.netExpected.toLocaleString()} EGP</td>
                      <td className="py-3 px-3 text-end font-mono font-bold text-rose-600">{row.overdueTotal.toLocaleString()}</td>
                      <td className="py-3 px-3 text-center font-mono text-[11px] text-slate-600">{row.nextDueDate || '—'}</td>
                      <td className="py-3 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => openM2mSettlementModal(row.clientId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>{isAr ? 'تسوية' : 'Settle'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerCollectForClient(row.clientId)}
                            title={isAr ? 'تحصيل نقدي في الخزينة (التحصيلات البنكية تُسجل من تبويب البنوك أولاً)' : 'Record Cash Safe Collection (Bank receipts are recorded in Banks first)'}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>{isAr ? 'تحصيل نقدي' : 'Cash Collect'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cash Safe Picker Modal when multiple physical cash safes exist */}
      {safePickerTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4" dir={isAr ? 'rtl' : 'ltr'}>
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Vault className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <h4 className="text-sm font-black text-slate-900">
                    {isAr ? `اختر الخزينة النقدية لتحصيل: ${safePickerTarget.clientName}` : `Select Cash Safe for ${safePickerTarget.clientName}`}
                  </h4>
                  <p className="text-[10px] text-slate-500 font-semibold mt-0.5">
                    {isAr
                      ? 'للتحصيلات البنكية أو الشيكات: تُسجل في تبويب (البنوك) أولاً ثم تُخصص عبر زر (تسوية).'
                      : 'Bank & cheque receipts are recorded in Banks first, then allocated here via Settle.'}
                  </p>
                </div>
              </div>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1.5">
              {allCollectionSafes.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    const target = safePickerTarget;
                    setSafePickerTarget(null);
                    onOpenClientCollection(s, target.clientId, clients);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/60 flex items-center justify-between text-xs font-bold text-slate-800 cursor-pointer"
                >
                  <span>{isAr ? (s.nameAr || s.name || s.id) : (s.nameEn || s.nameAr || s.id)}</span>
                  <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">SAFE</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSafePickerTarget(null)}
                className="px-4 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Client Many-to-Many Receipts/Deductions -> Invoices Settlement Modal */}
      <ClientManyToManySettlementModal
        isOpen={isM2mModalOpen}
        onClose={() => setIsM2mModalOpen(false)}
        initialClientId={m2mInitialClientId}
        initialTab={m2mInitialTab}
        clients={clients}
        bankAccounts={bankAccounts}
        bankTransactions={bankTransactions}
        cashTransactions={cashTransactions}
        clientAdvances={clientAdvances}
        openInvoiceRecords={openInvoiceRecords}
        openDeductionVouchers={openDeductionVouchers}
        clientSettlements={clientSettlements}
        currentUser={currentUser}
        isAr={isAr}
      />
    </div>
  );
}
