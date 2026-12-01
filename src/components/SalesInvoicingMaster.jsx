import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Receipt,
  Search,
  Filter,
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
  Database,
} from 'lucide-react';
import { db, functions } from '../firebase';
import { openOrArchiveEtaPdf } from '../utils/etaPdfArchiveClient';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import PeacockLoader from './PeacockLoader';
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
import { RowCommentButton } from './comments';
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
} from '../utils/salesInvoicingEngine';
import { ETA_ENVIRONMENTS, reconcileEtaAlignment } from '../utils/etaInvoicingEngine';

const PENDING_STATUS_FILTERS = [
  { id: 'ready_to_invoice', labelAr: 'جاهز للفوترة', labelEn: 'Ready to Invoice' },
  { id: 'pending', labelAr: 'غير مفوتر', labelEn: 'Uninvoiced' },
  { id: 'partial', labelAr: 'جزئي', labelEn: 'Partial' },
  { id: 'needs_revision', labelAr: 'يحتاج مراجعة', labelEn: 'Needs Revision' },
  { id: 'all', labelAr: 'الكل (يتطلب إجراء)', labelEn: 'All (Action Needed)' },
];

const DOC_BADGE_META = {
  [DOC_TYPES.TAWOOS]: {
    prefix: 'INV',
    labelAr: 'ضريبية (طاووس)',
    labelEn: 'Tax (Tawoos)',
    chipClasses: 'bg-blue-50 text-blue-900 border-blue-200',
  },
  [DOC_TYPES.PL]: {
    prefix: 'PL',
    labelAr: 'ضريبية (علامة خاصة)',
    labelEn: 'Tax (Private Label)',
    chipClasses: 'bg-purple-50 text-purple-900 border-purple-200',
  },
  [DOC_TYPES.DELIVERY_NOTE]: {
    prefix: 'DN',
    labelAr: 'إذن تسليم',
    labelEn: 'Delivery Note',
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
  const [activeSubTab, setActiveSubTab] = useState('tax_issued');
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

  // Pending Issuance View Filters (Collapsed by default)
  const [pendingStatusFilter, setPendingStatusFilter] = useState('ready_to_invoice');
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
  const taxSeqAnchorRef = useRef(null);
  const dnSeqAnchorRef = useRef(null);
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
  const [isBackfillingGl, setIsBackfillingGl] = useState(false);
  const [glBackfillNotice, setGlBackfillNotice] = useState('');

  const handleRunBackfillGl = async () => {
    if (!isGeneralAdmin || isBackfillingGl) return;
    const confirmed = window.confirm(
      isAr
        ? 'هل تريد ترحيل قيود المبيعات والمستحقات التاريخية لجميع الأوامر المُسلّمة التي لم تُرحّل بعد إلى الأستاذ العام؟'
        : 'Post GL revenue & receivable entries for all historical delivered orders that have not been posted yet?'
    );
    if (!confirmed) return;
    setIsBackfillingGl(true);
    setGlBackfillNotice('');
    try {
      const fn = httpsCallable(functions, 'salesBackfillDeliveredInvoicesGl');
      const res = await fn({ currentUser });
      const stats = res.data || {};
      setGlBackfillNotice(
        isAr
          ? `تمت المزامنة: فحص ${stats.scannedOrders || 0} أمر مُسلّم — ترحيل ${stats.postedCount || 0} قيداً جديداً${stats.suppressedCount ? ` — تسوية ${stats.suppressedCount} إذون` : ''}.`
          : `Backfill complete: scanned ${stats.scannedOrders || 0} delivered order(s) — posted ${stats.postedCount || 0} new GL entries.`
      );
    } catch (err) {
      setGlBackfillNotice(
        err?.message || (isAr ? 'تعذر تشغيل المزامنة التاريخية للأستاذ العام' : 'Failed to run GL backfill')
      );
    } finally {
      setIsBackfillingGl(false);
    }
  };

  useEffect(() => {
    if (!openActionMenuDocId && !historyPopover) return undefined;
    const handleOutside = (e) => {
      if (e?.target?.closest?.('[data-anchored-popover="true"]')) return;
      if (e?.target?.closest?.('[data-popover-trigger="true"]')) return;
      setOpenActionMenuDocId(null);
      if (historyPopover === 'tax' || historyPopover === 'dn') {
        setHistoryPopover(null);
      }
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
          label={isAr ? 'جاري تحميل الفواتير وإذون التسليم...' : 'Loading Sales Invoicing...'}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* 1. Top 3 Subtabs (Pending Issuance | Tax Documents Issued | DNs Issued) + Sequence Trackers */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 relative">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('pending')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
              activeSubTab === 'pending'
                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                : pendingStatusCounts.needs_revision >= 1
                  ? 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>{isAr ? 'بانتظار الإصدار' : 'Pending Issuance'}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeSubTab === 'pending'
                  ? 'bg-white/20 text-white'
                  : pendingStatusCounts.all > 0
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-slate-200 text-slate-800'
              }`}
            >
              {pendingStatusCounts.all}
            </span>
            {pendingStatusCounts.needs_revision >= 1 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse">
                <span>{pendingStatusCounts.needs_revision}</span>
                <span>{isAr ? 'مراجعة' : 'Revise'}</span>
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('tax_issued')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
              isTaxIssuedView
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>{isAr ? 'المستندات الضريبية الصادرة' : 'Tax Documents Issued'}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                isTaxIssuedView ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-800'
              }`}
            >
              {issuedSubCounts.tax}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('dn_issued')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
              isDnIssuedView
                ? 'bg-amber-700 text-white border-amber-800 shadow-xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <FileCheck className="w-4 h-4" />
            <span>{isAr ? 'إذون التسليم الصادرة' : 'DNs Issued'}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                isDnIssuedView ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
              }`}
            >
              {issuedSubCounts.dn}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('eta_sync')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
              isEtaSyncView
                ? 'bg-emerald-700 text-white border-emerald-800 shadow-xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Send className="w-4 h-4" />
            <span>{isAr ? 'توافق ومزامنة الضرائب (ETA)' : 'ETA Alignment & Sync'}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
                  ? isEtaSyncView
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-100 text-emerald-900'
                  : isEtaSyncView
                    ? 'bg-white/20 text-white'
                    : 'bg-sky-100 text-sky-900'
              }`}
            >
              {companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
                ? 'LIVE'
                : 'PRE-PROD'}
            </span>
            {etaAlignmentCounts.ready + etaAlignmentCounts.invalid > 0 && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isEtaSyncView
                    ? 'bg-white text-emerald-900'
                    : etaAlignmentCounts.invalid > 0
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-indigo-100 text-indigo-800'
                }`}
              >
                {etaAlignmentCounts.ready + etaAlignmentCounts.invalid}
              </span>
            )}
          </button>
        </div>

        {/* Sequence Health Trackers */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Tax Sequence Tracker Pill + History Popover */}
          <div className="relative">
            <button
              ref={taxSeqAnchorRef}
              data-popover-trigger="true"
              type="button"
              onClick={() => setHistoryPopover((p) => (p === 'tax' ? null : 'tax'))}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                historyPopover === 'tax'
                  ? 'bg-indigo-50 border-indigo-400 text-indigo-950 ring-2 ring-indigo-500/20'
                  : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
              }`}
            >
              <Receipt className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span>{isAr ? 'التسلسل الضريبي:' : 'Tax Seq:'}</span>
              <span className="font-mono font-black text-indigo-700">
                #{sequenceAudit.tax.maxSerial ? `${sequenceAudit.tax.prefix || ''}${sequenceAudit.tax.maxSerial}` : 0}
              </span>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-black">
                {isAr
                  ? `التالي #${sequenceAudit.tax.suggestedNextSerialFormatted}`
                  : `Next #${sequenceAudit.tax.suggestedNextSerialFormatted}`}
              </span>
              {sequenceAudit.tax.skippedCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black"
                  title={isAr ? 'أرقام متسلسلة متخطاة' : 'Skipped serial numbers'}
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>{sequenceAudit.tax.skippedCount}</span>
                </span>
              )}
              <History className="w-3.5 h-3.5 text-slate-400" />
            </button>

            <SequenceHistoryPopover
              isOpen={historyPopover === 'tax'}
              anchorRef={taxSeqAnchorRef}
              title={
                isAr
                  ? 'سجل آخر الفواتير الضريبية (طاووس + خاصة)'
                  : 'Recent Tax Invoices (Tawoos + PL)'
              }
              audit={sequenceAudit.tax}
              isAr={isAr}
              onClose={() => setHistoryPopover(null)}
              onSelectDoc={(docItem) => {
                const targetOrder = ordersMap[docItem.orderId];
                setHistoryPopover(null);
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
          </div>

          {/* Delivery Note Sequence Tracker Pill + History Popover */}
          <div className="relative">
            <button
              ref={dnSeqAnchorRef}
              data-popover-trigger="true"
              type="button"
              onClick={() => setHistoryPopover((p) => (p === 'dn' ? null : 'dn'))}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                historyPopover === 'dn'
                  ? 'bg-amber-50 border-amber-400 text-amber-950 ring-2 ring-amber-500/20'
                  : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
              }`}
            >
              <FileCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>{isAr ? 'تسلسل الإذون:' : 'DN Seq:'}</span>
              <span className="font-mono font-black text-amber-800">
                #{sequenceAudit.dn.maxSerial ? `${sequenceAudit.dn.prefix || ''}${sequenceAudit.dn.maxSerial}` : 0}
              </span>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-black">
                {isAr
                  ? `التالي #${sequenceAudit.dn.suggestedNextSerialFormatted}`
                  : `Next #${sequenceAudit.dn.suggestedNextSerialFormatted}`}
              </span>
              {sequenceAudit.dn.skippedCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black"
                  title={isAr ? 'أرقام متسلسلة متخطاة' : 'Skipped serial numbers'}
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>{sequenceAudit.dn.skippedCount}</span>
                </span>
              )}
              <History className="w-3.5 h-3.5 text-slate-400" />
            </button>

            <SequenceHistoryPopover
              isOpen={historyPopover === 'dn'}
              anchorRef={dnSeqAnchorRef}
              title={
                isAr
                  ? 'سجل آخر إذون التسليم (Delivery Notes)'
                  : 'Recent Delivery Notes'
              }
              audit={sequenceAudit.dn}
              isAr={isAr}
              onClose={() => setHistoryPopover(null)}
              onSelectDoc={(docItem) => {
                const targetOrder = ordersMap[docItem.orderId];
                setHistoryPopover(null);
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
          </div>

          {isGeneralAdmin && (
            <button
              type="button"
              onClick={handleRunBackfillGl}
              disabled={isBackfillingGl}
              title={
                isAr
                  ? 'ترحيل القيود التاريخية للفواتير المُسلّمة إلى الأستاذ العام (إدارة عامة فقط)'
                  : 'Backfill delivered invoices to GL (General Admin only)'
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-black transition cursor-pointer disabled:opacity-50"
            >
              <Database className={`w-3.5 h-3.5 text-indigo-600 ${isBackfillingGl ? 'animate-spin' : ''}`} />
              <span>
                {isBackfillingGl
                  ? (isAr ? 'جاري الترحيل...' : 'Backfilling GL...')
                  : (isAr ? 'ترحيل قيود المُسلّم التاريخي' : 'Backfill Delivered GL')}
              </span>
            </button>
          )}
        </div>
      </div>

      {glBackfillNotice && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl px-4 py-2.5 text-xs font-bold text-indigo-900 flex items-center justify-between gap-2">
          <span>{glBackfillNotice}</span>
          <button
            type="button"
            onClick={() => setGlBackfillNotice('')}
            className="p-1 rounded-lg hover:bg-indigo-100 text-indigo-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-950 border border-indigo-200 text-xs font-black">
                    <Receipt className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{isAr ? 'الفواتير الضريبية الصادرة (طاووس / خاصة)' : 'Tax Documents Issued (Tawoos / PL)'}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-950 border border-amber-200 text-xs font-black">
                    <FileCheck className="w-3.5 h-3.5 text-amber-600" />
                    <span>{isAr ? 'إذون التسليم الصادرة' : 'Delivery Notes Issued'}</span>
                  </span>
                )}
              </div>

              {/* Search + Global Search + Collapsed Filter Bar Toggler */}
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      isAr
                        ? 'بحث بمسلسل المستند، رقم الأمر، العميل، أو PO...'
                        : 'Search serial #, order #, client, PO...'
                    }
                    className="w-full ps-9 pe-8 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-indigo-400 focus:outline-none"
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

                {/* Filter Bar Toggler (Period selectors + Scorecards hidden inside until toggled) */}
                <button
                  type="button"
                  onClick={() => setIssuedFiltersExpanded((v) => !v)}
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    issuedFiltersExpanded || hasIssuedSecondaryFilters
                      ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                  title={
                    isAr
                      ? 'إظهار الفلاتر والفترة الشهرية وبطاقات الإجماليات'
                      : 'Toggle Filters, Month Presets & Tax Scorecards'
                  }
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>{isAr ? 'الفلاتر والإجماليات' : 'Filters & Totals'}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                      issuedFiltersExpanded || hasIssuedSecondaryFilters
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {periodPreset === 'current_month'
                      ? currentMonthRange.monthKey
                      : periodPreset === 'prev_month'
                        ? prevMonthRange.monthKey
                        : periodPreset === 'all'
                          ? isAr
                            ? 'الكل'
                            : 'All'
                          : isAr
                            ? 'مخصص'
                            : 'Custom'}
                  </span>
                </button>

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
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* EXPANDED FILTER BAR (Period Presets + Secondary Filters + Financial Scorecards) */}
            {issuedFiltersExpanded && (
              <div className="pt-3 border-t border-slate-200 space-y-3">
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
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'current_month'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr
                        ? `الشهر الحالي (${currentMonthRange.monthKey})`
                        : `Current Month (${currentMonthRange.monthKey})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPeriodPreset('prev_month')}
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'prev_month'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr
                        ? `الشهر السابق (${prevMonthRange.monthKey})`
                        : `Previous Month (${prevMonthRange.monthKey})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPeriodPreset('all')}
                      className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                        periodPreset === 'all'
                          ? 'bg-indigo-600 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {isAr ? 'كل الفترات' : 'All Dates'}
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
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                      >
                        <option value="all">
                          {isAr ? 'النوع الضريبي: الكل (طاووس + خاصة)' : 'Tax Brand: All (Tawoos + PL)'}
                        </option>
                        <option value={DOC_TYPES.TAWOOS}>
                          {isAr ? 'طاووس فقط (INV)' : 'Tawoos Only (INV)'}
                        </option>
                        <option value={DOC_TYPES.PL}>
                          {isAr ? 'علامة خاصة فقط (PL)' : 'Private Label Only (PL)'}
                        </option>
                      </select>

                      <select
                        value={issuedTaxClassFilter}
                        onChange={(e) => setIssuedTaxClassFilter(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                      >
                        <option value="all">
                          {isAr ? 'التصنيف الضريبي: الكل' : 'Tax Classification: All'}
                        </option>
                        <option value="named_standard">
                          {isAr ? 'عميل ببطاقة ضريبية (عادي)' : 'Named Tax Buyer (Standard)'}
                        </option>
                        <option value="cash_or_internal">
                          {isAr ? 'بيع نقدي / تحويل ضريبي داخلي' : 'Cash Sales / Internal Tax'}
                        </option>
                      </select>
                    </>
                  )}

                  <select
                    value={issuedFulfillmentFilter}
                    onChange={(e) => setIssuedFulfillmentFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                  >
                    <option value="all">
                      {isAr ? 'حالة التنفيذ: الكل' : 'Fulfillment: All Statuses'}
                    </option>
                    <option value="not_pending">
                      {isAr ? 'غير معلق (جاري التجهيز فأعلى)' : 'Active (Exclude Pending)'}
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
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold bg-slate-50"
                  >
                    <option value="all">
                      {isAr ? 'الطباعة: الكل' : 'Print Status: All'}
                    </option>
                    <option value="not_printed">
                      {isAr ? 'لم يُطبع بعد' : 'Not Printed Yet'}
                    </option>
                    <option value="printed">
                      {isAr ? 'تمت الطباعة' : 'Printed'}
                    </option>
                  </select>

                  <label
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
                    <span>{isAr ? 'يحتاج مراجعة فقط' : 'Needs Revision Only'}</span>
                  </label>

                  <label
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
                    <span>{isAr ? 'عرض الملغاة (Voided)' : 'Include Voided'}</span>
                  </label>
                </div>

                {/* Row 3: Financial Scorecards inside the Filter Bar */}
                {isTaxIssuedView ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
                    <ScorecardTile
                      label={isAr ? 'صافي 14%' : 'Sub-total (14%)'}
                      value={`${fmtMoney(taxScorecards.subtotal14)} EGP`}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'صافي معفى 0%' : 'Sub-total (0%)'}
                      value={`${fmtMoney(taxScorecards.subtotal0)} EGP`}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'ضريبة القيمة المضافة' : 'VAT (+14%)'}
                      value={`${fmtMoney(taxScorecards.vatTotal)} EGP`}
                      tone="emerald"
                    />
                    <ScorecardTile
                      label={isAr ? 'خصم أ.ت.ص (1%)' : 'WHT (-1%)'}
                      value={`${fmtMoney(taxScorecards.whtTotal)} EGP`}
                      tone="amber"
                    />
                    <ScorecardTile
                      label={isAr ? 'الإجمالي النهائي' : 'Total'}
                      value={`${fmtMoney(taxScorecards.grandTotal)} EGP`}
                      tone="indigo"
                    />
                    <ScorecardTile
                      label={isAr ? 'عدد الفواتير الضريبية' : 'Taxable Invoices'}
                      value={String(taxScorecards.taxableCount)}
                      tone="blue"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <ScorecardTile
                      label={isAr ? 'عدد إذون التسليم' : 'Delivery Notes Count'}
                      value={String(dnScorecards.count)}
                      tone="amber"
                    />
                    <ScorecardTile
                      label={isAr ? 'إجمالي الكراتين' : 'Total Cartons'}
                      value={dnScorecards.totalCartons.toLocaleString()}
                      tone="slate"
                    />
                    <ScorecardTile
                      label={isAr ? 'إجمالي قيمة الإذون' : 'Total DN Value'}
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
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <Receipt className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-black text-slate-700">
                {isTaxIssuedView
                  ? isAr
                    ? 'لا توجد فواتير ضريبية مصدرة في النطاق المحدد'
                    : 'No issued tax invoices match the current filters'
                  : isAr
                    ? 'لا توجد إذون تسليم مصدرة في النطاق المحدد'
                    : 'No issued delivery notes match the current filters'}
              </div>
              {pendingStatusCounts.ready_to_invoice > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveSubTab('pending')}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer shadow-xs"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>
                    {isAr
                      ? `عرض ${pendingStatusCounts.ready_to_invoice} أمر جاهز للإصدار`
                      : `View ${pendingStatusCounts.ready_to_invoice} Order(s) Ready to Invoice`}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black text-[11px]">
                      <th className="py-2.5 px-3 text-start whitespace-nowrap">
                        {isAr ? 'المسلسل والنوع' : 'Serial & Type'}
                      </th>
                      <th className="py-2.5 px-3 text-start whitespace-nowrap">
                        {isAr ? 'العميل والأمر' : 'Client & Order'}
                      </th>
                      <th className="py-2.5 px-3 text-start whitespace-nowrap">
                        {isAr ? 'اللوجستيات والكميات' : 'Logistics & Cases'}
                      </th>
                      {isTaxIssuedView && (
                        <th className="py-2.5 px-3 text-start whitespace-nowrap">
                          {isAr ? 'الصافي والضرائب' : 'Tax Breakdown'}
                        </th>
                      )}
                      <th className="py-2.5 px-3 text-end whitespace-nowrap">
                        {isAr ? 'الإجمالي (ج.م)' : 'Total (EGP)'}
                      </th>
                      <th className="py-2.5 px-3 text-start whitespace-nowrap">
                        {isAr ? 'الحالة والطباعة' : 'Status & Print'}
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
                          {/* 1. Serial, Date, Doc Type & Tax Modes */}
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
                                <span className="font-mono font-black text-sm text-slate-900">
                                  #{formattedSerial}
                                </span>
                                {verNum > 1 && (
                                  <span className="text-[10px] font-black px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                    v{verNum}
                                  </span>
                                )}
                                {isVoided && (
                                  <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[9.5px] font-black">
                                    VOIDED
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className={`px-2 py-0.2 rounded-md border text-[10px] font-black ${meta.chipClasses}`}
                                >
                                  {isAr ? meta.labelAr : meta.labelEn}
                                </span>
                                {docItem.sliceIndex && (
                                  <span className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-900 border border-sky-200 font-mono text-[10px] font-black">
                                    {isAr ? `شريحة ${docItem.sliceIndex}` : `Slice ${docItem.sliceIndex}`}
                                    {docItem.sliceTotal ? `/${docItem.sliceTotal}` : ''}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                <span className="font-mono font-bold text-slate-500">
                                  {docItem.invoiceDate}
                                </span>
                                {docItem.cashSales && (
                                  <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-300 text-[9.5px] font-bold">
                                    {isAr ? 'نقدي' : 'Cash'}
                                  </span>
                                )}
                                {docItem.isInternalTaxTransformation && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-900 border border-indigo-300 text-[9.5px] font-black">
                                    <ArrowRightLeft className="w-2.5 h-2.5" />
                                    <span>{isAr ? 'تحويل داخلي' : 'Int. Tax'}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 2. Client Profile & Source Order Link */}
                          <td className="py-3 px-3 min-w-[200px] max-w-[300px]">
                            <div className="flex flex-col gap-1.5 items-start">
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
                                  <span className="text-[10.5px] font-semibold text-slate-500 shrink-0">
                                    ({branchLabel})
                                  </span>
                                )}
                              </button>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (typeof window !== 'undefined' && docItem.orderId) {
                                      window.location.hash = `#sales_orders?highlight=${encodeURIComponent(docItem.orderId)}`;
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono font-bold text-[10.5px] cursor-pointer"
                                  title={isAr ? 'فتح أمر البيع في تبويب أوامر البيع' : 'Open source Sales Order'}
                                >
                                  <Hash className="w-2.5 h-2.5" />
                                  <span>SO-{docItem.orderNo || docItem.orderId}</span>
                                </button>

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
                                    title={isAr ? 'عرض الفاتورة الضريبية المحولة' : 'View Transformed Tax Invoices'}
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>
                                      {isAr
                                        ? `تم التحويل ضريبياً (${orderTaxDocs.length || 1})`
                                        : `Tax Transformed (${orderTaxDocs.length || 1})`}
                                    </span>
                                  </button>
                                )}
                              </div>

                              {isVoided && docItem.voidReason && (
                                <div className="text-[10.5px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-2 py-0.5">
                                  <strong>{isAr ? 'سبب الإلغاء:' : 'Void:'}</strong> {docItem.voidReason}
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
                                  <div className="text-[9.5px] font-mono text-slate-400">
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
                            <div className="text-[9.5px] font-bold text-slate-400">EGP</div>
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
                                  title={docItem.glEntryId || 'JE-SINV'}
                                >
                                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                                  <span>{isAr ? 'مرحّل للأستاذ ✓' : 'GL ✓'}</span>
                                </span>
                              )}
                              {!isVoided && docItem.glSuppressedByTax === true && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                                  <span>{isAr ? 'مُستبدل بضريبية (GL)' : 'GL Superseded'}</span>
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
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">
                                  {isAr ? 'لم يُطبع' : 'Not Printed'}
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold"
                                  title={
                                    docItem.lastPrintedByName
                                      ? `${isAr ? 'آخر طباعة:' : 'Last printed:'} ${docItem.lastPrintedByName}`
                                      : ''
                                  }
                                >
                                  <Printer className="w-2.5 h-2.5" />
                                  <span>{isAr ? `طُبع (${printCnt})` : `Printed (${printCnt})`}</span>
                                </span>
                              )}
                              {docNeedsRevision && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse">
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  <span>{isAr ? 'يحتاج مراجعة' : 'Needs Revision'}</span>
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
                                tab="sales_orders"
                                module="sales"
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
                                      <div className="w-56 max-w-[90vw] bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 text-xs text-start">
                                        {/* Group 1: View & Output */}
                                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                          {isAr ? 'المعاينة والإخراج' : 'Document & Output'}
                                        </div>
                                        <button
                                          type="button"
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
                                          <span>{isAr ? 'معاينة المستند' : 'Preview Document'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionMenuDocId(null);
                                            handleQuickPrint(docItem);
                                          }}
                                          className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                                        >
                                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                                          <span>{isAr ? 'طباعة المستند' : 'Print Document'}</span>
                                        </button>
                                        {!isDN && (docItem.etaPdfArchived || docItem.etaUuid) && (
                                          <button
                                            type="button"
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
                                                  ? 'فتح ETA PDF المحفوظ ✓'
                                                  : 'Open Saved ETA PDF ✓'
                                                : isAr
                                                  ? 'حفظ PDF من بوابة ETA'
                                                  : 'Archive ETA PDF'}
                                            </span>
                                          </button>
                                        )}

                                        {/* Group 2: Workflow, Revision (only when needed) & Audit */}
                                        <div className="my-1 border-t border-slate-100" />
                                        <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                                          {isAr ? 'الإجراءات والتدقيق' : 'Workflow & Audit'}
                                        </div>

                                        {isDN && !isVoided && canIssueInvoice && parentOrder?.id && (
                                          <button
                                            type="button"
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
                                                  ? 'إدارة الشرائح الضريبية'
                                                  : 'Manage Tax Slices'
                                                : isAr
                                                  ? 'تحويل إلى فاتورة ضريبية'
                                                  : 'Transform to Taxable'}
                                            </span>
                                          </button>
                                        )}

                                        {canEditSerialAndDate && (
                                          <button
                                            type="button"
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
                                            <span>{isAr ? 'تعديل المسلسل والتاريخ' : 'Edit Serial & Date'}</span>
                                          </button>
                                        )}

                                        {!isVoided && docNeedsRevision && canIssueInvoice && parentOrder?.id && (
                                          <button
                                            type="button"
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
                                                ? `إصدار مراجعة مطلوبة (v${Number(docItem.version || 1) + 1})`
                                                : `Revise Document (v${Number(docItem.version || 1) + 1})`}
                                            </span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionMenuDocId(null);
                                            setAuditModalDoc(docItem);
                                          }}
                                          className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                                        >
                                          <History className="w-3.5 h-3.5 text-slate-500" />
                                          <span>{isAr ? 'سجل التدقيق الكامل' : 'Audit Trail'}</span>
                                        </button>

                                        {/* Group 3: Void */}
                                        {!isVoided && canVoidInvoice && !etaLocked && (
                                          <>
                                            <div className="my-1 border-t border-slate-100" />
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenActionMenuDocId(null);
                                                setVoidModalDoc(docItem);
                                                setVoidReason('');
                                                setVoidError('');
                                              }}
                                              className="w-full px-3 py-1.5 text-start flex items-center gap-2 text-rose-600 hover:bg-rose-50 font-semibold cursor-pointer"
                                            >
                                              <Ban className="w-3.5 h-3.5" />
                                              <span>{isAr ? 'إلغاء المستند (Void)' : 'Void Document'}</span>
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
          {/* Serial Progress & Skipped Serials Scorecards (Tax Sequence vs DN Sequence) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              {
                key: 'tax',
                titleAr: 'متابعة تسلسل الفواتير الضريبية (طاووس + خاصة)',
                titleEn: 'Tax Sequence Progress & Skipped Serials',
                audit: sequenceAudit.tax,
                seqTone: 'indigo',
                targetFilter: 'tax_all',
              },
              {
                key: 'dn',
                titleAr: 'متابعة تسلسل إذون التسليم (Delivery Notes)',
                titleEn: 'DN Sequence Progress & Skipped Serials',
                audit: sequenceAudit.dn,
                seqTone: 'amber',
                targetFilter: DOC_TYPES.DELIVERY_NOTE,
              },
            ].map((seqCard) => {
              const isIndigo = seqCard.seqTone === 'indigo';
              const skippedNums = seqCard.audit.missingNumbers || [];
              const hasSkipped = Number(seqCard.audit.skippedCount || 0) > 0;
              const isPopoverOpen = historyPopover === `${seqCard.key}_gaps`;
              const formatNum = (n) =>
                seqCard.audit.prefix ? `${seqCard.audit.prefix}${n}` : String(n);

              return (
                <div
                  key={seqCard.key}
                  className={`relative rounded-2xl border p-3 bg-white shadow-2xs space-y-2 ${
                    hasSkipped
                      ? 'border-amber-300 ring-1 ring-amber-200/60'
                      : isIndigo
                        ? 'border-indigo-200'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                      {isIndigo ? (
                        <Receipt className="w-4 h-4 text-indigo-600" />
                      ) : (
                        <FileCheck className="w-4 h-4 text-amber-600" />
                      )}
                      <span>{isAr ? seqCard.titleAr : seqCard.titleEn}</span>
                    </div>

                    {hasSkipped ? (
                      <button
                        type="button"
                        onClick={() =>
                          setHistoryPopover((p) =>
                            p === `${seqCard.key}_gaps` ? null : `${seqCard.key}_gaps`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[11px] font-black cursor-pointer animate-pulse"
                      >
                        <AlertTriangle className="w-3 h-3 text-amber-700" />
                        <span>
                          {isAr
                            ? `${seqCard.audit.skippedCount} مسلسل متخطى`
                            : `${seqCard.audit.skippedCount} Skipped`}
                        </span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{isAr ? 'تسلسل منتظم' : 'No Skips'}</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-[11px]">
                    <div className="bg-slate-50 rounded-xl border border-slate-200/80 px-2.5 py-1.5">
                      <div className="text-[10px] font-bold text-slate-500">
                        {isAr ? 'بداية التسلسل' : 'Start #'}
                      </div>
                      <div className="font-mono font-black text-slate-900 truncate">
                        #{formatNum(seqCard.audit.startingSerial)}
                      </div>
                    </div>

                    <div className="bg-slate-50 rounded-xl border border-slate-200/80 px-2.5 py-1.5">
                      <div className="text-[10px] font-bold text-slate-500">
                        {isAr ? 'آخر صادر' : 'Last Issued'}
                      </div>
                      <div className="font-mono font-black text-slate-900 truncate">
                        {seqCard.audit.maxSerial ? `#${formatNum(seqCard.audit.maxSerial)}` : '—'}
                      </div>
                    </div>

                    <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 px-2.5 py-1.5">
                      <div className="text-[10px] font-bold text-emerald-700">
                        {isAr ? 'التالي المقترح' : 'Next #'}
                      </div>
                      <div className="font-mono font-black text-emerald-900 truncate">
                        #{seqCard.audit.suggestedNextSerialFormatted}
                      </div>
                    </div>

                    <div className="bg-slate-50 rounded-xl border border-slate-200/80 px-2.5 py-1.5">
                      <div className="text-[10px] font-bold text-slate-500">
                        {isAr ? 'المصدر فعلياً' : 'Issued'}
                      </div>
                      <div className="font-mono font-black text-slate-900">
                        {seqCard.audit.count}
                      </div>
                    </div>
                  </div>

                  {isPopoverOpen && hasSkipped && (
                    <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-amber-950 text-[11px]">
                          {isAr
                            ? 'الأرقام المفقودة / المتخطاة في التسلسل (اضغط للنسخ أو التطبيق):'
                            : 'Skipped Serial Numbers (click to copy):'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setHistoryPopover(null)}
                          className="p-0.5 rounded hover:bg-amber-200/60 text-amber-900 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {skippedNums.map((num) => {
                          const code = formatNum(num);
                          return (
                            <button
                              key={num}
                              type="button"
                              onClick={() => {
                                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                  navigator.clipboard.writeText(code).catch(() => {});
                                }
                                setCopiedSkippedCode(code);
                                setTimeout(() => setCopiedSkippedCode(''), 1800);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-mono font-black text-[11px] cursor-pointer ${
                                copiedSkippedCode === code
                                  ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                  : 'bg-white hover:bg-amber-100 border-amber-300 text-amber-950'
                              }`}
                              title={isAr ? 'نسخ المسلسل المفقود' : 'Copy skipped serial'}
                            >
                              <Copy className="w-2.5 h-2.5 text-amber-600" />
                              <span>{copiedSkippedCode === code ? `${code} ✓` : `#${code}`}</span>
                            </button>
                          );
                        })}
                        {seqCard.audit.skippedCount > skippedNums.length && (
                          <span className="text-[10.5px] font-bold text-amber-800 px-1 py-0.5">
                            +{seqCard.audit.skippedCount - skippedNums.length}{' '}
                            {isAr ? 'أخرى' : 'more'}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Actionable Status Quick Pills + Doc Type Mix Filter + Search + Collapsed Filter Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {PENDING_STATUS_FILTERS.map((st) => {
                  const active = pendingStatusFilter === st.id;
                  const cnt = pendingStatusCounts[st.id] || 0;
                  const isUrgentNeedsRev = st.id === 'needs_revision' && cnt >= 1;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setPendingStatusFilter(st.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        isUrgentNeedsRev
                          ? active
                            ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-400/50 shadow-sm animate-pulse'
                            : 'bg-rose-100 text-rose-950 border-rose-400 ring-2 ring-rose-300/60 hover:bg-rose-200 animate-pulse'
                          : active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {isUrgentNeedsRev && (
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-80" />
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-600" />
                        </span>
                      )}
                      <span>{isAr ? st.labelAr : st.labelEn}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                          active || isUrgentNeedsRev
                            ? isUrgentNeedsRev && !active
                              ? 'bg-rose-600 text-white font-black'
                              : 'bg-white/20 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {cnt}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Mix Both Document Types or Filter by Tax vs Delivery Notes */}
              <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px]">
                {[
                  {
                    id: 'all',
                    labelAr: 'الكل (ضريبية + إذون)',
                    labelEn: 'Mix Both',
                    cnt: pendingStatusCounts.all,
                  },
                  {
                    id: 'tax_all',
                    labelAr: 'ضريبية فقط',
                    labelEn: 'Taxable Only',
                    cnt: pendingStatusCounts.taxCount,
                  },
                  {
                    id: DOC_TYPES.DELIVERY_NOTE,
                    labelAr: 'إذون تسليم فقط',
                    labelEn: 'DNs Only',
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

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={
                    isAr
                      ? 'بحث برقم الأمر، اسم العميل، مسلسل الفاتورة أو الإذن، أو PO...'
                      : 'Search order #, client, invoice/DN serial, PO...'
                  }
                  className="w-full ps-9 pe-8 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-indigo-400 focus:outline-none"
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

              <button
                type="button"
                onClick={() => setGlobalSearch((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  globalSearch
                    ? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{isAr ? 'بحث شامل (الكل)' : 'Global Search'}</span>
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

              <button
                type="button"
                onClick={() => setPendingFiltersExpanded((v) => !v)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  pendingFiltersExpanded || hasPendingHiddenFilters
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                <span>{isAr ? 'فلاتر' : 'Filters'}</span>
                {hasPendingHiddenFilters && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                )}
              </button>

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
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                </button>
              )}
            </div>

            {pendingFiltersExpanded && (
              <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'من تاريخ' : 'Date From'}
                  </label>
                  <input
                    type="date"
                    value={pendingDateFrom}
                    onChange={(e) => setPendingDateFrom(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'إلى تاريخ' : 'Date To'}
                  </label>
                  <input
                    type="date"
                    value={pendingDateTo}
                    onChange={(e) => setPendingDateTo(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'المعاملة الضريبية' : 'VAT Mode'}
                  </label>
                  <select
                    value={pendingVatModeFilter}
                    onChange={(e) => setPendingVatModeFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All Modes'}</option>
                    {VAT_MODES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {isAr ? v.labelAr : v.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    {isAr ? 'حالة التنفيذ' : 'Fulfillment Status'}
                  </label>
                  <select
                    value={pendingFulfillmentFilter}
                    onChange={(e) => setPendingFulfillmentFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All Statuses'}</option>
                    <option value="not_pending">
                      {isAr ? 'غير معلق (جاري التجهيز فأعلى)' : 'Active (Exclude Pending)'}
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
                    {isAr ? 'التحويل الضريبي الداخلي' : 'Internal Tax Filter'}
                  </label>
                  <select
                    value={pendingInternalTaxFilter}
                    onChange={(e) => setPendingInternalTaxFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-bold text-xs bg-white"
                  >
                    <option value="all">{isAr ? 'الكل' : 'All Orders'}</option>
                    <option value="internal_only">
                      {isAr ? 'محوّل ضريبياً داخلياً فقط' : 'Internal Tax Only'}
                    </option>
                    <option value="standard_only">
                      {isAr ? 'طلبات قياسية فقط' : 'Standard Orders Only'}
                    </option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Pending Issuance Order Cards */}
          {filteredPendingEntries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <ClipboardList className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm font-black text-slate-700">
                {isAr
                  ? 'لا توجد أوامر بانتظار الإصدار مطابقة للفلاتر الحالية'
                  : 'No orders pending issuance match the active filters'}
              </div>
              {!globalSearch && (
                <button
                  type="button"
                  onClick={() => setGlobalSearch(true)}
                  className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-50 text-sky-800 border border-sky-200 text-xs font-bold hover:bg-sky-100 cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تفعيل البحث الشامل' : 'Enable Global Search'}</span>
                </button>
              )}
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
                    {/* Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-black text-sm text-slate-900">
                          SO-#{orderSerial}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          {order.invoiceDate || order.loadingDate || '—'}
                        </span>
                        {renderFulfillmentPill(resolveOrderEffectiveFulfillmentStatus(order, orders), isAr)}
                        {order.isSplitParent && order.invoiceSplitMode === 'merged_on_parent' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-900 border border-amber-300">
                            <span>
                              {isAr
                                ? `فاتورة موحدة (${order.splitTotal || order.splitChildren?.length || ''} شحنات)`
                                : `Merged Invoice (${order.splitTotal || order.splitChildren?.length || ''} trips)`}
                            </span>
                          </span>
                        )}
                        {renderVatAbbrChip(order.vatMode, order.orderType, isAr)}
                        {isOrderInternallyTransformed(order) && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-900 border border-indigo-300">
                            <ArrowRightLeft className="w-3 h-3" />
                            <span>
                              {isAr ? 'تحويل ضريبي داخلي' : 'Internal Tax'}
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <RowCommentButton
                          docId={order.id}
                          docNumber={`SO-${orderSerial}`}
                          tab="sales_orders"
                          module="sales"
                        />
                      </div>
                    </div>

                    {/* Client + Single Clutter-Free Logistics Chip + Total */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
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
                        className="inline-flex items-center gap-1.5 text-start group cursor-pointer"
                      >
                        <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span className="font-black text-xs text-slate-900 group-hover:text-indigo-700 group-hover:underline">
                          {client?.tradeNameAr || client?.name || order.clientName || '—'}
                        </span>
                        {branchLabel && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            ({branchLabel})
                          </span>
                        )}
                      </button>

                      <div className="flex items-center gap-2">
                        <InvoiceLogisticsChip
                          order={order}
                          vehicleObj={vehicleObj}
                          dispatchDoc={dispatchDoc}
                          isAr={isAr}
                        />
                        <span className="font-mono font-black text-xs text-slate-900">
                          {fmtMoney(order.grandTotal || 0)} EGP
                        </span>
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
                          >
                            {isAr ? 'معاينة وإصدار مراجعة' : 'Preview & Revise'}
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
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-black ${meta.chipClasses}`}
                                >
                                  {isAr ? meta.labelAr : meta.labelEn}
                                  {committedDoc?.sliceIndex && sliceCount > 1
                                    ? ` (${committedDoc.sliceIndex}/${committedDoc.sliceTotal || sliceCount})`
                                    : ''}
                                </span>

                                {committedDoc ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono font-black">
                                      <Lock className="w-3 h-3" />
                                      <span>
                                        #{formatSerialWithPrefix(committedDoc.serialNo, dt, companyProfile)}
                                        {Number(committedDoc.version || 1) > 1
                                          ? ` (v${committedDoc.version})`
                                          : ''}
                                      </span>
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
                                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] cursor-pointer shadow-2xs"
                                      >
                                        <Eye className="w-3 h-3" />
                                        <span>{isAr ? 'معاينة واعتماد' : 'Preview & Commit'}</span>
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
          className="fixed inset-0 z-[85] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isVoiding && setVoidModalDoc(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
            dir={isAr ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-700 font-black text-sm">
                <Ban className="w-5 h-5" />
                <span>
                  {isAr
                    ? 'إلغاء مستند فاتورة / إذن تسليم (Void)'
                    : 'Void Invoice Document'}
                </span>
              </div>
              <button
                type="button"
                disabled={isVoiding}
                onClick={() => setVoidModalDoc(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
              <div>
                <strong>{isAr ? 'المستند:' : 'Document:'}</strong>{' '}
                <span className="font-mono font-black">
                  #{voidModalDoc.serialNo} (v{voidModalDoc.version || 1})
                </span>
              </div>
              <div>
                <strong>{isAr ? 'الأمر / العميل:' : 'Order / Client:'}</strong>{' '}
                #{voidModalDoc.orderNo || voidModalDoc.orderId} — {voidModalDoc.clientName}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isAr
                  ? 'سبب الإلغاء (إلزامي للتدقيق):'
                  : 'Void Reason (Mandatory for Audit Trail):'}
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
                {isAr ? 'تراجع' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isVoiding}
                onClick={handleConfirmVoid}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
              >
                {isVoiding ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isAr ? 'تأكيد إلغاء المستند' : 'Confirm Void'}</span>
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

function ScorecardTile({ label, value, tone = 'slate' }) {
  const toneClasses = {
    slate: 'bg-slate-50 border-slate-200 text-slate-900',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    indigo: 'bg-indigo-50 border-indigo-200 text-indigo-950',
    blue: 'bg-sky-50 border-sky-200 text-sky-900',
  }[tone] || 'bg-slate-50 border-slate-200 text-slate-900';

  return (
    <div className={`rounded-xl border px-3 py-2 ${toneClasses}`}>
      <div className="text-[10.5px] font-bold opacity-80 truncate">{label}</div>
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
              <button
                key={docItem.docId || docItem.id}
                type="button"
                onClick={() => onSelectDoc(docItem)}
                className="w-full px-3 py-2 text-start hover:bg-indigo-50/60 transition flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-black text-xs text-slate-900">
                      #{displaySerial}
                    </span>
                    {Number(docItem.version || 1) > 1 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800">
                        v{docItem.version}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-400">
                      {docItem.invoiceDate}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-slate-600 truncate">
                    #{docItem.orderNo || docItem.orderId} • {docItem.clientName || '—'}
                  </div>
                </div>
                <Eye className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              </button>
            );
          })
        )}
      </div>
      </div>
    </AnchoredPortalPopover>
  );
}
