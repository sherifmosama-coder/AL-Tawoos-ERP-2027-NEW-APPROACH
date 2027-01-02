import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Receipt,
  Search,
  AlertTriangle,
  Lock,
  Printer,
  RefreshCw,
  Trash2,
  X,
  Building2,
  History,
  Globe,
  RotateCcw,
  FileCheck,
  Split,
  Ban,
  Eye,
  ShieldAlert,
  ArrowRight,
  ArrowRightLeft,
  Calendar,
  Hash,
  ClipboardList,
  CheckCircle2,
  Copy,
  MoreVertical,
  Send,
  WandSparkles,
  Pencil,
} from 'lucide-react';
import { db, functions } from '../firebase';
import { openOrArchiveEtaPdf } from '../utils/etaPdfArchiveClient';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import PeacockLoader from './PeacockLoader';
import HairlineEmptyState from './HairlineEmptyState';
import CopyableCode from './CopyableCode';
import ClientProfileModal from './ClientProfileModal';
import InvoicePreviewModal from './invoicing/InvoicePreviewModal';
import InternalTaxTransformModal from './invoicing/InternalTaxTransformModal';
import InvoiceAuditTrailModal from './invoicing/InvoiceAuditTrailModal';
import InvoiceLogisticsChip from './invoicing/InvoiceLogisticsChip';
import InvoiceQuantitiesChip from './invoicing/InvoiceQuantitiesChip';
import AnchoredPortalPopover from './invoicing/AnchoredPortalPopover';
import EtaSyncSubtab from './invoicing/EtaSyncSubtab';
import BatchSerialPlacerModal from './invoicing/BatchSerialPlacerModal';
import EtaPdfBadgeButton from './invoicing/EtaPdfBadgeButton';
import PaymentStatusBadge from './invoicing/PaymentStatusBadge';
import FilterToggleButton from './FilterToggleButton';
import FolderTabs from './FolderTabs';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import { useNotification } from '../context/NotificationContext';
import { canAccessAction } from '../config/appArchitecture';
import { formatDateKey } from '../utils/pricingEngine';
import { compareOrdersBySerialAsc } from '../utils/salesOrderUtils';
import { makeTripDispatchDocId } from '../utils/truckDispatchUtils';
import {
  renderInvoiceDocumentHtml,
  openInvoicePrintWindow,
} from '../utils/invoicePrintBuilder';
import {
  FULFILLMENT_STATUSES,
  SALES_FULFILLMENT_STYLE_MAP,
  VAT_MODES,
  resolveOrderSerial,
  resolveBranchDisplayName,
  renderVatAbbrChip,
} from './salesOrders/salesOrderConstants';
import {
  DOC_TYPES,
  auditInvoiceSequences,
  evaluateOrderInvoicingStatus,
  isValidSplitLoadShare,
  getSequenceTypeForDocType,
  isOrderInternallyTransformed,
  getMonthDateRange,
  extractInvoiceSubtotalBreakdown,
  sortIssuedInvoicesNewestFirst,
  aggregateTaxableScorecards,
  formatSerialWithPrefix,
  buildInvoiceDocumentModel,
  resolveOrderEffectiveFulfillmentStatus,
  detectSerialSkipWarning,
  formatSkippedSerialGroups,
} from '../utils/salesInvoicingEngine';
import { ETA_ENVIRONMENTS, reconcileEtaAlignment } from '../utils/etaInvoicingEngine';

const PENDING_STATUS_FILTERS = [
  {
    id: 'ready_to_invoice',
    labelAr: 'جاهز للفوترة',
    labelEn: 'Ready',
    titleAr: 'أوامر جاهزة للفوترة أو تحتاج مراجعة',
    titleEn: 'Orders ready to invoice or needing revision',
  },
  {
    id: 'pending',
    labelAr: 'غير مفوتر',
    labelEn: 'Uninvoiced',
    titleAr: 'أوامر لم تصدر لها مستندات بعد',
    titleEn: 'Orders with no issued documents yet',
  },
  {
    id: 'partial',
    labelAr: 'جزئي',
    labelEn: 'Partial',
    titleAr: 'أوامر مفوترة جزئياً',
    titleEn: 'Partially invoiced orders',
  },
  {
    id: 'needs_revision',
    labelAr: 'مراجعة',
    labelEn: 'Revision',
    titleAr: 'تغيّرت بيانات الأمر بعد الإصدار وتحتاج مراجعة',
    titleEn: 'Orders modified after invoicing that need revision',
  },
  {
    id: 'all',
    labelAr: 'الكل',
    labelEn: 'All',
    titleAr: 'الكل (يتطلب إجراء)',
    titleEn: 'All orders needing action',
  },
];

const DOC_BADGE_META = {
  [DOC_TYPES.TAWOOS]: {
    prefix: 'INV',
    labelAr: 'ضريبية طاووس',
    labelEn: 'Tax (Tawoos)',
    titleAr: 'فاتورة ضريبية (طاووس)',
    titleEn: 'Tax Invoice (Tawoos)',
    chipClasses: 'bg-blue-50 text-blue-900 border-blue-200',
  },
  [DOC_TYPES.PL]: {
    prefix: 'PL',
    labelAr: 'علامة خاصة',
    labelEn: 'Private Label',
    titleAr: 'فاتورة ضريبية (علامة خاصة)',
    titleEn: 'Tax Invoice (Private Label)',
    chipClasses: 'bg-purple-50 text-purple-900 border-purple-200',
  },
  [DOC_TYPES.DELIVERY_NOTE]: {
    prefix: 'DN',
    labelAr: 'إذن تسليم',
    labelEn: 'Delivery Note',
    titleAr: 'إذن تسليم بضاعة',
    titleEn: 'Delivery Note',
    chipClasses: 'bg-amber-50 text-amber-900 border-amber-200',
  },
};

function parseHighlightFromHash() {
  if (typeof window === 'undefined') return '';
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  if (qIdx === -1) return '';
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  return params.get('highlight') || params.get('orderId') || '';
}

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function renderFulfillmentPill(statusId, isAr) {
  const key = statusId || 'not_yet';
  const meta = FULFILLMENT_STATUSES.find((f) => f.id === key) || FULFILLMENT_STATUSES[0];
  const st = SALES_FULFILLMENT_STYLE_MAP[key] || SALES_FULFILLMENT_STYLE_MAP.not_yet;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-black ${st.badgeClasses}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClasses}`} />
      <span>{isAr ? meta.labelAr : meta.labelEn}</span>
    </span>
  );
}

export default function SalesInvoicingMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { companyProfile } = useCompanyProfile();

  const isGeneralAdmin =
    currentUser?.isGeneralAdmin ||
    currentUser?.role === 'general_admin' ||
    currentUser?.role === 'admin';
  const canIssueInvoice =
    isGeneralAdmin ||
    canAccessAction(permissions, 'sales_invoicing', 'canIssueInvoice', currentUser) ||
    canAccessAction(permissions, 'sales_orders', 'canEdit', currentUser);
  const canVoidInvoice =
    isGeneralAdmin ||
    canAccessAction(permissions, 'sales_invoicing', 'canVoidInvoice', currentUser);
  const canApproveAndSubmitEta =
    isGeneralAdmin ||
    canAccessAction(permissions, 'sales_invoicing', 'canApproveAndSubmitEta', currentUser);

  // Live Firestore collections
  const [orders, setOrders] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [etaPortalDocs, setEtaPortalDocs] = useState([]);
  const [clients, setClients] = useState([]);
  const [products, setProducts] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [truckDispatches, setTruckDispatches] = useState([]);
  const [segments, setSegments] = useState([]);
  const [pricingStrategies, setPricingStrategies] = useState([]);
  const [loading, setLoading] = useState(true);

  // Exact 4 Top Subtabs: 'pending' | 'tax_issued' | 'dn_issued' | 'eta_sync'
  const VALID_SUBTABS = ['pending', 'tax_issued', 'dn_issued', 'eta_sync'];
  const VALID_PENDING_SUBSUBTABS = ['ready_to_invoice', 'pending', 'partial', 'needs_revision', 'all'];

  const [activeSubTab, setActiveSubTab] = useState(() => {
    const s = getScopedHashParams(['sales_invoicing']).get('subTab');
    return s && VALID_SUBTABS.includes(s) ? s : 'pending';
  });
  const isTaxIssuedView = activeSubTab === 'tax_issued';
  const isDnIssuedView = activeSubTab === 'dn_issued';
  const isEtaSyncView = activeSubTab === 'eta_sync';
  const isIssuedView = isTaxIssuedView || isDnIssuedView;

  // Shared Search & Global Search
  const [searchTerm, setSearchTerm] = useState('');
  const [globalSearch, setGlobalSearch] = useState(false);

  // Issued View Filter Bar (Collapsed by default; Current Month active by default)
  const currentMonthRange = useMemo(() => getMonthDateRange(0), []);
  const prevMonthRange = useMemo(() => getMonthDateRange(-1), []);
  const [issuedFiltersExpanded, setIssuedFiltersExpanded] = useState(false);
  const [periodPreset, setPeriodPreset] = useState('current_month'); // 'current_month' | 'prev_month' | 'all' | 'custom'
  const [issuedDateFrom, setIssuedDateFrom] = useState(() => getMonthDateRange(0).from);
  const [issuedDateTo, setIssuedDateTo] = useState(() => getMonthDateRange(0).to);
  const [taxBrandFilter, setTaxBrandFilter] = useState('all'); // 'all' | 'Tawoos' | 'PL'
  const [issuedTaxClassFilter, setIssuedTaxClassFilter] = useState('all'); // 'all' | 'named_standard' | 'cash_or_internal'
  const [issuedFulfillmentFilter, setIssuedFulfillmentFilter] = useState('all');
  const [issuedPrintFilter, setIssuedPrintFilter] = useState('all'); // 'all' | 'not_printed' | 'printed'
  const [needsRevOnlyIssued, setNeedsRevOnlyIssued] = useState(false);
  const [includeVoided, setIncludeVoided] = useState(false);
  const [copiedSkippedCode, setCopiedSkippedCode] = useState('');

  // Pending Issuance Level-2 Sub-Subtabs ('ready_to_invoice' | 'pending' | 'partial' | 'needs_revision' | 'all')
  const [pendingStatusFilter, setPendingStatusFilter] = useState(() => {
    const ss = getScopedHashParams(['sales_invoicing']).get('subSubTab');
    return ss && VALID_PENDING_SUBSUBTABS.includes(ss) ? ss : 'ready_to_invoice';
  });

  const { showToast: invoicingShowToast } = useNotification();

  useRecordDeepLinkTarget({
    routeTabId: 'sales_invoicing',
    extraIdParams: ['orderId'],
    loading,
    hasRecord: (id) =>
      orders.some((o) => o.id === id) ||
      orders.some((o) =>
        (Array.isArray(o.issuedDocuments) ? o.issuedDocuments : []).some(
          (d) => d?.docId === id || d?.id === id
        )
      ),
    onSubTabChange: (sub) => {
      if (VALID_SUBTABS.includes(sub)) setActiveSubTab(sub);
    },
    onRevealRecord: () => {
      const hadFilters = Boolean(
        searchTerm.trim() ||
          !globalSearch ||
          periodPreset !== 'all' ||
          taxBrandFilter !== 'all' ||
          issuedTaxClassFilter !== 'all' ||
          issuedFulfillmentFilter !== 'all' ||
          issuedPrintFilter !== 'all' ||
          needsRevOnlyIssued
      );
      setSearchTerm('');
      setGlobalSearch(true);
      setPendingStatusFilter('all');
      setPeriodPreset('all');
      setIssuedDateFrom('');
      setIssuedDateTo('');
      setTaxBrandFilter('all');
      setIssuedTaxClassFilter('all');
      setIssuedFulfillmentFilter('all');
      setIssuedPrintFilter('all');
      setNeedsRevOnlyIssued(false);
      if (hadFilters) {
        invoicingShowToast?.(isAr ? 'تم مسح الفلاتر لإظهار الفاتورة/الأمر' : 'Filters cleared to show the target invoice/order', 'info');
      }
    },
    onNotFound: (id) => {
      invoicingShowToast?.(isAr ? `السجل (${id}) غير موجود في الفواتير` : `Record (${id}) was not found in Sales Invoicing`, 'warning');
    },
  });

  useEffect(() => {
    syncTabHashParams(['sales_invoicing'], 'sales', (params) => {
      params.set('subTab', activeSubTab);
      if (activeSubTab === 'pending') {
        params.set('subSubTab', pendingStatusFilter);
      } else {
        params.delete('subSubTab');
      }
    });
  }, [activeSubTab, pendingStatusFilter]);
  const [pendingFiltersExpanded, setPendingFiltersExpanded] = useState(false);
  const [pendingDateFrom, setPendingDateFrom] = useState('');
  const [pendingDateTo, setPendingDateTo] = useState('');
  const [pendingDocTypeFilter, setPendingDocTypeFilter] = useState('all'); // 'all' | 'tax_all' | 'Tawoos' | 'PL' | 'DeliveryNote'
  const [pendingVatModeFilter, setPendingVatModeFilter] = useState('all');
  const [pendingFulfillmentFilter, setPendingFulfillmentFilter] = useState('all');
  const [pendingInternalTaxFilter, setPendingInternalTaxFilter] = useState('all');

  // Deep-link highlight
  const [highlightedOrderId, setHighlightedOrderId] = useState(() => parseHighlightFromHash());
  const cardRefs = useRef({});
  const handledDeepLinkRef = useRef('');

  // Draft serial & date inputs keyed by `${orderId}::${docType}`
  const [slotDrafts, setSlotDrafts] = useState({});

  // Popovers & Modals
  const [historyPopover, setHistoryPopover] = useState(null); // 'tax' | 'dn' | 'tax_gaps' | 'dn_gaps' | null
  const [openActionMenuDocId, setOpenActionMenuDocId] = useState(null);
  const actionMenuAnchorRefs = useRef({});
  const [previewContext, setPreviewContext] = useState(null);
  const [transformModalOrder, setTransformModalOrder] = useState(null);
  const [auditModalDoc, setAuditModalDoc] = useState(null);
  const [batchPlacerSeq, setBatchPlacerSeq] = useState(null); // null | 'tax' | 'dn'
  const [voidModalDoc, setVoidModalDoc] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidError, setVoidError] = useState('');
  const [profileModalTarget, setProfileModalTarget] = useState(null);

  useEffect(() => {
    if (!openActionMenuDocId && !historyPopover) return undefined;
    const handleOutside = (e) => {
      if (e?.target?.closest?.('[data-anchored-popover="true"]')) return;
      if (e?.target?.closest?.('[data-popover-trigger="true"]')) return;
      setOpenActionMenuDocId(null);
      setHistoryPopover(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpenActionMenuDocId(null);
        setHistoryPopover(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [openActionMenuDocId, historyPopover]);

  useEffect(() => {
    let loadedOrders = false;
    let loadedInvoices = false;
    const maybeReady = () => {
      if (loadedOrders && loadedInvoices) setLoading(false);
    };

    const unsubs = [
      onSnapshot(collection(db, 'sales_orders'), (snap) => {
        setOrders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        loadedOrders = true;
        maybeReady();
      }),
      onSnapshot(collection(db, 'sales_invoices'), (snap) => {
        setInvoices(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        loadedInvoices = true;
        maybeReady();
      }),
      onSnapshot(collection(db, 'clients'), (snap) => {
        setClients(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'finished_products'), (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'vehicles'), (snap) => {
        setVehicles(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'truck_dispatches'), (snap) => {
        setTruckDispatches(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'client_segments'), (snap) => {
        setSegments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'pricing_strategies'), (snap) => {
        setPricingStrategies(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, 'eta_portal_documents'), (snap) => {
        setEtaPortalDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
    ];

    return () => unsubs.forEach((u) => u && u());
  }, []);

  // Fast lookup maps
  const ordersMap = useMemo(() => {
    const m = {};
    orders.forEach((o) => {
      if (o?.id) m[o.id] = o;
    });
    return m;
  }, [orders]);

  const clientsMap = useMemo(() => {
    const m = {};
    clients.forEach((c) => {
      if (c?.id) m[c.id] = c;
    });
    return m;
  }, [clients]);

  const productsMap = useMemo(() => {
    const m = {};
    products.forEach((p) => {
      if (p?.id) m[p.id] = p;
    });
    return m;
  }, [products]);

  const vehiclesMap = useMemo(() => {
    const m = {};
    vehicles.forEach((v) => {
      if (v?.id) m[v.id] = v;
    });
    return m;
  }, [vehicles]);

  const truckDispatchesMap = useMemo(() => {
    const m = {};
    truckDispatches.forEach((td) => {
      if (td?.id) m[td.id] = td;
    });
    return m;
  }, [truckDispatches]);

  const invoicesByOrderId = useMemo(() => {
    const m = {};
    invoices.forEach((inv) => {
      if (!inv?.orderId) return;
      if (!m[inv.orderId]) m[inv.orderId] = [];
      m[inv.orderId].push(inv);
    });
    return m;
  }, [invoices]);

  const activeInvoices = useMemo(
    () =>
      invoices.filter((d) => {
        const st = String(d?.status || 'issued').toLowerCase();
        return st !== 'voided' && st !== 'superseded' && d?.isLatestVersion !== false;
      }),
    [invoices]
  );

  // Sequence Health & Gap Audit (anchored to General Settings starting serial & prefix)
  const sequenceAudit = useMemo(
    () => auditInvoiceSequences(activeInvoices, companyProfile),
    [activeInvoices, companyProfile]
  );

  // Live ETA Alignment Summary for 4th Subtab Badge
  const etaAlignmentCounts = useMemo(() => {
    const activeEnv =
      companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
        ? ETA_ENVIRONMENTS.PRODUCTION
        : ETA_ENVIRONMENTS.PREPROD;
    const filteredPortal = (etaPortalDocs || []).filter(
      (p) => !p.environment || p.environment === activeEnv
    );
    return reconcileEtaAlignment(invoices, filteredPortal, {
      companyProfile,
      clientsMap,
      productsMap,
    }).counts;
  }, [invoices, etaPortalDocs, companyProfile, clientsMap, productsMap]);

  // Split-order topology context so merged_on_parent shows ONLY parent (1 card)
  // while split-per-portion shows ONLY child partition cards (never duplicate parent + children).
  const splitContext = useMemo(() => {
    const parentIdsWithChildren = new Set();
    orders.forEach((o) => {
      if (o?.splitParentId) parentIdsWithChildren.add(o.splitParentId);
    });
    return {
      ordersById: ordersMap,
      parentIdsWithChildren,
    };
  }, [orders, ordersMap]);

  // Evaluate every eligible order once (used by Pending Queue AND Needs Revision detection on Issued cards)
  const evaluatedOrders = useMemo(() => {
    return orders
      .map((order) => {
        const orderDocs = invoicesByOrderId[order.id] || [];
        const evaluation = evaluateOrderInvoicingStatus(order, productsMap, orderDocs, splitContext);
        return { order, orderDocs, evaluation };
      })
      .filter((entry) => entry.evaluation.status !== 'not_applicable')
      .sort((a, b) => {
        const dateA = String(a.order.loadingDate || a.order.invoiceDate || '');
        const dateB = String(b.order.loadingDate || b.order.invoiceDate || '');
        if (dateB !== dateA) return dateB.localeCompare(dateA);
        return compareOrdersBySerialAsc(b.order, a.order);
      });
  }, [orders, invoicesByOrderId, productsMap, splitContext]);

  // Actionable orders only (Pending Issuance strictly excludes completely invoiced orders needing no action)
  const actionableOrders = useMemo(
    () => evaluatedOrders.filter(({ evaluation }) => evaluation.status !== 'invoiced'),
    [evaluatedOrders]
  );

  const evaluationByOrderId = useMemo(() => {
    const m = {};
    evaluatedOrders.forEach((e) => {
      m[e.order.id] = e.evaluation;
    });
    return m;
  }, [evaluatedOrders]);

  // Pending View Status & Doc Type Counts (strictly across actionable orders needing action)
  const pendingStatusCounts = useMemo(() => {
    const counts = {
      ready_to_invoice: 0,
      all: actionableOrders.length,
      pending: 0,
      partial: 0,
      needs_revision: 0,
      taxCount: 0,
      dnCount: 0,
    };
    actionableOrders.forEach(({ order, evaluation }) => {
      const effectiveFulfillment = resolveOrderEffectiveFulfillmentStatus(order, orders);
      const isActiveFulfillment = Boolean(
        effectiveFulfillment && effectiveFulfillment !== 'not_yet'
      );
      if (
        evaluation.status === 'needs_revision' ||
        (isActiveFulfillment && evaluation.status !== 'invoiced')
      ) {
        counts.ready_to_invoice += 1;
      }
      if (counts[evaluation.status] !== undefined) counts[evaluation.status] += 1;
      if (evaluation.needs.needsTawoos || evaluation.needs.needsPL) counts.taxCount += 1;
      if (evaluation.needs.needsDN) counts.dnCount += 1;
    });
    return counts;
  }, [actionableOrders, orders]);

  // Issued Documents Counts (Tax vs DN active non-voided non-superseded)
  const issuedSubCounts = useMemo(() => {
    let tax = 0;
    let dn = 0;
    activeInvoices.forEach((d) => {
      if (d.docType === DOC_TYPES.DELIVERY_NOTE) dn += 1;
      else tax += 1;
    });
    return { tax, dn };
  }, [activeInvoices]);

  // Hash navigation listener for #sales_invoicing?highlight=<orderId>
  useEffect(() => {
    const syncHash = () => {
      const target = parseHighlightFromHash();
      if (target) {
        handledDeepLinkRef.current = '';
        setHighlightedOrderId(target);
      }
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  // Smart deep-link routing: jump directly to Tax Issued, DNs Issued, OR Pending Issuance
  useEffect(() => {
    if (!highlightedOrderId || loading) return;
    if (handledDeepLinkRef.current === highlightedOrderId) return;
    handledDeepLinkRef.current = highlightedOrderId;

    const targetEval = evaluationByOrderId[highlightedOrderId];
    const orderActiveDocs = activeInvoices.filter((d) => d.orderId === highlightedOrderId);

    setGlobalSearch(true);

    if (orderActiveDocs.length > 0 && !targetEval?.needsRevision) {
      const hasTax = orderActiveDocs.some((d) => d.docType !== DOC_TYPES.DELIVERY_NOTE);
      setActiveSubTab(hasTax ? 'tax_issued' : 'dn_issued');
      setPeriodPreset('all');
      setIssuedDateFrom('');
      setIssuedDateTo('');
    } else {
      setActiveSubTab('pending');
      setPendingStatusFilter('all');
    }

    setTimeout(() => {
      const el = cardRefs.current[highlightedOrderId];
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 180);
  }, [highlightedOrderId, loading, evaluationByOrderId, activeInvoices]);

  // Quick Period selector handler
  const applyPeriodPreset = (preset) => {
    setPeriodPreset(preset);
    if (preset === 'current_month') {
      const r = getMonthDateRange(0);
      setIssuedDateFrom(r.from);
      setIssuedDateTo(r.to);
    } else if (preset === 'prev_month') {
      const r = getMonthDateRange(-1);
      setIssuedDateFrom(r.from);
      setIssuedDateTo(r.to);
    } else if (preset === 'all') {
      setIssuedDateFrom('');
      setIssuedDateTo('');
    }
  };

  // Filtered Issued Documents (strictly Tax OR Delivery Notes, ordered strictly Serial DESC)
  const filteredIssuedDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = invoices.filter((docItem) => {
      if (!docItem) return false;
      const st = String(docItem.status || 'issued').toLowerCase();
      if (st === 'superseded') return false;
      if (st === 'voided') {
        if (!includeVoided) return false;
      } else if (docItem.isLatestVersion === false) {
        return false;
      }

      const isDNDoc = docItem.docType === DOC_TYPES.DELIVERY_NOTE;
      if (isTaxIssuedView && isDNDoc) return false;
      if (isDnIssuedView && !isDNDoc) return false;

      if (highlightedOrderId && globalSearch && docItem.orderId === highlightedOrderId) {
        return true;
      }

      // Period filter (bypassed when Global Search is ON and user didn't force custom non-month)
      if (!globalSearch && !q) {
        const iDate = String(docItem.invoiceDate || '').slice(0, 10);
        if (issuedDateFrom && (!iDate || iDate < issuedDateFrom)) return false;
        if (issuedDateTo && (!iDate || iDate > issuedDateTo)) return false;
      } else if (periodPreset === 'custom') {
        const iDate = String(docItem.invoiceDate || '').slice(0, 10);
        if (issuedDateFrom && (!iDate || iDate < issuedDateFrom)) return false;
        if (issuedDateTo && (!iDate || iDate > issuedDateTo)) return false;
      }

      if (isTaxIssuedView) {
        if (taxBrandFilter !== 'all' && docItem.docType !== taxBrandFilter) return false;
        const isCashOrInternal = Boolean(docItem.cashSales || docItem.isInternalTaxTransformation);
        if (issuedTaxClassFilter === 'cash_or_internal' && !isCashOrInternal) return false;
        if (issuedTaxClassFilter === 'named_standard' && isCashOrInternal) return false;
      }

      const parentOrder = ordersMap[docItem.orderId] || {};
      const orderFulfillment = resolveOrderEffectiveFulfillmentStatus(parentOrder, orders);
      if (issuedFulfillmentFilter === 'not_pending') {
        if (!orderFulfillment || orderFulfillment === 'not_yet') return false;
      } else if (
        issuedFulfillmentFilter !== 'all' &&
        orderFulfillment !== issuedFulfillmentFilter
      ) {
        return false;
      }

      const hasPrinted = Number(docItem.printCount || 0) > 0;
      if (issuedPrintFilter === 'not_printed' && hasPrinted) return false;
      if (issuedPrintFilter === 'printed' && !hasPrinted) return false;

      const parentEval = evaluationByOrderId[docItem.orderId];
      const docNeedsRev =
        st === 'issued' &&
        Boolean(parentEval?.revisionDocTypes?.includes(docItem.docType));

      if (needsRevOnlyIssued && !docNeedsRev) return false;

      if (q) {
        const client = clientsMap[docItem.clientId];
        const hay = [
          docItem.serialNo,
          docItem.orderNo,
          docItem.orderId,
          docItem.poNumber,
          docItem.clientName,
          client?.tradeNameAr,
          client?.name,
          docItem.branchName,
          parentOrder?.poTawoos,
          parentOrder?.poPrivateLabel,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return sortIssuedInvoicesNewestFirst(list);
  }, [
    invoices,
    includeVoided,
    isTaxIssuedView,
    isDnIssuedView,
    highlightedOrderId,
    globalSearch,
    searchTerm,
    issuedDateFrom,
    issuedDateTo,
    periodPreset,
    taxBrandFilter,
    issuedTaxClassFilter,
    issuedFulfillmentFilter,
    issuedPrintFilter,
    needsRevOnlyIssued,
    ordersMap,
    evaluationByOrderId,
    clientsMap,
  ]);

  // Scorecards strictly across non-voided, non-superseded filtered docs inside Filter Bar
  const taxScorecards = useMemo(
    () => aggregateTaxableScorecards(filteredIssuedDocs),
    [filteredIssuedDocs]
  );

  const dnScorecards = useMemo(() => {
    let count = 0;
    let totalCartons = 0;
    let totalValue = 0;
    filteredIssuedDocs.forEach((doc) => {
      if (doc.docType !== DOC_TYPES.DELIVERY_NOTE) return;
      const st = String(doc.status || 'issued').toLowerCase();
      if (st === 'voided' || st === 'superseded' || doc.isLatestVersion === false) return;
      count += 1;
      totalCartons +=
        Number(doc.totals?.totalQty || 0) + Number(doc.totals?.totalBonus || 0);
      totalValue += Number(doc.totals?.grandTotal || 0);
    });
    return {
      count,
      totalCartons,
      totalValue: Math.round((totalValue + Number.EPSILON) * 100) / 100,
    };
  }, [filteredIssuedDocs]);

  const hasIssuedSecondaryFilters = Boolean(
    taxBrandFilter !== 'all' ||
      issuedTaxClassFilter !== 'all' ||
      issuedFulfillmentFilter !== 'all' ||
      issuedPrintFilter !== 'all' ||
      needsRevOnlyIssued ||
      includeVoided ||
      periodPreset !== 'current_month'
  );

  // Filtered Pending Issuance Orders Queue (STRICTLY actionable orders needing issuance/revision)
  const hasPendingHiddenFilters = Boolean(
    pendingDateFrom ||
      pendingDateTo ||
      pendingVatModeFilter !== 'all' ||
      pendingFulfillmentFilter !== 'all' ||
      pendingInternalTaxFilter !== 'all'
  );

  const filteredPendingEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();

    return actionableOrders.filter(({ order, evaluation }) => {
      const effectiveFulfillment = resolveOrderEffectiveFulfillmentStatus(order, orders);
      if (pendingStatusFilter === 'ready_to_invoice') {
        const isActiveFulfillment = Boolean(
          effectiveFulfillment && effectiveFulfillment !== 'not_yet'
        );
        const isReady =
          evaluation.status === 'needs_revision' ||
          (isActiveFulfillment && evaluation.status !== 'invoiced');
        if (!isReady) return false;
      } else if (pendingStatusFilter !== 'all' && evaluation.status !== pendingStatusFilter) {
        return false;
      }

      if (pendingDateFrom) {
        const oDate = String(order.invoiceDate || order.loadingDate || '').slice(0, 10);
        if (oDate < pendingDateFrom) return false;
      }
      if (pendingDateTo) {
        const oDate = String(order.invoiceDate || order.loadingDate || '').slice(0, 10);
        if (oDate > pendingDateTo) return false;
      }
      if (pendingVatModeFilter !== 'all' && (order.vatMode || 'none') !== pendingVatModeFilter) {
        return false;
      }
      if (pendingFulfillmentFilter === 'not_pending') {
        if (!effectiveFulfillment || effectiveFulfillment === 'not_yet') return false;
      } else if (
        pendingFulfillmentFilter !== 'all' &&
        effectiveFulfillment !== pendingFulfillmentFilter
      ) {
        return false;
      }
      if (pendingDocTypeFilter !== 'all') {
        const n = evaluation.needs;
        if (pendingDocTypeFilter === 'tax_all' && !n.needsTawoos && !n.needsPL) return false;
        if (pendingDocTypeFilter === DOC_TYPES.TAWOOS && !n.needsTawoos) return false;
        if (pendingDocTypeFilter === DOC_TYPES.PL && !n.needsPL) return false;
        if (pendingDocTypeFilter === DOC_TYPES.DELIVERY_NOTE && !n.needsDN) return false;
      }
      if (
        pendingInternalTaxFilter === 'internal_only' &&
        !isOrderInternallyTransformed(order)
      ) {
        return false;
      }
      if (
        pendingInternalTaxFilter === 'standard_only' &&
        isOrderInternallyTransformed(order)
      ) {
        return false;
      }

      if (q) {
        const serialStr = resolveOrderSerial(order, orders).toLowerCase();
        const client = clientsMap[order.clientId];
        const clientText = `${order.clientName || ''} ${client?.tradeNameAr || ''} ${client?.name || ''} ${order.branchName || ''}`.toLowerCase();
        const poText = `${order.poTawoos || ''} ${order.poPrivateLabel || ''}`.toLowerCase();
        const docSerials = Object.values(evaluation.activeDocsByType || {})
          .map((d) => String(d?.serialNo || ''))
          .join(' ')
          .toLowerCase();
        if (
          !serialStr.includes(q) &&
          !String(order.id || '').toLowerCase().includes(q) &&
          !clientText.includes(q) &&
          !poText.includes(q) &&
          !docSerials.includes(q)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    actionableOrders,
    pendingStatusFilter,
    globalSearch,
    searchTerm,
    pendingDateFrom,
    pendingDateTo,
    pendingVatModeFilter,
    pendingFulfillmentFilter,
    pendingDocTypeFilter,
    pendingInternalTaxFilter,
    orders,
    clientsMap,
  ]);

  const buildSerialPlaceholder = (docType) => {
    const seqType = getSequenceTypeForDocType(docType);
    const audit = sequenceAudit[seqType] || {};
    const nextStr = formatSerialWithPrefix(
      audit.suggestedNextSerial || 1,
      docType,
      companyProfile
    );
    const missingNums = Array.isArray(audit.missingNumbers) ? audit.missingNumbers : [];
    if (missingNums.length === 0) return nextStr;
    const skippedShown = missingNums
      .slice(0, 6)
      .map((n) => formatSerialWithPrefix(n, docType, companyProfile));
    const extraSuffix = Number(audit.skippedCount || 0) > skippedShown.length ? ', ...' : '';
    return isAr
      ? `${nextStr} (متخطى: ${skippedShown.join('، ')}${extraSuffix})`
      : `${nextStr} (skipped: ${skippedShown.join(', ')}${extraSuffix})`;
  };

  const getSlotDraft = (order, docType) => {
    const key = `${order.id}::${docType}`;
    const existing = slotDrafts[key];
    const defaultDate =
      String(order.invoiceDate || order.loadingDate || '').slice(0, 10) ||
      formatDateKey(new Date());

    return {
      serialNo: existing?.serialNo !== undefined ? existing.serialNo : '',
      serialPlaceholder: buildSerialPlaceholder(docType),
      invoiceDate: existing?.invoiceDate || defaultDate,
      isSplitLoad: Boolean(existing?.isSplitLoad),
    };
  };

  const handleQuickPrint = (docItem) => {
    if (!docItem) return;
    const parentOrder = ordersMap[docItem.orderId] || {};
    const client = clientsMap[docItem.clientId || parentOrder.clientId] || null;
    const model = docItem.modelSnapshot
      ? {
          ...docItem.modelSnapshot,
          status: docItem.status,
          lang: docItem.lang || (isAr ? 'ar' : 'en'),
          hideBonus:
            docItem.docType === DOC_TYPES.DELIVERY_NOTE ? Boolean(docItem.hideBonus) : false,
        }
      : buildInvoiceDocumentModel({
          order: parentOrder,
          docType: docItem.docType,
          serialNo: docItem.serialNo,
          invoiceDate: docItem.invoiceDate,
          client,
          productsMap,
          companyProfile,
          options: {
            lang: docItem.lang || (isAr ? 'ar' : 'en'),
            hideBonus:
              docItem.docType === DOC_TYPES.DELIVERY_NOTE ? Boolean(docItem.hideBonus) : false,
            cashSales: Boolean(docItem.cashSales),
            isSplitLoad: Boolean(docItem.isSplitLoad),
            version: Number(docItem.version || 1),
          },
        });

    const html = renderInvoiceDocumentHtml(model, companyProfile, {
      lang: model.lang || (isAr ? 'ar' : 'en'),
      hideBonus: Boolean(model.hideBonus),
      isVoided: String(docItem.status || '').toLowerCase() === 'voided',
    });

    const clientLabel = String(
      docItem.clientName || client?.tradeNameAr || client?.name || parentOrder.clientName || ''
    ).trim();
    const docTitle = [docItem.serialNo ? `#${docItem.serialNo}` : '', clientLabel]
      .filter(Boolean)
      .join(' - ');

    openInvoicePrintWindow(html, { documentTitle: docTitle });

    const docId = docItem.docId || docItem.id;
    if (docId) {
      const recordFn = httpsCallable(functions, 'salesRecordInvoiceOutputEvent');
      recordFn({
        docId,
        outputType: 'print',
        lang: model.lang || (isAr ? 'ar' : 'en'),
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.nameAr || currentUser?.name || '',
        },
      }).catch((err) => {
        console.warn('Could not record print output event:', err?.message);
      });
    }
  };

  const updateSlotDraft = (orderId, docType, patch) => {
    const key = `${orderId}::${docType}`;
    setSlotDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        ...patch,
      },
    }));
  };

  const openSlotPreview = ({
    order,
    docType,
    existingCommittedDoc = null,
    isRevisionMode = false,
    editMetadataMode = false,
  }) => {
    const draft = getSlotDraft(order, docType);
    setPreviewContext({
      order,
      docType,
      serialNo: existingCommittedDoc?.serialNo || draft.serialNo,
      serialPlaceholder: draft.serialPlaceholder,
      invoiceDate: existingCommittedDoc?.invoiceDate || draft.invoiceDate,
      isSplitLoad: existingCommittedDoc
        ? Boolean(existingCommittedDoc.isSplitLoad)
        : draft.isSplitLoad,
      existingCommittedDoc,
      isRevisionMode,
      editMetadataMode,
    });
  };

  const handleConfirmVoid = async () => {
    if (!voidModalDoc?.docId && !voidModalDoc?.id) return;
    if (voidReason.trim().length < 3) {
      setVoidError(
        isAr
          ? 'يرجى إدخال سبب الإلغاء (3 أحرف على الأقل).'
          : 'Please enter a void reason (min 3 characters).'
      );
      return;
    }
    setIsVoiding(true);
    setVoidError('');
    try {
      const voidFn = httpsCallable(functions, 'salesVoidInvoiceDocument');
      await voidFn({
        docId: voidModalDoc.docId || voidModalDoc.id,
        voidReason: voidReason.trim(),
        currentUser: {
          id: currentUser?.id || currentUser?.uid || '',
          name: currentUser?.nameAr || currentUser?.name || '',
        },
      });
      setVoidModalDoc(null);
      setVoidReason('');
    } catch (err) {
      console.error('Void invoice failed:', err);
      setVoidError(err?.message || (isAr ? 'تعذر إلغاء المستند.' : 'Failed to void document.'));
    } finally {
      setIsVoiding(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <PeacockLoader
          label={isAr ? 'جاري التحميل...' : 'Loading...'}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* 1. Level-1 Folder Tabs + Merged Workspace Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام الفوترة والمبيعات' : 'Sales Invoicing Subtabs'}
          activeId={activeSubTab}
          onChange={setActiveSubTab}
          tabs={[
            {
              id: 'pending',
              icon: ClipboardList,
              label: isAr ? 'قيد الإصدار' : 'Pending',
              title: isAr ? 'الأوامر بانتظار الإصدار أو المراجعة' : 'Orders pending issuance or revision',
              count: pendingStatusCounts.all,
              badge:
                pendingStatusCounts.needs_revision >= 1 ? (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse"
                    title={isAr ? 'أوامر تحتاج مراجعة وإعادة إصدار' : 'Orders needing revision'}
                  >
                    <span>{pendingStatusCounts.needs_revision}</span>
                    <span>{isAr ? 'مراجعة' : 'Revise'}</span>
                  </span>
                ) : null,
            },
            {
              id: 'tax_issued',
              icon: Receipt,
              label: isAr ? 'الفواتير الضريبية' : 'Tax Invoices',
              title: isAr ? 'المستندات الضريبية الصادرة (طاووس / علامة خاصة)' : 'Tax Documents Issued (Tawoos / Private Label)',
              count: issuedSubCounts.tax,
            },
            {
              id: 'dn_issued',
              icon: FileCheck,
              label: isAr ? 'إذون التسليم' : 'Delivery Notes',
              title: isAr ? 'إذون التسليم الصادرة' : 'Delivery Notes Issued',
              count: issuedSubCounts.dn,
            },
            {
              id: 'eta_sync',
              icon: Send,
              label: isAr ? 'مزامنة الضرائب' : 'ETA Sync',
              title: isAr ? 'توافق ومزامنة منظومة الفاتورة الإلكترونية (ETA)' : 'ETA Alignment & Sync',
              count:
                etaAlignmentCounts.ready + etaAlignmentCounts.invalid > 0
                  ? etaAlignmentCounts.ready + etaAlignmentCounts.invalid
                  : undefined,
              badge: (
                <span
                  title={
                    companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
                      ? isAr ? 'بيئة التشغيل الفعلية (Production)' : 'Production Environment'
                      : isAr ? 'البيئة التجريبية (Pre-Production)' : 'Pre-Production Environment'
                  }
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-sky-100 text-sky-900'
                  }`}
                >
                  {companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
                    ? 'LIVE'
                    : 'PRE-PROD'}
                </span>
              ),
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-4 relative z-10">

      {/* ===================================================================== */}
      {/* ISSUED DOCUMENTS VIEWS: TAX DOCUMENTS ISSUED / DNS ISSUED            */}
      {/* ===================================================================== */}
      {isIssuedView && (
        <div className="space-y-4">
          {/* Compact Search & Collapsed Filter Bar Toggler */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Subtab Heading Pill (Strict Sequence Isolation) */}
              <div className="flex items-center gap-2">
                {isTaxIssuedView ? (
                  <span
                    title={isAr ? 'الفواتير الضريبية الصادرة (طاووس / علامة خاصة)' : 'Tax Documents Issued (Tawoos / Private Label)'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-950 border border-indigo-200 text-xs font-black"
                  >
                    <Receipt className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{isAr ? 'الفواتير الضريبية' : 'Tax Invoices'}</span>
                  </span>
                ) : (
                  <span
                    title={isAr ? 'إذون التسليم الصادرة' : 'Delivery Notes Issued'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-950 border border-amber-200 text-xs font-black"
                  >
                    <FileCheck className="w-3.5 h-3.5 text-amber-600" />
                    <span>{isAr ? 'إذون التسليم' : 'Delivery Notes'}</span>
                  </span>
                )}
              </div>

              {/* Collapsed Search & Filter Bar Toggler */}
              <div className="flex flex-wrap items-center gap-2 ms-auto">
                <button
                  type="button"
                  onClick={() => setGlobalSearch((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    globalSearch
                      ? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                  title={
                    isAr
                      ? 'البحث عبر كل الفترات التاريخية متجاهلاً نطاق الشهر'
                      : 'Search across all historical dates'
                  }
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{isAr ? 'بحث شامل' : 'Global Search'}</span>
                </button>

                <FilterToggleButton
                  size="sm"
                  isOpen={issuedFiltersExpanded}
                  onClick={() => setIssuedFiltersExpanded((v) => !v)}
                  activeCount={[
                    searchTerm.trim() !== '',
                    taxBrandFilter !== 'all',
                    issuedTaxClassFilter !== 'all',
                    issuedFulfillmentFilter !== 'all',
                    issuedPrintFilter !== 'all',
                    needsRevOnlyIssued,
                    includeVoided,
                    periodPreset !== 'current_month',
                  ].filter(Boolean).length}
                  isAr={isAr}
                  title={
                    isAr
                      ? 'إظهار البحث والفلاتر والفترة الشهرية وبطاقات الإجماليات'
                      : 'Toggle Search, Filters, Month Presets & Tax Scorecards'
                  }
                />

                {(highlightedOrderId || hasIssuedSecondaryFilters || searchTerm) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setGlobalSearch(false);
                      applyPeriodPreset('current_month');
                      setTaxBrandFilter('all');
                      setIssuedTaxClassFilter('all');
                      setIssuedFulfillmentFilter('all');
                      setIssuedPrintFilter('all');
                      setNeedsRevOnlyIssued(false);
                      setIncludeVoided(false);
                      setHighlightedOrderId('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold cursor-pointer"
                    title={isAr ? 'إعادة ضبط جميع الفلاتر' : 'Reset all filters'}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* EXPANDED FILTER BAR (Search + Period Presets + Secondary Filters + Financial Scorecards) */}
            {issuedFiltersExpanded && (
              <div className="pt-3 border-t border-slate-200 space-y-3 animate-in fade-in duration-150">
                <div className="relative w-full">
                  <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      isAr
                        ? 'بحث بالمسلسل، الأمر، العميل، أو PO...'
                        : 'Search serial, order, client, PO...'
                    }
                    className="w-full ps-9 pe-8 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {/* Row 1: Quick Period Selectors + Custom Date Range */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-black text-slate-600 inline-flex items-center gap-1 me-1">
                      <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                      <span>{isAr ? 'الفترة:' : 'Period:'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => applyPeriodPreset('current_month')}
                      title={
                        isAr
                          ? `الشهر الحالي (${currentMonthRange.monthKey})`
                          : `Current Month (${currentMonthRange.monthKey})`
                      }
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'current_month'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? 'هذا الشهر' : 'This Month'}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPeriodPreset('prev_month')}
                      title={
                        isAr
                          ? `الشهر السابق (${prevMonthRange.monthKey})`
                          : `Previous Month (${prevMonthRange.monthKey})`
                      }
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'prev_month'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? 'الشهر السابق' : 'Prev Month'}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPeriodPreset('all')}
                      title={isAr ? 'كل الفترات التاريخية' : 'All historical dates'}
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'all'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? 'الكل' : 'All Dates'}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={issuedDateFrom}
                      onChange={(e) => {
                        setPeriodPreset('custom');
                        setIssuedDateFrom(e.target.value);
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-200 font-mono text-[11px] bg-white"
                    />
                    <span className="text-slate-400 font-bold">→</span>
                    <input
                      type="date"
                      value={issuedDateTo}
                      onChange={(e) => {
                        setPeriodPreset('custom');
                        setIssuedDateTo(e.target.value);
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-200 font-mono text-[11px] bg-white"
                    />
                  </div>
                </div>

                {/* Row 2: Secondary Dropdown & Toggle Filters */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
                  {isTaxIssuedView && (
                    <>
                      <select
                        value={taxBrandFilter}
                        onChange={(e) => setTaxBrandFilter(e.target.value)}
                        title={isAr ? 'النوع الضريبي (طاووس / علامة خاصة)' : 'Tax Brand (Tawoos / Private Label)'}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                      >
                        <option value="all">
                          {isAr ? 'كل الأنواع' : 'All Brands'}
                        </option>
                        <option value={DOC_TYPES.TAWOOS}>
                          {isAr ? 'طاووس (INV)' : 'Tawoos (INV)'}
                        </option>
                        <option value={DOC_TYPES.PL}>
                          {isAr ? 'علامة خاصة (PL)' : 'Private Label (PL)'}
                        </option>
                      </select>

                      <select
                        value={issuedTaxClassFilter}
                        onChange={(e) => setIssuedTaxClassFilter(e.target.value)}
                        title={isAr ? 'التصنيف الضريبي للعميل' : 'Tax Classification'}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                      >
                        <option value="all">
                          {isAr ? 'كل التصنيفات' : 'All Classes'}
                        </option>
                        <option value="named_standard">
                          {isAr ? 'بطاقة ضريبية' : 'Tax Registered'}
                        </option>
                        <option value="cash_or_internal">
                          {isAr ? 'نقدي / داخلي' : 'Cash / Internal'}
                        </option>
                      </select>
                    </>
                  )}

                  <select
                    value={issuedFulfillmentFilter}
                    onChange={(e) => setIssuedFulfillmentFilter(e.target.value)}
                    title={isAr ? 'حالة التنفيذ والشحن' : 'Fulfillment Status'}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                  >
                    <option value="all">
                      {isAr ? 'كل الحالات' : 'All Statuses'}
                    </option>
                    <option value="not_pending">
                      {isAr ? 'قيد التنفيذ+' : 'Active+'}
                    </option>
                    {FULFILLMENT_STATUSES.map((fs) => (
                      <option key={fs.id} value={fs.id}>
                        {isAr ? fs.labelAr : fs.labelEn}
                      </option>
                    ))}
                  </select>

                  <select
                    value={issuedPrintFilter}
                    onChange={(e) => setIssuedPrintFilter(e.target.value)}
                    title={isAr ? 'حالة طباعة المستند' : 'Document Print Status'}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                  >
                    <option value="all">
                      {isAr ? 'كل الطباعة' : 'All Print'}
                    </option>
                    <option value="not_printed">
                      {isAr ? 'غير مطبوع' : 'Not Printed'}
                    </option>
                    <option value="printed">
                      {isAr ? 'مطبوع' : 'Printed'}
                    </option>
                  </select>

                  <label
                    title={isAr ? 'عرض المستندات التي تحتاج مراجعة فقط' : 'Show documents needing revision only'}
                    className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                      needsRevOnlyIssued
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={needsRevOnlyIssued}
                      onChange={(e) => setNeedsRevOnlyIssued(e.target.checked)}
                      className="accent-amber-600"
                    />
                    <span>{isAr ? 'تحتاج مراجعة' : 'Needs Revision'}</span>
                  </label>

                  <label
                    title={isAr ? 'تضمين المستندات الملغاة (Voided)' : 'Include voided documents'}
                    className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                      includeVoided
                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={includeVoided}
                      onChange={(e) => setIncludeVoided(e.target.checked)}
                      className="accent-rose-600"
                    />
                    <span>{isAr ? 'إظهار الملغاة' : 'Show Voided'}</span>
                  </label>
                </div>

                {/* Row 3: Financial Scorecards inside the Filter Bar */}
                {isTaxIssuedView ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
                    <ScorecardTile
                      label={isAr ? 'صافي 14%' : 'Net (14%)'}
                      title={isAr ? 'إجمالي الصافي الخاضع لضريبة 14%' : 'Sub-total subject to 14% VAT'}
                      value={`${fmtMoney(taxScorecards.subtotal14)} EGP`}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'معفى 0%' : 'Exempt (0%)'}
                      title={isAr ? 'إجمالي الصافي المعفى من الضريبة (0%)' : 'Zero-rated / exempt sub-total (0%)'}
                      value={`${fmtMoney(taxScorecards.subtotal0)} EGP`}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'القيمة المضافة' : 'VAT (+14%)'}
                      title={isAr ? 'إجمالي ضريبة القيمة المضافة (+14%)' : 'Total Value Added Tax (+14%)'}
                      value={`${fmtMoney(taxScorecards.vatTotal)} EGP`}
                      tone="emerald"
                    />
                    <ScorecardTile
                      label={isAr ? 'أ.ت.ص (-1%)' : 'WHT (-1%)'}
                      title={isAr ? 'خصم الأرباح التجارية والصناعية (-1%)' : 'Withholding Tax (-1%)'}
                      value={`${fmtMoney(taxScorecards.whtTotal)} EGP`}
                      tone="amber"
                    />
                    <ScorecardTile
                      label={isAr ? 'الإجمالي' : 'Total'}
                      title={isAr ? 'الإجمالي النهائي شامل الضرائب' : 'Grand total including taxes'}
                      value={`${fmtMoney(taxScorecards.grandTotal)} EGP`}
                      tone="indigo"
                    />
                    <ScorecardTile
                      label={isAr ? 'عدد الفواتير' : 'Invoices'}
                      title={isAr ? 'عدد الفواتير الضريبية غير الملغاة' : 'Count of active taxable invoices'}
                      value={String(taxScorecards.taxableCount)}
                      tone="blue"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <ScorecardTile
                      label={isAr ? 'عدد الإذون' : 'DN Count'}
                      title={isAr ? 'عدد إذون التسليم الصادرة' : 'Issued delivery notes count'}
                      value={String(dnScorecards.count)}
                      tone="amber"
                    />
                    <ScorecardTile
                      label={isAr ? 'الكراتين' : 'Cartons'}
                      title={isAr ? 'إجمالي الكراتين شامل البونص' : 'Total cartons including bonus'}
                      value={dnScorecards.totalCartons.toLocaleString()}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'القيمة' : 'Total Value'}
                      title={isAr ? 'إجمالي قيمة إذون التسليم' : 'Total delivery note value'}
                      value={`${fmtMoney(dnScorecards.totalValue)} EGP`}
                      tone="indigo"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Issued Documents List (Ordered Strictly by Sequence Descending) */}
          {filteredIssuedDocs.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <HairlineEmptyState
                isAr={isAr}
                title={
                  isTaxIssuedView
                    ? isAr
                      ? 'لا توجد فواتير ضريبية'
                      : 'No tax invoices'
                    : isAr
                      ? 'لا توجد إذون تسليم'
                      : 'No delivery notes'
                }
                actionLabel={
                  pendingStatusCounts.ready_to_invoice > 0
                    ? isAr
                      ? `جاهز للإصدار (${pendingStatusCounts.ready_to_invoice})`
                      : `Ready Queue (${pendingStatusCounts.ready_to_invoice})`
                    : ''
                }
                onAction={
                  pendingStatusCounts.ready_to_invoice > 0
                    ? () => setActiveSubTab('pending')
                    : null
                }
              />
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black text-[11px]">
                      <th
                        className="py-2.5 px-3 text-start whitespace-nowrap"
                        title={isAr ? 'التاريخ والمسلسل ونوع المستند' : 'Date, serial number & document type'}
                      >
                        {isAr ? 'التاريخ والمسلسل' : 'Date & Serial'}
                      </th>
                      <th
                        className="py-2.5 px-3 text-start whitespace-nowrap"
                        title={isAr ? 'اسم العميل وكود الأمر' : 'Client name & sales order reference'}
                      >
                        {isAr ? 'العميل والأمر' : 'Client & Order'}
                      </th>
                      <th
                        className="py-2.5 px-3 text-start whitespace-nowrap"
                        title={isAr ? 'بيانات الشحن والكميات بالكرتون' : 'Logistics & case quantities'}
                      >
                        {isAr ? 'اللوجستيات' : 'Logistics'}
                      </th>
                      {isTaxIssuedView && (
                        <th
                          className="py-2.5 px-3 text-start whitespace-nowrap"
                          title={isAr ? 'الصافي وضريبة القيمة المضافة وخصم أ.ت.ص' : 'Net, VAT & WHT breakdown'}
                        >
                          {isAr ? 'الضرائب' : 'Taxes'}
                        </th>
                      )}
                      <th
                        className="py-2.5 px-3 text-end whitespace-nowrap"
                        title={isAr ? 'الإجمالي بالجنيه المصري' : 'Grand total in EGP'}
                      >
                        {isAr ? 'الإجمالي' : 'Total'}
                      </th>
                      <th
                        className="py-2.5 px-3 text-start whitespace-nowrap"
                        title={isAr ? 'حالة التنفيذ، الترحيل، الدفع، والطباعة' : 'Fulfillment, GL, payment & print status'}
                      >
                        {isAr ? 'الحالة' : 'Status'}
                      </th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">
                        {isAr ? 'إجراءات' : 'Actions'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredIssuedDocs.map((docItem) => {
                      const meta = DOC_BADGE_META[docItem.docType] || DOC_BADGE_META[DOC_TYPES.TAWOOS];
                      const isDN = docItem.docType === DOC_TYPES.DELIVERY_NOTE;
                      const isVoided = String(docItem.status || '').toLowerCase() === 'voided';
                      const parentOrder = ordersMap[docItem.orderId] || {};
                      const client = clientsMap[docItem.clientId || parentOrder.clientId] || null;
                      const branchObj =
                        (client?.branches || []).find(
                          (b) => (b.id || 'br_main') === (docItem.branchId || parentOrder.branchId)
                        ) || null;
                      const branchLabel = resolveBranchDisplayName(
                        branchObj || docItem.branchName || parentOrder.branchName,
                        isAr
                      );
                      const parentEval = evaluationByOrderId[docItem.orderId];
                      const docNeedsRevision =
                        !isVoided &&
                        Boolean(parentEval?.revisionDocTypes?.includes(docItem.docType));
                      const breakdown = extractInvoiceSubtotalBreakdown(docItem);

                      const loNum = Number(parentOrder.loadingOrderNumber || 0);
                      const tripId =
                        parentOrder.fgWarehouseDispatchId ||
                        (loNum > 0
                          ? makeTripDispatchDocId(
                              parentOrder.loadingDate || parentOrder.invoiceDate,
                              loNum
                            )
                          : '');
                      const dispatchDoc = tripId ? truckDispatchesMap[tripId] : null;
                      const vehicleObj =
                        vehiclesMap[parentOrder.assignedVehicleId || dispatchDoc?.vehicleId] || null;
                      const etaLocked =
                        docItem.etaStatus === 'submitted' ||
                        docItem.etaStatus === 'valid' ||
                        docItem.etaStatus === 'external_valid' ||
                        docItem.glPosted === true;
                      const etaStLower = String(docItem.etaStatus || '').toLowerCase();
                      const isEtaValid =
                        etaStLower === 'valid' || etaStLower === 'external_valid';
                      const canEditSerialAndDate =
                        !isVoided &&
                        canIssueInvoice &&
                        !isEtaValid &&
                        docItem.glPosted !== true &&
                        Boolean(parentOrder?.id);
                      const isHighlighted = highlightedOrderId === docItem.orderId;
                      const verNum = Number(docItem.version || 1);
                      const printCnt = Number(docItem.printCount || 0);
                      const formattedSerial = formatSerialWithPrefix(
                        docItem.serialNo,
                        docItem.docType,
                        companyProfile
                      );
                      const orderTaxDocs = (invoicesByOrderId[docItem.orderId] || []).filter(
                        (d) =>
                          d.docType !== DOC_TYPES.DELIVERY_NOTE &&
                          String(d.status || 'issued').toLowerCase() !== 'voided' &&
                          String(d.status || 'issued').toLowerCase() !== 'superseded' &&
                          d.isLatestVersion !== false
                      );
                      const isDnAlreadyTaxTransformed =
                        isDN && (orderTaxDocs.length > 0 || isOrderInternallyTransformed(parentOrder));

                      return (
                        <tr
                          key={docItem.docId || docItem.id}
                          data-comment-doc={docItem.orderId || docItem.id}
                          data-highlight-id={docItem.orderId || docItem.id}
                          data-comment-tab="sales_invoicing"
                          data-comment-module="sales"
                          ref={(el) => {
                            if (el && docItem.orderId && !cardRefs.current[docItem.orderId]) {
                              cardRefs.current[docItem.orderId] = el;
                            }
                          }}
                          className={`transition align-top ${
                            isVoided
                              ? 'bg-rose-50/35 opacity-80'
                              : isHighlighted
                                ? 'bg-indigo-50/60 ring-2 ring-inset ring-indigo-400'
                                : docNeedsRevision
                                  ? 'bg-amber-50/40 hover:bg-amber-50/70'
                                  : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* 1. Date (bold top) & Copyable Serial / UUID below, Doc Type & Tax Modes */}
                          <td
                            className={`py-3 px-3 whitespace-nowrap border-s-[4px] ${
                              isVoided
                                ? 'border-s-rose-400'
                                : isDN
                                  ? 'border-s-amber-400'
                                  : docItem.docType === DOC_TYPES.PL
                                    ? 'border-s-purple-500'
                                    : 'border-s-indigo-500'
                            }`}
                          >
                            <div className="flex flex-col gap-1 items-start">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-black text-xs text-slate-900">
                                  {docItem.invoiceDate || '—'}
                                </span>
                                {verNum > 1 && (
                                  <span
                                    title={isAr ? `الإصدار رقم ${verNum}` : `Version ${verNum}`}
                                    className="text-[10px] font-black px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300"
                                  >
                                    v{verNum}
                                  </span>
                                )}
                                {isVoided && (
                                  <span
                                    title={isAr ? 'مستند ملغى' : 'Voided document'}
                                    className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-black"
                                  >
                                    {isAr ? 'ملغى' : 'VOIDED'}
                                  </span>
                                )}
                              </div>

                              <CopyableCode
                                code={formattedSerial}
                                className="text-[11px] font-semibold text-slate-500"
                              />
                              {!isDN && docItem.etaUuid && (
                                <CopyableCode
                                  code={docItem.etaUuid}
                                  label={`${String(docItem.etaUuid).slice(0, 8)}…`}
                                  prefix="UUID:"
                                  title={isAr ? `نسخ UUID: ${docItem.etaUuid}` : `Copy ETA UUID: ${docItem.etaUuid}`}
                                />
                              )}

                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                <span
                                  title={isAr ? meta.titleAr : meta.titleEn}
                                  className={`px-2 py-0.2 rounded-md border text-[10px] font-black ${meta.chipClasses}`}
                                >
                                  {isAr ? meta.labelAr : meta.labelEn}
                                </span>
                                {docItem.sliceIndex && (
                                  <span
                                    title={isAr ? 'شريحة ضريبية مجزأة' : 'Split tax slice'}
                                    className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-900 border border-sky-200 font-mono text-[10px] font-black"
                                  >
                                    {isAr ? `شريحة ${docItem.sliceIndex}` : `Slice ${docItem.sliceIndex}`}
                                    {docItem.sliceTotal ? `/${docItem.sliceTotal}` : ''}
                                  </span>
                                )}
                                {docItem.cashSales && (
                                  <span
                                    title={isAr ? 'بيع نقدي' : 'Cash Sales'}
                                    className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-300 text-[10px] font-bold"
                                  >
                                    {isAr ? 'نقدي' : 'Cash'}
                                  </span>
                                )}
                                {docItem.isInternalTaxTransformation && (
                                  <span
                                    title={isAr ? 'تحويل ضريبي داخلي من إذن تسليم' : 'Internal tax transformation from DN'}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-black"
                                  >
                                    <ArrowRightLeft className="w-2.5 h-2.5" />
                                    <span>{isAr ? 'تحويل داخلي' : 'Int. Tax'}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 2. Client Profile (bold top) & Copyable Client Code / Source Order Link below */}
                          <td className="py-3 px-3 min-w-[200px] max-w-[300px]">
                            <div className="flex flex-col gap-1 items-start">
                              <button
                                type="button"
                                onClick={() =>
                                  setProfileModalTarget({
                                    client,
                                    clientId: docItem.clientId || parentOrder.clientId,
                                    focusBranchId: docItem.branchId || parentOrder.branchId,
                                    focusBranchName: docItem.branchName || parentOrder.branchName,
                                  })
                                }
                                title={isAr ? 'فتح ملف العميل' : 'Open client profile'}
                                className="inline-flex items-center gap-1.5 text-start group cursor-pointer max-w-full"
                              >
                                <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                <span className="font-black text-xs text-slate-900 group-hover:text-indigo-700 group-hover:underline truncate">
                                  {docItem.cashSales
                                    ? isAr
                                      ? `بيع نقدي (${client?.tradeNameAr || client?.name || docItem.clientName || '—'})`
                                      : `Cash Sales (${client?.tradeNameEn || client?.name || docItem.clientName || '—'})`
                                    : client?.tradeNameAr || client?.name || docItem.clientName || '—'}
                                </span>
                                {!docItem.cashSales && branchLabel && (
                                  <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                                    ({branchLabel})
                                  </span>
                                )}
                              </button>

                              <div className="flex flex-wrap items-center gap-2">
                                {(client?.code || client?.clientCode) && (
                                  <CopyableCode
                                    code={client.code || client.clientCode}
                                    prefix={isAr ? 'كود:' : 'ID:'}
                                  />
                                )}
                                <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 transition">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (typeof window !== 'undefined' && docItem.orderId) {
                                        window.location.hash = `#sales_orders?highlight=${encodeURIComponent(docItem.orderId)}`;
                                      }
                                    }}
                                    className="inline-flex items-center text-slate-500 hover:text-indigo-700 cursor-pointer"
                                    title={isAr ? 'فتح أمر البيع في تبويب أوامر البيع' : 'Open source Sales Order'}
                                    aria-label={isAr ? 'فتح أمر البيع' : 'Open Sales Order'}
                                  >
                                    <Hash className="w-2.5 h-2.5" />
                                  </button>
                                  <CopyableCode
                                    code={`SO-${docItem.orderNo || docItem.orderId}`}
                                    className="text-slate-600 hover:text-slate-900"
                                  />
                                </div>

                                {isDN && !isVoided && isDnAlreadyTaxTransformed && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveSubTab('tax_issued');
                                      setGlobalSearch(true);
                                      setPeriodPreset('all');
                                      setIssuedDateFrom('');
                                      setIssuedDateTo('');
                                      setHighlightedOrderId(docItem.orderId);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[10px] cursor-pointer"
                                    title={isAr ? 'تم التحويل إلى فاتورة ضريبية — اضغط للعرض' : 'Transformed to tax invoice — click to view'}
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>
                                      {isAr
                                        ? `محوّل ضريبياً (${orderTaxDocs.length || 1})`
                                        : `Taxed (${orderTaxDocs.length || 1})`}
                                    </span>
                                  </button>
                                )}
                              </div>

                              {isVoided && docItem.voidReason && (
                                <div
                                  title={docItem.voidReason}
                                  className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-2 py-0.5"
                                >
                                  <strong>{isAr ? 'السبب:' : 'Void:'}</strong> {docItem.voidReason}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 3. Dedicated Logistics & Quantities Chips Column */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1.5 items-start">
                              <InvoiceLogisticsChip
                                order={parentOrder}
                                vehicleObj={vehicleObj}
                                dispatchDoc={dispatchDoc}
                                poNumber={docItem.poNumber}
                                isAr={isAr}
                              />
                              <InvoiceQuantitiesChip
                                docItem={docItem}
                                parentOrder={parentOrder}
                                isAr={isAr}
                              />
                              {isDN && docItem.hideBonus && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  {isAr ? 'إخفاء البونص' : 'Bonus Hidden'}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 4. Tax Breakdown (Tax View Only) */}
                          {isTaxIssuedView && (
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="space-y-0.5 text-[11px]">
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-slate-500 font-semibold">
                                    {isAr ? 'الصافي:' : 'Net:'}
                                  </span>
                                  <span className="font-mono font-bold text-slate-900">
                                    {fmtMoney(breakdown.netTotal)}
                                  </span>
                                </div>
                                {breakdown.subtotal14 > 0 && breakdown.subtotal0 > 0 && (
                                  <div className="text-[10px] font-mono text-slate-400">
                                    14%: {fmtMoney(breakdown.subtotal14)} • 0%: {fmtMoney(breakdown.subtotal0)}
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-emerald-700 font-semibold">
                                    {isAr ? 'ق.م (14%):' : 'VAT:'}
                                  </span>
                                  <span className="font-mono font-bold text-emerald-800">
                                    {fmtMoney(breakdown.vatTotal)}
                                  </span>
                                </div>
                                {breakdown.whtTotal > 0 && (
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-amber-700 font-semibold">
                                      {isAr ? 'أ.ت.ص (1%):' : 'WHT:'}
                                    </span>
                                    <span className="font-mono font-bold text-amber-800">
                                      -{fmtMoney(breakdown.whtTotal)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </td>
                          )}

                          {/* 4. Grand Total */}
                          <td className="py-3 px-3 text-end whitespace-nowrap">
                            <div className="font-mono font-black text-sm text-indigo-950">
                              {fmtMoney(breakdown.grandTotal)}
                            </div>
                            <div className="text-[10px] font-bold text-slate-400">EGP</div>
                          </td>

                          {/* 5. Fulfillment, Print Status & Revision State */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1.5 items-start">
                              {renderFulfillmentPill(
                                resolveOrderEffectiveFulfillmentStatus(parentOrder, orders),
                                isAr
                              )}
                              {!isVoided && docItem.glPosted === true && (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-black"
                                  title={docItem.glEntryId || (isAr ? 'مرحّل للأستاذ العام' : 'Posted to General Ledger')}
                                >
                                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                                  <span>{isAr ? 'مرحّل' : 'GL Posted'}</span>
                                </span>
                              )}
                              {!isVoided && docItem.glSuppressedByTax === true && (
                                <span
                                  title={isAr ? 'مستبدل بقيد الفاتورة الضريبية في الأستاذ العام' : 'Superseded by tax invoice GL entry'}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold"
                                >
                                  <span>{isAr ? 'مستبدل ضريبياً' : 'GL Superseded'}</span>
                                </span>
                              )}
                              {!isVoided && !docItem.glSuppressedByTax && (docItem.paymentStatus || docItem.glPosted === true) && (
                                <PaymentStatusBadge
                                  paymentStatus={docItem.paymentStatus || 'unpaid'}
                                  paidAmount={docItem.paidAmount}
                                  remainingAmount={
                                    docItem.remainingAmount !== undefined
                                      ? docItem.remainingAmount
                                      : breakdown.grandTotal
                                  }
                                  totalAmount={breakdown.grandTotal}
                                  showUnpaid={docItem.glPosted === true}
                                  isAr={isAr}
                                />
                              )}
                              {printCnt === 0 ? (
                                <span
                                  title={isAr ? 'لم يُطبع المستند بعد' : 'Document not printed yet'}
                                  className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold"
                                >
                                  {isAr ? 'غير مطبوع' : 'Unprinted'}
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold"
                                  title={
                                    docItem.lastPrintedByName
                                      ? `${isAr ? 'آخر طباعة:' : 'Last printed:'} ${docItem.lastPrintedByName}`
                                      : isAr ? `طُبع ${printCnt} مرة` : `Printed ${printCnt} times`
                                  }
                                >
                                  <Printer className="w-2.5 h-2.5" />
                                  <span>{isAr ? `مطبوع (${printCnt})` : `Printed (${printCnt})`}</span>
                                </span>
                              )}
                              {docNeedsRevision && (
                                <span
                                  title={isAr ? 'تغيّرت بيانات الأمر — يحتاج إصدار مراجعة' : 'Order changed — needs revised version'}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  <span>{isAr ? 'مراجعة' : 'Revise'}</span>
                                </span>
                              )}
                              {!isDN && (
                                <EtaPdfBadgeButton
                                  docItem={docItem}
                                  isAr={isAr}
                                  currentUser={currentUser}
                                  size="xs"
                                />
                              )}
                            </div>
                          </td>

                          {/* Actions: Comment Icon beside 3-Dots Action Menu */}
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <RowCommentButton
                                docId={docItem.orderId || docItem.id}
                                docNumber={`SO-${docItem.orderNo || docItem.orderId}`}
                                tab="sales_invoicing"
                                module="sales"
                                subTab={activeSubTab}
                              />
                              <div className="relative inline-block" onMouseDown={(e) => e.stopPropagation()}>
                              {(() => {
                                const docKey = docItem.docId || docItem.id;
                                if (!actionMenuAnchorRefs.current[docKey]) {
                                  actionMenuAnchorRefs.current[docKey] = { current: null };
                                }
                                const anchorRefObj = actionMenuAnchorRefs.current[docKey];
                                const isMenuOpen = openActionMenuDocId === docKey;
                                return (
                                  <>
                                    <button
                                      ref={(el) => {
                                        anchorRefObj.current = el;
                                      }}
                                      data-popover-trigger="true"
                                      type="button"
                                      onClick={() =>
                                        setOpenActionMenuDocId((prev) =>
                                          prev === docKey ? null : docKey
                                        )
                                      }
                                      className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition cursor-pointer ${
                                        isMenuOpen
                                          ? 'bg-slate-900 text-white border-slate-900'
                                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                                      }`}
                                      title={isAr ? 'خيارات وإجراءات المستند' : 'Document Actions'}
                                    >
                                      <MoreVertical className="w-4 h-4" />
                                    </button>

                                    <AnchoredPortalPopover
                                      isOpen={isMenuOpen}
                                      anchorRef={anchorRefObj}
                                      preferredAlign="auto"
                                      preferredSide="top"
                                      dir={isAr ? 'rtl' : 'ltr'}
                                      zIndexClass="z-[95]"
                                    >
                                      <div className="w-52 max-w-[90vw] bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 text-xs text-start">
                                        {/* Group 1: View & Output */}
                                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                          {isAr ? 'العرض والإخراج' : 'Output'}
                                        </div>
                                        <button
                                          type="button"
                                          title={isAr ? 'معاينة المستند' : 'Preview document'}
                                          onClick={() => {
                                            setOpenActionMenuDocId(null);
                                            openSlotPreview({
                                              order: parentOrder,
                                              docType: docItem.docType,
                                              existingCommittedDoc: docItem,
                                              isRevisionMode: false,
                                            });
                                          }}
                                          className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                                        >
                                          <Eye className="w-3.5 h-3.5 text-slate-500" />
                                          <span>{isAr ? 'معاينة' : 'Preview'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          title={isAr ? 'طباعة المستند' : 'Print document'}
                                          onClick={() => {
                                            setOpenActionMenuDocId(null);
                                            handleQuickPrint(docItem);
                                          }}
                                          className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                                        >
                                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                                          <span>{isAr ? 'طباعة' : 'Print'}</span>
                                        </button>
                                        {!isDN && (docItem.etaPdfArchived || docItem.etaUuid) && (
                                          <button
                                            type="button"
                                            title={
                                              docItem.etaPdfArchived
                                                ? isAr
                                                  ? 'فتح PDF المحفوظ من بوابة ETA'
                                                  : 'Open saved ETA PDF'
                                                : isAr
                                                  ? 'حفظ PDF من بوابة ETA'
                                                  : 'Archive PDF from ETA portal'
                                            }
                                            onClick={() => {
                                              setOpenActionMenuDocId(null);
                                              openOrArchiveEtaPdf({
                                                db,
                                                functions,
                                                docItem,
                                                currentUser,
                                              });
                                            }}
                                            className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-emerald-800 hover:bg-emerald-50 font-bold cursor-pointer"
                                          >
                                            <FileCheck className="w-3.5 h-3.5 text-emerald-600" />
                                            <span>
                                              {docItem.etaPdfArchived
                                                ? isAr
                                                  ? 'فتح PDF'
                                                  : 'Open PDF'
                                                : isAr
                                                  ? 'حفظ PDF'
                                                  : 'Archive PDF'}
                                            </span>
                                          </button>
                                        )}

                                        {/* Group 2: Workflow, Revision (only when needed) & Audit */}
                                        <div className="my-1 border-t border-slate-100" />
                                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                          {isAr ? 'الإجراءات' : 'Workflow'}
                                        </div>

                                        {isDN && !isVoided && canIssueInvoice && parentOrder?.id && (
                                          <button
                                            type="button"
                                            title={
                                              isDnAlreadyTaxTransformed
                                                ? isAr
                                                  ? 'إدارة الشرائح الضريبية المحولة'
                                                  : 'Manage transformed tax slices'
                                                : isAr
                                                  ? 'تحويل إذن التسليم إلى فاتورة ضريبية'
                                                  : 'Transform delivery note to tax invoice'
                                            }
                                            onClick={() => {
                                              setOpenActionMenuDocId(null);
                                              setTransformModalOrder(parentOrder);
                                            }}
                                            className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-800 hover:bg-slate-50 font-bold cursor-pointer"
                                          >
                                            <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-600" />
                                            <span>
                                              {isDnAlreadyTaxTransformed
                                                ? isAr
                                                  ? 'الشرائح الضريبية'
                                                  : 'Tax Slices'
                                                : isAr
                                                  ? 'تحويل ضريبي'
                                                  : 'To Taxable'}
                                            </span>
                                          </button>
                                        )}

                                        {canEditSerialAndDate && (
                                          <button
                                            type="button"
                                            title={isAr ? 'تعديل المسلسل والتاريخ' : 'Edit serial number & invoice date'}
                                            onClick={() => {
                                              setOpenActionMenuDocId(null);
                                              openSlotPreview({
                                                order: parentOrder,
                                                docType: docItem.docType,
                                                existingCommittedDoc: docItem,
                                                isRevisionMode: false,
                                                editMetadataMode: true,
                                              });
                                            }}
                                            className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-indigo-800 hover:bg-indigo-50 font-bold cursor-pointer"
                                          >
                                            <Pencil className="w-3.5 h-3.5 text-indigo-600" />
                                            <span>{isAr ? 'تعديل المسلسل' : 'Edit Serial'}</span>
                                          </button>
                                        )}

                                        {!isVoided && docNeedsRevision && canIssueInvoice && parentOrder?.id && (
                                          <button
                                            type="button"
                                            title={
                                              isAr
                                                ? `إصدار مراجعة مطلوبة (v${Number(docItem.version || 1) + 1})`
                                                : `Issue required revision (v${Number(docItem.version || 1) + 1})`
                                            }
                                            onClick={() => {
                                              setOpenActionMenuDocId(null);
                                              openSlotPreview({
                                                order: parentOrder,
                                                docType: docItem.docType,
                                                existingCommittedDoc: docItem,
                                                isRevisionMode: true,
                                              });
                                            }}
                                            className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-amber-800 bg-amber-50/60 hover:bg-amber-100 font-bold cursor-pointer"
                                          >
                                            <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
                                            <span>
                                              {isAr
                                                ? `مراجعة (v${Number(docItem.version || 1) + 1})`
                                                : `Revise (v${Number(docItem.version || 1) + 1})`}
                                            </span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          title={isAr ? 'عرض سجل التدقيق الكامل' : 'View full audit trail'}
                                          onClick={() => {
                                            setOpenActionMenuDocId(null);
                                            setAuditModalDoc(docItem);
                                          }}
                                          className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                                        >
                                          <History className="w-3.5 h-3.5 text-slate-500" />
                                          <span>{isAr ? 'سجل التدقيق' : 'Audit Trail'}</span>
                                        </button>

                                        {/* Group 3: Void */}
                                        {!isVoided && canVoidInvoice && !etaLocked && (
                                          <>
                                            <div className="my-1 border-t border-slate-100" />
                                            <button
                                              type="button"
                                              title={isAr ? 'إلغاء المستند (Void)' : 'Void this document'}
                                              onClick={() => {
                                                setOpenActionMenuDocId(null);
                                                setVoidModalDoc(docItem);
                                                setVoidReason('');
                                                setVoidError('');
                                              }}
                                              className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer"
                                            >
                                              <Ban className="w-3.5 h-3.5" />
                                              <span>{isAr ? 'إلغاء المستند' : 'Void'}</span>
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    </AnchoredPortalPopover>
                                  </>
                                );
                              })()}
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUBTAB 1: PENDING ISSUANCE (STRICTLY ACTIONABLE ORDERS QUEUE)         */}
      {/* ===================================================================== */}
      {activeSubTab === 'pending' && (
        <div className="space-y-4">
          {/* Compact 1-Line Serial Progress Chips (Tax Sequence vs DN Sequence) */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              {
                key: 'tax',
                shortAr: 'ضريبي',
                shortEn: 'Tax',
                titleAr: 'متابعة تسلسل الفواتير الضريبية (طاووس + خاصة)',
                titleEn: 'Tax Sequence (Tawoos + PL)',
                audit: sequenceAudit.tax,
                seqTone: 'indigo',
              },
              {
                key: 'dn',
                shortAr: 'إذن تسليم',
                shortEn: 'DN',
                titleAr: 'متابعة تسلسل إذون التسليم (Delivery Notes)',
                titleEn: 'Delivery Notes Sequence',
                audit: sequenceAudit.dn,
                seqTone: 'amber',
              },
            ].map((seqCard) => {
              const isIndigo = seqCard.seqTone === 'indigo';
              const skippedNums = seqCard.audit.missingNumbers || [];
              const skippedGaps = seqCard.audit.gaps || [];
              const skippedTotal = Number(seqCard.audit.skippedCount || 0);
              const hasSkipped = skippedTotal > 0;
              const isPopoverOpen = historyPopover === `${seqCard.key}_gaps`;
              const formatNum = (n) =>
                seqCard.audit.prefix ? `${seqCard.audit.prefix}${n}` : String(n);
              const prevFormatted = seqCard.audit.maxSerial
                ? `#${formatNum(seqCard.audit.maxSerial)}`
                : '—';
              const nextFormatted = `#${seqCard.audit.suggestedNextSerialFormatted}`;
              const skippedGroups = hasSkipped
                ? formatSkippedSerialGroups({
                    missingNumbers: skippedNums,
                    gaps: skippedGaps,
                    prefix: seqCard.audit.prefix || '',
                    groupThreshold: 5,
                  })
                : [];

              return (
                <div key={seqCard.key} className="relative inline-flex items-center">
                  <div
                    title={isAr ? seqCard.titleAr : seqCard.titleEn}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border bg-white shadow-2xs text-xs whitespace-nowrap ${
                      hasSkipped
                        ? 'border-amber-300 ring-1 ring-amber-200/70'
                        : isIndigo
                          ? 'border-indigo-200'
                          : 'border-slate-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 font-black text-slate-700 text-[11px]">
                      {isIndigo ? (
                        <Receipt className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      ) : (
                        <FileCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      <span>{isAr ? seqCard.shortAr : seqCard.shortEn}</span>
                    </span>

                    <span className="h-3.5 w-px bg-slate-200 shrink-0" aria-hidden="true" />

                    <div className="inline-flex items-center gap-1.5 font-mono">
                      <span
                        dir="ltr"
                        className="text-[11px] font-semibold text-slate-400"
                        title={isAr ? 'آخر مسلسل صادر' : 'Previous issued serial'}
                      >
                        {prevFormatted}
                      </span>
                      <ArrowRight
                        className="w-3 h-3 text-slate-400 shrink-0 rtl:rotate-180"
                        aria-hidden="true"
                      />
                      <span
                        dir="ltr"
                        className={`text-xs font-black px-1.5 py-0.5 rounded-md ${
                          isIndigo
                            ? 'bg-indigo-50 text-indigo-800 border border-indigo-200/70'
                            : 'bg-amber-50 text-amber-900 border border-amber-200/70'
                        }`}
                        title={isAr ? 'المسلسل التالي المقترح' : 'Suggested next serial'}
                      >
                        {nextFormatted}
                      </span>
                    </div>

                    {hasSkipped && (
                      <button
                        type="button"
                        data-popover-trigger="true"
                        onClick={() =>
                          setHistoryPopover((p) =>
                            p === `${seqCard.key}_gaps` ? null : `${seqCard.key}_gaps`
                          )
                        }
                        aria-expanded={isPopoverOpen}
                        aria-label={
                          isAr
                            ? `عرض المسلسلات المتخطاة (${skippedTotal})`
                            : `Show skipped serials (${skippedTotal})`
                        }
                        title={
                          isAr
                            ? `${skippedTotal} مسلسل متخطى — اضغط للعرض`
                            : `${skippedTotal} skipped serials — click to view`
                        }
                        className={`relative inline-flex items-center justify-center w-6 h-6 rounded-full border transition cursor-pointer ${
                          isPopoverOpen
                            ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                            : 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300'
                        }`}
                      >
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-50 pointer-events-none" />
                        <AlertTriangle className="relative w-3.5 h-3.5 animate-pulse" />
                      </button>
                    )}
                  </div>

                  {isPopoverOpen && hasSkipped && (
                    <div
                      data-anchored-popover="true"
                      role="tooltip"
                      className="absolute top-full mt-2 start-0 z-50 w-72 sm:w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-slate-900 text-white border border-amber-400/40 shadow-2xl p-3 space-y-2.5 animate-in fade-in zoom-in-95 duration-150"
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-slate-700/80 pb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="p-1.5 rounded-lg bg-amber-500/20 text-amber-300 shrink-0">
                            <AlertTriangle className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-amber-200">
                              {isAr
                                ? `${skippedTotal} متخطى`
                                : `${skippedTotal} Skipped`}
                            </p>
                            <p
                              title={
                                isAr
                                  ? 'تم تجميع الأرقام المتتالية لسهولة العرض — اضغط على أي مسلسل لنسخه'
                                  : 'Sequential numbers grouped automatically — click any serial to copy'
                              }
                              className="text-[10px] text-slate-400"
                            >
                              {isAr ? 'اضغط للنسخ' : 'Click to copy'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setHistoryPopover(null)}
                          className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer shrink-0"
                          aria-label={isAr ? 'إغلاق' : 'Close'}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto pe-0.5">
                        {skippedGroups.map((entry) => {
                          const isCopied = copiedSkippedCode === entry.copyValue;
                          return (
                            <button
                              key={entry.key}
                              type="button"
                              onClick={() => {
                                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                  navigator.clipboard.writeText(entry.copyValue).catch(() => {});
                                }
                                setCopiedSkippedCode(entry.copyValue);
                                setTimeout(() => setCopiedSkippedCode(''), 1800);
                              }}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] font-bold transition cursor-pointer ${
                                isCopied
                                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-100'
                              }`}
                              title={isAr ? 'اضغط للنسخ' : 'Click to copy'}
                            >
                              <Copy className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                              <span dir="ltr">
                                {isCopied ? `${entry.label} ✓` : entry.label}
                              </span>
                              {entry.isRange && (
                                <span className="px-1.5 py-0.2 rounded-md bg-amber-500/20 text-amber-300 text-[10px] font-black">
                                  ×{entry.count}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Level-2 Sub-Subtabs (Actionable Pending Views) + Doc Type Mix Filter + Search */}
          <div>
            <FolderTabs
              size="sm"
              ariaLabel={isAr ? 'حالات بانتظار الإصدار' : 'Pending Issuance Sub-Views'}
              activeId={pendingStatusFilter}
              onChange={setPendingStatusFilter}
              tabs={PENDING_STATUS_FILTERS.map((st) => {
                const cnt = pendingStatusCounts[st.id] || 0;
                const isUrgentNeedsRev = st.id === 'needs_revision' && cnt >= 1;
                return {
                  id: st.id,
                  label: isAr ? st.labelAr : st.labelEn,
                  title: isAr ? st.titleAr : st.titleEn,
                  count: cnt,
                  badge: isUrgentNeedsRev ? (
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-80" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-600" />
                    </span>
                  ) : null,
                };
              })}
            />
            <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-3 relative z-10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Mix Both Document Types or Filter by Tax vs Delivery Notes */}
                <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px]">
                {[
                  {
                    id: 'all',
                    labelAr: 'الكل',
                    labelEn: 'All',
                    titleAr: 'الكل (ضريبية + إذون تسليم)',
                    titleEn: 'Mix tax invoices & delivery notes',
                    cnt: pendingStatusCounts.all,
                  },
                  {
                    id: 'tax_all',
                    labelAr: 'ضريبية',
                    labelEn: 'Taxable',
                    titleAr: 'الفواتير الضريبية فقط',
                    titleEn: 'Taxable invoices only',
                    cnt: pendingStatusCounts.taxCount,
                  },
                  {
                    id: DOC_TYPES.DELIVERY_NOTE,
                    labelAr: 'إذون تسليم',
                    labelEn: 'DNs',
                    titleAr: 'إذون التسليم فقط',
                    titleEn: 'Delivery notes only',
                    cnt: pendingStatusCounts.dnCount,
                  },
                ].map((dtOpt) => {
                  const active =
                    pendingDocTypeFilter === dtOpt.id ||
                    (dtOpt.id === 'tax_all' &&
                      (pendingDocTypeFilter === DOC_TYPES.TAWOOS ||
                        pendingDocTypeFilter === DOC_TYPES.PL));
                  return (
                    <button
                      key={dtOpt.id}
                      type="button"
                      title={isAr ? dtOpt.titleAr : dtOpt.titleEn}
                      onClick={() => setPendingDocTypeFilter(dtOpt.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-black transition cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                      }`}
                    >
                      <span>{isAr ? dtOpt.labelAr : dtOpt.labelEn}</span>
                      <span className="font-mono text-[10px] opacity-75">{dtOpt.cnt}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 ms-auto">
              <button
                type="button"
                onClick={() => setGlobalSearch((v) => !v)}
                title={isAr ? 'البحث في جميع الأوامر والتواريخ' : 'Search across all orders and dates'}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  globalSearch
                    ? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{isAr ? 'بحث شامل' : 'Global Search'}</span>
              </button>

              {canIssueInvoice && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBatchPlacerSeq('tax')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-black transition cursor-pointer"
                    title={
                      isAr
                        ? 'الوضع التسلسلي السريع للفواتير الضريبية الجاهزة'
                        : 'Quick Batch Serial Placer for Ready Tax Invoices'
                    }
                  >
                    <WandSparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>{isAr ? 'ضرائب سريع' : 'Quick Tax'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchPlacerSeq('dn')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-black transition cursor-pointer"
                    title={
                      isAr
                        ? 'الوضع التسلسلي السريع لإذون التسليم الجاهزة'
                        : 'Quick Batch Serial Placer for Ready Delivery Notes'
                    }
                  >
                    <WandSparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>{isAr ? 'إذون سريع' : 'Quick DN'}</span>
                  </button>
                </div>
              )}

              <FilterToggleButton
                isOpen={pendingFiltersExpanded}
                onClick={() => setPendingFiltersExpanded((v) => !v)}
                activeCount={[
                  searchTerm.trim() !== '',
                  Boolean(pendingDateFrom),
                  Boolean(pendingDateTo),
                  pendingVatModeFilter !== 'all',
                  pendingFulfillmentFilter !== 'all',
                  pendingInternalTaxFilter !== 'all',
                ].filter(Boolean).length}
                isAr={isAr}
              />

              {(highlightedOrderId || hasPendingHiddenFilters || pendingDocTypeFilter !== 'all' || searchTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setPendingDateFrom('');
                    setPendingDateTo('');
                    setPendingDocTypeFilter('all');
                    setPendingVatModeFilter('all');
                    setPendingFulfillmentFilter('all');
                    setPendingInternalTaxFilter('all');
                    setPendingStatusFilter('ready_to_invoice');
                    setGlobalSearch(false);
                    setHighlightedOrderId('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold cursor-pointer"
                  title={isAr ? 'إعادة ضبط جميع الفلاتر' : 'Reset all filters'}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{isAr ? 'ضبط' : 'Reset'}</span>
                </button>
              )}
            </div>

            {pendingFiltersExpanded && (
              <div className="pt-3 border-t border-slate-200 space-y-2.5 animate-in fade-in duration-150">
                <div className="relative w-full">
                  <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      isAr
                        ? 'بحث بالأمر، العميل، المسلسل، أو PO...'
                        : 'Search order, client, serial, PO...'
                    }
                    className="w-full ps-9 pe-8 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'من' : 'From'}
                  </label>
                  <input
                    type="date"
                    value={pendingDateFrom}
                    onChange={(e) => setPendingDateFrom(e.target.value)}
                    title={isAr ? 'من تاريخ' : 'Date from'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'إلى' : 'To'}
                  </label>
                  <input
                    type="date"
                    value={pendingDateTo}
                    onChange={(e) => setPendingDateTo(e.target.value)}
                    title={isAr ? 'إلى تاريخ' : 'Date to'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'الضريبة' : 'VAT Mode'}
                  </label>
                  <select
                    value={pendingVatModeFilter}
                    onChange={(e) => setPendingVatModeFilter(e.target.value)}
                    title={isAr ? 'المعاملة الضريبية' : 'VAT Mode'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All'}</option>
                    {VAT_MODES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {isAr ? v.labelAr : v.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'التنفيذ' : 'Fulfillment'}
                  </label>
                  <select
                    value={pendingFulfillmentFilter}
                    onChange={(e) => setPendingFulfillmentFilter(e.target.value)}
                    title={isAr ? 'حالة التنفيذ والشحن' : 'Fulfillment Status'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All'}</option>
                    <option value="not_pending">
                      {isAr ? 'قيد التنفيذ+' : 'Active+'}
                    </option>
                    {FULFILLMENT_STATUSES.map((fs) => (
                      <option key={fs.id} value={fs.id}>
                        {isAr ? fs.labelAr : fs.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'التصنيف الداخلي' : 'Tax Type'}
                  </label>
                  <select
                    value={pendingInternalTaxFilter}
                    onChange={(e) => setPendingInternalTaxFilter(e.target.value)}
                    title={isAr ? 'التصفية حسب التحويل الضريبي الداخلي' : 'Internal Tax Transformation Filter'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All'}</option>
                    <option value="internal_only">
                      {isAr ? 'داخلي فقط' : 'Internal Only'}
                    </option>
                    <option value="standard_only">
                      {isAr ? 'قياسي فقط' : 'Standard Only'}
                    </option>
                  </select>
                </div>
              </div>
              </div>
            )}
          </div>

          {/* Pending Issuance Order Cards */}
          {filteredPendingEntries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <HairlineEmptyState
                isAr={isAr}
                title={
                  isAr
                    ? 'لا توجد أوامر بانتظار الإصدار'
                    : 'No orders pending issuance'
                }
                actionLabel={
                  !globalSearch
                    ? isAr
                      ? 'بحث شامل'
                      : 'Global Search'
                    : ''
                }
                onAction={!globalSearch ? () => setGlobalSearch(true) : null}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {filteredPendingEntries.map(({ order, evaluation }) => {
                const client = clientsMap[order.clientId] || null;
                const branchObj =
                  (client?.branches || []).find(
                    (b) => (b.id || 'br_main') === order.branchId
                  ) || null;
                const branchLabel = resolveBranchDisplayName(
                  branchObj || order.branchName,
                  isAr
                );
                const orderSerial = resolveOrderSerial(order, orders);
                const loNum = Number(order.loadingOrderNumber || 0);
                const tripId =
                  order.fgWarehouseDispatchId ||
                  (loNum > 0
                    ? makeTripDispatchDocId(order.loadingDate || order.invoiceDate, loNum)
                    : '');
                const dispatchDoc = tripId ? truckDispatchesMap[tripId] : null;
                const vehicleObj =
                  vehiclesMap[order.assignedVehicleId || dispatchDoc?.vehicleId] || null;
                const isHighlighted = highlightedOrderId === order.id;

                const slotDocTypes = [];
                if (evaluation.needs.needsTawoos) slotDocTypes.push(DOC_TYPES.TAWOOS);
                if (evaluation.needs.needsPL) slotDocTypes.push(DOC_TYPES.PL);
                if (evaluation.needs.needsDN) slotDocTypes.push(DOC_TYPES.DELIVERY_NOTE);
                Object.keys(evaluation.activeDocsByType || {}).forEach((dt) => {
                  if (!slotDocTypes.includes(dt)) slotDocTypes.push(dt);
                });

                return (
                  <div
                    key={order.id}
                    id={`inv-order-card-${order.id}`}
                    data-comment-doc={order.id}
                    data-highlight-id={order.id}
                    data-comment-tab="sales_invoicing"
                    data-comment-module="sales"
                    ref={(el) => {
                      if (el) cardRefs.current[order.id] = el;
                    }}
                    className={`bg-white rounded-2xl border transition p-3.5 space-y-3 shadow-2xs ${
                      isHighlighted
                        ? 'border-indigo-500 ring-2 ring-indigo-500/30 shadow-md'
                        : evaluation.needsRevision
                          ? 'border-amber-400'
                          : 'border-slate-200'
                    }`}
                  >
                    {/* Header Row: Client & Date bold top, Copyable SO # / Client Code subtle below */}
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex flex-col gap-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setProfileModalTarget({
                                client,
                                clientId: order.clientId,
                                focusBranchId: order.branchId,
                                focusBranchName: order.branchName,
                              })
                            }
                            title={isAr ? 'فتح ملف العميل' : 'Open client profile'}
                            className="inline-flex items-center gap-1.5 text-start group cursor-pointer min-w-0"
                          >
                            <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span className="font-black text-xs text-slate-900 group-hover:text-indigo-700 group-hover:underline truncate">
                              {client?.tradeNameAr || client?.name || order.clientName || '—'}
                            </span>
                            {branchLabel && (
                              <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                                ({branchLabel})
                              </span>
                            )}
                          </button>
                          <span className="text-[11px] font-mono font-bold text-slate-500">
                            {order.invoiceDate || order.loadingDate || '—'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <CopyableCode
                            code={`SO-${orderSerial}`}
                            className="text-[11px] text-slate-500"
                          />
                          {(client?.code || client?.clientCode) && (
                            <CopyableCode
                              code={client.code || client.clientCode}
                              prefix={isAr ? 'كود:' : 'ID:'}
                            />
                          )}
                          {renderFulfillmentPill(resolveOrderEffectiveFulfillmentStatus(order, orders), isAr)}
                          {order.isSplitParent && order.invoiceSplitMode === 'merged_on_parent' && (
                            <span
                              title={
                                isAr
                                  ? `فاتورة موحدة لعدد ${order.splitTotal || order.splitChildren?.length || ''} شحنات`
                                  : `Merged invoice for ${order.splitTotal || order.splitChildren?.length || ''} trips`
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-900 border border-amber-300"
                            >
                              <span>
                                {isAr
                                  ? `موحدة (${order.splitTotal || order.splitChildren?.length || ''})`
                                  : `Merged (${order.splitTotal || order.splitChildren?.length || ''})`}
                              </span>
                            </span>
                          )}
                          {renderVatAbbrChip(order.vatMode, order.orderType, isAr)}
                          {isOrderInternallyTransformed(order) && (
                            <span
                              title={isAr ? 'تحويل ضريبي داخلي' : 'Internal Tax Transformation'}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-900 border border-indigo-300"
                            >
                              <ArrowRightLeft className="w-3 h-3" />
                              <span>{isAr ? 'تحويل داخلي' : 'Int. Tax'}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-xs text-slate-900">
                            {fmtMoney(order.grandTotal || 0)} EGP
                          </span>
                          <RowCommentButton
                            docId={order.id}
                            docNumber={`SO-${orderSerial}`}
                            tab="sales_invoicing"
                            module="sales"
                            subTab={activeSubTab}
                          />
                        </div>
                        <InvoiceLogisticsChip
                          order={order}
                          vehicleObj={vehicleObj}
                          dispatchDoc={dispatchDoc}
                          isAr={isAr}
                        />
                      </div>
                    </div>

                    {/* Needs Revision Banner */}
                    {evaluation.needsRevision && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 font-bold">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>
                            {isAr
                              ? 'تغيّرت بيانات الأمر بعد الإصدار — يُرجى إصدار مراجعة (v2+).'
                              : 'Order changed after invoicing — issue a revised version (v2+).'}
                          </span>
                        </div>
                        {canIssueInvoice && evaluation.revisionDocTypes?.[0] && (
                          <button
                            type="button"
                            onClick={() => {
                              const dt = evaluation.revisionDocTypes[0];
                              const docObj = evaluation.activeDocsByType?.[dt] || null;
                              openSlotPreview({
                                order,
                                docType: dt,
                                existingCommittedDoc: docObj,
                                isRevisionMode: true,
                              });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] cursor-pointer"
                            title={isAr ? 'معاينة وإصدار مراجعة جديدة' : 'Preview and issue revised version'}
                          >
                            {isAr ? 'إصدار مراجعة' : 'Revise'}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Document Slots */}
                    <div className="space-y-2">
                      {slotDocTypes
                        .flatMap((dt) => {
                          const committedList = (
                            evaluation.activeDocsListByType?.[dt] || []
                          )
                            .slice()
                            .sort(
                              (a, b) => Number(a.sliceIndex || 0) - Number(b.sliceIndex || 0)
                            );
                          if (committedList.length > 0) {
                            return committedList.map((committedDoc, slIdx) => ({
                              rowKey: `${dt}::${committedDoc.docId || committedDoc.id || slIdx}`,
                              dt,
                              committedDoc,
                              sliceCount: committedList.length,
                            }));
                          }
                          return [{ rowKey: `${dt}::draft`, dt, committedDoc: null, sliceCount: 0 }];
                        })
                        .map(({ rowKey, dt, committedDoc, sliceCount }) => {
                          const meta = DOC_BADGE_META[dt] || DOC_BADGE_META[DOC_TYPES.TAWOOS];
                          const draft = getSlotDraft(order, dt);
                          const hasTypedSerial = Boolean(String(draft.serialNo || '').trim());
                          const slotNeedsRev = evaluation.revisionDocTypes?.includes(dt);
                          const liveCheck = committedDoc || !hasTypedSerial
                            ? { allowed: true }
                            : isValidSplitLoadShare(
                                {
                                  docType: dt,
                                  serialNo: draft.serialNo,
                                  orderId: order.id,
                                  clientId: order.clientId,
                                  invoiceDate: draft.invoiceDate,
                                  isSplitLoad: draft.isSplitLoad,
                                },
                                activeInvoices
                              );
                          const skipCheck =
                            !committedDoc && hasTypedSerial && liveCheck.allowed
                              ? detectSerialSkipWarning({
                                  docType: dt,
                                  serialNo: draft.serialNo,
                                  activeDocs: activeInvoices,
                                  companyProfile,
                                })
                              : null;
                          const orderOrigInvoiceDate = String(order.invoiceDate || '').slice(0, 10);
                          const isOrderDateChanged =
                            !committedDoc &&
                            Boolean(draft.invoiceDate && draft.invoiceDate !== orderOrigInvoiceDate);

                          return (
                            <div
                              key={rowKey}
                              className={`p-2.5 rounded-xl border text-xs space-y-2 ${
                                slotNeedsRev
                                  ? 'bg-amber-50/70 border-amber-300'
                                  : committedDoc
                                    ? 'bg-emerald-50/40 border-emerald-200'
                                    : 'bg-slate-50/80 border-slate-200'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  title={isAr ? meta.titleAr : meta.titleEn}
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-black ${meta.chipClasses}`}
                                >
                                  {isAr ? meta.labelAr : meta.labelEn}
                                  {committedDoc?.sliceIndex && sliceCount > 1
                                    ? ` (${committedDoc.sliceIndex}/${committedDoc.sliceTotal || sliceCount})`
                                    : ''}
                                </span>

                                {committedDoc ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300">
                                      <Lock className="w-3 h-3 shrink-0" />
                                      <CopyableCode
                                        code={formatSerialWithPrefix(committedDoc.serialNo, dt, companyProfile)}
                                        className="text-emerald-900 hover:text-emerald-950 font-bold text-[11px]"
                                      />
                                      {Number(committedDoc.version || 1) > 1 && (
                                        <span className="font-mono font-black text-[10px]">
                                          v{committedDoc.version}
                                        </span>
                                      )}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openSlotPreview({
                                          order,
                                          docType: dt,
                                          existingCommittedDoc: committedDoc,
                                          isRevisionMode: false,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] cursor-pointer"
                                    >
                                      <Printer className="w-3 h-3" />
                                      <span>{isAr ? 'معاينة' : 'Preview'}</span>
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="text"
                                      dir="ltr"
                                      value={draft.serialNo}
                                      onChange={(e) =>
                                        updateSlotDraft(order.id, dt, {
                                          serialNo: e.target.value,
                                        })
                                      }
                                      placeholder={draft.serialPlaceholder}
                                      className={`w-44 sm:w-52 px-2.5 py-1 rounded-lg border font-mono font-black text-xs text-center placeholder:font-semibold placeholder:text-[11px] placeholder:text-slate-400 ${
                                        !liveCheck.allowed
                                          ? 'border-rose-400 bg-rose-50 text-rose-900'
                                          : skipCheck?.isSkipping
                                            ? 'border-amber-400 bg-amber-50 text-amber-950'
                                            : 'border-slate-300 bg-white text-slate-900'
                                      }`}
                                    />
                                    <input
                                      type="date"
                                      value={draft.invoiceDate}
                                      onChange={(e) =>
                                        updateSlotDraft(order.id, dt, {
                                          invoiceDate: e.target.value,
                                        })
                                      }
                                      className={`px-2 py-1 rounded-lg border font-mono text-[11px] ${
                                        isOrderDateChanged
                                          ? 'border-amber-400 bg-amber-50 text-amber-950 font-bold'
                                          : 'border-slate-300 bg-white text-slate-800'
                                      }`}
                                    />
                                    {canIssueInvoice && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openSlotPreview({
                                            order,
                                            docType: dt,
                                            existingCommittedDoc: null,
                                            isRevisionMode: false,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-black text-[11px] cursor-pointer shadow-2xs"
                                        title={isAr ? 'معاينة واعتماد المستند' : 'Preview & Commit document'}
                                      >
                                        <Eye className="w-3 h-3" />
                                        <span>{isAr ? 'اعتماد' : 'Commit'}</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              {!committedDoc && (!liveCheck.allowed || draft.isSplitLoad) && (
                                <div
                                  className={`flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border ${
                                    liveCheck.allowed
                                      ? 'bg-sky-50 border-sky-200 text-sky-900'
                                      : 'bg-rose-50 border-rose-200 text-rose-700'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5">
                                    {liveCheck.allowed ? (
                                      <Split className="w-3.5 h-3.5 shrink-0 text-sky-600" />
                                    ) : (
                                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span>{isAr ? liveCheck.reasonAr : liveCheck.reason}</span>
                                  </div>
                                  {(liveCheck.canShareAsSplitLoad || draft.isSplitLoad) && (
                                    <label className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-sky-300 text-sky-900 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={draft.isSplitLoad}
                                        onChange={(e) =>
                                          updateSlotDraft(order.id, dt, {
                                            isSplitLoad: e.target.checked,
                                          })
                                        }
                                        className="accent-sky-600"
                                      />
                                      <span>
                                        {liveCheck.conflictingDoc
                                          ? isAr
                                            ? `مشاركة المسلسل مع أمر #${liveCheck.conflictingDoc.orderNo || liveCheck.conflictingDoc.orderId}`
                                            : `Share serial with Order #${liveCheck.conflictingDoc.orderNo || liveCheck.conflictingDoc.orderId}`
                                          : isAr
                                            ? 'مشاركة المسلسل (تحميل مجزأ)'
                                            : 'Share serial (Split-Load)'}
                                      </span>
                                    </label>
                                  )}
                                </div>
                              )}

                              {!committedDoc && skipCheck?.isSkipping && (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border bg-amber-50 border-amber-300 text-amber-950">
                                  <div className="flex items-center gap-1.5">
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span>
                                      {isAr
                                        ? `تنبيه تخطي مسلسل: المسلسل #${draft.serialNo} يتخطى (${skipCheck.skippedRangeLabel}) قبل المتوقع #${skipCheck.expectedNextFormatted}.`
                                        : `Skipped Serial Alert: #${draft.serialNo} skips (${skipCheck.skippedRangeLabel}) ahead of expected #${skipCheck.expectedNextFormatted}.`}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSlotDraft(order.id, dt, {
                                        serialNo:
                                          skipCheck.expectedNextFormatted ||
                                          String(skipCheck.expectedNextSerial || ''),
                                      })
                                    }
                                    className="px-2 py-0.5 rounded bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 font-black cursor-pointer"
                                  >
                                    {isAr
                                      ? `استخدام #${skipCheck.expectedNextFormatted}`
                                      : `Use #${skipCheck.expectedNextFormatted}`}
                                  </button>
                                </div>
                              )}

                              {!committedDoc && skipCheck?.fillsExistingGap && (
                                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-900">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                  <span>
                                    {isAr
                                      ? `يملأ رقماً متخطى مسبقاً (#${draft.serialNo})`
                                      : `Fills previously skipped serial #${draft.serialNo}`}
                                  </span>
                                </div>
                              )}

                              {!committedDoc && isOrderDateChanged && (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border bg-amber-50 border-amber-300 text-amber-950">
                                  <div className="flex items-center gap-1.5">
                                    <Calendar className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span>
                                      {isAr
                                        ? `تنبيه: تغيير تاريخ الفاتورة إلى (${draft.invoiceDate}) سيعدّل تاريخ الفاتورة على أمر البيع الرئيسي أيضاً (كان ${orderOrigInvoiceDate || 'غير محدد'}).`
                                        : `Alert: Selecting ${draft.invoiceDate} will also update the Sales Order Invoice Date (was ${orderOrigInvoiceDate || 'unset'}).`}
                                    </span>
                                  </div>
                                  {orderOrigInvoiceDate && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateSlotDraft(order.id, dt, {
                                          invoiceDate: orderOrigInvoiceDate,
                                        })
                                      }
                                      className="px-2 py-0.5 rounded bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 font-black cursor-pointer"
                                    >
                                      {isAr ? `إرجاع (${orderOrigInvoiceDate})` : `Revert (${orderOrigInvoiceDate})`}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
      )}

      {/* ============================================================
          VIEW 4: ETA ALIGNMENT & SYNC (Pre-Prod / Production Push + Sync)
      ============================================================ */}
      {isEtaSyncView && (
        <EtaSyncSubtab
          invoices={invoices}
          etaPortalDocs={etaPortalDocs}
          companyProfile={companyProfile}
          clientsMap={clientsMap}
          productsMap={productsMap}
          ordersMap={ordersMap}
          evaluationByOrderId={evaluationByOrderId}
          canIssueInvoice={canIssueInvoice}
          canApproveAndSubmitEta={canApproveAndSubmitEta}
          currentUser={currentUser}
          searchTerm={searchTerm}
          onSearchTermChange={setSearchTerm}
          globalSearch={globalSearch}
          onToggleGlobalSearch={() => setGlobalSearch((v) => !v)}
          isAr={isAr}
          onOpenClientProfile={(target) => setProfileModalTarget(target)}
          onEditSerialDate={(docItem) => {
            const targetOrder = ordersMap[docItem.orderId];
            if (targetOrder) {
              openSlotPreview({
                order: targetOrder,
                docType: docItem.docType,
                existingCommittedDoc: docItem,
                isRevisionMode: false,
                editMetadataMode: true,
              });
            }
          }}
          onOpenPreview={(docItem) => {
            const targetOrder = ordersMap[docItem.orderId];
            if (targetOrder) {
              openSlotPreview({
                order: targetOrder,
                docType: docItem.docType,
                existingCommittedDoc: docItem,
                isRevisionMode: false,
              });
            }
          }}
        />
      )}
        </div>
      </div>

      {/* Internal Tax Transformation & <=25k Split/Partial Modal */}
      {transformModalOrder && (
        <InternalTaxTransformModal
          isOpen={Boolean(transformModalOrder)}
          onClose={() => setTransformModalOrder(null)}
          order={transformModalOrder}
          client={clientsMap[transformModalOrder.clientId] || null}
          productsMap={productsMap}
          allActiveDocs={activeInvoices}
          existingOrderDocs={invoicesByOrderId[transformModalOrder.id] || []}
          sequenceAudit={sequenceAudit}
          isAr={isAr}
          zIndexClass="z-[70]"
          onOpenSlicePreview={(sliceCfg) => {
            setPreviewContext({
              order: transformModalOrder,
              docType: sliceCfg.docType,
              serialNo: sliceCfg.serialNo,
              invoiceDate: sliceCfg.invoiceDate,
              isSplitLoad: false,
              existingCommittedDoc: null,
              isRevisionMode: false,
              internalTransformContext: sliceCfg,
            });
          }}
        />
      )}

      {/* Invoice Preview / Save Modal */}
      {previewContext && (
        <InvoicePreviewModal
          isOpen={Boolean(previewContext)}
          onClose={() => setPreviewContext(null)}
          order={previewContext.order}
          docType={previewContext.docType}
          serialNo={previewContext.serialNo}
          serialPlaceholder={previewContext.serialPlaceholder || ''}
          invoiceDate={previewContext.invoiceDate}
          isSplitLoad={previewContext.isSplitLoad}
          isRevisionMode={previewContext.isRevisionMode}
          editMetadataMode={Boolean(previewContext.editMetadataMode)}
          existingCommittedDoc={previewContext.existingCommittedDoc}
          internalTransformContext={previewContext.internalTransformContext || null}
          onRequestSplitTransform={(ord) => setTransformModalOrder(ord)}
          client={clientsMap[previewContext.order?.clientId] || null}
          productsMap={productsMap}
          allActiveDocs={activeInvoices}
          currentUser={currentUser}
          isAr={isAr}
          zIndexClass="z-[80]"
        />
      )}

      {/* Void Confirmation Modal */}
      {voidModalDoc && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[85] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isVoiding && setVoidModalDoc(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
            dir={isAr ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div
                className="flex items-center gap-2 text-rose-700 font-black text-sm"
                title={isAr ? 'إلغاء مستند فاتورة أو إذن تسليم' : 'Void invoice or delivery note document'}
              >
                <Ban className="w-5 h-5" />
                <span>{isAr ? 'إلغاء مستند' : 'Void Document'}</span>
              </div>
              <button
                type="button"
                disabled={isVoiding}
                onClick={() => setVoidModalDoc(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>{isAr ? 'المستند:' : 'Document:'}</strong>
                <CopyableCode
                  code={formatSerialWithPrefix(voidModalDoc.serialNo, voidModalDoc.docType, companyProfile)}
                  className="text-rose-900 hover:text-rose-950 font-bold text-xs"
                />
                <span className="font-mono font-bold text-[11px]">
                  (v{voidModalDoc.version || 1})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>{isAr ? 'الأمر:' : 'Order:'}</strong>
                <CopyableCode
                  code={`SO-${voidModalDoc.orderNo || voidModalDoc.orderId}`}
                  className="text-rose-900 hover:text-rose-950 font-bold text-xs"
                />
                <span className="text-rose-800">— {voidModalDoc.clientName}</span>
              </div>
            </div>

            <div>
              <label
                title={isAr ? 'إلزامي للتدقيق (3 أحرف على الأقل)' : 'Mandatory for audit trail (min 3 characters)'}
                className="block text-xs font-bold text-slate-700 mb-1"
              >
                {isAr ? 'سبب الإلغاء' : 'Void Reason'}
              </label>
              <textarea
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder={
                  isAr
                    ? 'مثال: خطأ في اختيار العميل أو تكرار الإدخال...'
                    : 'Reason for voiding document...'
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-800 focus:border-rose-400 focus:outline-none"
              />
            </div>

            {voidError && (
              <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg">
                {voidError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isVoiding}
                onClick={() => setVoidModalDoc(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isVoiding}
                onClick={handleConfirmVoid}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                {isVoiding ? (
                  <PeacockLoader size="xxs" inline variant="white" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isAr ? 'تأكيد الإلغاء' : 'Confirm Void'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Issued Document Audit Trail Modal */}
      {auditModalDoc && (
        <InvoiceAuditTrailModal
          isOpen={Boolean(auditModalDoc)}
          onClose={() => setAuditModalDoc(null)}
          docItem={auditModalDoc}
          order={ordersMap[auditModalDoc.orderId] || null}
          allInvoices={invoices}
          isAr={isAr}
          zIndexClass="z-[85]"
        />
      )}

      {/* Option B Quick Batch Serial Placer (Strict Tax vs DN Sequence Separation) */}
      {batchPlacerSeq && (
        <BatchSerialPlacerModal
          isOpen={Boolean(batchPlacerSeq)}
          onClose={() => setBatchPlacerSeq(null)}
          initialSeqType={batchPlacerSeq}
          actionableOrders={actionableOrders}
          allOrders={orders}
          activeInvoices={activeInvoices}
          companyProfile={companyProfile}
          clientsMap={clientsMap}
          existingSlotDrafts={slotDrafts}
          isAr={isAr}
          onApplyDrafts={(draftUpdates) => {
            setSlotDrafts((prev) => {
              const next = { ...prev };
              Object.entries(draftUpdates || {}).forEach(([k, val]) => {
                next[k] = { ...(next[k] || {}), ...val };
              });
              return next;
            });
          }}
        />
      )}

      {/* Shared Standardized Client Profile Modal */}
      {profileModalTarget && (
        <ClientProfileModal
          isOpen={Boolean(profileModalTarget)}
          onClose={() => setProfileModalTarget(null)}
          client={profileModalTarget.client}
          clientId={profileModalTarget.clientId}
          focusBranchId={profileModalTarget.focusBranchId}
          focusBranchName={profileModalTarget.focusBranchName}
          clients={clients}
          segments={segments}
          pricingStrategies={pricingStrategies}
          salesOrders={orders}
          isAr={isAr}
          zIndexClass="z-[75]"
        />
      )}
    </div>
  );
}

function ScorecardTile({ label, value, tone = 'slate', title = '' }) {
  const toneClasses = {
    slate: 'bg-slate-50 border-slate-200 text-slate-900',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    indigo: 'bg-indigo-50 border-indigo-200 text-indigo-950',
    blue: 'bg-sky-50 border-sky-200 text-sky-900',
  }[tone] || 'bg-slate-50 border-slate-200 text-slate-900';

  return (
    <div title={title || undefined} className={`rounded-xl border px-3 py-2 ${toneClasses}`}>
      <div className="text-[11px] font-bold opacity-80 truncate">{label}</div>
      <div className="font-mono font-black text-xs sm:text-sm mt-0.5 truncate">{value}</div>
    </div>
  );
}

function SequenceHistoryPopover({ isOpen, anchorRef, title, audit, isAr, onClose, onSelectDoc }) {
  return (
    <AnchoredPortalPopover
      isOpen={isOpen}
      anchorRef={anchorRef}
      preferredAlign="auto"
      preferredSide="bottom"
      dir={isAr ? 'rtl' : 'ltr'}
      zIndexClass="z-[95]"
    >
      <div className="w-[340px] max-w-[92vw] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
      <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <span className="text-xs font-black text-slate-800">{title}</span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-slate-400 hover:text-slate-800 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {audit.gaps?.length > 0 && (
        <div className="px-3 py-2 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 space-y-1">
          <div className="font-black flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span>
              {isAr
                ? 'فجوات تسلسل مرصودة (تنبيه غير معطّل):'
                : 'Detected Sequence Gaps (non-blocking):'}
            </span>
          </div>
          <div className="flex flex-wrap gap-1 font-mono">
            {audit.gaps.map((g, idx) => (
              <span
                key={idx}
                className="px-1.5 py-0.5 rounded bg-white border border-amber-300 font-bold text-[10px]"
              >
                {g.from === g.to ? `#${g.from}` : `#${g.from}–#${g.to}`}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
        {audit.recentHistory?.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-400 font-bold">
            {isAr
              ? 'لا توجد مستندات مصدرة في هذا التسلسل بعد'
              : 'No committed documents in this sequence yet'}
          </div>
        ) : (
          audit.recentHistory.map((docItem) => {
            const pfx = String(audit.prefix || '');
            const displaySerial =
              pfx && !String(docItem.serialNo || '').toLowerCase().startsWith(pfx.toLowerCase())
                ? `${pfx}${docItem.serialNo}`
                : docItem.serialNo;
            return (
              <div
                key={docItem.docId || docItem.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectDoc(docItem)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDoc(docItem);
                  }
                }}
                className="w-full px-3 py-2 text-start hover:bg-indigo-50/60 transition flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <CopyableCode
                      code={displaySerial}
                      className="text-xs font-bold text-slate-900"
                    />
                    {Number(docItem.version || 1) > 1 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800">
                        v{docItem.version}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-400">
                      {docItem.invoiceDate}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 truncate">
                    <CopyableCode
                      code={`SO-${docItem.orderNo || docItem.orderId}`}
                      className="text-slate-500"
                    />
                    <span className="truncate">{docItem.clientName || '—'}</span>
                  </div>
                </div>
                <Eye className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              </div>
            );
          })
        )}
      </div>
      </div>
    </AnchoredPortalPopover>
  );
}
