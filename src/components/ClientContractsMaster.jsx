import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  deleteDoc,
  serverTimestamp
} from 'firebase/firestore';
import {
  Handshake,
  Tag,
  Receipt,
  Plus,
  Search,
  Edit3,
  Copy,
  Trash2,
  Coins,
  FileCheck2,
  Calendar,
  Building2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Sparkles,
  Filter,
  RefreshCw,
  FileSpreadsheet
} from 'lucide-react';
import ContractEditorModal from './contracts/ContractEditorModal';
import InvoiceDiscountEditorModal from './contracts/InvoiceDiscountEditorModal';
import ImportSales2026Modal from './contracts/ImportSales2026Modal';
import {
  ManualDeductionModal,
  DeductionSettlementModal,
  DeductionEtaInvoiceModal
} from './contracts/DeductionActionModals';
import {
  CONTRACT_BRAND_LINES,
  DUE_DATE_ANCHORS,
  ETA_INVOICE_STATUSES,
  CONTRACT_RULE_DEFINITIONS,
  computeAutoDeductionVouchers,
  generateNextContractCode,
  normalizeDateStr,
  sanitizeFirestorePayload,
  round2
} from '../utils/clientContractsEngine';

export default function ClientContractsMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const currentUserName =
    currentUser?.name ||
    currentUser?.nameAr ||
    currentUser?.displayName ||
    currentUser?.username ||
    currentUser?.email ||
    (isAr ? 'مستخدم معتمد' : 'Authorized User');
  const currentUserId = currentUser?.id || currentUser?.uid || 'usr_unknown';
  const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');

  const resolveActionPerm = (key) => {
    if (isGeneralAdmin) return true;
    if (permissions?.actions?.[`client_contracts.${key}`] !== undefined) {
      return permissions.actions[`client_contracts.${key}`] === true;
    }
    if (permissions?.modules?.client_contracts?.actions?.[key] !== undefined) {
      return permissions.modules.client_contracts.actions[key] === true;
    }
    if (permissions?.actions?.[key] !== undefined) {
      return permissions.actions[key] === true;
    }
    return true;
  };

  const canCreate = resolveActionPerm('canCreate');
  const canEdit = resolveActionPerm('canEdit');
  const canDelete = resolveActionPerm('canDelete');

  // Firestore State
  const [contractDocs, setContractDocs] = useState([]);
  const [clients, setClients] = useState([]);
  const [products, setProducts] = useState([]);
  const [salesInvoices, setSalesInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Navigation & Filters
  const [subTab, setSubTab] = useState('contracts');
  const [searchQuery, setSearchQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [etaFilter, setEtaFilter] = useState('all');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // Modal States
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState(null);

  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingManual, setEditingManual] = useState(null);

  const [settlementModalVoucher, setSettlementModalVoucher] = useState(null);
  const [etaModalVoucher, setEtaModalVoucher] = useState(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Subscriptions
  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, 'client_contracts'), (snap) => {
        setContractDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      }),
      onSnapshot(collection(db, 'clients'), (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.tradeNameAr || a.nameAr || '').localeCompare(b.tradeNameAr || b.nameAr || '', 'ar'));
        setClients(list);
      }),
      onSnapshot(collection(db, 'finished_products'), (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.nameAr || '').localeCompare(b.nameAr || '', 'ar'));
        setProducts(list);
      }),
      onSnapshot(collection(db, 'sales_invoices'), (snap) => {
        setSalesInvoices(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const contracts = useMemo(
    () => contractDocs.filter((d) => !d.recordType || d.recordType === 'contract'),
    [contractDocs]
  );

  const invoiceDiscountSchedules = useMemo(
    () => contractDocs.filter((d) => d.recordType === 'invoice_discount'),
    [contractDocs]
  );

  const persistedDeductions = useMemo(
    () => contractDocs.filter((d) => d.recordType === 'deduction'),
    [contractDocs]
  );

  const todayStr = normalizeDateStr(new Date());

  // Dynamic Ledger of Auto + Manual Deductions
  const allVouchers = useMemo(() => {
    return computeAutoDeductionVouchers({
      contracts,
      salesInvoices,
      persistedDeductions,
      year: selectedYear,
      todayStr
    });
  }, [contracts, salesInvoices, persistedDeductions, selectedYear, todayStr]);

  const productsById = useMemo(() => {
    const map = {};
    products.forEach((p) => {
      map[p.id] = p;
    });
    return map;
  }, [products]);

  const clientsById = useMemo(() => {
    const map = {};
    clients.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [clients]);

  // KPIs
  const kpis = useMemo(() => {
    const activeContracts = contracts.filter((c) => {
      if (c.status && c.status !== 'active') return false;
      const s = normalizeDateStr(c.startDate);
      const e = normalizeDateStr(c.endDate);
      if (s && todayStr < s) return false;
      if (e && todayStr > e) return false;
      return true;
    }).length;

    const activeSchedules = invoiceDiscountSchedules.filter((s) => {
      if (s.status && s.status !== 'active') return false;
      const start = normalizeDateStr(s.startDate);
      const end = normalizeDateStr(s.endDate);
      if (start && todayStr < start) return false;
      if (end && todayStr > end) return false;
      return true;
    }).length;

    const openRemainingEgp = round2(
      allVouchers.reduce((sum, v) => {
        if (v.status === 'settled') return sum;
        return sum + (Number(v.remainingAmount) || 0);
      }, 0)
    );

    const pendingEtaCount = allVouchers.filter(
      (v) => v.etaInvoice?.required && (v.etaInvoice?.status === 'pending' || v.etaInvoice?.status === 'discrepancy')
    ).length;

    return {
      activeContracts,
      activeSchedules,
      openRemainingEgp,
      pendingEtaCount
    };
  }, [contracts, invoiceDiscountSchedules, allVouchers, todayStr]);

  // Filtered Lists
  const filteredContracts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contracts
      .filter((c) => {
        if (clientFilter !== 'all' && c.clientId !== clientFilter) return false;
        if (brandFilter !== 'all' && (c.brandLine || 'tawoos') !== brandFilter) return false;
        if (statusFilter !== 'all' && (c.status || 'active') !== statusFilter) return false;
        if (q) {
          const hay = `${c.contractNumber || ''} ${c.clientName || ''} ${c.clientNameEn || ''} ${c.payoutDayRule || ''} ${c.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
  }, [contracts, clientFilter, brandFilter, statusFilter, searchQuery]);

  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoiceDiscountSchedules
      .filter((s) => {
        if (clientFilter !== 'all' && s.clientId !== clientFilter) return false;
        if (statusFilter !== 'all' && (s.status || 'active') !== statusFilter) return false;
        if (q) {
          const hay = `${s.code || ''} ${s.clientName || ''} ${s.clientNameEn || ''} ${s.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
  }, [invoiceDiscountSchedules, clientFilter, statusFilter, searchQuery]);

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allVouchers.filter((v) => {
      if (clientFilter !== 'all' && v.clientId !== clientFilter) return false;
      if (brandFilter !== 'all' && (v.brandLine || 'tawoos') !== brandFilter) return false;
      if (sourceFilter !== 'all' && v.sourceType !== sourceFilter) return false;
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (etaFilter !== 'all' && (v.etaInvoice?.status || 'not_applicable') !== etaFilter) return false;
      if (q) {
        const hay = `${v.voucherCode || ''} ${v.clientName || ''} ${v.contractNumber || ''} ${v.description || ''} ${v.etaInvoice?.etaInternalId || ''} ${v.etaInvoice?.etaUuid || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allVouchers, clientFilter, brandFilter, sourceFilter, statusFilter, etaFilter, searchQuery]);

  // Firestore Persistence Helpers
  const saveRecordToFirestore = async (payload, isEdit = false) => {
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const docRef = doc(db, 'client_contracts', payload.id);
      const record = sanitizeFirestorePayload({
        ...payload,
        updatedAt: nowIso,
        updatedAtServer: serverTimestamp(),
        updatedBy: currentUserId,
        updatedByName: currentUserName,
        ...(!isEdit
          ? {
              createdAt: payload.createdAt || nowIso,
              createdAtServer: serverTimestamp(),
              createdBy: payload.createdBy || currentUserId,
              createdByName: payload.createdByName || currentUserName
            }
          : {})
      });
      await setDoc(docRef, record, { merge: true });
      return true;
    } catch (err) {
      console.error('Error saving client_contracts record:', err);
      alert((isAr ? 'حدث خطأ أثناء الحفظ: ' : 'Save failed: ') + (err.message || err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async (docId, label) => {
    if (!canDelete) return;
    const ok = window.confirm(
      isAr ? `هل أنت متأكد من حذف "${label}"؟` : `Are you sure you want to delete "${label}"?`
    );
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'client_contracts', docId));
    } catch (err) {
      console.error('Delete failed:', err);
      alert((isAr ? 'فشل الحذف: ' : 'Delete failed: ') + (err.message || err));
    }
  };

  // Handlers
  const handleRenewContract = (c) => {
    const nextNum = generateNextContractCode(contracts, 'CNT', selectedYear);
    setEditingContract({
      ...c,
      id: undefined,
      contractNumber: nextNum,
      startDate: `${selectedYear}-01-01`,
      endDate: `${selectedYear}-12-31`,
      status: 'active',
      notes: c.notes ? `${c.notes} (${isAr ? 'تجديد' : 'Renewed'})` : ''
    });
    setContractModalOpen(true);
  };

  const handleCloneSchedule = (s) => {
    const nextCode = generateNextContractCode(invoiceDiscountSchedules, 'INVD', selectedYear);
    setEditingSchedule({
      ...s,
      id: undefined,
      code: nextCode,
      scheduleCode: nextCode,
      startDate: todayStr,
      endDate: `${selectedYear}-12-31`,
      status: 'active'
    });
    setDiscountModalOpen(true);
  };

  const renderBrandBadge = (brandLine) => {
    const b = CONTRACT_BRAND_LINES.find((x) => x.id === brandLine) || CONTRACT_BRAND_LINES[0];
    const cls =
      brandLine === 'private_label'
        ? 'bg-purple-50 text-purple-700 border-purple-200'
        : brandLine === 'both'
          ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
          : 'bg-amber-50 text-amber-800 border-amber-200';
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black border ${cls}`}>
        {isAr ? b.labelAr : b.labelEn}
      </span>
    );
  };

  const renderEtaStatusBadge = (etaInvoice) => {
    const statusId = etaInvoice?.status || 'not_applicable';
    const def = ETA_INVOICE_STATUSES.find((s) => s.id === statusId) || ETA_INVOICE_STATUSES[0];
    const colorMap = {
      slate: 'bg-slate-100 text-slate-500 border-slate-200',
      amber: 'bg-amber-50 text-amber-800 border-amber-200',
      sky: 'bg-sky-50 text-sky-700 border-sky-200',
      emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      rose: 'bg-rose-50 text-rose-700 border-rose-200'
    };
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${colorMap[def.color] || colorMap.slate}`}>
        <FileCheck2 className="w-3 h-3" />
        <span>{isAr ? def.labelAr : def.labelEn}</span>
      </span>
    );
  };

  const yearsOptions = [2024, 2025, 2026, 2027, 2028];

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500">{isAr ? 'العقود السارية' : 'Active Contracts'}</p>
            <p className="text-2xl font-black text-slate-900 font-mono mt-0.5">{kpis.activeContracts}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
            <Handshake className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500">{isAr ? 'جداول خصم الفواتير السارية' : 'Active Invoice Discounts'}</p>
            <p className="text-2xl font-black text-emerald-700 font-mono mt-0.5">{kpis.activeSchedules}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
            <Tag className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500">
              {isAr ? `خصومات مفتوحة متوقعة (${selectedYear})` : `Open Deductions (${selectedYear})`}
            </p>
            <p className="text-2xl font-black text-violet-700 font-mono mt-0.5">
              {kpis.openRemainingEgp.toLocaleString()} <span className="text-xs font-bold text-slate-400">EGP</span>
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-violet-50 border border-violet-200 text-violet-600 flex items-center justify-center">
            <Coins className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500">{isAr ? 'فواتير ETA معلقة / بملاحظات' : 'Pending Client ETA Invoices'}</p>
            <p className="text-2xl font-black text-rose-600 font-mono mt-0.5">{kpis.pendingEtaCount}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
            <FileCheck2 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Sub-Tabs Navigation + Primary CTA */}
      <div className="bg-white rounded-2xl border border-slate-200 p-2.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => { setSubTab('contracts'); setStatusFilter('all'); }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              subTab === 'contracts'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Handshake className="w-4 h-4" />
            <span>{isAr ? 'عقود العملاء' : 'Client Contracts'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${subTab === 'contracts' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {contracts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setSubTab('invoice_discounts'); setStatusFilter('all'); }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              subTab === 'invoice_discounts'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Tag className="w-4 h-4" />
            <span>{isAr ? 'خصومات الفواتير الثابتة' : 'Fixed Invoice Discounts'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${subTab === 'invoice_discounts' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {invoiceDiscountSchedules.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setSubTab('deductions'); setStatusFilter('all'); }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              subTab === 'deductions'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>{isAr ? 'خصومات العقود والتسويات و ETA' : 'Deductions & ETA Ledger'}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${subTab === 'deductions' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {allVouchers.length}
            </span>
          </button>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-black shadow-xs transition cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>{isAr ? 'استيراد من Sales 2026' : 'Import Sales 2026'}</span>
            </button>
            {subTab === 'contracts' && (
              <button
                type="button"
                onClick={() => { setEditingContract(null); setContractModalOpen(true); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة عقد عميل' : 'New Contract'}</span>
              </button>
            )}
            {subTab === 'invoice_discounts' && (
              <button
                type="button"
                onClick={() => { setEditingSchedule(null); setDiscountModalOpen(true); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة جدول خصم فاتورة' : 'New Invoice Discount'}</span>
              </button>
            )}
            {subTab === 'deductions' && (
              <button
                type="button"
                onClick={() => { setEditingManual(null); setManualModalOpen(true); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة خصم يدوي (X-)' : 'New Manual Deduction (X-)'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isAr ? 'بحث برقم العقد، الكود، اسم العميل، أو الملاحظات...' : 'Search by code, client, or notes...'}
            className="w-full ps-9 pe-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-amber-500"
          />
        </div>

        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
        >
          <option value="all">{isAr ? 'جميع العملاء' : 'All Clients'}</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {isAr ? (c.tradeNameAr || c.nameAr || c.id) : (c.tradeNameEn || c.tradeNameAr || c.id)}
            </option>
          ))}
        </select>

        {subTab !== 'invoice_discounts' && (
          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
          >
            <option value="all">{isAr ? 'كل البراندات' : 'All Brands'}</option>
            {CONTRACT_BRAND_LINES.map((b) => (
              <option key={b.id} value={b.id}>{isAr ? b.labelAr : b.labelEn}</option>
            ))}
          </select>
        )}

        {subTab === 'deductions' && (
          <>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-3 py-2 text-xs font-mono font-black bg-violet-50 text-violet-800 border border-violet-200 rounded-xl focus:outline-none"
            >
              {yearsOptions.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
            >
              <option value="all">{isAr ? 'كل المصادر (تلقائي + يدوي)' : 'All Sources'}</option>
              <option value="auto">{isAr ? 'تلقائي من العقد' : 'Auto Contract'}</option>
              <option value="manual">{isAr ? 'يدوي (X-)' : 'Manual (X-)'}</option>
            </select>

            <select
              value={etaFilter}
              onChange={(e) => setEtaFilter(e.target.value)}
              className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
            >
              <option value="all">{isAr ? 'كل حالات ETA' : 'All ETA Statuses'}</option>
              {ETA_INVOICE_STATUSES.map((st) => (
                <option key={st.id} value={st.id}>{isAr ? st.labelAr : st.labelEn}</option>
              ))}
            </select>
          </>
        )}

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
        >
          <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
          {subTab === 'deductions' ? (
            <>
              <option value="upcoming">{isAr ? 'قادم (Upcoming)' : 'Upcoming'}</option>
              <option value="open">{isAr ? 'مفتوح (Open)' : 'Open'}</option>
              <option value="partial">{isAr ? 'مسدد جزئياً' : 'Partial'}</option>
              <option value="settled">{isAr ? 'مسوى بالكامل' : 'Settled'}</option>
            </>
          ) : (
            <>
              <option value="active">{isAr ? 'ساري' : 'Active'}</option>
              <option value="draft">{isAr ? 'مسودة' : 'Draft'}</option>
              <option value="expired">{isAr ? 'منتهي' : 'Expired'}</option>
              <option value="terminated">{isAr ? 'ملغي' : 'Terminated'}</option>
            </>
          )}
        </select>
      </div>

      {/* Main Content Area */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs font-bold text-slate-400">
            {isAr ? 'جاري تحميل العقود والخصومات...' : 'Loading contracts & deductions...'}
          </div>
        ) : subTab === 'contracts' ? (
          /* SUB-TAB 1: CONTRACTS MASTER */
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'رقم العقد' : 'Contract #'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل والبراند' : 'Client & Brand'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'فترة السريان' : 'Validity'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'الائتمان والتحصيل' : 'Credit & Payout Terms'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'بنود الخصومات التعاقدية' : 'Deduction Rules'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredContracts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد عقود عملاء مطابقة للبحث.' : 'No client contracts found.'}
                    </td>
                  </tr>
                ) : (
                  filteredContracts.map((c) => {
                    const anchorDef = DUE_DATE_ANCHORS.find((a) => a.id === c.dueDateAnchor);
                    const activeRules = CONTRACT_RULE_DEFINITIONS.filter((def) => Number(c.rules?.[def.key]?.value) > 0);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-3 font-mono font-black text-slate-900 whitespace-nowrap">
                          {c.contractNumber || c.id}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900 mb-1">
                            {isAr ? (c.clientName || clientsById[c.clientId]?.tradeNameAr || c.clientId) : (c.clientNameEn || c.clientName || c.clientId)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {renderBrandBadge(c.brandLine || 'tawoos')}
                            {c.deducts1PctWht !== false && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                -1% WHT
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          <div>{c.startDate || '—'}</div>
                          <div className="text-slate-400">→ {c.endDate || (isAr ? 'مفتوح' : 'Open')}</div>
                        </td>
                        <td className="py-3 px-3 space-y-1">
                          <div className="font-bold text-sky-800">
                            {Number(c.creditDays || 0)} {isAr ? 'يوم' : 'days'} • {isAr ? anchorDef?.labelAr : anchorDef?.labelEn}
                          </div>
                          {c.payoutDayRule && (
                            <div className="text-[11px] text-slate-500">{c.payoutDayRule}</div>
                          )}
                          {Array.isArray(c.centralSupplyBranchIds) && c.centralSupplyBranchIds.length > 0 && (
                            <div className="text-[10px] font-bold text-indigo-700">
                              {isAr ? `توريد مركزي: ${c.centralSupplyBranchIds.length} فروع` : `Central Supply: ${c.centralSupplyBranchIds.length} branches`}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          {activeRules.length === 0 ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-sm">
                              {activeRules.map((def) => {
                                const r = c.rules[def.key];
                                const taxTag = r.taxMode && r.taxMode !== 'pre_vat' ? ' (+Tax)' : '';
                                return (
                                  <span
                                    key={def.key}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[10px] font-bold"
                                  >
                                    <span>{def.code}:</span>
                                    <span>{r.value}{def.isPercent ? '%' : ' EGP'}{taxTag}</span>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            (c.status || 'active') === 'active'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : c.status === 'draft'
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}>
                            {c.status || 'active'}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => { setEditingContract(c); setContractModalOpen(true); }}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-amber-50 hover:text-amber-700 cursor-pointer"
                                title={isAr ? 'تعديل' : 'Edit'}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {canCreate && (
                              <button
                                type="button"
                                onClick={() => handleRenewContract(c)}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
                                title={isAr ? 'تجديد / نسخ' : 'Renew / Clone'}
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord(c.id, c.contractNumber || c.id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                title={isAr ? 'حذف' : 'Delete'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
        ) : subTab === 'invoice_discounts' ? (
          /* SUB-TAB 2: FIXED INVOICE DISCOUNTS */
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'كود الجدول' : 'Code'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل' : 'Client'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'نطاق الفروع' : 'Branch Scope'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'فترة السريان' : 'Validity'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'الأصناف ونسب الخصم' : 'Product Discounts'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSchedules.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد جداول خصم فواتير ثابتة.' : 'No fixed invoice discount schedules found.'}
                    </td>
                  </tr>
                ) : (
                  filteredSchedules.map((s) => {
                    const entries = Object.entries(s.productDiscounts || {}).filter(([, v]) => Number(v) > 0);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-3 font-mono font-black text-slate-900 whitespace-nowrap">
                          {s.code || s.id}
                        </td>
                        <td className="py-3 px-3 font-bold text-slate-900">
                          {isAr ? (s.clientName || clientsById[s.clientId]?.tradeNameAr || s.clientId) : (s.clientNameEn || s.clientName || s.clientId)}
                        </td>
                        <td className="py-3 px-3">
                          {s.applyToAllBranches !== false ? (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                              {isAr ? 'كل الفروع' : 'All Branches'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                              {(s.branchIds || []).length} {isAr ? 'فروع محددة' : 'Specific Branches'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          <div>{s.startDate || '—'}</div>
                          <div className="text-slate-400">→ {s.endDate || (isAr ? 'مفتوح' : 'Open')}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1.5 max-w-md">
                            {entries.slice(0, 6).map(([pid, pct]) => {
                              const p = productsById[pid];
                              const pLabel = p ? (isAr ? p.nameAr : (p.nameEn || p.nameAr)) : pid;
                              return (
                                <span
                                  key={pid}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 text-[10px] font-bold"
                                >
                                  <span className="truncate max-w-[140px]">{pLabel}:</span>
                                  <span className="font-mono text-emerald-700">{pct}%</span>
                                </span>
                              );
                            })}
                            {entries.length > 6 && (
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 text-[10px] font-black">
                                +{entries.length - 6} {isAr ? 'أصناف أخرى' : 'more'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            (s.status || 'active') === 'active'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}>
                            {s.status || 'active'}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => { setEditingSchedule(s); setDiscountModalOpen(true); }}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
                                title={isAr ? 'تعديل' : 'Edit'}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {canCreate && (
                              <button
                                type="button"
                                onClick={() => handleCloneSchedule(s)}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
                                title={isAr ? 'نسخ لفترة جديدة' : 'Clone'}
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord(s.id, s.code || s.id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                title={isAr ? 'حذف' : 'Delete'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
        ) : (
          /* SUB-TAB 3: DEDUCTIONS & ETA LEDGER */
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'كود الخصم' : 'Voucher Code'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'العميل والبيان' : 'Client & Description'}</th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'صالح من' : 'Usable After'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'وعاء المبيعات' : 'Sales Base'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المستحق (Expected)' : 'Expected'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المخصوم (PAID)' : 'Applied'}</th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المتبقي' : 'Remaining'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'فاتورة العميل (ETA)' : 'Client ETA Inv'}</th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400 font-bold">
                      {isAr
                        ? 'لا توجد خصومات عقود أو بنود يدوية مطابقة للفلاتر المحددة.'
                        : 'No deduction vouchers match the selected filters.'}
                    </td>
                  </tr>
                ) : (
                  filteredVouchers.map((v) => {
                    const statusBadge = {
                      upcoming: 'bg-slate-100 text-slate-600 border-slate-200',
                      open: 'bg-amber-50 text-amber-800 border-amber-200',
                      partial: 'bg-sky-50 text-sky-700 border-sky-200',
                      settled: 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }[v.status] || 'bg-slate-100 text-slate-600 border-slate-200';

                    return (
                      <tr key={v.voucherCode} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-3">
                          <div className="font-mono font-black text-slate-900">{v.voucherCode}</div>
                          <span className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[9px] font-black border ${
                            v.sourceType === 'manual'
                              ? 'bg-violet-50 text-violet-700 border-violet-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}>
                            {v.sourceType === 'manual' ? (isAr ? 'يدوي X-' : 'MANUAL X-') : (isAr ? 'تلقائي من العقد' : 'AUTO CONTRACT')}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">
                            {v.clientName || clientsById[v.clientId]?.tradeNameAr || v.clientId}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{isAr ? v.description : (v.descriptionEn || v.description)}</div>
                          <div className="mt-1">{renderBrandBadge(v.brandLine || 'tawoos')}</div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                          {v.usableAfterDate || '—'}
                        </td>
                        <td className="py-3 px-3 text-end font-mono text-[11px] text-slate-600">
                          {v.sourceType === 'auto' && v.isPercent ? (
                            <div>
                              <div>{Number(v.salesBasePreVat || 0).toLocaleString()}</div>
                              <div className="text-[10px] text-slate-400">× {v.rateOrFixed}%</div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-end font-mono">
                          <div className={`font-black ${v.expectedAmount < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                            {Number(v.expectedAmount || 0).toLocaleString()}
                          </div>
                          {v.taxMode && v.taxMode !== 'pre_vat' && (
                            <div className="text-[10px] text-emerald-700 font-bold">
                              {isAr ? `أساسي ${Number(v.baseAmount || 0).toLocaleString()}` : `Base ${Number(v.baseAmount || 0).toLocaleString()}`}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-end font-mono font-bold text-emerald-700">
                          {Number(v.appliedAmount || 0).toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-end font-mono">
                          <div className="font-black text-slate-900">{Number(v.remainingAmount || 0).toLocaleString()}</div>
                          <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[9px] font-black border ${statusBadge}`}>
                            {v.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => setEtaModalVoucher(v)}
                            className="cursor-pointer hover:opacity-80 transition"
                            title={isAr ? 'تحديث بيانات فاتورة ETA' : 'Update ETA Invoice'}
                          >
                            {renderEtaStatusBadge(v.etaInvoice)}
                          </button>
                          {v.etaInvoice?.etaInternalId && (
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">{v.etaInvoice.etaInternalId}</div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center justify-center gap-1">
                            {canEdit && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setSettlementModalVoucher(v)}
                                  className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                                  title={isAr ? 'تسوية ومطابقة التحصيل' : 'Reconcile Settlement'}
                                >
                                  <Coins className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEtaModalVoucher(v)}
                                  className="p-1.5 rounded-lg text-sky-700 hover:bg-sky-50 cursor-pointer"
                                  title={isAr ? 'فاتورة ETA' : 'ETA Invoice'}
                                >
                                  <FileCheck2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            {v.sourceType === 'manual' && canEdit && (
                              <button
                                type="button"
                                onClick={() => { setEditingManual(v); setManualModalOpen(true); }}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-violet-50 hover:text-violet-700 cursor-pointer"
                                title={isAr ? 'تعديل' : 'Edit'}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {v.sourceType === 'manual' && canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord(v.id, v.voucherCode)}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                title={isAr ? 'حذف' : 'Delete'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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
        )}
      </div>

      {/* Modals */}
      <ContractEditorModal
        isOpen={contractModalOpen}
        onClose={() => { setContractModalOpen(false); setEditingContract(null); }}
        onSave={async (payload) => {
          const ok = await saveRecordToFirestore(payload, Boolean(editingContract?.id));
          if (ok) { setContractModalOpen(false); setEditingContract(null); }
        }}
        editingContract={editingContract}
        existingContracts={contracts}
        clients={clients}
        isAr={isAr}
        saving={saving}
      />

      <InvoiceDiscountEditorModal
        isOpen={discountModalOpen}
        onClose={() => { setDiscountModalOpen(false); setEditingSchedule(null); }}
        onSave={async (payload) => {
          const ok = await saveRecordToFirestore(payload, Boolean(editingSchedule?.id));
          if (ok) { setDiscountModalOpen(false); setEditingSchedule(null); }
        }}
        editingSchedule={editingSchedule}
        existingSchedules={invoiceDiscountSchedules}
        clients={clients}
        products={products}
        isAr={isAr}
        saving={saving}
      />

      <ManualDeductionModal
        isOpen={manualModalOpen}
        onClose={() => { setManualModalOpen(false); setEditingManual(null); }}
        onSave={async (payload) => {
          const ok = await saveRecordToFirestore(payload, Boolean(editingManual?.id));
          if (ok) { setManualModalOpen(false); setEditingManual(null); }
        }}
        editingDeduction={editingManual}
        existingDeductions={persistedDeductions}
        clients={clients}
        isAr={isAr}
        saving={saving}
      />

      <DeductionSettlementModal
        isOpen={Boolean(settlementModalVoucher)}
        onClose={() => setSettlementModalVoucher(null)}
        onSave={async (payload) => {
          const ok = await saveRecordToFirestore(payload, Boolean(settlementModalVoucher?.isPersisted));
          if (ok) setSettlementModalVoucher(null);
        }}
        voucher={settlementModalVoucher}
        isAr={isAr}
        saving={saving}
      />

      <DeductionEtaInvoiceModal
        isOpen={Boolean(etaModalVoucher)}
        onClose={() => setEtaModalVoucher(null)}
        onSave={async (payload) => {
          const ok = await saveRecordToFirestore(payload, Boolean(etaModalVoucher?.isPersisted));
          if (ok) setEtaModalVoucher(null);
        }}
        voucher={etaModalVoucher}
        isAr={isAr}
        saving={saving}
      />

      <ImportSales2026Modal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        clients={clients}
        products={products}
        existingDocs={contractDocs}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        isAr={isAr}
      />
    </div>
  );
}
