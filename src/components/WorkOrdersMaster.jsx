import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  parseWorkOrdersHash,
  setOrDeleteParam,
} from '../utils/productionDeepLinkHelpers';
import FolderTabs from './FolderTabs';
import CopyableCode from './CopyableCode';
import {
  hasMultiplePackingOptions,
  resolveDisplayPackingOptionLabel,
  isBannedDefaultPackingLabel,
} from '../utils/packingOptionUtils';
import { db, functions } from '../firebase';
import { executeFloorOps } from '../utils/productionFloorClient';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  getDoc,
  getDocs,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Factory,
  Plus,
  Play,
  Pause,
  CheckCircle2,
  Clock,
  XCircle,
  AlertTriangle,
  AlertCircle,
  HelpCircle,
  ShieldAlert,
  Sparkles,
  User,
  Calendar,
  Tag,
  Layers,
  Boxes,
  Package,
  RefreshCw,
  Barcode,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  X,
  Eye,
  Edit3,
  Trash2,
  Camera,
  UploadCloud,
  FileText,
  Scale,
  Coffee,
  Wallet,
  Activity,
  ArrowRight,
  Sun,
  Moon,
  Gauge,
  SlidersHorizontal,
  Lock,
  Unlock,
  Search,
  Check,
  CheckCheck,
  Flag,
  CircleDot,
  Users,
  Copy,
  ClipboardPaste,
  History,
  QrCode,
  ShieldCheck,
  CheckSquare,
  ArrowLeftRight,
  Warehouse,
  Building2,
  MessageSquareText,
  Flame,
  Workflow,
  Star,
  Wrench,
  Target,
  ArrowUpRight,
  ArrowDownRight,
  UserPlus,
  Printer,
  PackageCheck,
  RotateCcw,
  RotateCw,
  Split,
  Zap,
  GitBranch,
  CornerDownRight,
  ExternalLink,
  PowerOff,
  PrinterCheck,
  FileSpreadsheet,
  Download,
  MoreVertical,
  Sliders,
  MessageSquare
} from 'lucide-react';
import { useRecordComments } from '../context/CommentContext';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import FilterToggleButton from './FilterToggleButton';
import { 
  getStoredPalletThermalConfig, 
  saveStoredPalletThermalConfig, 
  PALLET_THERMAL_PRESETS 
} from '../utils/thermalLabelGenerator';
import { generateQRCodeDataURL } from '../utils/qrCodeGenerator';
import BatchRangeDisplay from './BatchRangeDisplay';
import HairlineEmptyState from './HairlineEmptyState';
import PalletThermalPrintModal, { markPalletsAsPrintedInDb } from './PalletThermalPrintModal';
import PeacockLoader from './PeacockLoader';
import SearchableSelect from './SearchableSelect';
import VariantComboBox from './VariantComboBox';
import VariantIdentifierChip from './VariantIdentifierChip';
import { 
  buildLiveStockMatrix, 
  getFactoryFloorWarehouse, 
  getRawStorageWarehouses, 
  formatLotLabel, 
  formatVariantLabel, 
  formatQuantity, 
  resolveItemAllowFractions, 
  isFractionalUnit, 
  convertLargeToSmall,
  resolveItemOrLotCost
} from '../utils/stockResolver';
import {
  computeWeightedTankUnitCost,
  pickFifoDiscreteLot,
} from '../utils/palletCogsHelpers';
import { getFinishedGoodsWarehouses, getWarehouseDisplayName } from '../utils/warehouseClassifier';
import { calculatePalletBatchRange, buildBatchCode, translateBatchToPallets } from '../utils/inkjetBatchTranslator';
import { useNotification } from '../context/NotificationContext';
import { createActionRequired } from '../utils/notificationEngine';
import {
  compressImage,
  timeToMins,
  minsToTime,
  formatDuration,
  calculateDuration,
  exportShiftAnalyticsToExcel,
} from './workOrders/workOrderUtils';
import ShiftAnalyticsSubTab from './workOrders/ShiftAnalyticsSubTab';
import WorkOrdersQualityLogSubTab from './workOrders/WorkOrdersQualityLogSubTab';
import PalletPassportInspectionModal from './workOrders/PalletPassportInspectionModal';
import WorkOrderAuditAndFeasibilityModals from './workOrders/WorkOrderAuditAndFeasibilityModals';
import ReworkReconcileModal from './workOrders/ReworkReconcileModal';
import AdminPalletAndEndShiftModals from './workOrders/AdminPalletAndEndShiftModals';

export default function WorkOrdersMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';
  const currentUserName = isAr ? (currentUser?.nameAr || 'المسؤول') : (currentUser?.name || 'Authorized User');
  const currentUserId = currentUser?.id || currentUser?.uid || '';

  // Dynamic Authority Resolvers
  const canCreate = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canCreate'] !== undefined
      ? permissions.actions['work_orders.canCreate'] === true
      : permissions?.actions?.canCreate === true
  );

  const canEdit = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canEdit'] !== undefined
      ? permissions.actions['work_orders.canEdit'] === true
      : permissions?.actions?.canEdit === true
  );

  const canCancel = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canCancel'] !== undefined
      ? permissions.actions['work_orders.canCancel'] === true
      : permissions?.actions?.canCancel === true
  );

  const canRegisterPallet = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canRegisterPallet'] !== undefined
      ? permissions.actions['work_orders.canRegisterPallet'] === true
      : permissions?.actions?.canRegisterPallet !== false
  );

  const canTransferFg = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canTransferFg'] !== undefined
      ? permissions.actions['work_orders.canTransferFg'] === true
      : permissions?.actions?.canTransferFg !== false
  );

  const canLogScrap = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canLogScrap'] !== undefined
      ? permissions.actions['work_orders.canLogScrap'] === true
      : permissions?.actions?.canLogScrap !== false
  );

  const canPrintPalletThermal = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canPrintPalletThermal'] !== undefined
      ? permissions.actions['work_orders.canPrintPalletThermal'] === true
      : permissions?.actions?.canPrintPalletThermal !== false
  );

  const canCloseShift = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canCloseShift'] !== undefined
      ? permissions.actions['work_orders.canCloseShift'] === true
      : permissions?.actions?.canCloseShift !== false
  );

  const canAdminModifyPallet = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canAdminModifyPallet'] !== undefined
      ? permissions.actions['work_orders.canAdminModifyPallet'] === true
      : permissions?.actions?.canAdminModifyPallet === true
  );

  const canReverse = isGeneralAdmin || (
    permissions?.actions?.['work_orders.canReverse'] !== undefined
      ? permissions.actions['work_orders.canReverse'] === true
      : permissions?.actions?.canReverse === true
  );

  // Themed Notifications & Alert modals
  const { toast, showConfirm, showAlert } = useNotification();
  const alert = (msg) => showAlert({ message: typeof msg === 'object' ? JSON.stringify(msg) : String(msg), variant: 'warning' });
  const { registerRowActions } = useRecordComments();

  // 5 Unified Sub-Tabs: 'plan' | 'today_prod' | 'live_tracking' | 'shift_analytics' | 'quality_log' (Bidirectionally synced with URL hash)
  const initialDeepRef = useRef(parseWorkOrdersHash());
  const pendingModalRestoreRef = useRef(
    initialDeepRef.current.modal
      ? {
          modal: initialDeepRef.current.modal,
          orderId: initialDeepRef.current.orderId,
          palletId: initialDeepRef.current.palletId,
          palletIdx: initialDeepRef.current.palletIdx,
          actionType: initialDeepRef.current.actionType,
        }
      : null
  );
  const [hashRestoreTick, setHashRestoreTick] = useState(0);
  const [activeSubTab, setActiveSubTab] = useState(() => {
    if (typeof window !== 'undefined') {
      const s = getScopedHashParams(['work_orders']).get('subTab');
      if (s && ['plan', 'today_prod', 'live_tracking', 'shift_analytics', 'quality_log'].includes(s)) {
        return s;
      }
    }
    return 'plan';
  });

  // Cloud Collections State
  const [workOrders, setWorkOrders] = useState([]);
  const [finishedProducts, setFinishedProducts] = useState([]);
  const [bomRecipes, setBomRecipes] = useState([]);
  const [itemsMaster, setItemsMaster] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [goodsReceipts, setGoodsReceipts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [categories, setCategories] = useState([]);
  const [globalBreaks, setGlobalBreaks] = useState([]);
  const [productionProcesses, setProductionProcesses] = useState([]);
  const [manualWorkers, setManualWorkers] = useState([]);
  const [faultyReturns, setFaultyReturns] = useState([]);
  const [stagedFloorMaterials, setStagedFloorMaterials] = useState([]);
  const [transformations, setTransformations] = useState([]);
  const [stagedFloorPallets, setStagedFloorPallets] = useState([]);
  const [floorLiquidVessels, setFloorLiquidVessels] = useState([]);
  const [liquidTanks, setLiquidTanks] = useState([]);
  const [intermediateRecipes, setIntermediateRecipes] = useState([]);
  const [tankOverridePallet, setTankOverridePallet] = useState(null);
  const [tankOverrideInput, setTankOverrideInput] = useState('');

  // --- GENERAL ADMIN INTERLINKED REVERSALS & EDITING STATE (Phase 1) ---
  const [adminDependencyModal, setAdminDependencyModal] = useState({
    open: false,
    pallet: null,
    order: null,
    blockers: [],
    details: '',
  });

  const [adminReversalModal, setAdminReversalModal] = useState({
    open: false,
    pallet: null,
    order: null,
    palletIndex: -1,
    reason: '',
    isSubmitting: false,
  });

  const [adminTransferGuidanceModal, setAdminTransferGuidanceModal] = useState({
    open: false,
    shortComponents: [],
    order: null,
    pallet: null,
    requiredCartons: 0,
  });

  const [adminOrderStatusPromptModal, setAdminOrderStatusPromptModal] = useState({
    open: false,
    order: null,
    newCompletionPct: 0,
    onChoice: null,
  });

  const [isAdminPalletAction, setIsAdminPalletAction] = useState(false);
  const [adminPalletReason, setAdminPalletReason] = useState('');
  const [adminPalletActionsMenuModal, setAdminPalletActionsMenuModal] = useState({
    open: false,
    order: null,
    pallet: null,
    pIdx: -1,
  });

  // Staged Floor Inventory & Transfer Modals
  const [showTransferFgModal, setShowTransferFgModal] = useState(false);
  const [transferFgGroup, setTransferFgGroup] = useState(null);
  const [transferFgWarehouseId, setTransferFgWarehouseId] = useState('');
  const [scrapAllocationModalItem, setScrapAllocationModalItem] = useState(null);
  const [scrapAllocationFormData, setScrapAllocationFormData] = useState({
    targetWarehouseId: '',
    allocatedQty: 1,
    notes: '',
  });
  const [showShiftTimelineSection, setShowShiftTimelineSection] = useState(true);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Quick Worker Modal State
  const [showQuickWorkerModal, setShowQuickWorkerModal] = useState(false);
  const [quickWorkerName, setQuickWorkerName] = useState('');
  const [quickWorkerRole, setQuickWorkerRole] = useState('عامل تشغيل');
  const [quickWorkerTargetContext, setQuickWorkerTargetContext] = useState(null); // { type: 'plan' | 'pallet', stepNum: 1 }
  const [copiedStepCrew, setCopiedStepCrew] = useState(null); // Clipboard for copying workers across steps
  const [lastCopiedStepNum, setLastCopiedStepNum] = useState(null); // Visual feedback indicator for copied step

  // Rework & Defective Returns Integration State
  const [showFixesModal, setShowFixesModal] = useState(false);
  const [showFloorReceiptsModal, setShowFloorReceiptsModal] = useState(false);
  const [showReworkReconcileModal, setShowReworkReconcileModal] = useState(false);
  const [reconcilingOrder, setReconcilingOrder] = useState(null);
  const [reconcileMatrixData, setReconcileMatrixData] = useState({});
  const [showStagedScrapModal, setShowStagedScrapModal] = useState(false);
  const [showLogFloorScrapModal, setShowLogFloorScrapModal] = useState(false);
  const [scrapLogOrder, setScrapLogOrder] = useState(null);
  const [scrapLogFormData, setScrapLogFormData] = useState({
    itemId: '',
    variantCode: '',
    lotNumber: '',
    unitCost: 0,
    quantity: 1,
    unit: 'قطعة',
    targetWarehouseId: '',
    reason: 'تالف أثناء التعبئة',
    notes: '',
  });

  // Smart Date Boundary Initialization: Defaults to Today until midnight (23:59:59)
  const computeInitialShiftDate = () => {
    return new Date().toISOString().split('T')[0];
  };

  const [selectedPlanDate, setSelectedPlanDate] = useState(computeInitialShiftDate());
  const todayCalendarDateStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  // Production Shifts & Daily Closure State
  const [productionShifts, setProductionShifts] = useState([]);
  const [showEndShiftModal, setShowEndShiftModal] = useState(false);
  const [endShiftStep, setEndShiftStep] = useState(1);
  const [endShiftBreakEndTime, setEndShiftBreakEndTime] = useState('');
  const [endShiftNotes, setEndShiftNotes] = useState('');
  const [isSealingShift, setIsSealingShift] = useState(false);

  // Pallet Thermal Sticker Printing State (Unified thermal printing matching faulty_fg architecture)
  const [palletThermalModal, setPalletThermalModal] = useState(null); // { items: [{ order, pallet, pIdx, copyLabel }], activePreviewIdx: 0 }
  const [palletThermalConfig, setPalletThermalConfig] = useState(getStoredPalletThermalConfig());
  const [showPalletPageSetup, setShowPalletPageSetup] = useState(false);
  const [isPalletPrinting, setIsPalletPrinting] = useState(false);
  const [activePreviewQr, setActivePreviewQr] = useState('');

  // Sub-Tab 4: Shift Analytics & Timeline Filters
  const [analyticsDate, setAnalyticsDate] = useState(new Date().toISOString().split('T')[0]);
  const [analyticsLineFilter, setAnalyticsLineFilter] = useState('all');
  const [analyticsProductFilter, setAnalyticsProductFilter] = useState('all');

  // Sub-Tab 1: Era Sections Collapsible Toggles
  const [eraExpandedSections, setEraExpandedSections] = useState({
    present: true,
    future_nearest: true,
    future_week: true,
    future_beyond: false,
    past_nearest: true,
    past_week: false,
    past_beyond: false,
  });

  // Strict Calendar Date Lockdown: Past work orders (today's date > planDate/execution date)
  // are permanently locked for everyone except General Admin
  const isOrderPastDate = (orderOrDate) => {
    if (!orderOrDate) return false;
    const d = typeof orderOrDate === 'string'
      ? orderOrDate
      : (orderOrDate.planDate || orderOrDate.productionDate || orderOrDate.orderDate || '');
    return Boolean(d && d < todayCalendarDateStr);
  };

  const isOrderLocked = (orderOrDate) => {
    if (isGeneralAdmin) return false;
    return isOrderPastDate(orderOrDate);
  };

  // Sub-Tab 2: Compact Pallet Inspection Popup Modal State
  const [inspectPalletModal, setInspectPalletModal] = useState(null);
  const [waitingMaterialsPromptModal, setWaitingMaterialsPromptModal] = useState(null);

  const [isPlanFiltersOpen, setIsPlanFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [productFilter, setProductFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');

  useRecordDeepLinkTarget({
    routeTabId: 'work_orders',
    extraIdParams: ['orderId'],
    loading,
    hasRecord: (id) => workOrders.some((o) => o.id === id),
    onSubTabChange: (sub) => {
      if (sub) setActiveSubTab(sub);
    },
    onRevealRecord: () => {
      const hadFilters = Boolean(
        searchTerm.trim() ||
          statusFilter !== 'all' ||
          productFilter !== 'all' ||
          priorityFilter !== 'all' ||
          filterDateFrom ||
          filterDateTo
      );
      setSearchTerm('');
      setStatusFilter('all');
      setProductFilter('all');
      setPriorityFilter('all');
      setFilterDateFrom('');
      setFilterDateTo('');
      if (hadFilters) {
        toast?.(isAr ? 'تم مسح الفلاتر لإظهار أمر الإنتاج' : 'Filters cleared to show the target work order', 'info');
      }
    },
    onNotFound: (id) => {
      toast?.(isAr ? `أمر الإنتاج (${id}) غير موجود` : `Work order (${id}) was not found`, 'warning');
    },
  });

  // Sub-Tab 1: Plan Assignment & Edit Modal State
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlanOrder, setEditingPlanOrder] = useState(null);
  const [auditOrderData, setAuditOrderData] = useState(null);
  const [feasibilityModalData, setFeasibilityModalData] = useState(null); // { order, feasibility }
  const [splitModalData, setSplitModalData] = useState(null); // { bottleneckInfo, planFormData }
  const [isPlanBomMatrixExpanded, setIsPlanBomMatrixExpanded] = useState(false); // Collapsed by default
  const [selectedInheritOrderId, setSelectedInheritOrderId] = useState(''); // Source work order to inherit SOP staff from
  const [inheritFeedback, setInheritFeedback] = useState(false); // Visual feedback indicator upon applying staff inheritance
  const [isCustomReworkProcessMode, setIsCustomReworkProcessMode] = useState(false); // Toggle custom rework step builder
  const [autosaveReworkProcess, setAutosaveReworkProcess] = useState(true); // Autosave custom rework SOP to line library
  const [inheritReworkWithCrew, setInheritReworkWithCrew] = useState(false); // Whether to also inherit past crew when picking rework SOP
  const [palletAutosaveRework, setPalletAutosaveRework] = useState(true); // Autosave rework SOP from pallet modal
  const [isOverviewBarExpanded, setIsOverviewBarExpanded] = useState(false); // Collapsible Plan Summary Bar
  const [imagePreviewModal, setImagePreviewModal] = useState(null); // High-res image preview lightbox popover
  const [copiedId, setCopiedId] = useState(null); // Feedback for copied record IDs
  const [activeNotePopoverId, setActiveNotePopoverId] = useState(null); // Interactive modern tooltip for order notes
  const [activeActionMenu, setActiveActionMenu] = useState(null); // Fixed position 3-dots actions menu { order, style }
  const [expandedNotesOrders, setExpandedNotesOrders] = useState({}); // Collapsible inline notes map for execution cards
  const [pinnedMatrixTooltip, setPinnedMatrixTooltip] = useState(null); // Pinned tooltip in rework matrix
  const [hoveredMatrixTooltip, setHoveredMatrixTooltip] = useState(null); // Hovered tooltip in rework matrix
  const [completePromptModal, setCompletePromptModal] = useState({ open: false, order: null, actionTime: '' }); // 3-option complete prompt

  // Floor Transfer Modal State (Triggered from Plan Overview Bar)
  const [showFloorTransferModal, setShowFloorTransferModal] = useState(false);
  const [floorTransferData, setFloorTransferData] = useState({
    sourceWarehouse: '',
    targetWarehouse: '',
    transferDate: '',
    productionOrderRef: '',
    transferMode: 'ceil', // 'ceil' (round up to whole packs) | 'exact' (exact deficit)
    notes: '',
    lines: [],
  });

  const [planFormData, setPlanFormData] = useState({
    orderNumber: '',
    planDate: computeInitialShiftDate(),
    finishedProductId: '',
    packagingOptionSuffix: 'A',
    packagingRatio: 12,
    bomRecipeId: '',
    productionLine: 'white_o',
    priority: 'today', // Default: خلال اليوم
    importanceRank: 1,
    qtyExactness: 'approximate', // Default: تقريبي
    plannedQtyLarge: 100,
    plannedQtySmall: 1200,
    componentSelections: {}, // { [itemId]: { variantCode, variantPolicy, selectedLot } }
    processId: '',
    processCode: '',
    processNameAr: '',
    processNameEn: '',
    stepStaffing: [], // [ { stepNum, stepName, stepDesc, mandatory, workers: [{ workerId, workerName, isManual }] } ]
    notes: '',
    isRework: false,
    reworkSourceVouchers: [],
    reworkFaultTags: [],
    missingSmallUnits: 0,
    originalReturnQtyLarge: null,
    originalReturnQtySmall: null,
    detectedFromOrderNumber: null,
  });

  // Helper to reliably extract and format original return quantities across all rework orders
  const getOriginalReturnQty = (order) => {
    if (!order || !order.isRework) return null;
    const ratio = Number(order.packagingRatio) || 12;

    let qtySmall = null;
    let qtyLarge = null;

    if (order.originalReturnQtySmall != null && Number(order.originalReturnQtySmall) > 0) {
      qtySmall = Number(order.originalReturnQtySmall);
      qtyLarge = order.originalReturnQtyLarge != null
        ? Number(order.originalReturnQtyLarge)
        : parseFloat((qtySmall / ratio).toFixed(4));
    } else if (Number(order.missingSmallUnits) > 0 && Number(order.plannedQtySmall) > 0) {
      qtySmall = Math.max(0, Number(order.plannedQtySmall) - Number(order.missingSmallUnits));
      qtyLarge = parseFloat((qtySmall / ratio).toFixed(4));
    } else if (Number(order.plannedQtySmall) > 0) {
      qtySmall = Number(order.plannedQtySmall);
      qtyLarge = Number(order.plannedQtyLarge) || parseFloat((qtySmall / ratio).toFixed(4));
    }

    if (qtySmall == null || qtySmall <= 0) return null;

    return {
      qtySmall,
      qtyLarge,
      missingSmall: Number(order.missingSmallUnits) || 0,
      largeUnit: order.outputLargeUnit || (isAr ? 'كرتونة' : 'Carton'),
      smallUnit: order.outputSmallUnit || (isAr ? 'عبوة' : 'Unit'),
    };
  };

  // Sub-Tab 2: Today's Production & Pallet Passport Modal State
  const [showPalletModal, setShowPalletModal] = useState(false);
  const [palletTargetOrder, setPalletTargetOrder] = useState(null);
  const [editingPalletIndex, setEditingPalletIndex] = useState(null);
  const [expandedPalletSteps, setExpandedPalletSteps] = useState({}); // { [palletKey]: boolean } - collapsed by default
  const togglePalletSteps = (palletKey) => {
    setExpandedPalletSteps((prev) => ({
      ...prev,
      [palletKey]: !prev[palletKey]
    }));
  };
  const [activeStaffPopover, setActiveStaffPopover] = useState(null); // Boundary-aware floating staff popover state

  // Auto-dismiss floating staff popover on window resize or scroll to prevent detaching
  useEffect(() => {
    if (!activeStaffPopover) return;
    const handleDismiss = () => setActiveStaffPopover(null);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('scroll', handleDismiss, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, { capture: true });
    };
  }, [activeStaffPopover]);

  // Boundary-aware positioning calculator for Staff Members popover
  const handleToggleStaffPopover = (e, order, pallet, pIdx, assignedWorkerNames, stepsCount) => {
    e.stopPropagation();
    const palletKey = `${order.id || ''}_${pallet.palletId || pIdx}`;
    if (activeStaffPopover?.key === palletKey) {
      setActiveStaffPopover(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;

    // Constrain width to 390px or viewport width minus safe padding
    const targetWidth = Math.min(390, windowWidth - 24);

    // Viewport-aware horizontal alignment (RTL right-aligned, LTR left-aligned, strictly clamped within screen edges)
    let left = isAr ? (rect.right - targetWidth) : rect.left;
    left = Math.max(12, Math.min(left, windowWidth - targetWidth - 12));

    // Viewport-aware vertical flip (if bottom space is cramped and top space is larger, open above the chip)
    const spaceBelow = windowHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 300 && spaceAbove > spaceBelow;

    const popoverStyle = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      width: `${targetWidth}px`,
      zIndex: 9999,
    };

    if (openUp) {
      popoverStyle.bottom = `${Math.round(windowHeight - rect.top + 8)}px`;
      popoverStyle.maxHeight = `${Math.max(180, Math.min(Math.round(spaceAbove - 24), 480))}px`;
    } else {
      popoverStyle.top = `${Math.round(rect.bottom + 8)}px`;
      popoverStyle.maxHeight = `${Math.max(180, Math.min(Math.round(spaceBelow - 24), 480))}px`;
    }

    const palletProcessCode = pallet.processCode || order.processCode || '';
    const palletTargetProc = productionProcesses.find(
      (p) => (p.id || p.processCode) === (pallet.processId || order.processId || palletProcessCode)
    );
    const palletProcessName = isAr
      ? (pallet.processNameAr || palletTargetProc?.nameAr || order.processNameAr || palletProcessCode)
      : (pallet.processNameEn || palletTargetProc?.nameEn || pallet.processNameAr || palletTargetProc?.nameAr || order.processNameAr || palletProcessCode);

    setActiveStaffPopover({
      key: palletKey,
      style: popoverStyle,
      openUp,
      order,
      pallet,
      palletProcessCode,
      palletProcessName,
      assignedWorkerNames,
      stepsCount,
      hasSteps: Array.isArray(pallet.stepStaffing) && pallet.stepStaffing.length > 0,
      hasCrew: Array.isArray(pallet.crew) && pallet.crew.length > 0,
    });
  };

  const [palletFormData, setPalletFormData] = useState({
    palletNumber: 1,
    qtyLarge: 50,
    qtySmall: 600,
    wrappingMachine: 'wrapping_1',
    startTime: minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))),
    endTime: '',
    status: 'completed',
    qcStatus: 'passed',
    processId: '',
    processCode: '',
    processNameAr: '',
    stepStaffing: [],
    crew: [],
    notes: '',
    imageUrl: '',
  });

  // Sub-Tab 3: Action Modals State (Pause, Resume, Complete)
  const [actionModal, setActionModal] = useState(null);
  const [actionFormData, setActionFormData] = useState({
    time: '',
    producedQtyLarge: '',
    producedQtySmall: '',
    notes: '',
  });

  // Global Break Modal State
  const [showBreakModal, setShowBreakModal] = useState(false);
  const [breakFormData, setBreakFormData] = useState({
    startTime: '',
    endTime: '',
    notes: '',
  });

  // Manual Action Times State per Work Order card
  const [orderActionTimes, setOrderActionTimes] = useState({});

  // Subtab 2 Break Shortcut Quick Controls
  const [subtab2BreakTime, setSubtab2BreakTime] = useState('');
  const [subtab2BreakNotes, setSubtab2BreakNotes] = useState('');

  // Bidirectional URL hash sync (subtabs + views + dates + filters + EVERY modal)
  useEffect(() => {
    const d = initialDeepRef.current;
    if (d.date) {
      if (d.subTab === 'shift_analytics') setAnalyticsDate(d.date);
      else setSelectedPlanDate(d.date);
    }
    if (d.line && d.line !== 'all') setAnalyticsLineFilter(d.line);
    if (d.product && d.product !== 'all') {
      if (d.subTab === 'shift_analytics') setAnalyticsProductFilter(d.product);
      else setProductFilter(d.product);
    }
    if (d.status && d.status !== 'all') setStatusFilter(d.status);
    if (d.priority && d.priority !== 'all') setPriorityFilter(d.priority);
    if (d.from) setFilterDateFrom(d.from);
    if (d.to) setFilterDateTo(d.to);
    if (d.filters) setIsPlanFiltersOpen(true);
    if (d.overview) setIsOverviewBarExpanded(true);
    if (d.timeline === false) setShowShiftTimelineSection(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith('#work_orders')) return;
      const p = parseWorkOrdersHash();
      const todayIso = new Date().toISOString().split('T')[0];
      setActiveSubTab(p.subTab);
      if (p.subTab === 'shift_analytics') {
        setAnalyticsDate(p.date || todayIso);
        setAnalyticsLineFilter(p.line || 'all');
        setAnalyticsProductFilter(p.product || 'all');
      } else if (p.subTab !== 'quality_log') {
        setSelectedPlanDate(p.date || todayIso);
        setProductFilter(p.product || 'all');
        setStatusFilter(p.status || 'all');
        setPriorityFilter(p.priority || 'all');
        setFilterDateFrom(p.from || '');
        setFilterDateTo(p.to || '');
        setIsPlanFiltersOpen(Boolean(p.filters));
        setIsOverviewBarExpanded(Boolean(p.overview));
        setShowShiftTimelineSection(p.timeline !== false);
      }
      if (!p.modal) {
        pendingModalRestoreRef.current = null;
        setShowPlanModal(false);
        setEditingPlanOrder(null);
        setAuditOrderData(null);
        setFeasibilityModalData(null);
        setShowFloorTransferModal(false);
        setShowFixesModal(false);
        setShowFloorReceiptsModal(false);
        setShowReworkReconcileModal(false);
        setShowStagedScrapModal(false);
        setShowLogFloorScrapModal(false);
        setShowEndShiftModal(false);
        setShowQuickWorkerModal(false);
        setShowPalletModal(false);
        setInspectPalletModal(null);
        setPalletThermalModal(null);
        setShowPalletPageSetup(false);
        setShowBreakModal(false);
        setActionModal(null);
        setAdminPalletActionsMenuModal({ open: false, order: null, pallet: null, pIdx: -1 });
        setAdminReversalModal({ open: false, pallet: null, order: null, palletIndex: -1, reason: '', isSubmitting: false });
      } else {
        pendingModalRestoreRef.current = {
          modal: p.modal,
          orderId: p.orderId,
          palletId: p.palletId,
          palletIdx: p.palletIdx,
          actionType: p.actionType,
        };
        setHashRestoreTick((n) => n + 1);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const pending = pendingModalRestoreRef.current;
    if (!pending) return;
    if (pending.modal === 'plan_new') {
      setShowPlanModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'fixes') {
      setShowFixesModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'floor_receipts') {
      setShowFloorReceiptsModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'staged_scrap') {
      setShowStagedScrapModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'quick_worker') {
      setShowQuickWorkerModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'break') {
      setShowBreakModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'pallet_setup') {
      setShowPalletPageSetup(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'end_shift') {
      setShowEndShiftModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'floor_transfer') {
      if (loading) return;
      if (typeof handleOpenFloorTransferModal === 'function') handleOpenFloorTransferModal();
      pendingModalRestoreRef.current = null;
      return;
    }
    if (loading) return;
    const order = pending.orderId
      ? workOrders.find((o) => o.id === pending.orderId || o.orderNumber === pending.orderId)
      : null;
    if (order) {
      const pallets = Array.isArray(order.pallets) ? order.pallets : [];
      const resolvedIdx =
        pending.palletId
          ? pallets.findIndex((pl) => pl.palletId === pending.palletId || pl.id === pending.palletId)
          : pending.palletIdx !== null && pending.palletIdx >= 0 && pending.palletIdx < pallets.length
          ? pending.palletIdx
          : -1;
      const pallet = resolvedIdx >= 0 ? pallets[resolvedIdx] : null;
      if (pending.modal === 'audit') {
        setAuditOrderData(order);
      } else if (pending.modal === 'feasibility') {
        const feasibility =
          typeof evaluateBomFeasibility === 'function'
            ? evaluateBomFeasibility(order.bomRecipeId, order.plannedQtyLarge, order.componentSelections)
            : null;
        if (feasibility) setFeasibilityModalData({ order, feasibility });
      } else if (pending.modal === 'plan_edit') {
        setEditingPlanOrder(order);
        setShowPlanModal(true);
      } else if (pending.modal === 'reconcile') {
        if (typeof handleOpenReconcileRework === 'function') handleOpenReconcileRework(order);
      } else if (pending.modal === 'log_scrap') {
        setScrapLogOrder(order);
        setShowLogFloorScrapModal(true);
      } else if (pending.modal === 'pallet_new') {
        setPalletTargetOrder(order);
        setEditingPalletIndex(null);
        setShowPalletModal(true);
      } else if (pending.modal === 'pallet_edit' && pallet && resolvedIdx >= 0) {
        if (typeof handleOpenEditPallet === 'function') handleOpenEditPallet(order, resolvedIdx);
      } else if (pending.modal === 'inspect_pallet' && pallet) {
        setInspectPalletModal({ order, pallet, pIdx: resolvedIdx });
      } else if (pending.modal === 'pallet_sticker' && pallet) {
        if (typeof handleOpenPalletSticker === 'function') handleOpenPalletSticker(pallet, order, resolvedIdx);
      } else if (pending.modal === 'admin_pallet_menu' && pallet) {
        setAdminPalletActionsMenuModal({ open: true, order, pallet, pIdx: resolvedIdx });
      } else if (pending.modal === 'admin_reversal' && pallet) {
        setAdminReversalModal({ open: true, pallet, order, palletIndex: resolvedIdx, reason: '', isSubmitting: false });
      } else if (pending.modal === 'action') {
        setActionModal({ order, type: pending.actionType || 'start' });
      }
    }
    pendingModalRestoreRef.current = null;
  }, [loading, workOrders, hashRestoreTick]);

  useEffect(() => {
    if (pendingModalRestoreRef.current) return;
    const todayIso = new Date().toISOString().split('T')[0];
    syncTabHashParams(['work_orders'], 'production', (params) => {
      params.set('subTab', activeSubTab);
      if (activeSubTab === 'shift_analytics') {
        setOrDeleteParam(params, 'date', analyticsDate, todayIso);
        setOrDeleteParam(params, 'line', analyticsLineFilter, 'all');
        setOrDeleteParam(params, 'product', analyticsProductFilter, 'all');
        params.delete('status');
        params.delete('priority');
        params.delete('from');
        params.delete('to');
        params.delete('filters');
        params.delete('overview');
        params.delete('timeline');
        params.delete('month');
        params.delete('dayFilter');
        params.delete('overrideDate');
      } else if (activeSubTab === 'quality_log') {
        params.delete('date');
        params.delete('line');
        params.delete('product');
        params.delete('status');
        params.delete('priority');
        params.delete('from');
        params.delete('to');
        params.delete('filters');
        params.delete('overview');
        params.delete('timeline');
      } else {
        setOrDeleteParam(params, 'date', selectedPlanDate, todayIso);
        setOrDeleteParam(params, 'product', productFilter, 'all');
        setOrDeleteParam(params, 'status', statusFilter, 'all');
        setOrDeleteParam(params, 'priority', priorityFilter, 'all');
        setOrDeleteParam(params, 'from', filterDateFrom);
        setOrDeleteParam(params, 'to', filterDateTo);
        setOrDeleteParam(params, 'filters', isPlanFiltersOpen);
        setOrDeleteParam(params, 'overview', isOverviewBarExpanded);
        if (!showShiftTimelineSection) params.set('timeline', '0');
        else params.delete('timeline');
        params.delete('line');
        params.delete('month');
        params.delete('dayFilter');
        params.delete('overrideDate');
      }

      let modal = '';
      let orderId = '';
      let palletId = '';
      let palletIdx = '';
      let actionType = '';
      if (adminReversalModal?.open) {
        modal = 'admin_reversal';
        orderId = adminReversalModal.order?.id || '';
        palletId = adminReversalModal.pallet?.palletId || adminReversalModal.pallet?.id || '';
        palletIdx = adminReversalModal.palletIndex >= 0 ? String(adminReversalModal.palletIndex) : '';
      } else if (adminPalletActionsMenuModal?.open) {
        modal = 'admin_pallet_menu';
        orderId = adminPalletActionsMenuModal.order?.id || '';
        palletId = adminPalletActionsMenuModal.pallet?.palletId || adminPalletActionsMenuModal.pallet?.id || '';
        palletIdx = adminPalletActionsMenuModal.pIdx >= 0 ? String(adminPalletActionsMenuModal.pIdx) : '';
      } else if (inspectPalletModal) {
        modal = 'inspect_pallet';
        orderId = inspectPalletModal.order?.id || '';
        palletId = inspectPalletModal.pallet?.palletId || inspectPalletModal.pallet?.id || '';
        palletIdx = inspectPalletModal.pIdx >= 0 ? String(inspectPalletModal.pIdx) : '';
      } else if (showPalletPageSetup) {
        modal = 'pallet_setup';
      } else if (palletThermalModal?.items?.length > 0) {
        const first = palletThermalModal.items[0];
        modal = 'pallet_sticker';
        orderId = first?.order?.id || '';
        palletId = first?.pallet?.palletId || first?.pallet?.id || '';
        palletIdx = typeof first?.pIdx === 'number' && first.pIdx >= 0 ? String(first.pIdx) : '';
      } else if (showPalletModal && editingPalletIndex !== null && palletTargetOrder) {
        modal = 'pallet_edit';
        orderId = palletTargetOrder.id || '';
        palletIdx = String(editingPalletIndex);
        const pl = palletTargetOrder.pallets?.[editingPalletIndex];
        palletId = pl?.palletId || pl?.id || '';
      } else if (showPalletModal && palletTargetOrder) {
        modal = 'pallet_new';
        orderId = palletTargetOrder.id || '';
      } else if (actionModal?.order) {
        modal = 'action';
        orderId = actionModal.order.id || '';
        actionType = actionModal.type || '';
      } else if (auditOrderData) {
        modal = 'audit';
        orderId = auditOrderData.id || '';
      } else if (feasibilityModalData?.order) {
        modal = 'feasibility';
        orderId = feasibilityModalData.order.id || '';
      } else if (showReworkReconcileModal && reconcilingOrder) {
        modal = 'reconcile';
        orderId = reconcilingOrder.id || '';
      } else if (showLogFloorScrapModal && scrapLogOrder) {
        modal = 'log_scrap';
        orderId = scrapLogOrder.id || '';
      } else if (showPlanModal && editingPlanOrder) {
        modal = 'plan_edit';
        orderId = editingPlanOrder.id || '';
      } else if (showPlanModal) {
        modal = 'plan_new';
      } else if (showFloorTransferModal) {
        modal = 'floor_transfer';
      } else if (showFixesModal) {
        modal = 'fixes';
      } else if (showFloorReceiptsModal) {
        modal = 'floor_receipts';
      } else if (showStagedScrapModal) {
        modal = 'staged_scrap';
      } else if (showEndShiftModal) {
        modal = 'end_shift';
      } else if (showQuickWorkerModal) {
        modal = 'quick_worker';
      } else if (showBreakModal) {
        modal = 'break';
      }
      setOrDeleteParam(params, 'modal', modal);
      setOrDeleteParam(params, 'orderId', orderId);
      setOrDeleteParam(params, 'palletId', palletId);
      setOrDeleteParam(params, 'palletIdx', palletIdx);
      setOrDeleteParam(params, 'actionType', actionType);
    });
  }, [
    activeSubTab,
    selectedPlanDate,
    analyticsDate,
    analyticsLineFilter,
    analyticsProductFilter,
    productFilter,
    statusFilter,
    priorityFilter,
    filterDateFrom,
    filterDateTo,
    isPlanFiltersOpen,
    isOverviewBarExpanded,
    showShiftTimelineSection,
    showPlanModal,
    editingPlanOrder,
    auditOrderData,
    feasibilityModalData,
    showFloorTransferModal,
    showFixesModal,
    showFloorReceiptsModal,
    showReworkReconcileModal,
    reconcilingOrder,
    showStagedScrapModal,
    showLogFloorScrapModal,
    scrapLogOrder,
    showEndShiftModal,
    showQuickWorkerModal,
    showPalletModal,
    palletTargetOrder,
    editingPalletIndex,
    inspectPalletModal,
    palletThermalModal,
    showPalletPageSetup,
    showBreakModal,
    actionModal,
    adminPalletActionsMenuModal,
    adminReversalModal,
  ]);

  // Subscribe to Cloud Firestore Collections
  useEffect(() => {
    const unsubOrders = onSnapshot(collection(db, 'work_orders'), (snap) => {
      const list = snap.docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((d) => !d.isDeleted);
      setWorkOrders(list);
      setLoading(false);
    });

    const unsubProducts = onSnapshot(collection(db, 'finished_products'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      list.sort((a, b) => (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }));
      setFinishedProducts(list);
    });

    const unsubBoms = onSnapshot(collection(db, 'bom_recipes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      setBomRecipes(list);
    });

    const unsubItems = onSnapshot(collection(db, 'items'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      setItemsMaster(list);
    });

    const unsubWh = onSnapshot(collection(db, 'warehouses'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((w) => w.isActive !== false);
      setWarehouses(list);
    });

    const unsubGrns = onSnapshot(collection(db, 'goods_receipts'), (snap) => {
      setGoodsReceipts(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubTransfers = onSnapshot(collection(db, 'stock_transfers'), (snap) => {
      setTransfers(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      setUsersList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubCategories = onSnapshot(collection(db, 'finished_product_categories'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, key: d.data().key || d.id }));
      setCategories(list);
    });

    const unsubBreaks = onSnapshot(collection(db, 'production_breaks'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setGlobalBreaks(list);
    });

    const unsubProcesses = onSnapshot(collection(db, 'production_processes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (a.processCode || a.code || '').localeCompare(b.processCode || b.code || '', undefined, { numeric: true }));
      setProductionProcesses(list);
    });

    const unsubWorkers = onSnapshot(collection(db, 'employees'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setManualWorkers(list);
    });

    const unsubReturns = onSnapshot(collection(db, 'faulty_fg_returns'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setFaultyReturns(list);
    });

    const unsubStagedFloor = onSnapshot(collection(db, 'staged_floor_materials'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setStagedFloorMaterials(list);
    });

    const unsubTransformations = onSnapshot(collection(db, 'production_transformations'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setTransformations(list);
    });

    const unsubStagedPallets = onSnapshot(collection(db, 'staged_floor_pallets'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setStagedFloorPallets(list);
    });

    const unsubFloorVessels = onSnapshot(collection(db, 'floor_liquid_vessels'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setFloorLiquidVessels(list);
    });

    const unsubTanks = onSnapshot(collection(db, 'liquid_tanks'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setLiquidTanks(list);
    });

    const unsubRecipes = onSnapshot(collection(db, 'intermediate_recipes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      setIntermediateRecipes(list);
    });

    const unsubShifts = onSnapshot(collection(db, 'production_shifts'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setProductionShifts(list);
    }, (err) => console.error('Error fetching production_shifts:', err));

    return () => {
      unsubOrders();
      unsubProducts();
      unsubBoms();
      unsubItems();
      unsubWh();
      unsubGrns();
      unsubTransfers();
      unsubUsers();
      unsubCategories();
      unsubBreaks();
      unsubProcesses();
      unsubWorkers();
      unsubReturns();
      unsubStagedFloor();
      unsubTransformations();
      unsubStagedPallets();
      unsubFloorVessels();
      unsubTanks();
      unsubRecipes();
      unsubShifts();
    };
  }, []);

  // Self-Healing Effect: Automatically detect and repair work orders with duplicate pallet numbers or colliding pallet IDs
  useEffect(() => {
    if (!workOrders || workOrders.length === 0) return;

    const repairDuplicatePallets = async () => {
      for (const order of workOrders) {
        if (!Array.isArray(order.pallets) || order.pallets.length <= 1) continue;

        const seenNumbers = new Set();
        const seenIds = new Set();
        let hasCollision = false;

        for (const p of order.pallets) {
          const num = Number(p.palletNumber);
          const id = p.palletId || `PAL-${order.orderNumber}-P${String(num).padStart(2, '0')}`;
          if (seenNumbers.has(num) || seenIds.has(id)) {
            hasCollision = true;
            break;
          }
          seenNumbers.add(num);
          seenIds.add(id);
        }

        if (hasCollision) {
          console.warn(`[WorkOrders Self-Healing] Found duplicate pallets in order ${order.orderNumber}. Re-indexing...`);

          const usedNums = new Set();
          let currentMax = 0;
          const repairedPallets = [];

          // Find current highest pallet number among all valid pallets
          order.pallets.forEach((p) => {
            const num = Number(p.palletNumber);
            if (num > currentMax) currentMax = num;
          });

          for (let i = 0; i < order.pallets.length; i++) {
            const p = { ...order.pallets[i] };
            let pNum = Number(p.palletNumber) || (i + 1);

            if (!usedNums.has(pNum)) {
              usedNums.add(pNum);
              p.palletNumber = pNum;
              p.palletId = `PAL-${order.orderNumber}-P${String(pNum).padStart(2, '0')}`;
              repairedPallets.push(p);
            } else {
              // Duplicate found: assign next sequential integer
              currentMax += 1;
              pNum = currentMax;
              usedNums.add(pNum);
              p.palletNumber = pNum;
              p.palletId = `PAL-${order.orderNumber}-P${String(pNum).padStart(2, '0')}`;
              repairedPallets.push(p);
            }
          }

          // Update work order document with repaired pallets & resync staged_floor_pallets atomically
          try {
            const repairOps = [
              { op: 'update', col: 'work_orders', id: order.id, data: { pallets: repairedPallets } },
            ];
            const ratio = Number(order.packagingRatio) || 12;
            for (const p of repairedPallets) {
              if (p.isWaitingMaterials || p.stagingStatus === 'waiting_materials' || p.status === 'waiting_materials') continue;
              const pId = p.palletId;
              repairOps.push({
                op: 'set',
                col: 'staged_floor_pallets',
                id: pId,
                merge: true,
                data: {
                  id: pId,
                  palletId: pId,
                  palletNumber: p.palletNumber,
                  workOrderId: order.id,
                  orderNumber: order.orderNumber,
                  finishedProductId: order.finishedProductId,
                  productCode: order.productCode || order.finishedProductId,
                  productNameAr: order.productNameAr,
                  productNameEn: order.productNameEn || '',
                  packagingOptionSuffix: order.packagingOptionSuffix || 'A',
                  packagingOptionNameAr: order.packagingOptionNameAr || '',
                  packagingOptionCode: order.packagingOptionCode || '',
                  packagingRatio: ratio,
                  outputLargeUnit: order.outputLargeUnit || 'كرتونة',
                  outputSmallUnit: order.outputSmallUnit || 'عبوة',
                  qtyLarge: Number(p.qtyLarge || 0),
                  qtySmall: Number(p.qtySmall || (Number(p.qtyLarge || 0) * ratio)),
                  wrappingMachine: p.wrappingMachine || 'wrapping_1',
                  startTime: p.startTime || '',
                  endTime: p.endTime || '',
                  durationMins: p.durationMins || 0,
                  status: p.status || 'completed',
                  stagingStatus: p.stagingStatus || 'staged_on_floor',
                  qcStatus: p.qcStatus || 'passed',
                  productionDate: p.productionDate || order.productionDate || selectedPlanDate,
                  batchStart: p.batchStart || null,
                  batchEnd: p.batchEnd || null,
                  batchRangeDisplay: p.batchRangeDisplay || '',
                  imageUrl: p.imageUrl || '',
                  imageFile: p.imageFile || '',
                },
              });
            }
            await executeFloorOps({
              actionLabel: 'work_order_repair_duplicate_pallets',
              primaryDocId: order.id,
              ops: repairOps,
              currentUser,
            });
            console.log(`[WorkOrders Self-Healing] Successfully repaired order ${order.orderNumber} pallets and synced staged_floor_pallets.`);
          } catch (err) {
            console.error('[WorkOrders Self-Healing] Error repairing pallets:', err);
          }
        }
      }
    };

    repairDuplicatePallets();
  }, [workOrders, selectedPlanDate]);

  // Match Warehouse Helper
  const matchWh = (val, target) => {
    if (!val || !target) return false;
    return val === target.id || val === target.code || val === target.nameAr || val === target.nameEn;
  };

  // Dynamic Production Floor Warehouse Lookup (Avoids static ID hardcoding)
  const factoryWarehouse = useMemo(() => {
    return getFactoryFloorWarehouse(warehouses);
  }, [warehouses]);

  // ----------------------------------------------------
  // DEFECTIVE PRODUCT RETURNS & REWORK METRICS
  // ----------------------------------------------------
  // 1. Pending Production Floor Receipts (Handshake Pending)
  const pendingAcceptanceReturns = useMemo(() => {
    return faultyReturns.filter((r) => r.status === 'pending_acceptance');
  }, [faultyReturns]);

  // 2. Returns Already Received on Floor (Awaiting Rework/Fix)
  const receivedOnFloorReturns = useMemo(() => {
    return faultyReturns.filter((r) => r.status === 'received_on_floor');
  }, [faultyReturns]);

  // 3. Unique Products Ready on Floor for Rework (Aggregated by finishedProductId and packagingOptionSuffix)
  const floorReadyProductsMap = useMemo(() => {
    const map = new Map();
    receivedOnFloorReturns.forEach((voucher) => {
      const items = Array.isArray(voucher.items) && voucher.items.length > 0
        ? voucher.items
        : [{
            finishedProductId: voucher.finishedProductId,
            productCode: voucher.productCode,
            productNameAr: voucher.productNameAr,
            productNameEn: voucher.productNameEn,
            packagingOptionSuffix: voucher.packagingOptionSuffix || 'A',
            packagingOptionNameAr: voucher.packagingOptionNameAr || '',
            packagingOptionCode: voucher.packagingOptionCode || '',
            packagingRatio: voucher.packagingRatio,
            smallUnit: voucher.smallUnit,
            largeUnit: voucher.largeUnit,
            qtySmall: voucher.qtySmall,
            qtyLarge: voucher.qtyLarge,
            printedBatchNo: voucher.printedBatchNo,
            faultTags: voucher.faultTags,
            notes: voucher.notes,
          }];

      items.forEach((item) => {
        if (!item.finishedProductId) return;
        const optSuffix = item.packagingOptionSuffix || 'A';
        const aggKey = `${item.finishedProductId}_${optSuffix}`;
        const existing = map.get(aggKey) || {
          aggKey,
          finishedProductId: item.finishedProductId,
          productCode: item.productCode || item.finishedProductId,
          productNameAr: item.productNameAr || item.finishedProductId,
          productNameEn: item.productNameEn || '',
          packagingOptionSuffix: optSuffix,
          packagingOptionNameAr: item.packagingOptionNameAr || '',
          packagingOptionCode: item.packagingOptionCode || '',
          packagingRatio: Number(item.packagingRatio) || 12,
          smallUnit: item.smallUnit || 'عبوة',
          largeUnit: item.largeUnit || 'كرتونة',
          totalQtySmall: 0,
          totalQtyLarge: 0,
          missingSmallUnits: 0,
          batchCodes: new Set(),
          faultTags: new Set(),
          vouchers: [],
        };

        const itemLarge = Number(item.qtyLarge) || 0;
        const itemSmall = Number(item.qtySmall) || 0;
        existing.totalQtySmall += itemSmall;
        existing.totalQtyLarge += itemLarge;

        const expectedSmallFromLarge = Math.ceil(existing.totalQtyLarge) * existing.packagingRatio;
        if (expectedSmallFromLarge > existing.totalQtySmall) {
          existing.missingSmallUnits = expectedSmallFromLarge - existing.totalQtySmall;
        }

        if (item.printedBatchNo) {
          existing.batchCodes.add(item.printedBatchNo);
        } else if (voucher.printedBatchNo && (!voucher.items || voucher.items.length <= 1)) {
          existing.batchCodes.add(voucher.printedBatchNo);
        }

        if (Array.isArray(item.faultTags) && item.faultTags.length > 0) {
          item.faultTags.forEach((t) => existing.faultTags.add(t));
        } else if (Array.isArray(voucher.faultTags) && (!voucher.items || voucher.items.length <= 1)) {
          voucher.faultTags.forEach((t) => existing.faultTags.add(t));
        }

        if (!existing.vouchers.some((v) => v.id === voucher.id)) {
          existing.vouchers.push({
            id: voucher.id,
            returnDate: voucher.returnDate,
            sourceType: voucher.sourceType,
            notes: voucher.notes,
          });
        }

        map.set(aggKey, existing);
      });
    });
    return map;
  }, [receivedOnFloorReturns]);

  const uniqueProductsAwaitingFixCount = floorReadyProductsMap.size;

  // 4. Products scheduled in current selected plan date
  const scheduledProductIdsToday = useMemo(() => {
    return new Set(
      workOrders
        .filter((o) => o.planDate === selectedPlanDate && o.status !== 'cancelled')
        .map((o) => o.finishedProductId)
        .filter(Boolean)
    );
  }, [workOrders, selectedPlanDate]);

  // 5. Does any defective product match today's scheduled production runs?
  const hasMatchingProductInTodayPlan = useMemo(() => {
    if (floorReadyProductsMap.size === 0) return false;
    for (const prod of floorReadyProductsMap.values()) {
      if (scheduledProductIdsToday.has(prod.finishedProductId)) return true;
    }
    return false;
  }, [floorReadyProductsMap, scheduledProductIdsToday]);

  // 6. Dynamic 3-Color Badge Class for "تصليحات مطلوبة"
  const reworkBadgeColorClass = useMemo(() => {
    if (uniqueProductsAwaitingFixCount === 0) {
      return 'bg-emerald-500 text-white'; // Green when 0
    }
    if (hasMatchingProductInTodayPlan) {
      return 'bg-rose-600 text-white animate-pulse ring-2 ring-rose-300'; // Red when >= 1 matches today's plan
    }
    return 'bg-amber-500 text-white'; // Amber/Yellow when > 0 but none match today's plan
  }, [uniqueProductsAwaitingFixCount, hasMatchingProductInTodayPlan]);

  // 7. Active Staged Floor Materials (Scrap / Vendor Returns awaiting transfer)
  const activeStagedFloorMaterials = useMemo(() => {
    return stagedFloorMaterials.filter((m) => m.status === 'staged_on_floor');
  }, [stagedFloorMaterials]);

  // Compiled Live Stock & FIFO Lots Matrix (Single Source of Truth, including transformations)
  const liveStockMatrix = useMemo(() => {
    return buildLiveStockMatrix({
      itemsMaster,
      warehouses,
      goodsReceipts,
      transfers,
      transformations,
      intermediateRecipes,
    });
  }, [itemsMaster, warehouses, goodsReceipts, transfers, transformations, intermediateRecipes]);

  // Helper to resolve user name for custodian approvals
  const getUserDisplayName = (uId) => {
    if (!uId) return '';
    const u = usersList.find((x) => x.id === uId || x.uid === uId);
    if (!u) return uId;
    return isAr ? (u.nameAr || u.name || uId) : (u.name || u.nameAr || uId);
  };

  // Distinct Finished Goods Warehouses
  const finishedGoodsWarehouses = useMemo(() => {
    return getFinishedGoodsWarehouses(warehouses);
  }, [warehouses]);

  const defaultFinishedGoodsWarehouse = useMemo(() => {
    return finishedGoodsWarehouses[0] || warehouses.find((w) => w.classification === 'finished_goods') || null;
  }, [finishedGoodsWarehouses, warehouses]);

  // Active Staged Floor Pallets (Awaiting Transfer to Finished Goods Warehouse)
  const activeStagedFloorPallets = useMemo(() => {
    return stagedFloorPallets.filter((p) => p.status === 'staged_on_floor' || !p.status);
  }, [stagedFloorPallets]);

  // Grouped Staged Pallets by Product Name & Unique Packaging Option
  const groupedStagedPallets = useMemo(() => {
    const groups = {};
    activeStagedFloorPallets.forEach((pallet) => {
      const pId = pallet.finishedProductId || pallet.itemCode || 'UNKNOWN';
      const suffix = pallet.packagingOptionSuffix || pallet.variantSuffix || 'A';
      const groupKey = `${pId}_${suffix}`;
      if (!groups[groupKey]) {
        groups[groupKey] = {
          groupKey,
          finishedProductId: pId,
          productCode: pallet.productCode || pId,
          productNameAr: pallet.productNameAr || pId,
          productNameEn: pallet.productNameEn || '',
          packagingOptionSuffix: suffix,
          packagingOptionNameAr: pallet.packagingOptionNameAr || '',
          packagingOptionCode: pallet.packagingOptionCode || '',
          packagingRatio: Number(pallet.packagingRatio) || 12,
          outputLargeUnit: pallet.outputLargeUnit || 'كرتونة',
          outputSmallUnit: pallet.outputSmallUnit || 'عبوة',
          totalPallets: 0,
          totalQtyLarge: 0,
          totalQtySmall: 0,
          pallets: [],
        };
      }
      groups[groupKey].totalPallets += 1;
      groups[groupKey].totalQtyLarge += Number(pallet.qtyLarge || 0);
      groups[groupKey].totalQtySmall += Number(pallet.qtySmall || 0);
      groups[groupKey].pallets.push(pallet);
    });
    return Object.values(groups);
  }, [activeStagedFloorPallets]);

  // Floor Movements Awaiting Custodian Verification
  const pendingFloorTransfers = useMemo(() => {
    const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';
    return transfers.filter((t) => 
      t.status === 'pending_custodian_verification' && 
      (t.sourceWarehouse === factoryWhId || matchWh(t.sourceWarehouse, factoryWarehouse) || t.id?.startsWith('TRN-FG-') || t.id?.startsWith('TRN-SCRAP-'))
    );
  }, [transfers, factoryWarehouse]);

  // -------------------------------------------------------------------------
  // SMART VARIANT & LOT AUTO-SELECTION ENGINE
  // Scope for stock balance: Total Company Stock across all warehouses (Option C)
  // Preferred fallback when out of stock: Leave blank for operator (Option B)
  // Oldest FIFO LOT auto-pick: If oldest active lot has enough stock, auto-pick; else leave blank
  // -------------------------------------------------------------------------
  const resolveSmartComponentSelection = (comp, neededQty, currentSelection = null) => {
    const itemId = comp.itemId;
    const itemDoc = itemsMaster.find((itm) => itm.code === itemId || itm.id === itemId);
    const variationsList = itemDoc?.variations || [];

    // Clean BOM suffix and policies
    const cleanBomSuffix = comp.variantCode ? String(comp.variantCode).replace(`${itemId}-`, '') : '';
    const isBomMandatory = Boolean(cleanBomSuffix && comp.variantPolicy === 'mandatory');
    const isBomPreferred = Boolean(cleanBomSuffix && (comp.variantPolicy === 'preferred' || !comp.variantPolicy));

    // All active lots for this item across all warehouses (Total Company Stock - Option C)
    const allItemLots = Object.values(liveStockMatrix?.lotMap || {}).filter(
      (l) => (l.itemId === itemId || l.itemId === itemDoc?.code) && Number(l.availableQty) > 0
    );

    // Helper: calculate total available stock for a variant suffix across all warehouses
    const getVariantTotalStock = (vSuffix) => {
      if (!vSuffix) return 0;
      const fullCode = `${itemId}-${vSuffix}`;
      return allItemLots
        .filter((l) => l.variantCode === fullCode || l.variantCode === vSuffix)
        .reduce((sum, l) => sum + (Number(l.availableQty) || 0), 0);
    };

    // 1. AUTO-RESOLVE VARIANT
    let autoVariantSuffix = '';
    let isAutoPickVariant = false;
    let variantReason = '';

    if (isBomMandatory) {
      autoVariantSuffix = cleanBomSuffix;
      isAutoPickVariant = true;
      variantReason = 'mandatory';
    } else if (isBomPreferred) {
      const prefStock = getVariantTotalStock(cleanBomSuffix);
      if (neededQty > 0 && prefStock >= neededQty) {
        autoVariantSuffix = cleanBomSuffix;
        isAutoPickVariant = true;
        variantReason = 'preferred_sufficient';
      } else {
        // Preferred variant has insufficient stock -> Leave BLANK for operator to decide (Option B)
        autoVariantSuffix = '';
        variantReason = 'preferred_insufficient';
      }
    } else {
      // Generic BOM (no variant specified)
      if (variationsList.length === 0) {
        autoVariantSuffix = '';
        variantReason = 'generic_item';
      } else {
        const qualifyingVariants = variationsList.filter((v) => {
          const vStock = getVariantTotalStock(v.suffix);
          return neededQty > 0 && vStock >= neededQty;
        });

        if (qualifyingVariants.length === 1) {
          autoVariantSuffix = qualifyingVariants[0].suffix;
          isAutoPickVariant = true;
          variantReason = 'single_sufficient';
        } else if (qualifyingVariants.length > 1) {
          autoVariantSuffix = '';
          variantReason = 'multiple_sufficient';
        } else {
          autoVariantSuffix = '';
          variantReason = 'none_sufficient';
        }
      }
    }

    // Determine final effective variant suffix
    const hasUserVariantChoice = currentSelection && currentSelection.variantCode !== undefined;
    const effectiveVariantSuffix = isBomMandatory
      ? cleanBomSuffix
      : (hasUserVariantChoice ? currentSelection.variantCode : autoVariantSuffix);

    // 2. AUTO-RESOLVE LOT (FIFO)
    const effectiveVariantFullCode = effectiveVariantSuffix ? `${itemId}-${effectiveVariantSuffix}` : '';
    const variantLots = effectiveVariantFullCode
      ? allItemLots.filter((l) => l.variantCode === effectiveVariantFullCode || l.variantCode === effectiveVariantSuffix)
      : (variationsList.length === 0 ? allItemLots : []);

    // Sort chronologically ascending (oldest FIFO first)
    variantLots.sort((a, b) => (a.receivedDate || a.date || '').localeCompare(b.receivedDate || b.date || ''));

    let autoLotNumber = '';
    let isAutoPickLot = false;
    let lotReason = '';

    const oldestLot = variantLots[0];
    if (oldestLot && neededQty > 0 && Number(oldestLot.availableQty) >= neededQty) {
      autoLotNumber = oldestLot.lotNumber;
      isAutoPickLot = true;
      lotReason = 'oldest_sufficient';
    } else if (oldestLot) {
      autoLotNumber = '';
      lotReason = 'oldest_insufficient';
    } else {
      autoLotNumber = '';
      lotReason = 'no_active_lots';
    }

    // If user explicitly chose a LOT and it belongs to this variant, keep it
    const hasUserLotChoice = currentSelection && currentSelection.selectedLot !== undefined;
    const isUserLotInVariant = hasUserLotChoice && (!currentSelection.selectedLot || variantLots.some((l) => l.lotNumber === currentSelection.selectedLot));

    const effectiveLotNumber = (hasUserLotChoice && isUserLotInVariant)
      ? currentSelection.selectedLot
      : autoLotNumber;

    return {
      variantSuffix: effectiveVariantSuffix,
      lotNumber: effectiveLotNumber,
      isAutoPickVariant,
      variantReason,
      isAutoPickLot,
      lotReason,
      isBomMandatory,
      isBomPreferred,
      cleanBomSuffix,
      variantLots,
      variationsList,
      oldestLot,
    };
  };

  // Helper to resolve live available floor & company stock for an item/variant from liveStockMatrix (Unified Source of Truth)
  const getComponentLiveStock = (comp, componentSelections = null) => {
    const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';
    const allLots = Object.values(liveStockMatrix?.lotMap || {});
    const itemLots = allLots.filter((l) => l.itemId === comp.itemId && l.availableQty > 0);

    const cleanBomSuffix = comp.variantCode ? comp.variantCode.replace(`${comp.itemId}-`, '') : '';
    const isBomMandatory = Boolean(cleanBomSuffix && comp.variantPolicy === 'mandatory');

    const sel = componentSelections?.[comp.itemId] || {};
    const selectedVariantSuffix = isBomMandatory
      ? cleanBomSuffix
      : (sel.variantCode !== undefined ? sel.variantCode : '');

    const targetVariantCode = selectedVariantSuffix ? `${comp.itemId}-${selectedVariantSuffix}` : null;

    let matchingLots = itemLots;
    if (sel.selectedLot) {
      const lotMatches = itemLots.filter((l) => l.lotNumber === sel.selectedLot);
      if (lotMatches.length > 0) {
        matchingLots = lotMatches;
      }
    } else if (targetVariantCode) {
      const varMatches = itemLots.filter((l) => l.variantCode === targetVariantCode || l.variantCode === selectedVariantSuffix);
      if (varMatches.length > 0 || isBomMandatory) {
        matchingLots = varMatches;
      }
    }

    const floorStock = matchingLots
      .filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse))
      .reduce((sum, l) => sum + l.availableQty, 0);

    const totalCompanyStock = matchingLots.reduce((sum, l) => sum + l.availableQty, 0);

    return { floorStock, totalCompanyStock, targetVariantCode };
  };

  // BOM Material Feasibility Engine (Unified Source of Truth from liveStockMatrix, with Optional Commitments Map)
  const evaluateBomFeasibility = (
    bomRecipeId,
    plannedQtyLarge,
    componentSelections = null,
    commitmentsMap = null
  ) => {
    if (!bomRecipeId) return { status: 'no_bom', labelAr: 'بدون تركيبة', labelEn: 'No BOM', color: 'slate', components: [] };
    const recipe = bomRecipes.find((b) => b.code === bomRecipeId || b.id === bomRecipeId);
    if (!recipe || !Array.isArray(recipe.components) || recipe.components.length === 0) {
      return { status: 'no_bom', labelAr: 'بدون تركيبة', labelEn: 'No BOM', color: 'slate', components: [] };
    }

    let isFullyOnFloor = true;
    let isAvailableOverall = true;

    const componentsStatus = recipe.components.map((comp) => {
      const neededQty = Number(comp.standardQty || 1) * Number(plannedQtyLarge || 1);
      const currentSel = componentSelections?.[comp.itemId];
      const smartSel = resolveSmartComponentSelection(comp, neededQty, currentSel);

      const effectiveSelections = {
        ...(componentSelections || {}),
        [comp.itemId]: {
          variantCode: smartSel.variantSuffix,
          selectedLot: smartSel.lotNumber,
        }
      };

      const { floorStock: rawFloorStock, totalCompanyStock: rawCompanyStock, targetVariantCode } = getComponentLiveStock(comp, effectiveSelections);

      const varKey = targetVariantCode || comp.itemId;
      const priorReservedFloor = commitmentsMap
        ? ((commitmentsMap.byVariant?.[varKey] || 0) + (commitmentsMap.byItem?.[comp.itemId] || 0))
        : 0;
      const priorReservedCompany = priorReservedFloor;

      const effectiveFloorStock = Math.max(0, rawFloorStock - priorReservedFloor);
      const effectiveCompanyStock = Math.max(0, rawCompanyStock - priorReservedCompany);

      const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
      const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
      const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
      const isPipeFeeding = isMFlagged ||
        floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
        ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

      const isSufficientOnFloor = isPipeFeeding ? true : (effectiveFloorStock >= neededQty);
      const isSufficientOverall = isPipeFeeding ? true : (effectiveCompanyStock >= neededQty);

      if (!isSufficientOnFloor) isFullyOnFloor = false;
      if (!isSufficientOverall) isAvailableOverall = false;

      return {
        itemId: comp.itemId,
        variantCode: comp.variantCode || targetVariantCode,
        variantPolicy: comp.variantPolicy || null,
        materialNameAr: comp.materialNameAr || comp.itemId,
        specs: comp.specs || '',
        standardQty: Number(comp.standardQty || 1),
        neededQty,
        floorStock: effectiveFloorStock,
        rawFloorStock,
        priorReservedFloor,
        totalCompanyStock: effectiveCompanyStock,
        rawCompanyStock,
        priorReservedCompany,
        unit: comp.unit || 'عبوة',
        isSufficientOnFloor,
        isSufficientOverall,
        transferDeficit: isPipeFeeding ? 0 : Math.max(0, neededQty - effectiveFloorStock),
        shortageDeficit: isPipeFeeding ? 0 : Math.max(0, neededQty - effectiveCompanyStock),
        isMFlagged,
        isPipeFeeding,
        smartSel,
      };
    });

    if (isFullyOnFloor) {
      return { status: 'floor_ready', labelAr: 'جاهز بالصالة', labelEn: 'Floor Ready', color: 'emerald', components: componentsStatus };
    }
    if (isAvailableOverall) {
      return { status: 'transfer_needed', labelAr: 'يتطلب تحويل', labelEn: 'Transfer Needed', color: 'amber', components: componentsStatus };
    }
    return { status: 'shortage', labelAr: 'عجز خامات', labelEn: 'Shortage', color: 'rose', components: componentsStatus };
  };

  // -------------------------------------------------------------------------
  // SEQUENCE-AWARE WATERFALL FEASIBILITY ENGINE (Order Waterfall Allocation)
  // -------------------------------------------------------------------------
  const sequentialPlanFeasibilityMap = useMemo(() => {
    // 1. Filter active orders for the selected plan date
    const dateOrders = workOrders.filter(
      (o) => o.planDate === selectedPlanDate && o.status !== 'cancelled'
    );
    if (dateOrders.length === 0) return {};

    // 2. Sort by execution sequence (importanceRank), tie-break by orderNumber / id
    const sorted = [...dateOrders].sort((a, b) => {
      const rankA = Number(a.importanceRank) || 0;
      const rankB = Number(b.importanceRank) || 0;
      if (rankA !== rankB) return rankA - rankB;
      return (a.orderNumber || a.id || '').localeCompare(b.orderNumber || b.id || '');
    });

    // 3. Running tallies of allocated stock from the physical pool
    const allocatedFloorByVariant = {};
    const allocatedFloorByItem = {};
    const allocatedCompanyByVariant = {};
    const allocatedCompanyByItem = {};
    const resultMap = {};

    sorted.forEach((order) => {
      if (order.status === 'completed') {
        resultMap[order.id] = {
          status: 'floor_ready',
          labelAr: 'مكتمل',
          labelEn: 'Completed',
          color: 'emerald',
          components: [],
        };
        return;
      }

      if (!order.bomRecipeId) {
        resultMap[order.id] = {
          status: 'no_bom',
          labelAr: 'بدون تركيبة',
          labelEn: 'No BOM',
          color: 'slate',
          components: [],
        };
        return;
      }

      const recipe = bomRecipes.find((b) => b.code === order.bomRecipeId || b.id === order.bomRecipeId);
      if (!recipe || !Array.isArray(recipe.components) || recipe.components.length === 0) {
        resultMap[order.id] = {
          status: 'no_bom',
          labelAr: 'بدون تركيبة',
          labelEn: 'No BOM',
          color: 'slate',
          components: [],
        };
        return;
      }

      const ratio = Number(order.packagingRatio) || 12;
      const pallets = order.pallets || [];
      const producedLarge = order.totalProducedQtyLarge != null
        ? Number(order.totalProducedQtyLarge)
        : (pallets.length > 0
            ? pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0)
            : (Number(order.totalProducedQtySmall || 0) / ratio));

      const plannedLarge = Number(order.plannedQtyLarge || 0);
      const remainingLarge = Math.max(0, plannedLarge - producedLarge);

      let isFullyOnFloor = true;
      let isAvailableOverall = true;

      const componentsStatus = recipe.components.map((comp) => {
        const stdQty = Number(comp.standardQty || 1);
        const neededQty = remainingLarge * stdQty;

        const { floorStock: rawFloorStock, totalCompanyStock: rawCompanyStock, targetVariantCode } = getComponentLiveStock(comp, order.componentSelections);

        const varKey = targetVariantCode || comp.itemId;
        const priorReservedFloor = (allocatedFloorByVariant[varKey] || 0) + (allocatedFloorByItem[comp.itemId] || 0);
        const priorReservedCompany = (allocatedCompanyByVariant[varKey] || 0) + (allocatedCompanyByItem[comp.itemId] || 0);

        const effectiveFloorStock = Math.max(0, rawFloorStock - priorReservedFloor);
        const effectiveCompanyStock = Math.max(0, rawCompanyStock - priorReservedCompany);

        const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
        const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
        const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
        const isPipeFeeding = isMFlagged ||
          floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
          ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

        const isSufficientOnFloor = isPipeFeeding ? true : (effectiveFloorStock >= neededQty);
        const isSufficientOverall = isPipeFeeding ? true : (effectiveCompanyStock >= neededQty);

        if (!isSufficientOnFloor) isFullyOnFloor = false;
        if (!isSufficientOverall) isAvailableOverall = false;

        // Allocate this order's neededQty into the waterfall pool for subsequent orders (skip pipe feeding)
        if (!isPipeFeeding) {
          if (targetVariantCode) {
            allocatedFloorByVariant[varKey] = (allocatedFloorByVariant[varKey] || 0) + neededQty;
            allocatedCompanyByVariant[varKey] = (allocatedCompanyByVariant[varKey] || 0) + neededQty;
          } else {
            allocatedFloorByItem[comp.itemId] = (allocatedFloorByItem[comp.itemId] || 0) + neededQty;
            allocatedCompanyByItem[comp.itemId] = (allocatedCompanyByItem[comp.itemId] || 0) + neededQty;
          }
        }

        return {
          itemId: comp.itemId,
          variantCode: comp.variantCode || targetVariantCode,
          variantPolicy: comp.variantPolicy || null,
          materialNameAr: comp.materialNameAr || comp.itemId,
          specs: comp.specs || '',
          standardQty: stdQty,
          neededQty,
          floorStock: effectiveFloorStock,
          rawFloorStock,
          priorReservedFloor,
          totalCompanyStock: effectiveCompanyStock,
          rawCompanyStock,
          priorReservedCompany,
          unit: comp.unit || 'عبوة',
          isSufficientOnFloor,
          isSufficientOverall,
          transferDeficit: isMFlagged ? 0 : Math.max(0, neededQty - effectiveFloorStock),
          shortageDeficit: Math.max(0, neededQty - effectiveCompanyStock),
          isMFlagged,
        };
      });

      let status = 'shortage';
      let labelAr = 'عجز خامات';
      let labelEn = 'Shortage';
      let color = 'rose';

      if (isFullyOnFloor) {
        status = 'floor_ready';
        labelAr = 'جاهز بالصالة';
        labelEn = 'Floor Ready';
        color = 'emerald';
      } else if (isAvailableOverall) {
        status = 'transfer_needed';
        labelAr = 'يتطلب تحويل';
        labelEn = 'Transfer Needed';
        color = 'amber';
      }

      resultMap[order.id] = {
        status,
        labelAr,
        labelEn,
        color,
        components: componentsStatus,
      };
    });

    return resultMap;
  }, [workOrders, selectedPlanDate, bomRecipes, itemsMaster, liveStockMatrix, factoryWarehouse, warehouses]);

  // Aggregated Plan Materials Requirements & Stock Balance Engine across all scheduled orders for the day (Specific Variant & LOT aware)
  const dailyPlanMaterialsOverview = useMemo(() => {
    const activePlanOrders = workOrders.filter(
      (o) => o.planDate === selectedPlanDate && o.status !== 'cancelled'
    );
    if (activePlanOrders.length === 0) return { list: [], totalReady: 0, totalTransfer: 0, totalShortage: 0 };

    const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';
    const compMap = new Map();
    const allLots = Object.values(liveStockMatrix?.lotMap || {});

    activePlanOrders.forEach((order) => {
      const recipe = bomRecipes.find((b) => b.code === order.bomRecipeId || b.id === order.bomRecipeId);
      if (!recipe || !Array.isArray(recipe.components)) return;

      const plannedCartons = Number(order.plannedQtyLarge || 0);

      recipe.components.forEach((comp) => {
        const stdQty = Number(comp.standardQty || 1);
        const neededSmall = plannedCartons * stdQty;

        const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
        const variationsList = itemDoc?.variations || [];
        const cleanBomSuffix = comp.variantCode ? comp.variantCode.replace(`${comp.itemId}-`, '') : '';
        const isBomMandatory = Boolean(cleanBomSuffix && comp.variantPolicy === 'mandatory');

        // Active lots for this item
        const activeLots = allLots.filter((l) => l.itemId === comp.itemId && l.availableQty > 0);

        // Resolve componentSelection from order
        const sel = order.componentSelections?.[comp.itemId] || {};

        let selectedVariantSuffix = '';
        if (isBomMandatory) {
          selectedVariantSuffix = cleanBomSuffix;
        } else if (sel.variantCode !== undefined && sel.variantCode !== '') {
          selectedVariantSuffix = sel.variantCode;
        } else if (cleanBomSuffix) {
          selectedVariantSuffix = cleanBomSuffix;
        } else {
          const sortedLots = [...activeLots].sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));
          selectedVariantSuffix = sortedLots[0]?.variantCode ? sortedLots[0].variantCode.replace(`${comp.itemId}-`, '') : '';
        }

        const selectedVariantFullCode = selectedVariantSuffix ? `${comp.itemId}-${selectedVariantSuffix}` : '';
        const selectedVariantObj = variationsList.find(
          (v) => v.suffix === selectedVariantSuffix || v.variantCode === selectedVariantFullCode
        );

        // Resolve LOT
        const variantLots = selectedVariantFullCode
          ? activeLots.filter((l) => l.variantCode === selectedVariantFullCode)
          : activeLots;
        variantLots.sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));
        const defaultLotNo = variantLots[0]?.lotNumber || '';
        const resolvedLotNumber = sel.selectedLot || defaultLotNo || '';
        const isManualLot = Boolean(sel.selectedLot);

        // Packaging and Units
        const packagingRatio = Number(selectedVariantObj?.packagingRatio || itemDoc?.packagingRatio || 1);
        const largeUnitName = selectedVariantObj?.largeUnitName || itemDoc?.largeUnitName || (isAr ? 'كرتونة' : 'Carton');
        const smallUnit = comp.unit || selectedVariantObj?.smallUnit || itemDoc?.smallUnit || (isAr ? 'عبوة' : 'Unit');
        const materialNameAr = comp.materialNameAr || itemDoc?.nameAr || comp.itemId;
        const materialNameEn = itemDoc?.nameEn || materialNameAr;
        const specsText = selectedVariantObj
          ? ((selectedVariantObj.specs || []).map((s) => `${s.label}: ${s.value}`).join(' • ') || selectedVariantObj.mergedSpecs || '')
          : (itemDoc?.mergedSpecs || '');
        const supplierName = selectedVariantObj?.supplierName || '';

        // Detect if item is M-Flagged (In-House Manufactured Intermediate Liquid supplied via pipes)
        const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flags ? [itemDoc.flags] : []);
        const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
        const isPipeFeeding = isMFlagged ||
          floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
          ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

        // Composite key grouping: Same Item + Same Variant + Same LOT
        const key = `${comp.itemId}___${selectedVariantSuffix || 'GENERIC'}___${resolvedLotNumber || 'FIFO'}`;

        if (!compMap.has(key)) {
          compMap.set(key, {
            key,
            itemId: comp.itemId,
            isMFlagged,
            isPipeFeeding,
            materialNameAr,
            materialNameEn,
            variantSuffix: selectedVariantSuffix,
            variantFullCode: selectedVariantFullCode,
            variantObj: selectedVariantObj,
            specsText,
            supplierName,
            lotNumber: resolvedLotNumber,
            isManualLot,
            packagingRatio,
            largeUnitName,
            smallUnit,
            totalRequiredSmall: 0,
            orderRefs: new Set(),
          });
        }

        const entry = compMap.get(key);
        entry.totalRequiredSmall += neededSmall;
        entry.orderRefs.add(order.orderNumber || order.id);
      });
    });

    const list = Array.from(compMap.values()).map((c) => {
      let floorStockSmall = 0;
      let totalCompanyStockSmall = 0;

      const itemLots = allLots.filter((l) => l.itemId === c.itemId && l.availableQty > 0);

      if (c.lotNumber && c.lotNumber !== 'FIFO') {
        const matchingLots = itemLots.filter((l) => l.lotNumber === c.lotNumber);
        floorStockSmall = matchingLots
          .filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse))
          .reduce((sum, l) => sum + l.availableQty, 0);
        totalCompanyStockSmall = matchingLots.reduce((sum, l) => sum + l.availableQty, 0);
      } else if (c.variantFullCode) {
        const matchingLots = itemLots.filter((l) => l.variantCode === c.variantFullCode);
        floorStockSmall = matchingLots
          .filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse))
          .reduce((sum, l) => sum + l.availableQty, 0);
        totalCompanyStockSmall = matchingLots.reduce((sum, l) => sum + l.availableQty, 0);
      } else {
        floorStockSmall = itemLots
          .filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse))
          .reduce((sum, l) => sum + l.availableQty, 0);
        totalCompanyStockSmall = itemLots.reduce((sum, l) => sum + l.availableQty, 0);
      }

      const ratio = c.packagingRatio || 1;
      const totalRequiredSmall = c.totalRequiredSmall;
      const totalRequiredLarge = Number((totalRequiredSmall / ratio).toFixed(2));
      const floorStockLarge = Number((floorStockSmall / ratio).toFixed(2));
      const totalCompanyStockLarge = Number((totalCompanyStockSmall / ratio).toFixed(2));

      const deficitSmall = Math.max(0, totalRequiredSmall - floorStockSmall);
      const deficitLarge = Number((deficitSmall / ratio).toFixed(2));
      const deficitLargeCeiled = deficitSmall > 0 ? Math.ceil(deficitSmall / ratio) : 0;
      const deficitSmallCeiled = deficitLargeCeiled * ratio;

      const diffFloorSmall = floorStockSmall - totalRequiredSmall;
      const diffFloorLarge = Number((diffFloorSmall / ratio).toFixed(2));
      const diffCompanySmall = totalCompanyStockSmall - totalRequiredSmall;
      const diffCompanyLarge = Number((diffCompanySmall / ratio).toFixed(2));

      let status = 'floor_ready';
      if (c.isPipeFeeding || c.isMFlagged) {
        // Continuous supply via pipes parallel to production run (not a warehouse staging deficit)
        status = 'pipe_supply';
      } else if (floorStockSmall < totalRequiredSmall) {
        status = totalCompanyStockSmall >= totalRequiredSmall ? 'transfer_needed' : 'shortage';
      }

      return {
        ...c,
        orderRefsList: Array.from(c.orderRefs),
        floorStockSmall,
        floorStockLarge,
        totalCompanyStockSmall,
        totalCompanyStockLarge,
        totalRequiredLarge,
        deficitSmall,
        deficitLarge,
        deficitLargeCeiled,
        deficitSmallCeiled,
        diffFloorSmall,
        diffFloorLarge,
        diffCompanySmall,
        diffCompanyLarge,
        status,
      };
    });

    list.sort((a, b) => {
      const statusWeight = { shortage: 1, transfer_needed: 2, pipe_supply: 3, floor_ready: 4 };
      return (statusWeight[a.status] || 4) - (statusWeight[b.status] || 4);
    });

    const totalReady = list.filter((c) => !c.isPipeFeeding && !c.isMFlagged && c.status === 'floor_ready').length;
    const totalTransfer = list.filter((c) => !c.isPipeFeeding && !c.isMFlagged && c.status === 'transfer_needed').length;
    const totalShortage = list.filter((c) => !c.isPipeFeeding && !c.isMFlagged && c.status === 'shortage').length;
    const totalPipeSupply = list.filter((c) => c.isPipeFeeding || c.isMFlagged).length;

    return { list, totalReady, totalTransfer, totalShortage, totalPipeSupply };
  }, [workOrders, selectedPlanDate, bomRecipes, liveStockMatrix, itemsMaster, factoryWarehouse, warehouses, isAr]);

  // Generate Sequential MO ID
  const generateOrderNumber = (dateString) => {
    const cleanDate = (dateString || selectedPlanDate).replace(/-/g, '');
    const prefix = `MO-${cleanDate}`;
    const dateOrders = workOrders.filter((o) => (o.orderNumber || o.id || '').startsWith(prefix));
    const nextSeq = String(dateOrders.length + 1).padStart(2, '0');
    return `${prefix}-${nextSeq}`;
  };

  // Concurrency detection: count orders per sequence number on active shift date
  const sequenceCountsOnSelectedDate = useMemo(() => {
    const counts = {};
    workOrders
      .filter((o) => o.planDate === selectedPlanDate && o.status !== 'cancelled')
      .forEach((o) => {
        const rank = Number(o.importanceRank) || 1;
        counts[rank] = (counts[rank] || 0) + 1;
      });
    return counts;
  }, [workOrders, selectedPlanDate]);

  // Quick-swap/step sequence directly from table (# column)
  const handleQuickStepSequence = async (order, delta) => {
    const newRank = Math.max(1, (Number(order.importanceRank) || 1) + delta);
    if (newRank === Number(order.importanceRank)) return;

    try {
      await executeFloorOps({
        actionLabel: 'work_order_rank_updated',
        primaryDocId: order.id,
        ops: [{ op: 'set', col: 'work_orders', id: order.id, merge: true, data: { importanceRank: newRank } }],
        currentUser,
      });
    } catch (err) {
      console.error('Error updating order sequence:', err);
    }
  };

  // Generate Next Transfer ID (TRN-YYYYMMDDXX)
  const generateTransferId = () => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const datePrefix = `TRN-${yyyy}${mm}${dd}`;

    const todaysTransfers = transfers.filter((t) => t.id && t.id.startsWith(datePrefix));
    let maxSeq = 0;
    todaysTransfers.forEach((t) => {
      const seqPart = parseInt(t.id.slice(datePrefix.length), 10);
      if (!isNaN(seqPart) && seqPart > maxSeq) maxSeq = seqPart;
    });

    return `${datePrefix}${String(maxSeq + 1).padStart(2, '0')}`;
  };

  // Open Pre-Filled Floor Transfer Modal Locked to Production Floor WH
  const handleOpenFloorTransferModal = () => {
    const activePlanOrders = workOrders.filter(
      (o) => o.planDate === selectedPlanDate && o.status !== 'cancelled'
    );
    const moRefs = activePlanOrders.map((o) => o.orderNumber || o.id).join(', ');
    const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';
    const rawWarehouses = getRawStorageWarehouses(warehouses);
    const defaultSrcWh = rawWarehouses.find((w) => (w.id || w.code) !== factoryWhId) || warehouses[0];
    const srcWhId = defaultSrcWh?.id || defaultSrcWh?.code || '';

    // Extract lines for materials with positive floor deficit (deficitSmall > 0)
    // and exclude M-flagged items (liquids continuous pipe feed)
    const prefilledLines = [];

    dailyPlanMaterialsOverview.list.forEach((mat) => {
      // Exclude zero-deficit items and M-flagged items
      if (mat.isMFlagged || mat.deficitSmall <= 0) return;

      const ratio = Number(mat.packagingRatio || 1);

      // Query FIFO lot in source warehouse for this specific variant
      const activeLots = Object.values(liveStockMatrix?.lotMap || {}).filter(
        (l) => l.itemId === mat.itemId && (mat.variantFullCode ? l.variantCode === mat.variantFullCode : true) && (l.warehouseId === srcWhId || matchWh(l.warehouseId, defaultSrcWh)) && l.availableQty > 0
      );
      activeLots.sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));

      // Check if planning assigned a specific lot that exists in source warehouse
      const matchingAssignedLot = activeLots.find((l) => l.lotNumber === mat.lotNumber);
      const pickedLot = matchingAssignedLot || activeLots[0];

      // Default row strategy: 'ceil' (Round up to nearest whole pack)
      const ceiledPacks = mat.deficitLargeCeiled;
      const ceiledUnits = mat.deficitSmallCeiled;

      prefilledLines.push({
        itemId: mat.itemId,
        variantCode: mat.variantFullCode || mat.itemId,
        code: mat.variantFullCode || mat.itemId,
        variantSuffix: mat.variantSuffix,
        nameAr: mat.materialNameAr,
        nameEn: mat.materialNameEn,
        specs: mat.specsText,
        smallUnit: mat.smallUnit,
        largeUnitName: mat.largeUnitName,
        packagingRatio: ratio,
        exactDeficitSmall: mat.deficitSmall,
        exactDeficitLarge: mat.deficitLarge,
        ceiledLargePacks: ceiledPacks,
        ceiledSmallUnits: ceiledUnits,
        calcStrategy: 'ceil',
        qtySmallUnits: ceiledUnits,
        qtyLargeUnits: ceiledPacks,
        lotNumber: pickedLot?.lotNumber || (mat.lotNumber !== 'FIFO' ? mat.lotNumber : ''),
        unitPrice: pickedLot?.unitPrice || 0,
        currency: pickedLot?.currency || 'EGP',
        receivedDate: pickedLot?.receivedDate || '',
        supplierId: pickedLot?.supplierId || '',
        supplierName: pickedLot?.supplierName || mat.supplierName || '',
        supplierBatchNo: pickedLot?.supplierBatchNo || '',
        productionDate: pickedLot?.productionDate || '',
        expiryDate: pickedLot?.expiryDate || '',
      });
    });

    setFloorTransferData({
      sourceWarehouse: srcWhId,
      targetWarehouse: factoryWhId,
      transferDate: selectedPlanDate,
      productionOrderRef: moRefs,
      notes: isAr 
        ? `إذن تحويل خامات لتغذية خطة إنتاج تاريخ ${selectedPlanDate} لأوامر التشغيل: (${moRefs})`
        : `Materials transfer for production plan ${selectedPlanDate} - Orders: (${moRefs})`,
      lines: prefilledLines,
    });

    setShowFloorTransferModal(true);
  };

  // Toggle row-level calculation strategy between 'ceil' (round up whole pack) and 'exact' (exact deficit)
  const handleToggleRowStrategy = (rowIdx, newStrategy) => {
    setFloorTransferData((prev) => {
      const updatedLines = [...prev.lines];
      const line = updatedLines[rowIdx];
      if (!line) return prev;

      const isCeil = newStrategy === 'ceil';
      const qSmall = isCeil
        ? (line.ceiledSmallUnits ?? line.qtySmallUnits)
        : (line.exactDeficitSmall ?? line.qtySmallUnits);
      const qLarge = isCeil
        ? (line.ceiledLargePacks ?? line.qtyLargeUnits)
        : (line.exactDeficitLarge ?? line.qtyLargeUnits);

      updatedLines[rowIdx] = {
        ...line,
        calcStrategy: newStrategy,
        qtySmallUnits: qSmall,
        qtyLargeUnits: qLarge,
      };

      return {
        ...prev,
        lines: updatedLines,
      };
    });
  };

  // Submit Floor Transfer Order to Cloud Firestore
  const handleSaveFloorTransfer = async (e) => {
    e.preventDefault();
    if (!floorTransferData.sourceWarehouse || !floorTransferData.targetWarehouse) {
      showAlert({ message: isAr ? 'يرجى تحديد مخزن الصرف ومخزن الوجهة.' : 'Please select source and destination warehouses.', variant: 'warning' });
      return;
    }
    if (floorTransferData.lines.length === 0) {
      showAlert({ message: isAr ? 'يجب إضافة خامة واحدة على الأقل للتحويل.' : 'Add at least one item to transfer.', variant: 'warning' });
      return;
    }

    setIsSaving(true);
    try {
      const newTrnId = generateTransferId();
      const todayIso = new Date().toISOString().split('T')[0];
      const isDateDifferentFromToday = floorTransferData.transferDate !== todayIso;

      const srcWh = warehouses.find((w) => w.id === floorTransferData.sourceWarehouse || w.code === floorTransferData.sourceWarehouse);
      const tgtWh = warehouses.find((w) => w.id === floorTransferData.targetWarehouse || w.code === floorTransferData.targetWarehouse);
      const srcCustodianId = srcWh?.responsibleUserId || '';
      const tgtCustodianId = tgtWh?.responsibleUserId || '';
      const isAuthorizedDirectly = isGeneralAdmin || (srcCustodianId && tgtCustodianId && srcCustodianId === tgtCustodianId && currentUserId === srcCustodianId);

      let initialStatus = 'completed';
      let requiredVerifierId = '';
      let auditAction = 'transfer_created_from_plan';
      let auditNoteAr = `تم إنشاء وتحويل الخامات آلياً لتغذية صالة الإنتاج لأوامر التشغيل (${floorTransferData.productionOrderRef})`;
      let auditNoteEn = `Auto-generated transfer to factory floor for MOs (${floorTransferData.productionOrderRef})`;

      if (!isAuthorizedDirectly) {
        if (isDateDifferentFromToday && !isGeneralAdmin) {
          initialStatus = 'pending_admin_verification';
          auditAction = 'transfer_held_backdate';
          auditNoteAr = `تم تعليق التحويل لاختلاف تاريخ الصرف (${floorTransferData.transferDate}) عن تاريخ اليوم وبانتظار اعتماد المسؤول العام حصراً`;
          auditNoteEn = `Transfer held due to custom date (${floorTransferData.transferDate}); awaiting General Admin verification`;
        } else {
          initialStatus = 'pending_custodian_verification';
          requiredVerifierId = srcCustodianId || tgtCustodianId || '';
          auditAction = 'transfer_requested_custodian';
          auditNoteAr = `طلب تحويل خامات لتغذية صالة الإنتاج لأمر تشغيل (${floorTransferData.productionOrderRef}) بانتظار فحص واعتماد أمين المستودع`;
          auditNoteEn = `Transfer requested; awaiting inspection & verification by warehouse custodian`;
        }
      }

      const auditEntry = {
        version: '1.0',
        action: auditAction,
        status: initialStatus,
        performedBy: currentUserName,
        timestamp: new Date().toISOString(),
        noteAr: auditNoteAr,
        noteEn: auditNoteEn,
      };

      const transferDoc = {
        id: newTrnId,
        sourceWarehouse: floorTransferData.sourceWarehouse,
        targetWarehouse: floorTransferData.targetWarehouse,
        transferDate: floorTransferData.transferDate,
        isCustomDate: isDateDifferentFromToday,
        productionOrderRef: floorTransferData.productionOrderRef.trim(),
        notes: floorTransferData.notes.trim(),
        lines: floorTransferData.lines.map((l) => ({
          ...l,
          qtySmallUnits: Number(l.qtySmallUnits),
          qtyLargeUnits: Number(l.qtyLargeUnits || 0),
        })),
        status: initialStatus,
        issuedBy: currentUserName,
        issuedById: currentUser?.id || currentUser?.uid || '',
        requiredVerifierId: requiredVerifierId || null,
        allowedVerifierIds: [srcCustodianId, tgtCustodianId].filter(Boolean),
        verifiedBy: initialStatus === 'completed' ? currentUserName : null,
        verifiedAt: initialStatus === 'completed' ? new Date().toISOString() : null,
        auditTrail: [auditEntry],
        attachments: [],
        version: '1.0',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const { createdAt: _ct, updatedAt: _ut, ...serializableTrn } = transferDoc;
      await executeFloorOps({
        actionLabel: 'floor_material_transfer_created',
        primaryDocId: newTrnId,
        ops: [{ op: 'set', col: 'stock_transfers', id: newTrnId, isNew: true, merge: false, data: serializableTrn }],
        currentUser,
      });

      if (initialStatus !== 'completed') {
        const isAdminOnly = initialStatus === 'pending_admin_verification';
        const allowedVerifierIds = [srcCustodianId, tgtCustodianId].filter(Boolean);
        await createActionRequired({
          actionType: 'stock_transfer_verification',
          docId: newTrnId,
          docNumber: newTrnId,
          title: `مطلوب اعتماد وتأكيد صرف خامات لأمر تشغيل: ${newTrnId}`,
          titleEn: `Floor Material Feeding Verification Required: ${newTrnId}`,
          message: `صرف خامات لأمر تشغيل (${floorTransferData.productionOrderRef}) من [${srcWh?.nameAr || floorTransferData.sourceWarehouse}] إلى [${tgtWh?.nameAr || floorTransferData.targetWarehouse}]`,
          messageEn: `Material transfer for MO (${floorTransferData.productionOrderRef}) from [${srcWh?.nameEn || floorTransferData.sourceWarehouse}]`,
          targetTab: 'transfers',
          targetModule: 'purchases',
          highlightId: newTrnId,
          createdBy: currentUserId,
          createdByName: currentUserName,
          targetUserId: requiredVerifierId || null,
          targetUserIds: allowedVerifierIds.length > 0 ? allowedVerifierIds : (requiredVerifierId ? [requiredVerifierId] : []),
          targetRoles: isAdminOnly
            ? ['general_admin']
            : ['general_admin', 'warehouse_keeper', 'storekeeper'],
          createdAt: serverTimestamp()
        });
      }

      setShowFloorTransferModal(false);
      if (initialStatus === 'completed') {
        showAlert({ message: isAr ? `تم إنشاء واعتماد إذن التحويل بنجاح برقم: (${newTrnId})` : `Transfer created and approved successfully: (${newTrnId})`, variant: 'success' });
      } else {
        showAlert({ message: isAr ? `تم تسجيل إذن التحويل برقم (${newTrnId}) وبانتظار اعتماد مسؤول المستودع لتأكيد الصرف.` : `Transfer order registered (${newTrnId}); awaiting warehouse custodian approval.`, variant: 'warning' });
      }
    } catch (err) {
      console.error('Error saving floor transfer:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ إذن التحويل.' : 'Error saving transfer.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // ----------------------------------------------------
  // REWORK & DEFECTIVE PRODUCT INTEGRATION HANDLERS
  // ----------------------------------------------------
  // Rework Planning: Auto-detect historical variants from batch code / previous runs & populate plan
  const handleAddProductReworkToPlan = (prod) => {
    const pastCompleted = workOrders.filter(
      (o) => o.finishedProductId === prod.finishedProductId && (o.status === 'completed' || Number(o.totalProducedQtySmall) > 0)
    );

    let detectedSelections = {};
    let detectedFromOrderNumber = null;

    if (prod.batchCodes && prod.batchCodes.size > 0) {
      const batchList = Array.from(prod.batchCodes);
      const matchByBatch = pastCompleted.find((o) =>
        batchList.some((b) => (o.orderNumber || '').includes(b) || (o.pallets || []).some((p) => (p.batchCode || '').includes(b)))
      );
      if (matchByBatch && matchByBatch.componentSelections) {
        detectedSelections = { ...matchByBatch.componentSelections };
        detectedFromOrderNumber = matchByBatch.orderNumber;
      }
    }

    if (Object.keys(detectedSelections).length === 0 && pastCompleted.length > 0) {
      const latest = pastCompleted[pastCompleted.length - 1];
      if (latest.componentSelections) {
        detectedSelections = { ...latest.componentSelections };
        detectedFromOrderNumber = latest.orderNumber;
      }
    }

    const targetSuffix = prod.packagingOptionSuffix || 'A';
    const matchingBoms = bomRecipes.filter(
      (b) => (b.productId === prod.finishedProductId || b.finishedProductId === prod.finishedProductId || b.id === prod.finishedProductId) &&
        (b.scopeType === 'option_specific' ? b.packagingOptionSuffix === targetSuffix : true) &&
        b.status !== 'inactive'
    );
    const resolvedBomId = matchingBoms[0]?.code || matchingBoms[0]?.id || '';

    const existingOrders = workOrders.filter((o) => o.planDate === selectedPlanDate && o.status !== 'cancelled');
    const nextSeq = existingOrders.length > 0
      ? Math.max(...existingOrders.map((o) => Number(o.importanceRank) || 0)) + 1
      : 1;

    setEditingPlanOrder(null);
    setIsPlanBomMatrixExpanded(false);
    setPlanFormData({
      orderNumber: generateOrderNumber(selectedPlanDate) + '-REW',
      planDate: selectedPlanDate,
      finishedProductId: prod.finishedProductId,
      packagingOptionSuffix: targetSuffix,
      packagingRatio: prod.packagingRatio || 12,
      bomRecipeId: resolvedBomId,
      productionLine: categories[0]?.key || 'white_o',
      priority: 'today',
      importanceRank: nextSeq,
      qtyExactness: 'exact',
      plannedQtyLarge: prod.missingSmallUnits > 0 ? Math.ceil(prod.totalQtyLarge) : prod.totalQtyLarge,
      plannedQtySmall: prod.missingSmallUnits > 0 ? Math.ceil(prod.totalQtyLarge) * (prod.packagingRatio || 12) : prod.totalQtySmall,
      originalReturnQtyLarge: prod.totalQtyLarge,
      originalReturnQtySmall: prod.totalQtySmall,
      componentSelections: detectedSelections,
      processId: '',
      processCode: '',
      processNameAr: '',
      processNameEn: '',
      stepStaffing: [
        {
          stepNum: 1,
          stepName: '',
          stepDesc: '',
          mandatory: false,
          workers: [],
        },
      ],
      notes: `[أمر تصليح ومرتجع إنتاج] - إشعارات: ${prod.vouchers.map((v) => v.id).join(', ')} - العيوب: ${Array.from(prod.faultTags).join('، ')}`,
      isRework: true,
      reworkSourceVouchers: prod.vouchers.map((v) => v.id),
      reworkFaultTags: Array.from(prod.faultTags),
      missingSmallUnits: prod.missingSmallUnits || 0,
      detectedFromOrderNumber,
    });

    setSelectedInheritOrderId('');
    setInheritFeedback(false);
    setShowFixesModal(false);
    setShowPlanModal(true);
  };

  // Production Floor Receipt Handshake
  const handleConfirmFloorReceipt = async (voucherId, notes = '') => {
    setIsSaving(true);
    try {
      await executeFloorOps({
        actionLabel: 'faulty_fg_floor_receipt_confirmed',
        primaryDocId: voucherId,
        ops: [
          {
            op: 'update',
            col: 'faulty_fg_returns',
            id: voucherId,
            data: {
              status: 'received_on_floor',
              reconfirmationRequired: false,
              confirmedByProduction: {
                userId: currentUser?.id || currentUser?.uid || 'production_manager',
                userName: currentUserName,
                confirmedAt: new Date().toISOString(),
                notes: notes.trim(),
              },
            },
          },
        ],
        currentUser,
      });
      showAlert({ message: isAr ? 'تم تأكيد استلام المرتجع ونقل العهدة لصالة الإنتاج بنجاح.' : 'Return confirmed on production floor.', variant: 'success' });
    } catch (err) {
      console.error('Error confirming floor receipt:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تأكيد الاستلام.' : 'Error confirming receipt.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmAllFloorReceipts = async () => {
    if (pendingAcceptanceReturns.length === 0) return;
    setIsSaving(true);
    try {
      const bulkOps = pendingAcceptanceReturns.map((v) => ({
        op: 'update',
        col: 'faulty_fg_returns',
        id: v.id,
        data: {
          status: 'received_on_floor',
          confirmedByProduction: {
            userId: currentUser?.id || currentUser?.uid || 'production_manager',
            userName: currentUserName,
            confirmedAt: new Date().toISOString(),
            notes: isAr ? 'تأكيد استلام مجمع من مشرف الصالة' : 'Bulk receipt confirmation',
          },
        },
      }));
      await executeFloorOps({
        actionLabel: 'faulty_fg_floor_receipt_bulk_confirmed',
        ops: bulkOps,
        currentUser,
      });
      setShowFloorReceiptsModal(false);
      showAlert({ message: isAr ? `تم تأكيد استلام جميع المرتجعات (${pendingAcceptanceReturns.length}) بصالة الإنتاج بنجاح.` : 'All receipts confirmed.', variant: 'success' });
    } catch (err) {
      console.error('Error confirming bulk receipts:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تأكيد الاستلام المجمع.' : 'Error confirming bulk receipts.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Validation helper for Rework Material Matrix
  const validateReconcileMatrix = (matrix) => {
    if (!matrix || typeof matrix !== 'object') return [];
    const errors = [];
    Object.values(matrix).forEach((row) => {
      const preserved = Number(row.preservedQty) || 0;
      const fractionTopUp = Number(row.fractionTopUpQty) || 0;
      const replaceDefect = Number(row.replaceDefectQty) || 0;
      const totalAccounted = parseFloat((preserved + fractionTopUp + replaceDefect).toFixed(4));
      const nominal = parseFloat((Number(row.nominalQty) || 0).toFixed(4));

      if (Math.abs(totalAccounted - nominal) > 0.001) {
        const diff = parseFloat((totalAccounted - nominal).toFixed(4));
        errors.push({
          itemId: row.itemId,
          itemNameAr: row.itemNameAr,
          nominal,
          totalAccounted,
          diff,
          unit: row.unit,
        });
      }
    });
    return errors;
  };

  // Rework Reconciliation Matrix Handlers
  const handleOpenReconcileRework = (order) => {
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    setReconcilingOrder(order);
    const recipe = bomRecipes.find((b) => b.id === order.bomRecipeId || b.code === order.bomRecipeId);
    const components = recipe?.components || [];
    const plannedLarge = Number(order.plannedQtyLarge) || 0;
    const plannedSmall = Number(order.plannedQtySmall) || 0;
    const missingSmall = Number(order.missingSmallUnits) || 0;

    const packagingRatio = (plannedLarge > 0 && plannedSmall > 0)
      ? (plannedSmall / plannedLarge)
      : (Number(order.packagingRatio) || 12);

    const defaultTargetWh = warehouses.find(
      (w) => w.nameAr?.includes('هالك') || w.nameAr?.includes('خردة') || w.nameAr?.includes('مرتجع')
    )?.id || warehouses[0]?.id || '';

    const initialMatrix = {};
    components.forEach((c) => {
      // Calculate nominalQty strictly from BOM recipe standardQty per large unit
      const standardQty = Number(c.standardQty) || 1;
      const nominalQty = parseFloat((plannedLarge * standardQty).toFixed(4));

      const itemDoc = itemsMaster.find((i) => i.id === c.itemId || i.code === c.itemId);
      const resolvedItemNameAr = c.materialNameAr || c.nameAr || itemDoc?.nameAr || c.itemId;

      // Robust categorization immune to item name changes:
      // Primary: Item Category ID (5: Cartons, 6: Secondary Bundling & Shrink Films)
      // Secondary: Base Series & Serial Number (500-699)
      // Tertiary: Code pattern (e.g. F-5xx, F-6xx)
      // Fallbacks: Units & Multilingual keywords
      const catId = Number(itemDoc?.categoryId);
      const serial = Number(itemDoc?.serialNum);
      const itemCodeStr = String(c.itemCode || itemDoc?.code || c.itemId || '');

      const isPackagingCategory = catId === 5 || catId === 6 || (serial >= 500 && serial < 700) || /^[A-Z]*-?[56]\d{2}/i.test(itemCodeStr);
      const isPackagingUnit = c.unit === 'كرتونة' || c.unit === 'متر' || itemDoc?.smallUnit === 'كرتونة';
      const isPackagingName = /كرتون|شرينك|تغليف|شريط|فيلم|carton|shrink|film|tape|box/i.test(resolvedItemNameAr);
      const isPackaging = isPackagingCategory || isPackagingUnit || isPackagingName;

      const faultTags = order.reworkFaultTags || [];
      const hasPackagingFault = faultTags.some((t) => t.includes('تغليف') || t.includes('شرينك') || t.includes('كرتون'));

      // Calculate quantity needed strictly to complete fractional missing units (0 scrap)
      const qtyPerSmallUnit = parseFloat((standardQty / packagingRatio).toFixed(4));
      let initialFractionTopUp = 0;
      if (missingSmall > 0) {
        initialFractionTopUp = parseFloat((missingSmall * qtyPerSmallUnit).toFixed(4));
      }

      let initialReplaceDefect = 0;
      let initialScrapped = 0;

      if (isPackaging && hasPackagingFault) {
        initialReplaceDefect = Math.max(0, parseFloat((nominalQty - initialFractionTopUp).toFixed(4)));
        initialScrapped = initialReplaceDefect;
      }

      const initialPreserved = Math.max(0, parseFloat((nominalQty - initialFractionTopUp - initialReplaceDefect).toFixed(4)));
      const initialConsumed = parseFloat((initialFractionTopUp + initialReplaceDefect).toFixed(4));

      // Resolve Variant, Lot, and Unit Cost for accurate stock and financial tracking
      const itemLots = Object.values(liveStockMatrix?.lotMap || {})
        .filter((l) => l.itemId === c.itemId && l.availableQty > 0)
        .sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));

      const sel = order.componentSelections?.[c.itemId] || {};
      const cleanBomSuffix = c.variantCode ? c.variantCode.replace(`${c.itemId}-`, '') : '';
      const resolvedVariantCode = (sel.variantCode !== undefined && sel.variantCode !== '')
        ? String(sel.variantCode)
        : (cleanBomSuffix || (itemLots[0]?.variantCode ? itemLots[0].variantCode.replace(`${c.itemId}-`, '') : ''));

      const resolvedLotNumber = (sel.selectedLot && sel.selectedLot !== 'FIFO')
        ? String(sel.selectedLot)
        : (itemLots[0]?.lotNumber ? String(itemLots[0].lotNumber) : '');

      const matchedLot = itemLots.find((l) => l.lotNumber === resolvedLotNumber) || itemLots[0];
      const resolvedUnitCost = resolveItemOrLotCost({
        itemId: c.itemId,
        variantCode: resolvedVariantCode ? `${c.itemId}-${resolvedVariantCode}` : '',
        lotNumber: resolvedLotNumber,
        warehouseId: defaultTargetWh,
        liveStockMatrix,
        itemsMaster,
        goodsReceipts,
        tanks: liquidTanks,
        transformations,
        intermediateRecipes,
      }) || Number(matchedLot?.unitCost || 0);

      const allowFractions = resolveItemAllowFractions(itemDoc || { smallUnit: c.unit });
      const finalNominal = allowFractions ? nominalQty : Math.round(nominalQty);
      const finalFractionTopUp = allowFractions ? initialFractionTopUp : Math.round(initialFractionTopUp);
      const finalReplaceDefect = allowFractions ? initialReplaceDefect : Math.round(initialReplaceDefect);
      const finalScrapped = allowFractions ? initialScrapped : Math.round(initialScrapped);
      const finalConsumed = allowFractions ? initialConsumed : Math.round(finalFractionTopUp + finalReplaceDefect);
      const finalPreserved = allowFractions ? initialPreserved : Math.max(0, finalNominal - finalConsumed);

      initialMatrix[c.itemId || c.itemCode] = {
        itemId: c.itemId || c.itemCode,
        itemCode: c.itemCode || itemDoc?.code || c.itemId,
        itemNameAr: resolvedItemNameAr,
        unit: c.unit || itemDoc?.smallUnit || '',
        allowFractions,
        nominalQty: finalNominal,
        standardQty,
        qtyPerSmallUnit,
        fractionTopUpQty: finalFractionTopUp,
        replaceDefectQty: finalReplaceDefect,
        consumedQty: finalConsumed,
        scrappedQty: finalScrapped,
        preservedQty: finalPreserved,
        targetWarehouseId: defaultTargetWh,
        scrapReason: 'تالف أثناء الفرز والتصليح',
        variantCode: resolvedVariantCode,
        lotNumber: resolvedLotNumber,
        unitCost: resolvedUnitCost,
      };
    });

    setReconcileMatrixData(initialMatrix);
    setShowReworkReconcileModal(true);
  };

  const handleUpdateMatrixField = (key, field, val) => {
    setReconcileMatrixData((prev) => {
      const current = { ...prev[key] };

      // String fields (Variant, LOT, Warehouse, Reason) must NOT be coerced to Number
      if (field === 'variantCode' || field === 'lotNumber' || field === 'targetWarehouseId' || field === 'scrapReason') {
        current[field] = val;
      } else {
        const rawNum = Math.max(0, Number(val) || 0);
        const numVal = current.allowFractions ? rawNum : Math.round(rawNum);
        current[field] = numVal;

        if (field === 'fractionTopUpQty' || field === 'replaceDefectQty') {
          const topUp = field === 'fractionTopUpQty' ? numVal : (Number(current.fractionTopUpQty) || 0);
          const replace = field === 'replaceDefectQty' ? numVal : (Number(current.replaceDefectQty) || 0);
          const consumed = topUp + replace;
          current.consumedQty = current.allowFractions ? parseFloat(consumed.toFixed(4)) : Math.round(consumed);
          current.preservedQty = Math.max(0, current.allowFractions ? parseFloat((current.nominalQty - current.consumedQty).toFixed(4)) : Math.round(current.nominalQty - current.consumedQty));
          if (field === 'replaceDefectQty') {
            current.scrappedQty = replace;
          }
        } else if (field === 'scrappedQty') {
          current.scrappedQty = numVal;
        } else if (field === 'preservedQty') {
          current.preservedQty = numVal;
        }
      }

      return {
        ...prev,
        [key]: current,
      };
    });
  };

  const handleAutoBalanceMatrixRow = (key) => {
    setReconcileMatrixData((prev) => {
      const current = { ...prev[key] };
      const topUp = Number(current.fractionTopUpQty) || 0;
      const replace = Number(current.replaceDefectQty) || 0;
      const consumed = topUp + replace;
      current.consumedQty = current.allowFractions ? parseFloat(consumed.toFixed(4)) : Math.round(consumed);
      current.preservedQty = Math.max(0, current.allowFractions ? parseFloat((current.nominalQty - current.consumedQty).toFixed(4)) : Math.round(current.nominalQty - current.consumedQty));
      return {
        ...prev,
        [key]: current,
      };
    });
  };

  const handleAutoBalanceAllMatrix = () => {
    setReconcileMatrixData((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        const row = { ...next[k] };
        const topUp = Number(row.fractionTopUpQty) || 0;
        const replace = Number(row.replaceDefectQty) || 0;
        const consumed = topUp + replace;
        row.consumedQty = row.allowFractions ? parseFloat(consumed.toFixed(4)) : Math.round(consumed);
        row.preservedQty = Math.max(0, row.allowFractions ? parseFloat((row.nominalQty - row.consumedQty).toFixed(4)) : Math.round(row.nominalQty - row.consumedQty));
        next[k] = row;
      });
      return next;
    });
  };

  const generateReworkStatement = (matrix, order) => {
    if (!order) return '';
    const preserved = [];
    const fractionTopUps = [];
    const replacements = [];
    const scrapped = [];

    Object.values(matrix).forEach((row) => {
      const lotTag = row.lotNumber ? ` [LOT: ${row.lotNumber}]` : '';
      const varTag = row.variantCode ? ` (${row.variantCode})` : '';
      if (Number(row.preservedQty) > 0) {
        preserved.push(`${row.preservedQty} ${row.unit} (${row.itemNameAr})${varTag}${lotTag}`);
      }
      if (Number(row.fractionTopUpQty) > 0) {
        fractionTopUps.push(`${row.fractionTopUpQty} ${row.unit} (${row.itemNameAr})${varTag}${lotTag}`);
      }
      if (Number(row.replaceDefectQty) > 0) {
        replacements.push(`${row.replaceDefectQty} ${row.unit} (${row.itemNameAr})${varTag}${lotTag}`);
      }
      if (Number(row.scrappedQty) > 0) {
        const targetWh = warehouses.find((w) => w.id === row.targetWarehouseId);
        scrapped.push(`${row.scrappedQty} ${row.unit} (${row.itemNameAr})${varTag}${lotTag} [توجيه: ${targetWh?.nameAr || 'مستودع الهوالك'}]`);
      }
    });

    const lines = [];
    lines.push(`ملخص تسوية ومطابقة أمر التصليح (#${order.orderNumber}):`);
    const orig = getOriginalReturnQty(order);
    if (orig) {
      lines.push(`• الكمية المرتجعة المستلمة بالأصل: ${orig.qtyLarge} ${orig.largeUnit} (${orig.qtySmall} ${orig.smallUnit}).`);
      if (orig.missingSmall > 0) {
        lines.push(`• نواقص استكمال الكرتونة الكسر: +${orig.missingSmall} ${orig.smallUnit}.`);
      }
    }
    if (preserved.length > 0) {
      lines.push(`• تم الحفاظ عليه سليم بدون تغيير: ${preserved.join('، ')}.`);
    }
    if (fractionTopUps.length > 0) {
      lines.push(`• تم استهلاكه لإكمال نواقص الكرتونة الكسر (بدون هالك): ${fractionTopUps.join('، ')}.`);
    }
    if (replacements.length > 0) {
      lines.push(`• تم استهلاكه لاستبدال التالف (يقابله هالك): ${replacements.join('، ')}.`);
    }
    if (scrapped.length > 0) {
      lines.push(`• تم توجيهه للهالك / المرتجع بالصالة: ${scrapped.join('، ')}.`);
    }
    lines.push(`• الناتج النهائي المكتمل: ${order.plannedQtyLarge} ${order.outputLargeUnit || 'كرتونة'} مطابقة للمواصفات.`);
    return lines.join('\n');
  };

  const renderMatrixTooltip = (rowKey, title, description, colorClasses, direction = 'down') => {
    const isPinned = pinnedMatrixTooltip === rowKey;
    const isOpen = isPinned || hoveredMatrixTooltip === rowKey;
    const posClass = direction === 'down' ? 'top-full mt-1.5' : 'bottom-full mb-1.5';

    return (
      <div
        className="relative inline-flex items-center"
        onMouseEnter={() => setHoveredMatrixTooltip(rowKey)}
        onMouseLeave={() => setHoveredMatrixTooltip(null)}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setPinnedMatrixTooltip(isPinned ? null : rowKey);
          }}
          className={`inline-flex items-center justify-center p-0.5 rounded-full transition cursor-help ${colorClasses.button}`}
          aria-label={title}
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>

        {isOpen && (
          <div
            className={`absolute start-0 ${posClass} z-50 w-64 bg-slate-900 text-white rounded-xl p-2.5 shadow-2xl border border-slate-700 animate-in fade-in zoom-in-95 duration-150 text-xs select-text text-start pointer-events-auto`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-700 pb-1.5 mb-1.5">
              <span className={`font-extrabold text-[11px] flex items-center gap-1.5 ${colorClasses.title}`}>
                <span className={`h-2 w-2 rounded-full ${colorClasses.dot}`}></span>
                <span>{title}</span>
              </span>
              {isPinned && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPinnedMatrixTooltip(null);
                    setHoveredMatrixTooltip(null);
                  }}
                  className="p-0.5 text-slate-400 hover:text-white rounded transition cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-200 leading-relaxed font-normal">
              {description}
            </p>
          </div>
        )}
      </div>
    );
  };

  const handleSaveReworkReconciliation = async () => {
    if (!reconcilingOrder) return;
    if (isOrderLocked(reconcilingOrder)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }

    // Guard: Validate material balance before allowing save
    const matrixErrors = validateReconcileMatrix(reconcileMatrixData);
    if (matrixErrors.length > 0) {
      const errorDetails = matrixErrors
        .map((e) => `• ${e.itemNameAr}: إجمالي المحسوب (${e.totalAccounted} ${e.unit}) لا يطابق المطلوب للتشغيلة (${e.nominal} ${e.unit}) [فارق: ${e.diff > 0 ? `+${e.diff}` : e.diff}]`)
        .join('\n');
      showAlert({ message: isAr
        ? `🚫 لا يمكن اعتماد التسوية لوجود عدم تطابق في كميات الخامات!\n\nيجب أن يساوي مجموع (السليم + إكمال النواقص + استبدال التالف) المطلوب للتشغيلة تماماً:\n\n${errorDetails}\n\nيرجى تصحيح الكميات أو الضغط على "موازنة تلقائية" ثم المحاولة مجدداً.`
        : `Cannot approve reconciliation due to material quantity mismatch:\n\n${errorDetails}`, variant: 'error' });
      return;
    }

    setIsSaving(true);
    try {
      const summaryStatement = generateReworkStatement(reconcileMatrixData, reconcilingOrder);

      const reworkOps = [];
      for (const row of Object.values(reconcileMatrixData)) {
        if (Number(row.scrappedQty) > 0) {
          const targetWh = warehouses.find((w) => w.id === row.targetWarehouseId);
          reworkOps.push({
            op: 'add',
            col: 'staged_floor_materials',
            data: {
              workOrderId: reconcilingOrder.id,
              orderNumber: reconcilingOrder.orderNumber,
              finishedProductId: reconcilingOrder.finishedProductId,
              productNameAr: reconcilingOrder.productNameAr,
              itemId: row.itemId,
              itemCode: row.itemCode,
              itemNameAr: row.itemNameAr,
              quantity: Number(row.scrappedQty),
              unit: row.unit,
              variantCode: row.variantCode || '',
              lotNumber: row.lotNumber || '',
              unitCost: Number(row.unitCost) || 0,
              targetWarehouseId: row.targetWarehouseId,
              targetWarehouseName: targetWh?.nameAr || targetWh?.name || '',
              reason: row.scrapReason || 'هالك تصليح',
              status: 'staged_on_floor',
              stagedAt: new Date().toISOString(),
              stagedBy: currentUserName,
            },
          });
        }
      }

      reworkOps.push({
        op: 'update',
        col: 'work_orders',
        id: reconcilingOrder.id,
        data: {
          status: 'completed',
          totalProducedQtyLarge: reconcilingOrder.plannedQtyLarge,
          totalProducedQtySmall: reconcilingOrder.plannedQtySmall,
          completionPercentage: 100,
          reworkReconciliation: {
            matrix: reconcileMatrixData,
            summaryStatement,
            reconciledAt: new Date().toISOString(),
            reconciledBy: currentUserName,
          },
        },
      });

      const sourceVouchers = reconcilingOrder.reworkSourceVouchers || [];
      for (const vId of sourceVouchers) {
        reworkOps.push({
          op: 'update',
          col: 'faulty_fg_returns',
          id: vId,
          data: {
            status: 'reworked',
            resolution: {
              type: 'reworked',
              workOrderId: reconcilingOrder.id,
              workOrderNumber: reconcilingOrder.orderNumber,
              resolvedAt: new Date().toISOString(),
              resolvedBy: {
                userId: currentUser?.id || currentUser?.uid || '',
                userName: currentUserName,
              },
              notes: summaryStatement,
            },
          },
        });
      }

      await executeFloorOps({
        actionLabel: 'rework_reconciliation_completed',
        primaryDocId: reconcilingOrder.id,
        ops: reworkOps,
        currentUser,
      });

      setShowReworkReconcileModal(false);
      setReconcilingOrder(null);
      showAlert({ message: isAr ? 'تم اعتماد تسوية أمر التصليح بنجاح وإغلاق إشعارات المرتجع المرتبطة!' : 'Rework reconciled and closed successfully!', variant: 'success' });
    } catch (err) {
      console.error('Error saving rework reconciliation:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء اعتماد تسوية أمر التصليح.' : 'Error saving reconciliation.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Helper to auto-resolve material default variant, lot, cost and unit for scrap logging
  const resolveScrapMaterialDefaults = (targetItemId, order) => {
    if (!order || !targetItemId) return {};
    const recipe = bomRecipes.find((b) => b.id === order.bomRecipeId || b.code === order.bomRecipeId);
    const comps = recipe?.components || [];
    const comp = comps.find((c) => (c.itemId || c.itemCode) === targetItemId || c.itemId === targetItemId || c.itemCode === targetItemId);
    const itemObj = itemsMaster.find((i) => i.id === targetItemId || i.code === targetItemId);

    // 1. Resolve Variant: Priority order.componentSelections -> comp.variantCode -> itemObj variations
    const sel = order.componentSelections?.[targetItemId] || order.componentSelections?.[comp?.itemId] || order.componentSelections?.[comp?.itemCode] || {};
    let resolvedVar = sel.variantCode || '';
    if (!resolvedVar && comp?.variantCode) {
      resolvedVar = comp.variantCode.replace(`${targetItemId}-`, '').replace(`${comp?.itemId}-`, '');
    }
    if (!resolvedVar && itemObj?.variations?.[0]) {
      resolvedVar = itemObj.variations[0].suffix || itemObj.variations[0].variantCode || '';
    }

    // 2. Resolve LOT: Priority order.componentSelections -> active floor lot -> any active lot
    const itemLots = Object.values(liveStockMatrix?.lotMap || {})
      .filter((l) => (l.itemId === targetItemId || l.itemId === itemObj?.id || l.itemId === itemObj?.code) && l.availableQty > 0)
      .sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));

    const factoryWh = getFactoryFloorWarehouse(warehouses);
    const factoryLots = itemLots.filter((l) => l.warehouseId === factoryWh?.id || matchWh(l.warehouseId, factoryWh));

    let resolvedLot = (sel.selectedLot && sel.selectedLot !== 'FIFO') ? sel.selectedLot : '';
    if (!resolvedLot) {
      resolvedLot = factoryLots[0]?.lotNumber || itemLots[0]?.lotNumber || '';
    }

    const matchedLot = itemLots.find((l) => l.lotNumber === resolvedLot) || factoryLots[0] || itemLots[0];
    const resolvedCost = resolveItemOrLotCost({
      itemId: targetItemId,
      variantCode: resolvedVar ? `${targetItemId}-${resolvedVar}` : '',
      lotNumber: resolvedLot,
      warehouseId: factoryWh?.id || '',
      liveStockMatrix,
      itemsMaster,
      goodsReceipts,
      tanks: liquidTanks,
      transformations,
      intermediateRecipes,
    }) || Number(matchedLot?.unitCost || 0);

    return {
      itemId: targetItemId,
      variantCode: resolvedVar,
      lotNumber: resolvedLot,
      unitCost: resolvedCost,
      unit: comp?.unit || itemObj?.smallUnit || 'قطعة',
    };
  };

  // Universal Scrap / Vendor Return Logger (For all orders)
  const handleOpenLogFloorScrap = (order) => {
    if (!canLogScrap) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية إثبات الهالك وتسوية التشغيل وإعادة التدوير.' : 'You do not have permission to log floor scrap or rework.', variant: 'error' });
      return;
    }
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    setScrapLogOrder(order);
    const recipe = bomRecipes.find((b) => b.id === order.bomRecipeId || b.code === order.bomRecipeId);
    const comps = recipe?.components || [];
    const firstComp = comps[0];
    const firstItemId = firstComp ? (firstComp.itemId || firstComp.itemCode) : (itemsMaster[0]?.id || '');
    const defaults = resolveScrapMaterialDefaults(firstItemId, order);

    const defaultTargetWh = warehouses.find(
      (w) => w.nameAr?.includes('هالك') || w.nameAr?.includes('خردة') || w.nameAr?.includes('مرتجع')
    )?.id || warehouses[0]?.id || '';

    setScrapLogFormData({
      ...defaults,
      quantity: 1,
      targetWarehouseId: defaultTargetWh,
      reason: 'تالف أثناء التعبئة',
      notes: '',
    });
    setShowLogFloorScrapModal(true);
  };

  const handleSaveLogFloorScrap = async (e) => {
    e.preventDefault();
    if (isOrderLocked(scrapLogOrder)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    if (!scrapLogFormData.itemId || Number(scrapLogFormData.quantity) <= 0) {
      showAlert({ message: isAr ? 'يرجى اختيار الخامة وتحديد كمية صالحة.' : 'Please select material and valid quantity.', variant: 'warning' });
      return;
    }
    setIsSaving(true);
    try {
      const itemObj = itemsMaster.find((i) => i.id === scrapLogFormData.itemId || i.code === scrapLogFormData.itemId);
      const targetWh = warehouses.find((w) => w.id === scrapLogFormData.targetWarehouseId);

      await executeFloorOps({
        actionLabel: 'floor_scrap_logged',
        primaryDocId: scrapLogOrder?.id || null,
        ops: [
          {
            op: 'add',
            col: 'staged_floor_materials',
            data: {
              workOrderId: scrapLogOrder?.id || '',
              orderNumber: scrapLogOrder?.orderNumber || '',
              finishedProductId: scrapLogOrder?.finishedProductId || '',
              productNameAr: scrapLogOrder?.productNameAr || '',
              itemId: itemObj?.id || scrapLogFormData.itemId,
              itemCode: itemObj?.code || scrapLogFormData.itemId,
              itemNameAr: itemObj?.nameAr || scrapLogFormData.itemId,
              quantity: Number(scrapLogFormData.quantity),
              unit: scrapLogFormData.unit || itemObj?.smallUnit || 'قطعة',
              variantCode: scrapLogFormData.variantCode || '',
              lotNumber: scrapLogFormData.lotNumber || '',
              unitCost: Number(scrapLogFormData.unitCost) || 0,
              targetWarehouseId: scrapLogFormData.targetWarehouseId,
              targetWarehouseName: targetWh?.nameAr || targetWh?.name || '',
              reason: scrapLogFormData.reason,
              notes: scrapLogFormData.notes.trim(),
              status: 'staged_on_floor',
              stagedAt: new Date().toISOString(),
              stagedBy: currentUserName,
            },
          },
        ],
        currentUser,
      });

      setShowLogFloorScrapModal(false);
      setScrapLogOrder(null);
      showAlert({ message: isAr ? 'تم تسجيل الخامة التالفة في عهدة الصالة بانتظار الترحيل للمستودع بنجاح.' : 'Scrap logged in floor staging.', variant: 'success' });
    } catch (err) {
      console.error('Error logging floor scrap:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تسجيل الهالك.' : 'Error logging scrap.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Open Flexible Scrap Allocation Modal
  const handleOpenScrapAllocationModal = (item) => {
    const defaultWh = warehouses.find((w) => w.classification === 'scrap' || w.id === item.targetWarehouseId) || warehouses[0];
    setScrapAllocationModalItem(item);
    setScrapAllocationFormData({
      targetWarehouseId: item.targetWarehouseId || defaultWh?.id || '',
      allocatedQty: Number(item.quantity) || 1,
      notes: '',
    });
  };

  // Confirm Partial or Full Scrap Allocation
  const handleConfirmScrapAllocation = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!scrapAllocationModalItem) return;

    const allocQty = Number(scrapAllocationFormData.allocatedQty);
    const availableQty = Number(scrapAllocationModalItem.quantity);

    if (allocQty <= 0 || allocQty > availableQty) {
      showAlert({ message: isAr
          ? `يرجى تحديد كمية صالحة للترحيل بين 1 و ${availableQty}.`
          : `Please specify a valid quantity between 1 and ${availableQty}.`, variant: 'warning' });
      return;
    }

    if (!scrapAllocationFormData.targetWarehouseId) {
      showAlert({ message: isAr ? 'يرجى اختيار المستودع المستهدف.' : 'Please select target warehouse.', variant: 'warning' });
      return;
    }

    setIsSaving(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const newTrnId = `TRN-SCRAP-${todayStr}-${Math.floor(1000 + Math.random() * 9000)}`;
      const factoryWhId = factoryWarehouse?.id || warehouses[0]?.id || '';
      const targetWh = warehouses.find((w) => w.id === scrapAllocationFormData.targetWarehouseId);
      const requiredVerifierId = targetWh?.responsibleUserId || '';

      const isAuthorizedDirectly = isGeneralAdmin || (requiredVerifierId && currentUserId === requiredVerifierId);
      const initialStatus = isAuthorizedDirectly ? 'completed' : 'pending_custodian_verification';

      const line = {
        itemId: scrapAllocationModalItem.itemId,
        itemCode: scrapAllocationModalItem.itemCode,
        itemNameAr: scrapAllocationModalItem.itemNameAr,
        unit: scrapAllocationModalItem.unit,
        qtySmallUnits: allocQty,
        qtyLargeUnits: 0,
        reason: scrapAllocationModalItem.reason,
        variantCode: scrapAllocationModalItem.variantCode || '',
        lotNumber: scrapAllocationModalItem.lotNumber || '',
        unitCost: Number(scrapAllocationModalItem.unitCost) || 0,
      };

      const auditAction = isAuthorizedDirectly ? 'transfer_scrap_completed_direct' : 'transfer_scrap_requested_custodian';
      const auditNoteAr = isAuthorizedDirectly
        ? `تم ترحيل واستلام (${allocQty} ${line.unit}) من خامة (${line.itemNameAr}) بمستودع (${targetWh?.nameAr}) فورياً`
        : `طلب ترحيل (${allocQty} ${line.unit}) من خامة (${line.itemNameAr}) إلى (${targetWh?.nameAr}) بانتظار اعتماد أمين العهدة (${getUserDisplayName(requiredVerifierId)})`;

      const transferDoc = {
        id: newTrnId,
        sourceWarehouse: factoryWhId,
        targetWarehouse: targetWh.id,
        transferDate: new Date().toISOString().split('T')[0],
        productionOrderRef: scrapAllocationModalItem.orderNumber || '',
        notes: scrapAllocationFormData.notes.trim() || `تخصيص وترحيل جزئي لهالك الصالة: ${line.itemNameAr} (${allocQty} ${line.unit})`,
        lines: [line],
        status: initialStatus,
        requiredVerifierId: requiredVerifierId,
        issuedBy: currentUserName,
        issuedById: currentUserId,
        verifiedBy: isAuthorizedDirectly ? currentUserName : '',
        verifiedAt: isAuthorizedDirectly ? new Date().toISOString() : '',
        auditTrail: [{
          version: '1.0',
          action: auditAction,
          status: initialStatus,
          performedBy: currentUserName,
          timestamp: new Date().toISOString(),
          noteAr: auditNoteAr,
          noteEn: `Transfer of ${allocQty} ${line.unit} scrap to ${targetWh?.nameEn || targetWh?.nameAr}`,
        }],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const remainingQty = availableQty - allocQty;
      const { createdAt: _cs, updatedAt: _us, ...serializableScrapTrn } = transferDoc;
      await executeFloorOps({
        actionLabel: 'scrap_allocation_transferred',
        primaryDocId: newTrnId,
        ops: [
          { op: 'set', col: 'stock_transfers', id: newTrnId, isNew: true, merge: false, data: serializableScrapTrn },
          {
            op: 'update',
            col: 'staged_floor_materials',
            id: scrapAllocationModalItem.id,
            data: remainingQty <= 0
              ? {
                  quantity: 0,
                  status: isAuthorizedDirectly ? 'transferred' : 'transfer_pending',
                  transferId: newTrnId,
                  targetWarehouseId: targetWh.id,
                  targetWarehouseName: targetWh.nameAr || targetWh.name || '',
                  transferredAt: isAuthorizedDirectly ? new Date().toISOString() : null,
                  transferredBy: isAuthorizedDirectly ? currentUserName : null,
                }
              : {
                  quantity: remainingQty,
                  lastPartialTransferId: newTrnId,
                  lastPartialQty: allocQty,
                  lastPartialDate: new Date().toISOString(),
                },
          },
        ],
        currentUser,
      });

      setScrapAllocationModalItem(null);
      if (isAuthorizedDirectly) {
        showAlert({ message: isAr ? `تم ترحيل الكمية (${allocQty}) بنجاح إلى (${targetWh?.nameAr}) بموجب إذن التحويل: ${newTrnId}` : `Transferred successfully: ${newTrnId}`, variant: 'success' });
      } else {
        showAlert({ message: isAr
            ? `تم إنشاء طلب التحويل رقم (${newTrnId}) للكمية (${allocQty}) وبانتظار اعتماد أمين عهدة المستودع: ${getUserDisplayName(requiredVerifierId)}.`
            : `Transfer created (${newTrnId}) for qty (${allocQty}) awaiting custodian approval: ${getUserDisplayName(requiredVerifierId)}.`, variant: 'warning' });
      }
    } catch (err) {
      console.error('Error allocating scrap:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تخصيص وترحيل الهالك.' : 'Error allocating scrap.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Check if a floor pallet is printed with comprehensive fallback across staged doc and linked work orders
  const isFloorPalletPrinted = (p) => {
    if (Boolean(p.isPrinted || Number(p.printCount) > 0)) return true;
    const order = workOrders.find((o) => o.id === p.orderId || o.id === p.workOrderId || String(o.orderNumber) === String(p.orderNumber));
    const matchInOrder = order?.pallets?.find((op) => (op.palletId && op.palletId === p.palletId) || (p.palletNumber !== undefined && Number(op.palletNumber) === Number(p.palletNumber)));
    return Boolean(matchInOrder?.isPrinted || Number(matchInOrder?.printCount) > 0);
  };

  // Open Finished Goods Pallet Transfer Modal
  const handleOpenTransferFgModal = (group = null) => {
    if (!canTransferFg) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية ترحيل ونقل الباليتات لمستودع التام.' : 'You do not have permission to transfer pallets to Finished Goods warehouse.', variant: 'error' });
      return;
    }

    // Strict Pallet Label Printing Gate: Pallets must NOT be transferred without being printed
    const palletsToCheck = group ? (group.pallets || []) : activeStagedFloorPallets;
    const unprintedPallets = palletsToCheck.filter((p) => !isFloorPalletPrinted(p));
    if (unprintedPallets.length > 0) {
      showAlert({ message: isAr
          ? `لا يمكن ترحيل الباليتات لمستودع التام قبل طباعة ملصق الباليت (Barcode/QR) لكل بالتة.\nيوجد (${unprintedPallets.length}) بالتة بانتظار طباعة الملصق. يرجى طباعة الملصقات أولاً.`
          : `Cannot transfer pallets to Finished Goods before printing pallet labels.\nThere are (${unprintedPallets.length}) unprinted pallet(s). Please print all labels first.`, variant: 'error' });
      return;
    }

    const targetWh = defaultFinishedGoodsWarehouse || finishedGoodsWarehouses[0] || null;
    setTransferFgGroup(group);
    setTransferFgWarehouseId(targetWh?.id || '');
    setShowTransferFgModal(true);
  };

  // Open Single Pallet Transfer Modal
  const handleOpenTransferSinglePallet = (group, pallet) => {
    const singlePalletGroup = {
      ...group,
      totalPallets: 1,
      totalQtyLarge: Number(pallet.qtyLarge || 0),
      totalQtySmall: Number(pallet.qtySmall || 0),
      pallets: [pallet],
      isSinglePallet: true,
      singlePalletNumber: pallet.palletNumber || pallet.palletId,
    };
    handleOpenTransferFgModal(singlePalletGroup);
  };

  // Resolve Liquid Tanks used for a Finished Pallet according to time / genealogy
  const resolvePalletLiquidTanks = (pallet, order) => {
    if (!pallet) return { tanks: [], displayStr: '', source: 'empty' };

    // 1. If explicit intermediateLiquidTanks array is stored and not empty
    if (Array.isArray(pallet.intermediateLiquidTanks) && pallet.intermediateLiquidTanks.length > 0) {
      const displayStr = pallet.intermediateLiquidTanks.map((t) => `#${t.tankNumber}`).join(' + ');
      return { tanks: pallet.intermediateLiquidTanks, displayStr, source: 'explicit' };
    }

    // 2. If intermediateLiquidTanksDisplay string is stored
    if (pallet.intermediateLiquidTanksDisplay && pallet.intermediateLiquidTanksDisplay !== '—') {
      return { tanks: [], displayStr: pallet.intermediateLiquidTanksDisplay, source: 'display_string' };
    }

    // 3. Check if order / product uses liquid intermediate from floor storage
    const targetOrder = order || workOrders.find((w) => w.id === pallet.workOrderId || String(w.orderNumber) === String(pallet.orderNumber));
    const recipe = targetOrder ? bomRecipes.find((b) => b.code === targetOrder.bomRecipeId || b.id === targetOrder.bomRecipeId) : null;

    // Check if any recipe component or order product corresponds to a floor liquid vessel
    let matchedVessel = null;
    if (recipe && Array.isArray(recipe.components)) {
      for (const comp of recipe.components) {
        const v = floorLiquidVessels.find((fv) => fv.materialCode === comp.itemId || fv.id === comp.itemId);
        if (v) {
          matchedVessel = v;
          break;
        }
      }
    }

    if (!matchedVessel && floorLiquidVessels.length > 0) {
      const pName = (targetOrder?.productNameAr || targetOrder?.productNameEn || '').toLowerCase();
      matchedVessel = floorLiquidVessels.find((fv) => {
        const matDoc = itemsMaster.find((itm) => itm.code === (fv.materialCode || fv.id));
        const mName = (matDoc?.nameAr || matDoc?.nameEn || fv.materialCode || '').toLowerCase();
        return (pName.includes('خل') && mName.includes('خل')) || (pName.includes('vinegar') && mName.includes('vinegar'));
      }) || (pName.includes('خل') || pName.includes('vinegar') ? floorLiquidVessels[0] : null);
    }

    if (!matchedVessel) {
      return { tanks: [], displayStr: '', source: 'no_vessel' };
    }

    const allTanks = [
      ...(Array.isArray(matchedVessel.activeTanks) ? matchedVessel.activeTanks : []),
      ...(Array.isArray(matchedVessel.historyTanks) ? matchedVessel.historyTanks : []),
    ];

    const pId = pallet.id || pallet.palletId;
    const oNum = String(pallet.orderNumber || targetOrder?.orderNumber || '');
    const pNum = Number(pallet.palletNumber);

    // 4. Check if any tank has this pallet explicitly recorded in consumedByPallets
    const matchingFromConsumed = allTanks.filter((t) => {
      if (!Array.isArray(t.consumedByPallets)) return false;
      return t.consumedByPallets.some((cp) => {
        const idMatch = pId && (cp.palletId === pId || cp.id === pId);
        const numMatch = oNum && String(cp.orderNumber) === oNum && Number(cp.palletNumber) === pNum;
        return idMatch || numMatch;
      });
    });

    if (matchingFromConsumed.length > 0) {
      const displayStr = matchingFromConsumed.map((t) => `#${t.tankNumber}`).join(' + ');
      return { tanks: matchingFromConsumed, displayStr, source: 'consumed_records' };
    }

    // 5. CHRONOLOGICAL TIME RESOLUTION:
    const pDate = pallet.productionDate || targetOrder?.productionDate || targetOrder?.orderDate || (pallet.stagedAt ? pallet.stagedAt.split('T')[0] : null) || (targetOrder?.createdAt ? targetOrder.createdAt.split('T')[0] : null);

    // Sort all tanks chronologically by pump completion
    const sortedTanks = [...allTanks].sort((a, b) => {
      const tA = new Date(a.pumpFinishedAt || a.pumpStartedAt || a.createdAt || 0).getTime();
      const tB = new Date(b.pumpFinishedAt || b.pumpStartedAt || b.createdAt || 0).getTime();
      return tA - tB;
    });

    if (sortedTanks.length === 0) {
      return { tanks: [], displayStr: '', source: 'no_tanks' };
    }

    // If pallet has startTime & date, find tanks whose feeding window covers this pallet
    if (pDate && pallet.startTime) {
      const palletStartMs = new Date(`${pDate}T${pallet.startTime}:00`).getTime();
      const palletEndMs = pallet.endTime ? new Date(`${pDate}T${pallet.endTime}:00`).getTime() : (palletStartMs + 45 * 60 * 1000);

      const timeMatched = sortedTanks.filter((t) => {
        const pumpMs = t.pumpFinishedAt ? new Date(t.pumpFinishedAt).getTime() : (t.pumpStartedAt ? new Date(t.pumpStartedAt).getTime() : 0);
        const depletedMs = t.depletedAt ? new Date(t.depletedAt).getTime() : Infinity;
        return pumpMs <= palletEndMs && depletedMs >= palletStartMs;
      });

      if (timeMatched.length > 0) {
        const displayStr = timeMatched.map((t) => `#${t.tankNumber}`).join(' + ');
        return { tanks: timeMatched, displayStr, source: 'time_window' };
      }
    }

    // If exact time window didn't match, match by date and sequential pallet order
    if (pDate) {
      const sameDateTanks = sortedTanks.filter((t) => {
        const tDate = (t.pumpFinishedAt || t.pumpStartedAt || t.createdAt || '').split('T')[0];
        const dDate = t.depletedAt ? t.depletedAt.split('T')[0] : null;
        return tDate === pDate || (tDate <= pDate && (!dDate || dDate >= pDate));
      });

      if (sameDateTanks.length > 0) {
        const estPalletsPerTank = Math.max(1, Math.floor((Number(matchedVessel.singleBatchVolume) || 1000) / 300));
        const tankIdx = Math.min(sameDateTanks.length - 1, Math.floor((Math.max(1, pNum) - 1) / estPalletsPerTank));
        const assignedTank = sameDateTanks[tankIdx] || sameDateTanks[0];
        return { tanks: [assignedTank], displayStr: `#${assignedTank.tankNumber}`, source: 'date_sequence' };
      }
    }

    // Fallback: active tank on floor
    const fallbackTank = matchedVessel.activeTanks?.[0] || sortedTanks[sortedTanks.length - 1];
    if (fallbackTank) {
      return { tanks: [fallbackTank], displayStr: `#${fallbackTank.tankNumber}`, source: 'fallback_active' };
    }

    return { tanks: [], displayStr: '', source: 'none' };
  };

  // Open Admin Tank Override Modal for a Pallet
  const handleOpenTankOverrideModal = (pallet) => {
    const resolved = resolvePalletLiquidTanks(pallet);
    const currentLinked = Array.isArray(pallet.intermediateLiquidTanks) && pallet.intermediateLiquidTanks.length > 0
      ? pallet.intermediateLiquidTanks.map((t) => t.tankNumber).join(', ')
      : (resolved.displayStr ? resolved.displayStr.replace(/#/g, '').replace(/\+/g, ', ') : (pallet.intermediateLiquidTanksDisplay || ''));
    setTankOverridePallet(pallet);
    setTankOverrideInput(currentLinked);
  };

  // Save General Admin Tank Override
  const handleSaveTankOverride = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!tankOverridePallet) return;
    if (!isGeneralAdmin) {
      toast.error(isAr ? 'تعديل أرقام التانكات محصور بالمسؤول العام.' : 'Only General Admin can override linked tanks.');
      return;
    }

    const rawNums = (tankOverrideInput || '').split(/[,+\s]+/).map((s) => s.replace('#', '').trim()).filter(Boolean);
    if (rawNums.length === 0) {
      toast.error(isAr ? 'يرجى إدخال رقم تانك واحد على الأقل.' : 'Please enter at least one tank number.');
      return;
    }

    setIsSaving(true);
    try {
      const pId = tankOverridePallet.id || tankOverridePallet.palletId;
      const nowIso = new Date().toISOString();

      // Find matching tank details from floor_liquid_vessels
      const allAvailableTanks = floorLiquidVessels.flatMap((v) => [
        ...(Array.isArray(v.activeTanks) ? v.activeTanks : []),
        ...(Array.isArray(v.historyTanks) ? v.historyTanks : []),
      ]);

      const updatedTanks = rawNums.map((num) => {
        const matched = allAvailableTanks.find((t) => String(t.tankNumber) === String(num));
        return {
          tankId: matched?.tankId || `TANK-${num}`,
          tankNumber: num,
          lotNumber: matched?.lotNumber || `TANK-${num}`,
          materialCode: matched?.materialCode || '',
          consumedLiters: matched?.consumedLiters || 0,
          qaAcidity: matched?.qaAcidity || 5.0,
          rMaterialLots: Array.isArray(matched?.rMaterialLots) ? matched.rMaterialLots : [],
          adminOverridden: true,
          overriddenAt: nowIso,
          overriddenBy: currentUserName,
        };
      });

      const displayStr = updatedTanks.map((t) => `#${t.tankNumber}`).join(' + ');

      const overrideOps = [
        {
          op: 'set',
          col: 'staged_floor_pallets',
          id: pId,
          merge: true,
          data: {
            intermediateLiquidTanks: updatedTanks,
            intermediateLiquidTanksDisplay: displayStr,
            lastAdminTankOverrideAt: nowIso,
            lastAdminTankOverrideBy: currentUserName,
          },
        },
      ];

      if (tankOverridePallet.workOrderId) {
        const targetWO = workOrders.find((w) => w.id === tankOverridePallet.workOrderId);
        if (targetWO && Array.isArray(targetWO.pallets)) {
          const updatedPallets = targetWO.pallets.map((pl) => {
            if (pl.palletId === pId || pl.id === pId) {
              return {
                ...pl,
                intermediateLiquidTanks: updatedTanks,
                intermediateLiquidTanksDisplay: displayStr,
              };
            }
            return pl;
          });
          overrideOps.push({
            op: 'update',
            col: 'work_orders',
            id: tankOverridePallet.workOrderId,
            data: { pallets: updatedPallets },
          });
        }
      }

      const transId = `TRANS-PAL-${pId}`;
      overrideOps.push({
        op: 'update',
        col: 'production_transformations',
        id: transId,
        data: {
          intermediateLiquidTanks: updatedTanks,
          intermediateLiquidTanksDisplay: displayStr,
        },
      });

      for (const fv of floorLiquidVessels) {
        let modified = false;
        const mapTankList = (list) =>
          (list || []).map((t) => {
            if (rawNums.includes(String(t.tankNumber))) {
              modified = true;
              const consumed = Array.isArray(t.consumedByPallets) ? [...t.consumedByPallets] : [];
              if (!consumed.some((cp) => cp.palletId === pId)) {
                consumed.push({
                  orderNumber: tankOverridePallet.orderNumber || '',
                  workOrderId: tankOverridePallet.workOrderId || '',
                  palletId: pId,
                  palletNumber: Number(tankOverridePallet.palletNumber),
                  consumedLiters: 0,
                  timestamp: nowIso,
                  adminOverridden: true,
                });
              }
              const woIds = Array.isArray(t.finishedWorkOrderIds) ? [...t.finishedWorkOrderIds] : [];
              if (tankOverridePallet.orderNumber && !woIds.includes(String(tankOverridePallet.orderNumber))) {
                woIds.push(String(tankOverridePallet.orderNumber));
              }
              return { ...t, consumedByPallets: consumed, finishedWorkOrderIds: woIds };
            }
            return t;
          });
        const newActive = mapTankList(fv.activeTanks);
        const newHistory = mapTankList(fv.historyTanks);
        if (modified) {
          overrideOps.push({
            op: 'update',
            col: 'floor_liquid_vessels',
            id: fv.id || fv.materialCode,
            data: { activeTanks: newActive, historyTanks: newHistory },
          });
        }
      }

      await executeFloorOps({
        actionLabel: 'pallet_tank_override',
        primaryDocId: pId,
        ops: overrideOps,
        currentUser,
      });

      toast.success(
        isAr ? `تم تعديل التانكات المرتبطة بالباليتة إلى (${displayStr}) بنجاح.` : `Pallet linked tanks updated to (${displayStr}).`,
        isAr ? 'تم التعديل' : 'Updated'
      );
      setTankOverridePallet(null);
    } catch (err) {
      console.error('Error overriding pallet tanks:', err);
      toast.error(isAr ? 'فشل تعديل التانكات المرتبطة.' : 'Failed to update linked tanks.');
    } finally {
      setIsSaving(false);
    }
  };

  // Confirm Transfer of Staged Finished Pallets to FG Warehouse
  const handleConfirmTransferFg = async () => {
    if (!transferFgWarehouseId) {
      showAlert({ message: isAr ? 'يرجى اختيار مستودع المنتجات التامة.' : 'Please select target Finished Goods warehouse.', variant: 'warning' });
      return;
    }

    const isFgWh = finishedGoodsWarehouses.some((w) => w.id === transferFgWarehouseId);
    if (!isFgWh) {
      showAlert({ message: isAr ? 'المستودع المختار ليس مستودع منتجات تامة مصنف.' : 'Selected warehouse is not classified as a Finished Goods warehouse.', variant: 'warning' });
      return;
    }

    const palletsToTransfer = transferFgGroup
      ? transferFgGroup.pallets
      : activeStagedFloorPallets;

    if (!palletsToTransfer || palletsToTransfer.length === 0) {
      showAlert({ message: isAr ? 'لا توجد بالتات جاهزة للترحيل.' : 'No pallets to transfer.', variant: 'warning' });
      return;
    }

    setIsSaving(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const newTrnId = `TRN-FG-${todayStr}-${Math.floor(1000 + Math.random() * 9000)}`;
      const factoryWhId = factoryWarehouse?.id || warehouses[0]?.id || '';
      const targetWh = warehouses.find((w) => w.id === transferFgWarehouseId);
      const requiredVerifierId = targetWh?.responsibleUserId || '';

      const isAuthorizedDirectly = isGeneralAdmin || (requiredVerifierId && currentUserId === requiredVerifierId);
      const initialStatus = isAuthorizedDirectly ? 'completed' : 'pending_custodian_verification';

      const transferLines = palletsToTransfer.map((p) => {
        const ctnCost = Number(p.costPerLarge || 0);
        const pQtyL = Number(p.qtyLarge) || 0;
        const lineTotal = Number(p.palletTotalCost || (pQtyL * ctnCost).toFixed(2));

        return {
          itemId: p.finishedProductId || p.itemCode,
          itemCode: p.finishedProductId || p.itemCode,
          variantCode: p.packagingOptionCode || `${p.finishedProductId}-${p.packagingOptionSuffix}`,
          nameAr: p.productNameAr,
          nameEn: p.productNameEn || '',
          specs: p.packagingOptionNameAr || '',
          lotNumber: p.batchRangeDisplay || p.palletId || 'FG-LOT',
          smallUnit: p.outputSmallUnit || 'عبوة',
          largeUnitName: p.outputLargeUnit || 'كرتونة',
          packagingRatio: Number(p.packagingRatio) || 12,
          qtyLargeUnits: pQtyL,
          qtySmallUnits: Number(p.qtySmall) || 0,
          palletId: p.palletId,
          workOrderId: p.workOrderId,
          orderNumber: p.orderNumber,
          unitPrice: ctnCost,
          totalPrice: lineTotal,
          palletTotalCost: lineTotal,
          costPerLarge: ctnCost,
          costPerSmall: Number(p.costPerSmall || 0),
          intermediateLiquidTanks: p.intermediateLiquidTanks || null,
          intermediateLiquidTanksDisplay: p.intermediateLiquidTanksDisplay || null,
        };
      });

      const auditAction = isAuthorizedDirectly ? 'transfer_fg_completed_direct' : 'transfer_fg_requested_custodian';
      const auditNoteAr = isAuthorizedDirectly
        ? `تم ترحيل واستلام (${palletsToTransfer.length}) بالتات منتج تام بمستودع (${targetWh?.nameAr || 'المستودع المستهدف'}) فورياً`
        : `تم إنشاء طلب ترحيل (${palletsToTransfer.length}) بالتات منتج تام وبانتظار فحص واعتماد أمين العهدة (${getUserDisplayName(requiredVerifierId)})`;

      const transferDoc = {
        id: newTrnId,
        sourceWarehouse: factoryWhId,
        targetWarehouse: transferFgWarehouseId,
        transferDate: new Date().toISOString().split('T')[0],
        productionOrderRef: Array.from(new Set(palletsToTransfer.map((p) => p.orderNumber).filter(Boolean))).join(', '),
        notes: `ترحيل بالتات منتج تام من صالة الإنتاج (${palletsToTransfer.length} بالتات)`,
        lines: transferLines,
        status: initialStatus,
        requiredVerifierId: requiredVerifierId,
        issuedBy: currentUserName,
        issuedById: currentUserId,
        transferType: 'finished_goods',
        transferCategory: 'finished_goods',
        isFinishedGoods: true,
        verifiedBy: isAuthorizedDirectly ? currentUserName : '',
        verifiedAt: isAuthorizedDirectly ? new Date().toISOString() : '',
        auditTrail: [{
          version: '1.0',
          action: auditAction,
          status: initialStatus,
          performedBy: currentUserName,
          timestamp: new Date().toISOString(),
          noteAr: auditNoteAr,
          noteEn: `Transfer of ${palletsToTransfer.length} pallets to ${targetWh?.nameEn || targetWh?.nameAr}`,
        }],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const palletStatusToSet = isAuthorizedDirectly ? 'transferred_to_fg' : 'transfer_pending';
      const nowIso = new Date().toISOString();
      const { createdAt: _cfg, updatedAt: _ufg, ...serializableFgTrn } = transferDoc;
      const fgOps = [
        { op: 'set', col: 'stock_transfers', id: newTrnId, isNew: true, merge: false, data: serializableFgTrn },
      ];

      for (const p of palletsToTransfer) {
        fgOps.push({
          op: 'update',
          col: 'staged_floor_pallets',
          id: p.id || p.palletId,
          data: {
            status: palletStatusToSet,
            stagingStatus: palletStatusToSet,
            transferId: newTrnId,
            targetWarehouseId: transferFgWarehouseId,
            dispatchedAt: nowIso,
            dispatchedBy: currentUserName,
            dispatchedById: currentUserId,
            transferredAt: isAuthorizedDirectly ? nowIso : null,
            transferredBy: isAuthorizedDirectly ? currentUserName : null,
            transferAcceptedAt: isAuthorizedDirectly ? nowIso : null,
            verifiedBy: isAuthorizedDirectly ? currentUserName : null,
          },
        });

        if (p.workOrderId) {
          const wo = workOrders.find((o) => o.id === p.workOrderId);
          if (wo && Array.isArray(wo.pallets)) {
            const updatedOrderPallets = wo.pallets.map((orderPallet) => {
              if (orderPallet.palletId === p.palletId || (orderPallet.palletNumber === p.palletNumber && orderPallet.palletId === p.palletId)) {
                return {
                  ...orderPallet,
                  stagingStatus: palletStatusToSet,
                  transferId: newTrnId,
                  targetWarehouseId: transferFgWarehouseId,
                  dispatchedAt: nowIso,
                  dispatchedBy: currentUserName,
                  transferredAt: isAuthorizedDirectly ? nowIso : null,
                  transferAcceptedAt: isAuthorizedDirectly ? nowIso : null,
                  verifiedBy: isAuthorizedDirectly ? currentUserName : null,
                };
              }
              return orderPallet;
            });
            fgOps.push({ op: 'update', col: 'work_orders', id: wo.id, data: { pallets: updatedOrderPallets } });
          }
        }
      }

      await executeFloorOps({
        actionLabel: 'transfer_fg_pallets',
        primaryDocId: newTrnId,
        ops: fgOps,
        currentUser,
      });

      setShowTransferFgModal(false);
      setTransferFgGroup(null);

      if (isAuthorizedDirectly) {
        toast.success(
          isAr ? `تم ترحيل البالتات بنجاح إلى (${targetWh?.nameAr}) بموجب إذن التحويل: ${newTrnId}` : `Transferred successfully: ${newTrnId}`,
          isAr ? 'تم الترحيل' : 'Transferred'
        );
      } else {
        // Dispatch Action Required targeting FG Inward tab
        await createActionRequired({
          actionType: 'fg_inward_verification',
          docId: newTrnId,
          docNumber: newTrnId,
          title: `مطلوب فحص واستلام باليتات منتج تام: ${newTrnId}`,
          titleEn: `FG Inward Pallets Receipt Required: ${newTrnId}`,
          message: `ترحيل (${palletsToTransfer.length}) باليتة إلى مستودع [${targetWh?.nameAr || targetWh?.nameEn || 'المنتجات التامة'}]`,
          messageEn: `Transfer of ${palletsToTransfer.length} pallets to [${targetWh?.nameEn || targetWh?.nameAr || 'FG Warehouse'}]`,
          targetTab: 'fg_inward',
          targetModule: 'production',
          highlightId: newTrnId,
          createdBy: currentUserId,
          createdByName: currentUserName,
          targetUserId: requiredVerifierId || null,
          targetUserIds: requiredVerifierId ? [requiredVerifierId] : [],
          targetRoles: ['finished_goods_custodian', 'warehouse_keeper', 'storekeeper', 'general_admin'],
          createdAt: serverTimestamp()
        });

        showAlert({
          title: isAr ? 'تم إنشاء طلب التحويل' : 'Transfer Created',
          message: isAr
            ? `تم إنشاء طلب التحويل رقم (${newTrnId}) وهو الآن بانتظار فحص واعتماد أمين عهدة المستودع: ${getUserDisplayName(requiredVerifierId)}.`
            : `Transfer created (${newTrnId}) awaiting approval from custodian: ${getUserDisplayName(requiredVerifierId)}.`,
          variant: 'info'
        });
      }
    } catch (err) {
      console.error('Error transferring pallets:', err);
      toast.error(isAr ? 'حدث خطأ أثناء ترحيل البالتات.' : 'Error transferring pallets.');
    } finally {
      setIsSaving(false);
    }
  };

  // Custodian Approval & Handshake Handler for Pending Movements
  const handleApprovePendingTransfer = async (trn) => {
    if (!trn || trn.status !== 'pending_custodian_verification') return;

    const canApprove = isGeneralAdmin || (trn.requiredVerifierId && currentUserId === trn.requiredVerifierId);
    if (!canApprove) {
      showAlert({
        title: isAr ? 'صلاحية غير كافية' : 'Insufficient Permission',
        message: isAr
          ? `عفواً، اعتماد هذا التحويل يتطلب صلاحية أمين عهدة المستودع المستهدف (${getUserDisplayName(trn.requiredVerifierId)}) أو المسؤول العام.`
          : 'Approval requires the assigned warehouse custodian or General Admin.',
        variant: 'error'
      });
      return;
    }

    const confirmed = await showConfirm({
      title: isAr ? 'تأكيد استلام التحويل' : 'Confirm Transfer Receipt',
      message: isAr ? `هل تؤكد فحص واستلام شحنة التحويل رقم (${trn.id}) في عهدة المستودع؟` : `Confirm inspection and receipt of transfer ${trn.id}?`,
      confirmText: isAr ? 'تأكيد الاستلام' : 'Confirm',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
      variant: 'primary',
    });
    if (!confirmed) return;

    setIsSaving(true);
    try {
      const trnRef = doc(db, 'stock_transfers', trn.id);
      const auditTrail = [...(trn.auditTrail || [])];
      auditTrail.push({
        version: '1.0',
        action: 'transfer_custodian_approved',
        status: 'completed',
        performedBy: currentUserName,
        timestamp: new Date().toISOString(),
        noteAr: `تم فحص واعتماد التحويل واستلامه رسمياً في عهدة المستودع بواسطة (${currentUserName})`,
        noteEn: `Transfer verified and received in warehouse custody by (${currentUserName})`,
      });

      const approveOps = [
        {
          op: 'update',
          col: 'stock_transfers',
          id: trn.id,
          data: {
            status: 'completed',
            verifiedBy: currentUserName,
            verifiedById: currentUserId,
            verifiedAt: new Date().toISOString(),
            auditTrail,
          },
        },
      ];

      if (Array.isArray(trn.lines)) {
        for (const line of trn.lines) {
          if (line.palletId) {
            approveOps.push({
              op: 'update',
              col: 'staged_floor_pallets',
              id: line.palletId,
              data: {
                status: 'transferred_to_fg',
                transferredAt: new Date().toISOString(),
                transferredBy: currentUserName,
              },
            });

            if (line.workOrderId) {
              const wo = workOrders.find((o) => o.id === line.workOrderId);
              if (wo && Array.isArray(wo.pallets)) {
                const updatedOrderPallets = wo.pallets.map((orderPallet) => {
                  if (orderPallet.palletId === line.palletId) {
                    return { ...orderPallet, stagingStatus: 'transferred_to_fg' };
                  }
                  return orderPallet;
                });
                approveOps.push({ op: 'update', col: 'work_orders', id: wo.id, data: { pallets: updatedOrderPallets } });
              }
            }
          }
        }
      }

      await executeFloorOps({
        actionLabel: 'approve_pending_floor_transfer',
        primaryDocId: trn.id,
        ops: approveOps,
        currentUser,
      });

      showAlert({ message: isAr ? `تم اعتماد التحويل المخزني رقم (${trn.id}) ودخول الأصناف للمستودع بنجاح.` : `Transfer ${trn.id} verified successfully.`, variant: 'success' });
    } catch (err) {
      console.error('Error approving transfer:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء اعتماد التحويل.' : 'Error approving transfer.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Bulk Transfer Staged Materials to Destination Warehouse (With Custodian Approval)
  const handleBulkTransferStagedMaterials = async (targetWarehouseId) => {
    const itemsToTransfer = activeStagedFloorMaterials.filter((m) => m.targetWarehouseId === targetWarehouseId);
    if (itemsToTransfer.length === 0) return;

    setIsSaving(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const newTrnId = `TRN-SCRAP-${todayStr}-${Math.floor(1000 + Math.random() * 9000)}`;
      const factoryWhId = factoryWarehouse?.id || warehouses[0]?.id || '';
      const targetWh = warehouses.find((w) => w.id === targetWarehouseId);
      const requiredVerifierId = targetWh?.responsibleUserId || '';

      const isAuthorizedDirectly = isGeneralAdmin || (requiredVerifierId && currentUserId === requiredVerifierId);
      const initialStatus = isAuthorizedDirectly ? 'completed' : 'pending_custodian_verification';

      const transferLines = itemsToTransfer.map((item) => ({
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemNameAr: item.itemNameAr,
        unit: item.unit,
        qtySmallUnits: item.quantity,
        qtyLargeUnits: 0,
        reason: item.reason,
        variantCode: item.variantCode || '',
        lotNumber: item.lotNumber || '',
        unitCost: Number(item.unitCost) || 0,
      }));

      const auditAction = isAuthorizedDirectly ? 'transfer_staged_scrap_from_floor' : 'transfer_scrap_requested_custodian';
      const auditNoteAr = isAuthorizedDirectly
        ? `ترحيل خامات تالفة/مرتجعة مجمعة من صالة الإنتاج إلى (${targetWh?.nameAr || 'المستودع المستهدف'}) فورياً`
        : `طلب ترحيل خامات تالفة/مرتجعة مجمعة إلى (${targetWh?.nameAr}) وبانتظار اعتماد أمين العهدة (${getUserDisplayName(requiredVerifierId)})`;

      const transferDoc = {
        id: newTrnId,
        sourceWarehouse: factoryWhId,
        targetWarehouse: targetWarehouseId,
        transferDate: new Date().toISOString().split('T')[0],
        productionOrderRef: Array.from(new Set(itemsToTransfer.map((i) => i.orderNumber).filter(Boolean))).join(', '),
        notes: `ترحيل مجمع لخامات تالفة ومرتجعات بالصالة (${itemsToTransfer.length} بنود)`,
        lines: transferLines,
        status: initialStatus,
        requiredVerifierId: requiredVerifierId,
        issuedBy: currentUserName,
        issuedById: currentUserId,
        verifiedBy: isAuthorizedDirectly ? currentUserName : '',
        verifiedAt: isAuthorizedDirectly ? new Date().toISOString() : '',
        auditTrail: [{
          version: '1.0',
          action: auditAction,
          status: initialStatus,
          performedBy: currentUserName,
          timestamp: new Date().toISOString(),
          noteAr: auditNoteAr,
          noteEn: `Bulk transfer of staged scrap from production floor to ${targetWh?.nameEn || targetWh?.nameAr}`,
        }],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const itemStatusToSet = isAuthorizedDirectly ? 'transferred' : 'transfer_pending';
      const { createdAt: _cb, updatedAt: _ub, ...serializableBulkTrn } = transferDoc;
      await executeFloorOps({
        actionLabel: 'bulk_transfer_staged_materials',
        primaryDocId: newTrnId,
        ops: [
          { op: 'set', col: 'stock_transfers', id: newTrnId, isNew: true, merge: false, data: serializableBulkTrn },
          ...itemsToTransfer.map((item) => ({
            op: 'update',
            col: 'staged_floor_materials',
            id: item.id,
            data: {
              status: itemStatusToSet,
              transferId: newTrnId,
              transferredAt: isAuthorizedDirectly ? new Date().toISOString() : null,
              transferredBy: isAuthorizedDirectly ? currentUserName : null,
            },
          })),
        ],
        currentUser,
      });

      if (isAuthorizedDirectly) {
        showAlert({ message: isAr ? `تم ترحيل الخامات بنجاح إلى (${targetWh?.nameAr}) بموجب إذن التحويل: ${newTrnId}` : `Transferred successfully: ${newTrnId}`, variant: 'success' });
      } else {
        showAlert({ message: isAr
            ? `تم إنشاء طلب ترحيل الخامات رقم (${newTrnId}) وهو الآن بانتظار فحص واعتماد أمين عهدة المستودع: ${getUserDisplayName(requiredVerifierId)}.`
            : `Transfer created (${newTrnId}) awaiting custodian approval: ${getUserDisplayName(requiredVerifierId)}.`, variant: 'warning' });
      }
    } catch (err) {
      console.error('Error executing bulk transfer:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء ترحيل الخامات للمستودع.' : 'Error executing bulk transfer.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Plan Handlers
  const handleOpenCreatePlan = () => {
    if (isOrderLocked(selectedPlanDate)) {
      showAlert({ message: isAr ? '🚫 تاريخ الخطة هذا سابق ومقفل ضد إضافة أوامر تشغيل جديدة (محصور بالمسؤول العام).' : 'This plan date is in the past and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    setEditingPlanOrder(null);
    setIsPlanBomMatrixExpanded(false);
    const existingOrders = workOrders.filter((o) => o.planDate === selectedPlanDate && o.status !== 'cancelled');
    const nextSeq = existingOrders.length > 0 
      ? Math.max(...existingOrders.map((o) => Number(o.importanceRank) || 0)) + 1 
      : 1;

    setPlanFormData({
      orderNumber: generateOrderNumber(selectedPlanDate),
      planDate: selectedPlanDate,
      finishedProductId: '', // Blank by default
      packagingOptionSuffix: 'A',
      packagingRatio: 12,
      bomRecipeId: '',
      productionLine: categories[0]?.key || 'white_o',
      priority: 'today',
      importanceRank: nextSeq,
      qtyExactness: 'approximate',
      plannedQtyLarge: 100,
      plannedQtySmall: 1200,
      componentSelections: {},
      processId: '',
      processCode: '',
      processNameAr: '',
      processNameEn: '',
      stepStaffing: [],
      notes: '',
    });
    setSelectedInheritOrderId('');
    setInheritFeedback(false);
    setShowPlanModal(true);
  };

  const handleOpenEditPlan = (order) => {
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل ضد التعديل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    setEditingPlanOrder(order);
    setIsPlanBomMatrixExpanded(false);
    const prod = finishedProducts.find((p) => p.code === order.finishedProductId);

    // Resolve staffing: use existing or find steps from process
    let resolvedStaffing = Array.isArray(order.stepStaffing) && order.stepStaffing.length > 0 ? order.stepStaffing : [];
    if (resolvedStaffing.length === 0 && (order.processId || order.processCode)) {
      const proc = productionProcesses.find((p) => p.id === order.processId || p.processCode === order.processCode);
      if (proc) {
        resolvedStaffing = (proc.steps || []).map((s) => ({
          stepNum: s.stepNum,
          stepName: s.name,
          stepDesc: s.desc || '',
          mandatory: !!s.mandatory,
          workers: [],
        }));
      }
    }

    setPlanFormData({
      orderNumber: order.orderNumber || order.id,
      planDate: order.planDate,
      finishedProductId: order.finishedProductId,
      packagingOptionSuffix: order.packagingOptionSuffix || 'A',
      packagingRatio: Number(order.packagingRatio) || 12,
      bomRecipeId: order.bomRecipeId || '',
      productionLine: order.productionLine || prod?.productionLine || categories[0]?.key || 'white_o',
      priority: order.priority || 'today',
      importanceRank: Number(order.importanceRank) || 1,
      qtyExactness: order.qtyExactness || 'approximate',
      plannedQtyLarge: Number(order.plannedQtyLarge) || 100,
      plannedQtySmall: Number(order.plannedQtySmall) || 1200,
      componentSelections: order.componentSelections || {},
      processId: order.processId || '',
      processCode: order.processCode || '',
      processNameAr: order.processNameAr || '',
      processNameEn: order.processNameEn || '',
      stepStaffing: resolvedStaffing,
      notes: order.notes || '',
      isRework: !!order.isRework,
      reworkSourceVouchers: order.reworkSourceVouchers || [],
      reworkFaultTags: order.reworkFaultTags || [],
      missingSmallUnits: Number(order.missingSmallUnits) || 0,
      originalReturnQtyLarge: order.originalReturnQtyLarge != null ? Number(order.originalReturnQtyLarge) : (getOriginalReturnQty(order)?.qtyLarge ?? null),
      originalReturnQtySmall: order.originalReturnQtySmall != null ? Number(order.originalReturnQtySmall) : (getOriginalReturnQty(order)?.qtySmall ?? null),
      detectedFromOrderNumber: order.detectedFromOrderNumber || null,
    });
    setSelectedInheritOrderId('');
    setInheritFeedback(false);
    setShowPlanModal(true);
  };

  const handleClonePlan = (order) => {
    setEditingPlanOrder(null);
    setIsPlanBomMatrixExpanded(false);
    const origFallback = getOriginalReturnQty(order);
    setPlanFormData({
      ...order,
      orderNumber: generateOrderNumber(selectedPlanDate),
      planDate: selectedPlanDate,
      importanceRank: workOrders.filter((o) => o.planDate === selectedPlanDate).length + 1,
      stepStaffing: Array.isArray(order.stepStaffing) ? JSON.parse(JSON.stringify(order.stepStaffing)) : [],
      notes: `نسخة من ${order.orderNumber}`,
      originalReturnQtyLarge: order.originalReturnQtyLarge != null ? Number(order.originalReturnQtyLarge) : (origFallback?.qtyLarge ?? null),
      originalReturnQtySmall: order.originalReturnQtySmall != null ? Number(order.originalReturnQtySmall) : (origFallback?.qtySmall ?? null),
    });
    setSelectedInheritOrderId('');
    setInheritFeedback(false);
    setShowPlanModal(true);
  };

  // Unified Workers Pool (Users from usersList + Manual Workers from production_workers)
  const combinedWorkerPool = useMemo(() => {
    const systemWorkers = (usersList || [])
      .filter((u) => u.isActive !== false && u.status !== 'inactive')
      .map((u) => ({
        id: u.id,
        name: isAr ? (u.nameAr || u.name) : (u.name || u.nameAr),
        nameAr: u.nameAr || u.name || '',
        nameEn: u.nameEn || u.name || '',
        role: u.role || 'عامل تشغيل',
        department: u.department || 'الإنتاج',
        isManual: false,
      }));

    const manualList = (manualWorkers || [])
      .filter((w) => w.isActive !== false)
      .map((w) => ({
        id: w.id,
        name: isAr ? (w.nameAr || w.name) : (w.name || w.nameAr),
        nameAr: w.nameAr || w.name || '',
        nameEn: w.nameEn || w.name || '',
        role: w.role || 'عامل تشغيل',
        department: w.department || 'الإنتاج',
        isManual: true,
      }));

    return [...systemWorkers, ...manualList];
  }, [usersList, manualWorkers, isAr]);

  // Production Process Compatibility Resolver
  const getCompatibleProcesses = (prodCode) => {
    if (!prodCode) return [];
    const prod = finishedProducts.find((p) => p.code === prodCode);
    const matched = productionProcesses.filter((proc) => {
      if (proc.status === 'inactive') return false;
      const list = proc.compatibleProductIds || [];
      return list.includes(prodCode);
    });
    if (matched.length > 0) return matched;

    // Category match fallback
    const prodCat = prod?.categoryKey || prod?.category || '';
    const catMatched = productionProcesses.filter((proc) => {
      if (proc.status === 'inactive') return false;
      if (!proc.category || !prodCat) return false;
      return proc.category.toLowerCase() === prodCat.toLowerCase();
    });
    if (catMatched.length > 0) return catMatched;

    return productionProcesses.filter((proc) => proc.status !== 'inactive');
  };

  // Update recent worker memory for a process step in Firestore (max 5, MRU order, global across all users)
  const updateStepWorkerMemory = async (processId, stepNum, newWorkerIds) => {
    if (!processId || stepNum == null || !newWorkerIds || newWorkerIds.length === 0) return;
    const proc = productionProcesses.find(
      (p) => p.id === processId || p.processCode === processId
    );
    if (!proc || !proc.id) return;

    const currentMemMap = proc.stepWorkerMemory || {};
    const currentStepList = Array.isArray(currentMemMap[stepNum]) ? currentMemMap[stepNum] : [];

    // Prepend newly assigned worker IDs, deduplicate while preserving MRU order, cap at 5
    const combined = [...newWorkerIds, ...currentStepList];
    const deduplicated = [];
    for (const id of combined) {
      if (id && !deduplicated.includes(id)) {
        deduplicated.push(id);
      }
    }
    const updatedList = deduplicated.slice(0, 5);

    // If identical, do nothing to prevent redundant Firestore writes
    if (JSON.stringify(currentStepList) === JSON.stringify(updatedList)) return;

    const updatedMemoryMap = {
      ...currentMemMap,
      [stepNum]: updatedList,
    };

    try {
      await updateDoc(doc(db, 'production_processes', proc.id), {
        stepWorkerMemory: updatedMemoryMap,
      });
    } catch (err) {
      console.error('Error updating stepWorkerMemory in Firestore:', err);
    }
  };

  // Process Selection Handler for Plan Form
  const handlePlanProcessChange = (procId) => {
    const proc = productionProcesses.find((p) => p.id === procId || p.processCode === procId);
    if (!proc) {
      setPlanFormData((prev) => ({
        ...prev,
        processId: '',
        processCode: '',
        processNameAr: '',
        processNameEn: '',
        stepStaffing: [],
      }));
      return;
    }
    const prevStaffing = planFormData.stepStaffing || [];
    const newStaffing = (proc.steps || []).map((s) => {
      const existing = prevStaffing.find((ps) => ps.stepName === s.name || ps.stepNum === s.stepNum);
      return {
        stepNum: s.stepNum,
        stepName: s.name,
        stepDesc: s.desc || '',
        mandatory: !!s.mandatory,
        isQualityInspector: Boolean(s.isQualityInspector),
        workers: existing?.workers ? [...existing.workers] : [],
      };
    });

    setPlanFormData((prev) => ({
      ...prev,
      processId: proc.id || proc.processCode,
      processCode: proc.processCode,
      processNameAr: proc.nameAr,
      processNameEn: proc.nameEn || '',
      stepStaffing: newStaffing,
    }));
    setSelectedInheritOrderId('');
  };

  // Multi-Worker Assignment Toggler for Plan Steps
  const handleToggleWorkerInPlanStep = (stepNum, worker) => {
    let wasAdded = false;
    let targetProcessId = planFormData.processId;
    setPlanFormData((prev) => {
      targetProcessId = prev.processId;
      const currentStaffing = prev.stepStaffing || [];
      const updated = currentStaffing.map((step) => {
        if (step.stepNum !== stepNum) return step;
        const currentWorkers = step.workers || [];
        const exists = currentWorkers.some((w) => w.workerId === worker.id);
        if (!exists) wasAdded = true;
        const newWorkers = exists
          ? currentWorkers.filter((w) => w.workerId !== worker.id)
          : [...currentWorkers, { workerId: worker.id, workerName: worker.name, isManual: !!worker.isManual }];
        return { ...step, workers: newWorkers };
      });
      return { ...prev, stepStaffing: updated };
    });
    if (wasAdded && targetProcessId) {
      updateStepWorkerMemory(targetProcessId, stepNum, [worker.id]);
    }
  };

  // Process Selection Handler for Pallet Form
  const handlePalletProcessChange = (procId) => {
    const proc = productionProcesses.find((p) => p.id === procId || p.processCode === procId);
    if (!proc) {
      setPalletFormData((prev) => ({
        ...prev,
        processId: '',
        processCode: '',
        processNameAr: '',
        stepStaffing: [],
      }));
      return;
    }
    const prevStaffing = palletFormData.stepStaffing || [];
    const newStaffing = (proc.steps || []).map((s) => {
      const existing = prevStaffing.find((ps) => ps.stepName === s.name || ps.stepNum === s.stepNum);
      return {
        stepNum: s.stepNum,
        stepName: s.name,
        stepDesc: s.desc || '',
        mandatory: !!s.mandatory,
        isQualityInspector: Boolean(s.isQualityInspector),
        workers: existing?.workers ? [...existing.workers] : [],
      };
    });

    setPalletFormData((prev) => ({
      ...prev,
      processId: proc.id || proc.processCode,
      processCode: proc.processCode,
      processNameAr: proc.nameAr,
      stepStaffing: newStaffing,
    }));
  };

  // Multi-Worker Assignment Toggler for Pallet Steps
  const handleToggleWorkerInPalletStep = (stepNum, worker) => {
    let wasAdded = false;
    let targetProcessId = palletFormData.processId;
    setPalletFormData((prev) => {
      targetProcessId = prev.processId;
      const currentStaffing = prev.stepStaffing || [];
      const updated = currentStaffing.map((step) => {
        if (step.stepNum !== stepNum) return step;
        const currentWorkers = step.workers || [];
        const exists = currentWorkers.some((w) => w.workerId === worker.id);
        if (!exists) wasAdded = true;
        const newWorkers = exists
          ? currentWorkers.filter((w) => w.workerId !== worker.id)
          : [...currentWorkers, { workerId: worker.id, workerName: worker.name, isManual: !!worker.isManual }];
        return { ...step, workers: newWorkers };
      });
      return { ...prev, stepStaffing: updated };
    });
    if (wasAdded && targetProcessId) {
      updateStepWorkerMemory(targetProcessId, stepNum, [worker.id]);
    }
  };

  // Quick Manual Worker Creation on the Fly
  const handleQuickAddManualWorker = async (e) => {
    e.preventDefault();
    if (!quickWorkerName.trim()) return;
    const newWorkerId = `EMP-${Date.now()}`;
    const workerObj = {
      id: newWorkerId,
      employeeCode: newWorkerId,
      name: quickWorkerName.trim(),
      nameAr: quickWorkerName.trim(),
      nameEn: quickWorkerName.trim(),
      jobTitle: quickWorkerRole.trim() || 'عامل تشغيل',
      role: 'standard',
      departmentId: 'DEPT-PROD',
      departmentIds: ['DEPT-PROD'],
      departmentNameAr: 'إدارة الإنتاج والتصنيع',
      operationalTags: ['operator'],
      isSystemUser: false,
      linkedUserId: null,
      status: 'active',
      isActive: true,
      createdAt: new Date().toISOString(),
      createdBy: currentUserName,
    };

    try {
      const upsertEmpFn = httpsCallable(functions, 'hrUpsertEmployeeAndUser');
      await upsertEmpFn({
        empId: newWorkerId,
        isNew: true,
        empPayload: workerObj,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      // Auto-assign to triggered context if available
      if (quickWorkerTargetContext) {
        if (quickWorkerTargetContext.type === 'plan') {
          handleToggleWorkerInPlanStep(quickWorkerTargetContext.stepNum, workerObj);
        } else if (quickWorkerTargetContext.type === 'pallet') {
          handleToggleWorkerInPalletStep(quickWorkerTargetContext.stepNum, workerObj);
        }
      }
      setQuickWorkerName('');
      setShowQuickWorkerModal(false);
      setQuickWorkerTargetContext(null);
    } catch (err) {
      console.error('Error saving manual worker:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ العامل.' : 'Error saving worker.', variant: 'error' });
    }
  };

  // Universal Crew Clipboard Handlers
  const handleCopyStepCrew = (step) => {
    if (!step?.workers || step.workers.length === 0) return;
    setCopiedStepCrew(step.workers.map((w) => ({ ...w })));
    setLastCopiedStepNum(step.stepNum);
    setTimeout(() => {
      setLastCopiedStepNum(null);
    }, 2500);
  };

  const handlePasteStepCrewInPlan = (stepNum) => {
    if (!copiedStepCrew || copiedStepCrew.length === 0) return;
    setPlanFormData((prev) => {
      const currentStaffing = prev.stepStaffing || [];
      const updated = currentStaffing.map((step) => {
        if (step.stepNum !== stepNum) return step;
        const currentWorkers = step.workers || [];
        const existingIds = new Set(currentWorkers.map((w) => w.workerId));
        const newWorkersToAppend = copiedStepCrew
          .filter((w) => !existingIds.has(w.workerId))
          .map((w) => ({ ...w }));
        return {
          ...step,
          workers: [...currentWorkers, ...newWorkersToAppend],
        };
      });
      return { ...prev, stepStaffing: updated };
    });
    if (planFormData.processId) {
      updateStepWorkerMemory(planFormData.processId, stepNum, copiedStepCrew.map((w) => w.workerId));
    }
  };

  const handlePasteStepCrewInPallet = (stepNum) => {
    if (!copiedStepCrew || copiedStepCrew.length === 0) return;
    setPalletFormData((prev) => {
      const currentStaffing = prev.stepStaffing || [];
      const updated = currentStaffing.map((step) => {
        if (step.stepNum !== stepNum) return step;
        const currentWorkers = step.workers || [];
        const existingIds = new Set(currentWorkers.map((w) => w.workerId));
        const newWorkersToAppend = copiedStepCrew
          .filter((w) => !existingIds.has(w.workerId))
          .map((w) => ({ ...w }));
        return {
          ...step,
          workers: [...currentWorkers, ...newWorkersToAppend],
        };
      });
      return { ...prev, stepStaffing: updated };
    });
    if (palletFormData.processId) {
      updateStepWorkerMemory(palletFormData.processId, stepNum, copiedStepCrew.map((w) => w.workerId));
    }
  };

  // Helper to format worker options for SearchableSelect with MRU memory (up to 5 recent workers per process step)
  const getWorkerOptionsForStep = (assignedWorkers = [], processId, stepNum) => {
    const assignedIds = new Set((assignedWorkers || []).map((w) => w.workerId));

    // Resolve recent worker IDs for this process step (max 5)
    const proc = productionProcesses.find(
      (p) => p.id === processId || p.processCode === processId
    );
    const recentIds = (proc?.stepWorkerMemory && Array.isArray(proc.stepWorkerMemory[stepNum]))
      ? proc.stepWorkerMemory[stepNum]
      : [];

    const recentIdSet = new Set(recentIds);

    // 1. Recent workers (ordered by MRU sequence)
    const recentOpts = [];
    recentIds.forEach((rId) => {
      const w = combinedWorkerPool.find((worker) => worker.id === rId);
      if (w) {
        const isAlreadyAssigned = assignedIds.has(w.id);
        recentOpts.push({
          value: w.id,
          label: w.name,
          sublabel: w.isManual ? (isAr ? 'عامل مؤقت' : 'Manual') : (w.role || w.department || ''),
          group: isAr ? 'المعينون مؤخراً' : 'Recent Crew',
          disabled: isAlreadyAssigned,
          badgeText: isAlreadyAssigned ? (isAr ? 'مُسند' : 'Assigned') : (isAr ? 'مؤخراً' : 'Recent'),
        });
      }
    });

    // 2. Remaining workers from combinedWorkerPool
    const remainingOpts = [];
    const otherGroupLabel = recentOpts.length > 0
      ? (isAr ? 'باقي العمال' : 'Other Workers')
      : (isAr ? 'كافة العمال' : 'All Workers');

    combinedWorkerPool.forEach((w) => {
      if (!recentIdSet.has(w.id)) {
        const isAlreadyAssigned = assignedIds.has(w.id);
        remainingOpts.push({
          value: w.id,
          label: w.name,
          sublabel: w.isManual ? (isAr ? 'عامل مؤقت' : 'Manual') : (w.role || w.department || ''),
          group: otherGroupLabel,
          disabled: isAlreadyAssigned,
          badgeText: isAlreadyAssigned ? (isAr ? 'مُسند' : 'Assigned') : undefined,
        });
      }
    });

    return [...recentOpts, ...remainingOpts];
  };

  // Candidate orders for SOP staff inheritance (same-day primary, fallback to most recent date)
  const eligibleInheritanceOrders = useMemo(() => {
    if (!planFormData.processId) return { orders: [], isFallback: false, fallbackDate: null };

    // Resolve target process
    const targetProc = productionProcesses.find(
      (p) => p.id === planFormData.processId || p.processCode === planFormData.processId
    );
    const targetProcId = targetProc?.id;
    const targetProcCode = targetProc?.processCode;

    const targetPlanDate = planFormData.planDate || selectedPlanDate;

    // Helper to check if an order has staffed workers
    const hasAssignedWorkers = (order) => {
      return Array.isArray(order.stepStaffing) && order.stepStaffing.some(
        (s) => Array.isArray(s.workers) && s.workers.length > 0
      );
    };

    // Filter candidate orders matching process, excluding currently edited order, not cancelled, and with assigned workers
    const allMatching = workOrders.filter((o) => {
      if (editingPlanOrder && o.id === editingPlanOrder.id) return false;
      if (o.status === 'cancelled') return false;
      const matchesProc = (targetProcId && o.processId === targetProcId) ||
                          (targetProcCode && o.processCode === targetProcCode) ||
                          o.processId === planFormData.processId ||
                          o.processCode === planFormData.processId;
      if (!matchesProc) return false;
      return hasAssignedWorkers(o);
    });

    // 1. Same-day orders
    const sameDayOrders = allMatching.filter((o) => o.planDate === targetPlanDate);
    if (sameDayOrders.length > 0) {
      return { orders: sameDayOrders, isFallback: false, fallbackDate: null };
    }

    // 2. Fallback to the most recent preceding date with matching staffed orders
    const otherOrders = allMatching.filter((o) => o.planDate !== targetPlanDate);
    if (otherOrders.length === 0) {
      return { orders: [], isFallback: false, fallbackDate: null };
    }

    otherOrders.sort((a, b) => (b.planDate || '').localeCompare(a.planDate || ''));
    const mostRecentDate = otherOrders[0].planDate;
    const fallbackOrders = otherOrders.filter((o) => o.planDate === mostRecentDate);

    return { orders: fallbackOrders, isFallback: true, fallbackDate: mostRecentDate };
  }, [planFormData.processId, planFormData.planDate, selectedPlanDate, workOrders, productionProcesses, editingPlanOrder]);

  // Options for staff inheritance dropdown
  const inheritOrderOptions = useMemo(() => {
    if (!eligibleInheritanceOrders.orders || eligibleInheritanceOrders.orders.length === 0) return [];
    return eligibleInheritanceOrders.orders.map((o) => {
      const prod = finishedProducts.find((p) => p.code === o.finishedProductId);
      const prodName = isAr
        ? (o.productNameAr || prod?.nameAr || o.productNameEn || o.finishedProductId || o.orderNumber)
        : (o.productNameEn || prod?.nameEn || o.productNameAr || o.finishedProductId || o.orderNumber);
      const workerCount = (o.stepStaffing || []).reduce(
        (acc, s) => acc + (Array.isArray(s.workers) ? s.workers.length : 0),
        0
      );
      const prefix = eligibleInheritanceOrders.isFallback ? `[${o.planDate}] ` : '';
      return {
        value: o.id,
        label: `${prefix}${prodName}`,
        sublabel: `#${o.orderNumber || o.id}`,
        badgeText: isAr ? `${workerCount} عمال` : `${workerCount} workers`,
      };
    });
  }, [eligibleInheritanceOrders, finishedProducts, isAr]);

  // Handler to apply crew inheritance from selected candidate work order
  const handleApplyStaffInheritance = () => {
    if (!selectedInheritOrderId) return;
    const sourceOrder = workOrders.find((o) => o.id === selectedInheritOrderId);
    if (!sourceOrder || !Array.isArray(sourceOrder.stepStaffing)) return;

    const sourceStaffing = sourceOrder.stepStaffing;

    // Replace current step staffing with source staffing (matching by stepNum or stepName)
    setPlanFormData((prev) => {
      const currentSteps = prev.stepStaffing || [];
      const updatedSteps = currentSteps.map((curStep) => {
        const matchedSource = sourceStaffing.find(
          (s) => s.stepNum === curStep.stepNum || (s.stepName && s.stepName === curStep.stepName)
        );
        if (matchedSource && Array.isArray(matchedSource.workers)) {
          return {
            ...curStep,
            workers: matchedSource.workers.map((w) => ({ ...w })),
          };
        }
        return {
          ...curStep,
          workers: [],
        };
      });
      return { ...prev, stepStaffing: updatedSteps };
    });

    // Automatically update global MRU memory for each step
    if (planFormData.processId) {
      sourceStaffing.forEach((srcStep) => {
        if (Array.isArray(srcStep.workers) && srcStep.workers.length > 0) {
          updateStepWorkerMemory(
            planFormData.processId,
            srcStep.stepNum,
            srcStep.workers.map((w) => w.workerId)
          );
        }
      });
    }

    setInheritFeedback(true);
    setTimeout(() => setInheritFeedback(false), 3000);
  };

  // Helper to save a custom rework process to Firestore (autosaved to line library)
  const saveCustomReworkProcess = async ({
    targetProduct,
    lineKey,
    faultTags = [],
    steps = [],
  }) => {
    // Clean empty steps and re-index
    const cleanedSteps = (steps || [])
      .filter((s) => s && (s.stepName || s.name || '').trim() !== '')
      .map((s, idx) => ({
        stepNum: idx + 1,
        name: (s.stepName || s.name || '').trim(),
        desc: (s.desc || s.stepDesc || '').trim(),
        mandatory: false,
        workers: Array.isArray(s.workers) ? s.workers.map((w) => ({ ...w })) : [],
      }));

    if (cleanedSteps.length === 0) return null;

    // Resolve production line key
    const effectiveLine = (
      lineKey ||
      targetProduct?.categoryKey ||
      targetProduct?.category ||
      targetProduct?.productionLine ||
      'GEN'
    ).toUpperCase();

    // Find next sequence number for RWK-{LINE_KEY}-{SEQ}
    const prefix = `RWK-${effectiveLine}-`;
    let maxSeq = 0;
    (productionProcesses || []).forEach((p) => {
      const code = (p.processCode || p.id || '').toUpperCase();
      if (code.startsWith(prefix)) {
        const numPart = parseInt(code.replace(prefix, ''), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    });
    const nextSeq = maxSeq + 1;
    const seqStr = String(nextSeq).padStart(3, '0');
    const processCode = `${prefix}${seqStr}`;

    // Find repeat count for this product and fault combination
    const prodCode = targetProduct?.code || targetProduct?.finishedProductId || targetProduct?.id || '';
    const existingReworksForProduct = (productionProcesses || []).filter((p) => {
      if (!p.isReworkProcess) return false;
      return Array.isArray(p.compatibleProductIds) && p.compatibleProductIds.includes(prodCode);
    });
    const repeatCount = existingReworksForProduct.length + 1;

    // Format process names: "Fault Type Tags" + "product name" + # repeats
    const tagsStrAr = faultTags.length > 0 ? `[${faultTags.join('، ')}] ` : '';
    const tagsStrEn = faultTags.length > 0 ? `[${faultTags.join(', ')}] ` : '';
    const prodNameAr = targetProduct?.nameAr || prodCode;
    const prodNameEn = targetProduct?.nameEn || targetProduct?.nameAr || prodCode;

    const nameAr = `${tagsStrAr}${prodNameAr} #${repeatCount}`;
    const nameEn = `${tagsStrEn}${prodNameEn} #${repeatCount}`;

    // Build step worker memory map
    const initialMemory = {};
    cleanedSteps.forEach((s) => {
      if (Array.isArray(s.workers) && s.workers.length > 0) {
        initialMemory[s.stepNum] = s.workers.map((w) => w.workerId).slice(0, 5);
      }
    });

    const payload = {
      processCode,
      nameAr,
      nameEn,
      category: (
        lineKey ||
        targetProduct?.categoryKey ||
        targetProduct?.category ||
        targetProduct?.productionLine ||
        'general'
      ).toLowerCase(),
      isReworkProcess: true,
      faultTags: Array.isArray(faultTags) ? faultTags : [],
      repeatCount,
      compatibleProductIds: prodCode ? [prodCode] : [],
      steps: cleanedSteps.map((s) => ({
        stepNum: s.stepNum,
        name: s.name,
        desc: s.desc || '',
        mandatory: false,
      })),
      stepWorkerMemory: initialMemory,
      createdAt: serverTimestamp(),
      createdBy: currentUser?.id || currentUser?.uid || 'admin',
      createdByName: currentUserName,
      updatedAt: serverTimestamp(),
    };

    const docRef = await addDoc(collection(db, 'production_processes'), payload);
    return { id: docRef.id, processCode, nameAr, nameEn, steps: cleanedSteps };
  };

  // Reusable Rework Processes for Plan Modal
  const availablePlanReworkProcesses = useMemo(() => {
    if (!planFormData.isRework) return [];
    const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
    const prodCat = (prod?.categoryKey || prod?.category || prod?.productionLine || planFormData.productionLine || '').toLowerCase();
    const faultTags = planFormData.reworkFaultTags || [];

    const reworks = (productionProcesses || []).filter((p) => p.isReworkProcess === true && p.status !== 'inactive');

    return reworks.map((p) => {
      const isSameLine = (p.category || '').toLowerCase() === prodCat;
      const sharedTagsCount = (p.faultTags || []).filter((t) => faultTags.includes(t)).length;
      let score = 0;
      if (isSameLine) score += 10;
      score += sharedTagsCount * 5;

      const group = sharedTagsCount > 0
        ? (isAr ? 'متطابقة مع العيوب' : 'Matching Faults')
        : isSameLine
        ? (isAr ? 'نفس الخط' : 'Same Line')
        : (isAr ? 'مسارات أخرى' : 'Other SOPs');

      return {
        value: p.id || p.processCode,
        label: isAr ? (p.nameAr || p.nameEn) : (p.nameEn || p.nameAr),
        sublabel: `[${p.processCode}] • ${(p.steps || []).length} ${isAr ? 'خطوات' : 'steps'}`,
        badgeText: isAr ? 'مسار تصليح' : 'Rework SOP',
        group,
        score,
        processObj: p,
      };
    }).sort((a, b) => b.score - a.score);
  }, [planFormData.isRework, planFormData.finishedProductId, planFormData.productionLine, planFormData.reworkFaultTags, productionProcesses, finishedProducts, isAr]);

  // Reusable Rework Processes for Pallet Modal
  const availablePalletReworkProcesses = useMemo(() => {
    if (!palletTargetOrder?.isRework) return [];
    const prodCode = palletTargetOrder.finishedProductId || palletTargetOrder.productCode;
    const prod = finishedProducts.find((p) => p.code === prodCode);
    const prodCat = (prod?.categoryKey || prod?.category || prod?.productionLine || palletTargetOrder.productionLine || '').toLowerCase();
    const faultTags = palletTargetOrder.reworkFaultTags || [];

    const reworks = (productionProcesses || []).filter((p) => p.isReworkProcess === true && p.status !== 'inactive');

    return reworks.map((p) => {
      const isSameLine = (p.category || '').toLowerCase() === prodCat;
      const sharedTagsCount = (p.faultTags || []).filter((t) => faultTags.includes(t)).length;
      let score = 0;
      if (isSameLine) score += 10;
      score += sharedTagsCount * 5;

      const group = sharedTagsCount > 0
        ? (isAr ? 'متطابقة مع العيوب' : 'Matching Faults')
        : isSameLine
        ? (isAr ? 'نفس الخط' : 'Same Line')
        : (isAr ? 'مسارات أخرى' : 'Other SOPs');

      return {
        value: p.id || p.processCode,
        label: isAr ? (p.nameAr || p.nameEn) : (p.nameEn || p.nameAr),
        sublabel: `[${p.processCode}] • ${(p.steps || []).length} ${isAr ? 'خطوات' : 'steps'}`,
        badgeText: isAr ? 'مسار تصليح' : 'Rework SOP',
        group,
        score,
        processObj: p,
      };
    }).sort((a, b) => b.score - a.score);
  }, [palletTargetOrder?.isRework, palletTargetOrder?.finishedProductId, palletTargetOrder?.productCode, palletTargetOrder?.productionLine, palletTargetOrder?.reworkFaultTags, productionProcesses, finishedProducts, isAr]);

  // Dynamic preview name for plan rework process
  const planReworkPreviewName = useMemo(() => {
    if (!planFormData.isRework) return '';
    const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
    const prodCode = planFormData.finishedProductId || '';
    const faultTags = planFormData.reworkFaultTags || [];

    const existingReworksForProduct = (productionProcesses || []).filter((p) => {
      if (!p.isReworkProcess) return false;
      return Array.isArray(p.compatibleProductIds) && p.compatibleProductIds.includes(prodCode);
    });
    const repeatCount = existingReworksForProduct.length + 1;
    const tagsStr = faultTags.length > 0 ? `[${faultTags.join('، ')}] ` : '';
    const prodName = isAr ? (prod?.nameAr || prodCode) : (prod?.nameEn || prod?.nameAr || prodCode);
    return `${tagsStr}${prodName} #${repeatCount}`;
  }, [planFormData.isRework, planFormData.finishedProductId, planFormData.reworkFaultTags, productionProcesses, finishedProducts, isAr]);

  // Dynamic preview name for pallet rework process
  const palletReworkPreviewName = useMemo(() => {
    if (!palletTargetOrder?.isRework) return '';
    const prodCode = palletTargetOrder.finishedProductId || palletTargetOrder.productCode || '';
    const prod = finishedProducts.find((p) => p.code === prodCode);
    const faultTags = palletTargetOrder.reworkFaultTags || [];

    const existingReworksForProduct = (productionProcesses || []).filter((p) => {
      if (!p.isReworkProcess) return false;
      return Array.isArray(p.compatibleProductIds) && p.compatibleProductIds.includes(prodCode);
    });
    const repeatCount = existingReworksForProduct.length + 1;
    const tagsStr = faultTags.length > 0 ? `[${faultTags.join('، ')}] ` : '';
    const prodName = isAr ? (prod?.nameAr || prodCode) : (prod?.nameEn || prod?.nameAr || prodCode);
    return `${tagsStr}${prodName} #${repeatCount}`;
  }, [palletTargetOrder?.isRework, palletTargetOrder?.finishedProductId, palletTargetOrder?.productCode, palletTargetOrder?.reworkFaultTags, productionProcesses, finishedProducts, isAr]);

  // Select an existing rework process into plan
  const handleSelectPlanReworkProcess = (selectedProcVal, withCrew = inheritReworkWithCrew) => {
    if (!selectedProcVal) {
      setPlanFormData((prev) => ({
        ...prev,
        processId: '',
        processCode: '',
        processNameAr: '',
        processNameEn: '',
        stepStaffing: [],
      }));
      return;
    }

    const proc = productionProcesses.find((p) => p.id === selectedProcVal || p.processCode === selectedProcVal);
    if (!proc) return;

    const newSteps = (proc.steps || []).map((s) => {
      let crew = [];
      if (withCrew) {
        if (Array.isArray(s.workers) && s.workers.length > 0) {
          crew = s.workers.map((w) => ({ ...w }));
        } else if (proc.stepWorkerMemory && Array.isArray(proc.stepWorkerMemory[s.stepNum])) {
          crew = proc.stepWorkerMemory[s.stepNum]
            .map((wId) => combinedWorkerPool.find((w) => w.id === wId))
            .filter(Boolean)
            .map((w) => ({
              workerId: w.id,
              workerName: w.name,
              isManual: !!w.isManual,
            }));
        }
      }
      return {
        stepNum: s.stepNum,
        stepName: s.name,
        stepDesc: s.desc || '',
        mandatory: false,
        isQualityInspector: Boolean(s.isQualityInspector),
        workers: crew,
      };
    });

    setPlanFormData((prev) => ({
      ...prev,
      processId: proc.id || proc.processCode,
      processCode: proc.processCode,
      processNameAr: proc.nameAr,
      processNameEn: proc.nameEn || '',
      stepStaffing: newSteps,
    }));
    setIsCustomReworkProcessMode(false);
  };

  // Add custom rework step in Plan
  const handleAddPlanReworkStep = () => {
    setPlanFormData((prev) => {
      const current = prev.stepStaffing || [];
      const nextNum = current.length + 1;
      return {
        ...prev,
        stepStaffing: [
          ...current,
          {
            stepNum: nextNum,
            stepName: '',
            stepDesc: '',
            mandatory: false,
            workers: [],
          },
        ],
      };
    });
    setIsCustomReworkProcessMode(true);
  };

  // Remove custom rework step in Plan
  const handleRemovePlanReworkStep = (stepIdx) => {
    setPlanFormData((prev) => {
      const current = prev.stepStaffing || [];
      const filtered = current.filter((_, idx) => idx !== stepIdx);
      const reindexed = filtered.map((s, idx) => ({ ...s, stepNum: idx + 1 }));
      return {
        ...prev,
        stepStaffing: reindexed,
      };
    });
  };

  // Update custom rework step name in Plan
  const handleUpdatePlanReworkStepName = (stepIdx, newName) => {
    setPlanFormData((prev) => {
      const current = [...(prev.stepStaffing || [])];
      if (current[stepIdx]) {
        current[stepIdx] = { ...current[stepIdx], stepName: newName, name: newName };
      }
      return { ...prev, stepStaffing: current };
    });
  };

  // Pallet Rework Handlers
  const handleSelectPalletReworkProcess = (selectedProcVal, withCrew = inheritReworkWithCrew) => {
    if (!selectedProcVal) {
      setPalletFormData((prev) => ({
        ...prev,
        processId: '',
        processCode: '',
        processNameAr: '',
        processNameEn: '',
        stepStaffing: [],
      }));
      return;
    }

    const proc = productionProcesses.find((p) => p.id === selectedProcVal || p.processCode === selectedProcVal);
    if (!proc) return;

    const newSteps = (proc.steps || []).map((s) => {
      let crew = [];
      if (withCrew) {
        if (Array.isArray(s.workers) && s.workers.length > 0) {
          crew = s.workers.map((w) => ({ ...w }));
        } else if (proc.stepWorkerMemory && Array.isArray(proc.stepWorkerMemory[s.stepNum])) {
          crew = proc.stepWorkerMemory[s.stepNum]
            .map((wId) => combinedWorkerPool.find((w) => w.id === wId))
            .filter(Boolean)
            .map((w) => ({
              workerId: w.id,
              workerName: w.name,
              isManual: !!w.isManual,
            }));
        }
      }
      return {
        stepNum: s.stepNum,
        stepName: s.name,
        stepDesc: s.desc || '',
        mandatory: false,
        isQualityInspector: Boolean(s.isQualityInspector),
        workers: crew,
      };
    });

    setPalletFormData((prev) => ({
      ...prev,
      processId: proc.id || proc.processCode,
      processCode: proc.processCode,
      processNameAr: proc.nameAr,
      processNameEn: proc.nameEn || '',
      stepStaffing: newSteps,
    }));
  };

  const handleAddPalletReworkStep = () => {
    setPalletFormData((prev) => {
      const current = prev.stepStaffing || [];
      const nextNum = current.length + 1;
      return {
        ...prev,
        stepStaffing: [
          ...current,
          {
            stepNum: nextNum,
            stepName: '',
            stepDesc: '',
            mandatory: false,
            workers: [],
          },
        ],
      };
    });
  };

  const handleRemovePalletReworkStep = (stepIdx) => {
    setPalletFormData((prev) => {
      const current = prev.stepStaffing || [];
      const filtered = current.filter((_, idx) => idx !== stepIdx);
      const reindexed = filtered.map((s, idx) => ({ ...s, stepNum: idx + 1 }));
      return {
        ...prev,
        stepStaffing: reindexed,
      };
    });
  };

  const handleUpdatePalletReworkStepName = (stepIdx, newName) => {
    setPalletFormData((prev) => {
      const current = [...(prev.stepStaffing || [])];
      if (current[stepIdx]) {
        current[stepIdx] = { ...current[stepIdx], stepName: newName, name: newName };
      }
      return { ...prev, stepStaffing: current };
    });
  };

  // Process SearchableSelect Options for Plan Modal
  const planProcessOptions = useMemo(() => {
    if (planFormData.isRework) {
      return availablePlanReworkProcesses;
    }
    const compProcs = getCompatibleProcesses(planFormData.finishedProductId);
    const compIds = new Set(compProcs.map((p) => p.id || p.processCode));
    const otherProcs = productionProcesses.filter(
      (p) => p.status !== 'inactive' && !compIds.has(p.id || p.processCode)
    );

    const opts = [];
    if (compProcs.length > 0) {
      compProcs.forEach((p) => {
        opts.push({
          value: p.id || p.processCode,
          label: p.nameAr || p.nameEn,
          sublabel: p.processCode,
          group: isAr ? 'مسارات متوافقة مع الصنف' : 'Compatible Processes',
          badgeText: isAr ? 'متوافق' : 'Compatible',
        });
      });
    }
    if (otherProcs.length > 0) {
      otherProcs.forEach((p) => {
        opts.push({
          value: p.id || p.processCode,
          label: p.nameAr || p.nameEn,
          sublabel: p.processCode,
          group: isAr ? 'مسارات تشغيل أخرى' : 'Other Processes',
        });
      });
    }
    return opts;
  }, [planFormData.isRework, availablePlanReworkProcesses, planFormData.finishedProductId, productionProcesses, isAr]);

  // Process SearchableSelect Options for Pallet Modal
  const palletProcessOptions = useMemo(() => {
    if (palletTargetOrder?.isRework) {
      return availablePalletReworkProcesses;
    }
    const prodCode = palletTargetOrder?.finishedProductId || palletTargetOrder?.productCode;
    const compProcs = getCompatibleProcesses(prodCode);
    const compIds = new Set(compProcs.map((p) => p.id || p.processCode));
    const otherProcs = productionProcesses.filter(
      (p) => p.status !== 'inactive' && !compIds.has(p.id || p.processCode)
    );

    const opts = [];
    if (compProcs.length > 0) {
      compProcs.forEach((p) => {
        opts.push({
          value: p.id || p.processCode,
          label: p.nameAr || p.nameEn,
          sublabel: p.processCode,
          group: isAr ? 'مسارات متوافقة مع الصنف' : 'Compatible Processes',
          badgeText: isAr ? 'متوافق' : 'Compatible',
        });
      });
    }
    if (otherProcs.length > 0) {
      otherProcs.forEach((p) => {
        opts.push({
          value: p.id || p.processCode,
          label: p.nameAr || p.nameEn,
          sublabel: p.processCode,
          group: isAr ? 'مسارات تشغيل أخرى' : 'Other Processes',
        });
      });
    }
    return opts;
  }, [palletTargetOrder?.isRework, availablePalletReworkProcesses, palletTargetOrder?.finishedProductId, palletTargetOrder?.productCode, productionProcesses, isAr]);

  // Available BOM Recipes for Selected Product and Packaging Option
  const availableBomRecipesForPlan = useMemo(() => {
    if (!planFormData.finishedProductId) return [];
    return bomRecipes.filter((b) => {
      if (b.finishedProductId !== planFormData.finishedProductId) return false;
      if (b.status === 'inactive' || b.status === 'archived') return false;
      if (b.scopeType === 'option_specific') {
        return b.packagingOptionSuffix === planFormData.packagingOptionSuffix;
      }
      return true;
    });
  }, [bomRecipes, planFormData.finishedProductId, planFormData.packagingOptionSuffix]);

  const handlePlanProductChange = (prodCode) => {
    const prod = finishedProducts.find((p) => p.code === prodCode);
    const options = prod?.packagingOptions || [];
    const primaryOpt = options[0] || {};
    const suffix = primaryOpt.suffix || 'A';
    const ratio = Number(primaryOpt.packagingRatio || prod?.packagingRatio || 12);
    const line = prod?.productionLine || categories[0]?.key || 'white_o';

    const matchingBoms = bomRecipes.filter(
      (b) => b.finishedProductId === prodCode &&
        (b.scopeType === 'option_specific' ? b.packagingOptionSuffix === suffix : true) &&
        b.status !== 'inactive'
    );
    const selectedBomId = matchingBoms[0]?.code || matchingBoms[0]?.id || '';

    // Auto-detect preferred/compatible process
    const compProcesses = getCompatibleProcesses(prodCode);
    const chosenProc = compProcesses[0] || null;
    const initialStaffing = (chosenProc?.steps || []).map((s) => ({
      stepNum: s.stepNum,
      stepName: s.name,
      stepDesc: s.desc || '',
      mandatory: !!s.mandatory,
      workers: [],
    }));

    setPlanFormData((prev) => ({
      ...prev,
      finishedProductId: prodCode,
      packagingOptionSuffix: suffix,
      packagingRatio: ratio,
      bomRecipeId: selectedBomId,
      productionLine: line,
      plannedQtySmall: (Number(prev.plannedQtyLarge) || 0) * ratio,
      processId: chosenProc?.id || chosenProc?.processCode || '',
      processCode: chosenProc?.processCode || '',
      processNameAr: chosenProc?.nameAr || '',
      processNameEn: chosenProc?.nameEn || '',
      stepStaffing: initialStaffing,
      componentSelections: {},
    }));
  };

  const handlePlanOptionChange = (suffix) => {
    const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
    const opt = (prod?.packagingOptions || []).find((o) => o.suffix === suffix);
    const ratio = Number(opt?.packagingRatio || prod?.packagingRatio || 12);

    const matchingBoms = bomRecipes.filter(
      (b) => b.finishedProductId === planFormData.finishedProductId &&
        (b.scopeType === 'option_specific' ? b.packagingOptionSuffix === suffix : true) &&
        b.status !== 'inactive'
    );
    const selectedBomId = matchingBoms[0]?.code || matchingBoms[0]?.id || '';

    setPlanFormData((prev) => ({
      ...prev,
      packagingOptionSuffix: suffix,
      packagingRatio: ratio,
      bomRecipeId: selectedBomId,
      plannedQtySmall: (Number(prev.plannedQtyLarge) || 0) * ratio,
      componentSelections: {},
    }));
  };

  const handlePlanQtyChange = (field, value) => {
    const num = Math.max(0, Number(value) || 0);
    const ratio = Number(planFormData.packagingRatio) || 1;

    if (field === 'plannedQtyLarge') {
      const newSmall = value === '' ? '' : Math.round(num * ratio);
      const newMissing = (planFormData.isRework && planFormData.originalReturnQtySmall != null && newSmall !== '')
        ? Math.max(0, newSmall - Number(planFormData.originalReturnQtySmall))
        : planFormData.missingSmallUnits;

      setPlanFormData((prev) => ({
        ...prev,
        plannedQtyLarge: value === '' ? '' : num,
        plannedQtySmall: newSmall,
        missingSmallUnits: newMissing,
      }));
    } else {
      const newLarge = value === '' ? '' : Number((num / ratio).toFixed(2));
      const newMissing = (planFormData.isRework && planFormData.originalReturnQtySmall != null && num !== '')
        ? Math.max(0, num - Number(planFormData.originalReturnQtySmall))
        : planFormData.missingSmallUnits;

      setPlanFormData((prev) => ({
        ...prev,
        plannedQtySmall: value === '' ? '' : num,
        plannedQtyLarge: newLarge,
        missingSmallUnits: newMissing,
      }));
    }
  };

  // Material commitments from other scheduled orders on the chosen plan date
  const existingPlanCommittedStock = useMemo(() => {
    if (!planFormData.planDate) return {};
    const otherOrders = workOrders.filter(
      (o) => o.planDate === planFormData.planDate && o.id !== editingPlanOrder?.id && o.status !== 'cancelled' && o.status !== 'completed'
    );
    if (otherOrders.length === 0) return {};

    const byVariant = {};
    const byItem = {};

    otherOrders.forEach((ord) => {
      const rec = bomRecipes.find((b) => b.code === ord.bomRecipeId || b.id === ord.bomRecipeId);
      if (!rec || !Array.isArray(rec.components)) return;

      const ratio = Number(ord.packagingRatio) || 12;
      const pallets = ord.pallets || [];
      const producedLarge = ord.totalProducedQtyLarge != null
        ? Number(ord.totalProducedQtyLarge)
        : (pallets.length > 0
            ? pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0)
            : (Number(ord.totalProducedQtySmall || 0) / ratio));

      const plannedLarge = Number(ord.plannedQtyLarge || 0);
      const remainingLarge = Math.max(0, plannedLarge - producedLarge);
      if (remainingLarge <= 0) return;

      rec.components.forEach((c) => {
        const needed = remainingLarge * Number(c.standardQty || 1);
        const cleanSuffix = c.variantCode ? c.variantCode.replace(`${c.itemId}-`, '') : '';
        const sel = ord.componentSelections?.[c.itemId] || {};
        const varSuffix = sel.variantCode !== undefined && sel.variantCode !== '' ? sel.variantCode : cleanSuffix;
        const vCode = varSuffix ? `${c.itemId}-${varSuffix}` : null;

        if (vCode) {
          byVariant[vCode] = (byVariant[vCode] || 0) + needed;
        } else {
          byItem[c.itemId] = (byItem[c.itemId] || 0) + needed;
        }
      });
    });

    return { byVariant, byItem };
  }, [workOrders, planFormData.planDate, editingPlanOrder, bomRecipes]);

  // -------------------------------------------------------------------------
  // SMART CAPACITY BOTTLENECK ENGINE (Option 1: Max Producible Cartons)
  // Calculates the limiting bottleneck component based on selected LOT/variant available stock
  // -------------------------------------------------------------------------
  const planBottleneckInfo = useMemo(() => {
    if (!planFormData.bomRecipeId || !planFormData.plannedQtyLarge || Number(planFormData.plannedQtyLarge) <= 0) return null;
    const recipe = bomRecipes.find((b) => b.code === planFormData.bomRecipeId || b.id === planFormData.bomRecipeId);
    if (!recipe || !Array.isArray(recipe.components) || recipe.components.length === 0) return null;

    let minProducible = Infinity;
    let bottleneckComps = [];

    recipe.components.forEach((comp) => {
      const stdQty = Number(comp.standardQty || 1);
      if (stdQty <= 0) return;

      const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
      const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
      const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
      const isPipeFeeding = isMFlagged ||
        floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
        ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

      // Continuous pipe-feeding materials are fed parallel to the production run from tanks and must not bottle-neck plan submission
      if (isPipeFeeding) return;

      const neededQty = stdQty * Number(planFormData.plannedQtyLarge || 0);
      const currentSel = planFormData.componentSelections?.[comp.itemId] || null;
      const smartSel = resolveSmartComponentSelection(comp, neededQty, currentSel);

      const effectiveSelections = {
        ...(planFormData.componentSelections || {}),
        [comp.itemId]: {
          variantCode: smartSel.variantSuffix,
          selectedLot: smartSel.lotNumber,
        }
      };

      const { totalCompanyStock: rawCompanyStock, targetVariantCode } = getComponentLiveStock(comp, effectiveSelections);
      const varKey = targetVariantCode || comp.itemId;
      const priorReservedCompany = existingPlanCommittedStock
        ? ((existingPlanCommittedStock.byVariant?.[varKey] || 0) + (existingPlanCommittedStock.byItem?.[comp.itemId] || 0))
        : 0;
      const effectiveCompanyStock = Math.max(0, rawCompanyStock - priorReservedCompany);

      const producibleCartons = Math.floor(effectiveCompanyStock / stdQty);

      const compInfo = {
        itemId: comp.itemId,
        materialNameAr: comp.materialNameAr || comp.itemId,
        unit: comp.unit || 'عبوة',
        stdQty,
        neededQty,
        effectiveCompanyStock,
        producibleCartons,
        smartSel,
        selectedLot: smartSel.lotNumber,
        selectedVariant: smartSel.variantSuffix,
      };

      if (producibleCartons < minProducible) {
        minProducible = producibleCartons;
        bottleneckComps = [compInfo];
      } else if (producibleCartons === minProducible) {
        bottleneckComps.push(compInfo);
      }
    });

    if (minProducible < Number(planFormData.plannedQtyLarge)) {
      return {
        plannedCartons: Number(planFormData.plannedQtyLarge),
        maxProducibleCartons: Math.max(0, minProducible),
        deficitCartons: Number(planFormData.plannedQtyLarge) - Math.max(0, minProducible),
        bottleneckComps,
      };
    }
    return null;
  }, [planFormData.bomRecipeId, planFormData.plannedQtyLarge, planFormData.componentSelections, bomRecipes, existingPlanCommittedStock, liveStockMatrix, itemsMaster, floorLiquidVessels]);

  // Execute Option 1: Smart Split into Primary Order (Capped to Stock) + Complementary Order (Shortfall awaiting replenishment)
  const handleExecuteSmartSplit = async () => {
    if (!splitModalData) return;
    const { bottleneckInfo, planFormData: pData } = splitModalData;
    const prod = finishedProducts.find((p) => p.code === pData.finishedProductId);
    const opt = (prod?.packagingOptions || []).find((o) => o.suffix === pData.packagingOptionSuffix);
    const ratio = Number(pData.packagingRatio) || 12;

    const primaryOrderId = editingPlanOrder?.id || pData.orderNumber || generateOrderNumber(pData.planDate);
    const complementaryOrderId = `${primaryOrderId}-CMP`;

    setIsSaving(true);
    try {
      // 1. Primary Order (Capped to maxProducibleCartons)
      const primaryQtyLarge = bottleneckInfo.maxProducibleCartons;
      const primaryQtySmall = primaryQtyLarge * ratio;

      const targetRecipe = bomRecipes.find((b) => b.code === pData.bomRecipeId || b.id === pData.bomRecipeId);
      const mergedSelectionsPrimary = { ...(pData.componentSelections || {}) };
      if (targetRecipe && Array.isArray(targetRecipe.components)) {
        targetRecipe.components.forEach((comp) => {
          const stdQty = Number(comp.standardQty || 1);
          const needed = stdQty * primaryQtyLarge;
          const currentSel = mergedSelectionsPrimary[comp.itemId];
          const smartSel = resolveSmartComponentSelection(comp, needed, currentSel);
          mergedSelectionsPrimary[comp.itemId] = {
            ...(currentSel || {}),
            variantCode: smartSel.variantSuffix,
            selectedLot: smartSel.lotNumber,
          };
        });
      }

      const primaryAuditEntry = {
        action: editingPlanOrder ? 'plan_edited_split' : 'plan_created_split',
        actionLabelAr: 'تقسيم وتشغيل جزئي بالحد الأقصى للرصيد',
        actionLabelEn: 'Smart Split to Max Stock Capacity',
        timestamp: new Date().toISOString(),
        user: currentUserName,
        summary: isAr
          ? `تم تقليص التشغيلة الأساسية إلى (${primaryQtyLarge} كرتونة) لتطابق 100% من رصيد اللوط المتاح (${bottleneckInfo.bottleneckComps.map((b) => b.materialNameAr).join(', ')}) دون توقف، مع إنشاء تشغيلة مكملة (${complementaryOrderId}) لتغطية العجز.`
          : `Split primary order to (${primaryQtyLarge} ctns) to consume 100% of available stock, companion order created for deficit.`,
      };

      const primaryPayload = {
        id: primaryOrderId,
        orderNumber: primaryOrderId,
        planDate: pData.planDate,
        status: editingPlanOrder?.status || 'scheduled',
        finishedProductId: pData.finishedProductId,
        productNameAr: prod?.nameAr || pData.finishedProductId,
        productNameEn: prod?.nameEn || prod?.nameAr || '',
        packagingOptionSuffix: pData.packagingOptionSuffix,
        packagingOptionCode: `${pData.finishedProductId}-${pData.packagingOptionSuffix}`,
        packagingOptionNameAr: resolveDisplayPackingOptionLabel({
          product: prod,
          suffix: pData.packagingOptionSuffix,
          rawNameAr: opt?.nameAr,
          isAr: true,
        }),
        packagingRatio: ratio,
        outputSmallUnit: prod?.smallUnit || 'زجاجة',
        outputLargeUnit: prod?.largeUnitName || 'كرتونة',
        bomRecipeId: pData.bomRecipeId || '',
        productionLine: prod?.productionLine || pData.productionLine || 'white_o',
        processId: pData.processId || '',
        processCode: pData.processCode || '',
        processNameAr: pData.processNameAr || '',
        processNameEn: pData.processNameEn || '',
        stepStaffing: pData.stepStaffing || [],
        priority: pData.priority || 'today',
        importanceRank: Number(pData.importanceRank) || 1,
        qtyExactness: pData.qtyExactness || 'approximate',
        plannedQtyLarge: primaryQtyLarge,
        plannedQtySmall: primaryQtySmall,
        totalProducedQtySmall: editingPlanOrder?.totalProducedQtySmall || 0,
        totalProducedQtyLarge: editingPlanOrder?.totalProducedQtyLarge || 0,
        completionPercentage: editingPlanOrder?.completionPercentage || 0,
        componentSelections: mergedSelectionsPrimary,
        pallets: editingPlanOrder?.pallets || [],
        segments: editingPlanOrder?.segments || [],
        notes: (pData.notes || '').trim(),
        auditTrail: [primaryAuditEntry, ...(editingPlanOrder?.auditTrail || [])].slice(0, 30),
        isRework: !!pData.isRework,
        hasComplementaryOrder: true,
        complementaryOrderId: complementaryOrderId,
        updatedAt: serverTimestamp(),
      };
      if (!editingPlanOrder) {
        primaryPayload.createdAt = serverTimestamp();
        primaryPayload.createdBy = currentUserName;
      }

      // 2. Complementary Order (Deficit)
      const deficitQtyLarge = bottleneckInfo.deficitCartons;
      const deficitQtySmall = deficitQtyLarge * ratio;

      const mergedSelectionsComplementary = { ...(pData.componentSelections || {}) };
      // For bottleneck components: leave selectedLot blank awaiting GRN replenishment
      bottleneckInfo.bottleneckComps.forEach((b) => {
        mergedSelectionsComplementary[b.itemId] = {
          ...(mergedSelectionsComplementary[b.itemId] || {}),
          variantCode: mergedSelectionsComplementary[b.itemId]?.variantCode || b.selectedVariant || '',
          selectedLot: '', // Empty, awaiting new delivery!
        };
      });

      const complementaryAuditEntry = {
        action: 'complementary_order_created',
        actionLabelAr: 'إنشاء أمر تشغيل مكمل آلياً',
        actionLabelEn: 'Complementary Order Auto-Created',
        timestamp: new Date().toISOString(),
        user: currentUserName,
        summary: isAr
          ? `تشغيلة مكملة لأمر (${primaryOrderId}) لتغطية عجز قدره (${deficitQtyLarge} كرتونة) في انتظار توريد خامات جديدة (GRN).`
          : `Created complementary order for deficit of (${deficitQtyLarge} ctns) linked to (${primaryOrderId}) awaiting replenishment.`,
      };

      const complementaryPayload = {
        id: complementaryOrderId,
        orderNumber: complementaryOrderId,
        planDate: pData.planDate,
        status: 'scheduled',
        finishedProductId: pData.finishedProductId,
        productNameAr: prod?.nameAr || pData.finishedProductId,
        productNameEn: prod?.nameEn || prod?.nameAr || '',
        packagingOptionSuffix: pData.packagingOptionSuffix,
        packagingOptionCode: `${pData.finishedProductId}-${pData.packagingOptionSuffix}`,
        packagingOptionNameAr: resolveDisplayPackingOptionLabel({
          product: prod,
          suffix: pData.packagingOptionSuffix,
          rawNameAr: opt?.nameAr,
          isAr: true,
        }),
        packagingRatio: ratio,
        outputSmallUnit: prod?.smallUnit || 'زجاجة',
        outputLargeUnit: prod?.largeUnitName || 'كرتونة',
        bomRecipeId: pData.bomRecipeId || '',
        productionLine: prod?.productionLine || pData.productionLine || 'white_o',
        processId: pData.processId || '',
        processCode: pData.processCode || '',
        processNameAr: pData.processNameAr || '',
        processNameEn: pData.processNameEn || '',
        stepStaffing: pData.stepStaffing || [],
        priority: pData.priority || 'today',
        importanceRank: (Number(pData.importanceRank) || 1) + 1,
        qtyExactness: pData.qtyExactness || 'approximate',
        plannedQtyLarge: deficitQtyLarge,
        plannedQtySmall: deficitQtySmall,
        totalProducedQtySmall: 0,
        totalProducedQtyLarge: 0,
        completionPercentage: 0,
        componentSelections: mergedSelectionsComplementary,
        pallets: [],
        segments: [],
        notes: (isAr ? `تشغيلة مكملة لأمر (${primaryOrderId}) لتغطية عجز (${deficitQtyLarge} كرتونة). ` : `Complementary order to (${primaryOrderId}) for deficit (${deficitQtyLarge} ctns). `) + (pData.notes || '').trim(),
        auditTrail: [complementaryAuditEntry],
        isComplementary: true,
        parentOrderId: primaryOrderId,
        complementaryReason: 'stock_bottleneck_split',
        awaitingReplenishment: true,
        awaitingComponentItemId: bottleneckInfo.bottleneckComps.map((b) => b.itemId).join(','),
        awaitingComponentItemNameAr: bottleneckInfo.bottleneckComps.map((b) => b.materialNameAr).join(', '),
        createdAt: serverTimestamp(),
        createdBy: currentUserName,
        updatedAt: serverTimestamp(),
      };

      const { createdAt: _cP, updatedAt: _uP, ...serialPrimary } = primaryPayload;
      const { createdAt: _cC, updatedAt: _uC, ...serialComp } = complementaryPayload;
      await executeFloorOps({
        actionLabel: 'work_order_smart_split',
        primaryDocId: primaryOrderId,
        ops: [
          { op: 'set', col: 'work_orders', id: primaryOrderId, merge: true, data: serialPrimary },
          { op: 'set', col: 'work_orders', id: complementaryOrderId, isNew: true, merge: true, data: serialComp },
        ],
        currentUser,
      });

      setSplitModalData(null);
      setShowPlanModal(false);
    } catch (err) {
      console.error('Error executing smart split:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تنفيذ التقسيم الذكي.' : 'Error executing smart split.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Option 2: Cap current order only to maximum producible stock
  const handleCapToMaxOnly = () => {
    if (!splitModalData) return;
    const { bottleneckInfo } = splitModalData;
    handlePlanQtyChange('plannedQtyLarge', bottleneckInfo.maxProducibleCartons);
    setSplitModalData(null);
  };

  // Option 3: Schedule full quantity anyway with deficit recorded
  const handleScheduleWithDeficitAnyway = async () => {
    if (!splitModalData) return;
    setSplitModalData(null);
    await handleSavePlanOrder(null, true);
  };

  const handleSavePlanOrder = async (e = null, bypassSplit = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isOrderLocked(planFormData.planDate) || (editingPlanOrder && isOrderLocked(editingPlanOrder))) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order date is in the past and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    if (!planFormData.finishedProductId) {
      showAlert({ message: isAr ? 'يرجى اختيار المنتج التام.' : 'Please select a product.', variant: 'warning' });
      return;
    }
    if (!planFormData.plannedQtySmall || Number(planFormData.plannedQtySmall) <= 0) {
      showAlert({ message: isAr ? 'يرجى إدخال كمية إنتاج صالحة.' : 'Please enter planned quantity.', variant: 'warning' });
      return;
    }

    // Option 1 Smart Split Guard: If order exceeds available stock of selected LOT/variant, propose Smart Split
    if (!bypassSplit && planBottleneckInfo && planBottleneckInfo.deficitCartons > 0 && planBottleneckInfo.maxProducibleCartons > 0) {
      setSplitModalData({
        bottleneckInfo: planBottleneckInfo,
        planFormData: { ...planFormData },
      });
      return;
    }

    // Soft Shortage Confirmation Guard: Alert planner of company-wide shortages (after deducting prior plan commitments)
    const feasibility = evaluateBomFeasibility(
      planFormData.bomRecipeId,
      planFormData.plannedQtyLarge,
      planFormData.componentSelections,
      existingPlanCommittedStock
    );
    if (feasibility.status === 'shortage') {
      const shortageComps = (feasibility.components || []).filter((c) => !c.isSufficientOverall);
      const shortageSummary = shortageComps.map((c) => `• ${c.materialNameAr} (عجز: -${c.shortageDeficit.toLocaleString()} ${c.unit})`).join('\n');
      const proceed = await showConfirm({
        title: isAr ? 'تنبيه عجز في الخامات' : 'Material Shortage Warning',
        message: isAr
          ? `تنبيه عجز في الخامات بمستودعات الشركة ككل:\n\n${shortageSummary}\n\nهل ترغب في تثبيت الصنف بالخطة على افتراض توريدها قريباً؟`
          : `Material shortages detected across company warehouses:\n\n${shortageSummary}\n\nProceed with scheduling anyway?`,
        confirmText: isAr ? 'تثبيت بالخطة' : 'Schedule Anyway',
        cancelText: isAr ? 'تراجع' : 'Cancel',
        variant: 'warning',
      });
      if (!proceed) return;
    }

    setIsSaving(true);
    try {
      const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
      const opt = (prod?.packagingOptions || []).find((o) => o.suffix === planFormData.packagingOptionSuffix);
      const orderId = editingPlanOrder?.id || planFormData.orderNumber || generateOrderNumber(planFormData.planDate);

      // Compute granular diffs of what has changed
      const diffs = [];
      if (editingPlanOrder) {
        if (editingPlanOrder.planDate !== planFormData.planDate) {
          diffs.push(isAr ? `تاريخ التشغيل: (${editingPlanOrder.planDate}) ← (${planFormData.planDate})` : `Date: (${editingPlanOrder.planDate}) ➔ (${planFormData.planDate})`);
        }
        if (Number(editingPlanOrder.plannedQtyLarge) !== Number(planFormData.plannedQtyLarge)) {
          diffs.push(isAr ? `الكمية بالكرتونة: (${editingPlanOrder.plannedQtyLarge}) ← (${planFormData.plannedQtyLarge})` : `Cartons: (${editingPlanOrder.plannedQtyLarge}) ➔ (${planFormData.plannedQtyLarge})`);
        }
        if (Number(editingPlanOrder.plannedQtySmall) !== Number(planFormData.plannedQtySmall)) {
          diffs.push(isAr ? `إجمالي العبوات: (${Number(editingPlanOrder.plannedQtySmall).toLocaleString()}) ← (${Number(planFormData.plannedQtySmall).toLocaleString()})` : `Units: (${Number(editingPlanOrder.plannedQtySmall).toLocaleString()}) ➔ (${Number(planFormData.plannedQtySmall).toLocaleString()})`);
        }
        if (editingPlanOrder.packagingOptionSuffix !== planFormData.packagingOptionSuffix) {
          diffs.push(isAr ? `خيار التعبئة: (${editingPlanOrder.packagingOptionSuffix}) ← (${planFormData.packagingOptionSuffix})` : `Option: (${editingPlanOrder.packagingOptionSuffix}) ➔ (${planFormData.packagingOptionSuffix})`);
        }
        if (editingPlanOrder.priority !== planFormData.priority) {
          diffs.push(isAr ? `الأولوية: (${editingPlanOrder.priority}) ← (${planFormData.priority})` : `Priority: (${editingPlanOrder.priority}) ➔ (${planFormData.priority})`);
        }
        if (editingPlanOrder.productionLine !== planFormData.productionLine) {
          diffs.push(isAr ? `خط الإنتاج: (${editingPlanOrder.productionLine}) ← (${planFormData.productionLine})` : `Line: (${editingPlanOrder.productionLine}) ➔ (${planFormData.productionLine})`);
        }
        if (editingPlanOrder.qtyExactness !== planFormData.qtyExactness) {
          diffs.push(isAr ? `معيار المطابقة: (${editingPlanOrder.qtyExactness}) ← (${planFormData.qtyExactness})` : `Exactness: (${editingPlanOrder.qtyExactness}) ➔ (${planFormData.qtyExactness})`);
        }
        if ((editingPlanOrder.notes || '').trim() !== planFormData.notes.trim()) {
          diffs.push(isAr ? `الملاحظات: "${planFormData.notes.trim() || 'تمت إزالة الملاحظات'}"` : `Notes updated`);
        }
        if (editingPlanOrder.processCode !== planFormData.processCode) {
          diffs.push(isAr ? `مسار التشغيل: (${editingPlanOrder.processNameAr || 'غير محدد'}) ← (${planFormData.processNameAr || 'غير محدد'})` : `Process: (${editingPlanOrder.processCode || 'None'}) ➔ (${planFormData.processCode || 'None'})`);
        }

        // Check component variant and LOT selections diffs
        const oldComps = editingPlanOrder.componentSelections || {};
        const newComps = planFormData.componentSelections || {};
        const allCompKeys = Array.from(new Set([...Object.keys(oldComps), ...Object.keys(newComps)]));
        allCompKeys.forEach((k) => {
          const oldVar = oldComps[k]?.variantCode;
          const newVar = newComps[k]?.variantCode;
          const oldLot = oldComps[k]?.selectedLot;
          const newLot = newComps[k]?.selectedLot;
          if (oldVar !== newVar && newVar !== undefined) {
            diffs.push(isAr ? `تنوع الخامة [${k}]: (${oldVar || 'عام'}) ← (${newVar || 'عام'})` : `Variant [${k}]: (${oldVar || 'Gen'}) ➔ (${newVar || 'Gen'})`);
          }
          if (oldLot !== newLot && newLot !== undefined) {
            diffs.push(isAr ? `لوط الخامة [${k}]: (${oldLot || 'الأقدم'}) ← (${newLot || 'الأقدم'})` : `LOT [${k}]: (${oldLot || 'Oldest'}) ➔ (${newLot || 'Oldest'})`);
          }
        });
      }

      const auditEntry = {
        action: editingPlanOrder ? 'plan_edited' : 'plan_created',
        actionLabelAr: editingPlanOrder ? 'تعديل بيانات الخطة' : 'إدراج بالخطة',
        actionLabelEn: editingPlanOrder ? 'Plan Order Edited' : 'Plan Order Created',
        timestamp: new Date().toISOString(),
        user: currentUserName,
        summary: editingPlanOrder
          ? (diffs.length > 0 ? (isAr ? `تم تعديل (${diffs.length}) عناصر في أمر التشغيل` : `Updated (${diffs.length}) fields`) : (isAr ? 'تم حفظ التعديلات' : 'Order saved'))
          : (isAr ? `تم إدراج تشغيلة جديدة بكمية (${planFormData.plannedQtyLarge} ${prod?.largeUnitName || 'كرتونة'} = ${planFormData.plannedQtySmall} ${prod?.smallUnit || 'عبوة'}) بأولوية (${planFormData.priority})` : `Created order for ${planFormData.plannedQtyLarge} cartons`),
        changes: diffs,
      };

      const existingAudit = Array.isArray(editingPlanOrder?.auditTrail) ? editingPlanOrder.auditTrail : [];

      const resolvedLine = prod?.productionLine || planFormData.productionLine || categories[0]?.key || 'white_o';

      // Merge auto-resolved selections into final component selections for all BOM components
      const targetRecipe = bomRecipes.find((b) => b.code === planFormData.bomRecipeId || b.id === planFormData.bomRecipeId);
      const mergedSelections = { ...(planFormData.componentSelections || {}) };
      if (targetRecipe && Array.isArray(targetRecipe.components)) {
        targetRecipe.components.forEach((comp) => {
          const stdQty = Number(comp.standardQty || 1);
          const needed = stdQty * Number(planFormData.plannedQtyLarge || 0);
          const currentSel = mergedSelections[comp.itemId];
          const smartSel = resolveSmartComponentSelection(comp, needed, currentSel);
          mergedSelections[comp.itemId] = {
            ...(currentSel || {}),
            variantCode: smartSel.variantSuffix,
            selectedLot: smartSel.lotNumber,
          };
        });
      }

      // If Rework order and autosave toggle is active, save custom rework process to library
      let effectiveProcessId = planFormData.processId || '';
      let effectiveProcessCode = planFormData.processCode || '';
      let effectiveProcessNameAr = planFormData.processNameAr || '';
      let effectiveProcessNameEn = planFormData.processNameEn || '';
      let effectiveStepStaffing = planFormData.stepStaffing || [];

      if (planFormData.isRework && autosaveReworkProcess && Array.isArray(effectiveStepStaffing) && effectiveStepStaffing.length > 0) {
        const validSteps = effectiveStepStaffing.filter((s) => (s.stepName || s.name || '').trim() !== '');
        if (validSteps.length > 0 && (!planFormData.processId || isCustomReworkProcessMode)) {
          try {
            const savedProc = await saveCustomReworkProcess({
              targetProduct: prod || { code: planFormData.finishedProductId, nameAr: planFormData.finishedProductId },
              lineKey: resolvedLine,
              faultTags: planFormData.reworkFaultTags || [],
              steps: validSteps,
            });
            if (savedProc) {
              effectiveProcessId = savedProc.id;
              effectiveProcessCode = savedProc.processCode;
              effectiveProcessNameAr = savedProc.nameAr;
              effectiveProcessNameEn = savedProc.nameEn;
              effectiveStepStaffing = savedProc.steps;
            }
          } catch (procErr) {
            console.error('Error autosaving custom rework process:', procErr);
          }
        }
      }

      const payload = {
        id: orderId,
        orderNumber: orderId,
        planDate: planFormData.planDate,
        status: editingPlanOrder?.status || 'scheduled',

        finishedProductId: planFormData.finishedProductId,
        productNameAr: prod?.nameAr || planFormData.finishedProductId,
        productNameEn: prod?.nameEn || prod?.nameAr || '',
        packagingOptionSuffix: planFormData.packagingOptionSuffix,
        packagingOptionCode: `${planFormData.finishedProductId}-${planFormData.packagingOptionSuffix}`,
        packagingOptionNameAr: resolveDisplayPackingOptionLabel({
          product: prod,
          suffix: planFormData.packagingOptionSuffix,
          rawNameAr: opt?.nameAr,
          isAr: true,
        }),
        packagingRatio: Number(planFormData.packagingRatio) || 12,
        outputSmallUnit: prod?.smallUnit || 'زجاجة',
        outputLargeUnit: prod?.largeUnitName || 'كرتونة',
        bomRecipeId: planFormData.bomRecipeId || '',
        productionLine: resolvedLine, // Auto-derived from Finished Product Master

        processId: effectiveProcessId,
        processCode: effectiveProcessCode,
        processNameAr: effectiveProcessNameAr,
        processNameEn: effectiveProcessNameEn,
        stepStaffing: effectiveStepStaffing,

        priority: planFormData.priority || 'today',
        importanceRank: Number(planFormData.importanceRank) || 1,
        qtyExactness: planFormData.qtyExactness || 'approximate',
        plannedQtyLarge: Number(planFormData.plannedQtyLarge) || 0,
        plannedQtySmall: Number(planFormData.plannedQtySmall) || 0,

        totalProducedQtySmall: editingPlanOrder?.totalProducedQtySmall || 0,
        totalProducedQtyLarge: editingPlanOrder?.totalProducedQtyLarge || 0,
        completionPercentage: editingPlanOrder?.completionPercentage || 0,
        componentSelections: mergedSelections,
        pallets: editingPlanOrder?.pallets || [],
        segments: editingPlanOrder?.segments || [],
        notes: planFormData.notes.trim(),
        auditTrail: [auditEntry, ...existingAudit].slice(0, 30),

        // Rework Tracking Fields
        isRework: !!planFormData.isRework,
        reworkSourceVouchers: planFormData.reworkSourceVouchers || [],
        reworkFaultTags: planFormData.reworkFaultTags || [],
        missingSmallUnits: Number(planFormData.missingSmallUnits) || 0,
        originalReturnQtyLarge: planFormData.originalReturnQtyLarge != null ? Number(planFormData.originalReturnQtyLarge) : null,
        originalReturnQtySmall: planFormData.originalReturnQtySmall != null ? Number(planFormData.originalReturnQtySmall) : null,

        metrics: editingPlanOrder?.metrics || {
          operationalDurationMins: 0,
          financialDurationMins: 0,
          opAvgSpeedPerUnit: 0,
          concurrencyCounts: { '1': 0, '2': 0, '3': 0, '4+': 0 }
        },

        updatedAt: serverTimestamp(),
      };

      if (!editingPlanOrder) {
        payload.createdAt = serverTimestamp();
        payload.createdBy = currentUserName;
      }

      const { createdAt: _cPl, updatedAt: _uPl, ...serialPlan } = payload;
      const planOps = [
        { op: 'set', col: 'work_orders', id: orderId, isNew: !editingPlanOrder, merge: true, data: serialPlan },
      ];

      if (planFormData.isRework && Array.isArray(planFormData.reworkSourceVouchers)) {
        for (const vId of planFormData.reworkSourceVouchers) {
          planOps.push({
            op: 'update',
            col: 'faulty_fg_returns',
            id: vId,
            data: {
              status: 'scheduled_for_rework',
              scheduledWorkOrderId: orderId,
              scheduledAt: new Date().toISOString(),
            },
          });
        }
      }

      await executeFloorOps({
        actionLabel: editingPlanOrder ? 'work_order_plan_updated' : 'work_order_plan_created',
        primaryDocId: orderId,
        ops: planOps,
        currentUser,
      });

      setShowPlanModal(false);
    } catch (err) {
      console.error('Error saving plan order:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ أمر التشغيل.' : 'Error saving order.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePlanOrder = async (orderId, orderTitle) => {
    const order = workOrders.find((o) => o.id === orderId);
    if (!order) return;
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل ضد الحذف (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    if ((order.pallets || []).length > 0) {
      showAlert({ message: isAr
          ? '🚫 لا يمكن حذف أمر التشغيل مباشرة لوجود باليتات مسجلة عليه. يرجى حذف الباليتات من تبويب الباليتات أولاً لاسترجاع الخامات والسوائل بدقة.'
          : 'Cannot delete order directly because it has registered pallets. Please delete the pallets first to reverse materials and liquid.', variant: 'error' });
      return;
    }
    if (!canCancel) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية حذف أوامر التشغيل.' : 'Permission denied.', variant: 'error' });
      return;
    }
    const confirmed = await showConfirm({
      title: isAr ? 'تأكيد حذف أمر التشغيل' : 'Confirm Delete Order',
      message: isAr ? `هل أنت متأكد من حذف أمر التشغيل (${orderTitle})؟` : `Delete order (${orderTitle})?`,
      confirmText: isAr ? 'حذف' : 'Delete',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      const softDeleteFn = httpsCallable(functions, 'systemSoftDeleteDocument');
      await softDeleteFn({
        collectionName: 'work_orders',
        docId: orderId,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      toast.success(isAr ? `تم حذف أمر التشغيل (${orderTitle}) مع التوثيق.` : `Order (${orderTitle}) soft-deleted.`);
    } catch (err) {
      console.error('Error deleting order:', err);
      toast.error(isAr ? 'حدث خطأ أثناء حذف أمر التشغيل.' : 'Error deleting order.');
    }
  };

  // ----------------------------------------------------
  // SUB-TAB 2: PALLET PASSPORT & CREW DECOMPOSITION
  // ----------------------------------------------------
  // Calculate maximum cartons producible strictly from available Factory Floor stock
  const getProducibleCartonsOnFloor = (bomRecipeId, componentSelections = null) => {
    const recipe = bomRecipes.find((b) => b.code === bomRecipeId || b.id === bomRecipeId);
    if (!recipe || !Array.isArray(recipe.components) || recipe.components.length === 0) return { maxCartons: 0, zeroComponent: null };

    let minCartons = Infinity;
    let zeroComponent = null;

    recipe.components.forEach((comp) => {
      const stdQty = Number(comp.standardQty || 1);
      const { floorStock, totalCompanyStock } = getComponentLiveStock(comp, componentSelections);

      const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
      const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
      const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
      const isPipeFeeding = isMFlagged ||
        floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
        ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

      // Continuous pipe-feeding: check active floor liquid tanks + floor warehouse stock
      let effectiveFloorStock = floorStock;
      if (isPipeFeeding) {
        const vessel = floorLiquidVessels.find((v) => v.materialCode === comp.itemId || v.id === comp.itemId);
        const activeVesselLiters = (vessel?.activeTanks || []).reduce((s, t) => s + (Number(t.remainingVolume) || 0), 0);
        effectiveFloorStock = Math.max(Number(floorStock || 0), Number(activeVesselLiters || 0));
      }

      const producible = Math.floor(effectiveFloorStock / stdQty);
      if (producible < minCartons) {
        minCartons = producible;
      }
      if (effectiveFloorStock <= 0 && !zeroComponent) {
        zeroComponent = comp.materialNameAr || comp.itemId;
      }
    });

    return {
      maxCartons: minCartons === Infinity ? 0 : minCartons,
      zeroComponent,
    };
  };

  /**
   * Evaluates real-time floor stock availability (piped liquid vessels + floor warehouse stock)
   * specifically for a pallet to determine if it can be materialized/staged.
   */
  const checkPalletStockAvailability = (order, pallet) => {
    if (!order || !pallet) return { isSufficient: false, shortages: [] };
    const recipe = bomRecipes.find((b) => b.code === order.bomRecipeId || b.id === order.bomRecipeId);
    if (!recipe || !Array.isArray(recipe.components)) return { isSufficient: false, shortages: [] };

    const pQtyLarge = Number(pallet.qtyLarge || 0);
    const shortages = [];

    recipe.components.forEach((comp) => {
      const stdQty = Number(comp.standardQty || 1);
      const neededForThisPallet = pQtyLarge * stdQty;
      const { floorStock } = getComponentLiveStock(comp, order.componentSelections);

      const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
      const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
      const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
      const isPipeFeeding = isMFlagged ||
        floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
        ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

      let availableFloor = floorStock;
      if (isPipeFeeding) {
        const vessel = floorLiquidVessels.find((v) => v.materialCode === comp.itemId || v.id === comp.itemId);
        const activeVesselLiters = (vessel?.activeTanks || []).reduce((s, t) => s + (Number(t.remainingVolume) || 0), 0);
        availableFloor = Math.max(Number(floorStock || 0), Number(activeVesselLiters || 0));
      }

      if (neededForThisPallet > availableFloor) {
        shortages.push({
          comp,
          itemDoc,
          nameAr: comp.materialNameAr || itemDoc?.nameAr || comp.itemId,
          unit: comp.unit || itemDoc?.smallUnit || (isPipeFeeding ? 'لتر' : 'عبوة'),
          needed: neededForThisPallet,
          available: availableFloor,
          deficit: Number((neededForThisPallet - availableFloor).toFixed(2)),
          isPipeFeeding,
        });
      }
    });

    return {
      isSufficient: shortages.length === 0,
      shortages,
    };
  };

  const handleShowPalletShortagesAlert = (pallet, stockCheck) => {
    const shortagesList = (stockCheck?.shortages?.length > 0 ? stockCheck.shortages : (pallet.waitingMaterialsShortages || []));
    const deficitText = shortagesList.map(s => 
      `• ${s.nameAr || s.comp?.materialNameAr || s.itemId}: المطلوب (${Number(s.needed || 0).toFixed(1)} ${s.unit || 'وحدة'}) | المتاح حالياً بالصالة (${Number(s.available || 0).toFixed(1)} ${s.unit || 'وحدة'}) | العجز (${Number(s.deficit || 0).toFixed(1)} ${s.unit || 'وحدة'})`
    ).join('\n');

    showAlert({
      title: isAr ? `عجز خامات الباليتة #${pallet.palletNumber || pallet.palletId}` : `Material Shortage for Pallet #${pallet.palletNumber || pallet.palletId}`,
      message: isAr
        ? `⚠️ هذه الباليتة مسجلة بحالة «بانتظار توفر الخامات». تفاصيل العجز بصالة الإنتاج:\n\n${deficitText}\n\nيرجى توريد أو ضخ الكميات المطلوبة لصالة الإنتاج ليظهر زر الترحيل التلقائي.`
        : `This pallet is in "Waiting Materials" status. Current floor shortage:\n\n${deficitText}\n\nPlease transfer or pump required materials to floor warehouse.`,
      variant: 'warning',
    });
  };

  const handleDeductAndStagePallet = async (order, pallet, pIdx) => {
    if (!order || !pallet) return;
    
    const stockCheck = checkPalletStockAvailability(order, pallet);
    if (!stockCheck.isSufficient) {
      handleShowPalletShortagesAlert(pallet, stockCheck);
      return;
    }

    const recipe = bomRecipes.find((b) => b.code === order.bomRecipeId || b.id === order.bomRecipeId);
    if (!recipe || !Array.isArray(recipe.components)) {
      toast.error(isAr ? 'لم يتم العثور على تركيبة الـ BOM الخاصة بهذا الصنف.' : 'BOM recipe not found.');
      return;
    }

    const pQtyLarge = Number(pallet.qtyLarge || 0);
    const pQtySmall = Number(pallet.qtySmall || 0);
    const ratio = Number(pallet.packagingRatio || order.packagingRatio || 12);
    const palletId = pallet.palletId || pallet.id || (order.orderNumber ? `PAL-${order.orderNumber}-P${String(pallet.palletNumber || pIdx + 1).padStart(2, '0')}` : `PAL-${pallet.palletNumber || pIdx + 1}`);

    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const pDate = pallet.productionDate || order.productionDate || order.orderDate || selectedPlanDate || nowIso.split('T')[0];
      const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || 'WH-PRD-01';

      // Prepare Working Copies for Floor Liquid Vessels (FIFO Deduction)
      const vesselWorkingCopies = {};
      floorLiquidVessels.forEach((v) => {
        const mCode = v.materialCode || v.id;
        vesselWorkingCopies[mCode] = {
          activeTanks: (v.activeTanks || []).map((t) => ({ ...t })),
          historyTanks: (v.historyTanks || []).map((t) => ({ ...t })),
          originalData: v,
        };
      });

      const palletIntermediateTanks = [];

      const pConsumed = recipe.components.map((comp) => {
        const itmDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
        const cStdQty = Number(comp.standardQty || 1);
        const cQty = pQtyLarge * cStdQty;
        const vCode = pallet.variantCode || comp.variantCode || '';
        const r = Number(comp.packagingRatio || ratio);

        const flagsArr = Array.isArray(itmDoc?.flags) ? itmDoc.flags : (itmDoc?.flag ? [itmDoc.flag] : []);
        const isM = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
        const isPipe = isM ||
          floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
          ((comp.unit || itmDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itmDoc?.nameAr || '').includes('خل'));

        const allocatedTanksForComp = [];
        let finalLotNumber = '';

        if (isPipe && vesselWorkingCopies[comp.itemId]) {
          const vCopy = vesselWorkingCopies[comp.itemId];
          let neededLiters = cQty;

          for (const curTank of vCopy.activeTanks) {
            if (neededLiters <= 0) break;
            const curRem = Number(curTank.remainingVolume) || 0;
            if (curRem <= 0) continue;

            const take = Math.min(curRem, neededLiters);
            curTank.remainingVolume = Number((curRem - take).toFixed(2));
            neededLiters = Number((neededLiters - take).toFixed(2));

            const curTankCost =
              Number(curTank.unitCost || curTank.costPerUnit || 0) > 0
                ? Number(curTank.unitCost || curTank.costPerUnit)
                : resolveItemOrLotCost({
                    itemId: comp.itemId,
                    lotNumber: curTank.lotNumber || (curTank.tankNumber ? `TANK-${curTank.tankNumber}` : ''),
                    tanks: liquidTanks,
                    transformations,
                    itemsMaster,
                    goodsReceipts,
                    intermediateRecipes,
                  });

            const tankAllocationEntry = {
              tankNumber: curTank.tankNumber || curTank.id,
              lotNumber: curTank.lotNumber || (curTank.tankNumber ? `TANK-${curTank.tankNumber}` : null),
              materialCode: comp.itemId,
              materialNameAr: comp.materialNameAr || itmDoc?.nameAr || comp.itemId,
              allocatedLiters: take,
              unitCost: Number(curTankCost || 0),
              qaStatus: curTank.qaStatus || 'passed',
              concentration: curTank.qaAcidity || 5.0,
              rMaterialLots: Array.isArray(curTank.rMaterialLots) ? curTank.rMaterialLots : [],
            };
            allocatedTanksForComp.push(tankAllocationEntry);
            if (!palletIntermediateTanks.some((x) => x.tankNumber === curTank.tankNumber)) {
              palletIntermediateTanks.push(tankAllocationEntry);
            }
          }

          const depleted = vCopy.activeTanks.filter((t) => (Number(t.remainingVolume) || 0) <= 0);
          vCopy.activeTanks = vCopy.activeTanks.filter((t) => (Number(t.remainingVolume) || 0) > 0);
          depleted.forEach((dt) => {
            vCopy.historyTanks.unshift({ ...dt, depletedAt: nowIso, status: 'depleted_in_production' });
          });

          if (allocatedTanksForComp.length > 0) {
            finalLotNumber = allocatedTanksForComp.map((t) => t.lotNumber || `#${t.tankNumber}`).join(' + ');
          }
        }

        if (!finalLotNumber) {
          finalLotNumber =
            order?.componentSelections?.[comp.itemId]?.selectedLot ||
            pickFifoDiscreteLot({
              lotMap: liveStockMatrix?.lotMap,
              itemId: comp.itemId,
              variantCode: vCode,
              warehouseId: factoryWhId,
              matchWhFn: (whId) => matchWh(whId, factoryWarehouse),
            });
        }

        const weightedTankCost = computeWeightedTankUnitCost(allocatedTanksForComp);
        const unitCost =
          weightedTankCost > 0
            ? weightedTankCost
            : resolveItemOrLotCost({
                itemId: comp.itemId,
                variantCode: vCode,
                lotNumber: finalLotNumber,
                warehouseId: factoryWhId,
                liveStockMatrix,
                itemsMaster,
                goodsReceipts,
                tanks: liquidTanks,
                transformations,
                intermediateRecipes,
              });
        const totalCost = Number((cQty * unitCost).toFixed(2));

        return {
          itemId: comp.itemId,
          variantCode: vCode,
          nameAr: comp.materialNameAr || itmDoc?.nameAr || comp.itemId,
          nameEn: itmDoc?.nameEn || '',
          smallUnit: comp.unit || itmDoc?.smallUnit || 'عبوة',
          largeUnitName: itmDoc?.largeUnitName || 'كرتونة',
          packagingRatio: r,
          qtySmallUnits: cQty,
          qtyLargeUnits: Number((cQty / r).toFixed(2)),
          warehouseId: factoryWhId,
          lotNumber: finalLotNumber,
          unitCost,
          totalCost,
          intermediateLiquidTanks: allocatedTanksForComp.length > 0 ? allocatedTanksForComp : null,
          rMaterialLots: allocatedTanksForComp.length > 0 ? allocatedTanksForComp.flatMap((t) => t.rMaterialLots || []) : null,
        };
      });

      const palletTotalCost = Number(pConsumed.reduce((sum, c) => sum + (c.totalCost || 0), 0).toFixed(2));
      const costPerLarge = pQtyLarge > 0 ? Number((palletTotalCost / pQtyLarge).toFixed(2)) : 0;
      const costPerSmall = pQtySmall > 0 ? Number((palletTotalCost / pQtySmall).toFixed(4)) : 0;

      const pTransId = `TRANS-PAL-${palletId}`;
      const transformationDoc = {
        id: pTransId,
        palletId,
        workOrderId: order.id,
        orderNumber: order.orderNumber,
        date: pDate,
        time: pallet.endTime || pallet.startTime || minsToTime(timeToMins(nowIso.slice(11, 16))),
        timestamp: nowIso,
        warehouseId: factoryWhId,
        itemCode: order.finishedProductId,
        variantCode: order.packagingOptionCode || order.finishedProductId,
        itemNameAr: order.productNameAr,
        producedQty: pQtyLarge,
        yieldUnit: order.outputLargeUnit,
        totalCost: palletTotalCost,
        costPerLarge,
        costPerSmall,
        consumedComponents: pConsumed,
        intermediateLiquidTanks: palletIntermediateTanks,
        status: 'completed',
        registeredBy: currentUserName,
      };

      const stagedPalletDoc = {
        ...pallet,
        id: palletId,
        palletId,
        workOrderId: order.id,
        orderNumber: order.orderNumber,
        finishedProductId: order.finishedProductId,
        productCode: order.productCode || order.finishedProductId,
        productNameAr: order.productNameAr,
        productNameEn: order.productNameEn || '',
        packagingOptionSuffix: order.packagingOptionSuffix || 'A',
        packagingOptionNameAr: order.packagingOptionNameAr || '',
        packagingOptionCode: order.packagingOptionCode || '',
        packagingRatio: ratio,
        outputLargeUnit: order.outputLargeUnit || 'كرتونة',
        outputSmallUnit: order.outputSmallUnit || 'عبوة',
        qtyLarge: pQtyLarge,
        qtySmall: pQtySmall,
        status: 'staged_on_floor',
        stagingStatus: 'staged_on_floor',
        palletTotalCost,
        costPerLarge,
        costPerSmall,
        consumedComponents: pConsumed,
        intermediateLiquidTanks: palletIntermediateTanks,
        intermediateLiquidTanksDisplay: palletIntermediateTanks.map((t) => `#${t.tankNumber}`).join(' + '),
        materializedAt: nowIso,
        materializedBy: currentUserName,
      };

      // Update pallet in work_orders and production_work_orders
      const updatedPallets = (order.pallets || []).map((pl, idx) => {
        const isMatch = pl.palletId === palletId || (idx === pIdx) || (Number(pl.palletNumber) === Number(pallet.palletNumber));
        if (isMatch) {
          return {
            ...pl,
            status: 'staged_on_floor',
            stagingStatus: 'staged_on_floor',
            isWaitingMaterials: false,
            waitingMaterialsShortages: null,
            palletTotalCost,
            costPerLarge,
            costPerSmall,
            consumedComponents: pConsumed,
            intermediateLiquidTanks: palletIntermediateTanks,
            intermediateLiquidTanksDisplay: palletIntermediateTanks.map((t) => `#${t.tankNumber}`).join(' + '),
            materializedAt: nowIso,
            materializedBy: currentUserName,
          };
        }
        return pl;
      });

      const registerPalletFn = httpsCallable(functions, 'inventoryRegisterWorkOrderPallet');
      await registerPalletFn({
        workOrderId: order.id,
        palletId,
        vesselPatches: vesselWorkingCopies,
        transformationDoc,
        stagedPalletDoc,
        updatedPallets,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      if (inspectPalletModal) {
        setInspectPalletModal(null);
      }

      toast.success(
        isAr ? `تم صرف الخامات ونقل الباليتة #${pallet.palletNumber} للتام الجاهز للترحيل بنجاح!` : `Materials deducted & Pallet #${pallet.palletNumber} moved to Staged FG!`,
        isAr ? 'تم الصرف والترحيل' : 'Staged to FG'
      );
    } catch (err) {
      console.error('Error materializing pallet:', err);
      toast.error(isAr ? 'حدث خطأ أثناء صرف الخامات وترحيل الباليتة.' : 'Error materializing pallet.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenAddPallet = async (order) => {
    if (isOrderLocked(order)) {
      showAlert({
        title: isAr ? 'أمر سابق مقفل' : 'Order Locked',
        message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل ضد إضافة بالتات جديدة (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).',
        variant: 'warning'
      });
      return;
    }
    // Floor Readiness Gate: Check factory floor availability
    const { maxCartons, zeroComponent } = getProducibleCartonsOnFloor(order.bomRecipeId, order.componentSelections);
    const pallets = order.pallets || [];
    const ratio = Number(order.packagingRatio) || 12;
    const actualProducedLarge = order.totalProducedQtyLarge != null
      ? Number(order.totalProducedQtyLarge)
      : (pallets.length > 0
          ? pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0)
          : (Number(order.totalProducedQtySmall || 0) / ratio));
    const plannedLarge = Number(order.plannedQtyLarge) || (Number(order.plannedQtySmall || 0) / ratio) || 0;
    const remainingLarge = Math.max(0, plannedLarge - actualProducedLarge);

    // Case 1 & 2: Floor Readiness Gate (Applies to standard virgin production; rework orders sort/repack existing cartons)
    if (!order.isRework) {
      if (maxCartons <= 0) {
        toast.warning(
          isAr
            ? `⚠️ تنبيه: رصيد خامة (${zeroComponent || 'بعض الخامات'}) = 0 بصالة الإنتاج. يمكنك تسجيل الباليتة وحفظها بحالة «بانتظار توفر الخامات».`
            : `Note: Stock of (${zeroComponent || 'some materials'}) is 0. You can save pallet as "Waiting Materials".`
        );
        const proceed = await showConfirm({
          title: isAr ? 'تنبيه عجز رصيد الصالة' : 'Floor Stock Alert',
          message: isAr
            ? `لا يتوفر رصيد كافٍ من خامة (${zeroComponent || 'بعض الخامات'}) بصالة الإنتاج لخصم الباليتة فوراً (رصيد الصالة الحالي = 0).\n\nيمكنك المتابعة وتسجيل الباليتة بحالة «بانتظار توفر الخامات» دون خصم مخزني، وتأكيد صرفها لاحقاً فور توفر الرصيد.\n\nهل ترغب في فتح نموذج الباليتة؟`
            : `Available floor stock is 0 for (${zeroComponent || 'some materials'}). You can register this pallet in "Waiting Materials" status without stock deduction. Proceed to open pallet form?`,
          confirmText: isAr ? 'متابعة (تسجيل بانتظار الخامات)' : 'Proceed as Waiting',
          cancelText: isAr ? 'إلغاء' : 'Cancel',
          variant: 'warning'
        });
        if (!proceed) return;
      } else {
        const targetQtyToCheck = remainingLarge > 0 ? remainingLarge : plannedLarge;
        if (maxCartons < targetQtyToCheck) {
          const proceed = await showConfirm({
            title: isAr ? 'تنبيه رصيد جزئي بصالة الإنتاج' : 'Partial Floor Stock Alert',
            message: isAr
              ? `الخامات المتوفرة حالياً بصالة الإنتاج تكفي لإنتاج (${maxCartons.toLocaleString()} كرتونة) فقط، بينما الكمية المتبقية لإتمام أمر التشغيل هي (${targetQtyToCheck.toLocaleString()} كرتونة).\n(تم إنجاز ${actualProducedLarge.toLocaleString()} كرتونة من أصل ${plannedLarge.toLocaleString()} كرتونة مخطط).\n\nهل ترغب في متابعة التشغيل وتسجيل البالتات في حدود الرصيد المتاح؟`
              : `Available floor stock can produce ${maxCartons} cartons, while remaining to produce is ${targetQtyToCheck} cartons (already produced ${actualProducedLarge} of ${plannedLarge}). Proceed in available limits?`,
            confirmText: isAr ? 'متابعة بالرصيد المتاح' : 'Proceed',
            cancelText: isAr ? 'إلغاء' : 'Cancel',
            variant: 'warning'
          });
          if (!proceed) return;
        }
      }
    }

    const existingPallets = order.pallets || [];
    const maxNumInOrder = existingPallets.reduce((max, p) => Math.max(max, Number(p.palletNumber) || 0), 0);
    const stagedForOrder = (stagedFloorPallets || []).filter(
      (sp) => String(sp.workOrderId) === String(order.id) || String(sp.orderNumber) === String(order.orderNumber)
    );
    const maxNumInStaged = stagedForOrder.reduce((max, p) => Math.max(max, Number(p.palletNumber) || 0), 0);
    const nextPalletNum = Math.max(maxNumInOrder, maxNumInStaged) + 1;

    // Resolve initial process for pallet (pre-set according to plan)
    let selectedProcId = order.processId || '';
    let selectedProcCode = order.processCode || '';
    let selectedProcName = order.processNameAr || '';
    let initialStaffing = [];

    if (Array.isArray(order.stepStaffing) && order.stepStaffing.length > 0) {
      initialStaffing = JSON.parse(JSON.stringify(order.stepStaffing));
    } else if (order.isRework) {
      initialStaffing = [
        {
          stepNum: 1,
          stepName: '',
          stepDesc: '',
          mandatory: false,
          workers: [],
        },
      ];
    } else {
      let proc = productionProcesses.find((p) => p.id === selectedProcId || p.processCode === selectedProcCode);
      if (!proc) {
        const comp = getCompatibleProcesses(order.finishedProductId);
        proc = comp[0];
      }
      if (proc) {
        selectedProcId = proc.id || proc.processCode;
        selectedProcCode = proc.processCode;
        selectedProcName = proc.nameAr;
        initialStaffing = (proc.steps || []).map((s) => ({
          stepNum: s.stepNum,
          stepName: s.name,
          stepDesc: s.desc || '',
          mandatory: !!s.mandatory,
          workers: [],
        }));
      }
    }

    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const defaultMachine = 'wrapping_1';

    // Checkpoint logic: find latest pallet on defaultMachine in this order
    const palletsOnMachine = (order.pallets || []).filter(
      (p) => (p.wrappingMachine || 'wrapping_1') === defaultMachine && p.endTime
    );
    let initialStartTime = nowTimeStr;
    if (palletsOnMachine.length > 0) {
      initialStartTime = palletsOnMachine[palletsOnMachine.length - 1].endTime;
    } else if (order.startTime) {
      initialStartTime = order.startTime;
    } else if (order.segments && order.segments.length > 0 && order.segments[0].startTime) {
      initialStartTime = order.segments[0].startTime;
    }

    setPalletTargetOrder(order);
    setEditingPalletIndex(null);
    setPalletFormData({
      palletNumber: nextPalletNum,
      qtyLarge: 50,
      qtySmall: 50 * ratio,
      wrappingMachine: defaultMachine,
      startTime: initialStartTime,
      endTime: nowTimeStr,
      status: 'completed',
      qcStatus: 'passed',
      processId: selectedProcId,
      processCode: selectedProcCode,
      processNameAr: selectedProcName,
      stepStaffing: initialStaffing,
      crew: [],
      notes: '',
      imageUrl: '',
    });
    setShowPalletModal(true);
  };

  const handleSelectWrappingMachine = (machine) => {
    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    let nextStart = palletFormData.startTime;

    if (palletTargetOrder) {
      if (machine === 'wrapping_1' || machine === 'wrapping_2') {
        const palletsOnMachine = (palletTargetOrder.pallets || []).filter(
          (p, idx) => (p.wrappingMachine || 'wrapping_1') === machine && p.endTime && (editingPalletIndex === null || idx !== editingPalletIndex)
        );
        if (palletsOnMachine.length > 0) {
          nextStart = palletsOnMachine[palletsOnMachine.length - 1].endTime;
        } else if (palletTargetOrder.startTime) {
          nextStart = palletTargetOrder.startTime;
        } else if (palletTargetOrder.segments && palletTargetOrder.segments.length > 0 && palletTargetOrder.segments[0].startTime) {
          nextStart = palletTargetOrder.segments[0].startTime;
        } else {
          nextStart = nowTimeStr;
        }
      } else {
        // 'no_shrink' - independent of wrapping machine checkpoint chain
        if (palletTargetOrder.startTime) {
          nextStart = palletTargetOrder.startTime;
        } else {
          nextStart = nowTimeStr;
        }
      }
    }

    setPalletFormData((prev) => ({
      ...prev,
      wrappingMachine: machine,
      startTime: nextStart,
    }));
  };

  // ----------------------------------------------------
  // GENERAL ADMIN INTERLINKED PALLET REVERSALS & DEPENDENCY CHECKER (Phase 1)
  // ----------------------------------------------------
  const checkPalletDownstreamDependencies = (order, pallet) => {
    const blockers = [];
    const pId = pallet.palletId || `PAL-${order.orderNumber}-P${String(pallet.palletNumber).padStart(2, '0')}`;

    // 1. Direct status check on pallet
    const isTransferredToFG = pallet.stagingStatus === 'transferred_to_fg' || pallet.status === 'transferred_to_fg';

    // 2. Check staged_floor_pallets record
    const stagedP = (stagedFloorPallets || []).find((sp) => sp.id === pId || sp.palletId === pId);
    const isStagedTransferred = stagedP?.stagingStatus === 'transferred_to_fg' || stagedP?.status === 'transferred_to_fg';

    // 3. Check stock_transfers collection for finished goods transfer vouchers containing this pallet
    const linkedTransfers = (transfers || []).filter((t) => {
      if (t.status === 'cancelled' || t.status === 'reversed') return false;
      const hasLine = (t.lines || []).some(
        (l) => l.palletId === pId || (String(l.workOrderId) === String(order.id) && Number(l.palletNumber) === Number(pallet.palletNumber))
      );
      return hasLine;
    });

    linkedTransfers.forEach((trn) => {
      if (trn.status === 'completed') {
        blockers.push({
          type: 'fg_inward_completed',
          titleAr: 'مستلم بمستودع المنتجات التامة',
          titleEn: 'Received in Finished Goods Warehouse',
          voucherId: trn.id,
          date: trn.transferDate,
          targetWarehouse: trn.targetWarehouse,
          messageAr: `تم ترحيل واستلام هذه الباليتة رسمياً في مستودع المنتجات التامة بموجب إذن الترحيل (${trn.id}).`,
          messageEn: `This pallet was received in FG warehouse via transfer voucher (${trn.id}).`,
          actionType: 'navigate_fg_inward',
          actionTextAr: 'الانتقال لشاشة استلام المنتج التام لإلغاء الاستلام أولاً',
          actionTextEn: 'Go to FG Inward to reverse receipt first',
        });
      } else if (trn.status === 'in_transit' || trn.status === 'pending_acceptance') {
        blockers.push({
          type: 'fg_transfer_pending',
          titleAr: 'مدرج بإذن ترحيل قيد الانتظار',
          titleEn: 'Pending FG Transfer Voucher',
          voucherId: trn.id,
          date: trn.transferDate,
          messageAr: `الباليتة مدرجة في إذن ترحيل قيد الانتظار (${trn.id}). يجب حذف أو إلغاء إذن الترحيل أولاً.`,
          messageEn: `Pallet is listed in pending transfer (${trn.id}). Cancel or delete voucher first.`,
          actionType: 'navigate_transfers',
          actionTextAr: 'الانتقال لشاشة التحويلات المخزنية',
          actionTextEn: 'Go to Stock Transfers',
        });
      }
    });

    if ((isTransferredToFG || isStagedTransferred) && blockers.length === 0) {
      blockers.push({
        type: 'fg_flag_locked',
        titleAr: 'محصورة بمستودع المنتجات التامة',
        titleEn: 'Locked in FG Warehouse',
        messageAr: 'تم تعيين حالة الباليتة بأنها مرحلة للمنتجات التامة. يرجى إلغاء الاستلام بمستودع المنتجات التامة لإعادتها للصالة.',
        messageEn: 'Pallet is marked as transferred to FG.',
        actionType: 'navigate_fg_inward',
        actionTextAr: 'الانتقال لشاشة استلام المنتج التام',
        actionTextEn: 'Go to FG Inward',
      });
    }

    return {
      hasBlockers: blockers.length > 0,
      blockers,
    };
  };

  const handleOpenAdminPalletMenu = (order, pallet, pIdx) => {
    if (!isGeneralAdmin && !canAdminModifyPallet && !canReverse) {
      showAlert({ message: isAr ? 'هذا الإجراء محصور بالمسؤولين المعتمدين.' : 'This action is restricted to authorized personnel.', variant: 'warning' });
      return;
    }
    const { hasBlockers, blockers } = checkPalletDownstreamDependencies(order, pallet);
    if (hasBlockers) {
      setAdminDependencyModal({
        open: true,
        pallet,
        order,
        blockers,
        details: isAr
          ? 'وفقاً لقواعد سلامة البيانات والارتباط الشامل، لا يمكن إجراء تعديل أو إلغاء على الباليتة أثناء وجود حركات تابعة لها.'
          : 'According to Strict Dependency Blocker rules, this pallet cannot be modified or reversed while downstream records exist.',
      });
      return;
    }

    setAdminPalletActionsMenuModal({
      open: true,
      order,
      pallet,
      pIdx,
    });
  };

  const handleOpenAdminPalletEdit = (order, pallet, pIdx) => {
    setAdminPalletActionsMenuModal({ open: false, order: null, pallet: null, pIdx: -1 });
    if (!canAdminModifyPallet) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية لتعديل بيانات الباليتة.' : 'You do not have permission to modify pallets.', variant: 'error' });
      return;
    }
    const { hasBlockers, blockers } = checkPalletDownstreamDependencies(order, pallet);
    if (hasBlockers) {
      setAdminDependencyModal({
        open: true,
        pallet,
        order,
        blockers,
        details: isAr
          ? 'وفقاً لقواعد سلامة البيانات والارتباط الشامل، لا يمكن إجراء تعديل على الباليتة أثناء وجود حركات تابعة لها.'
          : 'According to Strict Dependency Blocker rules, this pallet cannot be modified while downstream records exist.',
      });
      return;
    }

    setIsAdminPalletAction(true);
    setAdminPalletReason('');
    handleOpenEditPallet(order, pIdx, true);
  };

  const handleOpenAdminPalletReversal = (order, pallet, pIdx) => {
    setAdminPalletActionsMenuModal({ open: false, order: null, pallet: null, pIdx: -1 });
    if (!canReverse) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية لإلغاء وعكس الباليتة.' : 'You do not have permission to reverse pallets.', variant: 'error' });
      return;
    }
    const { hasBlockers, blockers } = checkPalletDownstreamDependencies(order, pallet);
    if (hasBlockers) {
      setAdminDependencyModal({
        open: true,
        pallet,
        order,
        blockers,
        details: isAr
          ? 'وفقاً لقواعد سلامة البيانات والارتباط الشامل، لا يمكن إلغاء الباليتة أثناء وجود حركات تابعة لها.'
          : 'According to Strict Dependency Blocker rules, this pallet cannot be reversed while downstream records exist.',
      });
      return;
    }

    setAdminReversalModal({
      open: true,
      pallet,
      order,
      palletIndex: pIdx,
      reason: '',
      isSubmitting: false,
    });
  };

  const handleExecuteAdminReversal = async () => {
    const { order, pallet, palletIndex, reason } = adminReversalModal;
    if (!reason || reason.trim().length < 5) {
      showAlert({ message: isAr ? 'يرجى كتابة سبب الإلغاء الإداري بوضوح (5 أحرف على الأقل).' : 'Please enter a valid justification reason (at least 5 characters).', variant: 'warning' });
      return;
    }

    setAdminReversalModal((prev) => ({ ...prev, isSubmitting: true }));
    try {
      const palletId = pallet.palletId || `PAL-${order.orderNumber}-P${String(pallet.palletNumber).padStart(2, '0')}`;
      const transId = `TRANS-PAL-${palletId}`;
      const nowIso = new Date().toISOString();

      // 1. Fetch transformation doc if exists to discover exact intermediate allocations
      let transData = null;
      try {
        const transSnap = await getDoc(doc(db, 'production_transformations', transId));
        if (transSnap.exists()) {
          transData = transSnap.data();
        }
      } catch (err) {
        console.warn('Could not read transformation doc for reversal:', err);
      }

      // Collect all intermediate liquid tank allocations
      const intermediateAllocations = [
        ...(Array.isArray(pallet.intermediateLiquidTanks) ? pallet.intermediateLiquidTanks : []),
        ...(Array.isArray(transData?.intermediateLiquidTanks) ? transData.intermediateLiquidTanks : []),
        ...((Array.isArray(transData?.consumedComponents) ? transData.consumedComponents : []).flatMap((c) =>
          Array.isArray(c.intermediateLiquidTanks) ? c.intermediateLiquidTanks : []
        )),
      ];

      // 2. Compute intermediate liquid consumption reversal back to floor_liquid_vessels
      const vesselUpdates = {};
      try {
        const vesselsSnap = await getDocs(collection(db, 'floor_liquid_vessels'));
        for (const vDoc of vesselsSnap.docs) {
          const vData = vDoc.data();
          const vId = vDoc.id;
          let modified = false;

          let activeTanks = Array.isArray(vData.activeTanks) ? vData.activeTanks.map((t) => ({ ...t })) : [];
          let historyTanks = Array.isArray(vData.historyTanks) ? vData.historyTanks.map((t) => ({ ...t })) : [];

          const processTankReversal = (t) => {
            const consumedEntries = Array.isArray(t.consumedByPallets)
              ? t.consumedByPallets.filter(
                  (cp) =>
                    cp.palletId === palletId ||
                    (String(cp.workOrderId) === String(order.id) && Number(cp.palletNumber) === Number(pallet.palletNumber))
                )
              : [];

            let litersToRestore = consumedEntries.reduce((sum, cp) => sum + (Number(cp.consumedLiters) || 0), 0);

            if (litersToRestore <= 0 && intermediateAllocations.length > 0) {
              const tNumStr = String(t.tankNumber || '').replace('#', '').trim();
              const tIdStr = String(t.tankId || '').trim();
              const matchAlloc = intermediateAllocations.find((ia) => {
                const iaNum = String(ia.tankNumber || '').replace('#', '').trim();
                const iaId = String(ia.tankId || '').trim();
                return (tNumStr && iaNum && tNumStr === iaNum) || (tIdStr && iaId && tIdStr === iaId);
              });
              if (matchAlloc && Number(matchAlloc.consumedLiters) > 0) {
                litersToRestore = Number(matchAlloc.consumedLiters);
              }
            }

            if (litersToRestore > 0) {
              modified = true;
              t.remainingVolume = Number(((Number(t.remainingVolume) || 0) + litersToRestore).toFixed(2));
              if (t.status === 'exhausted' && t.remainingVolume > 0) {
                t.status = 'active';
              }
              if (Array.isArray(t.consumedByPallets)) {
                t.consumedByPallets = t.consumedByPallets.filter(
                  (cp) =>
                    cp.palletId !== palletId &&
                    !(String(cp.workOrderId) === String(order.id) && Number(cp.palletNumber) === Number(pallet.palletNumber))
                );
              }
            }
          };

          activeTanks.forEach(processTankReversal);
          historyTanks.forEach(processTankReversal);

          if (modified) {
            vesselUpdates[vId] = { activeTanks, historyTanks };
          }
        }
      } catch (vErr) {
        console.error('Error computing floor liquid vessels reversal:', vErr);
      }

      // Update order.pallets and compute completion percentage
      const existingPallets = order.pallets || [];
      const updatedPallets = existingPallets.filter((_, idx) => idx !== palletIndex);
      const ratio = Number(order.packagingRatio) || 12;
      const totalProducedSmall = updatedPallets.reduce((sum, p) => sum + (Number(p.qtySmall) || 0), 0);
      const totalProducedLarge = Number(
        updatedPallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0).toFixed(2)
      );
      const plannedLarge = Number(order.plannedQtyLarge) || (Number(order.plannedQtySmall || 0) / ratio) || 1;
      const completionPct = Math.min(100, Number(((totalProducedLarge / plannedLarge) * 100).toFixed(2)));

      const wasCompleted = order.status === 'completed' || Number(order.completionPercentage || 0) >= 100;

      // Close Reversal Modal
      setAdminReversalModal({ open: false, pallet: null, order: null, palletIndex: -1, reason: '', isSubmitting: false });

      // Record audit entry on order
      const reversalAuditEntry = {
        action: 'admin_pallet_reversed',
        palletId,
        palletNumber: pallet.palletNumber,
        qtyLarge: pallet.qtyLarge,
        reason: reason.trim(),
        user: currentUserName,
        timestamp: nowIso,
      };
      const existingAudit = Array.isArray(order.auditTrail) ? order.auditTrail : [];
      const reversePalletFn = httpsCallable(functions, 'inventoryReverseWorkOrderPallet');

      const commitReversalWithStatus = async (chosenStatus) => {
        await reversePalletFn({
          workOrderId: order.id,
          palletId,
          reason: reason.trim(),
          vesselUpdates,
          updatedPallets,
          orderSummaryUpdates: {
            totalProducedQtySmall: totalProducedSmall,
            totalProducedQtyLarge: totalProducedLarge,
            completionPercentage: completionPct,
            status: chosenStatus,
            auditTrail: [reversalAuditEntry, ...existingAudit].slice(0, 40),
          },
          currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
        });
      };

      if (wasCompleted && completionPct < 100) {
        // Trigger Adaptive Order Status Prompt Modal
        setAdminOrderStatusPromptModal({
          open: true,
          order,
          newCompletionPct: completionPct,
          onChoice: async (chosenStatus) => {
            await commitReversalWithStatus(chosenStatus);
            setAdminOrderStatusPromptModal({ open: false, order: null, newCompletionPct: 0, onChoice: null });
            toast.success(
              isAr ? 'تم الإلغاء الإداري للباليتة بنجاح وتحديث حالة أمر التشغيل.' : 'Admin pallet reversal completed successfully.',
              isAr ? 'إلغاء إداري معتمد' : 'Authorized Reversal'
            );
          },
        });
      } else {
        const newOrderStatus = completionPct >= 100 ? 'completed' : (totalProducedLarge > 0 ? 'in_progress' : 'planned');
        await commitReversalWithStatus(newOrderStatus);
        toast.success(
          isAr ? 'تم الإلغاء الإداري للباليتة واسترجاع الخامات والسوائل بنجاح.' : 'Admin pallet reversal completed successfully.',
          isAr ? 'إلغاء إداري معتمد' : 'Authorized Reversal'
        );
      }
    } catch (err) {
      console.error('Error executing admin pallet reversal:', err);
      toast.error(isAr ? 'حدث خطأ أثناء تنفيذ الإلغاء الإداري.' : 'Error executing admin reversal.');
      setAdminReversalModal((prev) => ({ ...prev, isSubmitting: false }));
    }
  };

  const handleOpenEditPallet = (order, pIdx, isAdmin = false) => {
    if (!isAdmin && isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل ضد التعديل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    const pallet = (order.pallets || [])[pIdx];
    if (!pallet) return;
    if (pallet.stagingStatus === 'transferred_to_fg' || pallet.status === 'transferred_to_fg') {
      const { hasBlockers, blockers } = checkPalletDownstreamDependencies(order, pallet);
      if (hasBlockers) {
        setAdminDependencyModal({
          open: true,
          pallet,
          order,
          blockers,
          details: isAr
            ? 'وفقاً لقواعد سلامة البيانات والارتباط الشامل، لا يمكن إجراء تعديل أو إلغاء على الباليتة أثناء وجود حركات تابعة لها.'
            : 'According to Strict Dependency Blocker rules, this pallet cannot be modified or reversed while downstream records exist.',
        });
        return;
      }
    }
    setIsAdminPalletAction(isAdmin);
    setAdminPalletReason('');
    setPalletTargetOrder(order);
    setEditingPalletIndex(pIdx);
    setPalletFormData({
      palletNumber: pallet.palletNumber,
      qtyLarge: pallet.qtyLarge,
      qtySmall: pallet.qtySmall,
      wrappingMachine: pallet.wrappingMachine || 'wrapping_1',
      startTime: pallet.startTime || '',
      endTime: pallet.endTime || '',
      status: pallet.status || 'completed',
      qcStatus: pallet.qcStatus || 'passed',
      processId: pallet.processId || order.processId || '',
      processCode: pallet.processCode || order.processCode || '',
      processNameAr: pallet.processNameAr || order.processNameAr || '',
      stepStaffing: Array.isArray(pallet.stepStaffing) && pallet.stepStaffing.length > 0
        ? JSON.parse(JSON.stringify(pallet.stepStaffing))
        : (Array.isArray(order.stepStaffing) ? JSON.parse(JSON.stringify(order.stepStaffing)) : []),
      crew: pallet.crew || [],
      notes: pallet.notes || '',
      imageUrl: pallet.imageUrl || '',
      stagingStatus: pallet.stagingStatus || 'staged_on_floor',
      isWaitingMaterials: !!(pallet.isWaitingMaterials || pallet.status === 'waiting_materials' || pallet.stagingStatus === 'waiting_materials'),
      waitingMaterialsShortages: pallet.waitingMaterialsShortages || null,
    });
    setShowPalletModal(true);
  };

  const handleSavePalletPassport = async (forceWaitingMaterials = false, explicitShortages = [], e = null) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (!canRegisterPallet) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية تسجيل واعتماد باليتات الصالة وإصدار الجواز.' : 'You do not have permission to register floor pallets or issue passports.', variant: 'error' });
      return;
    }
    if (!palletTargetOrder) return;
    if (!isAdminPalletAction && isOrderLocked(palletTargetOrder)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }

    if (isAdminPalletAction && (!adminPalletReason || adminPalletReason.trim().length < 5)) {
      showAlert({ message: isAr ? 'يرجى كتابة سبب التعديل الإداري المعتمد بوضوح (5 أحرف على الأقل).' : 'Please enter a valid justification reason for this admin modification (at least 5 characters).', variant: 'warning' });
      return;
    }

    // Validate Pallet Number uniqueness within this work order
    const targetPalletNum = Number(palletFormData.palletNumber);
    if (!targetPalletNum || targetPalletNum <= 0) {
      showAlert({ message: isAr ? 'يرجى إدخال رقم باليتة صحيح أكبر من الصفر.' : 'Please enter a valid pallet number greater than zero.', variant: 'warning' });
      return;
    }

    const currentOrderPallets = palletTargetOrder.pallets || [];
    const isNumDuplicate = currentOrderPallets.some(
      (p, idx) => (editingPalletIndex === null || idx !== editingPalletIndex) && Number(p.palletNumber) === targetPalletNum
    );
    if (isNumDuplicate) {
      showAlert({ message: isAr
          ? `🚫 رقم الباليتة #${targetPalletNum} مسجل مسبقاً في أمر التشغيل هذا. يرجى اختيار رقم باليتة غير مكرر لتجنب تداخل البيانات.`
          : `🚫 Pallet #${targetPalletNum} already exists in this work order. Please use another pallet number.`, variant: 'warning' });
      return;
    }

    // Strict Mandatory Step Completion Validation
    const staffing = palletFormData.stepStaffing || [];
    const unassignedMandatory = staffing.filter((step) => step.mandatory && (!step.workers || step.workers.length === 0));

    if (unassignedMandatory.length > 0) {
      const missingList = unassignedMandatory.map((s) => `• الخطوة (${s.stepNum}): ${s.stepName}`).join('\n');
      showAlert({ message: isAr
          ? `🚫 لا يمكن اعتماد أو حفظ الباليتة بدون تعيين عمال لكافة الخطوات الإلزامية:\n\n${missingList}\n\nيرجى تعيين عامل واحد على الأقل لكل خطوة إلزامية لإتمام الاعتماد.`
          : `Cannot save pallet without assigning workers to all mandatory steps:\n\n${missingList}\n\nPlease assign at least one worker to each mandatory step.`, variant: 'error' });
      return;
    }

    // Strict Pallet Save Gate: Verify that saving this pallet does not exceed available floor stock (virgin orders only)
    const recipe = bomRecipes.find((b) => b.code === palletTargetOrder.bomRecipeId || b.id === palletTargetOrder.bomRecipeId);
    const isWaitingSave = Boolean(forceWaitingMaterials);
    let capturedShortages = Array.isArray(explicitShortages) ? [...explicitShortages] : [];

    if (!palletTargetOrder.isRework && recipe && Array.isArray(recipe.components) && !isWaitingSave) {
      const pallets = palletTargetOrder.pallets || [];
      const editingPallet = editingPalletIndex !== null && editingPalletIndex >= 0 ? pallets[editingPalletIndex] : null;
      const priorWasWaiting = editingPallet?.isWaitingMaterials || editingPallet?.status === 'waiting_materials' || editingPallet?.stagingStatus === 'waiting_materials';
      const priorSavedLarge = (editingPallet && !priorWasWaiting) ? Number(editingPallet.qtyLarge || 0) : 0;
      const currentPalletLarge = Number(palletFormData.qtyLarge || 0);
      const incrementalLargeNeeded = Math.max(0, currentPalletLarge - priorSavedLarge);

      const shortComponents = [];
      for (const comp of recipe.components) {
        const stdQty = Number(comp.standardQty || 1);
        const neededForThisPallet = incrementalLargeNeeded * stdQty;
        const { floorStock, totalCompanyStock } = getComponentLiveStock(comp, palletTargetOrder.componentSelections);

        const itemDoc = itemsMaster.find((i) => i.code === comp.itemId || i.id === comp.itemId);
        const flagsArr = Array.isArray(itemDoc?.flags) ? itemDoc.flags : (itemDoc?.flag ? [itemDoc.flag] : []);
        const isMFlagged = flagsArr.some((f) => String(f).toUpperCase().includes('M')) || (comp.itemId && String(comp.itemId).toUpperCase().startsWith('M'));
        const isPipeFeeding = isMFlagged ||
          floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
          ((comp.unit || itemDoc?.smallUnit || '').includes('لتر') && (comp.materialNameAr || itemDoc?.nameAr || '').includes('خل'));

        let availableFloor = floorStock;
        if (isPipeFeeding) {
          const vessel = floorLiquidVessels.find((v) => v.materialCode === comp.itemId || v.id === comp.itemId);
          const activeVesselLiters = (vessel?.activeTanks || []).reduce((s, t) => s + (Number(t.remainingVolume) || 0), 0);
          availableFloor = Math.max(Number(floorStock || 0), Number(activeVesselLiters || 0));
        }

        if (neededForThisPallet > availableFloor) {
          shortComponents.push({
            comp,
            itemDoc,
            itemId: comp.itemId,
            itemNameAr: comp.materialNameAr || itemDoc?.nameAr || comp.itemId,
            nameAr: comp.materialNameAr || itemDoc?.nameAr || comp.itemId,
            unit: comp.unit || itemDoc?.smallUnit || (isPipeFeeding ? 'لتر' : 'عبوة'),
            needed: neededForThisPallet,
            requiredTotal: neededForThisPallet,
            availableFloor,
            available: availableFloor,
            floorStock: availableFloor,
            totalCompanyStock,
            deficit: Number((neededForThisPallet - availableFloor).toFixed(2)),
            floorDeficit: Number((neededForThisPallet - availableFloor).toFixed(2)),
            companyTotal: totalCompanyStock,
            availableInWarehouse: Math.max(0, totalCompanyStock - availableFloor),
            isPipeFeeding,
          });
        }
      }

      if (shortComponents.length > 0) {
        capturedShortages = shortComponents;
        const canFulfillFromCompany = shortComponents.every((sc) => sc.totalCompanyStock >= sc.needed);
        setWaitingMaterialsPromptModal({
          open: true,
          shortComponents,
          order: palletTargetOrder,
          palletFormData,
          requiredCartons: currentPalletLarge,
          onConfirmWaiting: () => {
            setWaitingMaterialsPromptModal(null);
            handleSavePalletPassport(true, shortComponents);
          },
          onOpenAdminTransfer: canFulfillFromCompany ? () => {
            setWaitingMaterialsPromptModal(null);
            setAdminTransferGuidanceModal({
              open: true,
              shortComponents,
              order: palletTargetOrder,
              pallet: editingPalletIndex !== null ? palletTargetOrder.pallets?.[editingPalletIndex] : null,
              requiredCartons: currentPalletLarge,
            });
          } : null,
        });
        return;
      }
    }

    setIsSaving(true);
    try {
      const orderRef = doc(db, 'work_orders', palletTargetOrder.id);
      const pallets = [...(palletTargetOrder.pallets || [])];
      const ratio = Number(palletTargetOrder.packagingRatio) || 12;

      // Build backward-compatible crew array from stepStaffing
      const flattenedCrew = [];
      staffing.forEach((step) => {
        (step.workers || []).forEach((w) => {
          flattenedCrew.push({
            userId: w.workerId,
            name: w.workerName,
            role: step.stepName,
            isManual: !!w.isManual,
          });
        });
      });

      const dur = calculateDuration(palletFormData.startTime, palletFormData.endTime);
      const pDate = palletTargetOrder.productionDate || palletTargetOrder.orderDate || selectedPlanDate || new Date().toISOString().split('T')[0];
      const batchInfo = calculatePalletBatchRange(pDate, palletFormData.startTime, palletFormData.endTime);

      const pImage = palletFormData.imageUrl || '';
      const prodMaster = finishedProducts.find((fp) => fp.code === palletTargetOrder.finishedProductId);
      const optMaster = prodMaster?.packagingOptions?.find((o) => o.suffix === palletTargetOrder.packagingOptionSuffix || o.code === palletTargetOrder.packagingOptionCode);
      const effectiveProductImage = pImage || optMaster?.imageFile || prodMaster?.imageFile || '';

      const isWaiting = Boolean(isWaitingSave || (editingPalletIndex !== null && palletTargetOrder.pallets?.[editingPalletIndex]?.isWaitingMaterials && isWaitingSave));
      const finalShortages = capturedShortages.length > 0
        ? capturedShortages
        : (editingPalletIndex !== null ? palletTargetOrder.pallets?.[editingPalletIndex]?.waitingMaterialsShortages || [] : []);

      const palletPayload = {
        palletId: `PAL-${palletTargetOrder.orderNumber}-P${String(palletFormData.palletNumber).padStart(2, '0')}`,
        palletNumber: Number(palletFormData.palletNumber),
        qtyLarge: Number(palletFormData.qtyLarge),
        qtySmall: Number(palletFormData.qtySmall),
        wrappingMachine: palletFormData.wrappingMachine || 'wrapping_1',
        startTime: palletFormData.startTime,
        endTime: palletFormData.endTime,
        durationMins: dur,
        batchStart: batchInfo.startBatch,
        batchEnd: batchInfo.endBatch,
        batchRangeDisplay: batchInfo.displayRange,
        status: isWaiting ? 'waiting_materials' : palletFormData.status,
        qcStatus: palletFormData.qcStatus,
        processId: palletFormData.processId || '',
        processCode: palletFormData.processCode || '',
        processNameAr: palletFormData.processNameAr || '',
        stepStaffing: palletFormData.stepStaffing || [],
        crew: flattenedCrew,
        notes: palletFormData.notes.trim(),
        loggedAt: new Date().toISOString(),
        releasedAt: palletTargetOrder.releasedAt || palletTargetOrder.orderDate || palletTargetOrder.createdAt || new Date().toISOString(),
        productionDate: pDate,
        imageUrl: palletFormData.imageUrl || '',
        imageFile: effectiveProductImage,
        stagingStatus: isWaiting ? 'waiting_materials' : (palletFormData.stagingStatus || 'staged_on_floor'),
        isWaitingMaterials: isWaiting,
        waitingMaterialsShortages: isWaiting ? finalShortages : null,
      };

      let oldPalletIdToClean = '';
      if (editingPalletIndex !== null) {
        const oldPalletId = pallets[editingPalletIndex]?.palletId;
        const newPalletId = palletPayload.palletId;
        if (oldPalletId && oldPalletId !== newPalletId) {
          oldPalletIdToClean = oldPalletId;
        }
        if (isWaiting) {
          await executeFloorOps({
            actionLabel: 'pallet_waiting_materials_cleanup',
            primaryDocId: newPalletId,
            ops: [
              { op: 'delete', col: 'staged_floor_pallets', id: newPalletId },
              { op: 'delete', col: 'production_transformations', id: `TRANS-PAL-${newPalletId}` },
            ],
            currentUser,
          }).catch(() => {});
          palletPayload.stagingStatus = 'waiting_materials';
        } else {
          palletPayload.stagingStatus = pallets[editingPalletIndex]?.stagingStatus || 'staged_on_floor';
        }
        palletPayload.transferId = pallets[editingPalletIndex]?.transferId || null;
        pallets[editingPalletIndex] = palletPayload;
      } else {
        pallets.push(palletPayload);
      }

      // Recompute Total Produced from all Pallets
      const totalProducedSmall = pallets.reduce((sum, p) => sum + (Number(p.qtySmall) || 0), 0);
      const totalProducedLarge = Number(
        pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0).toFixed(2)
      );
      const plannedLarge = Number(palletTargetOrder.plannedQtyLarge) || (Number(palletTargetOrder.plannedQtySmall || 0) / ratio) || 1;
      const completionPct = Math.min(100, Number(((totalProducedLarge / plannedLarge) * 100).toFixed(2)));

      // Pallets act as checkpoints and do not reset or inject split segments.
      // Continuous execution timeline is preserved.
      let segments = [...(palletTargetOrder.segments || [])];
      if (segments.length === 0) {
        segments.push({
          segmentId: `${palletTargetOrder.id}-seg-1`,
          date: selectedPlanDate,
          startTime: palletTargetOrder.startTime || palletFormData.startTime,
          endTime: '',
          durationMins: 0,
          netDurationMins: 0,
          status: 'Active',
          operator: currentUserName,
        });
      }

      const totalOpDur = segments.reduce((sum, s) => sum + (s.netDurationMins || s.durationMins || 0), 0);

      // Compute Two-Way Sync for Rework orders before atomic commit
      let reworkOrderUpdates = {};
      if (palletTargetOrder.isRework && Array.isArray(palletFormData.stepStaffing)) {
        let pStaffing = palletFormData.stepStaffing;
        let pProcId = palletFormData.processId || palletTargetOrder.processId || '';
        let pProcCode = palletFormData.processCode || palletTargetOrder.processCode || '';
        let pProcNameAr = palletFormData.processNameAr || palletTargetOrder.processNameAr || '';
        let pProcNameEn = palletFormData.processNameEn || palletTargetOrder.processNameEn || '';

        if (palletAutosaveRework && pStaffing.length > 0) {
          const validSteps = pStaffing.filter((s) => (s.stepName || s.name || '').trim() !== '');
          if (validSteps.length > 0 && !palletFormData.processId) {
            try {
              const targetProd = finishedProducts.find((p) => p.code === (palletTargetOrder.finishedProductId || palletTargetOrder.productCode));
              const savedProc = await saveCustomReworkProcess({
                targetProduct: targetProd || { code: palletTargetOrder.finishedProductId, nameAr: palletTargetOrder.productNameAr },
                lineKey: targetProd?.productionLine || palletTargetOrder.productionLine || 'white_o',
                faultTags: palletTargetOrder.reworkFaultTags || [],
                steps: validSteps,
              });
              if (savedProc) {
                pProcId = savedProc.id;
                pProcCode = savedProc.processCode;
                pProcNameAr = savedProc.nameAr;
                pProcNameEn = savedProc.nameEn;
                pStaffing = savedProc.steps;
              }
            } catch (procErr) {
              console.error('Error autosaving rework process from pallet:', procErr);
            }
          }
        }

        reworkOrderUpdates = {
          stepStaffing: pStaffing,
          ...(pProcId ? { processId: pProcId } : {}),
          ...(pProcCode ? { processCode: pProcCode } : {}),
          ...(pProcNameAr ? { processNameAr: pProcNameAr } : {}),
          ...(pProcNameEn ? { processNameEn: pProcNameEn } : {}),
        };
      }

      const workOrderBasePatch = {
        status: palletTargetOrder.status === 'scheduled' ? 'in_progress' : palletTargetOrder.status,
        startTime: palletTargetOrder.startTime || palletFormData.startTime,
        totalProducedQtySmall: totalProducedSmall,
        totalProducedQtyLarge: totalProducedLarge,
        completionPercentage: completionPct,
        segments,
        metrics: {
          operationalDurationMins: totalOpDur,
          financialDurationMins: totalOpDur,
          opAvgSpeedPerUnit: totalProducedSmall > 0 ? Number((totalOpDur / totalProducedSmall).toFixed(3)) : 0,
          concurrencyCounts: palletTargetOrder.metrics?.concurrencyCounts || { '1': 0, '2': 0, '3': 0, '4+': 0 }
        },
        ...reworkOrderUpdates,
      };

      const adminAuditEntry = isAdminPalletAction
        ? {
            action: 'admin_pallet_modified',
            palletNumber: palletPayload.palletNumber,
            qtyLarge: palletPayload.qtyLarge,
            reason: adminPalletReason.trim(),
            user: currentUserName,
            timestamp: new Date().toISOString(),
          }
        : null;

      // 2. Compute Target Pallet Consumption & Prepare Atomic Server Registration (SSOT with JE-WIP)
      const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';
      const now = new Date();
      const nowIso = now.toISOString();
      const timeFormatted = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

      // Clean up legacy single transformation doc if it existed
      await executeFloorOps({
        actionLabel: 'legacy_wo_transformation_cleanup',
        primaryDocId: palletTargetOrder.id,
        ops: [{ op: 'delete', col: 'production_transformations', id: `TRANS-WO-${palletTargetOrder.id}` }],
        currentUser,
      }).catch(() => {});

      const vesselWorkingCopies = {};
      let targetTransformationDoc = null;
      let targetStagedPalletDoc = null;
      let targetPalletIdForServer = palletPayload.palletId;

      if (recipe && Array.isArray(recipe.components)) {
        for (let pIdx = 0; pIdx < pallets.length; pIdx++) {
          const p = pallets[pIdx];
          const isTargetPallet = (editingPalletIndex !== null && pIdx === editingPalletIndex) || (editingPalletIndex === null && pIdx === pallets.length - 1);
          const pId = p.palletId || `PAL-${palletTargetOrder.orderNumber}-P${String(p.palletNumber).padStart(2, '0')}`;
          const pTransId = `TRANS-PAL-${pId}`;
          const pQtyLarge = Number(p.qtyLarge || 0);
          const pQtySmall = Number(p.qtySmall || (pQtyLarge * ratio) || 0);

          if (p.isWaitingMaterials || p.stagingStatus === 'waiting_materials' || p.status === 'waiting_materials') {
            if (isTargetPallet) {
              await executeFloorOps({
                actionLabel: 'pallet_waiting_materials_cleanup',
                primaryDocId: pId,
                ops: [
                  { op: 'delete', col: 'staged_floor_pallets', id: pId },
                  { op: 'delete', col: 'production_transformations', id: pTransId },
                ],
                currentUser,
              }).catch(() => {});
            }
            continue;
          }

          if (isTargetPallet && pQtyLarge > 0) {
            let palletIntermediateTanks = (Array.isArray(p.intermediateLiquidTanks) && p.intermediateLiquidTanks.length > 0)
              ? [...p.intermediateLiquidTanks]
              : [];

            const pConsumed = recipe.components.map((comp) => {
              const itmDoc = itemsMaster.find((itm) => itm.code === comp.itemId);
              const r = Number(itmDoc?.packagingRatio || 1);
              const stdQty = Number(comp.standardQty || 1);
              const cQty = pQtyLarge * stdQty;
              const assignedSelection = palletTargetOrder.componentSelections?.[comp.itemId] || {};
              const vCode = assignedSelection.variantCode
                ? `${comp.itemId}-${assignedSelection.variantCode}`
                : comp.variantCode || itmDoc?.variations?.[0]?.variantCode || comp.itemId;

              let finalLotNumber = (assignedSelection.selectedLot || '').trim();
              let allocatedTanksForComp = [];

              // Check if component is an intermediate liquid material managed in floor vessels
              const isLiquidIntermediate = floorLiquidVessels.some((v) => v.materialCode === comp.itemId || v.id === comp.itemId) ||
                ((itmDoc?.flags || []).some((f) => String(f).toUpperCase().includes('M')) &&
                 ((comp.unit || itmDoc?.smallUnit || '').includes('لتر') || (comp.unit || itmDoc?.smallUnit || '').toLowerCase().includes('liter') || (comp.materialNameAr || itmDoc?.nameAr || '').includes('خل')));

              const oldPallet = editingPalletIndex !== null ? palletTargetOrder.pallets?.[editingPalletIndex] : null;
              const qtyChanged = oldPallet && (Number(oldPallet.qtyLarge) !== pQtyLarge || Number(oldPallet.qtySmall) !== pQtySmall);
              const shouldPreserveExistingTanks = palletIntermediateTanks.length > 0 && (editingPalletIndex !== null && !qtyChanged);

              if (isLiquidIntermediate) {
                if (shouldPreserveExistingTanks) {
                  allocatedTanksForComp = palletIntermediateTanks;
                  finalLotNumber = palletIntermediateTanks
                    .map((t) => (t.lotNumber && t.lotNumber.startsWith('TANK-')) ? t.lotNumber : (t.tankNumber ? `TANK-${t.tankNumber}` : t.lotNumber || `#${t.tankNumber}`))
                    .join(' + ');
                } else {
                  if (!vesselWorkingCopies[comp.itemId]) {
                    const existingVessel = floorLiquidVessels.find((v) => v.materialCode === comp.itemId || v.id === comp.itemId);
                    if (existingVessel) {
                      vesselWorkingCopies[comp.itemId] = {
                        originalData: existingVessel,
                        activeTanks: Array.isArray(existingVessel.activeTanks) ? existingVessel.activeTanks.map((t) => ({ ...t })) : [],
                        historyTanks: Array.isArray(existingVessel.historyTanks) ? existingVessel.historyTanks.map((t) => ({ ...t })) : [],
                      };
                    }
                  }

                  const vCopy = vesselWorkingCopies[comp.itemId];
                  if (vCopy && vCopy.activeTanks.length > 0) {
                    if (editingPalletIndex !== null && oldPallet) {
                      const oldPId = oldPallet.palletId || `PAL-${palletTargetOrder.orderNumber}-P${String(oldPallet.palletNumber).padStart(2, '0')}`;
                      const unrollPalletFromTank = (t) => {
                        if (Array.isArray(t.consumedByPallets)) {
                          const match = t.consumedByPallets.find((cp) => cp.palletId === oldPId || (String(cp.workOrderId) === String(palletTargetOrder.id) && Number(cp.palletNumber) === Number(oldPallet.palletNumber)));
                          if (match && Number(match.consumedLiters) > 0) {
                            t.remainingVolume = Number(((Number(t.remainingVolume) || 0) + Number(match.consumedLiters)).toFixed(2));
                            if (t.status === 'exhausted' && t.remainingVolume > 0) t.status = 'active';
                            t.consumedByPallets = t.consumedByPallets.filter((cp) => cp !== match);
                          }
                        }
                      };
                      vCopy.activeTanks.forEach(unrollPalletFromTank);
                      vCopy.historyTanks.forEach(unrollPalletFromTank);
                    }

                    let neededLiters = cQty;
                    for (let tIdx = 0; tIdx < vCopy.activeTanks.length; tIdx++) {
                      if (neededLiters <= 0) break;
                      const curTank = vCopy.activeTanks[tIdx];
                      const avail = Number(curTank.remainingVolume) || 0;
                      if (avail <= 0) continue;

                      const take = Math.min(avail, neededLiters);
                      curTank.remainingVolume = Number((avail - take).toFixed(2));
                      neededLiters = Number((neededLiters - take).toFixed(2));

                      const curTankCost = resolveItemOrLotCost({
                        itemId: comp.itemId,
                        lotNumber: curTank.lotNumber || (curTank.tankNumber ? `TANK-${curTank.tankNumber}` : ''),
                        tanks: liquidTanks,
                        transformations,
                        goodsReceipts,
                        itemsMaster,
                        liveStockMatrix,
                        intermediateRecipes,
                      }) || (Number(curTank.unitCost) > 0 && Number(curTank.unitCost) !== 5 ? Number(curTank.unitCost) : 0);
                      const tankAllocationEntry = {
                        tankId: curTank.tankId,
                        tankNumber: curTank.tankNumber,
                        lotNumber: curTank.lotNumber,
                        materialCode: comp.itemId,
                        consumedLiters: take,
                        unitCost: curTankCost,
                        totalCost: Number((take * curTankCost).toFixed(2)),
                        qaAcidity: curTank.qaAcidity || curTank.qaData?.concentration || 5.0,
                        qaData: curTank.qaData || (curTank.qaAcidity ? { concentration: curTank.qaAcidity, oxidation: curTank.oxidation || 'طبيعي / سليم', qaStatus: curTank.qaStatus || 'passed' } : null),
                        qaStatus: curTank.qaStatus || curTank.qaData?.qaStatus || 'passed',
                        oxidation: curTank.oxidation || curTank.qaData?.oxidation || 'طبيعي / سليم',
                        concentration: curTank.qaAcidity || curTank.qaData?.concentration || 5.0,
                        analyzedBy: curTank.qaData?.analyzedBy || curTank.pumpedBy || null,
                        analyzedAt: curTank.qaData?.analyzedAt || curTank.pumpFinishedAt || null,
                        labImage: curTank.qaData?.labImage || null,
                        notes: curTank.qaData?.notes || null,
                        rMaterialLots: Array.isArray(curTank.rMaterialLots) ? curTank.rMaterialLots : [],
                      };

                      allocatedTanksForComp.push(tankAllocationEntry);
                      if (!palletIntermediateTanks.some((x) => x.tankNumber === curTank.tankNumber)) {
                        palletIntermediateTanks.push(tankAllocationEntry);
                      }

                      if (!Array.isArray(curTank.consumedByPallets)) {
                        curTank.consumedByPallets = [];
                      }
                      curTank.consumedByPallets.push({
                        orderNumber: palletTargetOrder.orderNumber,
                        workOrderId: palletTargetOrder.id,
                        palletId: pId,
                        palletNumber: p.palletNumber,
                        consumedLiters: take,
                        timestamp: nowIso,
                        startTime: p.startTime || palletFormData.startTime,
                        endTime: p.endTime || palletFormData.endTime,
                        productionDate: pDate,
                      });

                      if (!Array.isArray(curTank.finishedWorkOrderIds)) {
                        curTank.finishedWorkOrderIds = [];
                      }
                      const ordNumStr = String(palletTargetOrder.orderNumber);
                      if (!curTank.finishedWorkOrderIds.includes(ordNumStr)) {
                        curTank.finishedWorkOrderIds.push(ordNumStr);
                      }
                    }

                    const depleted = vCopy.activeTanks.filter((t) => (Number(t.remainingVolume) || 0) <= 0);
                    vCopy.activeTanks = vCopy.activeTanks.filter((t) => (Number(t.remainingVolume) || 0) > 0);
                    depleted.forEach((dt) => {
                      vCopy.historyTanks.unshift({
                        ...dt,
                        depletedAt: nowIso,
                        status: 'depleted_in_production',
                      });
                    });

                    if (allocatedTanksForComp.length > 0) {
                      finalLotNumber = allocatedTanksForComp
                        .map((t) => (t.lotNumber && t.lotNumber.startsWith('TANK-')) ? t.lotNumber : (t.tankNumber ? `TANK-${t.tankNumber}` : t.lotNumber || `#${t.tankNumber}`))
                        .join(' + ');
                    }
                  }
                }
              }

              if (!finalLotNumber) {
                finalLotNumber =
                  palletTargetOrder?.componentSelections?.[comp.itemId]?.selectedLot ||
                  pickFifoDiscreteLot({
                    lotMap: liveStockMatrix?.lotMap,
                    itemId: comp.itemId,
                    variantCode: vCode,
                    warehouseId: factoryWhId,
                    matchWhFn: (whId) => matchWh(whId, factoryWarehouse),
                  });
              }

              const weightedTankCost = computeWeightedTankUnitCost(allocatedTanksForComp);
              const unitCost =
                weightedTankCost > 0
                  ? weightedTankCost
                  : resolveItemOrLotCost({
                      itemId: comp.itemId,
                      variantCode: vCode,
                      lotNumber: finalLotNumber,
                      warehouseId: factoryWhId,
                      liveStockMatrix,
                      itemsMaster,
                      goodsReceipts,
                      tanks: liquidTanks,
                      transformations,
                      intermediateRecipes,
                    });
              const totalCost = Number((cQty * unitCost).toFixed(2));

              return {
                itemId: comp.itemId,
                variantCode: vCode,
                code: vCode,
                nameAr: comp.materialNameAr || itmDoc?.nameAr || comp.itemId,
                nameEn: itmDoc?.nameEn || '',
                smallUnit: comp.unit || itmDoc?.smallUnit || 'عبوة',
                largeUnitName: itmDoc?.largeUnitName || 'كرتونة',
                packagingRatio: r,
                qtySmallUnits: cQty,
                qtyLargeUnits: Number((cQty / r).toFixed(2)),
                warehouseId: factoryWhId,
                lotNumber: finalLotNumber,
                unitCost,
                totalCost,
                intermediateLiquidTanks: allocatedTanksForComp.length > 0 ? allocatedTanksForComp : null,
                rMaterialLots: allocatedTanksForComp.length > 0 ? allocatedTanksForComp.flatMap((t) => t.rMaterialLots || []) : null,
              };
            });

            const palletTotalCost = Number(pConsumed.reduce((sum, c) => sum + (c.totalCost || 0), 0).toFixed(2));
            const costPerLarge = pQtyLarge > 0 ? Number((palletTotalCost / pQtyLarge).toFixed(2)) : 0;
            const costPerSmall = pQtySmall > 0 ? Number((palletTotalCost / pQtySmall).toFixed(4)) : 0;

            p.palletTotalCost = palletTotalCost;
            p.costPerLarge = costPerLarge;
            p.costPerSmall = costPerSmall;
            p.consumedComponents = pConsumed;
            p.intermediateLiquidTanks = palletIntermediateTanks;
            p.intermediateLiquidTanksDisplay = palletIntermediateTanks.map((t) => `#${t.tankNumber}`).join(' + ');

            targetPalletIdForServer = pId;
            targetTransformationDoc = {
              id: pTransId,
              palletId: pId,
              workOrderId: palletTargetOrder.id,
              orderNumber: palletTargetOrder.orderNumber,
              date: selectedPlanDate,
              time: timeFormatted,
              timestamp: nowIso,
              warehouseId: factoryWhId,
              itemCode: palletTargetOrder.finishedProductId,
              variantCode: palletTargetOrder.packagingOptionCode || palletTargetOrder.finishedProductId,
              itemNameAr: palletTargetOrder.productNameAr,
              producedQty: pQtyLarge,
              yieldUnit: palletTargetOrder.outputLargeUnit,
              totalCost: palletTotalCost,
              costPerLarge,
              costPerSmall,
              unitCost: costPerLarge,
              unitPrice: costPerLarge,
              consumedComponents: pConsumed,
              intermediateLiquidTanks: palletIntermediateTanks,
              intermediateLiquidTanksDisplay: palletIntermediateTanks.map((t) => `#${t.tankNumber}`).join(' + '),
              status: 'completed',
              registeredBy: currentUserName,
            };

            targetStagedPalletDoc = {
              id: pId,
              palletId: pId,
              palletNumber: p.palletNumber,
              workOrderId: palletTargetOrder.id,
              orderNumber: palletTargetOrder.orderNumber,
              finishedProductId: palletTargetOrder.finishedProductId,
              productCode: palletTargetOrder.productCode || palletTargetOrder.finishedProductId,
              productNameAr: palletTargetOrder.productNameAr,
              productNameEn: palletTargetOrder.productNameEn || '',
              packagingOptionSuffix: palletTargetOrder.packagingOptionSuffix || 'A',
              packagingOptionNameAr: palletTargetOrder.packagingOptionNameAr || '',
              packagingOptionCode: palletTargetOrder.packagingOptionCode || '',
              packagingRatio: ratio,
              outputLargeUnit: palletTargetOrder.outputLargeUnit || 'كرتونة',
              outputSmallUnit: palletTargetOrder.outputSmallUnit || 'عبوة',
              qtyLarge: p.qtyLarge,
              qtySmall: p.qtySmall,
              wrappingMachine: p.wrappingMachine || palletFormData.wrappingMachine || 'wrapping_1',
              startTime: p.startTime,
              endTime: p.endTime,
              batchStart: p.batchStart,
              batchEnd: p.batchEnd,
              batchRangeDisplay: p.batchRangeDisplay,
              status: p.stagingStatus || 'staged_on_floor',
              qcStatus: p.qcStatus || 'passed',
              palletTotalCost,
              costPerLarge,
              costPerSmall,
              consumedComponents: pConsumed,
              intermediateLiquidTanks: palletIntermediateTanks,
              intermediateLiquidTanksDisplay: palletIntermediateTanks.map((t) => `#${t.tankNumber}`).join(' + '),
              processId: palletTargetOrder.processId || palletTargetOrder.processCode || '',
              processNameAr: palletTargetOrder.processNameAr || '',
              processNameEn: palletTargetOrder.processNameEn || '',
              stepStaffing: Array.isArray(p.stepStaffing) && p.stepStaffing.length > 0
                ? p.stepStaffing
                : (palletFormData.stepStaffing || palletTargetOrder.stepStaffing || []),
              crew: Array.isArray(p.crew) && p.crew.length > 0
                ? p.crew
                : (palletFormData.crew || palletTargetOrder.crew || []),
              stagedAt: p.loggedAt || new Date().toISOString(),
              stagedBy: currentUserName,
              releasedAt: p.releasedAt || palletTargetOrder.releasedAt || palletTargetOrder.orderDate || palletTargetOrder.createdAt || new Date().toISOString(),
              productionDate: pDate,
              notes: p.notes || '',
              imageUrl: p.imageUrl || '',
              imageFile: effectiveProductImage,
            };
          }
        }
      }

      if (!isWaiting && targetTransformationDoc && targetStagedPalletDoc) {
        const registerPalletFn = httpsCallable(functions, 'inventoryRegisterWorkOrderPallet');
        await registerPalletFn({
          workOrderId: palletTargetOrder.id,
          palletId: targetPalletIdForServer,
          vesselPatches: vesselWorkingCopies,
          transformationDoc: targetTransformationDoc,
          stagedPalletDoc: targetStagedPalletDoc,
          updatedPallets,
          allowUpdate: editingPalletIndex !== null,
          oldPalletIdToClean,
          workOrderPatch: {
            ...workOrderBasePatch,
            ...(adminAuditEntry ? { auditEntry: adminAuditEntry } : {}),
          },
          currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
        });
      } else {
        const existingAudit = Array.isArray(palletTargetOrder.auditTrail) ? palletTargetOrder.auditTrail : [];
        const fallbackPayload = {
          ...workOrderBasePatch,
          pallets,
          ...(adminAuditEntry ? { auditTrail: [adminAuditEntry, ...existingAudit].slice(0, 40) } : {}),
          updatedAt: serverTimestamp(),
        };
        await executeFloorOps({
          actionLabel: 'work_order_pallet_fallback_save',
          primaryDocId: palletTargetOrder.id,
          ops: [
            { op: 'set', col: 'work_orders', id: palletTargetOrder.id, merge: true, data: fallbackPayload },
            { op: 'set', col: 'production_work_orders', id: palletTargetOrder.id, merge: true, data: { pallets, ...reworkOrderUpdates } },
          ],
          currentUser,
        });
      }

      setShowPalletModal(false);
      const wasAdmin = isAdminPalletAction;
      setIsAdminPalletAction(false);
      setAdminPalletReason('');

      const wasCompletedOrder = palletTargetOrder.status === 'completed' || Number(palletTargetOrder.completionPercentage || 0) >= 100;
      if (wasCompletedOrder && completionPct < 100) {
        setAdminOrderStatusPromptModal({
          open: true,
          order: palletTargetOrder,
          newCompletionPct: completionPct,
          onChoice: async (chosenStatus) => {
            await executeFloorOps({
              actionLabel: 'work_order_status_after_pallet_edit',
              primaryDocId: palletTargetOrder.id,
              ops: [
                { op: 'update', col: 'work_orders', id: palletTargetOrder.id, data: { status: chosenStatus } },
                { op: 'update', col: 'production_work_orders', id: palletTargetOrder.id, data: { status: chosenStatus } },
              ],
              currentUser,
            });
            setAdminOrderStatusPromptModal({ open: false, order: null, newCompletionPct: 0, onChoice: null });
            toast.success(
              isAr ? 'تم تحديث حالة أمر التشغيل وحفظ الباليتة بنجاح.' : 'Order status updated and pallet saved successfully.',
              isAr ? 'تم التحديث' : 'Updated'
            );
          },
        });
      } else {
        toast.success(
          isWaiting
            ? (isAr
                ? `تم حفظ الباليتة #${palletPayload.palletNumber} بحالة «بانتظار توفر الخامات» دون خصم مخزني.`
                : `Pallet #${palletPayload.palletNumber} saved as Waiting Materials (no stock deducted).`)
            : (isAr
                ? (wasAdmin ? 'تم اعتماد وحفظ التعديل الإداري للباليتة بنجاح.' : 'تم حفظ واعتماد جواز الباليتة بنجاح.')
                : 'Pallet passport saved successfully.'),
          isAr ? 'تم الحفظ' : 'Saved'
        );
      }
    } catch (err) {
      console.error('Error saving pallet passport:', err);
      toast.error(isAr ? 'حدث خطأ أثناء حفظ البالتة.' : 'Error saving pallet.');
    } finally {
      setIsSaving(false);
    }
  };

  // Delete Pallet and Instantly Reverse Consumed Raw Materials & Liquid Tanks
  const handleDeletePallet = async (order, palletIndex) => {
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? '🚫 أمر التشغيل هذا بتاريخ سابق ومقفل ضد الحذف (محصور بالمسؤول العام).' : 'This order is from a past date and is locked (General Admin only).', variant: 'warning' });
      return;
    }
    const pallet = (order.pallets || [])[palletIndex];
    if (!pallet) return;

    if (pallet.stagingStatus === 'transferred_to_fg' || pallet.status === 'transferred_to_fg') {
      showAlert({ message: isAr
          ? '🚫 لا يمكن حذف هذه الباليتة لأنها رُحّلت بالفعل إلى مستودع المنتجات التامة.'
          : 'Cannot delete pallet because it has already been transferred to Finished Goods warehouse.', variant: 'error' });
      return;
    }

    const confirmed = await showConfirm({
      title: isAr ? 'تأكيد حذف الباليتة' : 'Confirm Pallet Deletion',
      message: isAr
        ? `هل أنت متأكد من حذف الباليتة #${pallet.palletNumber} (${pallet.palletId || ''})؟\n\nسيتم إلغاء استهلاك الخامات فورياً وإعادتها لرصيد صالة الإنتاج وخزانات السوائل.`
        : `Are you sure you want to delete Pallet #${pallet.palletNumber}? Consumed materials and liquid storage will be reversed back immediately.`,
      confirmText: isAr ? 'حذف واسترجاع الخامات' : 'Delete & Reverse',
      cancelText: isAr ? 'إلغاء' : 'Cancel',
      variant: 'danger',
    });

    if (!confirmed) return;

    setIsSaving(true);
    try {
      const palletId = pallet.palletId || `PAL-${order.orderNumber}-P${String(pallet.palletNumber).padStart(2, '0')}`;
      const transId = `TRANS-PAL-${palletId}`;

      // 1. Fetch transformation doc if exists to discover exact intermediate allocations
      let transData = null;
      try {
        const transSnap = await getDoc(doc(db, 'production_transformations', transId));
        if (transSnap.exists()) {
          transData = transSnap.data();
        }
      } catch (err) {
        console.warn('Could not read transformation doc for reversal:', err);
      }

      // Collect all intermediate liquid tank allocations recorded on pallet or transformation doc
      const intermediateAllocations = [
        ...(Array.isArray(pallet.intermediateLiquidTanks) ? pallet.intermediateLiquidTanks : []),
        ...(Array.isArray(transData?.intermediateLiquidTanks) ? transData.intermediateLiquidTanks : []),
        ...((Array.isArray(transData?.consumedComponents) ? transData.consumedComponents : []).flatMap((c) =>
          Array.isArray(c.intermediateLiquidTanks) ? c.intermediateLiquidTanks : []
        )),
      ];

      // 2. Reverse intermediate liquid consumption back to floor_liquid_vessels
      try {
        const vesselsSnap = await getDocs(collection(db, 'floor_liquid_vessels'));
        for (const vDoc of vesselsSnap.docs) {
          const vData = vDoc.data();
          const vId = vDoc.id;
          let modified = false;

          let activeTanks = Array.isArray(vData.activeTanks) ? vData.activeTanks.map((t) => ({ ...t })) : [];
          let historyTanks = Array.isArray(vData.historyTanks) ? vData.historyTanks.map((t) => ({ ...t })) : [];

          const processTankReversal = (t) => {
            const consumedEntries = Array.isArray(t.consumedByPallets)
              ? t.consumedByPallets.filter(
                  (cp) =>
                    cp.palletId === palletId ||
                    (String(cp.workOrderId) === String(order.id) && Number(cp.palletNumber) === Number(pallet.palletNumber))
                )
              : [];

            let litersToRestore = consumedEntries.reduce((sum, cp) => sum + (Number(cp.consumedLiters) || 0), 0);

            if (litersToRestore <= 0 && intermediateAllocations.length > 0) {
              const tNumStr = String(t.tankNumber || '').replace('#', '').trim();
              const tIdStr = String(t.tankId || '').trim();
              const matchAlloc = intermediateAllocations.find((ia) => {
                const iaNum = String(ia.tankNumber || '').replace('#', '').trim();
                const iaId = String(ia.tankId || '').trim();
                return (tNumStr && iaNum && tNumStr === iaNum) || (tIdStr && iaId && tIdStr === iaId);
              });
              if (matchAlloc && Number(matchAlloc.consumedLiters) > 0) {
                litersToRestore = Number(matchAlloc.consumedLiters);
              }
            }

            if (litersToRestore > 0) {
              modified = true;
              const curRem = Number(t.remainingVolume) || 0;
              const initVol = Number(t.initialVolume || t.volume || t.transferQuantity || 1000);
              let newRem = Number((curRem + litersToRestore).toFixed(2));
              if (initVol > 0 && newRem > initVol) {
                newRem = initVol;
              }
              t.remainingVolume = newRem;

              // Remove pallet entry from consumedByPallets
              if (Array.isArray(t.consumedByPallets)) {
                t.consumedByPallets = t.consumedByPallets.filter(
                  (cp) =>
                    !(
                      cp.palletId === palletId ||
                      (String(cp.workOrderId) === String(order.id) && Number(cp.palletNumber) === Number(pallet.palletNumber))
                    )
                );
              }

              // Update finishedWorkOrderIds if no other pallet for this order
              if (Array.isArray(t.finishedWorkOrderIds)) {
                const stillInThisTank = (t.consumedByPallets || []).some(
                  (cp) => String(cp.orderNumber) === String(order.orderNumber) || String(cp.workOrderId) === String(order.id)
                );
                if (!stillInThisTank) {
                  t.finishedWorkOrderIds = t.finishedWorkOrderIds.filter(
                    (fId) => fId !== String(order.orderNumber) && fId !== String(order.id)
                  );
                }
              }

              return true;
            }
            return false;
          };

          // Process active tanks
          activeTanks.forEach(processTankReversal);

          // Process history tanks (revive depleted tanks if liters restored)
          const tanksToRevive = [];
          historyTanks = historyTanks.filter((ht) => {
            const wasRestored = processTankReversal(ht);
            if (wasRestored && (Number(ht.remainingVolume) || 0) > 0) {
              ht.status = 'active';
              delete ht.depletedAt;
              tanksToRevive.push(ht);
              return false; // remove from historyTanks
            }
            return true; // keep in historyTanks
          });

          if (tanksToRevive.length > 0) {
            modified = true;
            tanksToRevive.forEach((rt) => {
              if (
                !activeTanks.some(
                  (at) => (rt.tankId && at.tankId === rt.tankId) || (rt.tankNumber && String(at.tankNumber) === String(rt.tankNumber))
                )
              ) {
                activeTanks.push(rt);
              }
            });

            // Keep activeTanks sorted
            activeTanks.sort((a, b) => {
              if (a.pumpFinishedAt && b.pumpFinishedAt) {
                return a.pumpFinishedAt.localeCompare(b.pumpFinishedAt);
              }
              return Number(a.tankNumber || 0) - Number(b.tankNumber || 0);
            });
          }

          if (modified) {
            const updatedPoolVolume = activeTanks.reduce((s, tk) => s + (Number(tk.remainingVolume) || 0), 0);
            await executeFloorOps({
              actionLabel: 'pallet_delete_restore_vessel',
              primaryDocId: vId,
              ops: [
                {
                  op: 'set',
                  col: 'floor_liquid_vessels',
                  id: vId,
                  merge: true,
                  data: { ...vData, activeTanks, historyTanks, currentVolume: updatedPoolVolume },
                },
              ],
              currentUser,
            });
          }
        }
      } catch (vErr) {
        console.error('Error reversing floor liquid vessels:', vErr);
      }

      // 3-5. Delete pallet transformation & staged pallet, and update order.pallets atomically
      const updatedPallets = (order.pallets || []).filter((_, idx) => idx !== palletIndex);
      const ratio = Number(order.packagingRatio) || 12;
      const totalProducedSmall = updatedPallets.reduce((sum, p) => sum + (Number(p.qtySmall) || 0), 0);
      const totalProducedLarge = Number(
        updatedPallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0).toFixed(2)
      );
      const plannedLarge = Number(order.plannedQtyLarge) || (Number(order.plannedQtySmall || 0) / ratio) || 1;
      const completionPct = Math.min(100, Number(((totalProducedLarge / plannedLarge) * 100).toFixed(2)));
      const newOrderStatus = completionPct >= 100 ? 'completed' : (totalProducedLarge > 0 ? 'in_progress' : 'planned');

      await executeFloorOps({
        actionLabel: 'pallet_deleted_and_restored',
        primaryDocId: order.id,
        ops: [
          { op: 'delete', col: 'production_transformations', id: transId },
          { op: 'delete', col: 'staged_floor_pallets', id: palletId },
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: {
              pallets: updatedPallets,
              totalProducedQtySmall: totalProducedSmall,
              totalProducedQtyLarge: totalProducedLarge,
              completionPercentage: completionPct,
              status: newOrderStatus,
            },
          },
        ],
        currentUser,
      });

      toast.success(
        isAr ? 'تم حذف الباليتة واسترجاع خاماتها ورصيد السوائل بنجاح.' : 'Pallet deleted and all materials & liquid volume restored successfully.',
        isAr ? 'تم الحذف والاسترجاع' : 'Deleted & Restored'
      );
    } catch (err) {
      console.error('Error deleting pallet:', err);
      toast.error(isAr ? 'حدث خطأ أثناء حذف الباليتة.' : 'Error deleting pallet.');
    } finally {
      setIsSaving(false);
    }
  };

  // ----------------------------------------------------
  // WORK ORDER EXECUTION CONTROLS & DYNAMIC CREW LOGIC
  // ----------------------------------------------------
  // Deduplicated SOP Assigned Workers List & Count (names repeated across steps counted only once)
  const getOrderSopUniqueWorkers = (order) => {
    if (!order) return [];
    const steps = Array.isArray(order.stepStaffing) ? order.stepStaffing : [];
    const idToWorker = new Map();
    const nameToWorker = new Map();
    const uniqueWorkers = [];

    steps.forEach((s) => {
      (s.workers || []).forEach((w) => {
        if (!w) return;
        const rawName = typeof w === 'string' ? w : (w.workerName || w.name || '');
        const rawId = typeof w === 'object' ? (w.workerId || w.id || '') : '';
        const normName = rawName.trim().replace(/\s+/g, ' ').toLowerCase();
        const normId = rawId ? rawId.toString().trim() : '';

        if (!normName && !normId) return;

        // Check if already matched by ID or Name across any step
        const existingById = normId ? idToWorker.get(normId) : null;
        const existingByName = normName ? nameToWorker.get(normName) : null;
        const existing = existingById || existingByName;

        if (existing) {
          if (normId && !existing.id) {
            existing.id = normId;
            idToWorker.set(normId, existing);
          }
          if (normName && !existing.normName) {
            existing.normName = normName;
            existing.name = rawName;
            nameToWorker.set(normName, existing);
          }
          return;
        }

        const workerObj = {
          id: normId,
          name: rawName || normId,
          normName: normName,
          isManual: typeof w === 'object' ? !!w.isManual : false,
        };

        if (normId) idToWorker.set(normId, workerObj);
        if (normName) nameToWorker.set(normName, workerObj);
        uniqueWorkers.push(workerObj);
      });
    });

    return uniqueWorkers;
  };

  const getOrderSopUniqueCrewCount = (order) => {
    return getOrderSopUniqueWorkers(order).length;
  };

  const getOrderCrewCount = (order) => {
    if (!order) return 6;
    const sopCount = getOrderSopUniqueCrewCount(order);

    // If user explicitly customized the crew count using +/- buttons:
    if (order.hasCustomCrewCount && order.crewCount != null && Number(order.crewCount) > 0) {
      return Number(order.crewCount);
    }

    // Default to SOP unique count if SOP has assigned staff
    if (sopCount > 0) {
      return sopCount;
    }

    // If explicit crew count is recorded and not a default fallback
    if (order.crewCount != null && Number(order.crewCount) > 0) {
      return Number(order.crewCount);
    }

    if (Array.isArray(order.crew) && order.crew.length > 0) {
      return order.crew.length;
    }

    return 6;
  };

  const hasOrderTimeRecorded = (order) => {
    return Boolean(order.startTime || (order.segments && order.segments.length > 0));
  };

  const handleStartOrder = async (order, customTime) => {
    if (isOrderLocked(order)) {
      showAlert({ message: isAr ? 'أمر التشغيل مقفل ضد التعديل.' : 'This order is locked.', variant: 'warning' });
      return;
    }
    const effectiveTime = customTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const existingSegments = [...(order.segments || [])];
    const newSeg = {
      segmentId: `${order.id}-seg-${existingSegments.length + 1}`,
      date: selectedPlanDate,
      startTime: effectiveTime,
      endTime: '',
      durationMins: 0,
      netDurationMins: 0,
      status: 'Active',
      operator: currentUserName,
    };
    existingSegments.push(newSeg);

    try {
      await executeFloorOps({
        actionLabel: 'work_order_started',
        primaryDocId: order.id,
        ops: [
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: {
              status: 'in_progress',
              startTime: order.startTime || effectiveTime,
              activeSegmentId: newSeg.segmentId,
              crewCount: getOrderCrewCount(order),
              segments: existingSegments,
            },
          },
        ],
        currentUser,
      });
      setOrderActionTimes((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      toast.success(
        isAr ? `تم بدء تشغيل أمر #${order.orderNumber} في تمام (${effectiveTime})` : `Started order #${order.orderNumber} at (${effectiveTime})`,
        isAr ? 'بدء التشغيل' : 'Order Started'
      );
    } catch (err) {
      console.error('Error starting order:', err);
      toast.error(isAr ? 'حدث خطأ أثناء بدء التشغيل' : 'Error starting order');
    }
  };

  const handlePauseOrder = async (order, customTime) => {
    if (isOrderLocked(order)) return;
    const effectiveTime = customTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const segments = (order.segments || []).map((seg) => {
      if (seg.status === 'Active' || !seg.endTime) {
        const dur = calculateDuration(seg.startTime, effectiveTime);
        return {
          ...seg,
          endTime: effectiveTime,
          durationMins: dur,
          netDurationMins: dur,
          status: 'Completed',
        };
      }
      return seg;
    });

    try {
      await executeFloorOps({
        actionLabel: 'work_order_paused',
        primaryDocId: order.id,
        ops: [
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: { status: 'paused', activeSegmentId: null, segments },
          },
        ],
        currentUser,
      });
      setOrderActionTimes((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      toast.success(
        isAr ? `تم إيقاف أمر #${order.orderNumber} مؤقتاً في تمام (${effectiveTime})` : `Paused order #${order.orderNumber} at (${effectiveTime})`,
        isAr ? 'إيقاف مؤقت' : 'Order Paused'
      );
    } catch (err) {
      console.error('Error pausing order:', err);
      toast.error(isAr ? 'حدث خطأ أثناء الإيقاف المؤقت' : 'Error pausing order');
    }
  };

  const handleResumeOrder = async (order, customTime) => {
    if (isOrderLocked(order)) return;
    const effectiveTime = customTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const existingSegments = [...(order.segments || [])];
    const newSeg = {
      segmentId: `${order.id}-seg-${existingSegments.length + 1}`,
      date: selectedPlanDate,
      startTime: effectiveTime,
      endTime: '',
      durationMins: 0,
      netDurationMins: 0,
      status: 'Active',
      operator: currentUserName,
    };
    existingSegments.push(newSeg);

    try {
      await executeFloorOps({
        actionLabel: 'work_order_resumed',
        primaryDocId: order.id,
        ops: [
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: { status: 'in_progress', activeSegmentId: newSeg.segmentId, segments: existingSegments },
          },
        ],
        currentUser,
      });
      setOrderActionTimes((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      toast.success(
        isAr ? `تم استئناف أمر #${order.orderNumber} في تمام (${effectiveTime})` : `Resumed order #${order.orderNumber} at (${effectiveTime})`,
        isAr ? 'استئناف التشغيل' : 'Order Resumed'
      );
    } catch (err) {
      console.error('Error resuming order:', err);
      toast.error(isAr ? 'حدث خطأ أثناء استئناف التشغيل' : 'Error resuming order');
    }
  };

  const handleInitiateCompleteOrder = (order, customTime) => {
    if (isOrderLocked(order)) return;
    setCompletePromptModal({
      open: true,
      order,
      actionTime: customTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))),
    });
  };
  const handleOpenCompletePrompt = handleInitiateCompleteOrder;

  const handleConfirmCompleteWithoutPallet = async () => {
    const { order, actionTime } = completePromptModal;
    setCompletePromptModal({ open: false, order: null, actionTime: '' });
    if (order) {
      await handleCompleteOrder(order, actionTime, true);
    }
  };

  const handleConfirmCompleteWithFinalPallet = () => {
    const { order } = completePromptModal;
    setCompletePromptModal({ open: false, order: null, actionTime: '' });
    if (order) {
      handleOpenAddPallet(order);
    }
  };

  const handleCompleteOrder = async (order, customTime, skipConfirm = false) => {
    if (isOrderLocked(order)) return;
    const effectiveTime = customTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    if (!skipConfirm) {
      const confirmed = await showConfirm({
        title: isAr ? 'تأكيد إنهاء أمر التشغيل' : 'Confirm Order Completion',
        message: isAr
          ? `هل أنت متأكد من إنهاء تشغيل أمر #${order.orderNumber} في تمام الساعة (${effectiveTime})؟ سيتم إغلاق وقت التشغيل واعتماده كأمر مكتمل.`
          : `Are you sure you want to complete order #${order.orderNumber} at (${effectiveTime})?`,
        confirmText: isAr ? 'إنهاء التشغيل' : 'Complete',
        cancelText: isAr ? 'إلغاء' : 'Cancel',
        variant: 'primary',
      });
      if (!confirmed) return;
    }

    const segments = (order.segments || []).map((seg) => {
      if (seg.status === 'Active' || !seg.endTime) {
        const dur = calculateDuration(seg.startTime, effectiveTime);
        return {
          ...seg,
          endTime: effectiveTime,
          durationMins: dur,
          netDurationMins: dur,
          status: 'Completed',
        };
      }
      return seg;
    });

    try {
      await executeFloorOps({
        actionLabel: 'work_order_completed',
        primaryDocId: order.id,
        ops: [
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: { status: 'completed', activeSegmentId: null, endTime: effectiveTime, segments },
          },
        ],
        currentUser,
      });
      setOrderActionTimes((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
      toast.success(
        isAr ? `تم إنهاء أمر #${order.orderNumber} في تمام (${effectiveTime})` : `Completed order #${order.orderNumber} at (${effectiveTime})`,
        isAr ? 'اكتمال التشغيل' : 'Order Completed'
      );
    } catch (err) {
      console.error('Error completing order:', err);
      toast.error(isAr ? 'حدث خطأ أثناء إنهاء التشغيل' : 'Error completing order');
    }
  };

  const handleUpdateCrewCount = async (order, delta) => {
    if (isOrderLocked(order)) return;
    const sopCount = getOrderSopUniqueCrewCount(order);
    const currentCount = getOrderCrewCount(order);
    const newCount = Math.max(1, currentCount + delta);
    try {
      await executeFloorOps({
        actionLabel: 'work_order_crew_updated',
        primaryDocId: order.id,
        ops: [
          {
            op: 'update',
            col: 'work_orders',
            id: order.id,
            data: { crewCount: newCount, hasCustomCrewCount: sopCount > 0 ? (newCount !== sopCount) : true },
          },
        ],
        currentUser,
      });
    } catch (err) {
      console.error('Error updating crew count:', err);
    }
  };

  const handleResetCrewToSop = async (order) => {
    if (isOrderLocked(order)) return;
    const sopCount = getOrderSopUniqueCrewCount(order);
    if (sopCount <= 0) return;
    try {
      await executeFloorOps({
        actionLabel: 'work_order_crew_reset_sop',
        primaryDocId: order.id,
        ops: [
          { op: 'update', col: 'work_orders', id: order.id, data: { crewCount: sopCount, hasCustomCrewCount: false } },
        ],
        currentUser,
      });
      toast.success(isAr ? `تمت استعادة عدد طاقم الـ SOP المعتمد (${sopCount} عمال)` : `Reset crew count to SOP (${sopCount})`);
    } catch (err) {
      console.error('Error resetting crew count to SOP:', err);
    }
  };

  // Subtab 2 Break Shortcut Handlers
  const handleStartActiveBreakFromSubtab2 = async () => {
    const startTime = subtab2BreakTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    setIsSaving(true);
    try {
      const breakId = `BRK-${selectedPlanDate}-${Date.now().toString().slice(-4)}`;
      await executeFloorOps({
        actionLabel: 'production_break_started',
        primaryDocId: breakId,
        ops: [
          {
            op: 'set',
            col: 'production_breaks',
            id: breakId,
            isNew: true,
            merge: false,
            data: {
              id: breakId,
              date: selectedPlanDate,
              startTime,
              endTime: '',
              durationMins: 0,
              notes: subtab2BreakNotes.trim() || (isAr ? 'استراحة عامة للوردية' : 'Shift Break'),
              status: 'active',
              loggedBy: currentUserName,
            },
          },
        ],
        currentUser,
      });
      setSubtab2BreakTime('');
      setSubtab2BreakNotes('');
      toast.success(
        isAr ? `تم بدء استراحة الوردية في تمام الساعة ${startTime}` : `Shift break started at ${startTime}`,
        isAr ? 'استراحة الوردية' : 'Shift Break'
      );
    } catch (err) {
      console.error('Error starting break:', err);
      toast.error(isAr ? 'حدث خطأ أثناء تسجيل الاستراحة' : 'Error starting break');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEndActiveBreakFromSubtab2 = async () => {
    if (!activeShiftBreak) return;
    const endTime = subtab2BreakTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const dur = calculateDuration(activeShiftBreak.startTime, endTime);
    setIsSaving(true);
    try {
      await executeFloorOps({
        actionLabel: 'production_break_ended',
        primaryDocId: activeShiftBreak.id,
        ops: [
          {
            op: 'update',
            col: 'production_breaks',
            id: activeShiftBreak.id,
            data: { endTime, durationMins: dur, status: 'completed', endedBy: currentUserName },
          },
        ],
        currentUser,
      });
      setSubtab2BreakTime('');
      toast.success(
        isAr ? `تم إنهاء الاستراحة في تمام الساعة ${endTime} (المدة: ${dur} دقيقة)` : `Break ended at ${endTime} (${dur} mins)`,
        isAr ? 'انتهاء الاستراحة' : 'Break Ended'
      );
    } catch (err) {
      console.error('Error ending break:', err);
      toast.error(isAr ? 'حدث خطأ أثناء إنهاء الاستراحة' : 'Error ending break');
    } finally {
      setIsSaving(false);
    }
  };

  // ----------------------------------------------------
  // SUB-TAB 3: TIMELINE CANVAS & SHIFT SCORES
  // ----------------------------------------------------
  const activeShiftBreak = useMemo(() => {
    return globalBreaks.find(
      (b) => b.date === selectedPlanDate && b.status === 'active' && !b.endTime
    );
  }, [globalBreaks, selectedPlanDate]);

  const todayBreaks = useMemo(() => {
    return globalBreaks
      .filter((b) => b.date === selectedPlanDate && b.status !== 'cancelled')
      .map((b) => ({
        id: b.id,
        startTime: b.startTime,
        endTime: b.endTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))),
        durationMins: calculateDuration(b.startTime, b.endTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)))),
        notes: b.notes || '',
      }));
  }, [globalBreaks, selectedPlanDate]);

  const todayTimelineData = useMemo(() => {
    const segments = [];
    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));

    workOrders.forEach((order) => {
      (order.segments || []).forEach((seg, sIdx) => {
        if (seg.date === selectedPlanDate && seg.status !== 'Cancelled') {
          const sTime = seg.startTime;
          const eTime = seg.endTime || (seg.status === 'Active' ? nowTimeStr : sTime);
          const dur = calculateDuration(sTime, eTime);
          segments.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            productNameAr: order.productNameAr,
            segmentId: seg.segmentId || `${order.id}-${sIdx}`,
            startTime: sTime,
            endTime: eTime,
            isActive: seg.status === 'Active' || !seg.endTime,
            status: seg.status,
            durationMins: dur,
            netDurationMins: dur,
            crewCount: getOrderCrewCount(order),
          });
        }
      });
    });
    return segments;
  }, [workOrders, selectedPlanDate]);

  const shiftKpis = useMemo(() => {
    const shiftStart = 480; // 08:00
    const shiftEnd = 990;   // 16:30
    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const nowM = timeToMins(nowTimeStr);
    const isToday = selectedPlanDate === new Date().toISOString().split('T')[0];
    const latestEvalTime = isToday ? Math.min(shiftEnd, nowM) : shiftEnd;

    // 1440-minute occupancy timeline
    const occupiedTimeline = new Array(1440).fill(false);

    let actualFirstStart = 1440;
    let actualLastEnd = 0;
    let totalProdMins = 0;
    let totalBreakMins = 0;

    todayBreaks.forEach((b) => {
      const bDur = b.durationMins || 0;
      totalBreakMins += bDur;
      const sM = timeToMins(b.startTime);
      const eM = b.endTime ? timeToMins(b.endTime) : sM + bDur;
      const absEM = eM < sM ? eM + 1440 : eM;
      for (let m = sM; m < absEM; m++) {
        occupiedTimeline[m % 1440] = true;
      }
    });

    todayTimelineData.forEach((s) => {
      const sM = timeToMins(s.startTime);
      const eM = timeToMins(s.endTime);
      const absEM = eM < sM ? eM + 1440 : eM;
      if (sM < actualFirstStart) actualFirstStart = sM;
      if (eM > actualLastEnd) actualLastEnd = eM;

      for (let m = sM; m < absEM; m++) {
        occupiedTimeline[m % 1440] = true;
      }
      totalProdMins += (s.durationMins || 0);
    });

    // Detect waste gaps strictly between shiftStart and latestEvalTime
    const wasteGaps = [];
    if (!(isToday && nowM < shiftStart)) {
      let inGap = false;
      let gapStart = 0;
      for (let m = shiftStart; m <= latestEvalTime; m++) {
        if (!occupiedTimeline[m] && m !== latestEvalTime) {
          if (!inGap) {
            inGap = true;
            gapStart = m;
          }
        } else {
          if (inGap) {
            if (m - gapStart > 0) {
              wasteGaps.push({
                startMin: gapStart,
                endMin: m,
                startTime: minsToTime(gapStart),
                endTime: minsToTime(m),
                durationMins: m - gapStart,
              });
            }
            inGap = false;
          }
        }
      }
    }

    const totalWasteMins = wasteGaps.reduce((acc, g) => acc + g.durationMins, 0);

    const displayStart = actualFirstStart === 1440 ? 480 : actualFirstStart;
    const displayEnd = actualLastEnd === 0 ? 990 : actualLastEnd;
    const overtimeMins = Math.max(0, displayEnd - shiftEnd);

    const timeEfficiencyPct = (totalProdMins + totalWasteMins) > 0
      ? Number(((totalProdMins / (totalProdMins + totalWasteMins)) * 100).toFixed(1))
      : 100;

    return {
      shiftStartDisplay: minsToTime(displayStart),
      shiftEndDisplay: minsToTime(displayEnd),
      totalProdMins,
      totalBreakMins,
      totalWasteMins,
      overtimeMins,
      timeEfficiencyPct,
      wasteGaps,
    };
  }, [todayBreaks, todayTimelineData, selectedPlanDate]);

  // Submit Global Break
  const handleSaveGlobalBreak = async (e) => {
    e.preventDefault();
    if (!breakFormData.startTime) return;

    setIsSaving(true);
    try {
      const breakId = `BRK-${selectedPlanDate}-${Date.now().toString().slice(-4)}`;
      const dur = breakFormData.endTime ? calculateDuration(breakFormData.startTime, breakFormData.endTime) : 0;

      await executeFloorOps({
        actionLabel: 'production_break_logged',
        primaryDocId: breakId,
        ops: [
          {
            op: 'set',
            col: 'production_breaks',
            id: breakId,
            isNew: true,
            merge: false,
            data: {
              id: breakId,
              date: selectedPlanDate,
              startTime: breakFormData.startTime,
              endTime: breakFormData.endTime || '',
              durationMins: dur,
              notes: breakFormData.notes.trim() || (isAr ? 'استراحة عامة للوردية' : 'Shift Break'),
              status: breakFormData.endTime ? 'completed' : 'active',
              loggedBy: currentUserName,
            },
          },
        ],
        currentUser,
      });

      setShowBreakModal(false);
      setBreakFormData({ startTime: '', endTime: '', notes: '' });
    } catch (err) {
      console.error('Error logging break:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Filtered & Sequence-Sorted Orders for Plan View
  const filteredPlanOrders = useMemo(() => {
    const list = workOrders.filter((order) => {
      const matchDate = !selectedPlanDate || order.planDate === selectedPlanDate;
      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        order.orderNumber?.toLowerCase().includes(q) ||
        order.productNameAr?.includes(q) ||
        order.productNameEn?.toLowerCase().includes(q) ||
        order.finishedProductId?.toLowerCase().includes(q);

      const matchStatus = statusFilter === 'all' || order.status === statusFilter;
      const matchProduct = productFilter === 'all' || order.finishedProductId === productFilter;
      const matchPriority = priorityFilter === 'all' || order.priority === priorityFilter;

      return matchDate && matchSearch && matchStatus && matchProduct && matchPriority;
    });

    list.sort((a, b) => {
      const rankA = Number(a.importanceRank) || 0;
      const rankB = Number(b.importanceRank) || 0;
      if (rankA !== rankB) return rankA - rankB;
      return (a.orderNumber || '').localeCompare(b.orderNumber || '');
    });

    return list;
  }, [workOrders, selectedPlanDate, searchTerm, statusFilter, productFilter, priorityFilter]);

  // Subtab 2 Specific Hierarchy: Running ('in_progress') first -> Ready / Paused -> Completed last (each tier ordered by plan sequence)
  const sortedSubtab2Orders = useMemo(() => {
    return [...filteredPlanOrders].sort((a, b) => {
      const getStatusTier = (ord) => {
        if (ord.status === 'in_progress') return 0;
        if (ord.status === 'completed') return 2;
        return 1;
      };
      const tierA = getStatusTier(a);
      const tierB = getStatusTier(b);
      if (tierA !== tierB) return tierA - tierB;

      const rankA = Number(a.importanceRank) || 9999;
      const rankB = Number(b.importanceRank) || 9999;
      if (rankA !== rankB) return rankA - rankB;

      return (a.orderNumber || '').localeCompare(b.orderNumber || '');
    });
  }, [filteredPlanOrders]);

  // Today Pallet Checkpoints for the Live Timeline
  const todayPalletCheckpoints = useMemo(() => {
    const pins = [];
    filteredPlanOrders.forEach((order) => {
      (order.pallets || []).forEach((pallet, pIdx) => {
        if (pallet.endTime) {
          pins.push({
            pallet,
            order,
            pIdx,
            wrappingMachine: pallet.wrappingMachine || 'wrapping_1',
            palletNumber: pallet.palletNumber || pIdx + 1,
            time: pallet.endTime,
            timeMins: timeToMins(pallet.endTime),
            qtyLarge: pallet.qtyLarge,
            productNameAr: order.productNameAr,
          });
        }
      });
    });
    return pins.sort((a, b) => a.timeMins - b.timeMins);
  }, [filteredPlanOrders]);

  // Days difference utility
  const getDaysDiff = (dateStr1, dateStr2) => {
    if (!dateStr1 || !dateStr2) return 0;
    const d1 = new Date(dateStr1 + 'T00:00:00');
    const d2 = new Date(dateStr2 + 'T00:00:00');
    return Math.round((d1 - d2) / (1000 * 60 * 60 * 24));
  };

  // Shift Closure Record & Effective Present Era Date
  const todayShiftRecord = useMemo(() => {
    return productionShifts.find(
      (s) => (s.id === `SHIFT-${todayCalendarDateStr}` || s.date === todayCalendarDateStr) && s.status === 'ended'
    );
  }, [productionShifts, todayCalendarDateStr]);

  const isTodayShiftEnded = Boolean(todayShiftRecord);

  // Next work order date (if today's shift has ended)
  const nextWorkOrderDate = useMemo(() => {
    const futureActiveOrders = workOrders.filter(
      (o) => o.planDate > todayCalendarDateStr && o.status !== 'cancelled'
    );
    const uniqueDates = Array.from(new Set(futureActiveOrders.map((o) => o.planDate))).sort();
    return uniqueDates.length > 0 ? uniqueDates[0] : null;
  }, [workOrders, todayCalendarDateStr]);

  const effectivePresentDate = useMemo(() => {
    if (isTodayShiftEnded && nextWorkOrderDate) {
      return nextWorkOrderDate;
    }
    return todayCalendarDateStr;
  }, [isTodayShiftEnded, nextWorkOrderDate, todayCalendarDateStr]);

  // Global Sequence Counts by Date (for duplicate sequence detection in any era)
  const sequenceCountsByDate = useMemo(() => {
    const counts = {};
    workOrders
      .filter((o) => o.status !== 'cancelled')
      .forEach((o) => {
        const key = `${o.planDate}_${Number(o.importanceRank) || 1}`;
        counts[key] = (counts[key] || 0) + 1;
      });
    return counts;
  }, [workOrders]);

  // Subtab 1: Multi-Era Categorization & Sub-Grouping
  const eraGroupedOrders = useMemo(() => {
    const filtered = workOrders.filter((order) => {
      if (order.status === 'cancelled') return false;
      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        order.orderNumber?.toLowerCase().includes(q) ||
        order.productNameAr?.includes(q) ||
        order.productNameEn?.toLowerCase().includes(q) ||
        order.finishedProductId?.toLowerCase().includes(q);

      const matchStatus = statusFilter === 'all' || order.status === statusFilter;
      const matchProduct = productFilter === 'all' || order.finishedProductId === productFilter;
      const matchPriority = priorityFilter === 'all' || order.priority === priorityFilter;

      const matchDateFrom = !filterDateFrom || (order.planDate && order.planDate >= filterDateFrom);
      const matchDateTo = !filterDateTo || (order.planDate && order.planDate <= filterDateTo);

      return matchSearch && matchStatus && matchProduct && matchPriority && matchDateFrom && matchDateTo;
    });

    const sortWithinGroup = (list) => {
      return [...list].sort((a, b) => {
        const rankA = Number(a.importanceRank) || 0;
        const rankB = Number(b.importanceRank) || 0;
        if (rankA !== rankB) return rankA - rankB;
        return (a.orderNumber || '').localeCompare(b.orderNumber || '');
      });
    };

    // 1. PRESENT
    const presentOrders = sortWithinGroup(filtered.filter((o) => o.planDate === effectivePresentDate));

    // 2. FUTURE (o.planDate > effectivePresentDate)
    const allFutureOrders = filtered
      .filter((o) => o.planDate > effectivePresentDate)
      .sort((a, b) => a.planDate.localeCompare(b.planDate));

    const futureDates = Array.from(new Set(allFutureOrders.map((o) => o.planDate))).sort();
    const nearestFutureDate = futureDates.length > 0 ? futureDates[0] : null;

    const futureNearest = sortWithinGroup(allFutureOrders.filter((o) => o.planDate === nearestFutureDate));
    const futureWeek = sortWithinGroup(
      allFutureOrders.filter((o) => o.planDate !== nearestFutureDate && getDaysDiff(o.planDate, effectivePresentDate) <= 7)
    );
    const futureBeyond = sortWithinGroup(
      allFutureOrders.filter((o) => getDaysDiff(o.planDate, effectivePresentDate) > 7)
    );

    // 3. PAST (o.planDate < effectivePresentDate)
    const allPastOrders = filtered
      .filter((o) => o.planDate < effectivePresentDate)
      .sort((a, b) => b.planDate.localeCompare(a.planDate));

    const pastDates = Array.from(new Set(allPastOrders.map((o) => o.planDate))).sort((a, b) => b.localeCompare(a));
    const nearestPastDate = pastDates.length > 0 ? pastDates[0] : null;

    const pastNearest = sortWithinGroup(allPastOrders.filter((o) => o.planDate === nearestPastDate));
    const pastWeek = sortWithinGroup(
      allPastOrders.filter((o) => o.planDate !== nearestPastDate && getDaysDiff(effectivePresentDate, o.planDate) <= 7)
    );
    const pastBeyond = sortWithinGroup(
      allPastOrders.filter((o) => getDaysDiff(effectivePresentDate, o.planDate) > 7)
    );

    return {
      present: presentOrders,
      future: {
        all: allFutureOrders,
        nearestDate: nearestFutureDate,
        nearest: futureNearest,
        week: futureWeek,
        beyond: futureBeyond,
      },
      past: {
        all: allPastOrders,
        nearestDate: nearestPastDate,
        nearest: pastNearest,
        week: pastWeek,
        beyond: pastBeyond,
      },
      totalCount: filtered.length,
    };
  }, [workOrders, effectivePresentDate, searchTerm, statusFilter, productFilter, priorityFilter, filterDateFrom, filterDateTo]);

  // Count of scheduled orders for active present shift (Today or Next Working Day)
  const presentOrdersCount = useMemo(() => {
    return workOrders.filter(
      (o) => o.planDate === effectivePresentDate && o.status !== 'cancelled'
    ).length;
  }, [workOrders, effectivePresentDate]);

  // Unique finished products list for filter dropdown
  const availableFilterProducts = useMemo(() => {
    const pMap = new Map();
    (finishedProducts || []).forEach((p) => {
      const pid = p.id || p.code;
      if (pid && !pMap.has(pid)) {
        pMap.set(pid, {
          id: pid,
          nameAr: p.nameAr || p.name || pid,
          nameEn: p.nameEn || p.name || pid,
        });
      }
    });
    workOrders.forEach((o) => {
      if (o.finishedProductId && !pMap.has(o.finishedProductId)) {
        pMap.set(o.finishedProductId, {
          id: o.finishedProductId,
          nameAr: o.productNameAr || o.finishedProductId,
          nameEn: o.productNameEn || o.finishedProductId,
        });
      }
    });
    return Array.from(pMap.values());
  }, [finishedProducts, workOrders]);

  // Pallet Shrink Machine Resolver: ensures factory default (م ١) is used when unspecified, or correct machine mapping
  const resolvePalletShrinkMachine = (pallet, order) => {
    let val = pallet?.wrappingMachine || pallet?.shrinkMachine;
    if (!val && order && Array.isArray(order.pallets)) {
      const pId = pallet?.palletId || pallet?.id;
      const match = order.pallets.find((op) => (op.palletId || op.id) === pId || op.palletNumber === pallet?.palletNumber);
      if (match) {
        val = match.wrappingMachine || match.shrinkMachine;
      }
    }
    if (!val && order?.wrappingMachine) {
      val = order.wrappingMachine;
    }
    const s = String(val || '').trim().toLowerCase();
    if (s === 'no_shrink' || s === 'none' || s === 'بدون' || s === 'بدون شرنك' || s === 'حر') {
      return '-';
    }
    if (s === 'wrapping_2' || s === '2' || s === 'م2' || s === 'م ٢' || s === 'machine_2') {
      return 'م ٢';
    }
    if (s === 'wrapping_1' || s === '1' || s === 'م1' || s === 'م ١' || s === 'machine_1') {
      return 'م ١';
    }
    // Default to Line 1 (م ١) for undefined/unspecified shrink machine
    return 'م ١';
  };

  // Pallet Packaging Option Resolver: determines if product has multiple options and extracts clean display name
  const resolvePalletPackagingOptionInfo = (pallet, order) => {
    const prodId = order?.finishedProductId || pallet?.finishedProductId;
    const prodCode = order?.productCode || pallet?.productCode;
    const prod = finishedProducts.find((fp) => fp.id === prodId || fp.code === prodCode || fp.id === prodCode);
    const hasMultiplePackaging = hasMultiplePackingOptions(prod);
    const suffix = pallet?.packagingOptionSuffix || order?.packagingOptionSuffix || 'A';
    const opt = (prod?.packagingOptions || []).find((o) => o.suffix === suffix || o.code === suffix);
    const displayName = hasMultiplePackaging
      ? resolveDisplayPackingOptionLabel({
          product: prod,
          suffix,
          code: opt?.optionCode,
          rawNameAr: opt?.nameAr || pallet?.packagingOptionNameAr || order?.packagingOptionNameAr,
          isAr: true,
          stripPrefix: true,
        })
      : '';

    return {
      hasMultiplePackaging: Boolean(hasMultiplePackaging && displayName),
      suffix,
      displayName,
    };
  };

  const buildPalletPassportUrl = (palletId) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
    return `${origin}${pathname}#fg_inward?palletId=${encodeURIComponent(palletId)}`;
  };

  // Pallet Thermal Sticker Printing Handlers
  const handleOpenPalletSticker = async (arg1, arg2, pIdx) => {
    if (!canPrintPalletThermal) {
      toast.error(isAr ? 'ليس لديك صلاحية لطباعة استيكرات الباليتات.' : 'You do not have permission to print pallet labels.');
      return;
    }
    try {
      const isFirstPallet = arg1 && (arg1.palletId || arg1.palletNumber !== undefined || (arg1.qtyLarge !== undefined && !arg1.plannedOutputQtyLarge));
      const pallet = isFirstPallet ? arg1 : arg2;
      let order = isFirstPallet ? arg2 : arg1;
      if (!order && pallet) {
        order = workOrders.find((o) => o.id === pallet.workOrderId || String(o.orderNumber) === String(pallet.orderNumber));
      }
      if (!pallet) return;

      const printCount = Number(pallet.printCount || 0);
      const copyLabel = printCount >= 1
        ? (isAr ? `نسخة ${printCount + 1}` : `Copy ${printCount + 1}`)
        : (isAr ? 'أصل' : 'Original');

      const palletId = pallet.palletId || pallet.id || (order?.orderNumber ? `PAL-${order.orderNumber}-P${String(pallet.palletNumber || 1).padStart(2, '0')}` : `PAL-${pallet.palletNumber || 1}`);
      const passportUrl = buildPalletPassportUrl(palletId);
      const qrDataUrl = await generateQRCodeDataURL(passportUrl, { width: 400, errorCorrectionLevel: 'L', margin: 1 });

      setActivePreviewQr(qrDataUrl);
      setPalletThermalModal({
        items: [{
          order,
          pallet,
          pIdx,
          copyLabel,
          palletId,
          passportUrl,
          qrDataUrl,
        }],
        activePreviewIndex: 0,
      });
    } catch (err) {
      console.error('Error preparing pallet sticker:', err);
      toast.error(isAr ? 'فشل تجهيز ملصق الباليت.' : 'Failed to prepare pallet label.');
    }
  };

  const handleOpenBatchPrintStickers = async (palletsList) => {
    if (!palletsList || palletsList.length === 0) return;
    if (!canPrintPalletThermal) {
      toast.error(isAr ? 'ليس لديك صلاحية لطباعة استيكرات الباليتات.' : 'You do not have permission to print pallet labels.');
      return;
    }
    try {
      const items = await Promise.all(
        palletsList.map(async (p, pIdx) => {
          const printCount = Number(p.printCount || 0);
          const copyLabel = printCount >= 1
            ? (isAr ? `نسخة ${printCount + 1}` : `Copy ${printCount + 1}`)
            : (isAr ? 'أصل' : 'Original');
          const linkedOrder = workOrders.find((o) => o.id === p.workOrderId || String(o.orderNumber) === String(p.orderNumber));
          const palletId = p.palletId || p.id || (linkedOrder?.orderNumber ? `PAL-${linkedOrder.orderNumber}-P${String(p.palletNumber || (pIdx + 1)).padStart(2, '0')}` : `PAL-${p.palletNumber || (pIdx + 1)}`);
          const passportUrl = buildPalletPassportUrl(palletId);
          const qrDataUrl = await generateQRCodeDataURL(passportUrl, { width: 400, errorCorrectionLevel: 'L', margin: 1 });
          return {
            pallet: p,
            order: linkedOrder,
            pIdx,
            copyLabel,
            palletId,
            passportUrl,
            qrDataUrl,
          };
        })
      );
      if (items[0]?.qrDataUrl) {
        setActivePreviewQr(items[0].qrDataUrl);
      }
      setPalletThermalModal({
        items,
        activePreviewIndex: 0,
      });
    } catch (err) {
      console.error('Error batch preparing pallet stickers:', err);
      toast.error(isAr ? 'فشل إعداد ملصقات الباليتات للطباعة الجماعية.' : 'Failed to prepare batch pallet labels.');
    }
  };

  // Sync active preview QR code when activePreviewIndex changes
  useEffect(() => {
    if (!palletThermalModal || !palletThermalModal.items || palletThermalModal.items.length === 0) {
      setActivePreviewQr('');
      return;
    }
    const currentItem = palletThermalModal.items[palletThermalModal.activePreviewIndex || 0];
    if (currentItem?.qrDataUrl) {
      setActivePreviewQr(currentItem.qrDataUrl);
      return;
    }
    if (currentItem) {
      const p = currentItem.pallet || {};
      const o = currentItem.order || {};
      const palletId = currentItem.palletId || p.palletId || p.id || (o?.orderNumber ? `PAL-${o.orderNumber}-P${String(p.palletNumber || 1).padStart(2, '0')}` : `PAL-${p.palletNumber || 1}`);
      const passportUrl = buildPalletPassportUrl(palletId);
      generateQRCodeDataURL(passportUrl, { width: 400, errorCorrectionLevel: 'L', margin: 1 }).then((url) => {
        if (url) setActivePreviewQr(url);
      });
    }
  }, [palletThermalModal?.activePreviewIndex, palletThermalModal]);

  const handleApplyPalletPreset = (presetId) => {
    const preset = PALLET_THERMAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setPalletThermalConfig((prev) => ({
      ...prev,
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      orientation: preset.orientation,
      gapMm: preset.gapMm,
      preset: preset.id,
    }));
  };

  const handlePalletOrientationChange = (newOrientation) => {
    setPalletThermalConfig((prev) => {
      let newWidth = prev.widthMm;
      let newHeight = prev.heightMm;
      if (newOrientation === 'portrait' && newWidth > newHeight) {
        newWidth = prev.heightMm;
        newHeight = prev.widthMm;
      } else if (newOrientation === 'landscape' && newWidth < newHeight) {
        newWidth = prev.heightMm;
        newHeight = prev.widthMm;
      }
      return {
        ...prev,
        orientation: newOrientation,
        widthMm: newWidth,
        heightMm: newHeight,
        preset: 'custom',
      };
    });
  };

  const handleSavePalletThermalConfig = () => {
    saveStoredPalletThermalConfig(palletThermalConfig);
    toast.success(isAr ? 'تم حفظ إعدادات رول الباليت كافتراضي للمحطة بنجاح!' : 'Pallet thermal settings saved as default!');
  };

  /**
   * Unified Pallet Print Status Resolver
   * Accurately synchronizes print state between Subtab 3 (Floor Staging) and Subtab 4 (Analytics)
   */
  const resolvePalletPrintStatus = (pallet, order, stagedPalletsList = stagedFloorPallets) => {
    if (!pallet) return { isPrinted: false, printCount: 0 };
    const palletId =
      pallet.palletId ||
      pallet.id ||
      (order?.orderNumber ? `PAL-${order.orderNumber}-P${String(pallet.palletNumber || 1).padStart(2, '0')}` : null);
    const palletNum = pallet.palletNumber !== undefined ? Number(pallet.palletNumber) : null;

    // 1. Direct flags on the passed pallet object
    const directPrinted = Boolean(pallet.isPrinted || Number(pallet.printCount) > 0);
    const directCount = Number(pallet.printCount) || 0;

    // 2. Matching staged pallet document
    const staged = Array.isArray(stagedPalletsList)
      ? stagedPalletsList.find((sp) =>
          (palletId && (sp.id === palletId || sp.palletId === palletId)) ||
          (pallet.id && sp.id === pallet.id) ||
          (order?.id && sp.workOrderId === order.id && palletNum !== null && Number(sp.palletNumber) === palletNum) ||
          (order?.orderNumber && sp.workOrderNumber === order.orderNumber && palletNum !== null && Number(sp.palletNumber) === palletNum)
        )
      : null;
    const stagedPrinted = Boolean(staged?.isPrinted || Number(staged?.printCount) > 0);
    const stagedCount = Number(staged?.printCount) || 0;

    // 3. Matching pallet in order.pallets
    const orderPallets = Array.isArray(order?.pallets) ? order.pallets : [];
    const matchedOrderPallet = orderPallets.find((lp) =>
      (palletId && (lp.palletId === palletId || lp.id === palletId)) ||
      (palletNum !== null && Number(lp.palletNumber) === palletNum)
    );
    const orderPrinted = Boolean(matchedOrderPallet?.isPrinted || Number(matchedOrderPallet?.printCount) > 0);
    const orderCount = Number(matchedOrderPallet?.printCount) || 0;

    const isPrinted = directPrinted || stagedPrinted || orderPrinted;
    const printCount = Math.max(directCount, stagedCount, orderCount) || (isPrinted ? 1 : 0);

    return { isPrinted, printCount, stagedMatch: staged, orderMatch: matchedOrderPallet };
  };

  const handleTogglePalletPrinted = async (pallet, order) => {
    try {
      const { isPrinted: isCurrentlyPrinted } = resolvePalletPrintStatus(pallet, order, stagedFloorPallets);
      const palletId = pallet.palletId || pallet.id || (order?.orderNumber ? `PAL-${order.orderNumber}-P${String(pallet.palletNumber || 1).padStart(2, '0')}` : `PAL-${pallet.palletNumber || 1}`);

      if (!isCurrentlyPrinted) {
        await markPalletsAsPrintedInDb([{ pallet, order, palletId }], { currentUserId, currentUserName });
        toast.success(isAr ? 'تم تأكيد طباعة الاستيكر بنجاح.' : 'Pallet marked as printed.');
      } else {
        const clearOps = [
          { op: 'set', col: 'staged_floor_pallets', id: palletId, merge: true, data: { isPrinted: false, printCount: 0 } },
        ];
        if (pallet.id && pallet.id !== palletId) {
          clearOps.push({ op: 'set', col: 'staged_floor_pallets', id: pallet.id, merge: true, data: { isPrinted: false, printCount: 0 } });
        }
        if (order?.id) {
          for (const col of ['work_orders', 'production_work_orders']) {
            try {
              const orderRef = doc(db, col, order.id);
              const orderSnap = await getDoc(orderRef);
              if (orderSnap.exists() && Array.isArray(orderSnap.data().pallets)) {
                const updatedPallets = orderSnap.data().pallets.map((pl) => {
                  if (pl.palletId === palletId || (pallet.palletNumber !== undefined && Number(pl.palletNumber) === Number(pallet.palletNumber))) {
                    return { ...pl, isPrinted: false, printCount: 0 };
                  }
                  return pl;
                });
                clearOps.push({ op: 'update', col, id: order.id, data: { pallets: updatedPallets } });
              }
            } catch (_) {}
          }
        }
        await executeFloorOps({
          actionLabel: 'pallet_print_status_cleared',
          primaryDocId: palletId,
          ops: clearOps,
          currentUser,
        });
        toast.success(isAr ? 'تم إلغاء حالة الطباعة.' : 'Print status cleared.');
      }
    } catch (err) {
      console.error('Error toggling pallet print status:', err);
      toast.error(isAr ? 'حدث خطأ أثناء تعديل حالة الطباعة.' : 'Error updating print status.');
    }
  };

  // End Shift Handlers
  const handleOpenEndShiftModal = () => {
    if (!canCloseShift) {
      toast.error(isAr ? 'ليس لديك صلاحية لإنهاء الوردية وتوثيق الإغلاق اليومي.' : 'You do not have permission to end shift.');
      return;
    }
    setEndShiftStep(1);
    setEndShiftBreakEndTime(minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))));
    setEndShiftNotes('');
    setShowEndShiftModal(true);
  };

  const handleCloseEndShiftBreak = async (breakItem) => {
    if (!endShiftBreakEndTime) {
      showAlert({ message: isAr ? 'يرجى تحديد وقت نهاية الاستراحة أولاً.' : 'Please specify break end time first.', variant: 'warning' });
      return;
    }
    const sM = timeToMins(breakItem.startTime);
    const eM = timeToMins(endShiftBreakEndTime);
    if (eM <= sM) {
      showAlert({ message: isAr ? 'وقت نهاية الاستراحة يجب أن يكون بعد وقت البدء.' : 'Break end time must be after start time.', variant: 'warning' });
      return;
    }

    try {
      setIsSaving(true);
      const dur = calculateDuration(breakItem.startTime, endShiftBreakEndTime);
      await executeFloorOps({
        actionLabel: 'production_break_closed_end_shift',
        primaryDocId: breakItem.id,
        ops: [
          {
            op: 'update',
            col: 'production_breaks',
            id: breakItem.id,
            data: { endTime: endShiftBreakEndTime, durationMins: dur, status: 'completed' },
          },
        ],
        currentUser,
      });
      toast.success(isAr ? 'تم إغلاق وقت الاستراحة بنجاح.' : 'Break closed successfully.');
    } catch (err) {
      console.error('Error closing break during end shift:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmEndShift = async () => {
    try {
      setIsSealingShift(true);
      const shiftDocId = `SHIFT-${todayCalendarDateStr}`;

      let totalCartons = 0;
      let totalPallets = 0;
      const productsMap = new Map();

      workOrders
        .filter((o) => o.planDate === todayCalendarDateStr && o.status !== 'cancelled')
        .forEach((o) => {
          const finished = Number(o.finishedQtyLarge || 0);
          totalCartons += finished;
          const palletsCount = Array.isArray(o.pallets) ? o.pallets.filter((p) => p.endTime).length : 0;
          totalPallets += palletsCount;

          const existing = productsMap.get(o.finishedProductId) || {
            productId: o.finishedProductId,
            productNameAr: o.productNameAr,
            productNameEn: o.productNameEn,
            totalCartons: 0,
            totalPallets: 0,
          };
          existing.totalCartons += finished;
          existing.totalPallets += palletsCount;
          productsMap.set(o.finishedProductId, existing);
        });

      await executeFloorOps({
        actionLabel: 'production_shift_sealed',
        primaryDocId: shiftDocId,
        ops: [
          {
            op: 'set',
            col: 'production_shifts',
            id: shiftDocId,
            isNew: true,
            merge: false,
            data: {
              id: shiftDocId,
              date: todayCalendarDateStr,
              status: 'ended',
              endedAt: new Date().toISOString(),
              endedBy: { id: currentUserId, name: currentUserName },
              notes: endShiftNotes || '',
              summary: {
                totalCartons,
                totalPallets,
                products: Array.from(productsMap.values()),
                totalProdMins: shiftKpis.totalProdMins,
                totalBreakMins: shiftKpis.totalBreakMins,
                totalWasteMins: shiftKpis.totalWasteMins,
                overtimeMins: shiftKpis.overtimeMins,
                timeEfficiencyPct: shiftKpis.timeEfficiencyPct,
                shiftStart: shiftKpis.shiftStartDisplay,
                shiftEnd: shiftKpis.shiftEndDisplay,
              },
            },
          },
        ],
        currentUser,
      });

      setShowEndShiftModal(false);
      toast.success(
        isAr
          ? 'تم إنهاء وردية اليوم بنجاح وتقدم تاريخ الحاضر ليوم العمل القادم.'
          : 'Today\'s shift sealed successfully. Present era advanced to next work order date.'
      );
    } catch (err) {
      console.error('Error sealing shift:', err);
      toast.error(isAr ? 'فشل إنهاء الوردية.' : 'Failed to seal shift.');
    } finally {
      setIsSealingShift(false);
    }
  };

  const handleReopenTodayShift = async () => {
    const confirmed = await showConfirm({
      title: isAr ? 'إعادة فتح وردية اليوم' : 'Reopen Today Shift',
      message: isAr
        ? 'هل أنت متأكد من إعادة فتح وردية اليوم؟ سيتم إلغاء حالة الإغلاق والختم وإتاحة العمل والترحيل مجدداً.'
        : 'Are you sure you want to reopen today\'s shift? This will clear sealed status and enable production actions.',
      confirmText: isAr ? 'إعادة الفتح' : 'Reopen',
      variant: 'warning',
    });
    if (!confirmed) return;

    try {
      setIsSaving(true);
      await executeFloorOps({
        actionLabel: 'production_shift_reopened',
        primaryDocId: `SHIFT-${todayCalendarDateStr}`,
        ops: [{ op: 'delete', col: 'production_shifts', id: `SHIFT-${todayCalendarDateStr}` }],
        currentUser,
      });
      toast.success(isAr ? 'تم إعادة فتح وردية اليوم بنجاح.' : 'Today\'s shift reopened successfully.');
    } catch (err) {
      console.error('Error reopening shift:', err);
      toast.error(isAr ? 'فشل إعادة فتح الوردية.' : 'Failed to reopen shift.');
    } finally {
      setIsSaving(false);
    }
  };

  // Subtab 4 Analytics computations
  const analyticsBreaks = useMemo(() => {
    return globalBreaks.filter((b) => b.date === analyticsDate);
  }, [globalBreaks, analyticsDate]);

  const analyticsFilteredOrders = useMemo(() => {
    return workOrders.filter((order) => {
      if (order.status === 'cancelled') return false;
      const matchDate = order.planDate === analyticsDate;
      const matchLine = analyticsLineFilter === 'all' || order.productionLine === analyticsLineFilter;
      const matchProduct = analyticsProductFilter === 'all' || order.finishedProductId === analyticsProductFilter;
      return matchDate && matchLine && matchProduct;
    });
  }, [workOrders, analyticsDate, analyticsLineFilter, analyticsProductFilter]);

  const analyticsTimelineData = useMemo(() => {
    const segments = [];
    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));

    analyticsFilteredOrders.forEach((order) => {
      (order.segments || []).forEach((seg, sIdx) => {
        if (seg.date === analyticsDate && seg.status !== 'Cancelled') {
          const sTime = seg.startTime;
          const eTime = seg.endTime || (seg.status === 'Active' ? nowTimeStr : sTime);
          const dur = calculateDuration(sTime, eTime);
          segments.push({
            orderId: order.id,
            orderNumber: order.orderNumber,
            productNameAr: order.productNameAr,
            segmentId: seg.segmentId || `${order.id}-${sIdx}`,
            startTime: sTime,
            endTime: eTime,
            isActive: seg.status === 'Active' || !seg.endTime,
            status: seg.status,
            durationMins: dur,
            netDurationMins: dur,
            crewCount: getOrderCrewCount(order),
          });
        }
      });
    });
    return segments;
  }, [analyticsFilteredOrders, analyticsDate]);

  const analyticsPallets = useMemo(() => {
    const pins = [];
    analyticsFilteredOrders.forEach((order) => {
      (order.pallets || []).forEach((pallet, pIdx) => {
        if (pallet.endTime) {
          const { isPrinted, printCount } = resolvePalletPrintStatus(pallet, order, stagedFloorPallets);
          pins.push({
            pallet,
            order,
            pIdx,
            orderNumber: order.orderNumber,
            palletId: pallet.palletId,
            wrappingMachine: pallet.wrappingMachine || 'wrapping_1',
            palletNumber: pallet.palletNumber || pIdx + 1,
            time: pallet.endTime,
            timeMins: timeToMins(pallet.endTime),
            qtyLarge: pallet.qtyLarge,
            qtySmall: pallet.qtySmall,
            productNameAr: order.productNameAr,
            isPrinted,
            printCount,
          });
        }
      });
    });
    return pins.sort((a, b) => a.timeMins - b.timeMins);
  }, [analyticsFilteredOrders, stagedFloorPallets]);

  const analyticsShiftKpis = useMemo(() => {
    const shiftStart = 480; // 08:00
    const shiftEnd = 990;   // 16:30
    const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
    const nowM = timeToMins(nowTimeStr);
    const isToday = analyticsDate === todayCalendarDateStr;
    const latestEvalTime = isToday ? Math.min(shiftEnd, nowM) : shiftEnd;

    const occupiedTimeline = new Array(1440).fill(false);
    let actualFirstStart = 1440;
    let actualLastEnd = 0;
    let totalProdMins = 0;
    let totalBreakMins = 0;

    analyticsBreaks.forEach((b) => {
      const bDur = b.durationMins || 0;
      totalBreakMins += bDur;
      const sM = timeToMins(b.startTime);
      const eM = b.endTime ? timeToMins(b.endTime) : sM + bDur;
      const absEM = eM < sM ? eM + 1440 : eM;
      for (let m = sM; m < absEM; m++) {
        occupiedTimeline[m % 1440] = true;
      }
    });

    analyticsTimelineData.forEach((s) => {
      const sM = timeToMins(s.startTime);
      const eM = timeToMins(s.endTime);
      const absEM = eM < sM ? eM + 1440 : eM;
      if (sM < actualFirstStart) actualFirstStart = sM;
      if (eM > actualLastEnd) actualLastEnd = eM;

      for (let m = sM; m < absEM; m++) {
        occupiedTimeline[m % 1440] = true;
      }
      totalProdMins += (s.durationMins || 0);
    });

    const wasteGaps = [];
    if (!(isToday && nowM < shiftStart)) {
      let inGap = false;
      let gapStart = 0;
      for (let m = shiftStart; m <= latestEvalTime; m++) {
        if (!occupiedTimeline[m] && m !== latestEvalTime) {
          if (!inGap) {
            inGap = true;
            gapStart = m;
          }
        } else {
          if (inGap) {
            if (m - gapStart > 0) {
              wasteGaps.push({
                startMin: gapStart,
                endMin: m,
                startTime: minsToTime(gapStart),
                endTime: minsToTime(m),
                durationMins: m - gapStart,
              });
            }
            inGap = false;
          }
        }
      }
    }

    const totalWasteMins = wasteGaps.reduce((acc, g) => acc + g.durationMins, 0);
    const displayStart = actualFirstStart === 1440 ? 480 : actualFirstStart;
    const displayEnd = actualLastEnd === 0 ? 990 : actualLastEnd;
    const overtimeMins = Math.max(0, displayEnd - shiftEnd);

    const timeEfficiencyPct = (totalProdMins + totalWasteMins) > 0
      ? Number(((totalProdMins / (totalProdMins + totalWasteMins)) * 100).toFixed(1))
      : 100;

    return {
      shiftStartDisplay: minsToTime(displayStart),
      shiftEndDisplay: minsToTime(displayEnd),
      totalProdMins,
      totalBreakMins,
      totalWasteMins,
      overtimeMins,
      timeEfficiencyPct,
      wasteGaps,
    };
  }, [analyticsBreaks, analyticsTimelineData, analyticsDate, todayCalendarDateStr]);

  const analyticsOrdersSummary = useMemo(() => {
    let totalCartons = 0;
    let totalPallets = 0;
    analyticsFilteredOrders.forEach((o) => {
      totalCartons += Number(o.finishedQtyLarge || 0);
      totalPallets += Array.isArray(o.pallets) ? o.pallets.filter((p) => p.endTime).length : 0;
    });
    return { totalCartons, totalPallets };
  }, [analyticsFilteredOrders]);

  // Export Shift Report to Excel (xlsx)
  // Export Shift Report to Excel (xlsx)
  const handleExportShiftToExcel = () => exportShiftAnalyticsToExcel({
    analyticsDate, analyticsShiftKpis, analyticsOrdersSummary, analyticsFilteredOrders,
    analyticsPallets, getOrderCrewCount, isAr, toast
  });

  const getOrderPriorityInfo = (orderOrPriority, isArLang) => {
    const priority = typeof orderOrPriority === 'string' ? orderOrPriority : (orderOrPriority?.priority || 'today');
    switch (priority) {
      case 'urgent':
        return {
          label: isArLang ? 'مستعجل' : 'Urgent',
          cls: 'bg-rose-50 text-rose-800 border-rose-200',
          icon: <Flame className="h-3 w-3 text-rose-600 shrink-0" />
        };
      case 'important':
        return {
          label: isArLang ? 'مهم' : 'Important',
          cls: 'bg-amber-50 text-amber-900 border-amber-200',
          icon: <Star className="h-3 w-3 text-amber-600 shrink-0" />
        };
      case 'prep_and_run':
        return {
          label: isArLang ? 'تجهيز وتشغيل' : 'Prep & Run',
          cls: 'bg-indigo-50 text-indigo-900 border-indigo-200',
          icon: <Wrench className="h-3 w-3 text-indigo-600 shrink-0" />
        };
      case 'prep_only':
        return {
          label: isArLang ? 'تجهيز فقط' : 'Prep Only',
          cls: 'bg-slate-100 text-slate-800 border-slate-200',
          icon: <Clock className="h-3 w-3 text-slate-500 shrink-0" />
        };
      case 'today':
      default:
        return {
          label: isArLang ? 'خلال اليوم' : 'Today',
          cls: 'bg-blue-50 text-blue-800 border-blue-200',
          icon: <Calendar className="h-3 w-3 text-blue-600 shrink-0" />
        };
    }
  };

  const getOrderExactnessInfo = (orderOrExactness, isArLang) => {
    const exactness = typeof orderOrExactness === 'string' ? orderOrExactness : (orderOrExactness?.qtyExactness || 'approximate');
    switch (exactness) {
      case 'exact':
        return {
          label: isArLang ? 'بالضبط' : 'Exact',
          cls: 'bg-purple-50 text-purple-900 border-purple-200',
          icon: <Target className="h-3 w-3 text-purple-600 shrink-0" />
        };
      case 'at_least':
        return {
          label: isArLang ? 'لا يقل عن' : 'At Least',
          cls: 'bg-teal-50 text-teal-900 border-teal-200',
          icon: <ArrowUpRight className="h-3 w-3 text-teal-600 shrink-0" />
        };
      case 'at_most':
        return {
          label: isArLang ? 'لا يزيد عن' : 'At Most',
          cls: 'bg-orange-50 text-orange-900 border-orange-200',
          icon: <ArrowDownRight className="h-3 w-3 text-orange-600 shrink-0" />
        };
      case 'as_per_materials':
        return {
          label: isArLang ? 'حسب الخامات' : 'Per Materials',
          cls: 'bg-emerald-50 text-emerald-900 border-emerald-200',
          icon: <Boxes className="h-3 w-3 text-emerald-600 shrink-0" />
        };
      case 'as_per_time':
        return {
          label: isArLang ? 'حسب الوقت' : 'Per Time',
          cls: 'bg-cyan-50 text-cyan-900 border-cyan-200',
          icon: <Clock className="h-3 w-3 text-cyan-600 shrink-0" />
        };
      case 'approximate':
      default:
        return {
          label: isArLang ? 'تقريبي' : 'Approx',
          cls: 'bg-slate-100 text-slate-700 border-slate-200',
          icon: <Scale className="h-3 w-3 text-slate-500 shrink-0" />
        };
    }
  };

  const getOrderStatusInfo = (order, isArLang) => {
    const status = order?.status || 'scheduled';
    const ratio = Number(order?.packagingRatio) || 12;
    const pallets = Array.isArray(order?.pallets) ? order.pallets : [];

    const actualProducedLarge = order?.totalProducedQtyLarge != null
      ? Number(order.totalProducedQtyLarge)
      : (pallets.length > 0
          ? pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0)
          : (Number(order?.totalProducedQtySmall || 0) / ratio));

    const plannedLarge = Number(order?.plannedQtyLarge) || (Number(order?.plannedQtySmall || 0) / ratio) || 0;
    const roundedActualLarge = Number(actualProducedLarge.toFixed(2));
    const roundedPlannedLarge = Number(plannedLarge.toFixed(2));

    let completionPct = plannedLarge > 0 && actualProducedLarge > 0
      ? Math.min(100, Math.round((actualProducedLarge / plannedLarge) * 100))
      : (Number(order?.completionPercentage) || 0);

    if (status === 'completed' && completionPct === 0 && actualProducedLarge === 0) {
      completionPct = 100;
    }

    const largeUnit = order?.outputLargeUnit || (isArLang ? 'كرتونة' : 'Carton');

    switch (status) {
      case 'in_progress':
        return {
          status,
          label: isArLang ? 'قيد التشغيل' : 'In Progress',
          cls: 'bg-emerald-50 text-emerald-800 border-emerald-200/90',
          dotCls: 'bg-emerald-500 animate-pulse',
          completionPct,
          qtyCompleted: roundedActualLarge,
          targetQty: roundedPlannedLarge,
          largeUnit,
          isScheduled: false,
        };
      case 'paused':
        return {
          status,
          label: isArLang ? 'متوقف مؤقتاً' : 'Paused',
          cls: 'bg-amber-50 text-amber-900 border-amber-200/90',
          dotCls: 'bg-amber-500',
          completionPct,
          qtyCompleted: roundedActualLarge,
          targetQty: roundedPlannedLarge,
          largeUnit,
          isScheduled: false,
        };
      case 'completed':
        return {
          status,
          label: isArLang ? 'مكتمل' : 'Completed',
          cls: 'bg-blue-50 text-blue-800 border-blue-200/90',
          dotCls: 'bg-blue-500',
          completionPct,
          qtyCompleted: roundedActualLarge,
          targetQty: roundedPlannedLarge,
          largeUnit,
          isScheduled: false,
        };
      case 'cancelled':
        return {
          status,
          label: isArLang ? 'ملغي' : 'Cancelled',
          cls: 'bg-rose-50 text-rose-800 border-rose-200/90',
          dotCls: 'bg-rose-500',
          completionPct,
          qtyCompleted: roundedActualLarge,
          targetQty: roundedPlannedLarge,
          largeUnit,
          isScheduled: false,
        };
      case 'scheduled':
      default:
        return {
          status: 'scheduled',
          label: isArLang ? 'مجدول' : 'Scheduled',
          cls: 'bg-slate-100 text-slate-700 border-slate-200',
          dotCls: 'bg-slate-400',
          completionPct: 0,
          qtyCompleted: 0,
          targetQty: roundedPlannedLarge,
          largeUnit,
          isScheduled: true,
        };
    }
  };

  const renderOrderStatusChip = (order) => {
    const statusInfo = getOrderStatusInfo(order, isAr);

    if (statusInfo.isScheduled) {
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold border shadow-2xs whitespace-nowrap ${statusInfo.cls}`}
          title={statusInfo.label}
        >
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.dotCls}`} />
          <span>{statusInfo.label}</span>
        </span>
      );
    }

    const tooltipTitle = isAr
      ? `${statusInfo.label}: تم إنجاز ${statusInfo.qtyCompleted.toLocaleString()} من أصل ${statusInfo.targetQty.toLocaleString()} ${statusInfo.largeUnit} (${statusInfo.completionPct}%)`
      : `${statusInfo.label}: Completed ${statusInfo.qtyCompleted.toLocaleString()} of ${statusInfo.targetQty.toLocaleString()} ${statusInfo.largeUnit} (${statusInfo.completionPct}%)`;

    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold border shadow-2xs whitespace-nowrap ${statusInfo.cls}`}
        title={tooltipTitle}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.dotCls}`} />
        <span>{statusInfo.label}</span>
        <span className="opacity-35 font-normal">•</span>
        <span className="font-mono font-black">{statusInfo.completionPct}%</span>
        {statusInfo.qtyCompleted > 0 || statusInfo.status !== 'completed' ? (
          <span className="font-mono text-[10px] font-semibold opacity-90">
            ({statusInfo.qtyCompleted.toLocaleString(undefined, { maximumFractionDigits: 1 })} {statusInfo.largeUnit})
          </span>
        ) : null}
      </span>
    );
  };

  const resolveStaffingSummary = (order) => {
    let steps = Array.isArray(order.stepStaffing) && order.stepStaffing.length > 0 ? order.stepStaffing : [];
    if (steps.length === 0 && (order.processId || order.processCode)) {
      const proc = productionProcesses.find((p) => (p.id || p.processCode) === (order.processId || order.processCode));
      if (proc && Array.isArray(proc.steps)) {
        steps = proc.steps.map((s) => ({
          stepNum: s.stepNum,
          stepName: s.name,
          stepDesc: s.desc || '',
          mandatory: !!s.mandatory,
          workers: [],
        }));
      }
    }

    const totalSteps = steps.length;
    const assignedSteps = steps.filter((s) => Array.isArray(s.workers) && s.workers.length > 0).length;
    const assignedWorkersCount = getOrderSopUniqueCrewCount(order);
    const unassignedMandatoryCount = steps.filter((s) => s.mandatory && (!Array.isArray(s.workers) || s.workers.length === 0)).length;

    return {
      steps,
      totalSteps,
      assignedSteps,
      assignedWorkersCount,
      unassignedMandatoryCount,
      hasSteps: totalSteps > 0,
    };
  };

  // Auto-close floating action menu on window scroll or resize
  useEffect(() => {
    if (!activeActionMenu) return;
    const handleClose = () => setActiveActionMenu(null);
    window.addEventListener('resize', handleClose);
    window.addEventListener('scroll', handleClose, true);
    return () => {
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('scroll', handleClose, true);
    };
  }, [activeActionMenu]);

  const handleToggleActionMenu = (e, order) => {
    e.stopPropagation();
    if (activeActionMenu?.order?.id === order.id) {
      setActiveActionMenu(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    const menuWidth = 180;

    let left = isAr ? (rect.right - menuWidth) : rect.left;
    left = Math.max(10, Math.min(left, windowWidth - menuWidth - 10));

    const spaceBelow = windowHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;

    const style = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      width: `${menuWidth}px`,
      zIndex: 9999,
    };

    if (openUp) {
      style.bottom = `${Math.round(windowHeight - rect.top + 6)}px`;
    } else {
      style.top = `${Math.round(rect.bottom + 6)}px`;
    }

    setActiveActionMenu({ order, style });
  };

  const renderEraOrdersTable = (ordersList, emptyMessage) => {
    if (!ordersList || ordersList.length === 0) {
      return (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={emptyMessage || (isAr ? 'لا توجد أوامر تشغيل في هذا القسم.' : 'No work orders in this section.')}
        />
      );
    }

    return (
      <div className="space-y-3.5 relative">

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-2xl shadow-xs bg-white min-h-[160px]">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/90 text-slate-700 font-bold border-b border-slate-200">
                <th className="p-3 text-center w-10">#</th>
                <th className="p-3 text-start">{isAr ? 'التاريخ والأمر' : 'Date & WO'}</th>
                <th className="p-3 text-start">{isAr ? 'المنتج' : 'Product'}</th>
                <th className="p-3 text-start">{isAr ? 'الأولوية والمطابقة' : 'Priority'}</th>
                <th className="p-3 text-center">{isAr ? 'المستهدف' : 'Target'}</th>
                <th className="p-3 text-start">{isAr ? 'المسار والطاقم' : 'Process & Crew'}</th>
                <th className="p-3 text-center">{isAr ? 'جاهزية الخامات' : 'Materials'}</th>
                <th className="p-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-center w-12">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ordersList.map((order, idx) => {
                const feasibility = sequentialPlanFeasibilityMap[order.id] || evaluateBomFeasibility(order.bomRecipeId, order.plannedQtyLarge, order.componentSelections);
                const currentSeq = Number(order.importanceRank) || 1;
                const isDuplicate = (sequenceCountsByDate[`${order.planDate}_${currentSeq}`] || 0) > 1;
                const priorityInfo = getOrderPriorityInfo(order, isAr);
                const exactnessInfo = getOrderExactnessInfo(order, isAr);
                const procName = order.processNameAr || order.processNameEn || order.processCode;
                const staffing = resolveStaffingSummary(order);

                const orderRowActions = [
                  ...(!isOrderLocked(order) && canEdit ? [
                    {
                      id: 'edit',
                      label: 'تعديل الخطة',
                      labelAr: 'تعديل الخطة',
                      labelEn: 'Edit Plan',
                      icon: Edit3,
                      onClick: () => handleOpenEditPlan(order)
                    },
                    {
                      id: 'clone',
                      label: 'نسخ للصنف',
                      labelAr: 'نسخ للصنف',
                      labelEn: 'Duplicate Order',
                      icon: Copy,
                      onClick: () => handleClonePlan(order)
                    }
                  ] : []),
                  {
                    id: 'audit',
                    label: 'سجل المراجعة',
                    labelAr: 'سجل المراجعة',
                    labelEn: 'Audit Trail',
                    icon: History,
                    onClick: () => setAuditOrderData(order)
                  },
                  ...(canCancel && !isOrderLocked(order) ? [
                    {
                      id: 'delete',
                      label: 'حذف من الخطة',
                      labelAr: 'حذف من الخطة',
                      labelEn: 'Delete Order',
                      icon: Trash2,
                      variant: 'danger',
                      onClick: () => handleDeletePlanOrder(order.id, order.orderNumber)
                    }
                  ] : [])
                ];
                registerRowActions(order.id, orderRowActions);

                return (
                  <tr
                    key={order.id}
                    id={`wo-row-${order.id}`}
                    data-comment-doc={order.id}
                    data-comment-number={order.orderNumber || order.id}
                    data-comment-tab="work_orders"
                    data-comment-module="production"
                    data-comment-type="table_row"
                    className="hover:bg-slate-50/70 transition"
                  >
                    <td className="p-3 text-center align-top">
                      <div className="flex flex-col items-center justify-center gap-1">
                        <div
                          className={`px-2 py-0.5 rounded-lg font-mono font-extrabold text-xs flex items-center justify-center gap-1 border shadow-2xs transition ${
                            isDuplicate
                              ? 'bg-amber-100 text-amber-950 border-amber-300 ring-2 ring-amber-200'
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                          title={isDuplicate ? (isAr ? `تنبيه: يوجد (${sequenceCountsByDate[`${order.planDate}_${currentSeq}`]}) أوامر تشغيل بنفس الترتيب (#${currentSeq}) لهذا اليوم` : `Concurrency: ${sequenceCountsByDate[`${order.planDate}_${currentSeq}`]} orders share #${currentSeq}`) : undefined}
                        >
                          <span>#{currentSeq}</span>
                        </div>
                        {canEdit && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickStepSequence(order, -1);
                              }}
                              disabled={currentSeq <= 1}
                              className="p-0.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-20 cursor-pointer"
                              title={isAr ? 'تقديم الترتيب' : 'Move Up'}
                            >
                              <ChevronDown className="h-3 w-3 rotate-180" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickStepSequence(order, 1);
                              }}
                              className="p-0.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                              title={isAr ? 'تأخير الترتيب' : 'Move Down'}
                            >
                              <ChevronDown className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="p-3 align-top">
                      <div className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                        <span>{order.planDate}</span>
                      </div>
                      <div className="mt-1">
                        <CopyableCode code={order.orderNumber} title={isAr ? `نسخ رقم الأمر: ${order.orderNumber}` : `Copy WO: ${order.orderNumber}`} />
                      </div>
                    </td>

                    <td className="p-3 align-top">
                      {(() => {
                        const prod = finishedProducts.find((p) => p.code === order.finishedProductId);
                        const opt = (prod?.packagingOptions || []).find((o) => o.suffix === order.packagingOptionSuffix);
                        const resolvedImg = opt?.imageFile || prod?.imageFile || '';

                        return (
                          <div className="flex items-start gap-2.5">
                            {resolvedImg ? (
                              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200/90 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden group/img mt-0.5">
                                <img
                                  src={resolvedImg}
                                  alt={order.productNameAr}
                                  onClick={() => setImagePreviewModal({
                                    url: resolvedImg,
                                    title: `${order.productNameAr} - ${order.packagingOptionNameAr || ''}`,
                                    subtitle: `${order.finishedProductId} • ${order.packagingOptionCode || ''}`
                                  })}
                                  className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                  title={isAr ? 'انقر لعرض الصورة بالحجم الكامل' : 'Click to preview image'}
                                />
                              </div>
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs mt-0.5">
                                <Package className="h-5 w-5" />
                              </div>
                            )}

                            <div className="space-y-1">
                              <div>
                                <div className="font-bold text-slate-900 leading-snug">{order.productNameAr}</div>
                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                  <CopyableCode code={order.finishedProductId} />
                                  {(() => {
                                    const optLbl = resolveDisplayPackingOptionLabel({
                                      product: prod,
                                      suffix: order.packagingOptionSuffix,
                                      rawNameAr: order.packagingOptionNameAr,
                                      isAr: true,
                                    });
                                    return optLbl ? (
                                      <span className="text-[10px] text-slate-400 font-medium">• {optLbl}</span>
                                    ) : null;
                                  })()}
                                </div>
                                {order.isRework && (
                                  <div className="flex flex-wrap items-center gap-1 mt-1">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300">
                                      <Wrench className="h-2.5 w-2.5 text-amber-700" />
                                      <span>{isAr ? 'أمر تصليح' : 'Rework'}</span>
                                    </span>
                                  </div>
                                )}
                                {order.isComplementary && (
                                  <div className="flex flex-wrap items-center gap-1 mt-1">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 text-purple-900 border border-purple-200">
                                      <span>{isAr ? 'مكملة' : 'Complementary'}</span>
                                      {order.parentOrderId ? <CopyableCode code={order.parentOrderId} className="text-purple-700" /> : null}
                                    </span>
                                    {order.lotAutoBound ? (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        <span>{isAr ? 'لوط' : 'LOT'}</span>
                                        <CopyableCode code={order.autoBoundLotNo} className="text-emerald-700" />
                                      </span>
                                    ) : order.awaitingReplenishment ? (
                                      <span
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-200"
                                        title={isAr ? 'في انتظار توريد خامات (GRN)' : 'Awaiting raw material replenishment (GRN)'}
                                      >
                                        {isAr ? 'بانتظار توريد' : 'Awaiting GRN'}
                                      </span>
                                    ) : null}
                                  </div>
                                )}
                              </div>

                              {order.notes && (
                                <div className="relative inline-block">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveNotePopoverId(activeNotePopoverId === order.id ? null : order.id);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs hover:bg-amber-100 transition cursor-pointer"
                                    title={isAr ? 'انقر لعرض ملاحظات التشغيل' : 'Click to view order notes'}
                                  >
                                    <MessageSquareText className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                    <span>{isAr ? 'ملاحظة' : 'Note'}</span>
                                  </button>

                                  {activeNotePopoverId === order.id && (
                                    <div
                                      className="absolute start-0 top-full mt-1.5 z-50 w-72 bg-slate-900 text-white rounded-2xl p-3 shadow-2xl border border-slate-700 animate-in fade-in zoom-in-95 duration-150 text-xs select-text"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <div className="flex items-center justify-between border-b border-slate-700 pb-1.5 mb-1.5">
                                        <span className="font-extrabold text-amber-400 text-[11px] flex items-center gap-1">
                                          <MessageSquareText className="h-3.5 w-3.5" />
                                          <span>{isAr ? 'ملاحظات وتوجيهات التشغيل' : 'Production Notes'}</span>
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setActiveNotePopoverId(null)}
                                          className="p-0.5 text-slate-400 hover:text-white rounded transition cursor-pointer"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                      <p className="text-[11px] text-slate-200 leading-relaxed font-medium whitespace-pre-wrap">
                                        {order.notes}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </td>

                    <td className="p-3 align-top">
                      <div className="flex flex-col gap-1.5 justify-center items-start shrink-0">
                        {/* Upper chip: Priority */}
                        <div
                          className={`h-[24px] px-2 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${priorityInfo.cls}`}
                          title={isAr ? `أولوية الخطة: ${priorityInfo.label}` : `Plan Priority: ${priorityInfo.label}`}
                        >
                          {priorityInfo.icon}
                          <span>{priorityInfo.label}</span>
                        </div>

                        {/* Lower chip: Quantity Exactness */}
                        <div
                          className={`h-[24px] px-2 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${exactnessInfo.cls}`}
                          title={isAr ? `معيار مطابقة الكمية: ${exactnessInfo.label}` : `Quantity Exactness: ${exactnessInfo.label}`}
                        >
                          {exactnessInfo.icon}
                          <span>{exactnessInfo.label}</span>
                        </div>
                      </div>
                    </td>

                    <td className="p-3 text-center align-top">
                      <div className="font-mono font-black text-sm text-slate-900 leading-tight">
                        {order.plannedQtyLarge} {order.outputLargeUnit}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 font-bold mt-1 leading-tight">
                        {Number(order.plannedQtySmall).toLocaleString()} {order.outputSmallUnit}
                      </div>
                      {order.isRework && (() => {
                        const orig = getOriginalReturnQty(order);
                        if (!orig) return null;
                        return (
                          <div
                            className="text-[10px] font-mono text-purple-800 font-bold bg-purple-50 rounded px-1.5 py-0.5 mt-1.5 inline-block border border-purple-200"
                            title={isAr ? 'الكمية المرتجعة المستلمة بالأصل' : 'Originally Returned'}
                          >
                            {isAr ? 'أصل:' : 'Orig:'} {orig.qtyLarge} {orig.largeUnit} ({Number(orig.qtySmall).toLocaleString()} {orig.smallUnit})
                          </div>
                        );
                      })()}
                    </td>

                    <td className="p-3 align-top">
                      <div className="space-y-1.5 max-w-[190px]">
                        {procName ? (
                          <div
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-bold text-[10px] bg-cyan-50 text-cyan-900 border border-cyan-200 shadow-2xs max-w-full truncate"
                            title={order.processCode ? `[${order.processCode}] ${procName}` : procName}
                          >
                            <Workflow className="h-3 w-3 text-cyan-600 shrink-0" />
                            <span className="truncate">{procName}</span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400 italic">
                            {isAr ? 'بدون مسار محدد' : 'No process'}
                          </span>
                        )}

                        {staffing.hasSteps ? (
                          <div className="space-y-1">
                            <div className="text-[10px] text-slate-700 font-bold flex items-center gap-1">
                              <Users className="h-3 w-3 text-slate-400 shrink-0" />
                              <span>
                                {staffing.assignedWorkersCount} {isAr ? 'عمال' : 'workers'} ({staffing.assignedSteps}/{staffing.totalSteps} {isAr ? 'خطوة' : 'steps'})
                              </span>
                            </div>
                            {staffing.unassignedMandatoryCount > 0 ? (
                              <div className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-md border border-amber-200">
                                <AlertTriangle className="h-2.5 w-2.5 text-amber-600 shrink-0" />
                                <span>
                                  {isAr
                                    ? `متبقي ${staffing.unassignedMandatoryCount} خطوة إلزامية`
                                    : `${staffing.unassignedMandatoryCount} mandatory step remaining`}
                                </span>
                              </div>
                            ) : staffing.assignedWorkersCount > 0 ? (
                              <div className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded-md border border-emerald-200">
                                <Check className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
                                <span>{isAr ? 'طاقم مكتمل' : 'Staffing complete'}</span>
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-400 font-medium">
                                {isAr ? 'لم يُوزع طاقم' : 'No staff assigned'}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-400">
                            {isAr ? 'بدون خطوات' : 'No steps'}
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="p-3 text-center align-top">
                      <button
                        type="button"
                        onClick={() => setFeasibilityModalData({ order, feasibility })}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold transition-all shadow-2xs hover:scale-105 cursor-pointer ${
                          feasibility.status === 'floor_ready'
                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : feasibility.status === 'transfer_needed'
                            ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300'
                            : feasibility.status === 'shortage'
                            ? 'bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 animate-pulse'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300'
                        }`}
                        title={isAr ? 'انقر لعرض بيان وتفاصيل توفر الخامات (BOM Audit)' : 'Click to inspect raw material availability'}
                      >
                        <CircleDot className={`h-3 w-3 ${
                          feasibility.status === 'floor_ready' ? 'text-emerald-600' :
                          feasibility.status === 'transfer_needed' ? 'text-amber-600' :
                          feasibility.status === 'shortage' ? 'text-rose-600' : 'text-slate-400'
                        }`} />
                        <span>{isAr ? feasibility.labelAr : (feasibility.labelEn || feasibility.labelAr)}</span>
                        <Eye className="h-3 w-3 opacity-60 ms-0.5" />
                      </button>
                    </td>

                    <td className="p-3 align-top">
                      {renderOrderStatusChip(order)}
                    </td>

                    <td className="p-3 text-center align-top">
                      <div className="flex items-center justify-center gap-1">
                        {/* Quick Row Comment Button */}
                        <RowCommentButton
                          docId={order.id}
                          docNumber={order.orderNumber || order.id}
                          tab="work_orders"
                          module="production"
                        />

                        <button
                          type="button"
                          onClick={(e) => handleToggleActionMenu(e, order)}
                          className={`p-1.5 rounded-lg border transition cursor-pointer ${
                            activeActionMenu?.order?.id === order.id
                              ? 'bg-blue-50 text-blue-600 border-blue-200 shadow-2xs'
                              : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border-transparent hover:border-slate-200'
                          }`}
                          title={isAr ? 'خيارات وإجراءات' : 'Actions'}
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Screen Adaptation */}
        <div className="md:hidden space-y-3.5">
          {ordersList.map((order, idx) => {
            const feasibility = sequentialPlanFeasibilityMap[order.id] || evaluateBomFeasibility(order.bomRecipeId, order.plannedQtyLarge, order.componentSelections);
            const currentSeq = Number(order.importanceRank) || 1;
            const isDuplicate = (sequenceCountsByDate[`${order.planDate}_${currentSeq}`] || 0) > 1;
            const prod = finishedProducts.find((p) => p.code === order.finishedProductId);
            const opt = (prod?.packagingOptions || []).find((o) => o.suffix === order.packagingOptionSuffix);
            const resolvedImg = opt?.imageFile || prod?.imageFile || '';
            const priorityInfo = getOrderPriorityInfo(order, isAr);
            const exactnessInfo = getOrderExactnessInfo(order, isAr);
            const procName = order.processNameAr || order.processNameEn || order.processCode;
            const staffing = resolveStaffingSummary(order);

            return (
              <div
                key={order.id}
                className="p-4 bg-white border border-slate-200/90 rounded-2xl shadow-xs space-y-3 relative"
              >
                {/* Mobile Header: Sequence, Status, and Actions 3-dots */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-1.5">
                    <div
                      className={`px-2.5 py-1 rounded-xl font-mono font-extrabold text-xs flex items-center justify-center gap-1 border shadow-2xs ${
                        isDuplicate
                          ? 'bg-amber-100 text-amber-950 border-amber-300 ring-1 ring-amber-200'
                          : 'bg-slate-100 text-slate-800 border-slate-200'
                      }`}
                    >
                      <span>#{currentSeq}</span>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleQuickStepSequence(order, -1)}
                          disabled={currentSeq <= 1}
                          className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-20 cursor-pointer"
                          title={isAr ? 'تقديم الترتيب' : 'Move Up'}
                        >
                          <ChevronDown className="h-3.5 w-3.5 rotate-180" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickStepSequence(order, 1)}
                          className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                          title={isAr ? 'تأخير الترتيب' : 'Move Down'}
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {renderOrderStatusChip(order)}

                    {/* Mobile Row Comment Button */}
                    <RowCommentButton
                      docId={order.id}
                      docNumber={order.orderNumber || order.id}
                      tab="work_orders"
                      module="production"
                    />

                    {/* Mobile 3-Dots Action Button */}
                    <button
                      type="button"
                      onClick={(e) => handleToggleActionMenu(e, order)}
                      className={`p-1.5 rounded-lg border transition cursor-pointer ${
                        activeActionMenu?.order?.id === order.id
                          ? 'bg-blue-50 text-blue-600 border-blue-200 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 border-transparent hover:border-slate-200'
                      }`}
                      title={isAr ? 'خيارات وإجراءات' : 'Actions'}
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Product Identity and Info */}
                <div className="flex items-start gap-3">
                  {resolvedImg ? (
                    <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 shadow-2xs flex items-center justify-center p-1 shrink-0 overflow-hidden mt-0.5">
                      <img
                        src={resolvedImg}
                        alt={order.productNameAr}
                        onClick={() => setImagePreviewModal({
                          url: resolvedImg,
                          title: `${order.productNameAr} - ${order.packagingOptionNameAr || ''}`,
                          subtitle: `${order.finishedProductId} • ${order.packagingOptionCode || ''}`
                        })}
                        className="w-full h-full object-contain cursor-pointer"
                      />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs mt-0.5">
                      <Package className="h-6 w-6" />
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <h4 className="font-extrabold text-sm text-slate-900 leading-snug">{order.productNameAr}</h4>
                    <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                      {(() => {
                        const optLbl = resolveDisplayPackingOptionLabel({
                          product: prod,
                          suffix: order.packagingOptionSuffix,
                          rawNameAr: order.packagingOptionNameAr,
                          isAr: true,
                        });
                        return optLbl ? <>{optLbl} • </> : null;
                      })()}
                      <CopyableCode code={order.finishedProductId} />
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono text-[10px] text-slate-500">
                      <span className="font-bold text-slate-700">{order.planDate}</span>
                      <span>•</span>
                      <CopyableCode code={order.orderNumber} prefix="#" />
                    </div>
                    {order.isRework && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-md text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 mt-1">
                        <Wrench className="h-2.5 w-2.5 text-amber-700" />
                        <span>{isAr ? 'أمر تصليح' : 'Rework'}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Priority & Exactness Chips Row */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <div
                    className={`h-[24px] px-2 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${priorityInfo.cls}`}
                    title={isAr ? `أولوية الخطة: ${priorityInfo.label}` : `Plan Priority: ${priorityInfo.label}`}
                  >
                    {priorityInfo.icon}
                    <span>{priorityInfo.label}</span>
                  </div>

                  <div
                    className={`h-[24px] px-2 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${exactnessInfo.cls}`}
                    title={isAr ? `معيار مطابقة الكمية: ${exactnessInfo.label}` : `Quantity Exactness: ${exactnessInfo.label}`}
                  >
                    {exactnessInfo.icon}
                    <span>{exactnessInfo.label}</span>
                  </div>
                </div>

                {/* Merged Target Quantity and Process & Staffing */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                    <span className="text-[10px] text-slate-500 font-semibold block">{isAr ? 'الكمية المستهدفة' : 'Target Quantity'}</span>
                    <div className="font-mono font-black text-base text-slate-900 mt-0.5">
                      {order.plannedQtyLarge} {order.outputLargeUnit}
                    </div>
                    <div className="font-mono text-xs text-slate-600 font-bold mt-0.5">
                      {Number(order.plannedQtySmall).toLocaleString()} {order.outputSmallUnit}
                    </div>
                    {order.isRework && (() => {
                      const orig = getOriginalReturnQty(order);
                      if (!orig) return null;
                      return (
                        <div className="text-[10px] font-mono text-purple-800 font-bold bg-purple-50 rounded px-1.5 py-0.5 mt-1 border border-purple-200">
                          {isAr ? 'أصل:' : 'Orig:'} {orig.qtyLarge} {orig.largeUnit} ({Number(orig.qtySmall).toLocaleString()} {orig.smallUnit})
                        </div>
                      );
                    })()}
                  </div>

                  <div className="p-2.5 bg-cyan-50/50 rounded-xl border border-cyan-100 space-y-1">
                    <span className="text-[10px] text-cyan-800 font-semibold block">{isAr ? 'مسار التشغيل والطاقم' : 'Process & Staffing'}</span>
                    {procName ? (
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[10px] bg-white text-cyan-900 border border-cyan-200 shadow-2xs max-w-full truncate">
                        <Workflow className="h-3 w-3 text-cyan-600 shrink-0" />
                        <span className="truncate">{procName}</span>
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-400 italic block">{isAr ? 'بدون مسار' : 'No process'}</span>
                    )}

                    {staffing.hasSteps && (
                      <div className="space-y-0.5 pt-0.5">
                        <div className="text-[10px] text-slate-700 font-bold flex items-center gap-1">
                          <Users className="h-3 w-3 text-slate-400 shrink-0" />
                          <span>{staffing.assignedWorkersCount} {isAr ? 'عمال' : 'workers'} ({staffing.assignedSteps}/{staffing.totalSteps} {isAr ? 'خطوة' : 'steps'})</span>
                        </div>
                        {staffing.unassignedMandatoryCount > 0 ? (
                          <div className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                            <AlertTriangle className="h-2.5 w-2.5 text-amber-600 shrink-0" />
                            <span>{isAr ? `متبقي ${staffing.unassignedMandatoryCount} خطوة إجبارية` : `${staffing.unassignedMandatoryCount} mandatory`}</span>
                          </div>
                        ) : staffing.assignedWorkersCount > 0 ? (
                          <div className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                            <Check className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
                            <span>{isAr ? 'طاقم مكتمل' : 'Staffing complete'}</span>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Footer: Feasibility & Notes */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setFeasibilityModalData({ order, feasibility })}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold ${
                      feasibility.status === 'floor_ready'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                        : feasibility.status === 'transfer_needed'
                        ? 'bg-amber-50 text-amber-900 border border-amber-300'
                        : feasibility.status === 'shortage'
                        ? 'bg-rose-50 text-rose-900 border border-rose-300 animate-pulse'
                        : 'bg-slate-100 text-slate-600 border border-slate-300'
                    }`}
                  >
                    <CircleDot className={`h-3 w-3 ${
                      feasibility.status === 'floor_ready' ? 'text-emerald-600' :
                      feasibility.status === 'transfer_needed' ? 'text-amber-600' :
                      feasibility.status === 'shortage' ? 'text-rose-600' : 'text-slate-400'
                    }`} />
                    <span>{isAr ? feasibility.labelAr : (feasibility.labelEn || feasibility.labelAr)}</span>
                  </button>

                  {order.notes && (
                    <button
                      type="button"
                      onClick={() => setActiveNotePopoverId(activeNotePopoverId === order.id ? null : order.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs hover:bg-amber-100 transition cursor-pointer"
                    >
                      <MessageSquareText className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      <span>{isAr ? 'ملاحظة' : 'Note'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 select-none">
      {isSaving && (
        <PeacockLoader
          fullScreen
          size="xl"
          text={isAr ? 'جاري تحديث الخطة وتشغيل البالتات...' : 'Updating Plan & Pallet Passports...'}
        />
      )}

      {/* Folder-Style 4-Sub-Tab Bar + Merged Workspace Canvas */}
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? 'أقسام أوامر التشغيل والإنتاج' : 'Work Orders Subtabs'}
          activeId={activeSubTab}
          onChange={setActiveSubTab}
          tabs={[
            {
              id: 'plan',
              icon: Calendar,
              label: isAr ? 'خطة الإنتاج' : 'Plan',
              count: presentOrdersCount > 0 ? presentOrdersCount : undefined,
            },
            {
              id: 'today_prod',
              icon: Boxes,
              label: isAr ? 'التشغيل والبالتات' : 'Execution',
              count: presentOrdersCount > 0 ? presentOrdersCount : undefined,
            },
            {
              id: 'live_tracking',
              icon: PackageCheck,
              label: isAr ? 'العهدة والإغلاق' : 'Staged & Close',
              count:
                activeStagedFloorPallets.length + activeStagedFloorMaterials.length > 0
                  ? activeStagedFloorPallets.length + activeStagedFloorMaterials.length
                  : undefined,
              badge: isTodayShiftEnded ? (
                <span
                  className="px-1.5 py-0.2 bg-rose-50 text-rose-700 border border-rose-200 rounded font-bold text-[10px]"
                  title={isAr ? 'تم إغلاق وردية اليوم' : 'Shift Ended'}
                >
                  {isAr ? 'مغلقة' : 'Closed'}
                </span>
              ) : null,
            },
            {
              id: 'shift_analytics',
              icon: FileSpreadsheet,
              label: isAr ? 'الجدول والتقارير' : 'Reports',
            },
            {
              id: 'quality_log',
              icon: ShieldCheck,
              label: isAr ? 'جودة الإنتاج (العمولة)' : 'Quality Log',
            },
          ]}
        />

        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-4 relative z-10">

      {/* Global Date & Plan Boundaries Bar (hidden on Quality Log which has its own month picker) */}
      {activeSubTab !== 'quality_log' && (
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-blue-600 shrink-0" />
          <span className="font-bold text-slate-700" title={isAr ? 'تاريخ الوردية المستهدفة' : 'Target Shift Date'}>{isAr ? 'تاريخ الوردية' : 'Shift Date'}</span>
          <input
            type="date"
            value={selectedPlanDate}
            onChange={(e) => setSelectedPlanDate(e.target.value)}
            className="p-1.5 bg-white border border-slate-300 rounded-xl font-mono font-bold text-slate-900 text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />

          <button
            type="button"
            onClick={() => setSelectedPlanDate(new Date().toISOString().split('T')[0])}
            className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold transition shadow-2xs"
          >
            {isAr ? 'اليوم' : 'Today'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Conditional Button: Pending Production Floor Receipts (Handshake) */}
          {pendingAcceptanceReturns.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFloorReceiptsModal(true)}
              className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer animate-pulse"
              title={isAr ? 'يوجد إشعارات مرتجع بانتظار تأكيد استلامها بصالة الإنتاج' : 'Pending floor receipt handshakes'}
            >
              <PackageCheck className="h-4 w-4" />
              <span>{isAr ? 'استلام مرتجعات' : 'Receive Returns'}</span>
              <span className="px-1.5 py-0.2 bg-white text-amber-950 rounded-full font-mono text-[10px] font-black shadow-2xs">
                {pendingAcceptanceReturns.length}
              </span>
            </button>
          )}

          {/* Unified Rework Button: "تصليحات مطلوبة" with 3-Color Dynamic Flying Badge */}
          <button
            type="button"
            onClick={() => setShowFixesModal(true)}
            className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold transition shadow-2xs flex items-center gap-2 cursor-pointer"
            title={isAr ? 'عرض الأصناف المعيبة المستلمة بالصالة والمطلوب تصليحها' : 'Defective products awaiting rework'}
          >
            <Wrench className="h-4 w-4 text-amber-600" />
            <span>{isAr ? 'تصليحات مطلوبة' : 'Fixes Required'}</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono shadow-xs ${reworkBadgeColorClass}`}>
              {uniqueProductsAwaitingFixCount}
            </span>
          </button>

          {canCreate && activeSubTab === 'plan' && (
            isOrderLocked(selectedPlanDate) ? (
              <div
                className="px-3.5 py-1.5 bg-slate-100 border border-slate-300 text-slate-600 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-2xs select-none"
                title={isAr ? 'خطة تاريخ سابق ومؤرشفة ضد الإضافة (محصورة بالمسؤول العام)' : 'Past plan (Locked - Read Only)'}
              >
                <Lock className="h-3.5 w-3.5 text-slate-500" />
                <span>{isAr ? 'خطة مؤرشفة' : 'Archived Plan'}</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleOpenCreatePlan}
                className="px-4 py-1.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                title={isAr ? 'إدراج صنف جديد بخطة الإنتاج' : 'Assign a new SKU to the production plan'}
              >
                <Plus className="h-4 w-4" />
                <span>{isAr ? 'إضافة أمر' : 'Add Order'}</span>
              </button>
            )
          )}
        </div>
      </div>
      )}

      {/* ========================================================================= */}
      {/* SUB-TAB 1: PRODUCTION PLAN MANAGER (خطة الإنتاج وفحص الخامات)             */}
      {/* ========================================================================= */}
      {activeSubTab === 'plan' && (
        <div className="space-y-4 animate-in fade-in duration-150">
          {/* Collapsible Materials Stock Balance Overview Bar (Hidden if 0 SKUs in Plan) */}
          {dailyPlanMaterialsOverview.list.length > 0 && (
            <div className="p-3.5 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-3 transition-all">
              {/* Collapsed Header Bar */}
              <div
                onClick={() => setIsOverviewBarExpanded(!isOverviewBarExpanded)}
                className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-blue-50 text-blue-700 rounded-xl">
                    <Boxes className="h-4 w-4" />
                  </div>
                  <div>
                    <h4
                      className="font-extrabold text-xs text-slate-900 flex items-center gap-1.5"
                      title={isAr ? 'نظرة عامة على أرصدة خامات الخطة المطلوبة مقارنة بالصالة والمخازن' : 'Overview of plan raw material balances vs floor and warehouse stock'}
                    >
                      <span>{isAr ? 'أرصدة خامات الخطة' : 'Plan Materials'}</span>
                      <span className="font-mono text-[10px] text-blue-700 bg-blue-50 px-2 py-0.2 rounded-full border border-blue-200">
                        {dailyPlanMaterialsOverview.list.length} {isAr ? 'خامات' : 'items'}
                      </span>
                    </h4>
                  </div>
                </div>

                {/* Status KPI Tags, Transfer Trigger Button & Expansion Chevron */}
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold">
                    {dailyPlanMaterialsOverview.totalReady > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-300">
                        {dailyPlanMaterialsOverview.totalReady} {isAr ? 'جاهز بالصالة' : 'Ready'}
                      </span>
                    )}
                    {dailyPlanMaterialsOverview.totalTransfer > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300">
                        {dailyPlanMaterialsOverview.totalTransfer} {isAr ? 'يتطلب تحويل' : 'Transfer Needed'}
                      </span>
                    )}
                    {dailyPlanMaterialsOverview.totalShortage > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-900 border border-rose-300 animate-pulse">
                        {dailyPlanMaterialsOverview.totalShortage} {isAr ? 'عجز كلي' : 'Shortage'}
                      </span>
                    )}
                    {dailyPlanMaterialsOverview.totalPipeSupply > 0 && (
                      <span
                        className="px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-300 flex items-center gap-1 font-bold"
                        title={isAr ? 'خامات إمداد مستمر بالأنابيب (Flag M)' : 'Continuous pipe feed materials (Flag M)'}
                      >
                        <span>{dailyPlanMaterialsOverview.totalPipeSupply} {isAr ? 'ضخ مستمر' : 'Pipe Feed'}</span>
                      </span>
                    )}
                  </div>

                  {/* Pre-Filled Floor Transfer Trigger Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenFloorTransferModal();
                    }}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs shadow-xs flex items-center gap-1.5 cursor-pointer transition"
                    title={isAr ? 'إنشاء إذن تحويل مخزني لصالة الإنتاج بالخامات الناقصة (TRN)' : 'Generate Floor Transfer Voucher (TRN)'}
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>{isAr ? 'تحويل للصالة' : 'Floor Transfer'}</span>
                  </button>

                  <div className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg">
                    {isOverviewBarExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className={`h-4 w-4 ${isAr ? 'rotate-180' : ''}`} />}
                  </div>
                </div>
              </div>

              {/* Expanded Compact Component Cards Grid */}
              {isOverviewBarExpanded && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 animate-in fade-in duration-150">
                  {dailyPlanMaterialsOverview.list.map((mat) => {
                    const isM = Boolean(mat.isMFlagged);
                    const isFloorReady = mat.status === 'floor_ready';
                    const isTransfer = mat.status === 'transfer_needed';
                    const isShortage = mat.status === 'shortage';

                    const cardStyle = isM
                      ? 'bg-cyan-50/40 border-cyan-300/80 text-cyan-950'
                      : isFloorReady
                      ? 'bg-emerald-50/60 border-emerald-300 text-emerald-950'
                      : isTransfer
                      ? 'bg-amber-50/60 border-amber-300 text-amber-950'
                      : 'bg-rose-50/60 border-rose-300 text-rose-950';

                    return (
                      <div
                        key={mat.key || mat.itemId}
                        className={`p-3 rounded-2xl border-2 space-y-2 shadow-2xs transition hover:shadow-sm ${cardStyle}`}
                      >
                        {/* Material SKU & Item Code */}
                        <div className="flex items-start justify-between gap-1 border-b border-black/5 pb-1.5">
                          <div className="truncate">
                            <span className="font-extrabold text-xs block truncate" title={mat.materialNameAr}>
                              {mat.materialNameAr}
                            </span>
                            <CopyableCode code={mat.itemId} />
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                            isM
                              ? 'bg-cyan-100 text-cyan-900 border border-cyan-200'
                              : isFloorReady
                              ? 'bg-emerald-100 text-emerald-800'
                              : isTransfer
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-rose-100 text-rose-900 animate-pulse'
                          }`}>
                            {isM
                              ? (isAr ? 'ضخ مستمر' : 'Pipe Feed')
                              : isFloorReady
                              ? (isAr ? 'جاهز' : 'Ready')
                              : isTransfer
                              ? (isAr ? 'تحويل' : 'Transfer')
                              : (isAr ? 'عجز' : 'Deficit')}
                          </span>
                        </div>

                        {/* Variant & LOT Attribution Badges */}
                        <div className="flex flex-wrap items-center gap-1">
                          {mat.variantSuffix ? (
                            <VariantIdentifierChip
                              variant={mat.variantObj}
                              fallbackText={mat.variantSuffix}
                              size="sm"
                              className="max-w-[140px] truncate"
                            />
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-600 font-medium text-[10px]">
                              {isAr ? 'خامة عامة' : 'Generic'}
                            </span>
                          )}

                          {mat.lotNumber && mat.lotNumber !== 'FIFO' ? (
                            <span
                              className="px-1.5 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-900 font-bold text-[10px] inline-flex items-center"
                              title={isAr ? `لوط التوريد المحدد: ${mat.lotNumber}` : `LOT: ${mat.lotNumber}`}
                            >
                              <CopyableCode code={mat.lotNumber} prefix="LOT:" className="text-blue-900 font-bold" />
                            </span>
                          ) : (
                            <span
                              className="px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[10px]"
                              title={isAr ? 'سحب اللوط الأقدم تلقائياً (FIFO)' : 'Auto Oldest (FIFO)'}
                            >
                              FIFO
                            </span>
                          )}

                          <span className="text-[10px] font-mono text-slate-400 ms-auto font-medium" title={mat.orderRefsList.join(', ')}>
                            {mat.orderRefsList.length} {isAr ? 'أوامر' : 'MOs'}
                          </span>
                        </div>

                        {/* Primary Metric: Needed in Large Unit Packs */}
                        <div className="p-2 bg-white/90 rounded-xl border border-black/5 space-y-0.5">
                          <div className="flex justify-between items-baseline">
                            <span className="text-[10px] font-bold text-slate-500">{isAr ? 'المطلوب للخطة:' : 'Required:'}</span>
                            <span className="font-mono font-extrabold text-sm text-blue-900">
                              {mat.totalRequiredLarge} {mat.largeUnitName}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono text-end">
                            {mat.totalRequiredSmall.toLocaleString()} {mat.smallUnit} • ({isAr ? `شدة: ${mat.packagingRatio}` : `Pack: ${mat.packagingRatio}`})
                          </div>
                        </div>

                        {/* Floor vs Company Balances & Deficit */}
                        <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono pt-0.5">
                          <div
                            className="bg-slate-50/80 p-1.5 rounded-lg border border-black/5"
                            title={isAr ? `الرصيد بالصالة: ${mat.floorStockSmall.toLocaleString()} ${mat.smallUnit}` : `Floor: ${mat.floorStockSmall.toLocaleString()}`}
                          >
                            <span className="text-[10px] font-bold text-slate-400 block">{isAr ? 'بالصالة' : 'Floor'}</span>
                            <span className="font-bold text-slate-800">{mat.floorStockLarge} {mat.largeUnitName}</span>
                          </div>

                          <div
                            className="bg-slate-50/80 p-1.5 rounded-lg border border-black/5"
                            title={isAr ? `إجمالي الشركة: ${mat.totalCompanyStockSmall.toLocaleString()} ${mat.smallUnit}` : `Total: ${mat.totalCompanyStockSmall.toLocaleString()}`}
                          >
                            <span className="text-[10px] font-bold text-slate-400 block">{isAr ? 'كلياً بالمخازن' : 'Total'}</span>
                            <span className="font-bold text-slate-800">{mat.totalCompanyStockLarge} {mat.largeUnitName}</span>
                          </div>

                          {isM ? (
                            <div className="col-span-2 pt-1 border-t border-cyan-200/60 flex items-center justify-between text-[10px]">
                              <span
                                className="font-bold text-cyan-900 flex items-center gap-1"
                                title={isAr ? 'تغذية مستمرة بالأنابيب (Flag M)' : 'Continuous pipe feed (Flag M)'}
                              >
                                <span>{isAr ? 'ضخ أنابيب' : 'Pipe Feed'}</span>
                              </span>
                              <span className="font-mono font-bold text-cyan-800">
                                {mat.deficitSmall > 0 ? (
                                  <span>{isAr ? `جاري: ${mat.totalRequiredLarge} ${mat.largeUnitName}` : `Feeding: ${mat.totalRequiredLarge}`}</span>
                                ) : (
                                  <span>{isAr ? 'التانكات مغطية' : 'Tanks Covered'}</span>
                                )}
                              </span>
                            </div>
                          ) : mat.deficitSmall > 0 ? (
                            <div className="col-span-2 pt-1 border-t border-black/5 flex items-center justify-between text-[10px]">
                              <span className="font-bold text-rose-800">{isAr ? 'عجز الصالة:' : 'Floor Deficit:'}</span>
                              <span className="font-mono font-black text-rose-700">
                                -{mat.deficitLarge} {mat.largeUnitName}
                                <span className="text-[10px] font-bold text-slate-500 ms-1">
                                  ({isAr ? `الأقرب: ${mat.deficitLargeCeiled}` : `Ceil: ${mat.deficitLargeCeiled}`})
                                </span>
                              </span>
                            </div>
                          ) : (
                            <div className="col-span-2 pt-1 border-t border-black/5 flex items-center justify-between text-[10px] font-bold text-emerald-800">
                              <span>{isAr ? 'جاهز بالصالة' : 'Floor Ready'}</span>
                              <span className="font-mono">+{mat.diffFloorLarge} {mat.largeUnitName}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Multi-Filter & Search Bar for Production Plan */}
          {(() => {
            const woFilterCount = [
              searchTerm.trim() !== '',
              productFilter !== 'all',
              priorityFilter !== 'all',
              statusFilter !== 'all',
              Boolean(filterDateFrom || filterDateTo),
            ].filter(Boolean).length;

            return (
              <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-600 font-bold">
                    <span>{isAr ? 'أوامر التشغيل' : 'Work Orders'}</span>
                    {woFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchTerm('');
                          setProductFilter('all');
                          setPriorityFilter('all');
                          setStatusFilter('all');
                          setFilterDateFrom('');
                          setFilterDateTo('');
                        }}
                        className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
                        title={isAr ? 'إعادة ضبط كافة الفلاتر' : 'Reset All Filters'}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                      </button>
                    )}
                  </div>

                  <FilterToggleButton
                    size="sm"
                    isOpen={isPlanFiltersOpen}
                    onClick={() => setIsPlanFiltersOpen((v) => !v)}
                    activeCount={woFilterCount}
                    isAr={isAr}
                  />
                </div>

                {isPlanFiltersOpen && (
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 animate-in fade-in duration-150">
                    <div className="flex-1 min-w-[220px] relative">
                      <Search className="h-4 w-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder={isAr ? 'بحث بالأمر أو المنتج أو الكود...' : 'Search WO, product, code...'}
                        className="w-full ps-9 pe-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none transition"
                      />
                      {searchTerm && (
                        <button
                          type="button"
                          onClick={() => setSearchTerm('')}
                          className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="w-48 sm:w-56">
                        <SearchableSelect
                          value={productFilter === 'all' ? '' : productFilter}
                          onChange={(val) => setProductFilter(val || 'all')}
                          options={availableFilterProducts.map((p) => ({
                            value: p.id,
                            label: isAr ? p.nameAr : (p.nameEn || p.nameAr),
                            sublabel: p.id,
                          }))}
                          placeholder={isAr ? 'جميع المنتجات' : 'All Products'}
                          isAr={isAr}
                        />
                      </div>

                      <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200 text-xs">
                        <Calendar className="h-3.5 w-3.5 text-slate-400 ms-1 shrink-0" />
                        <input
                          type="date"
                          value={filterDateFrom}
                          onChange={(e) => setFilterDateFrom(e.target.value)}
                          className="bg-transparent text-[11px] font-bold font-mono text-slate-800 focus:outline-none py-0.5 px-1"
                          title={isAr ? 'من تاريخ' : 'From Date'}
                        />
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                        <input
                          type="date"
                          value={filterDateTo}
                          onChange={(e) => setFilterDateTo(e.target.value)}
                          className="bg-transparent text-[11px] font-bold font-mono text-slate-800 focus:outline-none py-0.5 px-1"
                          title={isAr ? 'إلى تاريخ' : 'To Date'}
                        />
                        {(filterDateFrom || filterDateTo) && (
                          <button
                            type="button"
                            onClick={() => { setFilterDateFrom(''); setFilterDateTo(''); }}
                            className="p-0.5 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-200 transition shrink-0"
                            title={isAr ? 'إلغاء فلتر التاريخ' : 'Clear Date Filter'}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <select
                        value={priorityFilter}
                        onChange={(e) => setPriorityFilter(e.target.value)}
                        className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="all">{isAr ? 'جميع الأولويات' : 'All Priorities'}</option>
                        <option value="urgent">{isAr ? 'مستعجل' : 'Urgent'}</option>
                        <option value="important">{isAr ? 'مهم' : 'Important'}</option>
                        <option value="prep_and_run">{isAr ? 'تجهيز وتشغيل' : 'Prep & Run'}</option>
                        <option value="prep_only">{isAr ? 'تجهيز فقط' : 'Prep Only'}</option>
                        <option value="today">{isAr ? 'خلال اليوم' : 'Today'}</option>
                      </select>

                      <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
                        <option value="scheduled">{isAr ? 'مجدول' : 'Scheduled'}</option>
                        <option value="in_progress">{isAr ? 'قيد التشغيل' : 'In Progress'}</option>
                        <option value="paused">{isAr ? 'متوقف مؤقتاً' : 'Paused'}</option>
                        <option value="completed">{isAr ? 'مكتمل' : 'Completed'}</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ================================================================= */}
          {/* ERA 1: PRESENT (الحاضر: اليوم أو يوم العمل القادم عند الإغلاق)    */}
          {/* ================================================================= */}
          <div className="p-4 bg-white border border-blue-200 rounded-3xl shadow-sm space-y-3.5 ring-1 ring-blue-100">
            <div
              onClick={() => setEraExpandedSections((prev) => ({ ...prev, present: !prev.present }))}
              className="flex flex-wrap items-center justify-between gap-3 cursor-pointer select-none"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-brand-600 text-white rounded-2xl shadow-xs">
                  <Sun className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isTodayShiftEnded
                        ? (isAr ? 'تم ختم وإغلاق وردية اليوم؛ يظهر هنا خطة يوم العمل القادم لتجهيز الخامات والتشغيل.' : "Today's shift sealed. Displaying next scheduled production day for floor staging.")
                        : (isAr ? 'الأوامر المستهدفة للتشغيل الفعلي خلال وردية اليوم.' : "Active production orders targeted for execution during today's shift.")
                    }
                  >
                    <span>
                      {isTodayShiftEnded
                        ? (isAr ? 'خطة اليوم القادم' : 'Next Day Plan')
                        : (isAr ? 'خطة اليوم' : "Today's Plan")}
                    </span>
                    <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-200">
                      {effectivePresentDate}
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="px-3 py-1 bg-blue-50 text-blue-800 border border-blue-200 rounded-xl font-mono text-xs font-black">
                  {eraGroupedOrders.present.length} {isAr ? 'أوامر' : 'orders'}
                </span>
                <div className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition">
                  {eraExpandedSections.present ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </div>
            </div>

            {eraExpandedSections.present && (
              <div className="pt-2 border-t border-slate-100 animate-in fade-in duration-150">
                {renderEraOrdersTable(
                  eraGroupedOrders.present,
                  isAr ? `لا توجد أوامر تشغيل مدرجة لتاريخ الحاضر (${effectivePresentDate}).` : `No orders for present date (${effectivePresentDate}).`
                )}
              </div>
            )}
          </div>

          {/* ================================================================= */}
          {/* ERA 2: FUTURE (المستقبل: مرتبة من القريب إلى البعيد)               */}
          {/* ================================================================= */}
          <div className="p-4 bg-white border border-emerald-200 rounded-3xl shadow-sm space-y-3.5">
            <div
              onClick={() => setEraExpandedSections((prev) => ({ ...prev, future: !prev.future }))}
              className="flex flex-wrap items-center justify-between gap-3 cursor-pointer select-none"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-600 text-white rounded-2xl shadow-xs">
                  <Calendar className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isAr
                        ? 'مرتبة زمنياً تصاعدياً من الأقرب للأبعد، مقسمة إلى: أقرب يوم، الأيام السبعة القادمة، وما بعد ذلك.'
                        : 'Chronological near-to-far schedule, grouped into: Nearest day, Next 7 days, and Beyond.'
                    }
                  >
                    <span>{isAr ? 'الخطط القادمة' : 'Upcoming Plans'}</span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="px-3 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl font-mono text-xs font-black">
                  {eraGroupedOrders.future.all.length} {isAr ? 'أوامر قادمة' : 'upcoming'}
                </span>
                <div className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition">
                  {eraExpandedSections.future ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </div>
            </div>

            {eraExpandedSections.future && (
              <div className="pt-2 border-t border-slate-100 space-y-4 animate-in fade-in duration-150">
                {/* 2.A: Nearest Upcoming Day */}
                <div className="p-3.5 bg-emerald-50/40 border border-emerald-200/80 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, future_nearest: !prev.future_nearest }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900">
                        {isAr ? 'أقرب يوم قادم' : 'Nearest Day'}
                        {eraGroupedOrders.future.nearestDate && (
                          <span className="ms-2 font-mono text-[11px] text-emerald-800 bg-white px-2 py-0.5 rounded border border-emerald-200">
                            {eraGroupedOrders.future.nearestDate}
                          </span>
                        )}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-emerald-900 bg-emerald-100/80 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.future.nearest.length}
                      </span>
                      {eraExpandedSections.future_nearest ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.future_nearest && (
                    <div className="pt-2 border-t border-emerald-100">
                      {renderEraOrdersTable(eraGroupedOrders.future.nearest, isAr ? 'لا توجد أوامر لأقرب يوم قادم.' : 'No orders for nearest upcoming day.')}
                    </div>
                  )}
                </div>

                {/* 2.B: Next 7 Days */}
                <div className="p-3.5 bg-teal-50/30 border border-teal-200/80 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, future_week: !prev.future_week }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-teal-600 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900">
                        {isAr ? 'السبعة أيام القادمة' : 'Next 7 Days'}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-teal-900 bg-teal-100/80 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.future.week.length}
                      </span>
                      {eraExpandedSections.future_week ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.future_week && (
                    <div className="pt-2 border-t border-teal-100">
                      {renderEraOrdersTable(eraGroupedOrders.future.week, isAr ? 'لا توجد أوامر مجدولة خلال الأيام السبعة القادمة.' : 'No orders scheduled in the next 7 days.')}
                    </div>
                  )}
                </div>

                {/* 2.C: Beyond 7 Days */}
                <div className="p-3.5 bg-slate-50/60 border border-slate-200 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, future_beyond: !prev.future_beyond }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-500 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900" title={isAr ? 'الخطط المستقبلية البعيدة بعد 7 أيام' : 'Longer outlook beyond 7 days'}>
                        {isAr ? 'ما بعد 7 أيام' : 'Beyond 7 Days'}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-slate-700 bg-slate-200 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.future.beyond.length}
                      </span>
                      {eraExpandedSections.future_beyond ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.future_beyond && (
                    <div className="pt-2 border-t border-slate-200">
                      {renderEraOrdersTable(eraGroupedOrders.future.beyond, isAr ? 'لا توجد خطط مستقبلية بعيدة مسجلة.' : 'No long-range future plans recorded.')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* ================================================================= */}
          {/* ERA 3: PAST (الماضي: مرتبة من القريب إلى البعيد - الأحدث أولاً)   */}
          {/* ================================================================= */}
          <div className="p-4 bg-white border border-slate-300 rounded-3xl shadow-sm space-y-3.5">
            <div
              onClick={() => setEraExpandedSections((prev) => ({ ...prev, past: !prev.past }))}
              className="flex flex-wrap items-center justify-between gap-3 cursor-pointer select-none"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-slate-700 text-white rounded-2xl shadow-xs">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isAr
                        ? 'مرتبة تنازلياً من الأقرب للماضي (أمس) فالأبعد، مقسمة إلى: أقرب يوم، الأيام السبعة الماضية، والأرشيف الأقدم.'
                        : 'Reverse chronological from nearest past (yesterday) to older, grouped into 3 distinct tiers.'
                    }
                  >
                    <span>{isAr ? 'الأرشيف السابق' : 'Past History'}</span>
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="px-3 py-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-xl font-mono text-xs font-black">
                  {eraGroupedOrders.past.all.length} {isAr ? 'أوامر سابقة' : 'past orders'}
                </span>
                <div className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition">
                  {eraExpandedSections.past ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </div>
            </div>

            {eraExpandedSections.past && (
              <div className="pt-2 border-t border-slate-100 space-y-4 animate-in fade-in duration-150">
                {/* 3.A: Nearest Past Day */}
                <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, past_nearest: !prev.past_nearest }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-700 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900" title={isAr ? 'أمس / آخر وردية مسجلة' : 'Yesterday / Latest past shift'}>
                        {isAr ? 'أقرب يوم سابق' : 'Nearest Past Day'}
                        {eraGroupedOrders.past.nearestDate && (
                          <span className="ms-2 font-mono text-[11px] text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-300">
                            {eraGroupedOrders.past.nearestDate}
                          </span>
                        )}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-slate-800 bg-slate-200 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.past.nearest.length}
                      </span>
                      {eraExpandedSections.past_nearest ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.past_nearest && (
                    <div className="pt-2 border-t border-slate-200">
                      {renderEraOrdersTable(eraGroupedOrders.past.nearest, isAr ? 'لا توجد أوامر لأقرب يوم سابق.' : 'No orders for nearest past day.')}
                    </div>
                  )}
                </div>

                {/* 3.B: Past 7 Days */}
                <div className="p-3.5 bg-slate-50/50 border border-slate-200 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, past_week: !prev.past_week }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-600 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900">
                        {isAr ? 'السبعة أيام السابقة' : 'Past 7 Days'}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-slate-800 bg-slate-200 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.past.week.length}
                      </span>
                      {eraExpandedSections.past_week ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.past_week && (
                    <div className="pt-2 border-t border-slate-200">
                      {renderEraOrdersTable(eraGroupedOrders.past.week, isAr ? 'لا توجد أوامر خلال الأيام السبعة السابقة.' : 'No orders in the past 7 days.')}
                    </div>
                  )}
                </div>

                {/* 3.C: Older History */}
                <div className="p-3.5 bg-slate-50/30 border border-slate-200 rounded-2xl space-y-3">
                  <div
                    onClick={() => setEraExpandedSections((prev) => ({ ...prev, past_beyond: !prev.past_beyond }))}
                    className="flex items-center justify-between cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-400 inline-block"></span>
                      <h4 className="font-bold text-xs text-slate-900" title={isAr ? 'السجلات الأقدم من 7 أيام' : 'Records older than 7 days'}>
                        {isAr ? 'أرشيف أقدم' : 'Older History'}
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-slate-700 bg-slate-200 px-2 py-0.5 rounded-lg">
                        {eraGroupedOrders.past.beyond.length}
                      </span>
                      {eraExpandedSections.past_beyond ? <ChevronUp className="h-3.5 w-3.5 text-slate-500" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-500" />}
                    </div>
                  </div>
                  {eraExpandedSections.past_beyond && (
                    <div className="pt-2 border-t border-slate-200">
                      {renderEraOrdersTable(eraGroupedOrders.past.beyond, isAr ? 'لا توجد سجلات مؤرشفة أقدم.' : 'No older archived records.')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SUB-TAB 2: TODAY'S PRODUCTION & PALLET PASSPORTS (تشغيل اليوم والبالتات)   */}
      {/* ========================================================================= */}
      {activeSubTab === 'today_prod' && (
        <div className="space-y-4 animate-in fade-in duration-150">
          {/* Accumulated Floor Staged Materials Bar */}
          {activeStagedFloorMaterials.length > 0 && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-2xs animate-in fade-in">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-100 text-amber-800 rounded-xl">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div>
                  <div
                    className="font-extrabold text-xs text-amber-950 flex items-center gap-2"
                    title={isAr ? 'تم وضع هذه الخامات جانباً أثناء التشغيل والتصليح ويمكن ترحيلها مجمعاً لمستودع الهوالك أو مرتجعات الموردين.' : 'Accumulated materials staged on the floor ready for bulk transfer to destination warehouse.'}
                  >
                    <span>{isAr ? 'خامات تالفة بالصالة' : 'Staged Floor Scrap'}</span>
                    <span className="px-2 py-0.2 bg-amber-200 text-amber-900 rounded-full font-mono text-[10px] font-bold">
                      {activeStagedFloorMaterials.length} {isAr ? 'بنود' : 'items'}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowStagedScrapModal(true)}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                title={isAr ? 'معاينة وترحيل الخامات التالفة للمستودع' : 'View and transfer staged scrap to warehouse'}
              >
                <Warehouse className="h-4 w-4" />
                <span>{isAr ? 'ترحيل الخامات' : 'Transfer Scrap'}</span>
              </button>
            </div>
          )}

          {/* Shift Break Shortcut Bar on Subtab 2 */}
          {activeShiftBreak ? (
            <div className="p-3.5 bg-linear-to-r from-amber-500/15 via-rose-500/10 to-amber-500/15 border-2 border-amber-400 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-sm animate-in fade-in">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-amber-500 text-white rounded-xl shadow-xs animate-bounce">
                  <Coffee className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="font-black text-sm text-amber-950"
                      title={isAr ? 'خطوط الإنتاج متوقفة مؤقتاً للاستراحة العامة، سيتم احتساب الدقائق كفترة راحة مستبعدة من وقت الإنتاج.' : 'Lines are paused for shift break; minutes are deducted from productive runtime.'}
                    >
                      {isAr ? 'استراحة جارية' : 'Break Active'}
                    </span>
                    <span className="px-2 py-0.5 bg-amber-200 text-amber-900 border border-amber-300 rounded-full font-mono text-xs font-black">
                      {isAr ? `بدأت: ${activeShiftBreak.startTime}` : `Started: ${activeShiftBreak.startTime}`}
                    </span>
                    {activeShiftBreak.notes && (
                      <span className="text-xs text-amber-800 font-bold bg-white/60 px-2 py-0.5 rounded-lg border border-amber-200">
                        {activeShiftBreak.notes}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-amber-900 mt-0.5 font-medium">
                    {isAr
                      ? 'خطوط الإنتاج متوقفة مؤقتاً للاستراحة العامة، سيتم احتساب الدقائق كفترة راحة مستبعدة من وقت الإنتاج.'
                      : 'Lines are paused for shift break; minutes are deducted from productive runtime.'}
                  </div>
                </div>
              </div>

              {/* End Break Controls with Manual Time Input and Quick "Now" Button */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-amber-300 shadow-2xs">
                  <Clock className="h-4 w-4 text-amber-700 shrink-0" />
                  <span className="text-xs font-bold text-slate-700 shrink-0">
                    {isAr ? 'وقت الانتهاء:' : 'End Time:'}
                  </span>
                  <input
                    type="time"
                    value={subtab2BreakTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)))}
                    onChange={(e) => setSubtab2BreakTime(e.target.value)}
                    className="w-24 px-1.5 py-0.5 text-xs font-mono font-black text-center border border-slate-200 rounded-lg bg-amber-50/50 text-slate-900 focus:bg-white focus:ring-1 focus:ring-amber-500"
                    title={isAr ? 'تحديد وقت انتهاء الراحة يدوياً' : 'Set break end time manually'}
                  />
                  <button
                    type="button"
                    onClick={() => setSubtab2BreakTime(minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))))}
                    className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-[10px] font-black transition cursor-pointer"
                    title={isAr ? 'ضبط على الوقت الحالي الآن' : 'Set to current time'}
                  >
                    {isAr ? 'الآن' : 'Now'}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleEndActiveBreakFromSubtab2}
                  className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-extrabold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title={isAr ? 'إنهاء الاستراحة واستئناف العمل' : 'End break and resume production'}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'إنهاء الاستراحة' : 'End Break'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3 bg-linear-to-r from-amber-50/60 via-white to-amber-50/40 border border-amber-200/80 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-100 text-amber-800 rounded-xl">
                  <Coffee className="h-4 w-4" />
                </div>
                <div>
                  <div
                    className="font-extrabold text-xs text-slate-800 flex items-center gap-2"
                    title={isAr ? 'تسجيل توقف الصالة للغداء أو الصلاة' : 'Log lunch/prayer break for floor'}
                  >
                    <span>{isAr ? 'استراحة الوردية' : 'Shift Break'}</span>
                  </div>
                </div>
              </div>

              {/* Start Break Controls with Manual Time Input, Quick "Now" Button, Notes, and Start Button */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-slate-300 shadow-2xs">
                  <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  <span className="text-[11px] font-bold text-slate-600 shrink-0">
                    {isAr ? 'وقت البدء:' : 'Start:'}
                  </span>
                  <input
                    type="time"
                    value={subtab2BreakTime || minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)))}
                    onChange={(e) => setSubtab2BreakTime(e.target.value)}
                    className="w-20 px-1 py-0.5 text-xs font-mono font-black text-center border border-slate-200 rounded-lg bg-slate-50 text-slate-900 focus:bg-white"
                    title={isAr ? 'تحديد وقت بدء الراحة يدوياً' : 'Set start time manually'}
                  />
                  <button
                    type="button"
                    onClick={() => setSubtab2BreakTime(minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))))}
                    className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg text-[10px] font-black transition cursor-pointer"
                    title={isAr ? 'ضبط على الوقت الحالي الآن' : 'Set to current time'}
                  >
                    {isAr ? 'الآن' : 'Now'}
                  </button>
                </div>

                <input
                  type="text"
                  placeholder={isAr ? 'بيان الراحة (مثال: غداء / صلاة)...' : 'Break notes (e.g. lunch)...'}
                  value={subtab2BreakNotes}
                  onChange={(e) => setSubtab2BreakNotes(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-xl bg-white text-slate-800 w-36 sm:w-48 placeholder:text-slate-400 focus:ring-1 focus:ring-amber-500"
                />

                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleStartActiveBreakFromSubtab2}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title={isAr ? 'بدء استراحة الوردية وتوثيق وقت البدء' : 'Start shift break'}
                >
                  <Coffee className="h-3.5 w-3.5" />
                  <span>{isAr ? 'بدء استراحة' : 'Start Break'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4">
            {sortedSubtab2Orders.map((order, orderIdx) => {
              const feasibility = sequentialPlanFeasibilityMap[order.id] || evaluateBomFeasibility(order.bomRecipeId, order.plannedQtyLarge, order.componentSelections);
              const pallets = order.pallets || [];
              const ratio = Number(order.packagingRatio) || 12;

              const prod = finishedProducts.find((p) => p.code === order.finishedProductId);
              const opt = prod?.packagingOptions?.find((o) => o.suffix === order.packagingOptionSuffix || o.code === order.packagingOptionCode);
              const cardImage = opt?.imageFile || prod?.imageFile || order.imageUrl;

              // Actual and planned quantities tracked in larger unit, rounded to 2 decimal places
              const actualProducedLarge = order.totalProducedQtyLarge != null
                ? Number(order.totalProducedQtyLarge)
                : (pallets.length > 0
                    ? pallets.reduce((sum, p) => sum + (Number(p.qtyLarge) || (Number(p.qtySmall || 0) / ratio) || 0), 0)
                    : (Number(order.totalProducedQtySmall || 0) / ratio));

              const plannedLarge = Number(order.plannedQtyLarge) || (Number(order.plannedQtySmall || 0) / ratio) || 0;
              const roundedActualLarge = Number(actualProducedLarge.toFixed(2));
              const roundedPlannedLarge = Number(plannedLarge.toFixed(2));

              const completionPct = plannedLarge > 0
                ? Math.min(100, Number(((actualProducedLarge / plannedLarge) * 100).toFixed(2)))
                : (order.completionPercentage || 0);

              const largeUnit = order.outputLargeUnit || (isAr ? 'كرتونة' : 'Carton');

              // Status states
              const isRunning = order.status === 'in_progress';
              const isPaused = order.status === 'paused';
              const isCompleted = order.status === 'completed';

              let statusRibbonBg = 'bg-slate-300 text-slate-700';
              let statusLabel = isAr ? 'بانتظار البدء' : 'READY';

              if (isRunning) {
                statusRibbonBg = 'bg-emerald-600 text-white';
                statusLabel = isAr ? 'قيد التشغيل' : 'RUNNING';
              } else if (isPaused) {
                statusRibbonBg = 'bg-amber-500 text-white';
                statusLabel = isAr ? 'متوقف مؤقتاً' : 'PAUSED';
              } else if (isCompleted) {
                statusRibbonBg = 'bg-brand-600 text-white';
                statusLabel = isAr ? 'مكتمل' : 'COMPLETED';
              }

              // Donut chart variables
              const completionPctClamped = Math.min(100, Math.max(0, completionPct));
              const donutRadius = 20;
              const donutCircumference = 2 * Math.PI * donutRadius;
              const strokeDashoffset = donutCircumference - (completionPctClamped / 100) * donutCircumference;

              let progressColor = '#f59e0b'; // Amber < 30%
              let progressColorClass = 'text-amber-600';
              if (completionPctClamped >= 80) {
                progressColor = '#10b981'; // Green >= 80%
                progressColorClass = 'text-emerald-600';
              } else if (completionPctClamped >= 30) {
                progressColor = '#3b82f6'; // Blue 30% - 80%
                progressColorClass = 'text-blue-600';
              }

              const currentSeq = order.importanceRank || (orderIdx + 1);

              // Priority & Quantity Exactness Badge Info
              const priorityInfo = getOrderPriorityInfo(order, isAr);
              const exactnessInfo = getOrderExactnessInfo(order, isAr);

              const isNotesExpanded = !!expandedNotesOrders[order.id];

              return (
                <div
                  key={order.id}
                  className={`relative flex flex-row overflow-hidden rounded-3xl border-2 shadow-md hover:shadow-lg transition-all ${
                    isCompleted
                      ? 'opacity-75 grayscale-[20%] border-slate-200 bg-slate-50/50'
                      : isRunning
                      ? 'border-emerald-400 ring-2 ring-emerald-100 bg-white'
                      : isPaused
                      ? 'border-amber-300 bg-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {/* Vertical 90-degree Rotated Status Ribbon on Leading Edge */}
                  <div
                    className={`w-9 shrink-0 flex items-center justify-center select-none ${statusRibbonBg}`}
                    title={statusLabel}
                  >
                    <span
                      style={{ writingMode: 'vertical-rl' }}
                      className="transform rotate-180 font-black text-[11px] tracking-wider uppercase whitespace-nowrap py-4"
                    >
                      {statusLabel}
                    </span>
                  </div>

                  {/* Card Main Body */}
                  <div className="flex-1 p-4 sm:p-5 space-y-4 min-w-0">
                    {/* Past Date Lockdown Banner */}
                    {isOrderPastDate(order) && (
                      <div className={`flex items-center justify-between px-3.5 py-1.5 rounded-xl text-xs font-bold ${
                        isOrderLocked(order) ? 'bg-slate-100 text-slate-700 border border-slate-300' : 'bg-amber-50 text-amber-900 border border-amber-300'
                      }`}>
                        <div className="flex items-center gap-1.5">
                          {isOrderLocked(order) ? <Lock className="h-3.5 w-3.5 text-slate-500" /> : <Unlock className="h-3.5 w-3.5 text-amber-600" />}
                          <span>
                            {isOrderLocked(order)
                              ? (isAr ? 'أمر تشغيل سابق ومؤرشف (للقراءة فقط - مقفل ضد إدخال البالتات والتعديل)' : 'Past Order (Locked - Read Only)')
                              : (isAr ? 'أمر تشغيل سابق (متاح للتعديل بصلاحية المسؤول العام)' : 'Past Order (Editable by General Admin)')}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">{order.planDate || order.productionDate}</span>
                      </div>
                    )}

                    {/* Order Execution Header */}
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      {/* Header Start: Identity, Thumbnail & Tags */}
                      <div className="flex items-center gap-3 min-w-0">
                        {/* High-Contrast Floating Sequence Badge */}
                        <span
                          className="font-mono text-xs font-black px-2 py-1 rounded-lg bg-indigo-950 text-white shadow-2xs shrink-0"
                          title={isAr ? `ترتيب الخطة: #${currentSeq}` : `Plan sequence: #${currentSeq}`}
                        >
                          #{currentSeq}
                        </span>

                        {/* Contained Thumbnail with Lightbox Popover Preview */}
                        {cardImage && (
                          <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden group/img">
                            <img
                              src={cardImage}
                              alt={order.productNameAr}
                              onClick={() => setImagePreviewModal({
                                url: cardImage,
                                title: `${order.productNameAr} - ${order.packagingOptionNameAr || ''}`,
                                subtitle: `${order.finishedProductId || ''} • ${order.packagingOptionCode || ''}`
                              })}
                              className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                              title={isAr ? 'انقر لعرض الصورة بالحجم الكامل' : 'Click to preview image'}
                            />
                          </div>
                        )}

                        <div className="space-y-1 min-w-0">
                          {/* Primary Product Identity & Packaging Option */}
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-extrabold text-slate-900 text-base leading-snug flex items-center gap-2">
                              <span>{order.productNameAr}</span>
                              {(() => {
                                const prodMatch = finishedProducts.find(
                                  (fp) => fp.code === order.finishedProductId || fp.id === order.finishedProductId
                                );
                                const optLbl = resolveDisplayPackingOptionLabel({
                                  product: prodMatch,
                                  suffix: order.packagingOptionSuffix,
                                  rawNameAr: order.packagingOptionNameAr,
                                  isAr: true,
                                });
                                return optLbl ? (
                                  <>
                                    <span className="text-slate-400 font-normal">•</span>
                                    <span className="text-indigo-900 font-bold">{optLbl}</span>
                                  </>
                                ) : null;
                              })()}
                            </h4>
                            {order.isRework && (
                              <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-lg text-[11px] flex items-center gap-1">
                                <Wrench className="h-3 w-3 text-amber-700" />
                                <span>{isAr ? 'أمر تصليح ومرتجع' : 'Rework Order'}</span>
                              </span>
                            )}
                          </div>

                          {/* Order Code + Feasibility Pill + Rework Return Info */}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <CopyableCode
                              code={order.orderNumber}
                              prefix="#"
                              className="bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 text-slate-600 font-semibold"
                            />
                            {order.finishedProductId && (
                              <CopyableCode code={order.finishedProductId} />
                            )}
                            <button
                              type="button"
                              onClick={() => setFeasibilityModalData({ order, feasibility })}
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-bold transition-all shadow-2xs hover:scale-105 cursor-pointer ${
                                feasibility.status === 'floor_ready'
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : feasibility.status === 'transfer_needed'
                                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 animate-pulse'
                              }`}
                              title={isAr ? 'انقر لعرض تفاصيل توفر خامات الـ BOM' : 'Click to inspect BOM component breakdown'}
                            >
                              <CircleDot className="h-2.5 w-2.5" />
                              <span>{isAr ? feasibility.labelAr : (feasibility.labelEn || feasibility.labelAr)}</span>
                              <Eye className="h-2.5 w-2.5 opacity-60 ms-0.5" />
                            </button>

                            {order.isRework && (() => {
                              const orig = getOriginalReturnQty(order);
                              return orig ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 text-purple-900 border border-purple-200 rounded-lg text-[10px] font-bold">
                                  <RotateCcw className="h-3 w-3 text-purple-600" />
                                  <span>{isAr ? 'أصل المرتجع:' : 'Orig Return:'}</span>
                                  <b className="font-mono">{orig.qtyLarge} {orig.largeUnit}</b>
                                </span>
                              ) : null;
                            })()}
                          </div>
                        </div>
                      </div>

                      {/* Header Middle: "View Notes" Badge */}
                      {order.notes && (
                        <div className="flex items-center justify-start xl:justify-center shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedNotesOrders(prev => ({ ...prev, [order.id]: !prev[order.id] }))}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition shadow-2xs cursor-pointer ${
                              isNotesExpanded
                                ? 'bg-amber-600 text-white shadow-xs'
                                : 'bg-amber-100/90 hover:bg-amber-200 text-amber-900 border border-amber-300'
                            }`}
                            title={isAr ? 'عرض أو إخفاء ملاحظات وتوجيهات التشغيل' : 'Toggle batch notes'}
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>{isAr ? 'عرض الملاحظات' : 'View Notes'}</span>
                            <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${isNotesExpanded ? 'rotate-180' : ''}`} />
                          </button>
                        </div>
                      )}

                      {/* Header End Side: Plan Rules Chips + Quantity Chips + Circular Donut Chart */}
                      <div className="flex flex-wrap items-center gap-2.5 shrink-0 self-start xl:self-center">
                        {/* Plan Rules Chips Column (Priority & Exactness) */}
                        <div className="flex flex-col justify-between h-14 shrink-0">
                          {/* Upper chip: Priority */}
                          <div
                            className={`h-[26px] px-2.5 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${priorityInfo.cls}`}
                            title={isAr ? `أولوية الخطة: ${priorityInfo.label}` : `Plan Priority: ${priorityInfo.label}`}
                          >
                            {priorityInfo.icon}
                            <span>{priorityInfo.label}</span>
                          </div>

                          {/* Lower chip: Quantity Exactness */}
                          <div
                            className={`h-[26px] px-2.5 border rounded-lg text-[10px] font-bold flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${exactnessInfo.cls}`}
                            title={isAr ? `معيار مطابقة الكمية: ${exactnessInfo.label}` : `Quantity Exactness: ${exactnessInfo.label}`}
                          >
                            {exactnessInfo.icon}
                            <span>{exactnessInfo.label}</span>
                          </div>
                        </div>

                        {/* Quantity Chips Column (Complete Qty & Target Qty) */}
                        <div className="flex flex-col justify-between h-14 shrink-0">
                          {/* Upper chip: Complete qty */}
                          <div className="h-[26px] px-2.5 bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-lg text-[10px] font-bold flex items-center justify-between gap-2 shadow-2xs whitespace-nowrap">
                            <span className="text-emerald-700/80 font-medium">{isAr ? 'المنجز:' : 'Complete:'}</span>
                            <div className="flex items-baseline gap-1">
                              <span className="font-mono font-extrabold text-emerald-950">
                                {roundedActualLarge.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                              </span>
                              <span className="text-[10px] text-emerald-700 font-semibold">{largeUnit}</span>
                            </div>
                          </div>

                          {/* Lower chip: Target qty */}
                          <div className="h-[26px] px-2.5 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-[10px] font-bold flex items-center justify-between gap-2 shadow-2xs whitespace-nowrap">
                            <span className="text-slate-500 font-medium">{isAr ? 'المستهدف:' : 'Target:'}</span>
                            <div className="flex items-baseline gap-1">
                              <span className="font-mono font-extrabold text-slate-900">
                                {roundedPlannedLarge.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                              </span>
                              <span className="text-[10px] text-slate-500 font-semibold">{largeUnit}</span>
                            </div>
                          </div>
                        </div>

                        {/* Circular Donut Chart with % in Center */}
                        <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
                          <svg className="w-14 h-14 -rotate-90 transform" viewBox="0 0 48 48">
                            <circle
                              cx="24"
                              cy="24"
                              r={donutRadius}
                              className="stroke-slate-200"
                              strokeWidth="4"
                              fill="transparent"
                            />
                            <circle
                              cx="24"
                              cy="24"
                              r={donutRadius}
                              stroke={progressColor}
                              strokeWidth="4"
                              strokeDasharray={donutCircumference}
                              strokeDashoffset={strokeDashoffset}
                              strokeLinecap="round"
                              fill="transparent"
                              className="transition-all duration-500 ease-out"
                            />
                          </svg>
                          {/* Center Content: % Completed */}
                          <div className="absolute inset-0 flex items-center justify-center select-none pointer-events-none">
                            <span className={`font-mono font-black text-xs leading-none ${progressColorClass}`}>
                              {completionPct.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}%
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Inline Expanded Notes Section (Full Width, Untruncated) */}
                    {order.notes && isNotesExpanded && (
                      <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl shadow-2xs space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-150 select-text">
                        <div className="flex items-center justify-between border-b border-amber-200/60 pb-1">
                          <span className="text-[11px] font-extrabold text-amber-900 flex items-center gap-1.5">
                            <FileText className="h-3.5 w-3.5 text-amber-700" />
                            <span>{isAr ? 'ملاحظات وتوجيهات أمر التشغيل' : 'Production Batch Notes & Instructions'}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedNotesOrders(prev => ({ ...prev, [order.id]: false }))}
                            className="text-amber-700 hover:text-amber-900 p-0.5 rounded transition cursor-pointer"
                            title={isAr ? 'إغلاق الملاحظات' : 'Close notes'}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-amber-950 font-medium leading-relaxed whitespace-pre-wrap">
                          {order.notes}
                        </p>
                      </div>
                    )}

                    {/* Split Control Bar */}
                    <div className="p-3 bg-linear-to-r from-slate-50 via-indigo-50/20 to-slate-50 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
                      {/* Side A: Execution Timer Controls & Crew Adjuster */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        {!isOrderLocked(order) && order.status !== 'completed' && (
                          <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-xl border border-slate-300 shadow-2xs">
                            <Clock className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                            <span className="text-[10px] font-bold text-slate-500 shrink-0 hidden sm:inline">
                              {isAr ? 'الوقت:' : 'Time:'}
                            </span>
                            <input
                              type="time"
                              value={orderActionTimes[order.id] ?? minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)))}
                              onChange={(e) => {
                                const val = e.target.value;
                                setOrderActionTimes((prev) => ({ ...prev, [order.id]: val }));
                              }}
                              className="w-[72px] px-1 py-0.5 text-xs font-mono font-black text-center border border-slate-200 rounded-md bg-slate-50 text-slate-900 focus:bg-white"
                              title={isAr ? 'تحديد وقت الإجراء يدوياً' : 'Set action time manually'}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const cur = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
                                setOrderActionTimes((prev) => ({ ...prev, [order.id]: cur }));
                              }}
                              className="px-1.5 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md text-[10px] font-black transition cursor-pointer"
                              title={isAr ? 'ضبط على التوقيت الحالي الآن' : 'Set to current time'}
                            >
                              {isAr ? 'الآن' : 'Now'}
                            </button>
                          </div>
                        )}

                        {/* Timer Action Buttons */}
                        {!isOrderLocked(order) && (
                          <div className="flex items-center gap-1.5">
                            {order.status !== 'completed' && !hasOrderTimeRecorded(order) && (
                              <button
                                type="button"
                                onClick={() => handleStartOrder(order, orderActionTimes[order.id])}
                                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                                title={isAr ? 'بدء تشغيل أمر الإنتاج واحتساب دقائق العمل' : 'Start floor execution'}
                              >
                                <Play className="h-3.5 w-3.5 fill-current" />
                                <span>{isAr ? 'بدء التشغيل' : 'Start Run'}</span>
                              </button>
                            )}

                            {order.status === 'in_progress' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handlePauseOrder(order, orderActionTimes[order.id])}
                                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer"
                                  title={isAr ? 'إيقاف تشغيل الأمر مؤقتاً' : 'Pause execution'}
                                >
                                  <Pause className="h-3.5 w-3.5 fill-current" />
                                  <span>{isAr ? 'إيقاف مؤقت' : 'Pause'}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleInitiateCompleteOrder(order, orderActionTimes[order.id])}
                                  className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer"
                                  title={isAr ? 'إنهاء التشغيل وإغلاق الوقت' : 'Complete execution'}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>{isAr ? 'إنهاء التشغيل' : 'Complete'}</span>
                                </button>
                              </>
                            )}

                            {order.status !== 'completed' && order.status !== 'in_progress' && hasOrderTimeRecorded(order) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleResumeOrder(order, orderActionTimes[order.id])}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer"
                                  title={isAr ? 'استئناف تشغيل أمر الإنتاج' : 'Resume execution'}
                                >
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                  <span>{isAr ? 'استئناف' : 'Resume'}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleInitiateCompleteOrder(order, orderActionTimes[order.id])}
                                  className="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1 cursor-pointer"
                                  title={isAr ? 'إنهاء التشغيل وإغلاق الوقت' : 'Complete execution'}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>{isAr ? 'إنهاء التشغيل' : 'Complete'}</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}

                        {/* Crew Count Adjuster with Distinctive SOP Styling */}
                        {(() => {
                          const currentCrewCount = getOrderCrewCount(order);
                          const sopUniqueWorkers = getOrderSopUniqueWorkers(order);
                          const sopUniqueCount = sopUniqueWorkers.length;
                          const isMatchingSop = sopUniqueCount > 0 && currentCrewCount === sopUniqueCount;
                          const isCustomizedFromSop = sopUniqueCount > 0 && currentCrewCount !== sopUniqueCount;
                          const isLocked = isOrderLocked(order) || order.status === 'completed';

                          const sopNamesList = sopUniqueWorkers.map((w) => w.name).filter(Boolean).join(isAr ? '، ' : ', ');

                          return (
                            <div
                              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl transition-all shadow-2xs border ${
                                isMatchingSop
                                  ? 'bg-linear-to-r from-indigo-50/90 via-purple-50/60 to-indigo-50/90 border-indigo-200/90 ring-1 ring-indigo-200/60'
                                  : isCustomizedFromSop
                                  ? 'bg-amber-50/60 border-amber-200/80 text-slate-700'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                              title={
                                isMatchingSop
                                  ? (isAr
                                      ? `طاقم العمل مطابق للعمال المعينين في خطوات التشغيل (SOP) بدون تكرار (${sopUniqueCount} عمال): ${sopNamesList}`
                                      : `Crew matches SOP assigned staff (${sopUniqueCount} unique staff): ${sopNamesList}`)
                                  : isCustomizedFromSop
                                  ? (isAr
                                      ? `تم تعديل الطاقم يدوياً إلى (${currentCrewCount} عمال)، بينما طاقم الـ SOP المعتمد هو (${sopUniqueCount} عمال): ${sopNamesList}`
                                      : `Manually adjusted to (${currentCrewCount} workers), SOP assigned crew is (${sopUniqueCount}): ${sopNamesList}`)
                                  : (isAr ? 'عدد طاقم العمل المسجل' : 'Crew count')
                              }
                            >
                              <span className="text-[11px] font-bold flex items-center gap-1">
                                <Users className={`h-3.5 w-3.5 ${isMatchingSop ? 'text-indigo-600' : 'text-slate-500'}`} />
                                <span className={isMatchingSop ? 'text-indigo-950 font-extrabold' : 'text-slate-600'}>
                                  {isAr ? 'طاقم العمل:' : 'Crew:'}
                                </span>
                              </span>

                              {isMatchingSop && (
                                <span
                                  className="px-1.5 py-0.5 rounded-md text-[10px] font-black tracking-wider uppercase bg-indigo-600 text-white shadow-2xs select-none"
                                  title={isAr ? `طاقم مطابق لخطوات الـ SOP (${sopUniqueCount} عمال)` : `Matches SOP (${sopUniqueCount} staff)`}
                                >
                                  SOP
                                </span>
                              )}

                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCrewCount(order, -1)}
                                  disabled={currentCrewCount <= 1}
                                  className={`w-5 h-5 rounded-md border font-bold flex items-center justify-center text-xs disabled:opacity-30 cursor-pointer transition shadow-2xs ${
                                    isMatchingSop
                                      ? 'bg-white hover:bg-indigo-50 text-indigo-950 border-indigo-200'
                                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                  }`}
                                  title={isAr ? 'تقليل العمالة' : 'Decrease crew'}
                                >
                                  -
                                </button>
                              )}

                              <span
                                className={`font-mono font-black text-xs px-1.5 py-0.5 rounded-md min-w-5 text-center transition ${
                                  isMatchingSop
                                    ? 'bg-white text-indigo-950 border border-indigo-200 shadow-2xs font-extrabold'
                                    : 'text-slate-900'
                                }`}
                              >
                                {currentCrewCount}
                              </span>

                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCrewCount(order, 1)}
                                  className={`w-5 h-5 rounded-md border font-bold flex items-center justify-center text-xs cursor-pointer transition shadow-2xs ${
                                    isMatchingSop
                                      ? 'bg-white hover:bg-indigo-50 text-indigo-950 border-indigo-200'
                                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                  }`}
                                  title={isAr ? 'زيادة العمالة' : 'Increase crew'}
                                >
                                  +
                                </button>
                              )}

                              <span
                                className={`text-[10px] font-semibold ${
                                  isMatchingSop ? 'text-indigo-700' : 'text-slate-400'
                                }`}
                              >
                                {isAr ? 'عمال' : 'workers'}
                              </span>

                              {isCustomizedFromSop && !isLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleResetCrewToSop(order)}
                                  className="ms-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 transition flex items-center gap-0.5 cursor-pointer shadow-2xs"
                                  title={isAr ? `استعادة طاقم الـ SOP المعتمد (${sopUniqueCount} عمال)` : `Reset to SOP crew (${sopUniqueCount} workers)`}
                                >
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  <span>{isAr ? `SOP: ${sopUniqueCount}` : `SOP: ${sopUniqueCount}`}</span>
                                </button>
                              )}
                            </div>
                          );
                        })()}

                        {/* Runtime Counter */}
                        {(() => {
                          const segs = order.segments || [];
                          const nowTimeStr = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
                          const totalMins = segs.reduce((sum, s) => {
                            const eTime = s.endTime || (s.status === 'Active' ? nowTimeStr : s.startTime);
                            return sum + calculateDuration(s.startTime, eTime);
                          }, 0);
                          return totalMins > 0 ? (
                            <div className="flex items-center gap-1 text-xs font-mono font-bold text-slate-700 bg-white px-2.5 py-1 rounded-xl border border-slate-200 shadow-2xs">
                              <Clock className="h-3.5 w-3.5 text-slate-400" />
                              <span>{formatDuration(totalMins, isAr)}</span>
                            </div>
                          ) : null;
                        })()}
                      </div>

                      {/* Side B: Floor Actions (Rework Matrix + Log Scrap + Smart Add Pallet) */}
                      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        {/* Rework Reconciliation Button for Rework Orders */}
                        {order.isRework && (
                          <button
                            type="button"
                            onClick={() => handleOpenReconcileRework(order)}
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                            title={isAr ? 'تسوية خامات ومطابقة أمر التصليح (BOM Reconciliation Matrix)' : 'Reconcile Rework Matrix'}
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>{isAr ? 'تسوية التصليح' : 'Reconcile'}</span>
                          </button>
                        )}

                        {/* Log Scrap Button */}
                        {!isOrderLocked(order) && (
                          <button
                            type="button"
                            onClick={() => handleOpenLogFloorScrap(order)}
                            className="h-8 px-2.5 py-1 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-600 border border-slate-200 hover:border-rose-200 rounded-xl text-[11px] font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                            title={isAr ? 'تسجيل هالك أو مرتجع للمورد ووضعه جانباً بالصالة' : 'Log scrap / vendor return on floor'}
                          >
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
                            <span>{isAr ? 'تسجيل هالك' : 'Log Scrap'}</span>
                          </button>
                        )}

                        {/* Smart Add Pallet Button */}
                        {isOrderLocked(order) ? (
                          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-300 rounded-xl text-xs font-bold text-slate-600 shrink-0">
                            <Lock className="h-3.5 w-3.5 text-slate-500" />
                            <span>{isAr ? 'أمر سابق مقفل' : 'Archived & Locked'}</span>
                          </div>
                        ) : isRunning ? (
                          <button
                            type="button"
                            onClick={() => handleOpenAddPallet(order)}
                            className="px-3.5 py-2 min-h-[38px] bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                            title={isAr ? 'إدراج باليتة جديدة وتعيين طاقم العمل' : 'Add a new pallet and assign crew'}
                          >
                            <Plus className="h-4 w-4" />
                            <span>{isAr ? 'إضافة باليتة' : 'Add Pallet'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="px-3.5 py-2 min-h-[38px] bg-slate-100 text-slate-400 border border-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-not-allowed opacity-80"
                            title={isAr ? 'يجب بدء أو استئناف تشغيل الأمر أولاً لإدراج البالتات' : 'Start or resume timer to add pallets'}
                          >
                            <Plus className="h-4 w-4 opacity-50" />
                            <span>{isAr ? 'إضافة باليتة' : 'Add Pallet'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                  {/* Serialized Pallets Registry - Compact Square Pallet Subcards */}
                  <div className="space-y-2 pt-1 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Boxes className="h-3.5 w-3.5 text-indigo-600" />
                        <span>{isAr ? `بالتات التشغيل المنجزة (${pallets.length} بالتات):` : `Completed Pallets (${pallets.length}):`}</span>
                      </span>
                      {pallets.length > 0 && (
                        <span className="text-[11px] text-slate-400 font-medium">
                          {isAr ? 'انقر على أي باليتة لعرض تفاصيلها وطاقمها' : 'Click any pallet for passport details'}
                        </span>
                      )}
                    </div>

                    {pallets.length === 0 ? (
                      <div className="p-6 bg-slate-50 border border-slate-200 rounded-2xl text-center text-xs text-slate-400">
                        {isAr ? 'لم يتم إنتاج أو رص أي بالتات لهذا الصنف بعد. انقر على "+ إدراج باليتة جديدة".' : 'No pallets produced yet.'}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2.5">
                        {pallets.map((pallet, pIdx) => {
                          const isTransferred = pallet.stagingStatus === 'transferred_to_fg' || pallet.status === 'transferred_to_fg';
                          const isWaiting = Boolean(pallet.isWaitingMaterials || pallet.status === 'waiting_materials' || pallet.stagingStatus === 'waiting_materials');
                          const stockCheck = isWaiting ? checkPalletStockAvailability(order, pallet) : null;
                          const isSufficient = stockCheck ? stockCheck.isSufficient : false;

                          let cardBorderBg = 'bg-white hover:bg-indigo-50/50 border-2 border-slate-200 hover:border-indigo-500';
                          if (isWaiting) {
                            cardBorderBg = isSufficient
                              ? 'bg-emerald-50/40 hover:bg-emerald-50/70 border-2 border-dashed border-emerald-500'
                              : 'bg-amber-50/40 hover:bg-amber-50/70 border-2 border-dashed border-amber-500';
                          }

                          return (
                            <div
                              key={pallet.palletId || pIdx}
                              onClick={() => setInspectPalletModal({ order, pallet, pIdx })}
                              className={`w-28 min-h-28 p-2 rounded-2xl shadow-2xs hover:shadow-md transition-all cursor-pointer flex flex-col justify-between select-none group relative ${cardBorderBg}`}
                              title={
                                isWaiting
                                  ? (isSufficient
                                      ? (isAr ? `الباليتة #${pallet.palletNumber || pIdx + 1}: الخامات أصبحت متوفرة وجاهزة للصرف!` : `Pallet #${pallet.palletNumber || pIdx + 1}: Stock Ready!`)
                                      : (isAr ? `الباليتة #${pallet.palletNumber || pIdx + 1}: عجز خامات - انقر لعرض التفاصيل` : `Pallet #${pallet.palletNumber || pIdx + 1}: Material Shortage - Click to inspect`))
                                  : (isAr ? `انقر لعرض تفاصيل الباليتة #${pallet.palletNumber || pIdx + 1}` : `Click to inspect Pallet #${pallet.palletNumber || pIdx + 1}`)
                              }
                            >
                              {/* Top Row: Pallet Number + QC status indicator / locked / photo icon / Waiting Materials Chip */}
                              <div className="flex items-center justify-between w-full gap-1">
                                <span className={`font-mono font-black text-xs px-1.5 py-0.5 rounded-md transition-colors ${
                                  isWaiting
                                    ? (isSufficient ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')
                                    : 'text-indigo-700 bg-indigo-50 group-hover:bg-indigo-600 group-hover:text-white'
                                }`}>
                                  #{pallet.palletNumber || pIdx + 1}
                                </span>

                                <div className="flex items-center gap-1">
                                  {isWaiting ? (
                                    !isSufficient ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleShowPalletShortagesAlert(pallet, stockCheck);
                                        }}
                                        className="relative flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black shadow-xs cursor-pointer animate-pulse transition shrink-0"
                                        title={isAr ? 'عجز خامات! انقر لعرض تفاصيل النواقص بالضبط' : 'Material Deficit! Click to see exact shortage'}
                                      >
                                        <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0 animate-ping" />
                                        <span>{isAr ? 'عجز خامات' : 'Shortage'}</span>
                                      </button>
                                    ) : (
                                      <div
                                        className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black shadow-xs shrink-0"
                                        title={isAr ? 'الخامات متوفرة الآن وجاهزة للصرف' : 'Materials now available on floor'}
                                      >
                                        <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
                                        <span>{isAr ? 'جاهز' : 'Ready'}</span>
                                      </div>
                                    )
                                  ) : (
                                    <>
                                      {pallet.imageUrl && (
                                        <Camera className="h-3 w-3 text-emerald-600" title={isAr ? 'تحتوي صورة' : 'Has photo'} />
                                      )}
                                      {isTransferred ? (
                                        <Lock className="h-3 w-3 text-slate-400" title={isAr ? 'بالمستودع (مقفل)' : 'In FG'} />
                                      ) : (
                                        <span
                                          className={`h-2 w-2 rounded-full ${pallet.qcStatus === 'passed' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                                          title={pallet.qcStatus === 'passed' ? 'QC Passed' : (pallet.qcStatus || 'QC')}
                                        />
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Middle: Quantity */}
                              <div className="text-center my-1">
                                <div className="font-mono font-black text-sm text-slate-900 leading-tight">
                                  {pallet.qtyLarge}
                                </div>
                                <div className="text-[10px] font-bold text-slate-500 leading-none mt-0.5">
                                  {order.outputLargeUnit || (isAr ? 'كرتونة' : 'Carton')}
                                </div>
                              </div>

                              {/* Bottom: Action Button if Sufficient OR Normal Meta */}
                              {isWaiting && isSufficient ? (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeductAndStagePallet(order, pallet, pIdx);
                                  }}
                                  className="w-full py-1 px-1 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs flex items-center justify-center gap-1 transition cursor-pointer disabled:opacity-40"
                                  title={isAr ? 'انقر لصرف الخامات ونقل الباليتة للتام الجاهز للترحيل' : 'Click to deduct materials and stage to FG'}
                                >
                                  <Zap className="h-3 w-3 text-amber-300 shrink-0" />
                                  <span className="truncate">{isAr ? 'صرف وترحيل' : 'Stage to FG'}</span>
                                </button>
                              ) : (
                                <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500 bg-slate-50/80 rounded-md px-1 py-0.5 w-full">
                                  <span className="flex items-center gap-0.5 truncate">
                                    <Clock className="h-2.5 w-2.5 text-slate-400 shrink-0" />
                                    <span>{pallet.endTime || pallet.startTime || '--:--'}</span>
                                  </span>
                                  {isWaiting ? (
                                    <span className="text-[10px] px-1 py-0.2 rounded font-bold shrink-0 bg-amber-100 text-amber-800" title={isAr ? 'بانتظار توفر الخامات' : 'Waiting Materials'}>
                                      {isAr ? 'معلقة' : 'Wait'}
                                    </span>
                                  ) : (
                                    <span
                                      className={`text-[10px] px-1 py-0.2 rounded font-bold shrink-0 ${
                                        pallet.wrappingMachine === 'wrapping_2'
                                          ? 'bg-purple-100 text-purple-800'
                                          : pallet.wrappingMachine === 'no_shrink'
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-blue-100 text-blue-800'
                                      }`}
                                      title={
                                        pallet.wrappingMachine === 'wrapping_2'
                                          ? (isAr ? 'ماكينة تغليف 2' : 'Wrapping Machine 2')
                                          : pallet.wrappingMachine === 'no_shrink'
                                          ? (isAr ? 'بدون شرنك' : 'No Shrink')
                                          : (isAr ? 'ماكينة تغليف 1' : 'Wrapping Machine 1')
                                      }
                                    >
                                      {pallet.wrappingMachine === 'wrapping_2' ? 'م2' : pallet.wrappingMachine === 'no_shrink' ? 'حر' : 'م1'}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SUB-TAB 3: LIVE PRODUCTION TRACKING CANVAS (المتابعة الحية)                */}
      {/* ========================================================================= */}
      {activeSubTab === 'live_tracking' && (
        <div className="space-y-6 animate-in fade-in duration-150">
          {/* Top Summary KPI Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Staged Finished Pallets KPI */}
            <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs flex items-center justify-between">
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-500 block" title={isAr ? 'بالتات تام بعهدة الصالة' : 'Finished pallets staged on floor'}>
                  {isAr ? 'بالتات الصالة' : 'Staged Pallets'}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono font-extrabold text-xl text-indigo-700">
                    {activeStagedFloorPallets.length}
                  </span>
                  <span className="text-xs text-slate-500 font-semibold">
                    {isAr ? 'بالتة جاهزة' : 'pallets ready'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 font-mono block">
                  {activeStagedFloorPallets.reduce((s, p) => s + (Number(p.qtyLarge) || 0), 0)}{' '}
                  {isAr ? 'كرتونة مجمعة' : 'cartons'}
                </span>
              </div>
              <div className="p-3 bg-indigo-50 text-indigo-600 rounded-2xl">
                <Boxes className="h-6 w-6" />
              </div>
            </div>

            {/* Staged Scrap / Floor Defectives KPI */}
            <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs flex items-center justify-between">
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-500 block" title={isAr ? 'خامات تحت الفرز والهالك بالصالة' : 'Raw materials staged for scrap or return'}>
                  {isAr ? 'خامات الهالك' : 'Staged Scrap'}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono font-extrabold text-xl text-rose-700">
                    {activeStagedFloorMaterials.length}
                  </span>
                  <span className="text-xs text-slate-500 font-semibold">
                    {isAr ? 'بنود خامات' : 'items'}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 block">
                  {isAr ? 'بانتظار التخصيص أو المرتجع' : 'Awaiting allocation'}
                </span>
              </div>
              <div className="p-3 bg-rose-50 text-rose-600 rounded-2xl">
                <AlertTriangle className="h-6 w-6" />
              </div>
            </div>

            {/* Pending Transfers (FG Inward) KPI */}
            <div
              onClick={() => { window.location.hash = '#fg_inward?module=production'; }}
              className="p-4 bg-white hover:bg-amber-50/40 border border-slate-200 hover:border-amber-300 rounded-2xl shadow-2xs flex items-center justify-between cursor-pointer transition"
              title={isAr ? 'الانتقال لتبويب استلام المنتج التام للاعتماد' : 'Go to Finished Goods Inward tab'}
            >
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-500 block" title={isAr ? 'تحويلات بانتظار استلام مستودع التام' : 'Transfers pending receipt in FG warehouse'}>
                  {isAr ? 'تحويلات معلقة' : 'Pending Transfers'}
                </span>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono font-extrabold text-xl text-amber-700">
                    {pendingFloorTransfers.length}
                  </span>
                  <span className="text-xs text-slate-500 font-semibold">
                    {isAr ? 'أذون تحويل' : 'transfers'}
                  </span>
                </div>
                <span className="text-[10px] text-amber-700 font-medium block">
                  {pendingFloorTransfers.length > 0 ? (isAr ? '↗ اضغط لفتح بوابة استلام التام' : '↗ Open FG Inward tab') : (isAr ? 'لا توجد حركات معلقة' : 'All clear')}
                </span>
              </div>
              <div className="p-3 bg-amber-50 text-amber-600 rounded-2xl">
                <ShieldCheck className="h-6 w-6" />
              </div>
            </div>

            {/* Quick Bulk Action */}
            <div className="p-4 bg-linear-to-br from-indigo-50 to-blue-50 border border-indigo-200 rounded-2xl shadow-2xs flex flex-col justify-between">
              <span className="text-[11px] font-bold text-indigo-900 block" title={isAr ? 'ترحيل جماعي لجميع البالتات لمستودع التام' : 'Bulk transfer all staged pallets to FG warehouse'}>
                {isAr ? 'ترحيل جماعي' : 'Bulk Transfer'}
              </span>
              <button
                type="button"
                onClick={() => handleOpenTransferFgModal(null)}
                disabled={activeStagedFloorPallets.length === 0}
                className="mt-2 w-full py-2 bg-slate-100 hover:bg-indigo-600 text-slate-600 hover:text-white border border-slate-200 hover:border-indigo-600 rounded-xl text-xs font-semibold hover:font-bold transition-all duration-200 shadow-none hover:shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title={isAr ? 'ترحيل كافة البالتات لمستودع التام' : 'Transfer all pallets to Finished Goods warehouse'}
              >
                <ArrowLeftRight className="h-4 w-4" />
                <span>{isAr ? 'ترحيل الكل' : 'Transfer All'}</span>
              </button>
            </div>
          </div>

                    {/* Shift Status & End Shift Control Panel */}
          {isTodayShiftEnded ? (
            <div className="p-5 bg-linear-to-r from-emerald-50 via-teal-50 to-slate-50 border-2 border-emerald-300 rounded-3xl shadow-sm space-y-3 animate-in fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-emerald-600 text-white rounded-2xl shadow-xs">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-black text-base text-slate-900">
                        {isAr ? 'الوردية مغلقة' : 'Shift Closed'}
                      </h3>
                      <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-900 font-mono text-xs font-black rounded-full border border-emerald-200">
                        {todayCalendarDateStr}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium mt-0.5">
                      {isAr
                        ? `تم الإغلاق بواسطة (${todayShiftRecord.endedBy?.name || 'المسؤول'}) في تمام الساعة ${todayShiftRecord.endedAt ? new Date(todayShiftRecord.endedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '—'}.`
                        : `Closed by (${todayShiftRecord.endedBy?.name || 'Admin'}) at ${todayShiftRecord.endedAt ? new Date(todayShiftRecord.endedAt).toLocaleTimeString() : '—'}.`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSubTab('shift_analytics')}
                    className="px-3.5 py-2 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? 'تقرير الوردية' : 'Shift Report'}</span>
                  </button>

                  {isGeneralAdmin && (
                    <button
                      type="button"
                      onClick={handleReopenTodayShift}
                      className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-bold transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                      title={isAr ? 'إعادة فتح الوردية وإلغاء حالة الختم (صلاحية المسؤول العام)' : 'Reopen shift (General Admin)'}
                    >
                      <Unlock className="h-4 w-4 text-amber-700" />
                      <span>{isAr ? 'إعادة فتح الوردية' : 'Reopen Shift'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Shift Summary Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-emerald-200/60 text-xs">
                <div className="p-2.5 bg-white/90 rounded-xl border border-emerald-100">
                  <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'إجمالي الكراتين التامة' : 'Total Cartons'}</span>
                  <span className="font-mono font-extrabold text-base text-emerald-800">{todayShiftRecord.summary?.totalCartons || 0}</span>
                </div>
                <div className="p-2.5 bg-white/90 rounded-xl border border-emerald-100">
                  <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'إجمالي البالتات المنجزة' : 'Total Pallets'}</span>
                  <span className="font-mono font-extrabold text-base text-indigo-800">{todayShiftRecord.summary?.totalPallets || 0}</span>
                </div>
                <div className="p-2.5 bg-white/90 rounded-xl border border-emerald-100">
                  <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'كفاءة الوقت (OEE)' : 'OEE Efficiency'}</span>
                  <span className="font-mono font-extrabold text-base text-blue-800">{todayShiftRecord.summary?.timeEfficiencyPct || 100}%</span>
                </div>
                <div className="p-2.5 bg-white/90 rounded-xl border border-emerald-100">
                  <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'ساعات التشغيل الفعلي' : 'Active Runtime'}</span>
                  <span className="font-mono font-extrabold text-base text-purple-800">{formatDuration(todayShiftRecord.summary?.totalProdMins, isAr)}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-5 bg-white border border-slate-200 rounded-3xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-linear-to-br from-indigo-500 to-blue-600 text-white rounded-2xl shadow-xs">
                  <Gauge className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isAr
                        ? 'التحقق من أوامر التشغيل الجارية، والتأكد من طباعة ملصقات البالتات وإغلاق الاستراحات قبل اعتماد إغلاق الوردية.'
                        : 'Audit running orders, print pending labels, and close open breaks before final sealing.'
                    }
                  >
                    <span>{isAr ? 'إدارة الوردية' : 'Shift Closure'}</span>
                    <span className="px-2 py-0.5 bg-blue-50 text-blue-700 font-mono text-xs font-bold rounded-lg border border-blue-200">
                      {todayCalendarDateStr}
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowBreakModal(true)}
                  className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Coffee className="h-4 w-4 text-amber-600" />
                  <span>{isAr ? 'تسجيل استراحة' : 'Log Break'}</span>
                </button>

                {canCloseShift && (
                  <button
                    type="button"
                    onClick={handleOpenEndShiftModal}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white rounded-xl text-xs font-black transition shadow-md flex items-center gap-2 cursor-pointer"
                    title={isAr ? 'إنهاء الوردية وإغلاق يوم العمل' : 'End shift and close working day'}
                  >
                    <PowerOff className="h-4 w-4" />
                    <span>{isAr ? 'إنهاء الوردية' : 'End Shift'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

{/* PANEL A: Staged Finished Products on Floor (Grouped by Product & Packaging Option) */}
          <div className="p-5 bg-white border border-slate-200 rounded-3xl shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-2xl">
                  <Boxes className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isAr
                        ? 'البالتات المنتجة حديثاً بالصالة، مجمعة حسب الصنف والشكل، في انتظار الترحيل لمستودع المنتجات التامة.'
                        : 'Recently packed floor pallets grouped by product & packaging option awaiting transfer to FG Warehouse.'
                    }
                  >
                    <span>{isAr ? 'المنتجات التامة بالصالة' : 'Floor Staged Pallets'}</span>
                    <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-900 rounded-full font-mono text-xs font-black">
                      {activeStagedFloorPallets.length} {isAr ? 'بالتات' : 'pallets'}
                    </span>
                  </h3>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeStagedFloorPallets.some((p) => !isFloorPalletPrinted(p)) && (
                  <button
                    type="button"
                    onClick={() => handleOpenBatchPrintStickers(activeStagedFloorPallets.filter((p) => !isFloorPalletPrinted(p)))}
                    className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0 animate-pulse"
                    title={isAr ? 'طباعة ملصقات الباركود وQR لكافة البالتات المعلقة دفعة واحدة' : 'Print all pending pallet stickers in batch'}
                  >
                    <Printer className="h-4 w-4" />
                    <span>{isAr ? 'طباعة المعلقة' : 'Print Pending'}</span>
                    <span className="px-1.5 py-0.2 bg-white text-amber-950 rounded-full font-mono text-[10px] font-black">
                      {activeStagedFloorPallets.filter((p) => !isFloorPalletPrinted(p)).length}
                    </span>
                  </button>
                )}

                {activeStagedFloorPallets.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleOpenTransferFgModal(null)}
                    className="px-3.5 py-1.5 bg-slate-100 hover:bg-indigo-600 text-slate-600 hover:text-white border border-slate-200 hover:border-indigo-600 rounded-xl text-xs font-semibold hover:font-bold transition-all duration-200 shadow-none hover:shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <ArrowLeftRight className="h-4 w-4" />
                    <span>{isAr ? 'ترحيل الكل' : 'Transfer All'}</span>
                  </button>
                )}
              </div>
            </div>

            {groupedStagedPallets.length === 0 ? (
              <HairlineEmptyState
                compact
                isAr={isAr}
                title={isAr ? 'لا توجد بالتات تامة بالصالة' : 'No finished pallets staged on floor'}
              />
            ) : (
              <div className="space-y-4">
                {groupedStagedPallets.map((group) => {
                  const prod = finishedProducts.find((p) => p.code === group.finishedProductId || p.id === group.finishedProductId);
                  const opt = prod?.packagingOptions?.find((o) => o.suffix === group.packagingOptionSuffix || o.code === group.packagingOptionCode);
                  const strictlyProductImage = opt?.imageFile || prod?.imageFile || '';

                  return (
                    <div key={group.groupKey} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                      {/* Group Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                        <div className="flex items-center gap-3">
                          {strictlyProductImage ? (
                            <img
                              src={strictlyProductImage}
                              alt={group.productNameAr}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 shadow-2xs shrink-0 cursor-pointer"
                              onClick={() => window.open(strictlyProductImage, '_blank')}
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                              <Package className="h-6 w-6" />
                            </div>
                          )}
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="font-extrabold text-slate-900 text-base leading-snug flex items-center gap-2">
                                <span>{group.productNameAr}</span>
                                {(() => {
                                  const optLbl = resolveDisplayPackingOptionLabel({
                                    product: prod,
                                    suffix: group.packagingOptionSuffix,
                                    rawNameAr: group.packagingOptionNameAr,
                                    isAr: true,
                                  });
                                  return optLbl ? (
                                    <>
                                      <span className="text-slate-400 font-normal">•</span>
                                      <span className="text-indigo-900 font-bold">{optLbl}</span>
                                    </>
                                  ) : null;
                                })()}
                              </h4>
                              <CopyableCode code={group.finishedProductId} />
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-lg font-bold font-mono text-[11px]">
                                {group.totalPallets} {isAr ? 'بالتات' : 'pallets'}
                              </span>
                              <span className="px-2.5 py-0.5 bg-white text-slate-800 border border-slate-200 rounded-lg font-bold font-mono text-[11px]">
                                {group.totalQtyLarge} {group.outputLargeUnit}
                              </span>
                              <span className="px-2.5 py-0.5 bg-white text-slate-600 border border-slate-200 rounded-lg font-semibold font-mono text-[11px]">
                                ({group.totalQtySmall} {group.outputSmallUnit})
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenTransferFgModal(group)}
                          className="px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 hover:border-indigo-600 rounded-xl text-xs font-bold transition-all duration-200 shadow-2xs hover:shadow-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <ArrowLeftRight className="h-4 w-4" />
                          <span>{isAr ? 'ترحيل للتام' : 'Transfer to FG'}</span>
                        </button>
                      </div>

                      {/* Group Pallets Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {group.pallets.map((p) => {
                          const linkedOrder = workOrders.find((o) => o.id === p.workOrderId);
                          const isTransferred = p.status === 'transferred_to_fg' || p.stagingStatus === 'transferred_to_fg';

                          return (
                            <div key={p.id || p.palletId} className="p-3 bg-white border border-slate-200 rounded-xl space-y-2 text-xs shadow-2xs hover:border-indigo-300 transition">
                              <div className="flex justify-between items-center border-b border-slate-100 pb-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-extrabold text-indigo-700 flex items-center gap-1">
                                    <QrCode className="h-3.5 w-3.5" />
                                    <CopyableCode code={p.palletNumber || p.palletId} prefix="#" className="text-indigo-700 font-extrabold" />
                                  </span>
                                  {p.orderNumber && (
                                    <CopyableCode
                                      code={p.orderNumber}
                                      prefix="#"
                                      className="bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200 text-slate-600"
                                    />
                                  )}
                                </div>

                                <div className="flex items-center gap-1">
                                  {isTransferred ? (
                                    <span className="px-1.5 py-0.5 bg-slate-100 text-slate-600 border border-slate-200 font-bold rounded text-[10px] flex items-center gap-1">
                                      <Lock className="h-3 w-3 text-slate-400" />
                                      <span>{isAr ? 'بالمستودع' : 'In FG'}</span>
                                    </span>
                                  ) : isOrderLocked(linkedOrder) ? (
                                    <span className="px-1.5 py-0.5 bg-slate-100 text-slate-500 border border-slate-200 font-bold rounded text-[10px] flex items-center gap-1" title={isAr ? 'مقفل (تاريخ سابق)' : 'Locked'}>
                                      <Lock className="h-3 w-3 text-slate-400" />
                                      <span>{isAr ? 'مقفل' : 'Locked'}</span>
                                    </span>
                                  ) : (
                                    <>
                                      {linkedOrder && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const pIdx = linkedOrder.pallets?.findIndex((pl) => {
                                              if (pl.palletId === p.palletId || (Number(pl.palletNumber) === Number(p.palletNumber) && p.palletNumber !== undefined)) {
                                                if (Number(pl.qtyLarge) === Number(p.qtyLarge)) return true;
                                              }
                                              return false;
                                            });
                                            const finalIdx = pIdx !== -1 && pIdx !== undefined
                                              ? pIdx
                                              : linkedOrder.pallets?.findIndex((pl) => pl.palletId === p.palletId || Number(pl.palletNumber) === Number(p.palletNumber));
                                            if (finalIdx !== -1 && finalIdx !== undefined) handleOpenEditPallet(linkedOrder, finalIdx);
                                          }}
                                          className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                                          title={isAr ? 'تعديل بيانات الباليتة' : 'Edit Pallet'}
                                        >
                                          <Edit3 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                      {linkedOrder && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const pIdx = linkedOrder.pallets?.findIndex((pl) => {
                                              if (pl.palletId === p.palletId || (Number(pl.palletNumber) === Number(p.palletNumber) && p.palletNumber !== undefined)) {
                                                if (Number(pl.qtyLarge) === Number(p.qtyLarge)) return true;
                                              }
                                              return false;
                                            });
                                            const finalIdx = pIdx !== -1 && pIdx !== undefined
                                              ? pIdx
                                              : linkedOrder.pallets?.findIndex((pl) => pl.palletId === p.palletId || Number(pl.palletNumber) === Number(p.palletNumber));
                                            if (finalIdx !== -1 && finalIdx !== undefined) handleDeletePallet(linkedOrder, finalIdx);
                                          }}
                                          className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                          title={isAr ? 'حذف الباليتة واسترجاع خاماتها للصالة' : 'Delete Pallet & Restore Stock'}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </>
                                  )}
                                  {(isGeneralAdmin || canAdminModifyPallet || canReverse) && linkedOrder && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const pIdx = linkedOrder.pallets?.findIndex((pl) => {
                                          if (pl.palletId === p.palletId || (Number(pl.palletNumber) === Number(p.palletNumber) && p.palletNumber !== undefined)) {
                                            if (Number(pl.qtyLarge) === Number(p.qtyLarge)) return true;
                                          }
                                          return false;
                                        });
                                        const finalIdx = pIdx !== -1 && pIdx !== undefined
                                          ? pIdx
                                          : linkedOrder.pallets?.findIndex((pl) => pl.palletId === p.palletId || Number(pl.palletNumber) === Number(p.palletNumber));
                                        if (finalIdx !== -1 && finalIdx !== undefined) {
                                          handleOpenAdminPalletMenu(linkedOrder, p, finalIdx);
                                        }
                                      }}
                                      className="p-1 text-purple-600 hover:bg-purple-100 bg-purple-50 rounded-lg border border-purple-200 transition cursor-pointer"
                                      title={isAr ? 'خيارات الإدارة العامة (تعديل متقدم / إلغاء)' : 'General Admin Reversal & Override Options'}
                                    >
                                      <ShieldAlert className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex justify-between items-center text-[11px]">
                                <span>{isAr ? 'الكمية:' : 'Qty:'} <b className="font-mono font-bold text-slate-900">{p.qtyLarge} {group.outputLargeUnit}</b> ({p.qtySmall} {group.outputSmallUnit})</span>
                                <span className="font-mono text-slate-500">{p.startTime} {isAr ? '←' : '➔'} {p.endTime}</span>
                              </div>

                              {p.batchRangeDisplay && (
                                <div className="flex items-center justify-between text-[10px] bg-slate-50 px-2 py-1 rounded border border-slate-100 font-mono">
                                  <span className="flex items-center gap-1 text-slate-500 font-sans">
                                    <Printer className="h-3 w-3 text-slate-400" />
                                    <span>{isAr ? 'التشغيلة:' : 'Batch:'}</span>
                                  </span>
                                  <BatchRangeDisplay range={p.batchRangeDisplay} start={p.batchStart} end={p.batchEnd} className="text-rose-700 font-bold" />
                                </div>
                              )}

                              {(() => {
                                const liquidInfo = resolvePalletLiquidTanks(p, linkedOrder);
                                if (!liquidInfo.displayStr && !isGeneralAdmin) return null;
                                return (
                                  <div className="flex items-center justify-between text-[10px] bg-cyan-50/80 text-cyan-950 px-2 py-1 rounded border border-cyan-200/80 font-mono">
                                    <span className="flex items-center gap-1 font-sans font-bold text-cyan-800">
                                      <Activity className="h-3 w-3 text-cyan-600" />
                                      <span>{isAr ? 'تانكات السائل:' : 'Liquid Tanks:'}</span>
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <span
                                        className="font-bold text-cyan-900"
                                        title={liquidInfo.source === 'time_window' || liquidInfo.source === 'date_sequence' ? (isAr ? 'محسوب زمنياً حسب توقيت التعبئة' : 'Time-synced from vessel feeding window') : ''}
                                      >
                                        {liquidInfo.displayStr || '—'}
                                      </span>
                                      {liquidInfo.source && (liquidInfo.source === 'time_window' || liquidInfo.source === 'date_sequence') && (
                                        <span className="text-[10px] text-cyan-700 bg-cyan-100/70 px-1 rounded font-sans font-medium">
                                          {isAr ? 'توقيت' : 'Time'}
                                        </span>
                                      )}
                                      {isGeneralAdmin && !isTransferred && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenTankOverrideModal(p)}
                                          className="p-0.5 text-cyan-700 hover:text-cyan-950 hover:bg-cyan-100 rounded transition cursor-pointer"
                                          title={isAr ? 'تعديل التانكات المرتبطة يدوياً (المسؤول العام)' : 'Override Tanks (Admin)'}
                                        >
                                          <Edit3 className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}

                              {!isTransferred && !isOrderLocked(linkedOrder) && (() => {
                                const { isPrinted: isPalletPrinted, printCount } = resolvePalletPrintStatus(p, linkedOrder, stagedFloorPallets);

                                return (
                                  <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenPalletSticker(p, linkedOrder)}
                                      className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-black tracking-wide transition-all shadow-xs flex items-center justify-center gap-1 cursor-pointer border ${
                                        isPalletPrinted
                                          ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                                          : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300 animate-pulse'
                                      }`}
                                      title={isPalletPrinted ? (isAr ? `طُبعت (${printCount} مرات) - انقر لإعادة الطباعة` : `Printed (${printCount}x) - Click to reprint`) : (isAr ? 'طباعة استيكر الباليتة (إلزامي قبل الترحيل)' : 'Print Pallet Sticker (Mandatory before transfer)')}
                                    >
                                      {isPalletPrinted ? <PrinterCheck className="h-3 w-3 text-emerald-600" /> : <Printer className="h-3 w-3 text-amber-600" />}
                                      <span>
                                        {isPalletPrinted
                                          ? (isAr ? `مطبوع (${printCount})` : `Printed (${printCount})`)
                                          : (isAr ? 'طباعة الاستيكر' : 'Print Label')}
                                      </span>
                                    </button>

                                    {/* Manual Print Confirmation / Toggle Button */}
                                    <button
                                      type="button"
                                      onClick={() => handleTogglePalletPrinted(p, linkedOrder)}
                                      className={`p-1.5 rounded-lg border transition cursor-pointer shrink-0 ${
                                        isPalletPrinted
                                          ? 'bg-emerald-100/70 border-emerald-300 text-emerald-800 hover:bg-emerald-200'
                                          : 'bg-slate-100 border-slate-200 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50'
                                      }`}
                                      title={isPalletPrinted ? (isAr ? 'تم تأكيد الطباعة - انقر للإلغاء' : 'Print confirmed - Click to clear') : (isAr ? 'تأكيد الطباعة يدوياً' : 'Confirm printed manually')}
                                    >
                                      <CheckCheck className={`h-3.5 w-3.5 ${isPalletPrinted ? 'text-emerald-700' : 'text-slate-400'}`} />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => handleOpenTransferSinglePallet(group, p)}
                                      disabled={!isPalletPrinted}
                                      className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-black tracking-wide transition-all shadow-xs flex items-center justify-center gap-1 cursor-pointer ${
                                        isPalletPrinted
                                          ? 'bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white'
                                          : 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300'
                                      }`}
                                      title={
                                        !isPalletPrinted
                                          ? (isAr ? 'يجب طباعة الاستيكر أولاً قبل ترحيل الباليتة' : 'Must print label before transferring')
                                          : (isAr ? 'ترحيل هذه الباليتة منفردة لمستودع التام' : 'Transfer this single pallet to FG')
                                      }
                                    >
                                      <ArrowLeftRight className="h-3 w-3" />
                                      <span>{isAr ? 'ترحيل للتام' : 'Transfer'}</span>
                                    </button>
                                  </div>
                                );
                              })()}
                              {isTransferred && (
                                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1">
                                    <CheckCircle2 className="h-3 w-3" />
                                    {isAr ? 'تم الترحيل للتام' : 'Transferred to FG'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPalletSticker(p, linkedOrder)}
                                    className="text-[10px] font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer border border-slate-200"
                                    title={isAr ? 'إعادة طباعة الاستيكر' : 'Reprint Label'}
                                  >
                                    <Printer className="h-2.5 w-2.5" />
                                    <span>{isAr ? 'إعادة طباعة' : 'Reprint'}</span>
                                  </button>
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

          {/* PANEL B: Staged Scrap & Defective Materials (Flexible Allocation with Partial Split) */}
          <div className="p-5 bg-white border border-slate-200 rounded-3xl shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-50 text-rose-700 rounded-2xl">
                  <AlertTriangle className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={
                      isAr
                        ? 'الخامات التالفة أو المرتجعة المسجلة بالصالة. يتيح النظام تخصيص وترحيل كامل أو جزئي لأي خامة إلى مستودع الهوالك أو المرتجعات.'
                        : 'Floor defectives logged during production. Supports flexible full or partial allocation to Scrap or Returns warehouse.'
                    }
                  >
                    <span>{isAr ? 'خامات الهالك بالصالة' : 'Staged Scrap'}</span>
                    <span className="px-2.5 py-0.5 bg-rose-100 text-rose-900 rounded-full font-mono text-xs font-black">
                      {activeStagedFloorMaterials.length} {isAr ? 'بنود' : 'items'}
                    </span>
                  </h3>
                </div>
              </div>
            </div>

            {activeStagedFloorMaterials.length === 0 ? (
              <HairlineEmptyState
                compact
                isAr={isAr}
                title={isAr ? 'لا توجد خامات تالفة أو هوالك متراكمة بالصالة حالياً.' : 'No materials currently staged on floor.'}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeStagedFloorMaterials.map((m) => {
                  const targetWh = warehouses.find((w) => w.id === m.targetWarehouseId);

                  return (
                    <div key={m.id} className="p-4 bg-white border border-slate-200 rounded-2xl space-y-2.5 shadow-2xs hover:border-rose-300 transition">
                      <div className="flex justify-between items-start">
                        <div>
                          <span className="font-extrabold text-sm text-slate-900 block truncate">
                            {m.itemNameAr}
                          </span>
                          <CopyableCode code={m.itemCode || m.itemId} />
                        </div>
                        <span className="font-mono font-extrabold text-base text-rose-700 bg-rose-50 px-2 py-0.5 rounded-lg border border-rose-200">
                          {m.quantity} {m.unit}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {m.variantCode && (
                          <span className="bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 inline-flex items-center">
                            <CopyableCode code={m.variantCode} className="text-slate-700 font-semibold" />
                          </span>
                        )}
                        {m.lotNumber && (
                          <span className="bg-purple-50 border border-purple-200 px-1.5 py-0.5 rounded inline-flex items-center">
                            <CopyableCode code={m.lotNumber} prefix="LOT:" className="text-purple-700 font-bold" />
                          </span>
                        )}
                        <span className="bg-amber-50 text-amber-900 border border-amber-200 px-1.5 py-0.5 rounded font-semibold">
                          {m.reason}
                        </span>
                      </div>

                      <div className="p-2 bg-slate-50 rounded-xl border border-slate-100 text-[11px] space-y-1">
                        <div className="flex justify-between text-slate-500">
                          <span>{isAr ? 'أمر التشغيل:' : 'Work Order:'}</span>
                          <CopyableCode code={m.orderNumber} prefix="#" className="text-slate-800 font-bold" />
                        </div>
                        <div className="flex justify-between text-slate-500">
                          <span>{isAr ? 'المستودع المقترح:' : 'Proposed Wh:'}</span>
                          <span className="font-semibold text-indigo-700">{targetWh?.nameAr || m.targetWarehouseName || m.targetWarehouseId}</span>
                        </div>
                        {m.notes && (
                          <div className="text-slate-500 truncate pt-0.5 border-t border-slate-200/50">
                            {m.notes}
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-[10px] text-slate-400 font-mono">
                          {m.loggedAt ? new Date(m.loggedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''} • {m.loggedBy}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleOpenScrapAllocationModal(m)}
                          className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          <span>{isAr ? 'تخصيص وترحيل' : 'Allocate'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: SHIFT TIMELINE & ANALYTICS REPORT */}
      {activeSubTab === 'shift_analytics' && (
        <ShiftAnalyticsSubTab
          analyticsBreaks={analyticsBreaks}
          analyticsDate={analyticsDate}
          analyticsFilteredOrders={analyticsFilteredOrders}
          analyticsLineFilter={analyticsLineFilter}
          analyticsOrdersSummary={analyticsOrdersSummary}
          analyticsPallets={analyticsPallets}
          analyticsProductFilter={analyticsProductFilter}
          analyticsShiftKpis={analyticsShiftKpis}
          analyticsTimelineData={analyticsTimelineData}
          handleExportShiftToExcel={handleExportShiftToExcel}
          handleOpenPalletSticker={handleOpenPalletSticker}
          handleTogglePalletPrinted={handleTogglePalletPrinted}
          isAr={isAr}
          itemsMaster={itemsMaster}
          productionProcesses={productionProcesses}
          productionShifts={productionShifts}
          setAnalyticsDate={setAnalyticsDate}
          setAnalyticsLineFilter={setAnalyticsLineFilter}
          setAnalyticsProductFilter={setAnalyticsProductFilter}
          todayCalendarDateStr={todayCalendarDateStr}
          workOrders={workOrders}
        />
      )}
      {/* SUB-TAB 5: DAILY QUALITY COUNT & CREW OVERRIDE LOG */}
      {activeSubTab === 'quality_log' && (
        <WorkOrdersQualityLogSubTab
          workOrders={workOrders}
          stagedPallets={stagedFloorPallets}
          productionProcesses={productionProcesses}
          employees={manualWorkers}
          currentUser={currentUser}
          canEdit={
            isGeneralAdmin ||
            canEdit ||
            canCreate ||
            permissions?.actions?.['work_orders.canRegisterPallet'] === true ||
            permissions?.actions?.['work_orders.canCloseShift'] === true ||
            permissions?.actions?.['hr_commissions.canConfigureQuality'] === true ||
            permissions?.actions?.['hr_commissions.canManageCommissions'] === true ||
            permissions?.actions?.['hr_commissions.canConfigureCommissions'] === true
          }
          isAr={isAr}
        />
      )}
        </div>
      </div>

      {/* PALLET PASSPORT INSPECTION MODAL (Sub-Tab 2: Detailed Pop-up) */}
      <PalletPassportInspectionModal
        canAdminModifyPallet={canAdminModifyPallet}
        canReverse={canReverse}
        checkPalletStockAvailability={checkPalletStockAvailability}
        handleDeductAndStagePallet={handleDeductAndStagePallet}
        handleDeletePallet={handleDeletePallet}
        handleOpenAdminPalletMenu={handleOpenAdminPalletMenu}
        handleOpenEditPallet={handleOpenEditPallet}
        handleOpenTankOverrideModal={handleOpenTankOverrideModal}
        inspectPalletModal={inspectPalletModal}
        isAr={isAr}
        isGeneralAdmin={isGeneralAdmin}
        isOrderLocked={isOrderLocked}
        isSaving={isSaving}
        productionProcesses={productionProcesses}
        resolvePalletLiquidTanks={resolvePalletLiquidTanks}
        selectedPlanDate={selectedPlanDate}
        setImagePreviewModal={setImagePreviewModal}
        setInspectPalletModal={setInspectPalletModal}
      />

      {/* PALLET PASSPORT MODAL (Sub-Tab 2) */}
      {showPalletModal && palletTargetOrder && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-6 max-h-[92vh] overflow-y-auto">
            <div className="sticky -top-6 -mt-6 pt-6 bg-white z-20 flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                  <QrCode className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">
                    {editingPalletIndex !== null ? (isAr ? 'تعديل الباليتة' : 'Edit Pallet') : (isAr ? 'باليتة جديدة' : 'New Pallet')}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>{palletTargetOrder.productNameAr}</span>
                    <CopyableCode code={palletTargetOrder.orderNumber} prefix="#" />
                    {palletTargetOrder.isRework && (() => {
                      const orig = getOriginalReturnQty(palletTargetOrder);
                      return orig ? (
                        <span className="px-2 py-0.5 bg-purple-50 text-purple-900 border border-purple-200 rounded-md font-bold text-[10px] inline-flex items-center gap-1">
                          <RotateCcw className="h-3 w-3 text-purple-600" />
                          <span>{isAr ? 'أصل المرتجع:' : 'Orig Return:'} {orig.qtyLarge} {orig.largeUnit} ({orig.qtySmall} {orig.smallUnit})</span>
                        </span>
                      ) : null;
                    })()}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowPalletModal(false);
                  setIsAdminPalletAction(false);
                  setAdminPalletReason('');
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => handleSavePalletPassport(false, [], e)} className="space-y-4 text-xs">
              {palletFormData.isWaitingMaterials && (
                <div
                  className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-2 text-xs text-amber-900"
                  title={
                    isAr
                      ? 'عند الضغط على «حفظ وتأكيد الباليتة»، سيتم فحص الرصيد وصرفها إذا توفر، أو يمكنك النقر على «حفظ بحالة بانتظار الخامات» للإبقاء عليها كمعلقة.'
                      : 'Submitting will verify if stock is now available, or click "Save as Waiting Materials" to keep it pending.'
                  }
                >
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span className="font-bold">
                    {isAr ? 'حالة «بانتظار توفر الخامات» (لم تُخصم)' : 'Waiting Materials status (no stock deducted)'}
                  </span>
                </div>
              )}
              {isAdminPalletAction && (
                <div
                  className="p-2.5 bg-purple-50 border border-purple-200 rounded-xl flex items-center gap-2 text-xs text-purple-900"
                  title={
                    isAr
                      ? 'سيتم إلغاء خصومات الباليتة السابقة من الخامات والتنكات وتطبيق القيم الجديدة بالكامل دون ترك أرصدة يتيمة.'
                      : 'Previous raw materials and tank liquid deductions will be cleanly rolled back and re-applied.'
                  }
                >
                  <ShieldAlert className="h-4 w-4 text-purple-600 shrink-0" />
                  <span className="font-bold">
                    {isAr ? 'وضع التعديل الإداري (إعادة موازنة الأرصدة)' : 'Admin Override Mode (Re-balance Stock)'}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم الباليتة *' : 'Pallet Number *'}</label>
                  <input
                    type="number"
                    placeholder="0"
                    min="1"
                    required
                    value={palletFormData.palletNumber}
                    onChange={(e) => setPalletFormData({ ...palletFormData, palletNumber: Number(e.target.value) })}
                    className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold text-center text-sm bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1" title={isAr ? 'حالة فحص الجودة (QC Stamp)' : 'Quality Control Inspection Status'}>{isAr ? 'حالة الجودة *' : 'QC Status *'}</label>
                  <select
                    value={palletFormData.qcStatus}
                    onChange={(e) => setPalletFormData({ ...palletFormData, qcStatus: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white"
                  >
                    <option value="passed">{isAr ? 'مطابق' : 'Passed'}</option>
                    <option value="quarantine">{isAr ? 'تحت الفحص' : 'Quarantine'}</option>
                    <option value="rejected">{isAr ? 'مرفوض' : 'Rejected'}</option>
                  </select>
                </div>
              </div>

              {/* Quantities */}
              <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    {isAr ? `الكمية بالكرتونة (${palletTargetOrder.outputLargeUnit}): *` : `Cartons Packed: *`}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="1"
                    required
                    value={palletFormData.qtyLarge}
                    onChange={(e) => {
                      const l = Number(e.target.value);
                      const ratio = Number(palletTargetOrder.packagingRatio) || 12;
                      setPalletFormData({ ...palletFormData, qtyLarge: l, qtySmall: l * ratio });
                    }}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center text-sm"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    {isAr ? `إجمالي العبوات (${palletTargetOrder.outputSmallUnit}): *` : `Total Units: *`}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="1"
                    required
                    value={palletFormData.qtySmall}
                    onChange={(e) => {
                      const s = Number(e.target.value);
                      const ratio = Number(palletTargetOrder.packagingRatio) || 12;
                      setPalletFormData({ ...palletFormData, qtySmall: s, qtyLarge: Number((s / ratio).toFixed(2)) });
                    }}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center text-sm text-blue-700"
                  />
                </div>
              </div>

              {/* Wrapping Machine Selector */}
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <label className="block font-bold text-slate-800 flex items-center justify-between">
                  <span>{isAr ? 'ماكينة التغليف والشرنك *' : 'Wrapping Machine *'}</span>
                  <span className="text-[10px] text-slate-500 font-normal">
                    {isAr ? '(تتابع أوقات الرص تلقائياً لكل ماكينة)' : '(Auto-sequences start time per machine)'}
                  </span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectWrappingMachine('wrapping_1')}
                    className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer border ${
                      palletFormData.wrappingMachine === 'wrapping_1'
                        ? 'bg-brand-600 text-white border-brand-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{isAr ? 'تغليف 1' : 'Wrapping 1'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectWrappingMachine('wrapping_2')}
                    className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer border ${
                      palletFormData.wrappingMachine === 'wrapping_2'
                        ? 'bg-purple-600 text-white border-purple-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{isAr ? 'تغليف 2' : 'Wrapping 2'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectWrappingMachine('no_shrink')}
                    className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer border ${
                      palletFormData.wrappingMachine === 'no_shrink'
                        ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{isAr ? 'بدون شرنك' : 'No Shrink'}</span>
                  </button>
                </div>
              </div>

              {/* Stacking Timestamps */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'وقت بدء الرص والتعبئة *' : 'Start Time *'}</label>
                  <input
                    type="time"
                    required
                    value={palletFormData.startTime}
                    onChange={(e) => setPalletFormData({ ...palletFormData, startTime: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">{isAr ? 'وقت اكتمال الباليتة *' : 'End Time *'}</label>
                    <button
                      type="button"
                      onClick={() => {
                        const now = minsToTime(timeToMins(new Date().toTimeString().slice(0, 5)));
                        setPalletFormData((prev) => ({ ...prev, endTime: now }));
                      }}
                      className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md text-[10px] font-bold transition cursor-pointer"
                      title={isAr ? 'تثبيت التوقيت الحالي' : 'Set to current time'}
                    >
                      {isAr ? 'الآن' : 'Now'}
                    </button>
                  </div>
                  <input
                    type="time"
                    required
                    value={palletFormData.endTime}
                    onChange={(e) => setPalletFormData({ ...palletFormData, endTime: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center"
                  />
                </div>
              </div>

              {/* Calculated Inkjet Batch Code Range */}
              {(() => {
                const pDate = palletTargetOrder.productionDate || palletTargetOrder.orderDate || selectedPlanDate || new Date().toISOString().split('T')[0];
                const bRange = calculatePalletBatchRange(pDate, palletFormData.startTime, palletFormData.endTime);
                return (
                  <div className="p-3.5 bg-slate-50/90 rounded-2xl border border-slate-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-rose-50 text-rose-600 rounded-xl border border-rose-200 shrink-0">
                        <Printer className="h-4 w-4" />
                      </div>
                      <div>
                        <span className="font-bold text-slate-800 block" title={isAr ? 'صيغة التشغيلة: DDMMHHMM' : 'Batch format: DDMMHHMM'}>
                          {isAr ? 'كود التشغيلة' : 'Batch Code'}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {isAr ? 'يتم احتساب كود الطباعة المستمر بناءً على توقيت البدء والانتهاء' : 'Derived continuously from start and end time'}
                        </span>
                      </div>
                    </div>
                    <div className="font-mono font-bold text-xs text-rose-700 bg-white px-3 py-1.5 rounded-xl border border-rose-200 shadow-2xs text-center shrink-0">
                      <BatchRangeDisplay range={bRange.displayRange} start={bRange.startBatch} end={bRange.endBatch} />
                    </div>
                  </div>
                );
              })()}

              {/* CONFIRMED PRODUCTION PROCESS & STEP STAFFING */}
              <div className={`p-4 rounded-2xl border space-y-3 ${
                palletTargetOrder?.isRework ? 'bg-amber-50/50 border-amber-300' : 'bg-indigo-50/50 border-indigo-200'
              }`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-200/70 pb-2.5">
                  <div className="flex items-center gap-2">
                    {palletTargetOrder?.isRework ? (
                      <Sparkles className="h-4 w-4 text-amber-700 shrink-0" />
                    ) : (
                      <Workflow className="h-4 w-4 text-indigo-700 shrink-0" />
                    )}
                    <div>
                      <span className="font-extrabold text-xs text-indigo-950 block">
                        {palletTargetOrder?.isRework
                          ? (isAr ? 'مسار إعادة التشغيل' : 'Rework Process')
                          : (isAr ? 'مسار التشغيل' : 'Production Process')}
                      </span>
                      <span className="text-[10px] text-indigo-700">
                        {palletTargetOrder?.isRework
                          ? (isAr ? 'يمكنك استيراد مسار سابق أو تعديل الخطوات وتوزيع العمال مباشرة' : 'Import past rework process or adjust steps & crew directly')
                          : palletTargetOrder.processCode
                          ? (isAr ? `المحدد بالخطة: [${palletTargetOrder.processCode}] ${palletTargetOrder.processNameAr}` : `Planned: ${palletTargetOrder.processCode}`)
                          : (isAr ? 'لم يحدد بالخطة' : 'Not set in plan')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="w-64 max-w-full">
                      <SearchableSelect
                        options={palletProcessOptions}
                        value={palletFormData.processId}
                        onChange={(val) => {
                          if (palletTargetOrder?.isRework) {
                            handleSelectPalletReworkProcess(val);
                          } else {
                            handlePalletProcessChange(val);
                          }
                        }}
                        placeholder={palletTargetOrder?.isRework ? (isAr ? '-- استيراد مسار سابق --' : '-- Import Past Rework --') : (isAr ? '-- اختر مسار التشغيل --' : '-- Select Process --')}
                        searchPlaceholder={isAr ? 'ابحث في مسارات التشغيل...' : 'Search processes...'}
                        emptyText={isAr ? 'لا توجد مسارات تشغيل مطابقة' : 'No matching processes'}
                      />
                    </div>

                    {palletTargetOrder?.isRework && (
                      <button
                        type="button"
                        onClick={() => handleSelectPalletReworkProcess('')}
                        className="px-2.5 py-1.5 text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 rounded-xl flex items-center gap-1 transition cursor-pointer shadow-2xs shrink-0"
                        title={isAr ? 'مسار خطوات جديدة فارغة' : 'New empty steps'}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{isAr ? 'جديد' : 'New'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Library Preview & Autosave Bar (Rework Mode) */}
                {palletTargetOrder?.isRework && (
                  <div className="p-2.5 bg-amber-100/70 border border-amber-300/80 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs shadow-2xs">
                    <div className="flex items-center gap-2 text-amber-950 font-bold min-w-0">
                      <span className="text-[10px] bg-amber-200/90 text-amber-950 px-2 py-0.5 rounded-full shrink-0 font-mono font-bold">
                        {isAr ? 'معاينة اسم المسار:' : 'Library Name:'}
                      </span>
                      <span className="truncate text-xs font-black">{palletReworkPreviewName}</span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 text-xs">
                      {palletFormData.processId && (
                        <label className="flex items-center gap-1.5 cursor-pointer font-bold text-amber-900 hover:text-amber-950">
                          <input
                            type="checkbox"
                            checked={inheritReworkWithCrew}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setInheritReworkWithCrew(checked);
                              if (palletFormData.processId) {
                                handleSelectPalletReworkProcess(palletFormData.processId, checked);
                              }
                            }}
                            className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5"
                          />
                          <span>{isAr ? 'استيراد طاقم العمل' : 'Load crew'}</span>
                        </label>
                      )}

                      <label className="flex items-center gap-1.5 cursor-pointer font-bold text-amber-900 hover:text-amber-950">
                        <input
                          type="checkbox"
                          checked={palletAutosaveRework}
                          onChange={(e) => setPalletAutosaveRework(e.target.checked)}
                          className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5"
                        />
                        <span>{isAr ? 'حفظ تلقائي لمكتبة الخط' : 'Autosave to line'}</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Status / Alert Banner */}
                {palletTargetOrder?.isRework ? (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-xl flex items-center justify-between gap-2 text-amber-900 text-xs shadow-2xs">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-600 shrink-0" />
                      <span className="font-bold">
                        {isAr
                          ? `أمر إعادة تشغيل (${palletFormData.stepStaffing?.length || 0} خطوات): يمكنك تعديل الخطوات وإسناد العمال؛ التعديلات تُحفظ للباليتة وتُزامن مع أمر التشغيل.`
                          : `Rework order (${palletFormData.stepStaffing?.length || 0} steps): Customize steps & workers; changes save to pallet and two-way sync with the parent order.`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddPalletReworkStep}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition shrink-0 cursor-pointer shadow-2xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isAr ? 'إضافة خطوة' : 'Add Step'}</span>
                    </button>
                  </div>
                ) : (() => {
                  const staffing = palletFormData.stepStaffing || [];
                  const missingMandatory = staffing.filter((s) => s.mandatory && (!s.workers || s.workers.length === 0));
                  if (missingMandatory.length > 0) {
                    return (
                      <div className="p-2.5 bg-rose-100/90 border border-rose-300 rounded-xl flex items-center gap-2 text-rose-900 text-xs shadow-2xs animate-pulse">
                        <AlertCircle className="h-4 w-4 text-rose-700 shrink-0" />
                        <span className="font-bold">
                          {isAr
                            ? `تنبيه إلزامي: يوجد (${missingMandatory.length}) خطوات إلزامية بدون عمال؛ يجب تعيين عامل واحد على الأقل لكل خطوة قبل الحفظ.`
                            : `Mandatory Step Alert: (${missingMandatory.length}) mandatory steps need assigned workers to save.`}
                        </span>
                      </div>
                    );
                  }
                  return (
                    <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2 text-emerald-900 text-xs">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span className="font-bold">
                        {isAr ? 'تم تعيين طاقم العمل لكافة الخطوات الإلزامية.' : 'All mandatory steps have assigned workers.'}
                      </span>
                    </div>
                  );
                })()}

                {/* Active Crew Clipboard Banner */}
                {copiedStepCrew && copiedStepCrew.length > 0 && (
                  <div className="p-2 px-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between gap-2 text-xs text-emerald-900 shadow-2xs">
                    <div className="flex items-center gap-2 truncate">
                      <ClipboardPaste className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span className="font-bold">{isAr ? 'الحافظة نشطة:' : 'Clipboard active:'}</span>
                      <span className="truncate text-[11px] text-emerald-800">
                        {isAr
                          ? `تم نسخ طاقم مكون من (${copiedStepCrew.length}) عمال [${copiedStepCrew.map((w) => w.workerName).join('، ')}]. اضغط "لصق" على أي خطوة لإضافتهم لطاقمها.`
                          : `Copied crew with (${copiedStepCrew.length}) workers [${copiedStepCrew.map((w) => w.workerName).join(', ')}]. Click "Paste" on any step to append them.`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCopiedStepCrew(null)}
                      className="text-[10px] text-emerald-700 hover:text-emerald-950 font-bold px-2 py-0.5 rounded hover:bg-emerald-100 transition shrink-0 cursor-pointer"
                    >
                      {isAr ? 'إلغاء' : 'Clear'}
                    </button>
                  </div>
                )}

                {/* Step Staffing List Grouped by Mandatoriness */}
                <div className="space-y-4 max-h-[420px] overflow-y-auto pe-1">
                  {(!palletFormData.stepStaffing || palletFormData.stepStaffing.length === 0) ? (
                    <div className="p-5 text-center text-slate-400 bg-white rounded-2xl border border-slate-200 text-xs space-y-2">
                      <div>
                        {palletTargetOrder?.isRework
                          ? (isAr ? 'لم تتم إضافة خطوات لإعادة التشغيل بعد.' : 'No rework steps defined yet.')
                          : (isAr ? 'يرجى اختيار مسار تشغيل لعرض خطواته وتعيين الطاقم.' : 'Please select a process to view steps.')}
                      </div>
                      {palletTargetOrder?.isRework && (
                        <button
                          type="button"
                          onClick={handleAddPalletReworkStep}
                          className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-700 shadow-2xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isAr ? 'إضافة أول خطوة' : 'Add First Step'}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    (() => {
                      const mandatorySteps = palletFormData.stepStaffing.filter((s) => s.mandatory);
                      const optionalSteps = palletFormData.stepStaffing.filter((s) => !s.mandatory);

                      const renderPalletReworkStepCard = (step, idx) => {
                        const isStepAssigned = (step.workers || []).length > 0;
                        const isCopiedFromThis = lastCopiedStepNum === step.stepNum;
                        const canPaste = Boolean(copiedStepCrew && copiedStepCrew.length > 0);

                        return (
                          <div
                            key={step.stepNum || idx}
                            className="p-3.5 bg-white rounded-2xl border border-amber-200 hover:border-amber-400 transition-all flex flex-col justify-between gap-3 shadow-2xs"
                          >
                            <div className="space-y-2.5">
                              {/* Step Top Bar: Badge, Step Name Input, Actions */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-1 min-w-0">
                                  <span className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 bg-amber-100 text-amber-900 border border-amber-300">
                                    {step.stepNum || idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={step.stepName || step.name || ''}
                                    onChange={(e) => handleUpdatePalletReworkStepName(idx, e.target.value)}
                                    placeholder={isAr ? `اسم خطوة إعادة التشغيل #${idx + 1}...` : `Rework step #${idx + 1} name...`}
                                    className="w-full text-xs font-bold text-slate-800 bg-amber-50/40 border border-amber-200 focus:border-amber-500 focus:bg-white rounded-lg px-2.5 py-1 outline-none transition"
                                  />
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Subtle Copy Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyStepCrew(step)}
                                    disabled={!isStepAssigned}
                                    title={isStepAssigned ? (isAr ? 'نسخ طاقم هذه الخطوة' : 'Copy this step crew') : (isAr ? 'لا يوجد طاقم لنسخه' : 'No crew to copy')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      isCopiedFromThis
                                        ? 'bg-emerald-600 text-white shadow-2xs'
                                        : isStepAssigned
                                        ? 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-200'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed'
                                    }`}
                                  >
                                    <Copy className="h-3 w-3" />
                                    <span>{isCopiedFromThis ? (isAr ? 'تم!' : 'Copied!') : (isAr ? 'نسخ' : 'Copy')}</span>
                                  </button>

                                  {/* Subtle Paste Button */}
                                  <button
                                    type="button"
                                    onClick={() => handlePasteStepCrewInPallet(step.stepNum)}
                                    disabled={!canPaste}
                                    title={canPaste ? (isAr ? `إضافة الطاقم المنسوخ (${copiedStepCrew.length} عمال) إلى طاقم هذه الخطوة` : `Append copied crew (${copiedStepCrew.length} workers) to this step`) : (isAr ? 'انسخ طاقماً من أي خطوة أولاً لتفعيله' : 'Copy a crew first')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      canPaste
                                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-300 shadow-2xs'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed opacity-50'
                                    }`}
                                  >
                                    <ClipboardPaste className="h-3 w-3" />
                                    <span>{isAr ? 'لصق' : 'Paste'}</span>
                                  </button>

                                  {/* Delete Step Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePalletReworkStep(idx)}
                                    disabled={(palletFormData.stepStaffing || []).length <= 1}
                                    title={isAr ? 'حذف هذه الخطوة' : 'Remove step'}
                                    className="p-1 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Assigned Workers Chips */}
                              <div className="flex flex-wrap items-center gap-1 min-h-[30px] p-1.5 bg-slate-50/80 rounded-xl border border-dashed border-slate-200">
                                {!isStepAssigned ? (
                                  <span className="text-[10px] text-slate-400 italic px-1">
                                    {isAr ? 'لم يُسند عمال بعد' : 'No workers assigned yet'}
                                  </span>
                                ) : (
                                  (step.workers || []).map((w) => (
                                    <span
                                      key={w.workerId}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md text-[10px] font-bold shadow-2xs"
                                    >
                                      <User className="h-2.5 w-2.5 text-indigo-600 shrink-0" />
                                      <span className="truncate max-w-[110px]">{w.workerName}</span>
                                      {w.isManual && <span className="text-[10px] text-amber-600 font-mono">({isAr ? 'مؤقت' : 'M'})</span>}
                                      <button
                                        type="button"
                                        onClick={() => handleToggleWorkerInPalletStep(step.stepNum, { id: w.workerId, name: w.workerName, isManual: w.isManual })}
                                        className="hover:text-rose-600 p-0.5 cursor-pointer text-slate-400 hover:bg-rose-50 rounded"
                                        title={isAr ? 'إزالة العامل من هذه الخطوة' : 'Remove worker'}
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Card Bottom: SearchableSelect to add worker + Quick Add */}
                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                              <div className="flex-1 min-w-0">
                                <SearchableSelect
                                  options={getWorkerOptionsForStep(step.workers, palletFormData.processId, step.stepNum)}
                                  value=""
                                  onChange={(workerId) => {
                                    if (!workerId) return;
                                    const found = combinedWorkerPool.find((w) => w.id === workerId);
                                    if (found) handleToggleWorkerInPalletStep(step.stepNum, found);
                                  }}
                                  placeholder={isAr ? '+ إضافة عامل للخطوة...' : '+ Assign worker...'}
                                  searchPlaceholder={isAr ? 'ابحث عن عامل...' : 'Search worker...'}
                                  emptyText={isAr ? 'لا يوجد عمال مطابقين' : 'No workers found'}
                                />
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setQuickWorkerTargetContext({ type: 'pallet', stepNum: step.stepNum });
                                  setShowQuickWorkerModal(true);
                                }}
                                className="p-2 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-xl text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                                title={isAr ? 'إضافة عامل مؤقت جديد' : 'Quick add worker'}
                              >
                                <UserPlus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'جديد' : 'New'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      };

                      const renderPalletStepCard = (step) => {
                        const isStepAssigned = (step.workers || []).length > 0;
                        const isCopiedFromThis = lastCopiedStepNum === step.stepNum;
                        const canPaste = Boolean(copiedStepCrew && copiedStepCrew.length > 0);

                        return (
                          <div
                            key={step.stepNum}
                            className={`p-3 rounded-2xl border transition-all flex flex-col justify-between gap-2.5 shadow-2xs ${
                              step.mandatory && !isStepAssigned
                                ? 'bg-rose-50/50 border-rose-300 ring-1 ring-rose-200'
                                : step.mandatory && isStepAssigned
                                ? 'bg-white border-emerald-300 ring-1 ring-emerald-200/50'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 ${
                                      step.mandatory && !isStepAssigned
                                        ? 'bg-rose-600 text-white'
                                        : step.mandatory && isStepAssigned
                                        ? 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                                    }`}
                                  >
                                    {step.stepNum}
                                  </span>
                                  <div className="min-w-0">
                                    <span className="font-extrabold text-slate-900 text-xs block truncate" title={step.stepName}>
                                      {step.stepName}
                                    </span>
                                    {step.stepDesc && (
                                      <span className="text-[10px] text-slate-400 block truncate" title={step.stepDesc}>
                                        {step.stepDesc}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {step.mandatory ? (
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold flex items-center gap-0.5 ${
                                        isStepAssigned
                                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                          : 'bg-rose-100 text-rose-800 border border-rose-300'
                                      }`}
                                    >
                                      {isAr ? (isStepAssigned ? 'مكتمل' : 'مطلوب') : (isStepAssigned ? 'Done' : 'Required')}
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                      {isAr ? 'اختياري' : 'Optional'}
                                    </span>
                                  )}

                                  {/* Subtle Copy Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyStepCrew(step)}
                                    disabled={!isStepAssigned}
                                    title={isStepAssigned ? (isAr ? 'نسخ طاقم هذه الخطوة' : 'Copy this step crew') : (isAr ? 'لا يوجد طاقم لنسخه' : 'No crew to copy')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      isCopiedFromThis
                                        ? 'bg-emerald-600 text-white shadow-2xs'
                                        : isStepAssigned
                                        ? 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-200'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed'
                                    }`}
                                  >
                                    <Copy className="h-3 w-3" />
                                    <span>{isCopiedFromThis ? (isAr ? 'تم!' : 'Copied!') : (isAr ? 'نسخ' : 'Copy')}</span>
                                  </button>

                                  {/* Subtle Paste Button */}
                                  <button
                                    type="button"
                                    onClick={() => handlePasteStepCrewInPallet(step.stepNum)}
                                    disabled={!canPaste}
                                    title={canPaste ? (isAr ? `إضافة الطاقم المنسوخ (${copiedStepCrew.length} عمال) إلى طاقم هذه الخطوة` : `Append copied crew (${copiedStepCrew.length} workers) to this step`) : (isAr ? 'انسخ طاقماً من أي خطوة أولاً لتفعيله' : 'Copy a crew first')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      canPaste
                                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-300 shadow-2xs'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed opacity-50'
                                    }`}
                                  >
                                    <ClipboardPaste className="h-3 w-3" />
                                    <span>{isAr ? 'لصق' : 'Paste'}</span>
                                  </button>
                                </div>
                              </div>

                              {/* Assigned Workers Chips */}
                              <div className="flex flex-wrap items-center gap-1 min-h-[30px] p-1.5 bg-slate-50/80 rounded-xl border border-dashed border-slate-200 mt-2">
                                {!isStepAssigned ? (
                                  <span className="text-[10px] text-slate-400 italic px-1">
                                    {step.mandatory
                                      ? (isAr ? 'يجب تعيين عامل واحد على الأقل' : 'Must assign at least 1 worker')
                                      : (isAr ? 'اختياري' : 'Optional')}
                                  </span>
                                ) : (
                                  (step.workers || []).map((w) => (
                                    <span
                                      key={w.workerId}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md text-[10px] font-bold shadow-2xs"
                                    >
                                      <User className="h-2.5 w-2.5 text-indigo-600 shrink-0" />
                                      <span className="truncate max-w-[110px]">{w.workerName}</span>
                                      {w.isManual && <span className="text-[10px] text-amber-600 font-mono">({isAr ? 'مؤقت' : 'M'})</span>}
                                      <button
                                        type="button"
                                        onClick={() => handleToggleWorkerInPalletStep(step.stepNum, { id: w.workerId, name: w.workerName, isManual: w.isManual })}
                                        className="hover:text-rose-600 p-0.5 cursor-pointer text-slate-400 hover:bg-rose-50 rounded"
                                        title={isAr ? 'إزالة العامل من هذه الخطوة' : 'Remove worker'}
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Card Bottom: SearchableSelect to add worker + Quick Add */}
                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                              <div className="flex-1 min-w-0">
                                <SearchableSelect
                                  options={getWorkerOptionsForStep(step.workers, palletFormData.processId, step.stepNum)}
                                  value=""
                                  onChange={(workerId) => {
                                    if (!workerId) return;
                                    const found = combinedWorkerPool.find((w) => w.id === workerId);
                                    if (found) handleToggleWorkerInPalletStep(step.stepNum, found);
                                  }}
                                  placeholder={isAr ? '+ إضافة عامل للخطوة...' : '+ Assign worker...'}
                                  searchPlaceholder={isAr ? 'ابحث عن عامل...' : 'Search worker...'}
                                  emptyText={isAr ? 'لا يوجد عمال مطابقين' : 'No workers found'}
                                />
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setQuickWorkerTargetContext({ type: 'pallet', stepNum: step.stepNum });
                                  setShowQuickWorkerModal(true);
                                }}
                                className="p-2 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-xl text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                                title={isAr ? 'إضافة عامل مؤقت جديد' : 'Quick add worker'}
                              >
                                <UserPlus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'جديد' : 'New'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      };

                      if (palletTargetOrder?.isRework) {
                        return (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between px-1">
                              <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                                <Layers className="h-3.5 w-3.5 text-amber-600" />
                                <span>{isAr ? 'خطوات مسار إعادة التشغيل للباليتة:' : 'Pallet Rework Steps:'}</span>
                              </span>
                              <button
                                type="button"
                                onClick={handleAddPalletReworkStep}
                                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs transition cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'إضافة خطوة' : 'Add Step'}</span>
                              </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {palletFormData.stepStaffing.map((step, idx) => renderPalletReworkStepCard(step, idx))}
                            </div>
                            <button
                              type="button"
                              onClick={handleAddPalletReworkStep}
                              className="w-full py-2.5 bg-amber-50 hover:bg-amber-100/80 text-amber-900 border border-dashed border-amber-300 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer shadow-2xs"
                            >
                              <Plus className="h-4 w-4 text-amber-600" />
                              <span>{isAr ? 'إضافة خطوة تصليح' : 'Add Rework Step'}</span>
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-4">
                          {/* Mandatory Steps Group (On Top) */}
                          {mandatorySteps.length > 0 && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between px-1">
                                <span className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
                                  <span>{isAr ? 'الخطوات الإلزامية' : 'Mandatory Steps'}</span>
                                </span>
                                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                                  mandatorySteps.every((s) => (s.workers || []).length > 0)
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}>
                                  {isAr ? `${mandatorySteps.filter((s) => (s.workers || []).length > 0).length} من ${mandatorySteps.length} مُعيّن` : `${mandatorySteps.filter((s) => (s.workers || []).length > 0).length} of ${mandatorySteps.length} assigned`}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {mandatorySteps.map(renderPalletStepCard)}
                              </div>
                            </div>
                          )}

                          {/* Optional Steps Group (Below) */}
                          {optionalSteps.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-indigo-200/60">
                              <div className="flex items-center justify-between px-1">
                                <span className="text-xs font-black text-slate-600 flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full bg-slate-400"></span>
                                  <span>{isAr ? 'الخطوات الاختيارية' : 'Optional Steps'}</span>
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                  {isAr ? `${optionalSteps.length} خطوة` : `${optionalSteps.length} steps`}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {optionalSteps.map(renderPalletStepCard)}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات الباليتة' : 'Pallet Notes'}</label>
                <input
                  type="text"
                  placeholder={isAr ? 'ملاحظات اختيارية عن الباليتة...' : 'Optional notes...'}
                  value={palletFormData.notes}
                  onChange={(e) => setPalletFormData({ ...palletFormData, notes: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-xl bg-white text-xs"
                />
              </div>

              {/* Optional Pallet Snapshot / Picture */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Camera className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? 'صورة الباليتة (اختياري)' : 'Pallet Picture (Optional)'}</span>
                  </label>
                  {palletFormData.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setPalletFormData({ ...palletFormData, imageUrl: '' })}
                      className="text-[11px] font-bold text-rose-600 hover:text-rose-800 transition cursor-pointer flex items-center gap-1"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{isAr ? 'إزالة الصورة' : 'Remove Photo'}</span>
                    </button>
                  )}
                </div>

                {palletFormData.imageUrl ? (
                  <div className="flex items-center gap-3">
                    <div className="relative group">
                      <img
                        src={palletFormData.imageUrl}
                        alt="Pallet Snapshot"
                        className="h-28 w-36 rounded-xl object-cover border border-slate-200 shadow-2xs cursor-pointer hover:opacity-95"
                        onClick={() => setImagePreviewModal({
                          url: palletFormData.imageUrl,
                          title: isAr ? `معاينة صورة الباليتة #${palletFormData.palletNumber}` : `Pallet #${palletFormData.palletNumber} Photo`,
                          subtitle: `${palletTargetOrder.productNameAr} • ${palletFormData.qtyLarge} ${palletTargetOrder.outputLargeUnit}`
                        })}
                      />
                      <button
                        type="button"
                        onClick={() => setImagePreviewModal({
                          url: palletFormData.imageUrl,
                          title: isAr ? `معاينة صورة الباليتة #${palletFormData.palletNumber}` : `Pallet #${palletFormData.palletNumber} Photo`,
                          subtitle: `${palletTargetOrder.productNameAr} • ${palletFormData.qtyLarge} ${palletTargetOrder.outputLargeUnit}`
                        })}
                        className="absolute bottom-2 end-2 px-1.5 py-0.5 bg-black/60 hover:bg-black text-white rounded-lg text-[10px] flex items-center gap-1 cursor-pointer shadow-xs"
                      >
                        <Eye className="h-3 w-3" />
                        <span>{isAr ? 'تكبير' : 'View'}</span>
                      </button>
                    </div>

                    <div className="text-xs text-slate-500 space-y-1">
                      <p className="font-medium text-emerald-700 flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        <span>{isAr ? 'تم إرفاق صورة الباليتة بنجاح' : 'Photo attached successfully'}</span>
                      </p>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-[11px] font-bold text-indigo-700 cursor-pointer transition shadow-2xs">
                        <Camera className="h-3.5 w-3.5" />
                        <span>{isAr ? 'تغيير الصورة' : 'Change Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const compressed = await compressImage(file, 800, 800, 0.75);
                              setPalletFormData((prev) => ({ ...prev, imageUrl: compressed }));
                            } catch (err) {
                              console.error('Failed to process pallet image:', err);
                              showAlert({ message: isAr ? 'فشل معالجة الصورة.' : 'Failed to process image.', variant: 'error' });
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="flex flex-col sm:flex-row items-center justify-center gap-2 p-3 bg-white hover:bg-slate-100/70 border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl transition cursor-pointer text-slate-600 text-xs font-bold text-center">
                      <UploadCloud className="h-5 w-5 text-indigo-600" />
                      <span>{isAr ? 'التقاط صورة للباليتة بكاميرا الموبايل أو اختيار ملف...' : 'Snap photo with camera or choose image file...'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImage(file, 800, 800, 0.75);
                            setPalletFormData((prev) => ({ ...prev, imageUrl: compressed }));
                          } catch (err) {
                            console.error('Failed to process pallet image:', err);
                            showAlert({ message: isAr ? 'فشل معالجة الصورة.' : 'Failed to process image.', variant: 'error' });
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </div>

              {isAdminPalletAction && (
                <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-2xl space-y-1.5">
                  <label className="block font-bold text-purple-900 text-xs flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-purple-600" />
                    <span>{isAr ? 'سبب التعديل الإداري (إلزامي للتوثيق المالي - 5 أحرف على الأقل) *' : 'Admin Modification Reason (Mandatory - min 5 chars) *'}</span>
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={adminPalletReason}
                    onChange={(e) => setAdminPalletReason(e.target.value)}
                    placeholder={isAr ? 'مثال: تعديل عدد الكراتين وتصحيح الخطأ المسجل في الوردية...' : 'e.g. Correcting carton count error recorded during shift...'}
                    className="w-full p-2 border border-purple-300 rounded-xl bg-white text-xs focus:ring-2 focus:ring-purple-500 font-medium"
                  />
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowPalletModal(false);
                    setIsAdminPalletAction(false);
                    setAdminPalletReason('');
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold hover:bg-slate-50 transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                {!isAdminPalletAction && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleSavePalletPassport(true, [])}
                    className="px-4 py-2 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-xl font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    title={isAr ? 'حفظ الباليتة كمعلقة بانتظار توفر الخامات دون خصم مخزني' : 'Save pallet as waiting materials without inventory deduction'}
                  >
                    <Clock className="h-4 w-4 text-amber-600" />
                    <span>{isAr ? 'حفظ كمعلقة' : 'Save Pending'}</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={isSaving || (isAdminPalletAction && (!adminPalletReason || adminPalletReason.trim().length < 5))}
                  className={`px-6 py-2 rounded-xl font-bold shadow-xs flex items-center gap-1.5 text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isAdminPalletAction ? 'bg-purple-600 hover:bg-purple-700' : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {isAdminPalletAction ? <ShieldAlert className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>{isAdminPalletAction ? (isAr ? 'تأكيد التعديل' : 'Apply Edit') : (isAr ? 'حفظ الباليتة' : 'Save Pallet')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PLAN ASSIGNMENT MODAL (Sub-Tab 1) - HIGH CONTRAST MODULAR CARDS */}
      {showPlanModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-6xl w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header with Subtle Micro-MO Badge */}
            <div className="sticky -top-7 -mt-7 pt-7 bg-white z-20 flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-50 text-blue-700 rounded-xl">
                  <Calendar className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr ? 'تحديد المنتج، خيار التعبئة، والكميات، ومستوى الأهمية والمطابقة' : 'Specify finished good, packaging option, batch targets, and priority'}
                  >
                    {editingPlanOrder ? (isAr ? 'تعديل أمر تشغيل' : 'Edit Work Order') : (isAr ? 'أمر تشغيل جديد' : 'New Work Order')}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {/* Subtle Header MO Chip with CopyableCode */}
                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-xl shadow-2xs">
                  <CopyableCode code={planFormData.orderNumber} className="text-[11px] font-bold text-slate-800" />
                </div>

                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Special Rework Order Context Banner */}
            {planFormData.isRework && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 animate-in fade-in">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-amber-100 text-amber-800 rounded-xl">
                    <Wrench className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-extrabold text-sm flex items-center gap-2">
                      <span>{isAr ? 'أمر تصليح' : 'Rework Order'}</span>
                      <span className="px-2 py-0.5 bg-amber-200 text-amber-900 rounded-md font-bold text-[10px]">
                        {isAr ? 'تصليح معيب' : 'Rework'}
                      </span>
                      {planFormData.detectedFromOrderNumber && (
                        <span className="px-2 py-0.5 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md font-bold text-[10px] flex items-center gap-1">
                          <Sparkles className="h-3 w-3 text-indigo-600" />
                          <span>{isAr ? `تطابق خامات تشغيلة سابقة #${planFormData.detectedFromOrderNumber}` : `Matched run #${planFormData.detectedFromOrderNumber}`}</span>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-amber-800 mt-1">
                      {isAr
                        ? `مرتبط بإشعارات المرتجع: ${(planFormData.reworkSourceVouchers || []).join('، ')} | العيوب المسجلة: ${(planFormData.reworkFaultTags || []).join('، ')}`
                        : `Vouchers: ${(planFormData.reworkSourceVouchers || []).join(', ')} | Tags: ${(planFormData.reworkFaultTags || []).join(', ')}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {planFormData.originalReturnQtySmall != null && (
                    <div className="px-3 py-1.5 bg-purple-100 border border-purple-300 rounded-xl text-end font-bold text-purple-950 shadow-2xs">
                      <span className="text-[10px] block text-purple-700 flex items-center gap-1 justify-end">
                        <RotateCcw className="h-3 w-3" />
                        <span>{isAr ? 'أصل المرتجع المستلم:' : 'Original Return Received:'}</span>
                      </span>
                      <span className="font-mono text-xs text-purple-950 font-black">
                        {planFormData.originalReturnQtyLarge != null ? planFormData.originalReturnQtyLarge : parseFloat((planFormData.originalReturnQtySmall / (planFormData.packagingRatio || 12)).toFixed(4))} {isAr ? 'كرتونة' : 'ctns'}
                        {' '}<span className="font-normal text-purple-700">({planFormData.originalReturnQtySmall} {isAr ? 'عبوة' : 'units'})</span>
                      </span>
                    </div>
                  )}

                  {Number(planFormData.missingSmallUnits) > 0 && (
                    <div className="px-3 py-1.5 bg-amber-100/80 border border-amber-300 rounded-xl text-end font-bold text-amber-900">
                      <span className="text-[10px] block text-amber-800">{isAr ? 'نواقص لإكمال الكراتين:' : 'Missing units to complete:'}</span>
                      <span className="font-mono text-xs text-amber-950 font-black">
                        +{planFormData.missingSmallUnits} {isAr ? 'عبوة مطلوبة' : 'units'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleSavePlanOrder} className="space-y-4 text-xs">
              {/* SECTION 1: TARGET FINISHED SKU, PACKAGING OPTION & BOM RECIPE */}
              <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200/90 shadow-2xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                  <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                    <Package className="h-4 w-4 text-blue-600" />
                    <span>{isAr ? 'المنتج والتركيبة' : 'Product & Recipe'}</span>
                  </span>
                  {planFormData.finishedProductId && (
                    <CopyableCode code={planFormData.finishedProductId} prefix="SKU:" />
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                  {/* Artwork Preview Thumbnail */}
                  <div className="lg:col-span-4 flex items-center gap-3 p-2 bg-white rounded-xl border border-slate-200 shadow-2xs">
                    {(() => {
                      const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
                      const opt = (prod?.packagingOptions || []).find((o) => o.suffix === planFormData.packagingOptionSuffix);
                      const resolvedImg = opt?.imageFile || prod?.imageFile || '';

                      return (
                        <>
                          {resolvedImg ? (
                            <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden group/modalimg">
                              <img
                                src={resolvedImg}
                                alt="Product Artwork"
                                onClick={() => setImagePreviewModal({
                                  url: resolvedImg,
                                  title: `${prod?.nameAr || ''} - ${opt?.nameAr || ''}`,
                                  subtitle: `${prod?.code || ''} • ${opt?.suffix || ''}`
                                })}
                                className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                title={isAr ? 'انقر للمعاينة' : 'Click to preview'}
                              />
                            </div>
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs">
                              <Package className="h-6 w-6" />
                            </div>
                          )}
                          <div className="truncate">
                            <span className="font-bold text-slate-900 block text-xs truncate">
                              {prod?.nameAr || (isAr ? 'لم يتم تحديد صنف' : 'No SKU Selected')}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono block">
                              {opt?.nameAr || (isAr ? 'العبوة القياسية' : 'Standard')} {opt?.packagingRatio ? `(شدة: ${opt.packagingRatio})` : ''}
                            </span>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Product Searchable Select */}
                  <div className="lg:col-span-8">
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المنتج التام المستهدف *' : 'Target Finished Good *'}</label>
                    <SearchableSelect
                      value={planFormData.finishedProductId}
                      onChange={handlePlanProductChange}
                      options={finishedProducts.map((p) => ({
                        value: p.code,
                        label: p.nameAr,
                        sublabel: p.code,
                      }))}
                      placeholder={isAr ? '-- اختر المنتج التام --' : '-- Select Finished Product --'}
                      isAr={isAr}
                      required
                    />
                  </div>
                </div>

                {/* Packaging Option & BOM Recipe Selectors */}
                {(() => {
                  const prod = finishedProducts.find((p) => p.code === planFormData.finishedProductId);
                  const showOptionSelect = hasMultiplePackingOptions(prod);
                  const options = prod?.packagingOptions || [];
                  return (
                    <div className={`grid grid-cols-1 ${showOptionSelect ? 'sm:grid-cols-2' : ''} gap-3 pt-1 border-t border-slate-200/60`}>
                      {showOptionSelect && (
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">{isAr ? 'خيار وتصميم العبوة *' : 'Packaging Option *'}</label>
                          <select
                            value={planFormData.packagingOptionSuffix}
                            onChange={(e) => handlePlanOptionChange(e.target.value)}
                            className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 text-xs focus:ring-2 focus:ring-blue-500"
                          >
                            {options.map((opt) => {
                              const optLbl = resolveDisplayPackingOptionLabel({
                                product: prod,
                                suffix: opt.suffix,
                                rawNameAr: opt.nameAr,
                                rawNameEn: opt.nameEn,
                                isAr,
                              });
                              return (
                                <option key={opt.suffix} value={opt.suffix}>
                                  [{opt.suffix}] {optLbl || (isAr ? `تعبئة ${opt.suffix}` : `Pack ${opt.suffix}`)} (شدة: {opt.packagingRatio || prod?.packagingRatio || 12})
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}

                  <div>
                    <label className="block font-bold text-slate-700 mb-1" title={isAr ? 'تركيبة الإنتاج (BOM Recipe)' : 'Bill of Materials Recipe'}>{isAr ? 'تركيبة الإنتاج *' : 'BOM Recipe *'}</label>
                    <select
                      value={planFormData.bomRecipeId}
                      onChange={(e) => setPlanFormData({ ...planFormData, bomRecipeId: e.target.value, componentSelections: {} })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-indigo-900 text-xs focus:ring-2 focus:ring-indigo-500"
                      required
                    >
                      {availableBomRecipesForPlan.length === 0 ? (
                        <option value="">{isAr ? '-- لا توجد تركيبة مسجلة لهذا الصنف --' : '-- No Recipe Found --'}</option>
                      ) : (
                        availableBomRecipesForPlan.map((rec) => (
                          <option key={rec.code || rec.id} value={rec.code || rec.id}>
                            [{rec.code}] {rec.nameAr || rec.nameEn} {rec.scopeType === 'option_specific' && rec.packagingOptionSuffix ? `[${rec.packagingOptionSuffix}]` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
                  );
                })()}
              </div>

              {/* SECTION 2: PRODUCTION TARGETS, SHIFT DATE & SEQUENCE */}
              <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200/90 shadow-2xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                  <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                    <Boxes className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? 'الكميات والجدولة' : 'Targets & Schedule'}</span>
                  </span>
                </div>

                {/* Prominent Original Return Qty Breakdown for Rework Orders */}
                {planFormData.isRework && planFormData.originalReturnQtySmall != null && (
                  <div className="p-3 bg-purple-50/90 border border-purple-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-purple-900">
                      <RotateCcw className="h-4 w-4 text-purple-600 shrink-0" />
                      <span className="font-bold">
                        {isAr ? 'أصل كمية المرتجع المستلمة من العميل:' : 'Original Received Return Quantity:'}
                      </span>
                      <span className="font-mono font-black text-purple-950 bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-200">
                        {planFormData.originalReturnQtyLarge != null ? planFormData.originalReturnQtyLarge : parseFloat((planFormData.originalReturnQtySmall / (planFormData.packagingRatio || 12)).toFixed(4))} {isAr ? 'كرتونة' : 'Cartons'} ({planFormData.originalReturnQtySmall} {isAr ? 'عبوة' : 'units'})
                      </span>
                    </div>
                    <div className="text-[11px] text-purple-700 font-medium">
                      {Number(planFormData.missingSmallUnits) > 0 ? (
                        <span>
                          {isAr
                            ? `الكمية المخططة أدناه (${planFormData.plannedQtyLarge} كرتونة) تشمل استكمال الكسر بعدد +${planFormData.missingSmallUnits} عبوة جديدة.`
                            : `Planned target below (${planFormData.plannedQtyLarge} cartons) includes topping up the fraction by +${planFormData.missingSmallUnits} new units.`}
                        </span>
                      ) : (
                        <span>
                          {isAr
                            ? 'الكمية المخططة مطابقة تماماً للمرتجع المستلم.'
                            : 'Planned target matches the received return quantity.'}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Material Bottleneck Alert Banner with 1-Click Cap Action */}
                {planBottleneckInfo && planBottleneckInfo.deficitCartons > 0 && (
                  <div className="p-3 bg-amber-50/90 border border-amber-300 rounded-xl space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="font-extrabold text-amber-950 text-xs">
                          {isAr ? 'اختناق خامات' : 'Material Bottleneck'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePlanQtyChange('plannedQtyLarge', planBottleneckInfo.maxProducibleCartons)}
                        className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold shadow-2xs flex items-center gap-1 transition cursor-pointer"
                      >
                        <Zap className="h-3 w-3" />
                        <span>
                          {isAr
                            ? `تقليص فوري للحد الأقصى المتاح (${planBottleneckInfo.maxProducibleCartons} كرتونة)`
                            : `Cap to available stock (${planBottleneckInfo.maxProducibleCartons} ctns)`}
                        </span>
                      </button>
                    </div>
                    <p className="text-[11px] text-amber-900 leading-relaxed font-medium">
                      {isAr
                        ? `الكمية المخططة (${planBottleneckInfo.plannedCartons} كرتونة) تتجاوز الرصيد المتاح للوط/التنوع المحدد لخامة [${planBottleneckInfo.bottleneckComps.map((b) => b.materialNameAr).join(', ')}]. أقصى كمية يمكن إنتاجها دون توقف هي (${planBottleneckInfo.maxProducibleCartons} كرتونة) بعجز قدره (-${planBottleneckInfo.deficitCartons} كرتونة). عند الحفظ سيتاح لك تقسيم الأمر تلقائياً.`
                        : `Planned target (${planBottleneckInfo.plannedCartons} cartons) exceeds available stock for [${planBottleneckInfo.bottleneckComps.map((b) => b.materialNameAr).join(', ')}]. Maximum producible without interruption is (${planBottleneckInfo.maxProducibleCartons} ctns) with a shortfall of (-${planBottleneckInfo.deficitCartons} ctns).`}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  {/* Cartons Target */}
                  <div>
                    <label className="block font-bold text-slate-800 mb-1">{isAr ? 'الكمية بالكرتونة *' : 'Target Cartons *'}</label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      required
                      value={planFormData.plannedQtyLarge}
                      onChange={(e) => handlePlanQtyChange('plannedQtyLarge', e.target.value)}
                      className="w-full p-2 border-2 border-emerald-400 rounded-xl bg-white font-mono font-bold text-center text-sm text-slate-900 focus:ring-2 focus:ring-emerald-500"
                    />
                    {planFormData.isRework && planFormData.originalReturnQtySmall != null && (
                      <span className="text-[10px] text-purple-700 font-bold block mt-1">
                        {isAr ? 'أصل المرتجع:' : 'Orig Return:'}{' '}
                        <b className="font-mono">
                          {planFormData.originalReturnQtyLarge != null
                            ? planFormData.originalReturnQtyLarge
                            : parseFloat((planFormData.originalReturnQtySmall / (planFormData.packagingRatio || 12)).toFixed(4))}{' '}
                          {isAr ? 'كرتونة' : 'ctns'}
                        </b>
                      </span>
                    )}
                  </div>

                  {/* Units Equivalent Target */}
                  <div>
                    <label className="block font-bold text-slate-800 mb-1">{isAr ? 'إجمالي العبوات المكافئة *' : 'Total Units *'}</label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      required
                      value={planFormData.plannedQtySmall}
                      onChange={(e) => handlePlanQtyChange('plannedQtySmall', e.target.value)}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center text-sm text-blue-700 focus:ring-2 focus:ring-blue-500"
                    />
                    {planFormData.isRework && planFormData.originalReturnQtySmall != null && (
                      <span className="text-[10px] text-purple-700 font-bold block mt-1">
                        {isAr ? 'أصل المرتجع:' : 'Orig Return:'}{' '}
                        <b className="font-mono">{planFormData.originalReturnQtySmall} {isAr ? 'عبوة' : 'units'}</b>
                      </span>
                    )}
                  </div>

                  {/* Planned Shift Date */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ التشغيل المخطط *' : 'Planned Date *'}</label>
                    <input
                      type="date"
                      required
                      value={planFormData.planDate}
                      onChange={(e) => setPlanFormData({ ...planFormData, planDate: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-slate-900 text-xs focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  {/* Suggested Execution Sequence */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1 flex items-center justify-between">
                      <span>{isAr ? 'الترتيب المقترح للتنفيذ *' : 'Execution Sequence *'}</span>
                      <span className="text-[10px] text-slate-400 font-normal">#{planFormData.importanceRank}</span>
                    </label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      required
                      value={planFormData.importanceRank}
                      onChange={(e) => setPlanFormData({ ...planFormData, importanceRank: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-extrabold text-center text-sm text-indigo-900 focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION 3: OPERATIONAL CONSTRAINTS & REMARKS (ZERO EMOJIS, HIGH CONTRAST) */}
              <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200/90 shadow-2xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
                  <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                    <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? 'قواعد التنفيذ' : 'Execution Rules'}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Priority Level */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الأولوية *' : 'Priority *'}</label>
                    <select
                      value={planFormData.priority}
                      onChange={(e) => setPlanFormData({ ...planFormData, priority: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="urgent">{isAr ? 'مستعجل' : 'Urgent'}</option>
                      <option value="important">{isAr ? 'مهم' : 'Important'}</option>
                      <option value="today">{isAr ? 'خلال اليوم' : 'Today'}</option>
                      <option value="prep_and_run">{isAr ? 'تجهيز وتشغيل' : 'Prep & Run'}</option>
                      <option value="prep_only">{isAr ? 'تجهيز فقط' : 'Prep Only'}</option>
                    </select>
                  </div>

                  {/* Quantity Exactness Criteria */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'مطابقة الكمية *' : 'Qty Exactness *'}</label>
                    <select
                      value={planFormData.qtyExactness}
                      onChange={(e) => setPlanFormData({ ...planFormData, qtyExactness: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="approximate">{isAr ? 'تقريبي' : 'Approximate'}</option>
                      <option value="at_least">{isAr ? 'لا يقل عن' : 'At Least'}</option>
                      <option value="at_most">{isAr ? 'لا يزيد عن' : 'At Most'}</option>
                      <option value="exact">{isAr ? 'بالضبط' : 'Exact'}</option>
                      <option value="as_per_materials">{isAr ? 'حسب الخامات' : 'Per Materials'}</option>
                      <option value="as_per_time">{isAr ? 'حسب الوقت' : 'Per Time'}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات وتوجيهات التشغيل' : 'Batch Notes & Remarks'}</label>
                  <input
                    type="text"
                    placeholder={isAr ? 'مثال: التأكد من ضبط درجة حرارة اللحام، طباعة تاريخ الإنتاج...' : 'e.g. Verify shrink temperature...'}
                    value={planFormData.notes}
                    onChange={(e) => setPlanFormData({ ...planFormData, notes: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white text-xs"
                  />
                </div>
              </div>

              {/* SECTION 4: PRODUCTION PROCESS & STEP STAFFING (مسار التشغيل وتعيين الطاقم) */}
              <div className={`p-4 rounded-2xl border shadow-2xs space-y-3 ${planFormData.isRework ? 'bg-amber-50/40 border-amber-200' : 'bg-slate-50/80 border-slate-200/90'}`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
                  <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                    {planFormData.isRework ? (
                      <Wrench className="h-4 w-4 text-amber-600" />
                    ) : (
                      <Workflow className="h-4 w-4 text-cyan-600" />
                    )}
                    <span>
                      {planFormData.isRework
                        ? (isAr ? 'مسار التصليح والطاقم' : 'Rework SOP & Crew')
                        : (isAr ? 'المسار والطاقم' : 'Process & Crew')}
                    </span>
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {planFormData.isRework ? (
                      <>
                        <span className="text-[11px] text-amber-900 font-semibold">{isAr ? 'مسارات سابقة:' : 'Past Rework:'}</span>
                        <div className="w-56 max-w-full">
                          <SearchableSelect
                            options={availablePlanReworkProcesses}
                            value={planFormData.processId}
                            onChange={(val) => handleSelectPlanReworkProcess(val, inheritReworkWithCrew)}
                            placeholder={isAr ? '-- اختر مسار تصليح سابق --' : '-- Select Past Rework SOP --'}
                            searchPlaceholder={isAr ? 'ابحث في مسارات التصليح...' : 'Search rework SOPs...'}
                            emptyText={isAr ? 'لا توجد مسارات تصليح سابقة' : 'No past rework SOPs'}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectPlanReworkProcess('');
                            handleAddPlanReworkStep();
                          }}
                          className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer transition shadow-2xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isAr ? 'خطوات جديدة' : 'New Steps'}</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-500 font-semibold">{isAr ? 'المسار المفضل:' : 'Preferred Process:'}</span>
                        <div className="w-64 max-w-full">
                          <SearchableSelect
                            options={planProcessOptions}
                            value={planFormData.processId}
                            onChange={(val) => handlePlanProcessChange(val)}
                            placeholder={isAr ? '-- اختر مسار التشغيل --' : '-- Select Process --'}
                            searchPlaceholder={isAr ? 'ابحث في مسارات التشغيل...' : 'Search processes...'}
                            emptyText={isAr ? 'لا توجد مسارات تشغيل مطابقة' : 'No matching processes'}
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Rework Library Preview & Controls Bar */}
                {planFormData.isRework && (
                  <div className="p-3 bg-amber-100/60 border border-amber-200 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Sparkles className="h-4 w-4 text-amber-700 shrink-0" />
                      <div className="min-w-0">
                        <span className="font-bold text-amber-950 block text-[11px]">
                          {isAr ? 'اسم المسار التلقائي في مكتبة الخط:' : 'Line Library Process Name Preview:'}
                        </span>
                        <span className="text-[11px] font-mono font-extrabold text-amber-900 truncate block">
                          {planReworkPreviewName || (isAr ? 'بدون اسم' : 'Unnamed')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0 text-[11px]">
                      {planFormData.processId && (
                        <label className="flex items-center gap-1.5 cursor-pointer font-bold text-amber-900 hover:text-amber-950">
                          <input
                            type="checkbox"
                            checked={inheritReworkWithCrew}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setInheritReworkWithCrew(checked);
                              if (planFormData.processId) {
                                handleSelectPlanReworkProcess(planFormData.processId, checked);
                              }
                            }}
                            className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5"
                          />
                          <span>{isAr ? 'استيراد طاقم العمل السابق أيضاً' : 'Also load previous crew'}</span>
                        </label>
                      )}

                      <label className="flex items-center gap-1.5 cursor-pointer font-bold text-amber-900 hover:text-amber-950">
                        <input
                          type="checkbox"
                          checked={autosaveReworkProcess}
                          onChange={(e) => setAutosaveReworkProcess(e.target.checked)}
                          className="rounded text-amber-600 focus:ring-amber-500 h-3.5 w-3.5"
                        />
                        <span>{isAr ? 'حفظ تلقائي للمسار في مكتبة الخط' : 'Autosave to line library'}</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Staff Inheritance Quick Option (If candidate orders exist for this SOP process) */}
                {!planFormData.isRework && eligibleInheritanceOrders.orders.length > 0 && (
                  <div className="p-3 bg-gradient-to-r from-amber-50/90 via-orange-50/50 to-amber-50/90 border border-amber-200/90 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs">
                    <div className="flex items-start sm:items-center gap-2.5">
                      <div className="p-1.5 bg-amber-100 text-amber-800 rounded-lg shrink-0 mt-0.5 sm:mt-0">
                        <Users className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-amber-950">
                            {eligibleInheritanceOrders.isFallback
                              ? (isAr ? `استيراد طاقم من تاريخ سابق (${eligibleInheritanceOrders.fallbackDate}):` : `Inherit Crew from Recent Order (${eligibleInheritanceOrders.fallbackDate}):`)
                              : (isAr ? 'استيراد طاقم عمل مسار مماثل (اليوم):' : 'Inherit Crew from Same-Day Order:')}
                          </span>
                          <span className="text-[10px] font-semibold bg-amber-200/70 text-amber-900 px-1.5 py-0.2 rounded-full">
                            {eligibleInheritanceOrders.orders.length} {isAr ? 'أمر متاح' : 'available'}
                          </span>
                        </div>
                        <p className="text-[11px] text-amber-800/90 leading-tight mt-0.5">
                          {isAr
                            ? 'يمكنك استيراد وتطبيق توزيع العمال فوراً من أمر تشغيل آخر استخدم نفس مسار التشغيل.'
                            : 'Quickly copy and apply the crew assignment roster from another order using this same process.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
                      <div className="w-full md:w-72 max-w-full">
                        <SearchableSelect
                          options={inheritOrderOptions}
                          value={selectedInheritOrderId}
                          onChange={(val) => setSelectedInheritOrderId(val)}
                          placeholder={isAr ? '-- اختر أمر التشغيل المصدر --' : '-- Select Source Order --'}
                          searchPlaceholder={isAr ? 'ابحث بالمنتج أو رقم الأمر...' : 'Search product or order #...'}
                          emptyText={isAr ? 'لا توجد أوامر مطابقة' : 'No matching orders'}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyStaffInheritance}
                        disabled={!selectedInheritOrderId}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition shrink-0 cursor-pointer shadow-2xs ${
                          selectedInheritOrderId
                            ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-200 active:scale-95'
                            : 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300'
                        }`}
                        title={!selectedInheritOrderId ? (isAr ? 'اختر أمر تشغيل أولاً' : 'Select an order first') : ''}
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>{isAr ? 'استيراد الطاقم' : 'Inherit Crew'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Staff Inheritance Success Feedback Toast/Banner */}
                {!planFormData.isRework && inheritFeedback && (
                  <div className="p-2.5 px-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2 text-xs text-emerald-900 shadow-2xs animate-in fade-in duration-200">
                    <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span className="font-bold">
                      {isAr
                        ? 'تم استيراد طاقم العمل وتحديث الذاكرة اللحظية للخطوات بنجاح!'
                        : 'Crew assigned successfully and global step memory updated!'}
                    </span>
                  </div>
                )}

                {/* Optional note explaining planning vs pallet execution */}
                {!planFormData.isRework && (
                  <div className="p-2.5 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-start gap-2 text-blue-900 text-[11px]">
                    <Sparkles className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">{isAr ? 'مرونة التخطيط المسبق:' : 'Flexible Planning Rule:'} </span>
                      <span>
                        {isAr
                          ? 'يمكنك توزيع وتعيين طاقم العمل على خطوات مسار التشغيل الآن أو تركها ليتم تحديدها بصالة الإنتاج. تعيين عمال للخطوات الإلزامية اختياري هنا بالخطة، ولكنه إلزامي قطعي عند اعتماد كل باليتة.'
                          : 'Staffing can be assigned in advance or left for floor completion. Mandatory steps are skippable during planning, but strictly enforced on pallet completion.'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Active Crew Clipboard Banner */}
                {copiedStepCrew && copiedStepCrew.length > 0 && (
                  <div className="p-2 px-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between gap-2 text-xs text-emerald-900 shadow-2xs">
                    <div className="flex items-center gap-2 truncate">
                      <ClipboardPaste className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span className="font-bold">{isAr ? 'الحافظة نشطة:' : 'Clipboard active:'}</span>
                      <span className="truncate text-[11px] text-emerald-800">
                        {isAr
                          ? `تم نسخ طاقم مكون من (${copiedStepCrew.length}) عمال [${copiedStepCrew.map((w) => w.workerName).join('، ')}]. اضغط "لصق" على أي خطوة لإضافتهم لطاقمها.`
                          : `Copied crew with (${copiedStepCrew.length}) workers [${copiedStepCrew.map((w) => w.workerName).join(', ')}]. Click "Paste" on any step to append them.`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCopiedStepCrew(null)}
                      className="text-[10px] text-emerald-700 hover:text-emerald-950 font-bold px-2 py-0.5 rounded hover:bg-emerald-100 transition shrink-0 cursor-pointer"
                    >
                      {isAr ? 'إلغاء' : 'Clear'}
                    </button>
                  </div>
                )}

                {/* Steps and Multi-Worker Staffing Grid Grouped by Mandatoriness */}
                <div className="space-y-4 max-h-96 overflow-y-auto pe-1">
                  {(!planFormData.stepStaffing || planFormData.stepStaffing.length === 0) ? (
                    <div className="p-5 text-center text-slate-400 bg-white rounded-2xl border border-slate-200 text-xs space-y-2">
                      <div>
                        {planFormData.isRework
                          ? (isAr ? 'لم تتم إضافة خطوات لإعادة التشغيل بعد.' : 'No rework steps defined yet.')
                          : (isAr ? 'لم يتم تحديد مسار تشغيل. اختر مسار تشغيل من القائمة أعلاه لعرض خطواته وتوزيع الطاقم.' : 'No process selected. Choose a process to view its steps.')}
                      </div>
                      {planFormData.isRework && (
                        <button
                          type="button"
                          onClick={handleAddPlanReworkStep}
                          className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-700 shadow-2xs"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isAr ? 'إضافة أول خطوة' : 'Add First Step'}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    (() => {
                      const mandatorySteps = planFormData.stepStaffing.filter((s) => s.mandatory);
                      const optionalSteps = planFormData.stepStaffing.filter((s) => !s.mandatory);

                      const renderPlanReworkStepCard = (step, idx) => {
                        const isStepAssigned = (step.workers || []).length > 0;
                        const isCopiedFromThis = lastCopiedStepNum === step.stepNum;
                        const canPaste = Boolean(copiedStepCrew && copiedStepCrew.length > 0);

                        return (
                          <div
                            key={step.stepNum || idx}
                            className="p-3.5 bg-white rounded-2xl border border-amber-200 hover:border-amber-400 transition-all flex flex-col justify-between gap-3 shadow-2xs"
                          >
                            <div className="space-y-2.5">
                              {/* Step Top Bar: Badge, Step Name Input, Actions */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-1 min-w-0">
                                  <span className="w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 bg-amber-100 text-amber-900 border border-amber-300">
                                    {step.stepNum || idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={step.stepName || step.name || ''}
                                    onChange={(e) => handleUpdatePlanReworkStepName(idx, e.target.value)}
                                    placeholder={isAr ? `اسم خطوة إعادة التشغيل #${idx + 1}...` : `Rework step #${idx + 1} name...`}
                                    className="w-full text-xs font-bold text-slate-800 bg-amber-50/40 border border-amber-200 focus:border-amber-500 focus:bg-white rounded-lg px-2.5 py-1 outline-none transition"
                                  />
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Subtle Copy Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyStepCrew(step)}
                                    disabled={!isStepAssigned}
                                    title={isStepAssigned ? (isAr ? 'نسخ طاقم هذه الخطوة' : 'Copy this step crew') : (isAr ? 'لا يوجد طاقم لنسخه' : 'No crew to copy')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      isCopiedFromThis
                                        ? 'bg-emerald-600 text-white shadow-2xs'
                                        : isStepAssigned
                                        ? 'bg-slate-100 hover:bg-cyan-50 text-slate-700 hover:text-cyan-700 border border-slate-200 hover:border-cyan-200'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed'
                                    }`}
                                  >
                                    <Copy className="h-3 w-3" />
                                    <span>{isCopiedFromThis ? (isAr ? 'تم!' : 'Copied!') : (isAr ? 'نسخ' : 'Copy')}</span>
                                  </button>

                                  {/* Subtle Paste Button */}
                                  <button
                                    type="button"
                                    onClick={() => handlePasteStepCrewInPlan(step.stepNum)}
                                    disabled={!canPaste}
                                    title={canPaste ? (isAr ? `إضافة الطاقم المنسوخ (${copiedStepCrew.length} عمال) إلى طاقم هذه الخطوة` : `Append copied crew (${copiedStepCrew.length} workers) to this step`) : (isAr ? 'انسخ طاقماً من أي خطوة أولاً لتفعيله' : 'Copy a crew first')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      canPaste
                                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-300 shadow-2xs'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed opacity-50'
                                    }`}
                                  >
                                    <ClipboardPaste className="h-3 w-3" />
                                    <span>{isAr ? 'لصق' : 'Paste'}</span>
                                  </button>

                                  {/* Delete Step Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleRemovePlanReworkStep(idx)}
                                    disabled={(planFormData.stepStaffing || []).length <= 1}
                                    title={isAr ? 'حذف هذه الخطوة' : 'Remove step'}
                                    className="p-1 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              {/* Assigned Workers Chips */}
                              <div className="flex flex-wrap items-center gap-1 min-h-[30px] p-1.5 bg-slate-50/80 rounded-xl border border-dashed border-slate-200">
                                {!isStepAssigned ? (
                                  <span className="text-[10px] text-slate-400 italic px-1">
                                    {isAr ? 'لم يُسند عمال بعد (اختياري بالخطة)' : 'No workers assigned yet'}
                                  </span>
                                ) : (
                                  (step.workers || []).map((w) => (
                                    <span
                                      key={w.workerId}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md text-[10px] font-bold shadow-2xs"
                                    >
                                      <User className="h-2.5 w-2.5 text-indigo-600 shrink-0" />
                                      <span className="truncate max-w-[110px]">{w.workerName}</span>
                                      {w.isManual && <span className="text-[10px] text-amber-600 font-mono">({isAr ? 'مؤقت' : 'M'})</span>}
                                      <button
                                        type="button"
                                        onClick={() => handleToggleWorkerInPlanStep(step.stepNum, { id: w.workerId, name: w.workerName, isManual: w.isManual })}
                                        className="hover:text-rose-600 p-0.5 cursor-pointer text-slate-400 hover:bg-rose-50 rounded"
                                        title={isAr ? 'إزالة العامل' : 'Remove worker'}
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Card Bottom: SearchableSelect to add worker + Quick Add */}
                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                              <div className="flex-1 min-w-0">
                                <SearchableSelect
                                  options={getWorkerOptionsForStep(step.workers, planFormData.processId, step.stepNum)}
                                  value=""
                                  onChange={(workerId) => {
                                    if (!workerId) return;
                                    const found = combinedWorkerPool.find((w) => w.id === workerId);
                                    if (found) handleToggleWorkerInPlanStep(step.stepNum, found);
                                  }}
                                  placeholder={isAr ? '+ إضافة عامل للخطوة...' : '+ Assign worker...'}
                                  searchPlaceholder={isAr ? 'ابحث عن عامل...' : 'Search worker...'}
                                  emptyText={isAr ? 'لا يوجد عمال مطابقين' : 'No workers found'}
                                />
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setQuickWorkerTargetContext({ type: 'plan', stepNum: step.stepNum });
                                  setShowQuickWorkerModal(true);
                                }}
                                className="p-2 text-cyan-700 hover:bg-cyan-50 border border-cyan-300 rounded-xl text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                                title={isAr ? 'إضافة عامل مؤقت جديد' : 'Quick add worker'}
                              >
                                <UserPlus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'جديد' : 'New'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      };

                      const renderPlanStepCard = (step) => {
                        const isStepAssigned = (step.workers || []).length > 0;
                        const isCopiedFromThis = lastCopiedStepNum === step.stepNum;
                        const canPaste = Boolean(copiedStepCrew && copiedStepCrew.length > 0);

                        return (
                          <div
                            key={step.stepNum}
                            className={`p-3 rounded-2xl border transition-all flex flex-col justify-between gap-2.5 shadow-2xs ${
                              step.mandatory
                                ? isStepAssigned
                                  ? 'bg-white border-emerald-300 ring-1 ring-emerald-200/50'
                                  : 'bg-amber-50/40 border-amber-300'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-6 h-6 rounded-lg font-mono font-bold text-xs flex items-center justify-center shrink-0 ${
                                      step.mandatory
                                        ? isStepAssigned
                                          ? 'bg-emerald-100 text-emerald-900 border border-emerald-200'
                                          : 'bg-amber-100 text-amber-900 border border-amber-300'
                                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                                    }`}
                                  >
                                    {step.stepNum}
                                  </span>
                                  <div className="min-w-0">
                                    <span className="font-extrabold text-slate-900 text-xs block truncate" title={step.stepName}>
                                      {step.stepName}
                                    </span>
                                    {step.stepDesc && (
                                      <span className="text-[10px] text-slate-400 block truncate" title={step.stepDesc}>
                                        {step.stepDesc}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {step.mandatory ? (
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold flex items-center gap-0.5 ${
                                        isStepAssigned
                                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                                      }`}
                                    >
                                      {isAr ? (isStepAssigned ? 'معيّن' : 'مؤجل') : (isStepAssigned ? 'Assigned' : 'Pending')}
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                                      {isAr ? 'اختياري' : 'Optional'}
                                    </span>
                                  )}

                                  {/* Subtle Copy Button */}
                                  <button
                                    type="button"
                                    onClick={() => handleCopyStepCrew(step)}
                                    disabled={!isStepAssigned}
                                    title={isStepAssigned ? (isAr ? 'نسخ طاقم هذه الخطوة' : 'Copy this step crew') : (isAr ? 'لا يوجد طاقم لنسخه' : 'No crew to copy')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      isCopiedFromThis
                                        ? 'bg-emerald-600 text-white shadow-2xs'
                                        : isStepAssigned
                                        ? 'bg-slate-100 hover:bg-cyan-50 text-slate-700 hover:text-cyan-700 border border-slate-200 hover:border-cyan-200'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed'
                                    }`}
                                  >
                                    <Copy className="h-3 w-3" />
                                    <span>{isCopiedFromThis ? (isAr ? 'تم!' : 'Copied!') : (isAr ? 'نسخ' : 'Copy')}</span>
                                  </button>

                                  {/* Subtle Paste Button */}
                                  <button
                                    type="button"
                                    onClick={() => handlePasteStepCrewInPlan(step.stepNum)}
                                    disabled={!canPaste}
                                    title={canPaste ? (isAr ? `إضافة الطاقم المنسوخ (${copiedStepCrew.length} عمال) إلى طاقم هذه الخطوة` : `Append copied crew (${copiedStepCrew.length} workers) to this step`) : (isAr ? 'انسخ طاقماً من أي خطوة أولاً لتفعيله' : 'Copy a crew first')}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      canPaste
                                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-300 shadow-2xs'
                                        : 'bg-slate-50 text-slate-300 border border-slate-100 cursor-not-allowed opacity-50'
                                    }`}
                                  >
                                    <ClipboardPaste className="h-3 w-3" />
                                    <span>{isAr ? 'لصق' : 'Paste'}</span>
                                  </button>
                                </div>
                              </div>

                              {/* Assigned Workers Chips */}
                              <div className="flex flex-wrap items-center gap-1 min-h-[30px] p-1.5 bg-slate-50/80 rounded-xl border border-dashed border-slate-200 mt-2">
                                {!isStepAssigned ? (
                                  <span className="text-[10px] text-slate-400 italic px-1">
                                    {isAr ? 'لم يُسند عمال بعد' : 'No workers assigned'}
                                  </span>
                                ) : (
                                  (step.workers || []).map((w) => (
                                    <span
                                      key={w.workerId}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md text-[10px] font-bold shadow-2xs"
                                    >
                                      <User className="h-2.5 w-2.5 text-indigo-600 shrink-0" />
                                      <span className="truncate max-w-[110px]">{w.workerName}</span>
                                      {w.isManual && <span className="text-[10px] text-amber-600 font-mono">({isAr ? 'مؤقت' : 'M'})</span>}
                                      <button
                                        type="button"
                                        onClick={() => handleToggleWorkerInPlanStep(step.stepNum, { id: w.workerId, name: w.workerName, isManual: w.isManual })}
                                        className="hover:text-rose-600 p-0.5 cursor-pointer text-slate-400 hover:bg-rose-50 rounded"
                                        title={isAr ? 'إزالة العامل' : 'Remove worker'}
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>

                            {/* Card Bottom: SearchableSelect to add worker + Quick Add */}
                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                              <div className="flex-1 min-w-0">
                                <SearchableSelect
                                  options={getWorkerOptionsForStep(step.workers, planFormData.processId, step.stepNum)}
                                  value=""
                                  onChange={(workerId) => {
                                    if (!workerId) return;
                                    const found = combinedWorkerPool.find((w) => w.id === workerId);
                                    if (found) handleToggleWorkerInPlanStep(step.stepNum, found);
                                  }}
                                  placeholder={isAr ? '+ إضافة عامل للخطوة...' : '+ Assign worker...'}
                                  searchPlaceholder={isAr ? 'ابحث عن عامل...' : 'Search worker...'}
                                  emptyText={isAr ? 'لا يوجد عمال مطابقين' : 'No workers found'}
                                />
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setQuickWorkerTargetContext({ type: 'plan', stepNum: step.stepNum });
                                  setShowQuickWorkerModal(true);
                                }}
                                className="p-2 text-cyan-700 hover:bg-cyan-50 border border-cyan-300 rounded-xl text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer shadow-2xs"
                                title={isAr ? 'إضافة عامل مؤقت جديد' : 'Quick add worker'}
                              >
                                <UserPlus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'جديد' : 'New'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      };

                      if (planFormData.isRework) {
                        return (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between px-1">
                              <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                                <Layers className="h-3.5 w-3.5 text-amber-600" />
                                <span>{isAr ? 'خطوات أمر إعادة التشغيل المخصصة:' : 'Custom Rework Steps:'}</span>
                              </span>
                              <button
                                type="button"
                                onClick={handleAddPlanReworkStep}
                                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 shadow-2xs transition cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>{isAr ? 'إضافة خطوة جديدة' : 'Add Step'}</span>
                              </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {planFormData.stepStaffing.map((step, idx) => renderPlanReworkStepCard(step, idx))}
                            </div>
                            <button
                              type="button"
                              onClick={handleAddPlanReworkStep}
                              className="w-full py-2.5 bg-amber-50 hover:bg-amber-100/80 text-amber-900 border border-dashed border-amber-300 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer shadow-2xs"
                            >
                              <Plus className="h-4 w-4 text-amber-600" />
                              <span>{isAr ? 'إضافة خطوة تصليح' : 'Add Rework Step'}</span>
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-4">
                          {/* Mandatory Steps Group (On Top) */}
                          {mandatorySteps.length > 0 && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between px-1">
                                <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
                                  <span>{isAr ? 'الخطوات الإلزامية' : 'Mandatory Steps'}</span>
                                </span>
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                                  {isAr ? `${mandatorySteps.filter((s) => (s.workers || []).length > 0).length} من ${mandatorySteps.length} مُعيّن` : `${mandatorySteps.filter((s) => (s.workers || []).length > 0).length} of ${mandatorySteps.length} assigned`}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {mandatorySteps.map(renderPlanStepCard)}
                              </div>
                            </div>
                          )}

                          {/* Optional Steps Group (Below) */}
                          {optionalSteps.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-slate-200/80">
                              <div className="flex items-center justify-between px-1">
                                <span className="text-xs font-black text-slate-600 flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full bg-slate-400"></span>
                                  <span>{isAr ? 'الخطوات الاختيارية' : 'Optional Steps'}</span>
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                  {isAr ? `${optionalSteps.length} خطوة` : `${optionalSteps.length} steps`}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {optionalSteps.map(renderPlanStepCard)}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              </div>

              {/* SECTION 5: LIVE IN-MODAL MATERIAL AVAILABILITY CHECKLIST & SHORTAGE MATRIX (COLLAPSIBLE) */}
              {planFormData.bomRecipeId && (() => {
                const liveFeasibility = evaluateBomFeasibility(
                  planFormData.bomRecipeId,
                  planFormData.plannedQtyLarge,
                  planFormData.componentSelections,
                  existingPlanCommittedStock
                );
                const comps = liveFeasibility.components || [];

                return (
                  <div className="space-y-2 p-4 bg-slate-50/80 border border-slate-200/90 rounded-2xl shadow-2xs transition-all">
                    <div
                      onClick={() => setIsPlanBomMatrixExpanded(!isPlanBomMatrixExpanded)}
                      className="flex items-center justify-between cursor-pointer select-none border-b border-slate-200/80 pb-2"
                    >
                      <span className="font-extrabold text-slate-900 flex items-center gap-1.5 text-xs">
                        <Boxes className="h-4 w-4 text-indigo-600" />
                        <span>{isAr ? 'فحص خامات التركيبة' : 'BOM Materials Check'}</span>
                        {isPlanBomMatrixExpanded ? (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronRight className={`h-4 w-4 text-slate-400 ${isAr ? 'rotate-180' : ''}`} />
                        )}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        liveFeasibility.status === 'floor_ready'
                          ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                          : liveFeasibility.status === 'transfer_needed'
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-rose-100 text-rose-900 border border-rose-300 animate-pulse'
                      }`}>
                        <CircleDot className="h-3 w-3" />
                        <span>{isAr ? liveFeasibility.labelAr : (liveFeasibility.labelEn || liveFeasibility.labelAr)}</span>
                      </span>
                    </div>

                    {isPlanBomMatrixExpanded && (
                      <div className="overflow-x-auto border border-slate-200 rounded-2xl bg-white max-h-72 overflow-y-auto shadow-inner mt-2 animate-in fade-in duration-150">
                        <table className="w-full text-start border-collapse text-xs">
                          <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200 sticky top-0 z-10 shadow-2xs">
                            <tr>
                              <th className="p-2.5 text-start min-w-[170px]" title={isAr ? 'الخامة المكونة (Flag F)' : 'Component raw material (Flag F)'}>{isAr ? 'الخامة' : 'Material'}</th>
                              <th className="p-2.5 text-start min-w-[280px]">{isAr ? 'التنوع والمواصفات' : 'Variant & Specs'}</th>
                              <th className="p-2.5 text-start min-w-[190px]">{isAr ? 'اللوط المحدد' : 'Target LOT'}</th>
                              <th className="p-2.5 text-center min-w-[85px]">{isAr ? 'المطلوب' : 'Required'}</th>
                              <th className="p-2.5 text-start min-w-[140px]" title={isAr ? 'الرصيد المتاح بصالة الإنتاج' : 'Available stock on factory floor'}>{isAr ? 'بالصالة' : 'Floor Stock'}</th>
                              <th className="p-2.5 text-start min-w-[140px]" title={isAr ? 'إجمالي الرصيد بكل مخازن الشركة' : 'Total stock across company warehouses'}>{isAr ? 'بالمخازن' : 'Total WH'}</th>
                              <th className="p-2.5 text-center min-w-[110px]">{isAr ? 'الحالة' : 'Status'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {comps.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="p-6 text-center text-slate-400">
                                  {isAr ? 'لا توجد خامات مسجلة في هذه التركيبة.' : 'No components in this BOM.'}
                                </td>
                              </tr>
                            ) : (
                              comps.map((c, i) => {
                                const isFloorReady = c.isSufficientOnFloor;
                                const isCompanyReady = c.isSufficientOverall;
                                const isCompanyShortage = !isCompanyReady;

                                const itemMasterDoc = itemsMaster.find((itm) => itm.code === c.itemId);
                                const variationsList = itemMasterDoc?.variations || [];
                                const allItemLots = Object.values(liveStockMatrix?.lotMap || {}).filter((l) => l.itemId === c.itemId && l.availableQty > 0);

                                const currentSelection = planFormData.componentSelections?.[c.itemId] || null;
                                const smartSel = resolveSmartComponentSelection(
                                  c,
                                  c.neededQty,
                                  currentSelection
                                );

                                const selectedVariantSuffix = smartSel.variantSuffix;
                                const isBomMandatory = smartSel.isBomMandatory;
                                const isBomPreferred = smartSel.isBomPreferred;
                                const cleanBomSuffix = smartSel.cleanBomSuffix;
                                const isAutoPickVariant = smartSel.isAutoPickVariant;
                                const variantReason = smartSel.variantReason;

                                const selectedVariantFullCode = selectedVariantSuffix ? `${c.itemId}-${selectedVariantSuffix}` : '';
                                const selectedVariantObj = variationsList.find((v) => v.suffix === selectedVariantSuffix || v.variantCode === selectedVariantFullCode);

                                const variantSpecsText = selectedVariantObj
                                  ? ((selectedVariantObj.specs || []).map((s) => `${s.label}: ${s.value}`).join(' • ') || selectedVariantObj.mergedSpecs || '')
                                  : (itemMasterDoc?.mergedSpecs || '');
                                const variantSupplierName = selectedVariantObj?.supplierName || (selectedVariantObj?.supplierId ? (usersList.find((s) => s.id === selectedVariantObj.supplierId)?.name || '') : '');

                                const variantLots = smartSel.variantLots;
                                const selectedLotNumber = smartSel.lotNumber;
                                const isAutoPickLot = smartSel.isAutoPickLot;
                                const lotReason = smartSel.lotReason;

                                const factoryWhId = factoryWarehouse?.id || factoryWarehouse?.code || '';

                                const itemFloorStock = allItemLots.filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse)).reduce((s, l) => s + l.availableQty, 0);
                                const itemCompanyStock = allItemLots.reduce((s, l) => s + l.availableQty, 0);

                                const variantFloorStock = variantLots.filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse)).reduce((s, l) => s + l.availableQty, 0);
                                const variantCompanyStock = variantLots.reduce((s, l) => s + l.availableQty, 0);

                                const lotLots = selectedLotNumber ? allItemLots.filter((l) => l.lotNumber === selectedLotNumber) : [];
                                const lotFloorStock = lotLots.filter((l) => l.warehouseId === factoryWhId || matchWh(l.warehouseId, factoryWarehouse)).reduce((s, l) => s + l.availableQty, 0);
                                const lotCompanyStock = lotLots.reduce((s, l) => s + l.availableQty, 0);

                                return (
                                  <tr key={i} className={`hover:bg-slate-50/80 transition ${isCompanyShortage ? 'bg-rose-50/40' : ''}`}>
                                    <td className="p-2.5 align-top">
                                      <span className={`font-bold block text-xs ${isCompanyShortage ? 'text-rose-950 font-extrabold' : 'text-slate-900'}`}>
                                        {c.materialNameAr}
                                      </span>
                                      <div className="mt-0.5">
                                        <CopyableCode code={c.itemId} />
                                      </div>
                                    </td>

                                    <td className="p-2.5 align-top space-y-1.5">
                                      <div className="flex items-center gap-2">
                                        {selectedVariantObj?.imageFile ? (
                                          <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden group/vimg">
                                            <img
                                              src={selectedVariantObj.imageFile}
                                              alt={selectedVariantSuffix}
                                              onClick={() => setImagePreviewModal({
                                                url: selectedVariantObj.imageFile,
                                                title: `${c.materialNameAr} - (${selectedVariantSuffix})`,
                                                subtitle: `${selectedVariantFullCode} • ${variantSupplierName}`
                                              })}
                                              className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                              title={isAr ? 'انقر لعرض صورة الخامة' : 'Click to preview variant image'}
                                            />
                                          </div>
                                        ) : (
                                          <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0 shadow-2xs">
                                            <Package className="h-5 w-5" />
                                          </div>
                                        )}

                                        <div className="flex-1 space-y-1">
                                          <div className="flex items-center gap-1.5">
                                            <VariantComboBox
                                              variants={variationsList.filter((v) => isBomMandatory ? v.suffix === cleanBomSuffix : true)}
                                              value={selectedVariantSuffix}
                                              onChange={(val) => {
                                                const newLotSmart = resolveSmartComponentSelection(
                                                  c,
                                                  c.neededQty,
                                                  { variantCode: val, selectedLot: undefined }
                                                );
                                                setPlanFormData((prev) => ({
                                                  ...prev,
                                                  componentSelections: {
                                                    ...(prev.componentSelections || {}),
                                                    [c.itemId]: {
                                                      ...(prev.componentSelections?.[c.itemId] || {}),
                                                      variantCode: val,
                                                      selectedLot: newLotSmart.lotNumber,
                                                    }
                                                  }
                                                }));
                                              }}
                                              disabled={isBomMandatory}
                                              allowGeneric={!isBomMandatory}
                                              isAr={isAr}
                                              size="sm"
                                              placeholder={isAr ? '-- اختر التشكيل --' : '-- Select Variant --'}
                                              className={`w-full ${
                                                isBomMandatory
                                                  ? 'opacity-85 pointer-events-none'
                                                  : isBomPreferred
                                                  ? 'ring-1 ring-indigo-400'
                                                  : ''
                                              }`}
                                            />

                                            {isBomMandatory && (
                                              <span className="px-2 py-1 bg-rose-600 text-white rounded-lg shrink-0 font-bold text-[10px] flex items-center gap-1 shadow-2xs" title={isAr ? 'إلزامي بالتركيبة ومقفل' : 'Locked'}>
                                                <Lock className="h-3 w-3" />
                                                <span>{isAr ? 'إلزامي' : 'Mandatory'}</span>
                                              </span>
                                            )}
                                          </div>

                                          {/* Auto-Pick & Ambiguity Helper Badges */}
                                          {isAutoPickVariant && selectedVariantSuffix && !isBomMandatory && (
                                            <div className="pt-0.5">
                                              <span
                                                className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1 shadow-2xs"
                                                title={isAr ? (variantReason === 'preferred_sufficient' ? 'تم اختيار التنوع المفضل لتوفر رصيد كافٍ' : 'تم الاختيار التلقائي لوجود رصيد وحيد كافٍ') : 'Variant automatically picked based on available stock'}
                                              >
                                                {isAr ? (variantReason === 'preferred_sufficient' ? 'تنوع مفضل' : 'اختيار تلقائي') : 'Auto-Picked'}
                                              </span>
                                            </div>
                                          )}
                                          {!selectedVariantSuffix && !isBomMandatory && variationsList.length > 0 && (
                                            <div className="pt-0.5">
                                              <span
                                                className="text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1"
                                                title={variantReason === 'multiple_sufficient'
                                                  ? (isAr ? 'توجد عدة تنوعات برصيد كافٍ — حدد المطلوب' : 'Multiple variants in stock — select one')
                                                  : variantReason === 'preferred_insufficient'
                                                  ? (isAr ? 'التنوع المفضل بالتركيبة رصيده غير كافٍ — حدد بديلاً' : 'Preferred variant low stock — select alternative')
                                                  : (isAr ? 'يرجى تحديد التنوع يدوياً' : 'Please select variant manually')}
                                              >
                                                {isAr ? 'حدد التنوع' : 'Select Variant'}
                                              </span>
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1 text-[10px]">
                                        {selectedVariantObj && (
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <VariantIdentifierChip variant={selectedVariantObj} size="sm" />
                                          </div>
                                        )}
                                        {variantSupplierName && (
                                          <div className="flex items-center gap-1 font-semibold text-slate-700">
                                            <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                                            <span className="truncate">{variantSupplierName}</span>
                                          </div>
                                        )}
                                        <div className="text-slate-500 font-medium leading-relaxed">
                                          {variantSpecsText ? (
                                            <span>{variantSpecsText}</span>
                                          ) : (
                                            <span className="italic text-slate-400">{isAr ? 'المواصفات القياسية العامة' : 'Standard Master Specs'}</span>
                                          )}
                                        </div>
                                      </div>
                                    </td>

                                    <td className="p-2.5 align-top space-y-1">
                                      <select
                                        value={selectedLotNumber}
                                        onChange={(e) => {
                                          const lotVal = e.target.value;
                                          setPlanFormData((prev) => ({
                                            ...prev,
                                            componentSelections: {
                                              ...(prev.componentSelections || {}),
                                              [c.itemId]: {
                                                ...(prev.componentSelections?.[c.itemId] || {}),
                                                variantCode: selectedVariantSuffix,
                                                selectedLot: lotVal,
                                              }
                                            }
                                          }));
                                        }}
                                        className={`w-full p-1.5 border rounded-xl text-xs bg-white font-mono font-bold text-slate-900 focus:ring-2 focus:ring-indigo-500 ${
                                          !selectedLotNumber ? 'border-amber-400 bg-amber-50/20' : 'border-slate-300'
                                        }`}
                                      >
                                        <option value="">
                                          {isAr ? '-- حدد رقم اللوط --' : '-- Select Target LOT --'}
                                        </option>
                                        {variantLots.map((l) => (
                                          <option key={l.lotNumber} value={l.lotNumber}>
                                            {formatLotLabel(l, isAr)}
                                          </option>
                                        ))}
                                      </select>

                                      {isAutoPickLot && selectedLotNumber && (
                                        <span
                                          className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1 shadow-2xs"
                                          title={isAr ? 'تم اختيار أقدم لوط متاح (FIFO)' : 'Oldest FIFO LOT auto-selected'}
                                        >
                                          {isAr ? 'أقدم لوط FIFO' : 'FIFO Selected'}
                                        </span>
                                      )}

                                      {!selectedLotNumber && variantLots.length > 0 && (
                                        <span
                                          className="text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1"
                                          title={isAr ? 'يرجى تحديد اللوط يدوياً' : 'Please select LOT manually'}
                                        >
                                          {isAr ? 'حدد اللوط' : 'Select LOT'}
                                        </span>
                                      )}

                                      {variantLots.length === 0 && (
                                        <span
                                          className="text-[10px] font-medium text-rose-600 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-md inline-flex items-center gap-1"
                                          title={isAr ? 'لا يوجد رصيد متاح لهذا التنوع' : 'No available stock for this variant'}
                                        >
                                          {isAr ? 'لا يوجد رصيد' : 'Out of Stock'}
                                        </span>
                                      )}
                                    </td>

                                    <td className="p-2.5 text-center align-top font-mono font-bold text-blue-900 bg-blue-50/30">
                                      <div className="text-sm">{c.neededQty.toLocaleString()}</div>
                                      <span className="text-[10px] text-slate-500 font-normal">{c.unit}</span>
                                    </td>

                                    <td className="p-2.5 align-top text-[10px] space-y-1 font-mono">
                                      <div className="flex items-center justify-between bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                        <span className="text-slate-500 font-sans font-medium">{isAr ? 'الخامة:' : 'Item:'}</span>
                                        <b className="text-slate-900">{itemFloorStock.toLocaleString()}</b>
                                      </div>
                                      <div className="flex items-center justify-between bg-indigo-50/60 px-1.5 py-0.5 rounded border border-indigo-200">
                                        <span className="text-indigo-900 font-sans font-bold">{isAr ? 'التنوع:' : 'Variant:'}</span>
                                        <b className="text-indigo-950 font-extrabold">{variantFloorStock.toLocaleString()}</b>
                                      </div>
                                      <div className="flex items-center justify-between bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                        <span className="text-emerald-800 font-sans font-bold">{isAr ? 'اللوط:' : 'LOT:'}</span>
                                        <b className="text-emerald-950">{selectedLotNumber ? lotFloorStock.toLocaleString() : '—'}</b>
                                      </div>
                                      {c.priorReservedFloor > 0 && (
                                        <div className="bg-amber-50 text-amber-900 border border-amber-200 px-1.5 py-0.5 rounded text-[10px] font-sans">
                                          <span>{isAr ? 'محجوز لأوامر بالخطة: ' : 'Committed in plan: '}</span>
                                          <b className="font-mono font-bold text-amber-950">{c.priorReservedFloor.toLocaleString()}</b>
                                        </div>
                                      )}
                                    </td>

                                    <td className="p-2.5 align-top text-[10px] space-y-1 font-mono">
                                      <div className="flex items-center justify-between bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                        <span className="text-slate-500 font-sans font-medium">{isAr ? 'الخامة:' : 'Item:'}</span>
                                        <b className="text-slate-900">{itemCompanyStock.toLocaleString()}</b>
                                      </div>
                                      <div className="flex items-center justify-between bg-indigo-50/60 px-1.5 py-0.5 rounded border border-indigo-200">
                                        <span className="text-indigo-900 font-sans font-bold">{isAr ? 'التنوع:' : 'Variant:'}</span>
                                        <b className="text-indigo-950 font-extrabold">{variantCompanyStock.toLocaleString()}</b>
                                      </div>
                                      <div className="flex items-center justify-between bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                        <span className="text-emerald-800 font-sans font-bold">{isAr ? 'اللوط:' : 'LOT:'}</span>
                                        <b className="text-emerald-950">{selectedLotNumber ? lotCompanyStock.toLocaleString() : '—'}</b>
                                      </div>
                                    </td>

                                    <td className="p-2.5 text-center align-top">
                                      {isFloorReady ? (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 shadow-2xs">
                                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                          <span>{isAr ? 'جاهز بالصالة' : 'Ready'}</span>
                                        </span>
                                      ) : isCompanyReady ? (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                                          <ArrowLeftRight className="h-3.5 w-3.5 text-amber-600" />
                                          <span>{isAr ? `تحويل (${c.transferDeficit.toLocaleString()})` : `Transfer (${c.transferDeficit})`}</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-rose-600 text-white shadow-2xs animate-pulse">
                                          <AlertCircle className="h-3.5 w-3.5 text-white" />
                                          <span>{isAr ? `عجز (-${c.shortageDeficit.toLocaleString()})` : `Deficit (-${c.shortageDeficit})`}</span>
                                        </span>
                                      )}
                                      {planBottleneckInfo?.bottleneckComps?.some((b) => b.itemId === c.itemId) && (
                                        <div className="pt-1">
                                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-950 border border-amber-300 block">
                                            {isAr
                                              ? `أقصى إنتاج: ${Math.floor(c.totalCompanyStock / (c.standardQty || 1))} كرتونة`
                                              : `Max: ${Math.floor(c.totalCompanyStock / (c.standardQty || 1))} ctns`}
                                          </span>
                                        </div>
                                      )}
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
                );
              })()}

              {/* Modal Footer Actions */}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'حفظ بالخطة' : 'Save Order'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SMART SPLIT & COMPLEMENTARY ORDER MODAL (Option 1) */}
      {splitModalData && (() => {
        const { bottleneckInfo, planFormData: pData } = splitModalData;
        const prod = finishedProducts.find((p) => p.code === pData.finishedProductId);
        const ratio = Number(pData.packagingRatio) || 12;
        const primaryOrderId = editingPlanOrder?.id || pData.orderNumber || generateOrderNumber(pData.planDate);
        const complementaryOrderId = `${primaryOrderId}-CMP`;
        const bottleneckList = bottleneckInfo.bottleneckComps || [];

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
                    <Split className="h-5 w-5" />
                  </div>
                  <div>
                    <h3
                      className="font-extrabold text-base text-slate-900"
                      title={isAr ? 'رصيد اللوط النشط لا يكفي لكامل الكمية المطلوبة - اختر مسار المعالجة المناسب' : 'Active LOT stock is insufficient for full target quantity - choose execution path'}
                    >
                      {isAr ? 'تقسيم ذكي' : 'Smart Split'}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSplitModalData(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Bottleneck Diagnostic Card */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2 font-bold">
                  <span className="text-slate-700 inline-flex items-center gap-1.5">
                    <span>{isAr ? 'المنتج:' : 'SKU:'}</span>
                    <b className="text-slate-900">{prod?.nameAr}</b>
                    <CopyableCode code={pData.finishedProductId} />
                  </span>
                  <span className="text-slate-500 font-mono">
                    {isAr ? 'الكمية الأصلية المخططة:' : 'Original Target:'} <b className="text-blue-700">{bottleneckInfo.plannedCartons} {prod?.largeUnitName || (isAr ? 'كرتونة' : 'ctns')}</b>
                  </span>
                </div>

                <div className="space-y-1.5">
                  <span className="font-bold text-amber-900 block text-[11px]">
                    {isAr ? 'خامات الاختناق' : 'Bottlenecks'}
                  </span>
                  {bottleneckList.map((b, idx) => (
                    <div key={idx} className="p-2 bg-white rounded-xl border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <b className="text-slate-900">{b.materialNameAr}</b>
                          <CopyableCode code={b.itemId} />
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {b.selectedVariant ? `${isAr ? 'تنوع:' : 'Variant:'} ${b.selectedVariant} • ` : ''}
                          {b.selectedLot ? `${isAr ? 'لوط:' : 'LOT:'} ${b.selectedLot}` : (isAr ? 'بدون لوط محدد' : 'No LOT specified')}
                        </div>
                      </div>
                      <div className="text-end font-mono">
                        <div>
                          <span className="text-slate-500 font-sans">{isAr ? 'الرصيد المتاح:' : 'Available:'} </span>
                          <b className="text-emerald-700">{b.effectiveCompanyStock.toLocaleString()} ${b.unit}</b>
                        </div>
                        <div className="text-[10px] text-amber-800 font-bold">
                          {isAr ? `يكفي فقط لـ (${b.producibleCartons} كرتونة)` : `Sufficient for only (${b.producibleCartons} ctns)`}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Proposal Preview (Option 1 Breakdown) */}
              <div className="space-y-2">
                <span className="font-bold text-slate-700 text-xs block">
                  {isAr ? 'مقترح التقسيم التلقائي (الخيار الموصى به):' : 'Proposed Split Breakdown (Recommended):'}
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Order 1: Primary */}
                  <div className="p-3.5 bg-emerald-50/70 border border-emerald-300 rounded-2xl space-y-2 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-emerald-950 text-xs">
                        {isAr ? 'الأمر الأساسي' : 'Primary Order'}
                      </span>
                      <span className="px-2 py-0.5 bg-emerald-100 rounded border border-emerald-200 inline-flex items-center">
                        <CopyableCode code={primaryOrderId} className="text-emerald-900 font-bold" />
                      </span>
                    </div>
                    <div className="text-center py-2 bg-white rounded-xl border border-emerald-200 font-mono">
                      <div className="text-xl font-extrabold text-emerald-800">
                        {bottleneckInfo.maxProducibleCartons} <span className="text-xs font-sans text-emerald-600">{prod?.largeUnitName || (isAr ? 'كرتونة' : 'ctns')}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        = {(bottleneckInfo.maxProducibleCartons * ratio).toLocaleString()} {prod?.smallUnit || (isAr ? 'عبوة' : 'units')}
                      </div>
                    </div>
                    <p className="text-[10px] text-emerald-900 leading-relaxed font-medium">
                      {isAr
                        ? 'جاهز للتنفيذ فوراً باستهلاك 100% من رصيد اللوط النشط المتاح دون أي توقف أو ارتباك بصالة الإنتاج.'
                        : 'Ready for immediate production, consuming 100% of available LOT stock with zero floor stalls.'}
                    </p>
                  </div>

                  {/* Order 2: Complementary */}
                  <div className="p-3.5 bg-purple-50/70 border border-purple-300 rounded-2xl space-y-2 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-purple-950 text-xs">
                        {isAr ? 'الأمر المكمل' : 'Complementary Order'}
                      </span>
                      <span className="px-2 py-0.5 bg-purple-100 rounded border border-purple-200 inline-flex items-center">
                        <CopyableCode code={complementaryOrderId} className="text-purple-900 font-bold" />
                      </span>
                    </div>
                    <div className="text-center py-2 bg-white rounded-xl border border-purple-200 font-mono">
                      <div className="text-xl font-extrabold text-purple-800">
                        {bottleneckInfo.deficitCartons} <span className="text-xs font-sans text-purple-600">{prod?.largeUnitName || (isAr ? 'كرتونة' : 'ctns')}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        = {(bottleneckInfo.deficitCartons * ratio).toLocaleString()} {prod?.smallUnit || (isAr ? 'عبوة' : 'units')}
                      </div>
                    </div>
                    <p className="text-[10px] text-purple-900 leading-relaxed font-medium">
                      {isAr
                        ? 'يُسجل بالخطة كأمر مكمل في انتظار توريد خامات جديدة. سيربط النظام اللوط الجديد به تلقائياً فور اعتماد إذن الاستلام (GRN).'
                        : 'Created as complementary awaiting replenishment. System auto-binds new LOT upon Goods Receipt (GRN) approval.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                {/* Action A: Recommended Split */}
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleExecuteSmartSplit}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                >
                  <Zap className="h-4 w-4" />
                  <span>
                    {isAr
                      ? `اعتماد التقسيم وإنشاء التشغيلتين تلقائياً (${bottleneckInfo.maxProducibleCartons} كرتونة + ${bottleneckInfo.deficitCartons} كرتونة مكملة)`
                      : `Execute Smart Split (${bottleneckInfo.maxProducibleCartons} ctns + ${bottleneckInfo.deficitCartons} complementary ctns)`}
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {/* Action B: Cap only */}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleCapToMaxOnly}
                    className="py-2 px-3 border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl font-bold text-xs transition cursor-pointer"
                  >
                    {isAr
                      ? `تقليص الحالية فقط إلى (${bottleneckInfo.maxProducibleCartons} كرتونة)`
                      : `Cap current order only to (${bottleneckInfo.maxProducibleCartons} ctns)`}
                  </button>

                  {/* Action C: Schedule with deficit anyway */}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleScheduleWithDeficitAnyway}
                    className="py-2 px-3 border border-amber-300 bg-amber-50/50 hover:bg-amber-100/70 text-amber-900 rounded-xl font-bold text-xs transition cursor-pointer"
                  >
                    {isAr
                      ? `تثبيت كامل الكمية (${bottleneckInfo.plannedCartons} كرتونة) مع تسجيل عجز`
                      : `Schedule full (${bottleneckInfo.plannedCartons} ctns) with deficit`}
                  </button>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setSplitModalData(null)}
                    className="text-slate-400 hover:text-slate-600 text-[11px] font-semibold transition cursor-pointer"
                  >
                    {isAr ? 'إلغاء والعودة لنموذج الخطة' : 'Cancel and return to form'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* GLOBAL BREAK MODAL (Sub-Tab 3) */}
      {showBreakModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Coffee className="h-5 w-5 text-amber-600" />
              <div>
                <h3 className="font-extrabold text-sm text-slate-900">{isAr ? 'تسجيل وقت راحة عام للوردية' : 'Log Floor Break'}</h3>
                <span className="text-[11px] text-slate-500">{isAr ? 'يتم خصم وقت الراحة من إجمالي أوقات التشغيل' : 'Deducted from runtime'}</span>
              </div>
            </div>

            <form onSubmit={handleSaveGlobalBreak} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">{isAr ? 'وقت البدء *' : 'Start Time *'}</label>
                    <button
                      type="button"
                      onClick={() => setBreakFormData(prev => ({ ...prev, startTime: minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))) }))}
                      className="text-[10px] font-bold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-1.5 py-0.5 rounded cursor-pointer"
                      title={isAr ? 'ضبط على الوقت الحالي الآن' : 'Set to current time'}
                    >
                      {isAr ? 'الآن' : 'Now'}
                    </button>
                  </div>
                  <input
                    type="time"
                    required
                    value={breakFormData.startTime}
                    onChange={(e) => setBreakFormData({ ...breakFormData, startTime: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">{isAr ? 'وقت الانتهاء' : 'End Time'}</label>
                    <button
                      type="button"
                      onClick={() => setBreakFormData(prev => ({ ...prev, endTime: minsToTime(timeToMins(new Date().toTimeString().slice(0, 5))) }))}
                      className="text-[10px] font-bold text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-1.5 py-0.5 rounded cursor-pointer"
                      title={isAr ? 'ضبط على الوقت الحالي الآن' : 'Set to current time'}
                    >
                      {isAr ? 'الآن' : 'Now'}
                    </button>
                  </div>
                  <input
                    type="time"
                    value={breakFormData.endTime}
                    onChange={(e) => setBreakFormData({ ...breakFormData, endTime: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'بيان الراحة / الملاحظات' : 'Break Notes'}</label>
                <input
                  type="text"
                  placeholder={isAr ? 'مثال: راحة الغداء والصلاة' : 'Lunch break...'}
                  value={breakFormData.notes}
                  onChange={(e) => setBreakFormData({ ...breakFormData, notes: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-xl bg-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBreakModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'حفظ الراحة' : 'Log Break'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QUICK ADD MANUAL WORKER MODAL */}
      {showQuickWorkerModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                  <UserPlus className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">{isAr ? 'إضافة عامل مؤقت جديد' : 'Quick Add Manual Worker'}</h3>
                  <span className="text-[11px] text-slate-500">
                    {isAr ? 'سيتم حفظ العامل وإسناده للخطوة الجارية مباشرة' : 'Saved to worker roster and assigned immediately'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowQuickWorkerModal(false);
                  setQuickWorkerTargetContext(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleQuickAddManualWorker} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'اسم العامل الكامل *' : 'Worker Name *'}</label>
                <input
                  type="text"
                  required
                  placeholder={isAr ? 'مثال: عبد الرحمن حسن' : 'e.g. John Doe'}
                  value={quickWorkerName}
                  onChange={(e) => setQuickWorkerName(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-bold bg-white text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500"
                  autoFocus
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المسمى / الدور التشغيلي' : 'Job Title / Role'}</label>
                <input
                  type="text"
                  placeholder={isAr ? 'مثال: عامل تغليف وتعبئة' : 'e.g. Packing Operator'}
                  value={quickWorkerRole}
                  onChange={(e) => setQuickWorkerRole(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-xs"
                />
              </div>

              <div className="p-2.5 bg-amber-50/70 border border-amber-200/80 rounded-xl flex items-start gap-2 text-amber-900 text-[11px]">
                <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  {isAr
                    ? 'يتم تخزين العامل بقائمة عمال الإنتاج مع تمييزه كعامل يدوي لتسهيل دمجه برقم وظيفي لاحقاً عند تفعيل وحدة الموارد البشرية (HR).'
                    : 'Stored as manual worker and easily linkable to HR module later.'}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickWorkerModal(false);
                    setQuickWorkerTargetContext(null);
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={!quickWorkerName.trim()}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'حفظ وإسناد للخطوة' : 'Save & Assign'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PRE-FILLED FLOOR TRANSFER MODAL (LOCKED TO PRODUCTION FLOOR WH) */}
      {showFloorTransferModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-5xl w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="sticky -top-7 -mt-7 pt-7 bg-white z-20 flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl">
                  <ArrowLeftRight className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr ? 'محول ومقفل إلى صالة الإنتاج ومربوط بأوامر التشغيل المجدولة' : 'Pre-filled and locked to factory floor destination'}
                  >
                    {isAr ? 'تحويل لصالة الإنتاج' : 'Floor Transfer'}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFloorTransferModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFloorTransfer} className="space-y-4 text-xs">
              {/* Warehouse Route Card: Source Selectable, Destination Locked */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 bg-slate-50 rounded-2xl border border-slate-200">
                {/* Source Warehouse */}
                <div className="md:col-span-5 space-y-1.5">
                  <label className="block text-[11px] font-bold text-slate-700">
                    {isAr ? 'مخزن الصرف (المصدر): *' : 'Source Warehouse: *'}
                  </label>
                  <select
                    value={floorTransferData.sourceWarehouse}
                    onChange={(e) => {
                      const newSrc = e.target.value;
                      setFloorTransferData((prev) => ({
                        ...prev,
                        sourceWarehouse: newSrc,
                        // Re-resolve FIFO lots from new source matching specific variant if present
                        lines: prev.lines.map((l) => {
                          const activeLots = Object.values(liveStockMatrix?.lotMap || {}).filter(
                            (lot) => lot.itemId === l.itemId && (l.variantCode ? lot.variantCode === l.variantCode : true) && (lot.warehouseId === newSrc || matchWh(lot.warehouseId, newSrc)) && lot.availableQty > 0
                          );
                          activeLots.sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));
                          const topLot = activeLots[0];
                          return {
                            ...l,
                            lotNumber: topLot?.lotNumber || '',
                            unitPrice: topLot?.unitPrice || 0,
                          };
                        })
                      }));
                    }}
                    className="w-full p-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500"
                    required
                  >
                    {warehouses
                      .filter((w) => w.id !== factoryWarehouse?.id && w.code !== factoryWarehouse?.code)
                      .map((w) => (
                        <option key={w.id || w.code} value={w.id || w.code}>
                          {w.code ? `${w.code} - ` : ''}{isAr ? w.nameAr : w.nameEn || w.nameAr}
                        </option>
                      ))}
                  </select>
                </div>

                {/* Arrow */}
                <div className="md:col-span-2 flex items-center justify-center pt-5">
                  <div className="p-2 rounded-full bg-slate-200 text-indigo-700">
                    <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                  </div>
                </div>

                {/* Destination Warehouse (LOCKED) */}
                <div className="md:col-span-5 space-y-1.5">
                  <label className="block text-[11px] font-bold text-slate-700 flex items-center justify-between">
                    <span>{isAr ? 'مخزن الوجهة (صالة الإنتاج):' : 'Destination Warehouse:'}</span>
                    <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded flex items-center gap-1">
                      <Lock className="h-3 w-3" />
                      <span>{isAr ? 'مقفل لصالة الإنتاج' : 'Locked'}</span>
                    </span>
                  </label>
                  <div className="p-2 bg-indigo-50/70 border border-indigo-200 rounded-xl flex items-center gap-2">
                    <Factory className="h-4 w-4 text-indigo-700 shrink-0" />
                    <span className="font-extrabold text-indigo-950 text-xs">
                      {factoryWarehouse ? (isAr ? factoryWarehouse.nameAr : factoryWarehouse.nameEn || factoryWarehouse.nameAr) : (isAr ? 'صالة الإنتاج' : 'Factory Floor')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Transfer Date & MO Reference */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ التحويل *' : 'Transfer Date *'}</label>
                  <input
                    type="date"
                    required
                    value={floorTransferData.transferDate}
                    onChange={(e) => setFloorTransferData({ ...floorTransferData, transferDate: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1" title={isAr ? 'أوامر التشغيل المرتبطة (MOs)' : 'Linked Manufacturing Orders'}>{isAr ? 'الأوامر المرتبطة' : 'Linked Orders'}</label>
                  <input
                    type="text"
                    value={floorTransferData.productionOrderRef}
                    onChange={(e) => setFloorTransferData({ ...floorTransferData, productionOrderRef: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-slate-100 font-mono text-slate-700 font-semibold"
                  />
                </div>
              </div>

              {/* Transfer Lines Table */}
              <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                    <Boxes className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? 'الخامات المطلوبة وصافي عجز صالة الإنتاج:' : 'Required Items & Staging Quantities:'}</span>
                    <span className="font-mono text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded-full font-bold">
                      {floorTransferData.lines.length}
                    </span>
                  </span>

                  <span className="text-[11px] text-slate-400 font-medium">
                    {isAr ? 'تم استبعاد خامات الضخ المستمر (Flag M) والخامات بدون عجز' : 'Continuous pipe supply (M) and zero-deficit items are excluded'}
                  </span>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-72 overflow-y-auto">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5 text-start">{isAr ? 'الخامة' : 'Material'}</th>
                        <th className="p-2.5 text-start min-w-[150px]" title={isAr ? 'لوط المصدر الأقدم أولاً (FIFO)' : 'Source LOT (FIFO)'}>{isAr ? 'اللوط' : 'LOT'}</th>
                        <th className="p-2.5 text-center min-w-[100px]">{isAr ? 'العجز' : 'Deficit'}</th>
                        <th className="p-2.5 text-center min-w-[140px]">{isAr ? 'الاحتساب' : 'Strategy'}</th>
                        <th className="p-2.5 text-center min-w-[120px]">{isAr ? 'الكمية الصغرى' : 'Qty (Small)'}</th>
                        <th className="p-2.5 text-center min-w-[120px]">{isAr ? 'العبوة الكبرى' : 'Qty (Large)'}</th>
                        <th className="p-2.5 text-center w-10">{isAr ? 'حذف' : 'Del'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {floorTransferData.lines.length === 0 ? (
                        <tr>
                          <td colSpan="7" className="p-8 text-center text-slate-400">
                            <Boxes className="h-8 w-8 mx-auto mb-2 text-slate-300" />
                            <p className="font-bold text-xs text-slate-600">
                              {isAr ? 'لا توجد خامات بها عجز بصالة الإنتاج، أو تم استبعاد كافة بنود التحويل.' : 'No materials with deficit on the floor, or all items were excluded.'}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {isAr ? 'كافة الخامات المطلوبة لخطة هذا اليوم متوفرة بالفعل برصيد صالة الإنتاج أو يتم ضخها بالأنابيب (Flag M).' : 'All materials required for today’s plan are already available on the factory floor or pipe supplied (Flag M).'}
                            </p>
                          </td>
                        </tr>
                      ) : (
                        floorTransferData.lines.map((line, idx) => {
                          const activeLots = Object.values(liveStockMatrix?.lotMap || {}).filter(
                            (lot) => lot.itemId === line.itemId && (line.variantCode ? lot.variantCode === line.variantCode : true) && (lot.warehouseId === floorTransferData.sourceWarehouse || matchWh(lot.warehouseId, floorTransferData.sourceWarehouse)) && lot.availableQty > 0
                          );
                          activeLots.sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));

                          return (
                            <tr key={idx} className="hover:bg-slate-50/60 transition">
                              {/* Material & Variant */}
                              <td className="p-2.5 align-top">
                                <span className="font-bold text-slate-900 block">{line.nameAr}</span>
                                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                  <CopyableCode code={line.itemId} />
                                  {line.variantSuffix && (
                                    <VariantIdentifierChip
                                      variant={line.variantObj}
                                      fallbackText={line.variantSuffix}
                                      size="sm"
                                    />
                                  )}
                                </div>
                                {line.specs && (
                                  <span className="text-[10px] text-slate-500 block truncate max-w-[180px] mt-0.5" title={line.specs}>
                                    {line.specs}
                                  </span>
                                )}
                              </td>

                              {/* Target Lot Selector */}
                              <td className="p-2.5 align-top">
                                <select
                                  value={line.lotNumber}
                                  onChange={(e) => {
                                    const selLot = e.target.value;
                                    const targetLotObj = activeLots.find((l) => l.lotNumber === selLot);
                                    const updatedLines = [...floorTransferData.lines];
                                    updatedLines[idx].lotNumber = selLot;
                                    updatedLines[idx].unitPrice = targetLotObj?.unitPrice || 0;
                                    setFloorTransferData({ ...floorTransferData, lines: updatedLines });
                                  }}
                                  className="w-full p-1.5 border border-slate-300 rounded-lg text-[11px] font-mono bg-white font-bold text-slate-800"
                                >
                                  <option value="">{isAr ? '-- اختر اللوط --' : '-- Select Lot --'}</option>
                                  {activeLots.map((lot, lIdx) => (
                                    <option key={lot.lotNumber} value={lot.lotNumber}>
                                      {lIdx === 0 ? 'FIFO: ' : ''}{formatLotLabel(lot, isAr)}
                                    </option>
                                  ))}
                                </select>
                                {activeLots.length === 0 && (
                                  <span className="text-[10px] text-rose-600 font-bold block mt-1">
                                    {isAr ? 'لا يوجد رصيد بالمخزن' : 'No stock in source'}
                                  </span>
                                )}
                              </td>

                              {/* Deficit Reference */}
                              <td className="p-2.5 align-top text-center">
                                <span className="inline-block px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono font-bold text-[11px]">
                                  {line.exactDeficitLarge} {line.largeUnitName}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                                  {line.exactDeficitSmall?.toLocaleString()} {line.smallUnit}
                                </span>
                              </td>

                              {/* Strategy Selector (Row Level) */}
                              <td className="p-2.5 align-top text-center">
                                <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 shadow-2xs">
                                  <button
                                    type="button"
                                    onClick={() => handleToggleRowStrategy(idx, 'ceil')}
                                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      (line.calcStrategy || 'ceil') === 'ceil'
                                        ? 'bg-indigo-600 text-white shadow-2xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                    title={isAr ? 'تقريب العجز تلقائياً لأقرب عبوة كبرى كاملة (أشد/كرتونة)' : 'Round up to whole pack'}
                                  >
                                    <Package className="h-3 w-3" />
                                    <span>{isAr ? 'أشد كامل' : 'Ceil'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleRowStrategy(idx, 'exact')}
                                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                                      line.calcStrategy === 'exact'
                                        ? 'bg-indigo-600 text-white shadow-2xs'
                                        : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                    title={isAr ? 'صرف كمية العجز الصافي بالصالة بالضبط دون تقريب' : 'Exact deficit qty'}
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>{isAr ? 'عجز فعلي' : 'Exact'}</span>
                                  </button>
                                </div>
                              </td>

                              {/* Transfer Qty Small Units */}
                              <td className="p-2.5 align-top text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <input
                                    type="number"
                                    placeholder="0"
                                    min="1"
                                    value={line.qtySmallUnits}
                                    onChange={(e) => {
                                      const val = Math.max(0, Number(e.target.value) || 0);
                                      const ratio = Number(line.packagingRatio) || 1;
                                      const updatedLines = [...floorTransferData.lines];
                                      updatedLines[idx].qtySmallUnits = val;
                                      updatedLines[idx].qtyLargeUnits = Number((val / ratio).toFixed(2));
                                      setFloorTransferData({ ...floorTransferData, lines: updatedLines });
                                    }}
                                    className="w-24 p-1.5 border border-slate-300 rounded-lg text-center font-mono font-bold text-xs bg-white text-slate-900 focus:ring-2 focus:ring-indigo-500"
                                  />
                                  <span className="text-[10px] text-slate-500 font-bold">{line.smallUnit}</span>
                                </div>
                              </td>

                              {/* Large Unit Packs (Two-way editable) */}
                              <td className="p-2.5 align-top text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <input
                                    type="number"
                                    placeholder="0"
                                    step="0.1"
                                    min="0"
                                    value={line.qtyLargeUnits}
                                    onChange={(e) => {
                                      const lVal = Math.max(0, Number(e.target.value) || 0);
                                      const ratio = Number(line.packagingRatio) || 1;
                                      const updatedLines = [...floorTransferData.lines];
                                      updatedLines[idx].qtyLargeUnits = lVal;
                                      updatedLines[idx].qtySmallUnits = Math.round(lVal * ratio);
                                      setFloorTransferData({ ...floorTransferData, lines: updatedLines });
                                    }}
                                    className="w-20 p-1.5 border border-slate-300 rounded-lg text-center font-mono font-bold text-xs bg-white text-indigo-900 focus:ring-2 focus:ring-indigo-500"
                                  />
                                  <span className="text-[10px] text-slate-700 font-bold">{line.largeUnitName}</span>
                                </div>
                                <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                                  {isAr ? `شدة: ${line.packagingRatio}` : `Ratio: ${line.packagingRatio}`}
                                </span>
                              </td>

                              {/* Remove Line Action */}
                              <td className="p-2.5 align-top text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFloorTransferData((prev) => ({
                                      ...prev,
                                      lines: prev.lines.filter((_, i) => i !== idx),
                                    }));
                                  }}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition"
                                  title={isAr ? 'استبعاد الخامة من إذن التحويل' : 'Remove Line'}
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
              </div>

              {/* Notes */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات التحويل' : 'Transfer Notes'}</label>
                <input
                  type="text"
                  value={floorTransferData.notes}
                  onChange={(e) => setFloorTransferData({ ...floorTransferData, notes: e.target.value })}
                  className="w-full p-2 border border-slate-300 rounded-xl bg-white text-xs"
                />
              </div>

              {/* Modal Footer Actions */}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowFloorTransferModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'تأكيد التحويل' : 'Submit Transfer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AUDIT TRAIL MODAL (WITH GRANULAR FIELD-BY-FIELD DIFFS) */}
      <WorkOrderAuditAndFeasibilityModals
        auditOrderData={auditOrderData}
        copiedId={copiedId}
        factoryWarehouse={factoryWarehouse}
        feasibilityModalData={feasibilityModalData}
        getOriginalReturnQty={getOriginalReturnQty}
        isAr={isAr}
        setAuditOrderData={setAuditOrderData}
        setCopiedId={setCopiedId}
        setFeasibilityModalData={setFeasibilityModalData}
      />

      {/* Viewport & Screen-Boundary Aware Staff Members & SOP Floating Popover */}
      {activeStaffPopover && (
        <>
          {/* Invisible Backdrop to dismiss on click outside or context menu */}
          <div
            className="fixed inset-0 z-[9990]"
            onClick={() => setActiveStaffPopover(null)}
          />

          {/* Floating Popover Card */}
          <div
            style={activeStaffPopover.style}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl p-4 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150 text-xs select-text space-y-2.5 flex flex-col z-[9999]"
          >
            {/* Popover Header: Title + Process Name + Close */}
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-indigo-600" />
                  <h5 className="font-extrabold text-xs text-slate-900">
                    {isAr ? 'طاقم العمل وتوزيع المسؤوليات' : 'Staff Members & Step Staffing'}
                  </h5>
                </div>

                {/* Process Name Badge */}
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-lg w-fit">
                  <Workflow className="h-3.5 w-3.5 text-cyan-600 shrink-0" />
                  <span className="truncate">
                    {activeStaffPopover.palletProcessCode ? `[${activeStaffPopover.palletProcessCode}] ` : ''}
                    {activeStaffPopover.palletProcessName}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveStaffPopover(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Popover Body: Scrollable step list */}
            <div className="space-y-1.5 flex-1 overflow-y-auto pe-1">
              {activeStaffPopover.hasSteps ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {(activeStaffPopover.pallet.stepStaffing || []).map((step) => {
                    const workers = step.workers || [];
                    if (workers.length === 0 && !step.mandatory) return null;
                    return (
                      <div key={step.stepNum} className="p-1.5 bg-slate-50 border border-slate-200/80 rounded-lg text-[10px] flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1 truncate">
                          <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-700 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                            {step.stepNum}
                          </span>
                          <span className="font-bold text-slate-800 truncate">{step.stepName}:</span>
                          {step.mandatory && <span className="text-[10px] text-emerald-600 font-black">★</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 justify-end">
                          {workers.length > 0 ? (
                            workers.map((w, wIdx) => (
                              <span key={wIdx} className="px-1.5 py-0.2 bg-indigo-50 text-indigo-900 border border-indigo-200 rounded font-semibold text-[10px]">
                                {w.workerName}
                              </span>
                            ))
                          ) : (
                            <span className="text-amber-600 text-[10px] italic">{isAr ? 'غير محدد' : 'Unassigned'}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1">
                  {(activeStaffPopover.pallet.crew || []).map((member, mIdx) => (
                    <span key={mIdx} className="px-2 py-0.5 bg-indigo-50 text-indigo-900 border border-indigo-200 rounded-md text-[10px] font-semibold">
                      {member.name} ({member.role})
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Popover Footer Summary */}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500 font-medium shrink-0">
              <span>
                {isAr ? `إجمالي العمال: ${activeStaffPopover.assignedWorkerNames.length}` : `Total Workers: ${activeStaffPopover.assignedWorkerNames.length}`}
              </span>
              <span>
                {isAr ? `إجمالي الخطوات: ${activeStaffPopover.stepsCount}` : `Total Steps: ${activeStaffPopover.stepsCount}`}
              </span>
            </div>
          </div>
        </>
      )}

      {/* Fixed Floating Action Menu Portal (Escapes table overflow-x-auto & clipping) */}
      {activeActionMenu && (
        <>
          <div
            className="fixed inset-0 z-[9998] bg-transparent"
            onClick={() => setActiveActionMenu(null)}
          />
          <div
            style={activeActionMenu.style}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200/90 py-1.5 animate-in fade-in zoom-in-95 duration-100 text-xs select-none"
            onClick={(e) => e.stopPropagation()}
          >
            {isOrderLocked(activeActionMenu.order) ? (
              <div className="px-3.5 py-2 text-[11px] text-slate-400 flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span>{isAr ? 'أمر مؤرشف ومقفل' : 'Past order (Locked)'}</span>
              </div>
            ) : (
              <>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetOrder = activeActionMenu.order;
                      setActiveActionMenu(null);
                      handleOpenEditPlan(targetOrder);
                    }}
                    className="w-full text-start px-3.5 py-2 hover:bg-blue-50 text-slate-700 hover:text-blue-600 flex items-center gap-2.5 font-medium transition cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                    <span>{isAr ? 'تعديل الخطة' : 'Edit Plan'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const targetOrder = activeActionMenu.order;
                    setActiveActionMenu(null);
                    handleClonePlan(targetOrder);
                  }}
                  className="w-full text-start px-3.5 py-2 hover:bg-indigo-50 text-slate-700 hover:text-indigo-600 flex items-center gap-2.5 font-medium transition cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                  <span>{isAr ? 'نسخ للصنف' : 'Duplicate Order'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                const targetOrder = activeActionMenu.order;
                setActiveActionMenu(null);
                setAuditOrderData(targetOrder);
              }}
              className="w-full text-start px-3.5 py-2 hover:bg-slate-50 text-slate-700 hover:text-slate-900 flex items-center gap-2.5 font-medium transition cursor-pointer"
            >
              <History className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <span>{isAr ? 'سجل المراجعة' : 'Audit Trail'}</span>
            </button>

            {canCancel && !isOrderLocked(activeActionMenu.order) && (
              <>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => {
                    const targetOrder = activeActionMenu.order;
                    setActiveActionMenu(null);
                    handleDeletePlanOrder(targetOrder.id, targetOrder.orderNumber);
                  }}
                  className="w-full text-start px-3.5 py-2 hover:bg-rose-50 text-rose-600 flex items-center gap-2.5 font-medium transition cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                  <span>{isAr ? 'حذف من الخطة' : 'Delete Order'}</span>
                </button>
              </>
            )}

            {isGeneralAdmin && isOrderPastDate(activeActionMenu.order) && (
              <div className="mt-1 pt-1 border-t border-slate-100 px-3.5 py-1.5 bg-amber-50 text-[10px] text-amber-900 font-bold flex items-center gap-1.5">
                <Unlock className="h-3 w-3 text-amber-700 shrink-0" />
                <span>{isAr ? 'صلاحية مسؤول عام' : 'Admin Override'}</span>
              </div>
            )}
          </div>
        </>
      )}

      {/* High-Resolution In-App Image Preview Lightbox Popover */}
      {imagePreviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-[99999] animate-in fade-in duration-150"
          onClick={() => setImagePreviewModal(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-2xl w-full p-5 shadow-2xl border border-slate-200 space-y-3 relative flex flex-col items-center max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center w-full border-b border-slate-100 pb-2.5">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">{imagePreviewModal.title}</h4>
                {imagePreviewModal.subtitle && (
                  <span className="text-[11px] font-mono text-blue-700 font-bold block mt-0.5">
                    {imagePreviewModal.subtitle}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setImagePreviewModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="w-full flex-1 flex items-center justify-center bg-slate-50/80 rounded-2xl border border-slate-200/80 p-3 overflow-hidden min-h-[320px] max-h-[65vh]">
              <img
                src={imagePreviewModal.url}
                alt={imagePreviewModal.title || 'Preview'}
                className="max-h-[60vh] max-w-full object-contain rounded-xl shadow-sm"
              />
            </div>

            <div className="flex justify-end w-full pt-1">
              <button
                type="button"
                onClick={() => setImagePreviewModal(null)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1. MODAL: FIXES REQUIRED & PENDING REWORKS (تصليحات مطلوبة) */}
      {showFixesModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-2xl">
                  <Wrench className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={isAr ? 'الأصناف المستلمة بصالة الإنتاج والمطلوب إدراجها بالخطة لإعادة التصليح واستبدال التالف.' : 'Defective products received on the factory floor awaiting rework planning and salvage.'}
                  >
                    <span>{isAr ? 'التصليحات المطلوبة' : 'Fixes Required'}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-black ${reworkBadgeColorClass}`}>
                      {uniqueProductsAwaitingFixCount} {isAr ? 'أصناف' : 'items'}
                    </span>
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFixesModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Product Cards List */}
            {floorReadyProductsMap.size === 0 ? (
              <div className="p-10 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
                <h4 className="font-bold text-sm text-slate-800">
                  {isAr ? 'لا توجد أصناف معيبة بانتظار التصليح بالصالة' : 'No defective products awaiting fix'}
                </h4>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {isAr
                    ? 'كافة المرتجعات التي تم استلامها بالصالة تمت جدولتها أو تسويتها بالكامل.'
                    : 'All returns received on the floor have been scheduled or resolved.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {Array.from(floorReadyProductsMap.values()).map((prod) => {
                  const isScheduledToday = scheduledProductIdsToday.has(prod.finishedProductId);

                  return (
                    <div
                      key={prod.aggKey || prod.finishedProductId}
                      className={`p-4 rounded-2xl border transition space-y-3 shadow-2xs ${
                        isScheduledToday
                          ? 'bg-rose-50/60 border-rose-300 ring-1 ring-rose-200'
                          : 'bg-white border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-black/5 pb-2.5">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-extrabold text-sm text-slate-900">{prod.productNameAr}</h4>
                            <CopyableCode code={prod.packagingOptionCode || prod.productCode} />
                            {prod.packagingOptionSuffix && (
                              <span className="px-2 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-md text-[10px] font-bold">
                                {isAr ? `خيار (${prod.packagingOptionSuffix})` : `Option (${prod.packagingOptionSuffix})`}
                                {prod.packagingOptionNameAr && prod.packagingOptionSuffix !== 'A' ? ` - ${prod.packagingOptionNameAr}` : ''}
                              </span>
                            )}
                            {isScheduledToday && (
                              <span className="px-2 py-0.5 bg-rose-600 text-white rounded-md text-[10px] font-black animate-pulse flex items-center gap-1 shadow-2xs">
                                <Sparkles className="h-3 w-3" />
                                <span>{isAr ? `مجدول بالخطة اليوم (${selectedPlanDate}) - فرصة تصليح ممتازة!` : 'Scheduled in Plan Today!'}</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {isAr ? 'إشعارات المرتجع المصدرية:' : 'Source Vouchers:'}{' '}
                            <span className="font-mono font-bold text-slate-700">
                              {prod.vouchers.map((v) => v.id).join('، ')}
                            </span>
                          </div>
                        </div>

                        {/* Direct Action Button */}
                        <button
                          type="button"
                          onClick={() => handleAddProductReworkToPlan(prod)}
                          className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <Plus className="h-4 w-4" />
                          <span>{isAr ? 'إدراج كأمر تصليح بالخطة' : 'Add Rework to Plan'}</span>
                        </button>
                      </div>

                      {/* Quantity & Tags Breakdown */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="p-2.5 bg-white/80 rounded-xl border border-black/5">
                          <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'إجمالي الكراتين المعيبة:' : 'Defective Cartons:'}</span>
                          <span className="font-mono font-extrabold text-amber-900 text-sm">
                            {prod.totalQtyLarge} {prod.largeUnit}
                          </span>
                        </div>

                        <div className="p-2.5 bg-white/80 rounded-xl border border-black/5">
                          <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'إجمالي العبوات الفعلية:' : 'Actual Units:'}</span>
                          <span className="font-mono font-extrabold text-slate-900 text-sm">
                            {prod.totalQtySmall} {prod.smallUnit}
                          </span>
                        </div>

                        <div className="p-2.5 bg-white/80 rounded-xl border border-black/5">
                          <span className="text-[10px] text-slate-500 font-bold block">{isAr ? 'معيار التعبئة:' : 'Packaging Ratio:'}</span>
                          <span className="font-mono font-bold text-slate-700 text-xs">
                            1 {prod.largeUnit} = {prod.packagingRatio} {prod.smallUnit}
                          </span>
                        </div>

                        <div className={`p-2.5 rounded-xl border ${prod.missingSmallUnits > 0 ? 'bg-amber-100/70 border-amber-300' : 'bg-white/80 border-black/5'}`}>
                          <span className="text-[10px] text-slate-600 font-bold block">{isAr ? 'نواقص إكمال الكراتين:' : 'Missing Units to Complete:'}</span>
                          <span className="font-mono font-extrabold text-xs">
                            {prod.missingSmallUnits > 0 ? (
                              <span className="text-amber-950 font-black">+{prod.missingSmallUnits} {isAr ? 'عبوة مطلوبة' : 'needed'}</span>
                            ) : (
                              <span className="text-emerald-700">{isAr ? 'كراتين كاملة' : 'Full Cartons'}</span>
                            )}
                          </span>
                        </div>
                      </div>

                      {/* Defect Tags & Batch Codes */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                        <span className="font-bold text-slate-600">{isAr ? 'عيوب مسجلة:' : 'Fault Tags:'}</span>
                        {Array.from(prod.faultTags).map((tag, tIdx) => (
                          <span key={tIdx} className="px-2 py-0.5 bg-rose-50 text-rose-800 border border-rose-200 rounded-md font-bold text-[10px]">
                            {tag}
                          </span>
                        ))}

                        {prod.batchCodes.size > 0 && (
                          <span className="text-slate-400 ms-2 font-mono text-[10px]">
                            {isAr ? 'تشغيلات طباعة:' : 'Batches:'} {Array.from(prod.batchCodes).join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowFixesModal(false)}
                className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. MODAL: PENDING FLOOR RECEIPT HANDSHAKE (تأكيد استلام مرتجعات بالصالة) */}
      {showFloorReceiptsModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-2xl">
                  <PackageCheck className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={isAr ? 'مراجعة المرتجعات المعيبة وتأكيد نقل العهدة لصالة الإنتاج.' : 'Inspect defective returns and confirm custody transfer onto the production floor.'}
                  >
                    <span>{isAr ? 'استلام مرتجعات' : 'Floor Receipts'}</span>
                    <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 rounded-full font-mono text-xs font-black">
                      {pendingAcceptanceReturns.length} {isAr ? 'إشعارات' : 'pending'}
                    </span>
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFloorReceiptsModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* List of Pending Vouchers */}
            <div className="space-y-3">
              {pendingAcceptanceReturns.map((voucher) => {
                const itemsList = Array.isArray(voucher.items) && voucher.items.length > 0
                  ? voucher.items
                  : [{
                      productNameAr: voucher.productNameAr,
                      productCode: voucher.productCode,
                      qtyLarge: voucher.qtyLarge,
                      largeUnit: voucher.largeUnit,
                      qtySmall: voucher.qtySmall,
                      smallUnit: voucher.smallUnit,
                    }];

                return (
                  <div key={voucher.id} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="bg-blue-100 px-2.5 py-0.5 rounded-lg inline-flex items-center">
                            <CopyableCode code={voucher.id} className="text-blue-800 font-extrabold text-xs" />
                          </span>
                          <span className="text-xs text-slate-500 font-mono font-bold">{voucher.returnDate}</span>
                          <span className="text-[11px] px-2 py-0.5 bg-slate-200 text-slate-700 rounded-md font-bold">
                            {voucher.sourceType === 'sales_return' ? (isAr ? 'مرتجع مبيعات/سيارات' : 'Sales Return') : (isAr ? 'مستودع المنتج التام' : 'FG Warehouse')}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {isAr ? 'المسؤول المُسجل:' : 'Submitted By:'} <b className="text-slate-700">{voucher.submittedBy?.userName}</b>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleConfirmFloorReceipt(voucher.id)}
                        disabled={isSaving}
                        className={`px-4 py-1.5 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${voucher.reconfirmationRequired ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>{voucher.reconfirmationRequired ? (isAr ? 'إعادة تأكيد استلام بعد التعديل' : 'Re-confirm Receipt') : (isAr ? 'تأكيد استلام هذا المرتجع' : 'Confirm Receipt')}</span>
                      </button>
                    </div>

                    {/* Reconfirmation Alert Banner */}
                    {voucher.reconfirmationRequired && (
                      <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-amber-900">
                          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                          <span>{isAr ? 'تنبيه: تم تعديل هذا الإشعار بعد تأكيد استلامه سابقاً - يتطلب إعادة تأكيد الاستلام بناءً على التعديلات التالية:' : 'Notice: This voucher was edited after previous receipt. Re-confirmation required:'}</span>
                        </div>
                        {Array.isArray(voucher.reconfirmationNotice) && voucher.reconfirmationNotice.length > 0 && (
                          <ul className="list-disc list-inside ps-2 text-[11px] text-amber-800 space-y-0.5">
                            {voucher.reconfirmationNotice.map((note, nIdx) => (
                              <li key={nIdx}>{note}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* Items table / badges */}
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold text-slate-500 block">{isAr ? 'الأصناف المتضمنة بالمرتجع:' : 'Returned Products:'}</span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {itemsList.map((item, iIdx) => (
                          <div key={iIdx} className="p-2.5 bg-white rounded-xl border border-slate-200 text-xs flex justify-between items-start gap-2">
                            <div>
                              <div className="font-bold text-slate-800">{item.productNameAr}</div>
                              <CopyableCode code={item.productCode} />
                              {Array.isArray(item.faultTags) && item.faultTags.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {item.faultTags.map((t, tIdx) => (
                                    <span key={tIdx} className="px-1.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded text-[10px] font-bold">
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <div className="text-end font-mono font-bold text-amber-900 shrink-0">
                              <div>{item.qtyLarge} {item.largeUnit || 'كرتونة'}</div>
                              <div className="text-[10px] text-slate-500">({item.qtySmall} {item.smallUnit || 'عبوة'})</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {(!voucher.items || voucher.items.length <= 1) && voucher.faultTags && (
                      <div className="text-[11px] text-slate-600 flex items-center gap-1">
                        <span className="font-bold">{isAr ? 'العيوب:' : 'Faults:'}</span>
                        <span>{Array.isArray(voucher.faultTags) ? voucher.faultTags.join('، ') : voucher.faultTags}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom Modal Actions */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowFloorReceiptsModal(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>

              {pendingAcceptanceReturns.length > 1 && (
                <button
                  type="button"
                  onClick={handleConfirmAllFloorReceipts}
                  disabled={isSaving}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? `تأكيد استلام كلي (${pendingAcceptanceReturns.length})` : 'Confirm All Receipts'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. MODAL: REWORK RECONCILIATION MATRIX & STATEMENT (تسوية خامات أمر التصليح) */}
      <ReworkReconcileModal
        getOriginalReturnQty={getOriginalReturnQty}
        handleAutoBalanceAllMatrix={handleAutoBalanceAllMatrix}
        handleAutoBalanceMatrixRow={handleAutoBalanceMatrixRow}
        handleSaveReworkReconciliation={handleSaveReworkReconciliation}
        handleUpdateMatrixField={handleUpdateMatrixField}
        isAr={isAr}
        isSaving={isSaving}
        itemsMaster={itemsMaster}
        liveStockMatrix={liveStockMatrix}
        reconcileMatrixData={reconcileMatrixData}
        reconcilingOrder={reconcilingOrder}
        renderMatrixTooltip={renderMatrixTooltip}
        setHoveredMatrixTooltip={setHoveredMatrixTooltip}
        setPinnedMatrixTooltip={setPinnedMatrixTooltip}
        setReconcileMatrixData={setReconcileMatrixData}
        setShowReworkReconcileModal={setShowReworkReconcileModal}
        showReworkReconcileModal={showReworkReconcileModal}
        validateReconcileMatrix={validateReconcileMatrix}
        warehouses={warehouses}
      />

      {/* 4. MODAL: ACCUMULATED FLOOR STAGED SCRAP & VENDOR RETURNS (الخامات المتراكمة بالصالة) */}
      {showStagedScrapModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-2xl">
                  <Warehouse className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={isAr ? 'الخامات التالفة أو المرتجعة للموردين المتراكمة بالصالة، مجمعة حسب المستودع المستهدف.' : 'Accumulated floor materials grouped by destination warehouse for bulk stock transfer.'}
                  >
                    <span>{isAr ? 'خامات الهالك' : 'Staged Scrap'}</span>
                    <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 rounded-full font-mono text-xs font-black">
                      {activeStagedFloorMaterials.length} {isAr ? 'بنود' : 'items'}
                    </span>
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowStagedScrapModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Grouped by Target Warehouse */}
            {activeStagedFloorMaterials.length === 0 ? (
              <HairlineEmptyState
                compact
                isAr={isAr}
                title={isAr ? 'لا توجد أي خامات متراكمة بالصالة حالياً.' : 'No materials currently staged on floor.'}
              />
            ) : (
              <div className="space-y-4">
                {Array.from(new Set(activeStagedFloorMaterials.map((m) => m.targetWarehouseId))).map((whId) => {
                  const itemsInWh = activeStagedFloorMaterials.filter((m) => m.targetWarehouseId === whId);
                  const whObj = warehouses.find((w) => w.id === whId);

                  return (
                    <div key={whId} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                        <div className="flex items-center gap-2">
                          <Warehouse className="h-4 w-4 text-indigo-600" />
                          <span className="font-extrabold text-sm text-slate-900">
                            {whObj?.nameAr || (isAr ? 'المستودع المستهدف' : 'Target Warehouse')}:
                          </span>
                          <span className="font-bold text-indigo-800 bg-indigo-50 px-2 py-0.5 rounded-lg border border-indigo-200 text-xs">
                            {whObj ? (isAr ? whObj.nameAr : whObj.nameEn || whObj.nameAr) : whId}
                          </span>
                          <span className="text-xs text-slate-500 font-mono">({itemsInWh.length} {isAr ? 'بنود' : 'items'})</span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleBulkTransferStagedMaterials(whId)}
                          disabled={isSaving}
                          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ArrowLeftRight className="h-4 w-4" />
                          <span>{isAr ? 'إنشاء تحويل' : 'Create Transfer'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {itemsInWh.map((item) => (
                          <div key={item.id} className="p-3 bg-white rounded-xl border border-slate-200 text-xs space-y-1.5 shadow-2xs">
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-slate-900 truncate">{item.itemNameAr}</span>
                              <span className="font-mono font-black text-rose-700 text-xs">
                                {item.quantity} {item.unit}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              {item.variantCode && (
                                <span className="bg-slate-100 px-1.5 py-0.5 rounded inline-flex items-center">
                                  <CopyableCode code={item.variantCode} className="text-slate-700 font-semibold" />
                                </span>
                              )}
                              {item.lotNumber && (
                                <span className="bg-purple-50 border border-purple-200 px-1.5 py-0.5 rounded inline-flex items-center">
                                  <CopyableCode code={item.lotNumber} prefix="LOT:" className="text-purple-700 font-bold" />
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 flex justify-between pt-0.5 border-t border-slate-100">
                              <CopyableCode code={item.orderNumber} prefix="#" />
                              <span>{item.reason}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowStagedScrapModal(false)}
                className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. MODAL: LOG FLOOR SCRAP / VENDOR RETURN (تسجيل هالك أو مرتجع للمورد) */}
      {showLogFloorScrapModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-50 text-rose-700 border border-rose-200 rounded-xl">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900">
                    {isAr ? 'تسجيل هالك' : 'Log Scrap'}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 font-medium">
                    {scrapLogOrder ? (
                      <>
                        <span>{scrapLogOrder.productNameAr}</span>
                        <CopyableCode code={scrapLogOrder.orderNumber} prefix="#" />
                      </>
                    ) : null}
                    {scrapLogOrder?.isRework && (() => {
                      const orig = getOriginalReturnQty(scrapLogOrder);
                      return orig ? (
                        <span className="px-2 py-0.5 bg-purple-50 text-purple-900 border border-purple-200 rounded-md font-bold text-[10px] inline-flex items-center gap-1 shadow-2xs">
                          <RotateCcw className="h-3 w-3 text-purple-600 shrink-0" />
                          <span>{isAr ? 'أصل المرتجع:' : 'Orig Return:'}</span>
                          <span className="font-mono font-bold">{orig.qtyLarge}</span>
                          <span>{orig.largeUnit}</span>
                          <span className="text-purple-700 font-normal">({orig.qtySmall} {orig.smallUnit})</span>
                        </span>
                      ) : null;
                    })()}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowLogFloorScrapModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveLogFloorScrap} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الخامة التالفة (من تركيبة هذا المنتج): *' : 'Material (from Product BOM): *'}
                </label>
                <SearchableSelect
                  value={scrapLogFormData.itemId}
                  onChange={(selId) => {
                    const defaults = resolveScrapMaterialDefaults(selId, scrapLogOrder);
                    setScrapLogFormData({
                      ...scrapLogFormData,
                      ...defaults,
                    });
                  }}
                  options={(() => {
                    const recipe = bomRecipes.find((b) => b.id === scrapLogOrder?.bomRecipeId || b.code === scrapLogOrder?.bomRecipeId);
                    const comps = recipe?.components || [];
                    const bomItemIds = new Set(comps.map((c) => c.itemId || c.itemCode).filter(Boolean));
                    const materialsToRender = itemsMaster.filter((i) => bomItemIds.has(i.id) || bomItemIds.has(i.code));
                    const finalMaterialsList = materialsToRender.length > 0 ? materialsToRender : itemsMaster;

                    return finalMaterialsList.map((item) => ({
                      value: item.id,
                      label: isAr ? item.nameAr : (item.nameEn || item.nameAr),
                      sublabel: item.code,
                    }));
                  })()}
                  placeholder={isAr ? '-- اختر الخامة من تركيبة الإنتاج --' : '-- Select Material from BOM --'}
                  isAr={isAr}
                  required
                />
              </div>

              {/* Variant & LOT Selection for Floor Scrap */}
              {(() => {
                const selItemDoc = itemsMaster.find((i) => i.id === scrapLogFormData.itemId || i.code === scrapLogFormData.itemId);
                const variations = selItemDoc?.variations || [];
                const itemLots = Object.values(liveStockMatrix?.lotMap || {})
                  .filter((l) => (l.itemId === scrapLogFormData.itemId || l.itemId === selItemDoc?.id || l.itemId === selItemDoc?.code) && l.availableQty > 0);

                return (
                  <div className="grid grid-cols-2 gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                    {/* Variant Field */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-bold text-slate-700 text-[11px]">
                          {isAr ? 'النوع / المتغير:' : 'Variant:'}
                        </label>
                        {scrapLogFormData.variantCode && (
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200" title={isAr ? 'تم تحديده تلقائياً بناءً على أمر التشغيل' : 'Auto-selected from Work Order'}>
                            {isAr ? 'تلقائي (قابل للتعديل)' : 'Auto-selected'}
                          </span>
                        )}
                      </div>
                      {variations.length > 0 ? (
                        <VariantComboBox
                          variations={variations}
                          value={scrapLogFormData.variantCode}
                          onChange={(val) => setScrapLogFormData({ ...scrapLogFormData, variantCode: val })}
                          allowGeneric={true}
                          genericLabel={isAr ? '-- القياسي --' : '-- Standard --'}
                          isAr={isAr}
                          size="sm"
                        />
                      ) : (
                        <input
                          type="text"
                          value={scrapLogFormData.variantCode}
                          onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, variantCode: e.target.value })}
                          placeholder={isAr ? 'رمز المتغير (اختياري)...' : 'Variant code...'}
                          className="w-full p-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900"
                        />
                      )}
                    </div>

                    {/* LOT Number Field */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-bold text-slate-700 text-[11px]">
                          {isAr ? 'رقم التشغيلة (LOT):' : 'LOT Number:'}
                        </label>
                        {scrapLogFormData.lotNumber && (
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200" title={isAr ? 'تم تحديده تلقائياً بناءً على أمر التشغيل' : 'Auto-selected from Work Order'}>
                            {isAr ? 'تلقائي (قابل للتعديل)' : 'Auto-selected'}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        <select
                          value={scrapLogFormData.lotNumber}
                          onChange={(e) => {
                            const selectedLotVal = e.target.value;
                            const matched = itemLots.find((l) => l.lotNumber === selectedLotVal);
                            setScrapLogFormData({
                              ...scrapLogFormData,
                              lotNumber: selectedLotVal,
                              unitCost: matched?.unitCost || scrapLogFormData.unitCost,
                            });
                          }}
                          className="w-full p-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-900 text-xs"
                        >
                          <option value="">{isAr ? '-- اختر تشغيلة من المخزون --' : '-- Select Active LOT --'}</option>
                          {itemLots.map((l) => (
                            <option key={l.lotNumber} value={l.lotNumber}>
                              {formatLotLabel(l, isAr)}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={scrapLogFormData.lotNumber}
                          onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, lotNumber: e.target.value })}
                          placeholder={isAr ? 'أو أدخل رقم تشغيلة يدوي...' : 'Or enter custom LOT...'}
                          className="w-full p-1 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-700"
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                {(() => {
                  const selItemDoc = itemsMaster.find((i) => i.id === scrapLogFormData.itemId || i.code === scrapLogFormData.itemId);
                  const isFrac = selItemDoc ? resolveItemAllowFractions(selItemDoc) : true;
                  return (
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكمية التالفة: *' : 'Quantity: *'}</label>
                      <input
                        type="number"
                        placeholder="0"
                        min={isFrac ? "0.001" : "1"}
                        step={isFrac ? "0.001" : "1"}
                        value={scrapLogFormData.quantity}
                        onChange={(e) => {
                          const rawVal = e.target.value;
                          setScrapLogFormData({ 
                            ...scrapLogFormData, 
                            quantity: (rawVal !== '' && !isFrac) ? Math.round(Number(rawVal)) : rawVal 
                          });
                        }}
                        className="w-full p-2 bg-white border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:ring-2 focus:ring-rose-500 text-center"
                        required
                      />
                    </div>
                  );
                })()}

                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الوحدة:' : 'Unit:'}</label>
                  <input
                    type="text"
                    value={scrapLogFormData.unit}
                    onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, unit: e.target.value })}
                    className="w-full p-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 text-center"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المستودع المستهدف لترحيل الهالك: *' : 'Target Destination Warehouse: *'}</label>
                <select
                  value={scrapLogFormData.targetWarehouseId}
                  onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, targetWarehouseId: e.target.value })}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 focus:ring-2 focus:ring-rose-500"
                  required
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {isAr ? w.nameAr : w.nameEn || w.nameAr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'سبب التلف / التصنيف:' : 'Reason / Classification:'}</label>
                <select
                  value={scrapLogFormData.reason}
                  onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, reason: e.target.value })}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl font-bold text-slate-900"
                >
                  <option value="تالف أثناء التعبئة">{isAr ? 'تالف أثناء التعبئة والتشغيل' : 'Packaging floor defect'}</option>
                  <option value="عيب صناعة مورد (مرتجع للمورد)">{isAr ? 'عيب صناعة مورد (مرتجع للمورد)' : 'Vendor manufacturing defect'}</option>
                  <option value="كسر عبوات">{isAr ? 'كسر عبوات أو زجاج' : 'Broken bottles'}</option>
                  <option value="خطأ طباعة / ملصق مشوه">{isAr ? 'خطأ طباعة / ملصق مشوه' : 'Mislabeled / bad print'}</option>
                  <option value="هالك شرينك وكرتون">{isAr ? 'هالك شرينك وكرتون' : 'Carton / shrink scrap'}</option>
                  <option value="أخرى">{isAr ? 'أسباب أخرى' : 'Other'}</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات إضافية:' : 'Notes:'}</label>
                <textarea
                  rows="2"
                  value={scrapLogFormData.notes}
                  onChange={(e) => setScrapLogFormData({ ...scrapLogFormData, notes: e.target.value })}
                  placeholder={isAr ? 'تفاصيل العيب أو رقم البالتة...' : 'Defect details...'}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl font-medium text-slate-900 focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowLogFloorScrapModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span>{isSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ في عهدة الصالة' : 'Save to Floor Staging')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. MODAL: TRANSFER STAGED FINISHED PALLETS TO FINISHED GOODS WAREHOUSE */}
      {showTransferFgModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-2xl">
                  <Boxes className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                    <span>{isAr ? 'ترحيل للتام' : 'Transfer to FG'}</span>
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    {transferFgGroup
                      ? transferFgGroup.isSinglePallet
                        ? (isAr ? `ترحيل باليتة واحدة (#${transferFgGroup.singlePalletNumber}) للصنف: ${transferFgGroup.productNameAr}` : `Transferring single pallet #${transferFgGroup.singlePalletNumber} of ${transferFgGroup.productNameAr}`)
                        : (isAr ? `ترحيل كافة بالتات الصنف: ${transferFgGroup.productNameAr} (${transferFgGroup.totalPallets} بالتات)` : `Transferring all ${transferFgGroup.totalPallets} pallets of ${transferFgGroup.productNameAr}`)
                      : (isAr ? `ترحيل كافة البالتات المتراكمة بالصالة (${activeStagedFloorPallets.length} بالتات)` : `Transferring all ${activeStagedFloorPallets.length} staged floor pallets`)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowTransferFgModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Pallets Cargo Summary */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
              <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'بيانات الشحنة والكميات:' : 'Cargo Details:'}</span>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-semibold">{isAr ? 'عدد البالتات' : 'Pallets'}</span>
                  <span className="font-mono font-extrabold text-base text-indigo-700">
                    {transferFgGroup ? transferFgGroup.totalPallets : activeStagedFloorPallets.length}
                  </span>
                </div>
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-semibold">{isAr ? 'إجمالي الكراتين' : 'Cartons'}</span>
                  <span className="font-mono font-extrabold text-base text-slate-900">
                    {transferFgGroup
                      ? transferFgGroup.totalQtyLarge
                      : activeStagedFloorPallets.reduce((s, p) => s + (Number(p.qtyLarge) || 0), 0)}
                  </span>
                </div>
                <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-500 block font-semibold">{isAr ? 'إجمالي العبوات' : 'Units'}</span>
                  <span className="font-mono font-extrabold text-base text-slate-900">
                    {transferFgGroup
                      ? transferFgGroup.totalQtySmall
                      : activeStagedFloorPallets.reduce((s, p) => s + (Number(p.qtySmall) || 0), 0)}
                  </span>
                </div>
              </div>
            </div>

            {/* Target Warehouse Selection */}
            <div className="space-y-3">
              <div>
                <label className="block font-bold text-xs text-slate-700 mb-1">
                  {isAr ? 'مستودع المنتجات التامة المستهدف *' : 'Target Finished Goods Warehouse *'}
                </label>
                <select
                  value={transferFgWarehouseId}
                  onChange={(e) => setTransferFgWarehouseId(e.target.value)}
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500"
                >
                  {finishedGoodsWarehouses.length === 0 ? (
                    <option value="" disabled>
                      {isAr ? 'لا توجد مستودعات تام' : 'No FG warehouses'}
                    </option>
                  ) : (
                    finishedGoodsWarehouses.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {isAr ? wh.nameAr : wh.nameEn || wh.nameAr} {wh.responsibleUserId ? `(أمين العهدة: ${getUserDisplayName(wh.responsibleUserId)})` : ''}
                      </option>
                    ))
                  )}
                </select>
                {finishedGoodsWarehouses.length === 0 && (
                  <p className="text-[11px] text-rose-600 font-bold mt-1">
                    {isAr
                      ? 'تنبيه: لم يتم تصنيف أي مستودع كمستودع منتجات تامة. يرجى ضبط تصنيف المستودع من لوحة الإدارة.'
                      : 'Warning: No warehouse is classified as finished goods. Please configure it in Admin Control Panel.'}
                  </p>
                )}
              </div>

              {/* Custodian Verification Info Box */}
              {(() => {
                const targetWh = warehouses.find((w) => w.id === transferFgWarehouseId);
                const reqId = targetWh?.responsibleUserId || '';
                const isDirect = isGeneralAdmin || (reqId && currentUserId === reqId);

                return (
                  <div className={`p-3 rounded-2xl border text-xs flex items-start gap-2.5 ${
                    isDirect ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}>
                    <ShieldCheck className={`h-5 w-5 shrink-0 mt-0.5 ${isDirect ? 'text-emerald-600' : 'text-amber-600'}`} />
                    <div>
                      <span className="font-extrabold block mb-0.5">
                        {isDirect
                          ? (isAr ? 'اعتماد واستلام فوري (صلاحية مباشرة)' : 'Direct Verification & Inward')
                          : (isAr ? 'يتطلب توقيع واعتماد أمين العهدة' : 'Requires Warehouse Custodian Verification')}
                      </span>
                      <span className="text-[11px] leading-relaxed block">
                        {isDirect
                          ? (isAr ? `أنت مسجل كأمين عهدة لهذا المستودع أو كمسؤول عام، سيتم اعتماد إذن التحويل (#TRN-FG) ونقل البالتات فورياً.` : 'You are authorized to directly verify and receive these pallets.')
                          : (isAr ? `سيتم تصدير إذن التحويل ووضعه في حالة (بانتظار اعتماد أمين العهدة: ${getUserDisplayName(reqId)}) ليقوم بفحصها وتأكيد استلامها.` : `Transfer voucher will be dispatched awaiting custodian confirmation: ${getUserDisplayName(reqId)}.`)}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Modal Actions */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowTransferFgModal(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>

              <button
                type="button"
                onClick={handleConfirmTransferFg}
                disabled={isSaving || !transferFgWarehouseId || finishedGoodsWarehouses.length === 0}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeftRight className="h-4 w-4" />
                <span>{isSaving ? (isAr ? 'جاري الترحيل...' : 'Transferring...') : (isAr ? 'تأكيد الترحيل لمستودع التام' : 'Confirm FG Transfer')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. MODAL: FLEXIBLE SCRAP & RETURNS ALLOCATION (WITH CUSTOM / PARTIAL QUANTITIES) */}
      {scrapAllocationModalItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-2xl">
                  <SlidersHorizontal className="h-6 w-6" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900 flex items-center gap-2"
                    title={isAr ? 'تخصيص كامل أو جزئي للخامة المتراكمة بالصالة وتوجيهها للمستودع المناسب.' : 'Full or partial allocation of floor defectives with destination warehouse assignment.'}
                  >
                    <span>{isAr ? 'تخصيص الهالك' : 'Allocate Scrap'}</span>
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setScrapAllocationModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Item Summary Card */}
            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 text-xs space-y-2">
              <div className="flex justify-between items-start">
                <div>
                  <span className="font-extrabold text-sm text-slate-900 block">{scrapAllocationModalItem.itemNameAr}</span>
                  <CopyableCode code={scrapAllocationModalItem.itemCode || scrapAllocationModalItem.itemId} />
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 block font-semibold">{isAr ? 'المتاح بالصالة' : 'Staged'}</span>
                  <span className="font-mono font-black text-rose-700 text-base">
                    {scrapAllocationModalItem.quantity} {scrapAllocationModalItem.unit}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/60 text-[10px]">
                {scrapAllocationModalItem.variantCode && (
                  <span className="bg-white px-1.5 py-0.5 rounded border border-slate-200 inline-flex items-center">
                    <CopyableCode code={scrapAllocationModalItem.variantCode} className="text-slate-700 font-semibold" />
                  </span>
                )}
                {scrapAllocationModalItem.lotNumber && (
                  <span className="bg-purple-50 border border-purple-200 px-1.5 py-0.5 rounded inline-flex items-center">
                    <CopyableCode code={scrapAllocationModalItem.lotNumber} prefix="LOT:" className="text-purple-700 font-bold" />
                  </span>
                )}
                <span className="bg-amber-100 text-amber-900 px-1.5 py-0.5 rounded font-semibold">
                  {scrapAllocationModalItem.reason}
                </span>
                <CopyableCode code={scrapAllocationModalItem.orderNumber} prefix="#" className="ms-auto text-slate-600" />
              </div>
            </div>

            <form onSubmit={handleConfirmScrapAllocation} className="space-y-4 text-xs">
              {/* Destination Warehouse */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'المستودع المستهدف *' : 'Destination Warehouse *'}
                </label>
                <select
                  value={scrapAllocationFormData.targetWarehouseId}
                  onChange={(e) => setScrapAllocationFormData({ ...scrapAllocationFormData, targetWarehouseId: e.target.value })}
                  className="w-full p-2.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-900 text-xs focus:ring-2 focus:ring-rose-500"
                >
                  {warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {isAr ? wh.nameAr : wh.nameEn || wh.nameAr} ({wh.classification === 'scrap' ? (isAr ? 'مستودع هالك وتالف' : 'Scrap') : wh.classification === 'returns' ? (isAr ? 'مستودع مرتجعات وحجر' : 'Returns') : wh.classification}) {wh.responsibleUserId ? `- أمين العهدة: ${getUserDisplayName(wh.responsibleUserId)}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Quantity to Allocate & Transfer */}
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="font-bold text-slate-700">
                    {isAr ? 'الكمية المراد ترحيلها الآن *' : 'Quantity to Allocate & Transfer *'}
                  </label>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {isAr ? 'أقصى حد:' : 'Max:'} {scrapAllocationModalItem.quantity} {scrapAllocationModalItem.unit}
                  </span>
                </div>

                <div className="flex gap-2">
                  <input
                    type="number"
                    placeholder="0"
                    min="0.001"
                    max={Number(scrapAllocationModalItem.quantity)}
                    step="any"
                    required
                    value={scrapAllocationFormData.allocatedQty}
                    onChange={(e) => setScrapAllocationFormData({ ...scrapAllocationFormData, allocatedQty: e.target.value })}
                    className="flex-1 p-2.5 bg-white border border-slate-300 rounded-xl font-mono font-extrabold text-sm text-center text-slate-900 focus:ring-2 focus:ring-rose-500"
                  />
                  <span className="p-2.5 bg-slate-100 border border-slate-200 rounded-xl font-bold text-slate-600 min-w-[60px] text-center flex items-center justify-center">
                    {scrapAllocationModalItem.unit}
                  </span>
                </div>

                {/* Quick presets & remaining balance preview */}
                <div className="flex items-center justify-between mt-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setScrapAllocationFormData({ ...scrapAllocationFormData, allocatedQty: Number(scrapAllocationModalItem.quantity) })}
                      className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[10px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'كامل الكمية (100%)' : 'All (100%)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setScrapAllocationFormData({ ...scrapAllocationFormData, allocatedQty: Number((Number(scrapAllocationModalItem.quantity) / 2).toFixed(2)) })}
                      className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[10px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'النصف (50%)' : 'Half (50%)'}
                    </button>
                  </div>

                  {(() => {
                    const rem = Number(scrapAllocationModalItem.quantity) - Number(scrapAllocationFormData.allocatedQty || 0);
                    return (
                      <span className={`text-[11px] font-bold font-mono ${rem > 0 ? 'text-amber-700' : 'text-slate-400'}`}>
                        {isAr ? 'المتبقي بالصالة:' : 'Remaining on floor:'} {Math.max(0, Number(rem.toFixed(2)))} {scrapAllocationModalItem.unit}
                      </span>
                    );
                  })()}
                </div>
              </div>

              {/* Custodian Verification Notice */}
              {(() => {
                const targetWh = warehouses.find((w) => w.id === scrapAllocationFormData.targetWarehouseId);
                const reqId = targetWh?.responsibleUserId || '';
                const isDirect = isGeneralAdmin || (reqId && currentUserId === reqId);

                return (
                  <div className={`p-2.5 rounded-xl border text-[11px] flex items-center gap-2 ${
                    isDirect ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}>
                    <ShieldCheck className={`h-4 w-4 shrink-0 ${isDirect ? 'text-emerald-600' : 'text-amber-600'}`} />
                    <span>
                      {isDirect
                        ? (isAr ? 'ترحيل مباشر: سيتم إيداع الكمية فورياً بالمستودع.' : 'Direct transfer: stock updated immediately.')
                        : (isAr ? `يتطلب موافقة أمين العهدة: ${getUserDisplayName(reqId)} عند استلام الشحنة.` : `Awaiting custodian approval: ${getUserDisplayName(reqId)}.`)}
                    </span>
                  </div>
                );
              })()}

              {/* Notes */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ملاحظات التحويل:' : 'Transfer Notes:'}</label>
                <input
                  type="text"
                  value={scrapAllocationFormData.notes}
                  onChange={(e) => setScrapAllocationFormData({ ...scrapAllocationFormData, notes: e.target.value })}
                  placeholder={isAr ? 'سبب الترحيل الجزئي أو رقم الحاوية...' : 'Optional notes...'}
                  className="w-full p-2 bg-white border border-slate-300 rounded-xl text-slate-900"
                />
              </div>

              {/* Form Actions */}
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setScrapAllocationModalItem(null)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>{isSaving ? (isAr ? 'جاري الترحيل...' : 'Allocating...') : (isAr ? 'تأكيد التخصيص والترحيل' : 'Confirm Allocation')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      <AdminPalletAndEndShiftModals
        activeStagedFloorPallets={activeStagedFloorPallets}
        adminDependencyModal={adminDependencyModal}
        adminOrderStatusPromptModal={adminOrderStatusPromptModal}
        adminPalletActionsMenuModal={adminPalletActionsMenuModal}
        adminReversalModal={adminReversalModal}
        adminTransferGuidanceModal={adminTransferGuidanceModal}
        canAdminModifyPallet={canAdminModifyPallet}
        canReverse={canReverse}
        completePromptModal={completePromptModal}
        endShiftBreakEndTime={endShiftBreakEndTime}
        endShiftNotes={endShiftNotes}
        floorLiquidVessels={floorLiquidVessels}
        globalBreaks={globalBreaks}
        handleCloseEndShiftBreak={handleCloseEndShiftBreak}
        handleConfirmCompleteWithFinalPallet={handleConfirmCompleteWithFinalPallet}
        handleConfirmCompleteWithoutPallet={handleConfirmCompleteWithoutPallet}
        handleConfirmEndShift={handleConfirmEndShift}
        handleExecuteAdminReversal={handleExecuteAdminReversal}
        handleOpenAdminPalletEdit={handleOpenAdminPalletEdit}
        handleOpenAdminPalletReversal={handleOpenAdminPalletReversal}
        handleOpenBatchPrintStickers={handleOpenBatchPrintStickers}
        handleOpenCompletePrompt={handleOpenCompletePrompt}
        handleOpenTankOverrideModal={handleOpenTankOverrideModal}
        handlePauseOrder={handlePauseOrder}
        handleSaveTankOverride={handleSaveTankOverride}
        isAr={isAr}
        isFloorPalletPrinted={isFloorPalletPrinted}
        isGeneralAdmin={isGeneralAdmin}
        isSaving={isSaving}
        isSealingShift={isSealingShift}
        permissions={permissions}
        setAdminDependencyModal={setAdminDependencyModal}
        setAdminPalletActionsMenuModal={setAdminPalletActionsMenuModal}
        setAdminReversalModal={setAdminReversalModal}
        setAdminTransferGuidanceModal={setAdminTransferGuidanceModal}
        setCompletePromptModal={setCompletePromptModal}
        setEndShiftBreakEndTime={setEndShiftBreakEndTime}
        setEndShiftNotes={setEndShiftNotes}
        setShowEndShiftModal={setShowEndShiftModal}
        setTankOverrideInput={setTankOverrideInput}
        setTankOverridePallet={setTankOverridePallet}
        setWaitingMaterialsPromptModal={setWaitingMaterialsPromptModal}
        shiftKpis={shiftKpis}
        showEndShiftModal={showEndShiftModal}
        tankOverrideInput={tankOverrideInput}
        tankOverridePallet={tankOverridePallet}
        todayCalendarDateStr={todayCalendarDateStr}
        transfers={transfers}
        waitingMaterialsPromptModal={waitingMaterialsPromptModal}
        warehouses={warehouses}
        workOrders={workOrders}
      />

      {/* ========================================================================= */}
      {/* UNIFIED PALLET THERMAL PRINT MODAL (SHARED COMPONENT)                     */}
      {/* ========================================================================= */}
      {palletThermalModal && (
        <PalletThermalPrintModal
          isOpen={Boolean(palletThermalModal)}
          onClose={() => setPalletThermalModal(null)}
          items={palletThermalModal.items}
          isAr={isAr}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          finishedProducts={finishedProducts}
        />
      )}

      {/* 3. END SHIFT VERIFICATION & SEALING WIZARD */}

    </div>
  );
}