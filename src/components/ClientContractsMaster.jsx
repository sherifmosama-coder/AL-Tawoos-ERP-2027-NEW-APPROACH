import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { db, functions, openBase64Document } from '../firebase';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  deleteDoc,
  writeBatch,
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
  Building2,
  ChevronDown,
  ChevronRight,
  Paperclip,
  ChevronsDownUp,
  ChevronsUpDown,
  History
} from 'lucide-react';
import FolderTabs from './FolderTabs';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import PeacockLoader from './PeacockLoader';
import HairlineEmptyState from './HairlineEmptyState';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import ContractEditorModal from './contracts/ContractEditorModal';
import InvoiceDiscountEditorModal from './contracts/InvoiceDiscountEditorModal';
import ContractActionMenu from './contracts/ContractActionMenu';
import ContractAuditModal from './contracts/ContractAuditModal';
import {
  ManualDeductionModal,
  DeductionSettlementModal,
  DeductionEtaInvoiceModal
} from './contracts/DeductionActionModals';
import { resolveBranchDisplayName } from './salesOrders/salesOrderConstants';
import {
  CONTRACT_BRAND_LINES,
  DUE_DATE_ANCHORS,
  ETA_INVOICE_STATUSES,
  RULE_FREQUENCIES,
  computeContractLifecycleStatus,
  groupContractsByClientAndBrand,
  groupInvoiceDiscountsByClient,
  computeAutoDeductionVouchers,
  generateNextContractCode,
  buildContractAuditEntry,
  normalizeDateStr,
  sanitizeFirestorePayload,
  round2
} from '../utils/clientContractsEngine';
import { useNotification } from '../context/NotificationContext';

export default function ClientContractsMaster({ currentUser = {}, permissions = null }) {
  const { showAlert, showConfirm, showToast } = useNotification();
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
  const [productCategories, setProductCategories] = useState([]);
  const [salesInvoices, setSalesInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Navigation & Filters (URL-synced subTab)
  const VALID_CONTRACT_SUBTABS = ['contracts', 'invoice_discounts', 'deductions'];
  const [subTab, setSubTab] = useState(() => {
    const s = getScopedHashParams(['client_contracts']).get('subTab');
    return s && VALID_CONTRACT_SUBTABS.includes(s) ? s : 'contracts';
  });

  useEffect(() => {
    syncTabHashParams(['client_contracts'], 'sales', (params) => {
      params.set('subTab', subTab);
    });
  }, [subTab]);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [etaFilter, setEtaFilter] = useState('all');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // Expand / Collapse state for Client Cards and History drawers
  // Tab 1 client groups default to collapsed; Tab 2 stays expanded unless collapsed by user
  const [expandedContractClients, setExpandedContractClients] = useState(() => new Set());
  const [collapsedDiscountClients, setCollapsedDiscountClients] = useState(() => new Set());
  const [expandedHistoryKeys, setExpandedHistoryKeys] = useState(new Set());

  useRecordDeepLinkTarget({
    routeTabId: 'client_contracts',
    loading,
    hasRecord: (id) =>
      contracts.some((c) => c.id === id) ||
      invoiceDiscountSchedules.some((s) => s.id === id) ||
      allVouchers.some((v) => v.id === id || v.voucherCode === id),
    onSubTabChange: (sub) => {
      if (VALID_CONTRACT_SUBTABS.includes(sub)) setSubTab(sub);
    },
    onRevealRecord: (id) => {
      const c = contracts.find((x) => x.id === id);
      const s = invoiceDiscountSchedules.find((x) => x.id === id);
      const v = allVouchers.find((x) => x.id === id || x.voucherCode === id);
      if (c) {
        setSubTab('contracts');
        if (c.clientId) {
          setExpandedContractClients((prev) => {
            const next = new Set(prev);
            next.add(c.clientId);
            return next;
          });
        }
      } else if (s) {
        setSubTab('invoice_discounts');
        if (s.clientId) {
          setCollapsedDiscountClients((prev) => {
            const next = new Set(prev);
            next.delete(s.clientId);
            return next;
          });
        }
      } else if (v) {
        setSubTab('deductions');
      }
      const hadFilters = Boolean(
        searchQuery.trim() ||
          clientFilter !== 'all' ||
          brandFilter !== 'all' ||
          statusFilter !== 'all' ||
          sourceFilter !== 'all' ||
          etaFilter !== 'all'
      );
      setSearchQuery('');
      setClientFilter('all');
      setBrandFilter('all');
      setStatusFilter('all');
      setSourceFilter('all');
      setEtaFilter('all');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار السجل' : 'Filters cleared to show the target record', 'info');
      }
    },
    onNotFound: (id) => {
      showToast?.(isAr ? `السجل (${id}) غير موجود في عقود العملاء` : `Record (${id}) was not found in Client Contracts`, 'warning');
    },
  });

  // Modal States
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState(null);
  const [renewSourceContract, setRenewSourceContract] = useState(null);

  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [renewSourceSchedule, setRenewSourceSchedule] = useState(null);

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [editingManual, setEditingManual] = useState(null);

  const [settlementModalVoucher, setSettlementModalVoucher] = useState(null);
  const [etaModalVoucher, setEtaModalVoucher] = useState(null);
  const [auditModalRecord, setAuditModalRecord] = useState(null);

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
      onSnapshot(collection(db, 'finished_product_categories'), (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (Number(a.sortOrder) || 99) - (Number(b.sortOrder) || 99));
        setProductCategories(list);
      }),
      onSnapshot(collection(db, 'sales_invoices'), (snap) => {
        setSalesInvoices(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const contractDocsById = useMemo(() => {
    const map = {};
    contractDocs.forEach((d) => {
      if (d && d.id && d.recordType !== 'audit_log') map[d.id] = d;
    });
    return map;
  }, [contractDocs]);

  const contracts = useMemo(
    () => contractDocs.filter((d) => !d.recordType || d.recordType === 'contract'),
    [contractDocs]
  );

  const contractsById = useMemo(() => {
    const map = {};
    contracts.forEach((c) => {
      if (c && c.id) map[c.id] = c;
    });
    return map;
  }, [contracts]);

  const invoiceDiscountSchedules = useMemo(
    () => contractDocs.filter((d) => d.recordType === 'invoice_discount'),
    [contractDocs]
  );

  const schedulesById = useMemo(() => {
    const map = {};
    invoiceDiscountSchedules.forEach((s) => {
      if (s && s.id) map[s.id] = s;
    });
    return map;
  }, [invoiceDiscountSchedules]);

  const persistedDeductions = useMemo(
    () => contractDocs.filter((d) => d.recordType === 'deduction'),
    [contractDocs]
  );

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

  const todayStr = normalizeDateStr(new Date());

  // Dynamic Ledger of Auto + Manual Deductions (Tab 3)
  const allVouchers = useMemo(() => {
    return computeAutoDeductionVouchers({
      contracts,
      salesInvoices,
      persistedDeductions,
      productsById,
      year: selectedYear,
      todayStr
    });
  }, [contracts, salesInvoices, persistedDeductions, productsById, selectedYear, todayStr]);

  // KPIs
  const kpis = useMemo(() => {
    const activeContracts = contracts.filter(
      (c) => computeContractLifecycleStatus(c, todayStr) === 'active'
    ).length;

    const activeSchedules = invoiceDiscountSchedules.filter(
      (s) => computeContractLifecycleStatus(s, todayStr) === 'active'
    ).length;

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

  // Filtered Contracts + Client -> Brand -> Active/Chronological Grouping
  const filteredContracts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contracts.filter((c) => {
      if (clientFilter !== 'all' && c.clientId !== clientFilter) return false;
      if (brandFilter !== 'all' && (c.brandLine || 'tawoos') !== brandFilter) return false;
      const derived = computeContractLifecycleStatus(c, todayStr);
      if (statusFilter !== 'all' && derived !== statusFilter) return false;
      if (q) {
        const hay = `${c.contractNumber || ''} ${c.clientName || ''} ${c.clientNameEn || ''} ${c.payoutDayRule || ''} ${c.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [contracts, clientFilter, brandFilter, statusFilter, searchQuery, todayStr]);

  const groupedContractClients = useMemo(
    () => groupContractsByClientAndBrand(filteredContracts, clientsById, todayStr),
    [filteredContracts, clientsById, todayStr]
  );

  // Filtered Invoice Discount Schedules + Client Grouping (standalone, no contract/brand link)
  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoiceDiscountSchedules.filter((s) => {
      if (clientFilter !== 'all' && s.clientId !== clientFilter) return false;

      const derived = computeContractLifecycleStatus(s, todayStr);
      if (statusFilter !== 'all' && derived !== statusFilter) return false;

      if (q) {
        const hay = `${s.code || ''} ${s.clientName || ''} ${s.clientNameEn || ''} ${s.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoiceDiscountSchedules, clientFilter, statusFilter, searchQuery, todayStr]);

  const groupedDiscountClients = useMemo(
    () => groupInvoiceDiscountsByClient(filteredSchedules, clientsById, todayStr),
    [filteredSchedules, clientsById, todayStr]
  );

  // Filtered Vouchers (Tab 3)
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

  // Firestore Persistence Helpers (with immutable Audit Trail logging)
  const saveRecordToFirestore = async (payload, isEdit = false, auditOptions = {}) => {
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const docRef = doc(db, 'client_contracts', payload.id);
      const prevDoc = contractDocsById[payload.id] || null;
      const action = auditOptions.auditAction || (isEdit && prevDoc ? 'edit' : 'create');

      const auditEntry = buildContractAuditEntry({
        action,
        recordType: payload.recordType || 'contract',
        previousDoc: prevDoc,
        nextDoc: payload,
        actorId: currentUserId,
        actorName: currentUserName,
        timestamp: nowIso,
        productsById,
        clientsById,
        customSummaryAr: auditOptions.customSummaryAr || '',
        customSummaryEn: auditOptions.customSummaryEn || ''
      });

      const prevTrail = Array.isArray(prevDoc?.auditTrail) ? prevDoc.auditTrail : [];
      const nextTrail = [...prevTrail, auditEntry].slice(-200);

      const record = sanitizeFirestorePayload({
        ...payload,
        auditTrail: nextTrail,
        updatedAt: nowIso,
        updatedBy: currentUserId,
        updatedByName: currentUserName,
        ...(!isEdit
          ? {
              createdAt: payload.createdAt || nowIso,
              createdBy: payload.createdBy || currentUserId,
              createdByName: payload.createdByName || currentUserName
            }
          : {})
      });
      const applyContractFn = httpsCallable(functions, 'salesApplyClientContractBatch');
      await applyContractFn({
        actionLabel: isEdit ? 'client_contract_updated' : 'client_contract_created',
        ops: [{ type: 'set', id: payload.id, merge: true, data: record }],
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
      return true;
    } catch (err) {
      console.error('Error saving client_contracts record:', err);
      showAlert({ message: (isAr ? 'حدث خطأ أثناء الحفظ: ' : 'Save failed: ') + (err.message || err), variant: 'error' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveContractWithRenewal = async ({ contractPayload, closePreviousContract }) => {
    if (!closePreviousContract) {
      if (renewSourceContract) {
        const srcNum = renewSourceContract.contractNumber || renewSourceContract.id;
        return saveRecordToFirestore(contractPayload, false, {
          auditAction: 'renew',
          customSummaryAr: `تم تجديد العقد السابق (${srcNum}) إلى العقد الجديد (${contractPayload.contractNumber})`,
          customSummaryEn: `Renewed contract (${srcNum}) into (${contractPayload.contractNumber})`
        });
      }
      return saveRecordToFirestore(contractPayload, Boolean(editingContract?.id));
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      const srcNum = renewSourceContract?.contractNumber || closePreviousContract.id;
      const renewAuditEntry = buildContractAuditEntry({
        action: 'renew',
        recordType: 'contract',
        previousDoc: null,
        nextDoc: contractPayload,
        actorId: currentUserId,
        actorName: currentUserName,
        timestamp: nowIso,
        productsById,
        clientsById,
        customSummaryAr: `تم تجديد العقد السابق (${srcNum}) وإغلاقه تلقائياً بتاريخ ${closePreviousContract.endDate}`,
        customSummaryEn: `Renewed contract (${srcNum}) and auto-closed previous on ${closePreviousContract.endDate}`
      });

      const newData = sanitizeFirestorePayload({
        ...contractPayload,
        auditTrail: [renewAuditEntry],
        createdAt: nowIso,
        createdBy: currentUserId,
        createdByName: currentUserName,
        updatedAt: nowIso,
        updatedBy: currentUserId,
        updatedByName: currentUserName
      });

      const prevExisting = contractsById[closePreviousContract.id] || { id: closePreviousContract.id };
      const prevNextStatus = computeContractLifecycleStatus(
        { ...prevExisting, endDate: closePreviousContract.endDate, status: 'active' },
        todayStr
      );
      const prevUpdatedSnapshot = {
        ...prevExisting,
        endDate: closePreviousContract.endDate,
        status: prevNextStatus
      };
      const closeAuditEntry = buildContractAuditEntry({
        action: 'auto_closed',
        recordType: 'contract',
        previousDoc: prevExisting,
        nextDoc: prevUpdatedSnapshot,
        actorId: currentUserId,
        actorName: currentUserName,
        timestamp: nowIso,
        productsById,
        clientsById,
        customSummaryAr: `إغلاق تلقائي للعقد (${srcNum}) بتاريخ ${closePreviousContract.endDate} لتجديده بالعقد (${contractPayload.contractNumber})`,
        customSummaryEn: `Auto-closed (${srcNum}) on ${closePreviousContract.endDate} due to renewal (${contractPayload.contractNumber})`
      });
      const prevTrail = Array.isArray(prevExisting?.auditTrail) ? prevExisting.auditTrail : [];

      const prevData = sanitizeFirestorePayload({
        endDate: closePreviousContract.endDate,
        status: prevNextStatus,
        auditTrail: [...prevTrail, closeAuditEntry].slice(-200),
        updatedAt: nowIso,
        updatedBy: currentUserId,
        updatedByName: currentUserName
      });

      const applyContractFn = httpsCallable(functions, 'salesApplyClientContractBatch');
      await applyContractFn({
        actionLabel: 'client_contract_renewed',
        ops: [
          { type: 'set', id: contractPayload.id, merge: true, data: newData },
          { type: 'set', id: closePreviousContract.id, merge: true, data: prevData }
        ],
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
      return true;
    } catch (err) {
      console.error('Error saving renewed contract batch:', err);
      showAlert({ message: (isAr ? 'حدث خطأ أثناء حفظ التجديد: ' : 'Renewal save failed: ') + (err.message || err), variant: 'error' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveScheduleWithRenewal = async ({ schedulePayload, closePreviousSchedule }) => {
    if (!closePreviousSchedule) {
      if (renewSourceSchedule) {
        const srcCode = renewSourceSchedule.code || renewSourceSchedule.id;
        return saveRecordToFirestore(schedulePayload, false, {
          auditAction: 'renew',
          customSummaryAr: `تم تجديد جدول خصم الفواتير (${srcCode}) إلى (${schedulePayload.code})`,
          customSummaryEn: `Renewed invoice discount schedule (${srcCode}) into (${schedulePayload.code})`
        });
      }
      return saveRecordToFirestore(schedulePayload, Boolean(editingSchedule?.id));
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      const srcCode = renewSourceSchedule?.code || closePreviousSchedule.id;
      const renewAuditEntry = buildContractAuditEntry({
        action: 'renew',
        recordType: 'invoice_discount',
        previousDoc: null,
        nextDoc: schedulePayload,
        actorId: currentUserId,
        actorName: currentUserName,
        timestamp: nowIso,
        productsById,
        clientsById,
        customSummaryAr: `تم تجديد جدول خصم الفواتير (${srcCode}) وإغلاقه تلقائياً بتاريخ ${closePreviousSchedule.endDate}`,
        customSummaryEn: `Renewed schedule (${srcCode}) and auto-closed previous on ${closePreviousSchedule.endDate}`
      });

      const newData = sanitizeFirestorePayload({
        ...schedulePayload,
        auditTrail: [renewAuditEntry],
        createdAt: nowIso,
        createdBy: currentUserId,
        createdByName: currentUserName,
        updatedAt: nowIso,
        updatedBy: currentUserId,
        updatedByName: currentUserName
      });

      const prevExisting = schedulesById[closePreviousSchedule.id] || { id: closePreviousSchedule.id };
      const prevNextStatus = computeContractLifecycleStatus(
        { ...prevExisting, endDate: closePreviousSchedule.endDate, status: 'active' },
        todayStr
      );
      const prevUpdatedSnapshot = {
        ...prevExisting,
        endDate: closePreviousSchedule.endDate,
        status: prevNextStatus
      };
      const closeAuditEntry = buildContractAuditEntry({
        action: 'auto_closed',
        recordType: 'invoice_discount',
        previousDoc: prevExisting,
        nextDoc: prevUpdatedSnapshot,
        actorId: currentUserId,
        actorName: currentUserName,
        timestamp: nowIso,
        productsById,
        clientsById,
        customSummaryAr: `إغلاق تلقائي للجدول (${srcCode}) بتاريخ ${closePreviousSchedule.endDate} لتجديده بالجدول (${schedulePayload.code})`,
        customSummaryEn: `Auto-closed (${srcCode}) on ${closePreviousSchedule.endDate} due to renewal (${schedulePayload.code})`
      });
      const prevTrail = Array.isArray(prevExisting?.auditTrail) ? prevExisting.auditTrail : [];

      const prevData = sanitizeFirestorePayload({
        endDate: closePreviousSchedule.endDate,
        status: prevNextStatus,
        auditTrail: [...prevTrail, closeAuditEntry].slice(-200),
        updatedAt: nowIso,
        updatedBy: currentUserId,
        updatedByName: currentUserName
      });

      const applyContractFn = httpsCallable(functions, 'salesApplyClientContractBatch');
      await applyContractFn({
        actionLabel: 'client_contract_schedule_renewed',
        ops: [
          { type: 'set', id: schedulePayload.id, merge: true, data: newData },
          { type: 'set', id: closePreviousSchedule.id, merge: true, data: prevData }
        ],
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
      return true;
    } catch (err) {
      console.error('Error saving renewed invoice discount schedule:', err);
      showAlert({ message: (isAr ? 'حدث خطأ أثناء حفظ التجديد: ' : 'Renewal save failed: ') + (err.message || err), variant: 'error' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async (docId, label) => {
    if (!canDelete) return;
    const ok = await showConfirm({ message: isAr ? `هل أنت متأكد من حذف "${label}"؟` : `Are you sure you want to delete "${label}"?`, variant: 'danger' });
    if (!ok) return;
    try {
      const applyContractFn = httpsCallable(functions, 'salesApplyClientContractBatch');
      await applyContractFn({
        actionLabel: 'client_contract_deleted',
        ops: [{ type: 'delete', id: docId }],
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null
      });
    } catch (err) {
      console.error('Delete failed:', err);
      showAlert({ message: (isAr ? 'فشل الحذف: ' : 'Delete failed: ') + (err.message || err), variant: 'error' });
    }
  };

  const handleRenewContract = (c) => {
    const nextNum = generateNextContractCode(contracts, 'CNT', selectedYear);
    setRenewSourceContract(c);
    setEditingContract({
      ...c,
      id: undefined,
      contractNumber: nextNum,
      startDate: todayStr,
      endDate: `${selectedYear}-12-31`,
      status: 'active',
      notes: c.notes ? `${c.notes} (${isAr ? 'تجديد' : 'Renewed'})` : ''
    });
    setContractModalOpen(true);
  };

  const handleCloneSchedule = (s) => {
    const nextCode = generateNextContractCode(invoiceDiscountSchedules, 'INVD', selectedYear);
    setRenewSourceSchedule(s);
    setEditingSchedule({
      ...s,
      id: undefined,
      code: nextCode,
      scheduleCode: nextCode,
      startDate: todayStr,
      endDate: `${selectedYear}-12-31`,
      status: 'active',
      notes: s.notes ? `${s.notes} (${isAr ? 'تجديد' : 'Renewed'})` : ''
    });
    setDiscountModalOpen(true);
  };

  const toggleContractClientExpanded = (clientId) => {
    setExpandedContractClients((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  };

  const toggleDiscountClientCollapsed = (clientId) => {
    setCollapsedDiscountClients((prev) => {
      const next = new Set(prev);
      if (next.has(clientId)) next.delete(clientId);
      else next.add(clientId);
      return next;
    });
  };

  const toggleHistoryExpanded = (key) => {
    setExpandedHistoryKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const expandAllClients = () => {
    if (subTab === 'contracts') {
      setExpandedContractClients(new Set(groupedContractClients.map((g) => g.clientId)));
    } else if (subTab === 'invoice_discounts') {
      setCollapsedDiscountClients(new Set());
    }
  };

  const collapseAllClients = () => {
    if (subTab === 'contracts') {
      setExpandedContractClients(new Set());
    } else if (subTab === 'invoice_discounts') {
      setCollapsedDiscountClients(new Set(groupedDiscountClients.map((g) => g.clientId)));
    }
  };

  const resolveClientBranchNames = (clientId, branchIds = []) => {
    const cl = clientsById[clientId];
    const branches = Array.isArray(cl?.branches) ? cl.branches : [];
    return (branchIds || []).map((bid) => {
      const found = branches.find((b, i) => (b.id || `br_${i}`) === bid);
      if (!found) return bid;
      return resolveBranchDisplayName(found, isAr) || found.nameAr || found.nameEn || found.name || bid;
    });
  };

  const getBrandShortLabel = (brandId) => {
    const map = {
      tawoos: isAr ? 'الطاووس' : 'Tawoos',
      private_label: isAr ? 'برايفت لابل' : 'Private Label',
      both: isAr ? 'الكل' : 'Both'
    };
    const b = CONTRACT_BRAND_LINES.find((x) => x.id === brandId) || CONTRACT_BRAND_LINES[0];
    return map[brandId] || (isAr ? b.labelAr : b.labelEn);
  };

  const getEtaShortLabel = (statusId) => {
    const map = {
      not_applicable: isAr ? 'غير مطلوب' : 'N/A',
      pending: isAr ? 'معلقة' : 'Pending',
      received: isAr ? 'مستلمة' : 'Received',
      verified: isAr ? 'مطابقة' : 'Verified',
      discrepancy: isAr ? 'يوجد فرق' : 'Discrepancy'
    };
    const def = ETA_INVOICE_STATUSES.find((s) => s.id === statusId) || ETA_INVOICE_STATUSES[0];
    return map[statusId] || (isAr ? def.labelAr : def.labelEn);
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
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black border ${cls}`}
        title={isAr ? b.labelAr : b.labelEn}
      >
        {getBrandShortLabel(brandLine)}
      </span>
    );
  };

  const renderLifecycleBadge = (status) => {
    const styles = {
      active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      scheduled: 'bg-sky-50 text-sky-700 border-sky-200',
      expired: 'bg-amber-50 text-amber-800 border-amber-200',
      draft: 'bg-slate-100 text-slate-600 border-slate-200',
      terminated: 'bg-rose-50 text-rose-700 border-rose-200'
    };
    const labels = {
      active: isAr ? 'ساري' : 'Active',
      scheduled: isAr ? 'مجدول' : 'Scheduled',
      expired: isAr ? 'منتهي' : 'Expired',
      draft: isAr ? 'مسودة' : 'Draft',
      terminated: isAr ? 'ملغي' : 'Terminated'
    };
    const titles = {
      active: isAr ? 'ساري حالياً' : 'Currently active',
      scheduled: isAr ? 'مجدول للبدء لاحقاً' : 'Scheduled to start later',
      expired: isAr ? 'منتهي الصلاحية' : 'Expired period',
      draft: isAr ? 'مسودة غير مفعلة' : 'Inactive draft',
      terminated: isAr ? 'ملغي / موقوف' : 'Terminated / cancelled'
    };
    return (
      <span
        className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${styles[status] || styles.draft}`}
        title={titles[status] || status}
      >
        {labels[status] || status}
      </span>
    );
  };

  const renderRuleChips = (rules = []) => {
    if (!rules || rules.length === 0) {
      return <span className="text-[11px] text-slate-400">{isAr ? 'بدون بنود' : 'No rules'}</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {rules.map((r) => {
          const fq = RULE_FREQUENCIES.find((f) => f.id === r.frequency);
          const fqLabel = fq ? fq.shortCode : 'M';
          let valStr = '';
          if (r.valueType === 'fixed') {
            valStr = `${Number(r.value || 0).toLocaleString()} EGP`;
          } else if (r.valueType === 'tiered_percent') {
            const rates = (r.tiers || []).map((t) => `${t.ratePct}%`).join('/');
            valStr = `${rates || 'Tiered'} (${r.tierMode === 'marginal' ? 'Marg' : 'Retro'})`;
          } else {
            valStr = `${r.value}%`;
          }
          const isOpt = r.enforcement === 'optional';
          const csTag = r.branchScope === 'central_warehouses' ? ' • CS' : '';
          const prodTag =
            r.productScope === 'categories'
              ? ` • ${(r.categoryIds || []).length} Cat`
              : r.productScope === 'products'
                ? ` • ${(r.productIds || []).length} SKU`
                : '';

          return (
            <span
              key={r.id}
              title={r.description || r.shortRef}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-mono font-bold ${
                isOpt
                  ? 'bg-violet-50 text-violet-800 border-violet-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              <span className={`px-1 rounded text-[10px] font-black ${isOpt ? 'bg-violet-200/70' : 'bg-emerald-200/70'}`}>
                {isOpt ? 'OPT' : 'STRICT'}
              </span>
              <span>{r.shortRef}</span>
              <span className="opacity-60">[{fqLabel}{r.quarter ? r.quarter : ''}]</span>
              <span>: {valStr}{csTag}{prodTag}</span>
            </span>
          );
        })}
      </div>
    );
  };

  const renderContractRowCard = (c, isActiveHighlight = false) => {
    const anchorDef = DUE_DATE_ANCHORS.find((a) => a.id === c.dueDateAnchor);
    const csNames = resolveClientBranchNames(c.clientId, c.centralSupplyBranchIds || []);
    const attCount = Array.isArray(c.attachments) ? c.attachments.length : 0;

    return (
      <div
        key={c.id}
        data-row-id={c.id}
        data-comment-doc={c.id}
        data-comment-number={c.contractNumber || c.id}
        data-comment-tab="client_contracts"
        data-comment-module="sales"
        className={`p-3.5 rounded-xl border transition ${
          isActiveHighlight
            ? 'bg-gradient-to-r from-emerald-50/70 via-white to-amber-50/40 border-emerald-300 shadow-xs'
            : 'bg-slate-50/70 border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 flex-1 min-w-[260px]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-col min-w-0">
                <span className="font-mono font-black text-xs text-slate-900">
                  {c.startDate || '—'} → {c.endDate || (isAr ? 'مفتوح' : 'Open')}
                </span>
                <CopyableCode code={c.contractNumber || c.id} />
              </div>
              {renderLifecycleBadge(c.lifecycleStatus)}
              {c.deducts1PctWht !== false && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white text-slate-700 border border-slate-200"
                  title={isAr ? 'يخصم 1% ضريبة خصم من المنبع' : 'Deducts 1% withholding tax (WHT)'}
                >
                  -1% WHT
                </span>
              )}
              {attCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (attCount === 1 && c.attachments[0]?.url) {
                      openBase64Document(c.attachments[0]);
                    } else {
                      setRenewSourceContract(null);
                      setEditingContract(c);
                      setContractModalOpen(true);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[10px] font-bold cursor-pointer"
                  title={isAr ? 'عرض مرفقات العقد' : 'View attachments'}
                >
                  <Paperclip className="w-3 h-3" />
                  <span>{attCount}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
              <span className="font-bold text-sky-800">
                {Number(c.creditDays || 0)} {isAr ? 'يوم' : 'days'} • {isAr ? anchorDef?.labelAr : anchorDef?.labelEn}
                {c.payoutDayRule ? ` (${c.payoutDayRule})` : ''}
              </span>
              {csNames.length > 0 && (
                <span
                  className="inline-flex items-center gap-1 text-indigo-700 font-bold"
                  title={isAr ? 'المخازن المركزية المشمولة في العقد' : 'Central warehouses included in contract'}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  {isAr ? 'مركزية:' : 'Central:'} {csNames.join('، ')}
                </span>
              )}
            </div>

            <div className="pt-1">{renderRuleChips(c.normalizedRules)}</div>
          </div>

          <div className="shrink-0 inline-flex items-center gap-1">
            <RowCommentButton
              docId={c.id}
              docNumber={c.contractNumber || c.id}
              tab="client_contracts"
              module="sales"
              subTab="contracts"
            />
            <ContractActionMenu
              isAr={isAr}
              items={[
                canEdit && {
                  key: 'edit',
                  label: isAr ? 'تعديل' : 'Edit',
                  icon: Edit3,
                  tone: 'amber',
                  onClick: () => {
                    setRenewSourceContract(null);
                    setEditingContract(c);
                    setContractModalOpen(true);
                  }
                },
                canCreate && {
                  key: 'renew',
                  label: isAr ? 'تجديد' : 'Renew',
                  icon: Copy,
                  tone: 'sky',
                  onClick: () => handleRenewContract(c)
                },
                {
                  key: 'audit',
                  label: isAr ? 'التدقيق' : 'Audit Log',
                  icon: History,
                  tone: 'indigo',
                  badgeCount: Array.isArray(c.auditTrail) ? c.auditTrail.length : 0,
                  onClick: () => setAuditModalRecord(c)
                },
                canDelete && {
                  key: 'delete',
                  label: isAr ? 'حذف' : 'Delete',
                  icon: Trash2,
                  tone: 'danger',
                  dividerBefore: true,
                  onClick: () => handleDeleteRecord(c.id, c.contractNumber || c.id)
                }
              ]}
            />
          </div>
        </div>
      </div>
    );
  };

  const renderDiscountCard = (s, isActiveHighlight = false) => {
    const entries = Object.entries(s.productDiscounts || {}).filter(([, v]) => Number(v) > 0);
    const branchNames =
      s.applyToAllBranches !== false
        ? []
        : resolveClientBranchNames(s.clientId, s.branchIds || []);

    return (
      <div
        key={s.id}
        data-row-id={s.id}
        data-comment-doc={s.id}
        data-comment-number={s.code || s.id}
        data-comment-tab="client_contracts"
        data-comment-module="sales"
        className={`p-3.5 rounded-xl border transition ${
          isActiveHighlight
            ? 'bg-gradient-to-r from-emerald-50/70 via-white to-slate-50 border-emerald-300 shadow-xs'
            : 'bg-slate-50/70 border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 flex-1 min-w-[260px]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-col min-w-0">
                <span className="font-mono font-black text-xs text-slate-900">
                  {s.effectiveStartDate || '—'} → {s.effectiveEndDate || (isAr ? 'مفتوح' : 'Open')}
                </span>
                <CopyableCode code={s.code || s.id} />
              </div>
              {renderLifecycleBadge(s.lifecycleStatus)}
            </div>

            <div className="text-[11px] font-bold">
              {s.applyToAllBranches !== false ? (
                <span
                  className="text-emerald-700"
                  title={isAr ? 'ينطبق على جميع فروع العميل' : 'Applies to all client branches'}
                >
                  {isAr ? 'كل الفروع' : 'All Branches'}
                </span>
              ) : (
                <span className="text-indigo-700">
                  {isAr ? 'فروع محددة:' : 'Branches:'} {branchNames.join('، ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {entries.map(([pid, pct]) => {
                const p = productsById[pid];
                const pLabel = p ? (isAr ? p.nameAr : (p.nameEn || p.nameAr)) : null;
                return (
                  <span
                    key={pid}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white text-slate-800 border border-slate-200 text-[10px] font-bold"
                  >
                    {pLabel ? (
                      <span className="truncate max-w-[160px]">{pLabel}:</span>
                    ) : (
                      <CopyableCode code={pid} className="text-slate-600" />
                    )}
                    <span className="font-mono text-emerald-700">{pct}%</span>
                  </span>
                );
              })}
            </div>
          </div>

          <div className="shrink-0 inline-flex items-center gap-1">
            <RowCommentButton
              docId={s.id}
              docNumber={s.code || s.id}
              tab="client_contracts"
              module="sales"
              subTab="invoice_discounts"
            />
            <ContractActionMenu
              isAr={isAr}
              items={[
                canEdit && {
                  key: 'edit',
                  label: isAr ? 'تعديل' : 'Edit',
                  icon: Edit3,
                  tone: 'emerald',
                  onClick: () => {
                    setRenewSourceSchedule(null);
                    setEditingSchedule(s);
                    setDiscountModalOpen(true);
                  }
                },
                canCreate && {
                  key: 'renew',
                  label: isAr ? 'تجديد' : 'Renew',
                  icon: Copy,
                  tone: 'sky',
                  onClick: () => handleCloneSchedule(s)
                },
                {
                  key: 'audit',
                  label: isAr ? 'التدقيق' : 'Audit Log',
                  icon: History,
                  tone: 'indigo',
                  badgeCount: Array.isArray(s.auditTrail) ? s.auditTrail.length : 0,
                  onClick: () => setAuditModalRecord(s)
                },
                canDelete && {
                  key: 'delete',
                  label: isAr ? 'حذف' : 'Delete',
                  icon: Trash2,
                  tone: 'danger',
                  dividerBefore: true,
                  onClick: () => handleDeleteRecord(s.id, s.code || s.id)
                }
              ]}
            />
          </div>
        </div>
      </div>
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
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${colorMap[def.color] || colorMap.slate}`}
        title={isAr ? def.labelAr : def.labelEn}
      >
        <FileCheck2 className="w-3 h-3" />
        <span>{getEtaShortLabel(statusId)}</span>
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
            <p className="text-[11px] font-bold text-slate-500" title={isAr ? 'العقود السارية حالياً' : 'Currently active client contracts'}>
              {isAr ? 'العقود السارية' : 'Active Contracts'}
            </p>
            <p className="text-2xl font-black text-slate-900 font-mono mt-0.5">{kpis.activeContracts}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
            <Handshake className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500" title={isAr ? 'جداول خصم الفواتير السارية' : 'Active fixed invoice discount schedules'}>
              {isAr ? 'خصومات سارية' : 'Active Discounts'}
            </p>
            <p className="text-2xl font-black text-emerald-700 font-mono mt-0.5">{kpis.activeSchedules}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center">
            <Tag className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold text-slate-500" title={isAr ? `خصومات مفتوحة متوقعة لعام ${selectedYear}` : `Expected open deductions for ${selectedYear}`}>
              {isAr ? `خصومات مفتوحة (${selectedYear})` : `Open Deductions (${selectedYear})`}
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
            <p className="text-[11px] font-bold text-slate-500" title={isAr ? 'فواتير ETA معلقة أو بملاحظات' : 'Pending or discrepancy client ETA invoices'}>
              {isAr ? 'ETA معلقة' : 'Pending ETA'}
            </p>
            <p className="text-2xl font-black text-rose-600 font-mono mt-0.5">{kpis.pendingEtaCount}</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
            <FileCheck2 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Folder-Style Sub-Tabs + Merged Workspace Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'تبويبات العقود' : 'Contract Tabs'}
          activeId={subTab}
          onChange={(id) => {
            setSubTab(id);
            setStatusFilter('all');
          }}
          tabs={[
            {
              id: 'contracts',
              icon: Handshake,
              label: isAr ? 'عقود العملاء' : 'Client Contracts',
              count: contracts.length,
            },
            {
              id: 'invoice_discounts',
              icon: Tag,
              label: isAr ? 'خصومات الفواتير' : 'Invoice Discounts',
              count: invoiceDiscountSchedules.length,
            },
            {
              id: 'deductions',
              icon: Receipt,
              label: isAr ? 'الخصومات و ETA' : 'Deductions & ETA',
              count: allVouchers.length,
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-4 relative z-10">
          {/* Separated Workspace Header + Primary CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <span
              className="text-xs font-extrabold text-slate-600"
              title={
                subTab === 'contracts'
                  ? (isAr ? 'إدارة العقود السنوية ومعدلات الخصم' : 'Annual Client Contracts & Tier Rates')
                  : subTab === 'invoice_discounts'
                    ? (isAr ? 'إدارة جداول خصومات الفواتير الثابتة' : 'Fixed On-Invoice Discount Schedules')
                    : (isAr ? 'متابعة إشعارات الخصم ومطابقة فواتير ETA' : 'Contract Deduction Vouchers & ETA Matching')
              }
            >
              {subTab === 'contracts'
                ? (isAr ? 'العقود السنوية' : 'Annual Contracts')
                : subTab === 'invoice_discounts'
                  ? (isAr ? 'جداول الخصم' : 'Discount Schedules')
                  : (isAr ? 'إشعارات الخصم' : 'Deduction Vouchers')}
            </span>

            {canCreate && (
              <div className="flex flex-wrap items-center gap-2">
                {subTab === 'contracts' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenewSourceContract(null);
                      setEditingContract(null);
                      setContractModalOpen(true);
                    }}
                    title={isAr ? 'إضافة عقد عميل جديد' : 'Add a new client contract'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isAr ? 'عقد جديد' : 'New Contract'}</span>
                  </button>
                )}
                {subTab === 'invoice_discounts' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenewSourceSchedule(null);
                      setEditingSchedule(null);
                      setDiscountModalOpen(true);
                    }}
                    title={isAr ? 'إضافة جدول خصم فاتورة ثابت' : 'Add a new fixed invoice discount schedule'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isAr ? 'جدول خصم' : 'New Discount'}</span>
                  </button>
                )}
                {subTab === 'deductions' && (
                  <button
                    type="button"
                    onClick={() => { setEditingManual(null); setManualModalOpen(true); }}
                    title={isAr ? 'إضافة خصم يدوي جديد (X-)' : 'Add a new manual deduction (X-)'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-black shadow-xs transition cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{isAr ? 'خصم يدوي' : 'Manual Deduction'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

      {/* Collapsible Filters Toolbar */}
      {(() => {
        const ccFilterCount = [
          searchQuery.trim() !== '',
          clientFilter !== 'all',
          subTab !== 'invoice_discounts' && brandFilter !== 'all',
          subTab === 'deductions' && sourceFilter !== 'all',
          subTab === 'deductions' && etaFilter !== 'all',
          statusFilter !== 'all',
        ].filter(Boolean).length;

        return (
          <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="text-xs font-extrabold text-slate-700"
                title={
                  subTab === 'deductions'
                    ? (isAr ? 'سجل الإشعارات والخصومات' : 'Deduction Vouchers Ledger')
                    : subTab === 'invoice_discounts'
                      ? (isAr ? 'خصومات الفواتير المباشرة' : 'Direct On-Invoice Discounts')
                      : (isAr ? 'عقود العملاء والاتفاقيات' : 'Client Contracts & Agreements')
                }
              >
                {subTab === 'deductions'
                  ? isAr ? 'سجل الخصومات' : 'Deduction Ledger'
                  : subTab === 'invoice_discounts'
                    ? isAr ? 'خصومات الفواتير' : 'Invoice Discounts'
                    : isAr ? 'عقود العملاء' : 'Client Contracts'}
              </span>

              <div className="flex items-center gap-2 ms-auto">
                {subTab !== 'deductions' && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={expandAllClients}
                      className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 cursor-pointer"
                      title={isAr ? 'توسيع الكل' : 'Expand All'}
                    >
                      <ChevronsUpDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={collapseAllClients}
                      className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 cursor-pointer"
                      title={isAr ? 'طي الكل' : 'Collapse All'}
                    >
                      <ChevronsDownUp className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {ccFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setClientFilter('all');
                      setBrandFilter('all');
                      setStatusFilter('all');
                      setSourceFilter('all');
                      setEtaFilter('all');
                    }}
                    title={isAr ? 'إعادة ضبط الفلاتر' : 'Reset all filters'}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                  >
                    {isAr ? 'ضبط' : 'Reset'}
                  </button>
                )}

                <FilterToggleButton
                  size="sm"
                  isOpen={isFiltersOpen}
                  onClick={() => setIsFiltersOpen((v) => !v)}
                  activeCount={ccFilterCount}
                  isAr={isAr}
                />
              </div>
            </div>

            {isFiltersOpen && (
              <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2.5 animate-in fade-in duration-150">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isAr ? 'بحث بالكود أو العميل...' : 'Search code or client...'}
                    title={isAr ? 'بحث برقم العقد، الكود، اسم العميل، أو الملاحظات' : 'Search by contract number, code, client name, or notes'}
                    className="w-full ps-9 pe-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-blue-500"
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
                      <option key={b.id} value={b.id}>{getBrandShortLabel(b.id)}</option>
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
                      title={isAr ? 'تصفية حسب المصدر (تلقائي من العقد أو يدوي X-)' : 'Filter by source (auto contract or manual X-)'}
                      className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
                    >
                      <option value="all">{isAr ? 'كل المصادر' : 'All Sources'}</option>
                      <option value="auto">{isAr ? 'تلقائي' : 'Auto'}</option>
                      <option value="manual">{isAr ? 'يدوي (X-)' : 'Manual (X-)'}</option>
                    </select>

                    <select
                      value={etaFilter}
                      onChange={(e) => setEtaFilter(e.target.value)}
                      title={isAr ? 'تصفية حسب حالة فاتورة ETA الإلكترونية' : 'Filter by ETA e-invoice status'}
                      className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
                    >
                      <option value="all">{isAr ? 'حالات ETA' : 'All ETA'}</option>
                      {ETA_INVOICE_STATUSES.map((st) => (
                        <option key={st.id} value={st.id}>{getEtaShortLabel(st.id)}</option>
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
                      <option value="upcoming">{isAr ? 'قادم' : 'Upcoming'}</option>
                      <option value="open">{isAr ? 'مفتوح' : 'Open'}</option>
                      <option value="partial">{isAr ? 'مسدد جزئياً' : 'Partial'}</option>
                      <option value="settled">{isAr ? 'مسوى' : 'Settled'}</option>
                    </>
                  ) : (
                    <>
                      <option value="active">{isAr ? 'ساري' : 'Active'}</option>
                      <option value="scheduled">{isAr ? 'مجدول' : 'Scheduled'}</option>
                      <option value="expired">{isAr ? 'منتهي' : 'Expired'}</option>
                      <option value="draft">{isAr ? 'مسودة' : 'Draft'}</option>
                      <option value="terminated">{isAr ? 'ملغي' : 'Terminated'}</option>
                    </>
                  )}
                </select>
              </div>
            )}
          </div>
        );
      })()}

      {/* Main Content Area */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <PeacockLoader size="md" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
        </div>
      ) : subTab === 'contracts' ? (
        /* SUB-TAB 1: GROUPED BY CLIENT -> BRAND -> ACTIVE ON TOP + DESCENDING HISTORY */
        groupedContractClients.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد عقود مطابقة.' : 'No matching contracts.'}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {groupedContractClients.map((cg) => {
              const isCollapsed = !expandedContractClients.has(cg.clientId);
              return (
                <div key={cg.clientId} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleContractClientExpanded(cg.clientId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleContractClientExpanded(cg.clientId);
                      }
                    }}
                    className="w-full px-4 py-3 bg-slate-50/90 hover:bg-slate-100/80 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer text-start"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="font-black text-sm text-slate-900 truncate">
                          {isAr ? cg.clientName : cg.clientNameEn}
                        </span>
                        <CopyableCode code={cg.clientCode} prefix="#" />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {cg.activeCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                          {cg.activeCount} {isAr ? 'ساري' : 'Active'}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-mono font-bold">
                        {cg.totalContracts} {isAr ? 'عقد' : 'contracts'}
                      </span>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-4 space-y-4">
                      {cg.brands.map((bg) => {
                        const histKey = `${cg.clientId}::${bg.brandLine}`;
                        const histOpen = expandedHistoryKeys.has(histKey) || !bg.activeContract;
                        return (
                          <div key={bg.brandLine} className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {renderBrandBadge(bg.brandLine)}
                                <span className="text-[11px] font-bold text-slate-400">
                                  ({bg.totalCount})
                                </span>
                              </div>
                            </div>

                            {bg.activeContract && renderContractRowCard(bg.activeContract, true)}

                            {bg.historyContracts.length > 0 && (
                              <div className="space-y-2">
                                <button
                                  type="button"
                                  onClick={() => toggleHistoryExpanded(histKey)}
                                  title={isAr ? 'السجل التاريخي والمجدول للعقود' : 'Historical and scheduled contracts'}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                                >
                                  <History className="w-3.5 h-3.5" />
                                  <span>
                                    {isAr
                                      ? `السجل (${bg.historyContracts.length})`
                                      : `History (${bg.historyContracts.length})`}
                                  </span>
                                  {histOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                </button>

                                {histOpen && (
                                  <div className="space-y-2 ps-3 border-s-2 border-slate-200">
                                    {bg.historyContracts.map((hc) => renderContractRowCard(hc, false))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : subTab === 'invoice_discounts' ? (
        /* SUB-TAB 2: GROUPED BY CLIENT (ACTIVE ON TOP + DESCENDING HISTORY) */
        groupedDiscountClients.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد جداول خصم.' : 'No discount schedules.'}
            />
          </div>
        ) : (
          <div className="space-y-3">
            {groupedDiscountClients.map((cg) => {
              const isCollapsed = collapsedDiscountClients.has(cg.clientId);
              const histKey = `disc::${cg.clientId}`;
              const histOpen = expandedHistoryKeys.has(histKey) || cg.activeSchedules.length === 0;
              return (
                <div key={cg.clientId} className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleDiscountClientCollapsed(cg.clientId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleDiscountClientCollapsed(cg.clientId);
                      }
                    }}
                    className="w-full px-4 py-3 bg-slate-50/90 hover:bg-slate-100/80 border-b border-slate-200 flex items-center justify-between gap-3 cursor-pointer text-start"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="font-black text-sm text-slate-900 truncate">
                          {isAr ? cg.clientName : cg.clientNameEn}
                        </span>
                        <CopyableCode code={cg.clientCode} prefix="#" />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {cg.activeSchedules.length > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                          {cg.activeSchedules.length} {isAr ? 'ساري' : 'Active'}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-mono font-bold">
                        {cg.totalCount}
                      </span>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-4 space-y-2.5">
                      {cg.activeSchedules.map((s) => renderDiscountCard(s, true))}

                      {cg.historySchedules.length > 0 && (
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => toggleHistoryExpanded(histKey)}
                            title={isAr ? 'الجداول السابقة والمجدولة' : 'Previous and scheduled discount schedules'}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                            <span>
                              {isAr
                                ? `السجل (${cg.historySchedules.length})`
                                : `History (${cg.historySchedules.length})`}
                            </span>
                            {histOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>

                          {histOpen && (
                            <div className="space-y-2 ps-3 border-s-2 border-slate-200">
                              {cg.historySchedules.map((s) => renderDiscountCard(s, false))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* SUB-TAB 3: DEDUCTIONS & ETA LEDGER */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 text-start font-extrabold" title={isAr ? 'اسم العميل، كود الخصم، والمصدر' : 'Client name, voucher code, and source'}>
                    {isAr ? 'العميل' : 'Client'}
                  </th>
                  <th className="py-3 px-3 text-start font-extrabold">{isAr ? 'البيان' : 'Description'}</th>
                  <th className="py-3 px-3 text-start font-extrabold" title={isAr ? 'تاريخ الاستحقاق / صالح للاستخدام بعد' : 'Usable after date'}>
                    {isAr ? 'صالح من' : 'Usable'}
                  </th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'وعاء المبيعات' : 'Sales Base'}</th>
                  <th className="py-3 px-3 text-end font-extrabold" title={isAr ? 'المبلغ المستحق المتوقع' : 'Expected deduction amount'}>
                    {isAr ? 'المستحق' : 'Expected'}
                  </th>
                  <th className="py-3 px-3 text-end font-extrabold" title={isAr ? 'المبلغ المخصوم والمدفوع فعلياً' : 'Applied / paid deduction amount'}>
                    {isAr ? 'المخصوم' : 'Applied'}
                  </th>
                  <th className="py-3 px-3 text-end font-extrabold">{isAr ? 'المتبقي' : 'Remaining'}</th>
                  <th className="py-3 px-3 text-center font-extrabold" title={isAr ? 'حالة فاتورة العميل الإلكترونية (ETA)' : 'Client ETA e-invoice status'}>
                    {isAr ? 'فاتورة ETA' : 'ETA Invoice'}
                  </th>
                  <th className="py-3 px-3 text-center font-extrabold">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-4">
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد إشعارات مطابقة.' : 'No matching vouchers.'}
                      />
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
                    const statusLabel = {
                      upcoming: isAr ? 'قادم' : 'Upcoming',
                      open: isAr ? 'مفتوح' : 'Open',
                      partial: isAr ? 'جزئي' : 'Partial',
                      settled: isAr ? 'مسوى' : 'Settled'
                    }[v.status] || v.status;
                    const persistedDoc = v.id ? contractDocsById[v.id] : null;
                    const voucherAuditTrail = persistedDoc?.auditTrail || v.auditTrail || [];

                    return (
                      <tr
                        key={v.voucherCode}
                        data-row-id={v.id || v.voucherCode}
                        data-comment-doc={v.id || v.voucherCode}
                        data-comment-number={v.voucherCode}
                        data-comment-tab="client_contracts"
                        data-comment-module="sales"
                        className="hover:bg-slate-50/70 align-top"
                      >
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">
                            {v.clientName || clientsById[v.clientId]?.tradeNameAr || v.clientId}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <CopyableCode code={v.voucherCode} />
                            <span
                              title={v.sourceType === 'manual' ? (isAr ? 'خصم يدوي (X-)' : 'Manual Deduction (X-)') : (isAr ? 'تلقائي من العقد' : 'Auto Contract Deduction')}
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-black border ${
                                v.sourceType === 'manual'
                                  ? 'bg-violet-50 text-violet-700 border-violet-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {v.sourceType === 'manual' ? (isAr ? 'يدوي' : 'Manual') : (isAr ? 'تلقائي' : 'Auto')}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-[11px] text-slate-700">{isAr ? v.description : (v.descriptionEn || v.description)}</div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {renderBrandBadge(v.brandLine || 'tawoos')}
                            {v.contractNumber && <CopyableCode code={v.contractNumber} />}
                          </div>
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
                          <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black border ${statusBadge}`}>
                            {statusLabel}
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
                            <div className="mt-0.5 flex justify-center">
                              <CopyableCode code={v.etaInvoice.etaInternalId} />
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="inline-flex items-center justify-center gap-1">
                            <RowCommentButton
                              docId={v.id || v.voucherCode}
                              docNumber={v.voucherCode}
                              tab="client_contracts"
                              module="sales"
                              subTab="deductions"
                            />
                            <ContractActionMenu
                              isAr={isAr}
                              items={[
                                canEdit && {
                                  key: 'settle',
                                  label: isAr ? 'تسوية' : 'Settle',
                                  icon: Coins,
                                  tone: 'emerald',
                                  onClick: () => setSettlementModalVoucher(v)
                                },
                                canEdit && {
                                  key: 'eta',
                                  label: isAr ? 'فاتورة ETA' : 'ETA Invoice',
                                  icon: FileCheck2,
                                  tone: 'sky',
                                  onClick: () => setEtaModalVoucher(v)
                                },
                                v.sourceType === 'manual' && canEdit && {
                                  key: 'edit',
                                  label: isAr ? 'تعديل' : 'Edit',
                                  icon: Edit3,
                                  tone: 'violet',
                                  onClick: () => { setEditingManual(v); setManualModalOpen(true); }
                                },
                                {
                                  key: 'audit',
                                  label: isAr ? 'التدقيق' : 'Audit Log',
                                  icon: History,
                                  tone: 'indigo',
                                  badgeCount: voucherAuditTrail.length,
                                  onClick: () => setAuditModalRecord(persistedDoc || { ...v, recordType: 'deduction', auditTrail: voucherAuditTrail })
                                },
                                v.sourceType === 'manual' && canDelete && {
                                  key: 'delete',
                                  label: isAr ? 'حذف' : 'Delete',
                                  icon: Trash2,
                                  tone: 'danger',
                                  dividerBefore: true,
                                  onClick: () => handleDeleteRecord(v.id, v.voucherCode)
                                }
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
      )}
        </div>
      </div>

      {/* Modals */}
      <ContractEditorModal
        isOpen={contractModalOpen}
        onClose={() => {
          setContractModalOpen(false);
          setEditingContract(null);
          setRenewSourceContract(null);
        }}
        onSave={async (res) => {
          const ok = await handleSaveContractWithRenewal(res);
          if (ok) {
            setContractModalOpen(false);
            setEditingContract(null);
            setRenewSourceContract(null);
          }
        }}
        editingContract={editingContract}
        renewSourceContract={renewSourceContract}
        existingContracts={contracts}
        clients={clients}
        products={products}
        productCategories={productCategories}
        isAr={isAr}
        saving={saving}
      />

      <InvoiceDiscountEditorModal
        isOpen={discountModalOpen}
        onClose={() => {
          setDiscountModalOpen(false);
          setEditingSchedule(null);
          setRenewSourceSchedule(null);
        }}
        onSave={async (res) => {
          const ok = await handleSaveScheduleWithRenewal(res);
          if (ok) {
            setDiscountModalOpen(false);
            setEditingSchedule(null);
            setRenewSourceSchedule(null);
          }
        }}
        editingSchedule={editingSchedule}
        renewSourceSchedule={renewSourceSchedule}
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
          const ok = await saveRecordToFirestore(payload, Boolean(settlementModalVoucher?.isPersisted), {
            auditAction: 'settle'
          });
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
          const ok = await saveRecordToFirestore(payload, Boolean(etaModalVoucher?.isPersisted), {
            auditAction: 'eta_update'
          });
          if (ok) setEtaModalVoucher(null);
        }}
        voucher={etaModalVoucher}
        isAr={isAr}
        saving={saving}
      />

      <ContractAuditModal
        isOpen={Boolean(auditModalRecord)}
        onClose={() => setAuditModalRecord(null)}
        record={auditModalRecord}
        isAr={isAr}
      />
    </div>
  );
}
