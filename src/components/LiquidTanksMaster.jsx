import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import {
  parseLiquidTanksHash,
  setOrDeleteParam,
} from '../utils/productionDeepLinkHelpers';
import RowActionMenu from './RowActionMenu';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import CopyableCode from './CopyableCode';
import { useTranslation } from 'react-i18next';
import { db, functions } from '../firebase';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  onSnapshot,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import {
  FlaskConical,
  Plus,
  Play,
  Pause,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  XCircle,
  Clock,
  Camera,
  UploadCloud,
  Check,
  X,
  Sparkles,
  Zap,
  Activity,
  Layers,
  Boxes,
  Factory,
  Warehouse,
  ShieldCheck,
  RotateCw,
  Search,
  Flag,
  FileText,
  Sliders,
  Settings2,
  Hash,
  Copy,
  Trash2,
  Edit3,
  History,
  Tag,
  Scale,
  Eye,
  ChevronUp,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  Cog,
  Image as ImageIcon,
  Timer,
  Calendar,
  TrendingDown,
  TrendingUp,
  BarChart3,
  ShieldAlert,
  GitBranch,
  CornerDownRight,
  ExternalLink,
  RotateCcw,
  QrCode
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import { buildLiveStockMatrix, matchWarehouse, getFactoryFloorWarehouse, resolveItemOrLotCost } from '../utils/stockResolver';
import SearchableSelect from './SearchableSelect';
import FilterToggleButton from './FilterToggleButton';
import { useNotification } from '../context/NotificationContext';
import {
  createActionRequired,
  completeActionRequired,
  createNotification
} from '../utils/notificationEngine';
import HairlineEmptyState from './HairlineEmptyState';

// Helper: Normalize Arabic-Indic digits to standard digits
const normalizeArabicNumerals = (str) => {
  if (str === null || str === undefined) return '';
  const arabicMap = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '٫': '.', '،': '.', ',': '.'
  };
  return String(str).replace(/[٠-٩٫،,]/g, (d) => arabicMap[d] || d);
};

// Client-Side Image Compression Helper (<80KB Web-Ready Payloads)
const compressImage = (file, maxWidth = 800, maxHeight = 800, quality = 0.7) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const elem = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }
        elem.width = width;
        elem.height = height;
        const ctx = elem.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(elem.toDataURL('image/jpeg', quality));
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
};

export default function LiquidTanksMaster({ currentUser = {}, permissions = null }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';
  const currentUserName = isAr ? (currentUser?.nameAr || 'المسؤول') : (currentUser?.name || 'Authorized User');
  const { toast, showAlert, showConfirm } = useNotification();

  // Dynamic Authority Resolvers
  const canCreate = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canCreate'] !== undefined
      ? permissions.actions['liquid_tanks.canCreate'] === true
      : permissions?.actions?.canCreate === true
  );

  const canEdit = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canEdit'] !== undefined
      ? permissions.actions['liquid_tanks.canEdit'] === true
      : permissions?.actions?.canEdit === true
  );

  const canAnalyzeQA = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canAnalyzeQA'] !== undefined
      ? permissions.actions['liquid_tanks.canAnalyzeQA'] === true
      : permissions?.actions?.canAnalyzeQA === true
  );

  const canApproveQA = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canApproveQA'] !== undefined
      ? permissions.actions['liquid_tanks.canApproveQA'] === true
      : permissions?.actions?.canApproveQA === true
  );

  const canStartPump = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canStartPump'] !== undefined
      ? permissions.actions['liquid_tanks.canStartPump'] === true
      : (permissions?.actions?.['liquid_tanks.canPump'] !== undefined ? permissions.actions['liquid_tanks.canPump'] === true : permissions?.actions?.canStartPump === true)
  );

  const canPauseResumePump = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canPauseResumePump'] !== undefined
      ? permissions.actions['liquid_tanks.canPauseResumePump'] === true
      : (permissions?.actions?.['liquid_tanks.canPump'] !== undefined ? permissions.actions['liquid_tanks.canPump'] === true : permissions?.actions?.canPauseResumePump === true)
  );

  const canFinishPump = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canFinishPump'] !== undefined
      ? permissions.actions['liquid_tanks.canFinishPump'] === true
      : (permissions?.actions?.['liquid_tanks.canPump'] !== undefined ? permissions.actions['liquid_tanks.canPump'] === true : permissions?.actions?.canFinishPump === true)
  );

  const canViewRStock = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canViewRStock'] !== undefined
      ? permissions.actions['liquid_tanks.canViewRStock'] === true
      : permissions?.actions?.canViewRStock !== false
  );

  const canSubmitHandover = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canSubmitHandover'] !== undefined
      ? permissions.actions['liquid_tanks.canSubmitHandover'] === true
      : permissions?.actions?.canSubmitHandover === true
  );

  const canConfigureSerial = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canConfigureSerial'] !== undefined
      ? permissions.actions['liquid_tanks.canConfigureSerial'] === true
      : permissions?.actions?.canConfigureSerial === true
  );

  const canViewAudit = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canViewAudit'] !== undefined
      ? permissions.actions['liquid_tanks.canViewAudit'] === true
      : permissions?.actions?.canViewAudit !== false
  );

  const canDelete = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canDelete'] !== undefined
      ? permissions.actions['liquid_tanks.canDelete'] === true
      : permissions?.actions?.canDelete === true
  );

  // Sensitive Data Access Gate: Consumed R-materials LOTs (default hidden for everyone except General Admin)
  const canViewRMaterialLots = isGeneralAdmin || (
    permissions?.actions?.['liquid_tanks.canViewRMaterialLots'] === true
  );

  // Cloud Collections State
  const [tanks, setTanks] = useState([]);
  const [itemsMaster, setItemsMaster] = useState([]);
  const [intermediateRecipes, setIntermediateRecipes] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [goodsReceipts, setGoodsReceipts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [transformations, setTransformations] = useState([]);
  const [floorLiquidVessels, setFloorLiquidVessels] = useState([]);
  const [workOrders, setWorkOrders] = useState([]);
  const [stagedFloorPallets, setStagedFloorPallets] = useState([]);

  // --- GENERAL ADMIN INTERLINKED TANK REVERSAL STATE (Phase 2) ---
  const [adminDependencyModal, setAdminDependencyModal] = useState({
    open: false,
    tank: null,
    blockers: [],
    details: '',
  });

  const [adminReversalModal, setAdminReversalModal] = useState({
    open: false,
    tank: null,
    reason: '',
    isSubmitting: false,
    rawMaterialsToRestore: [],
    unconsumedVolume: 0,
    vesselName: '',
  });

  const [systemSerialConfig, setSystemSerialConfig] = useState({
    startingSerialNumber: 1,
    mItemsOrder: [],
    recipeOrders: {},
  });
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Modals State
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [editingTank, setEditingTank] = useState(null);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [configSerialInput, setConfigSerialInput] = useState('1');
  const [configMItemsList, setConfigMItemsList] = useState([]);
  const [configRecipeOrders, setConfigRecipeOrders] = useState({});
  const [configSelectedMItemCode, setConfigSelectedMItemCode] = useState('');
  const [showQAModal, setShowQAModal] = useState(null);
  const [qaFormData, setQaFormData] = useState({ concentration: '', oxidation: '', notes: '', labImage: '' });
  const [showAuditModal, setShowAuditModal] = useState(null);
  const [showHandoverModal, setShowHandoverModal] = useState(false);
  const [handoverData, setHandoverData] = useState({ labelImage: '', enteredSerial: '', notes: '' });
  const [showRStockModal, setShowRStockModal] = useState(false);
  const [imagePreviewModal, setImagePreviewModal] = useState(null);

  // Filter State (Date Range Defaults to Today; bidirectionally synced with URL hash)
  const getTodayIso = () => new Date().toISOString().split('T')[0];
  const initialDeepRef = useRef(parseLiquidTanksHash());
  const pendingModalRestoreRef = useRef(
    initialDeepRef.current.modal
      ? { modal: initialDeepRef.current.modal, tankId: initialDeepRef.current.tankId }
      : null
  );
  const [hashRestoreTick, setHashRestoreTick] = useState(0);
  const [isFiltersOpen, setIsFiltersOpen] = useState(initialDeepRef.current.filters);
  const [fromDate, setFromDate] = useState(initialDeepRef.current.from || getTodayIso());
  const [toDate, setToDate] = useState(initialDeepRef.current.to || getTodayIso());
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState(initialDeepRef.current.status);

  useRecordDeepLinkTarget({
    routeTabId: 'liquid_tanks',
    extraIdParams: ['tankId'],
    loading,
    hasRecord: (id) => tanks.some((t) => t.id === id),
    onRevealRecord: () => {
      const hadFilters = Boolean(searchTerm.trim() || statusFilter !== 'all');
      setSearchTerm('');
      setStatusFilter('all');
      if (hadFilters) {
        toast?.(isAr ? 'تم مسح الفلاتر لإظهار الخزان' : 'Filters cleared to show the target tank', 'info');
      }
    },
    onNotFound: (id) => {
      toast?.(isAr ? `الخزان (${id}) غير موجود` : `Tank (${id}) was not found`, 'warning');
    },
  });

  // Bidirectional URL hash sync (filters + every modal)
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith('#liquid_tanks')) return;
      const p = parseLiquidTanksHash();
      const todayIso = getTodayIso();
      setStatusFilter(p.status);
      setFromDate(p.from || todayIso);
      setToDate(p.to || todayIso);
      setIsFiltersOpen(p.filters);
      if (!p.modal) {
        pendingModalRestoreRef.current = null;
        setShowRegisterModal(false);
        setEditingTank(null);
        setShowConfigModal(false);
        setShowQAModal(null);
        setShowAuditModal(null);
        setShowHandoverModal(false);
        setShowRStockModal(false);
      } else {
        pendingModalRestoreRef.current = { modal: p.modal, tankId: p.tankId };
        setHashRestoreTick((n) => n + 1);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const pending = pendingModalRestoreRef.current;
    if (!pending) return;
    if (pending.modal === 'register') {
      setShowRegisterModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'config') {
      setConfigSerialInput(String(systemSerialConfig?.startingSerialNumber || 1));
      setConfigMItemsList(Array.isArray(systemSerialConfig?.mItemsOrder) ? systemSerialConfig.mItemsOrder : []);
      setConfigRecipeOrders(systemSerialConfig?.recipeOrders || {});
      setShowConfigModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'handover') {
      setShowHandoverModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (pending.modal === 'r_stock') {
      setShowRStockModal(true);
      pendingModalRestoreRef.current = null;
      return;
    }
    if (loading) return;
    const match = pending.tankId
      ? tanks.find((t) => t.id === pending.tankId || t.tankSerial === pending.tankId || t.lotNumber === pending.tankId)
      : null;
    if (match) {
      if (pending.modal === 'qa') {
        setShowQAModal(match);
      } else if (pending.modal === 'audit') {
        setShowAuditModal(match);
      } else if (pending.modal === 'edit') {
        setEditingTank(match);
        setShowRegisterModal(true);
      }
    }
    pendingModalRestoreRef.current = null;
  }, [loading, tanks, systemSerialConfig, hashRestoreTick]);

  useEffect(() => {
    if (pendingModalRestoreRef.current) return;
    const todayIso = getTodayIso();
    syncTabHashParams(['liquid_tanks'], 'production', (params) => {
      setOrDeleteParam(params, 'status', statusFilter, 'all');
      const isDefaultToday = fromDate === todayIso && toDate === todayIso;
      if (isDefaultToday) {
        params.delete('from');
        params.delete('to');
      } else {
        setOrDeleteParam(params, 'from', fromDate);
        setOrDeleteParam(params, 'to', toDate);
      }
      setOrDeleteParam(params, 'filters', isFiltersOpen);

      let modal = '';
      let tankId = '';
      if (showQAModal) {
        modal = 'qa';
        tankId = showQAModal.id || showQAModal.tankSerial || '';
      } else if (showAuditModal) {
        modal = 'audit';
        tankId = showAuditModal.id || showAuditModal.tankSerial || '';
      } else if (showRegisterModal && editingTank) {
        modal = 'edit';
        tankId = editingTank.id || editingTank.tankSerial || '';
      } else if (showRegisterModal) {
        modal = 'register';
      } else if (showConfigModal) {
        modal = 'config';
      } else if (showHandoverModal) {
        modal = 'handover';
      } else if (showRStockModal) {
        modal = 'r_stock';
      }
      setOrDeleteParam(params, 'modal', modal);
      setOrDeleteParam(params, 'tankId', tankId);
    });
  }, [
    statusFilter,
    fromDate,
    toDate,
    isFiltersOpen,
    showRegisterModal,
    editingTank,
    showConfigModal,
    showQAModal,
    showAuditModal,
    showHandoverModal,
    showRStockModal,
  ]);

  // Quick Date Preset Handler
  const handleSetDatePreset = (preset) => {
    const today = new Date();
    const todayIso = today.toISOString().split('T')[0];

    if (preset === 'today') {
      setFromDate(todayIso);
      setToDate(todayIso);
    } else if (preset === 'yesterday') {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      const yIso = y.toISOString().split('T')[0];
      setFromDate(yIso);
      setToDate(yIso);
    } else if (preset === 'last7') {
      const d7 = new Date(today);
      d7.setDate(d7.getDate() - 6);
      setFromDate(d7.toISOString().split('T')[0]);
      setToDate(todayIso);
    } else if (preset === 'thisMonth') {
      const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
      setFromDate(firstDay.toISOString().split('T')[0]);
      setToDate(todayIso);
    }
  };

  // Helper to extract date string from a tank record
  const getTankDateStr = (t) => {
    if (t.createdAt?.seconds) {
      return new Date(t.createdAt.seconds * 1000).toISOString().split('T')[0];
    }
    if (t.pumpStartedAt) {
      return t.pumpStartedAt.split('T')[0];
    }
    if (t.createdAt && typeof t.createdAt === 'string') {
      return t.createdAt.split('T')[0];
    }
    return '';
  };

  // Registration & Edit Form State
  const [selectedItemCode, setSelectedItemCode] = useState('');
  const [selectedPrepCode, setSelectedPrepCode] = useState('');
  const [quantityCount, setQuantityCount] = useState('1');
  const [tankNumber, setTankNumber] = useState('');
  const [tankImage, setTankImage] = useState('');

  // Live Second-by-Second Timer Ticker for Active Pumping Tanks
  const [currentTime, setCurrentTime] = useState(Date.now());
  useEffect(() => {
    const hasPumping = tanks.some((t) => t.pumpStatus === 'pumping');
    if (!hasPumping) return;
    const interval = setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [tanks]);

  // Helper to calculate exact elapsed net lifting seconds (excluding pause gaps)
  const getTankLiftingSeconds = (tank) => {
    if (tank.netDurationSec && tank.pumpStatus === 'completed') {
      return tank.netDurationSec;
    }

    const segments = tank.pumpSegments || [];
    let totalMs = 0;

    if (segments.length > 0) {
      segments.forEach((seg) => {
        if (seg.start && seg.end) {
          totalMs += Math.max(0, new Date(seg.end).getTime() - new Date(seg.start).getTime());
        } else if (seg.start && !seg.end && tank.pumpStatus === 'pumping') {
          totalMs += Math.max(0, currentTime - new Date(seg.start).getTime());
        }
      });
    } else if (tank.pumpStartedAt) {
      if (tank.pumpFinishedAt) {
        totalMs = Math.max(0, new Date(tank.pumpFinishedAt).getTime() - new Date(tank.pumpStartedAt).getTime());
      } else if (tank.pumpStatus === 'pumping') {
        totalMs += Math.max(0, currentTime - new Date(tank.pumpStartedAt).getTime());
      }
    }

    return Math.floor(totalMs / 1000);
  };

  // Format seconds to mm:ss or hh:mm:ss
  const formatDurationDisplay = (totalSec) => {
    if (!totalSec || totalSec <= 0) return '00:00';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  // Subscribe to Cloud Firestore Collections
  useEffect(() => {
    const unsubTanks = onSnapshot(collection(db, 'liquid_tanks'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (Number(b.tankNumber) || 0) - (Number(a.tankNumber) || 0));
      setTanks(list);
      setLoading(false);
    });

    const unsubItems = onSnapshot(collection(db, 'items'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      setItemsMaster(list);
    });

    const unsubRecipes = onSnapshot(collection(db, 'intermediate_recipes'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      setIntermediateRecipes(list);
    });

    const unsubWh = onSnapshot(collection(db, 'warehouses'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      setWarehouses(list);
    });

    const unsubGrns = onSnapshot(collection(db, 'goods_receipts'), (snap) => {
      setGoodsReceipts(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubTransfers = onSnapshot(collection(db, 'stock_transfers'), (snap) => {
      setTransfers(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubTransformations = onSnapshot(collection(db, 'production_transformations'), (snap) => {
      setTransformations(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubVessels = onSnapshot(collection(db, 'floor_liquid_vessels'), (snap) => {
      setFloorLiquidVessels(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubWorkOrders = onSnapshot(collection(db, 'work_orders'), (snap) => {
      setWorkOrders(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubStagedPallets = onSnapshot(collection(db, 'staged_floor_pallets'), (snap) => {
      setStagedFloorPallets(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubConfig = onSnapshot(doc(db, 'system_config', 'tanks_config'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setSystemSerialConfig({
          startingSerialNumber: Number(data.startingSerialNumber) || 1,
          mItemsOrder: Array.isArray(data.mItemsOrder) ? data.mItemsOrder : [],
          recipeOrders: data.recipeOrders && typeof data.recipeOrders === 'object' ? data.recipeOrders : {},
        });
      }
    });

    return () => {
      unsubTanks();
      unsubItems();
      unsubRecipes();
      unsubWh();
      unsubGrns();
      unsubTransfers();
      unsubTransformations();
      unsubVessels();
      unsubWorkOrders();
      unsubStagedPallets();
      unsubConfig();
    };
  }, []);

  // Filter M-Items strictly ordered by custom configured sequence
  const mItems = useMemo(() => {
    const list = itemsMaster.filter((item) => {
      const flagsArr = Array.isArray(item.flags) ? item.flags : (item.flags ? [item.flags] : []);
      return flagsArr.some((f) => String(f).toUpperCase().includes('M'));
    });

    const orderMap = {};
    (systemSerialConfig.mItemsOrder || []).forEach((code, idx) => {
      orderMap[code] = idx;
    });

    list.sort((a, b) => {
      const orderA = orderMap[a.code] !== undefined ? orderMap[a.code] : 9999;
      const orderB = orderMap[b.code] !== undefined ? orderMap[b.code] : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true });
    });

    return list;
  }, [itemsMaster, systemSerialConfig.mItemsOrder]);

  // Unified Helper: Retrieve sorted recipes for any M-item respecting configured order
  const getSortedRecipesForItem = (itemCode) => {
    if (!itemCode) return [];
    const list = intermediateRecipes.filter((r) => r.targetItemId === itemCode);
    const customOrder = systemSerialConfig.recipeOrders?.[itemCode] || [];

    const orderMap = {};
    customOrder.forEach((code, idx) => {
      orderMap[code] = idx;
    });

    list.sort((a, b) => {
      const orderA = orderMap[a.code] !== undefined ? orderMap[a.code] : (orderMap[a.prepCode] !== undefined ? orderMap[a.prepCode] : 9999);
      const orderB = orderMap[b.code] !== undefined ? orderMap[b.code] : (orderMap[b.prepCode] !== undefined ? orderMap[b.prepCode] : 9999);
      if (orderA !== orderB) return orderA - orderB;
      return (a.prepCode || a.code || '').localeCompare(b.prepCode || b.code || '', undefined, { numeric: true });
    });

    return list;
  };

  // Selected item's registered recipes derived directly from the unified ordering engine
  const selectedItemRecipes = useMemo(() => {
    return getSortedRecipesForItem(selectedItemCode);
  }, [selectedItemCode, intermediateRecipes, systemSerialConfig.recipeOrders]);

  // Helper: Match warehouse by ID, code, or name
  const matchWh = (val, target) => {
    if (!val || !target) return false;
    return val === target.id || val === target.code || val === target.nameAr || val === target.nameEn;
  };

  // Compiled Live Multi-Warehouse Stock Matrix (Central App-Wide Engine)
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

  // Non-utility R-Materials Stock Engine (Source WH vs Entire Company in Small & Large Units)
  const rItemsStockData = useMemo(() => {
    const nonUtilityRItems = itemsMaster.filter((item) => {
      if (item.isStocklessUtility) return false;
      const flagsArr = Array.isArray(item.flags) ? item.flags : (item.flags ? [item.flags] : []);
      return flagsArr.some((f) => String(f).toUpperCase().includes('R'));
    });

    const defaultSourceWhId = mItems[0]?.rawMaterialSourceWh || warehouses.find((w) => w.classification === 'raw_materials')?.id || warehouses[0]?.id || '';
    const sourceWhObj = warehouses.find((w) => matchWarehouse(defaultSourceWhId, w)) || {
      id: defaultSourceWhId,
      code: defaultSourceWhId,
      nameAr: isAr ? 'مخزن الخامات' : 'Raw Materials WH',
    };

    return nonUtilityRItems.map((item) => {
      const parentEntry = liveStockMatrix.parentMap[item.code];
      let sourceWhSmall = 0;
      const totalCompanySmall = Math.max(0, parentEntry?.totalQty || 0);

      if (parentEntry?.byWarehouse) {
        Object.entries(parentEntry.byWarehouse).forEach(([whId, qty]) => {
          if (matchWarehouse(whId, sourceWhObj)) {
            sourceWhSmall += Math.max(0, qty);
          }
        });
      }

      const ratio = Number(item.packagingRatio || item.variations?.[0]?.packagingRatio || 1);
      const sourceWhLarge = Number((sourceWhSmall / ratio).toFixed(2));
      const totalCompanyLarge = Number((totalCompanySmall / ratio).toFixed(2));

      return {
        code: item.code,
        nameAr: item.nameAr,
        shortName: item.shortName || item.nameAr,
        smallUnit: item.smallUnit || 'كجم',
        largeUnitName: item.largeUnitName || 'برميل/شيكارة',
        packagingRatio: ratio,
        sourceWhSmall,
        sourceWhLarge,
        totalCompanySmall,
        totalCompanyLarge,
        sourceWhName: sourceWhObj.nameAr || sourceWhObj.code,
      };
    });
  }, [itemsMaster, liveStockMatrix, mItems, warehouses, isAr]);

  // Verify Raw Materials Availability in Source WH strictly scaled to BOM multiplier
  const evaluateRecipeStockDeficit = (recipe, sourceWhId, multiplier = 1) => {
    if (!recipe || !Array.isArray(recipe.components)) return [];
    const deficits = [];
    const sourceWhObj = warehouses.find((w) => matchWarehouse(sourceWhId, w)) || { id: sourceWhId, code: sourceWhId };

    recipe.components.forEach((comp) => {
      const itemMasterDoc = itemsMaster.find((i) => i.code === comp.itemId);
      if (itemMasterDoc?.isStocklessUtility) return; // Skip utilities (e.g. municipal water)

      const requiredQty = Number(comp.standardQty || 0) * multiplier;
      let availableInSource = 0;

      if (comp.variantCode) {
        const varKey = `${comp.itemId}_${comp.variantCode}`;
        const varEntry = liveStockMatrix.varMap[varKey];
        if (varEntry?.byWarehouse) {
          Object.entries(varEntry.byWarehouse).forEach(([whId, qty]) => {
            if (matchWarehouse(whId, sourceWhObj)) {
              availableInSource += Math.max(0, qty);
            }
          });
        }
      } else {
        const parentEntry = liveStockMatrix.parentMap[comp.itemId];
        if (parentEntry?.byWarehouse) {
          Object.entries(parentEntry.byWarehouse).forEach(([whId, qty]) => {
            if (matchWarehouse(whId, sourceWhObj)) {
              availableInSource += Math.max(0, qty);
            }
          });
        }
      }

      if (availableInSource < requiredQty) {
        deficits.push({
          itemId: comp.itemId,
          nameAr: comp.materialNameAr || itemMasterDoc?.nameAr || comp.itemId,
          requiredQty,
          availableInSource,
          deficit: requiredQty - availableInSource,
          unit: comp.unit || itemMasterDoc?.smallUnit || 'كجم',
        });
      }
    });

    return deficits;
  };

  // Serial Tracking Engine: Calculate the next sequential serial number
  const nextRecommendedSerial = useMemo(() => {
    const existingNumbers = tanks
      .map((t) => Number(t.tankNumber))
      .filter((n) => !isNaN(n) && n > 0);

    const baseSeed = Number(systemSerialConfig.startingSerialNumber) || 1;
    if (existingNumbers.length === 0) return baseSeed;

    const maxExisting = Math.max(...existingNumbers);
    return Math.max(baseSeed, maxExisting + 1);
  }, [tanks, systemSerialConfig]);

  // Duplicate Check against all recorded tanks (excludes self if editing)
  const isDuplicateTank = useMemo(() => {
    if (!tankNumber.toString().trim()) return false;
    const targetNum = Number(normalizeArabicNumerals(tankNumber));
    return tanks.some((t) => Number(t.tankNumber) === targetNum && (!editingTank || t.id !== editingTank.id));
  }, [tanks, tankNumber, editingTank]);

  // Gap / Skipping Check
  const isSkippingSerial = useMemo(() => {
    if (editingTank || !tankNumber.toString().trim()) return false;
    const currentNum = Number(normalizeArabicNumerals(tankNumber));
    return currentNum > nextRecommendedSerial;
  }, [tankNumber, nextRecommendedSerial, editingTank]);

  // Active selected recipe resolution
  const activeRecipe = useMemo(() => {
    if (!selectedItemRecipes || selectedItemRecipes.length === 0) return null;
    return selectedItemRecipes.find((r) => r.prepCode === selectedPrepCode) || selectedItemRecipes[0] || null;
  }, [selectedItemRecipes, selectedPrepCode]);

  // Dynamic feature toggles derived directly from the selected recipe
  const requiresTankSerial = activeRecipe ? activeRecipe.needsTankSerial !== false : true;
  const requiresQA = activeRecipe ? activeRecipe.needsQA !== false : true;

  // Open Registration Modal with First Configured M-Item, First Configured Recipe & Next Serial Seed
  const handleOpenRegister = () => {
    setEditingTank(null);
    const defaultItem = mItems[0];
    const defaultItemCode = defaultItem?.code || '';
    setSelectedItemCode(defaultItemCode);

    const sortedRecipes = getSortedRecipesForItem(defaultItemCode);
    const firstValidPrep = sortedRecipes.find((r) => r.prepCode && r.prepCode.trim())?.prepCode || '';
    setSelectedPrepCode(firstValidPrep);

    setQuantityCount('1');
    setTankNumber(String(nextRecommendedSerial));
    setTankImage('');
    setShowRegisterModal(true);
  };

  // Open Edit Modal for Existing Tank
  const handleOpenEdit = (tank) => {
    setEditingTank(tank);
    setSelectedItemCode(tank.itemCode);
    setSelectedPrepCode(tank.prepCode || '');
    setQuantityCount(String(tank.quantityCount || 1));
    setTankNumber(tank.tankNumber ? String(tank.tankNumber) : '');
    setTankImage(tank.imageFile || '');
    setShowRegisterModal(true);
  };

  // Open Full Configurator Modal (Serial, M-Items Order & Preparation Methods Order)
  const handleOpenConfigModal = () => {
    setConfigSerialInput(String(systemSerialConfig.startingSerialNumber || 1));
    const currentMList = [...mItems];
    setConfigMItemsList(currentMList);

    // Build fully populated recipe orders map for every M-item
    const initialRecipeOrders = {};
    currentMList.forEach((item) => {
      const sortedRecs = getSortedRecipesForItem(item.code);
      initialRecipeOrders[item.code] = sortedRecs.map((r) => r.code);
    });

    setConfigRecipeOrders(initialRecipeOrders);
    setConfigSelectedMItemCode(currentMList[0]?.code || '');
    setShowConfigModal(true);
  };

  // Reordering helper for M-items
  const handleMoveMItem = (index, delta) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= configMItemsList.length) return;
    const updated = [...configMItemsList];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIndex, 0, moved);
    setConfigMItemsList(updated);
  };

  // Reordering helper for Recipes per M-item (guarantees non-empty active list)
  const handleMoveRecipe = (itemCode, recipeIndex, delta) => {
    const allItemRecipes = intermediateRecipes.filter((r) => r.targetItemId === itemCode);
    const existingOrder = configRecipeOrders[itemCode] || [];
    
    // Resolve full list of recipe codes in current order
    const orderedCodes = [];
    existingOrder.forEach((c) => {
      if (allItemRecipes.some((r) => r.code === c)) orderedCodes.push(c);
    });
    allItemRecipes.forEach((r) => {
      if (!orderedCodes.includes(r.code)) orderedCodes.push(r.code);
    });

    const targetIndex = recipeIndex + delta;
    if (targetIndex < 0 || targetIndex >= orderedCodes.length) return;

    const updated = [...orderedCodes];
    const [moved] = updated.splice(recipeIndex, 1);
    updated.splice(targetIndex, 0, moved);

    setConfigRecipeOrders((prev) => ({
      ...prev,
      [itemCode]: updated,
    }));
  };

  // Save Comprehensive Configuration
  const handleSaveSerialConfig = async (e) => {
    e.preventDefault();
    if (!canConfigureSerial) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية ضبط السيريال وترتيب الخامات.' : 'Permission denied.', variant: 'error' });
      return;
    }

    const cleanNum = Math.max(1, Number(normalizeArabicNumerals(configSerialInput)) || 1);
    const mItemsOrderCodes = configMItemsList.map((item) => item.code);

    setIsSaving(true);
    try {
      await setDoc(
        doc(db, 'system_config', 'tanks_config'),
        {
          startingSerialNumber: cleanNum,
          mItemsOrder: mItemsOrderCodes,
          recipeOrders: configRecipeOrders,
          configuredBy: currentUserName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setShowConfigModal(false);
    } catch (err) {
      console.error('Error saving tanks configuration:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ الإعدادات.' : 'Error saving settings.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Submit Tank Registration / Edit with Strict Intermediate BOM Scaling & Structured LOTs
  const handleSaveTank = async (e) => {
    e?.preventDefault();
    const targetItem = mItems.find((i) => i.code === selectedItemCode);
    const selectedRecipe = activeRecipe || selectedItemRecipes[0] || intermediateRecipes.find((r) => r.targetItemId === selectedItemCode) || null;
    const isTankSerialized = selectedRecipe ? selectedRecipe.needsTankSerial !== false : true;
    const isQARequired = selectedRecipe ? selectedRecipe.needsQA !== false : true;
    const cleanTankNum = isTankSerialized ? Number(normalizeArabicNumerals(tankNumber)) : null;

    if (!selectedItemCode) {
      showAlert({ message: isAr ? 'يرجى اختيار نوع الخامة.' : 'Please select material.', variant: 'warning' });
      return;
    }

    if (isTankSerialized) {
      if (!cleanTankNum || isNaN(cleanTankNum)) {
        showAlert({ message: isAr ? 'يرجى إدخال رقم تانك صحيح.' : 'Please enter valid tank number.', variant: 'warning' });
        return;
      }
      if (isDuplicateTank) {
        showAlert({ message: isAr ? 'هذا التانك مسجل مسبقاً (سيريال مكرر).' : 'This tank serial is already recorded.', variant: 'warning' });
        return;
      }
      if (!editingTank && isSkippingSerial) {
        const proceed = await showConfirm({ message: isAr
            ? `تنبيه تخطي السيريال:\nالسيريال المتوقع التالي هو (#${nextRecommendedSerial}) بينما أدخلت (#${cleanTankNum}).\n\nهل ترغب في المتابعة بهذا الرقم وتخطي التسلسل؟`
            : `Serial gap: Expected #${nextRecommendedSerial}, but entered #${cleanTankNum}. Proceed?`, variant: 'warning' });
        if (!proceed) return;
      }
      if (!tankImage) {
        showAlert({ message: isAr ? 'يرجى التقاط أو رفع صورة التانك (حقل إلزامي).' : 'Tank image is required.', variant: 'warning' });
        return;
      }
    }

    const sourceWhId = targetItem?.rawMaterialSourceWh || warehouses.find((w) => w.classification === 'raw_materials')?.id || warehouses[0]?.id || '';
    const cleanQty = isTankSerialized ? 1 : (Number(normalizeArabicNumerals(quantityCount)) || 1);

    // Gate: Check Raw Materials availability in Source Warehouse scaled by cleanQty
    if (!editingTank && selectedRecipe) {
      const deficits = evaluateRecipeStockDeficit(selectedRecipe, sourceWhId, cleanQty);
      if (deficits.length > 0) {
        const deficitSummary = deficits
          .map((d) => `• ${d.nameAr} [${d.itemId}]: المطلوب (${d.requiredQty.toLocaleString()} ${d.unit}) | المتاح بمخزن الصرف (${d.availableInSource.toLocaleString()} ${d.unit}) [عجز: -${d.deficit.toLocaleString()} ${d.unit}]`)
          .join('\n');
        showAlert({ message: isAr
            ? `🚫 لا يمكن تسجيل التانك لنقص خامات التحضير في مخزن الصرف:\n\n${deficitSummary}\n\nيرجى تحويل الخامات الناقصة لمخزن التحضير أولاً.`
            : `Insufficient raw materials in source warehouse:\n\n${deficitSummary}`, variant: 'error' });
        return;
      }
    }

    setIsSaving(true);
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      const todayStr = nowIso.split('T')[0];
      const todayCompact = todayStr.replace(/-/g, '');
      const timeSeed = Date.now();

      // Robust LOT ID & Short Display Tag Generation
      const tankDocId = editingTank?.id || (isTankSerialized ? `TANK-${timeSeed}-${cleanTankNum}` : `BATCH-${timeSeed}`);
      const tankLotNumber = isTankSerialized
        ? `TANK-${cleanTankNum}`
        : `LOT-${todayCompact}-${selectedItemCode}-${String(timeSeed).slice(-4)}`;
      const shortDisplayId = isTankSerialized ? `#${cleanTankNum}` : `تشغيلة #${String(timeSeed).slice(-4)}`;

      // Strict BOM Calculation
      const standardBatchYield = Number(selectedRecipe?.batchYieldQty) || 200;
      const totalTransformedYield = standardBatchYield * cleanQty;
      const yieldUnit = selectedRecipe?.yieldUnit || targetItem?.smallUnit || 'لتر';
      const selectedVariantSuffix = selectedRecipe?.targetVariantSuffix || (targetItem?.variations?.[0]?.suffix || 'A');
      const selectedVariantCode = `${selectedItemCode}-${selectedVariantSuffix}`;
      const transformationDocId = editingTank?.transformationDocId || `TRANS-${tankDocId}`;

      const auditEntry = editingTank
        ? {
            action: 'edited',
            actionLabelAr: 'تعديل بيانات التشغيلة',
            actionLabelEn: 'Batch Details Edited',
            user: currentUserName,
            timestamp: nowIso,
            summary: isAr ? 'تم تعديل بيانات ومواصفات أو صورة التشغيلة' : 'Batch details updated',
          }
        : {
            action: 'registered',
            actionLabelAr: isTankSerialized ? 'تسجيل التانك واستهلاك خامات التحضير' : 'تسجيل تشغيلة خامة وسيطة',
            actionLabelEn: isTankSerialized ? 'Tank Registered & R-Materials Consumed' : 'Batch Registered',
            user: currentUserName,
            timestamp: nowIso,
            summary: isTankSerialized
              ? (isAr ? `تم تسجيل التانك (#${cleanTankNum}) وتوليد اللوط (${tankLotNumber}) بحجم (${totalTransformedYield.toLocaleString()} ${yieldUnit})` : `Tank #${cleanTankNum} registered (${totalTransformedYield} ${yieldUnit})`)
              : (isAr ? `تم تسجيل عدد (${cleanQty}) تشغيلة بإجمالي (${totalTransformedYield.toLocaleString()} ${yieldUnit}) باللوط (${tankLotNumber})` : `Batch of (${cleanQty}) registered (${totalTransformedYield} ${yieldUnit})`),
          };

      const existingAudit = Array.isArray(editingTank?.auditTrail) ? editingTank.auditTrail : [];

      // Resolve Contributing Raw Materials (R-Materials) LOTs from live stock matrix
      const sourceWhObj = warehouses.find((w) => matchWarehouse(sourceWhId, w)) || { id: sourceWhId, code: sourceWhId };
      const resolvedRMaterialLots = (selectedRecipe?.components || [])
        .filter((c) => !itemsMaster.find((itm) => itm.code === c.itemId)?.isStocklessUtility)
        .map((c) => {
          const itmDoc = itemsMaster.find((itm) => itm.code === c.itemId);
          const scaledStdQty = Number(c.standardQty || 0) * cleanQty;
          const resolvedVarCode = c.variantCode || itmDoc?.variations?.[0]?.variantCode || `${c.itemId}-A`;

          // Find active lots for this raw material in the source warehouse (or all warehouses if none found)
          const allMatchingLots = Object.values(liveStockMatrix?.lotMap || {}).filter(
            (l) => l.itemId === c.itemId && l.availableQty > 0
          );
          const whLots = allMatchingLots.filter((l) => matchWarehouse(l.warehouseId, sourceWhObj));
          const candidateLots = whLots.length > 0 ? whLots : allMatchingLots;
          candidateLots.sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''));

          const matchedLotNumber = candidateLots[0]?.lotNumber || (editingTank?.rMaterialLots?.find(r => r.itemId === c.itemId)?.lotNumber || 'LOT-R-RAW');
          const rUnitCost = resolveItemOrLotCost({
            itemId: c.itemId,
            variantCode: resolvedVarCode,
            lotNumber: matchedLotNumber,
            warehouseId: sourceWhId,
            liveStockMatrix,
            itemsMaster,
            goodsReceipts,
            intermediateRecipes,
          });
          const rTotalCost = Number((scaledStdQty * rUnitCost).toFixed(2));

          return {
            itemId: c.itemId,
            variantCode: resolvedVarCode,
            nameAr: c.materialNameAr || itmDoc?.nameAr || c.itemId,
            nameEn: itmDoc?.nameEn || '',
            lotNumber: matchedLotNumber,
            qtySmallUnits: scaledStdQty,
            smallUnit: c.unit || itmDoc?.smallUnit || 'كجم',
            warehouseId: sourceWhId,
            unitCost: rUnitCost,
            unitPrice: rUnitCost,
            totalCost: rTotalCost,
          };
        });

      const totalRawCost = Number(resolvedRMaterialLots.reduce((sum, r) => sum + (r.totalCost || 0), 0).toFixed(2));
      const tankUnitCost = totalTransformedYield > 0 ? Number((totalRawCost / totalTransformedYield).toFixed(4)) : 0;

      const payload = {
        id: tankDocId,
        tankNumber: cleanTankNum,
        lotNumber: tankLotNumber,
        shortLotNumber: shortDisplayId,
        itemCode: selectedItemCode,
        variantCode: selectedVariantCode,
        variantSuffix: selectedVariantSuffix,
        itemNameAr: targetItem?.nameAr || selectedItemCode,
        shortName: targetItem?.shortName || targetItem?.nameAr || selectedItemCode,
        prepCode: selectedRecipe?.prepCode || null,
        needsQA: isQARequired,
        needsTankSerial: isTankSerialized,
        quantityCount: cleanQty,
        batchYieldQty: totalTransformedYield,
        singleBatchYieldQty: standardBatchYield,
        yieldUnit: yieldUnit,
        recipeId: selectedRecipe?.code || null,
        recipeName: selectedRecipe?.nameAr || null,
        sourceWarehouse: sourceWhId,
        transformationDocId: transformationDocId,
        imageFile: tankImage || '',
        qaStatus: editingTank ? editingTank.qaStatus : (!isQARequired ? 'bypassed' : 'pending'),
        qaData: editingTank?.qaData || null,
        pumpStatus: editingTank?.pumpStatus || 'idle',
        totalCost: (editingTank && Number(editingTank.totalCost) > 0 && Number(editingTank.unitCost) !== 5) ? editingTank.totalCost : totalRawCost,
        unitCost: (editingTank && Number(editingTank.unitCost) > 0 && Number(editingTank.unitCost) !== 5) ? editingTank.unitCost : tankUnitCost,
        rMaterialLots: (editingTank?.rMaterialLots && editingTank.rMaterialLots.length > 0)
          ? editingTank.rMaterialLots
          : resolvedRMaterialLots,
        registeredBy: editingTank?.registeredBy || currentUserName,
        createdById: editingTank?.createdById || currentUser?.id || 'unknown',
        auditTrail: [auditEntry, ...existingAudit],
        updatedAt: serverTimestamp(),
      };

      if (!editingTank) {
        payload.createdAt = serverTimestamp();
      }

      // 1. Build optional transformation payload (decoupled from goods_receipts)
      let transformationPayload = null;
      if (!editingTank && selectedRecipe) {
        const consumedLines = resolvedRMaterialLots.map((r) => {
          const itmDoc = itemsMaster.find((itm) => itm.code === r.itemId);
          const ratio = Number(itmDoc?.packagingRatio || 1);
          return {
            itemId: r.itemId,
            variantCode: r.variantCode,
            code: r.variantCode,
            nameAr: r.nameAr,
            nameEn: r.nameEn,
            smallUnit: r.smallUnit,
            largeUnitName: itmDoc?.largeUnitName || 'شيكارة',
            packagingRatio: ratio,
            qtySmallUnits: r.qtySmallUnits,
            qtyLargeUnits: Number((r.qtySmallUnits / ratio).toFixed(2)),
            warehouseId: sourceWhId,
            lotNumber: r.lotNumber,
            unitCost: r.unitCost,
            unitPrice: r.unitPrice,
            totalCost: r.totalCost,
          };
        });

        transformationPayload = {
          id: transformationDocId,
          tankId: tankDocId,
          tankNumber: cleanTankNum,
          lotNumber: tankLotNumber,
          date: todayStr,
          warehouseId: sourceWhId,
          itemCode: selectedItemCode,
          variantCode: selectedVariantCode,
          itemNameAr: targetItem?.nameAr || selectedItemCode,
          itemNameEn: targetItem?.nameEn || targetItem?.nameAr || '',
          specs: selectedRecipe.nameAr || '',
          producedQty: totalTransformedYield,
          yieldUnit: yieldUnit,
          totalCost: totalRawCost,
          unitCost: tankUnitCost,
          unitPrice: tankUnitCost,
          consumedComponents: consumedLines,
          rMaterialLots: resolvedRMaterialLots,
          status: 'completed',
          registeredBy: currentUserName,
        };
      }

      const { createdAt: _ct, updatedAt: _ut, ...serializableTank } = payload;
      const saveTankFn = httpsCallable(functions, 'inventorySaveLiquidTankBatch');
      await saveTankFn({
        tankDocId,
        isEditing: Boolean(editingTank),
        tankPayload: serializableTank,
        transformationDocId: transformationPayload ? transformationDocId : null,
        transformationPayload,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      if (payload.qaStatus === 'pending') {
        await createActionRequired({
          actionType: 'liquid_tank_qa',
          docId: tankDocId,
          docNumber: cleanTankNum,
          title: `مطلوب فحص ومطابقة جودة تانك: ${cleanTankNum}`,
          titleEn: `QA Inspection Required for Tank: ${cleanTankNum}`,
          message: `تم تحضير تانك (${selectedRecipe?.nameAr || 'خلطة سوائل'}) - حجم التشغيلة: ${cleanQty} ${yieldUnit || 'لتر'} بانتظار فحص المختبر`,
          messageEn: `Tank prepared; awaiting lab inspection & QA verdict`,
          targetTab: 'liquid_tanks',
          targetModule: 'production',
          highlightId: tankDocId,
          createdBy: currentUser?.id || 'system',
          createdByName: currentUserName,
          targetRoles: ['general_admin', 'quality_control', 'qa_specialist', 'lab_technician']
        });
      }

      setShowRegisterModal(false);
    } catch (err) {
      console.error('Error saving tank:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ التانك.' : 'Error saving tank.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // QA Analysis Submission (Auto-Approved on Save)
  const handleSaveQA = async (e) => {
    e.preventDefault();
    if (!showQAModal) return;

    const cleanConc = normalizeArabicNumerals(qaFormData.concentration);
    if (!cleanConc || isNaN(Number(cleanConc)) || Number(cleanConc) <= 0) {
      showAlert({ message: isAr ? 'يرجى إدخال نسبة تركيز صحيحة (حقل إلزامي).' : 'Please enter valid concentration % (Required).', variant: 'warning' });
      return;
    }

    if (!qaFormData.labImage) {
      showAlert({ message: isAr ? 'يرجى التقاط أو إرفاق صورة فحص المعمل (حقل إلزامي).' : 'Lab test photo is required.', variant: 'warning' });
      return;
    }

    let cleanOxidation = null;
    if (qaFormData.oxidation !== '' && qaFormData.oxidation !== null && qaFormData.oxidation !== undefined) {
      const oxNum = Number(normalizeArabicNumerals(qaFormData.oxidation));
      if (isNaN(oxNum) || oxNum < 500 || oxNum > 1500) {
        showAlert({ message: isAr ? 'درجة الأكسدة يجب أن تكون رقماً بين 500 و 1500.' : 'Oxidation value must be between 500 and 1500.', variant: 'warning' });
        return;
      }
      cleanOxidation = oxNum;
    }

    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();

      const auditEntry = {
        action: 'qa_submitted',
        actionLabelAr: 'اعتماد فحص الجودة (مطابق)',
        actionLabelEn: 'QA Approved',
        user: currentUserName,
        timestamp: nowIso,
        summary: isAr 
          ? `نسبة التركيز: ${cleanConc}%${cleanOxidation ? ` • الأكسدة: ${cleanOxidation}` : ''} • تم الاعتماد بنجاح`
          : `Concentration: ${cleanConc}%${cleanOxidation ? ` • Oxidation: ${cleanOxidation}` : ''} • Verified and approved`,
      };

      const approveQaFn = httpsCallable(functions, 'inventoryApproveLiquidTankQa');
      await approveQaFn({
        tankId: showQAModal.id,
        qaData: {
          concentration: Number(cleanConc),
          oxidation: cleanOxidation,
          labImage: qaFormData.labImage,
          notes: (qaFormData.notes || '').trim(),
          analyzedBy: currentUserName,
          analyzedAt: nowIso,
        },
        auditEntry,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      // Complete QA Action Required
      await completeActionRequired({
        actionType: 'liquid_tank_qa',
        docId: showQAModal.id,
        completedBy: currentUser?.id,
        completedByName: currentUserName,
        resolutionNote: `تم اعتماد فحص الجودة بنجاح (التركيز: ${cleanConc}%)`
      });

      // Notify Tank Creator
      const creatorId = showQAModal.createdById || showQAModal.registeredById;
      if (creatorId && creatorId !== currentUser?.id) {
        await createNotification({
          type: 'success',
          title: `تم اعتماد جودة التانك: ${showQAModal.tankNumber || showQAModal.id}`,
          titleEn: `Tank QA Approved: ${showQAModal.tankNumber || showQAModal.id}`,
          message: `قام مسؤول الجودة (${currentUserName}) باعتماد نتائج المختبر ومطابقة التانك بنجاح.`,
          messageEn: `(${currentUserName}) approved QA lab inspection for tank.`,
          targetUserId: creatorId,
          targetTab: 'liquid_tanks',
          targetModule: 'production',
          highlightId: showQAModal.id,
          createdBy: currentUser?.id,
          createdByName: currentUserName
        });
      }

      setShowQAModal(null);
    } catch (err) {
      console.error('Error saving QA analysis:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Lifting / Pumping Lifecycle with Net Duration Tracking (Excluding Pauses)
  const handlePumpAction = async (tank, actionType) => {
    if (tank.needsQA && tank.qaStatus !== 'passed' && tank.qaStatus !== 'bypassed') {
      showAlert({ message: isAr ? 'لا يمكن تشغيل طلمبة الرفع قبل اعتماد فحص الجودة (QA) بنجاح.' : 'Cannot pump before QA verification.', variant: 'error' });
      return;
    }

    const nowIso = new Date().toISOString();
    let newPumpStatus = tank.pumpStatus;
    let newStatus = tank.status || 'active';
    let auditAction = '';
    let auditLabelAr = '';
    let auditSummary = '';

    const segments = Array.isArray(tank.pumpSegments) ? [...tank.pumpSegments] : [];
    let calculatedNetSec = tank.netDurationSec || 0;

    if (actionType === 'start') {
      newPumpStatus = 'pumping';
      segments.push({ start: nowIso, end: null });
      auditAction = 'pump_started';
      auditLabelAr = 'بدء تشغيل طلمبة الرفع';
      auditSummary = isAr ? 'بدء تشغيل الطلمبة ورفع الخامة لصالة الإنتاج' : 'Lifting pump started';
    } else if (actionType === 'pause') {
      newPumpStatus = 'paused';
      if (segments.length > 0 && !segments[segments.length - 1].end) {
        segments[segments.length - 1].end = nowIso;
      }
      auditAction = 'pump_paused';
      auditLabelAr = 'إيقاف مؤقت للرفع';
      auditSummary = isAr ? 'تم إيقاف طلمبة الرفع مؤقتاً' : 'Lifting pump paused';
    } else if (actionType === 'resume') {
      newPumpStatus = 'pumping';
      segments.push({ start: nowIso, end: null });
      auditAction = 'pump_resumed';
      auditLabelAr = 'استئناف الرفع';
      auditSummary = isAr ? 'تم استئناف تشغيل طلمبة الرفع' : 'Lifting pump resumed';
    } else if (actionType === 'finish') {
      newPumpStatus = 'completed';
      newStatus = 'completed';

      if (segments.length > 0 && !segments[segments.length - 1].end) {
        segments[segments.length - 1].end = nowIso;
      }

      // Compute final accurate net duration across all active segments
      let totalMs = 0;
      segments.forEach((seg) => {
        if (seg.start && seg.end) {
          totalMs += Math.max(0, new Date(seg.end).getTime() - new Date(seg.start).getTime());
        }
      });
      calculatedNetSec = Math.floor(totalMs / 1000);

      auditAction = 'pump_finished';
      auditLabelAr = 'إنهاء الرفع واكتمال التفريغ';
      auditSummary = isAr 
        ? `تم اكتمال الرفع في مدة صافية قدرها (${formatDurationDisplay(calculatedNetSec)})`
        : `Lifting completed in net duration of (${formatDurationDisplay(calculatedNetSec)})`;
    }

    const auditEntry = {
      action: auditAction,
      actionLabelAr: auditLabelAr,
      actionLabelEn: auditAction,
      user: currentUserName,
      timestamp: nowIso,
      summary: auditSummary,
    };

    const existingAudit = Array.isArray(tank.auditTrail) ? tank.auditTrail : [];

    setIsSaving(true);
    try {
      const tankPatch = {
        pumpStatus: newPumpStatus,
        status: newStatus,
        pumpSegments: segments,
        netDurationSec: calculatedNetSec,
        pumpStartedAt: tank.pumpStartedAt || (actionType === 'start' ? nowIso : null),
        pumpFinishedAt: actionType === 'finish' ? nowIso : null,
      };

      let pipeTransferId = null;
      let pipeTransferPayload = null;
      let vesselTopUpEntry = null;
      let vesselDefaults = null;

      if (actionType === 'finish') {
        const factoryWhObj = getFactoryFloorWarehouse(warehouses);
        const factoryWhId = factoryWhObj?.id || factoryWhObj?.code || '';
        pipeTransferId = `TRN-PIPE-${tank.id}`;
        const tankLot = tank.lotNumber || (tank.tankNumber ? `TANK-${tank.tankNumber}` : `LOT-${tank.id}`);
        const transferQty = Number(tank.batchYieldQty) || 200;
        const transferLargeQty = Number(tank.quantityCount) || 1;
        const tankCostPerLiter = (Number(tank.unitCost) > 0 && Number(tank.unitCost) !== 5)
          ? Number(tank.unitCost)
          : resolveItemOrLotCost({
              lotNumber: tankLot,
              itemId: tank.itemCode,
              variantCode: tank.variantCode,
              tanks: [tank, ...tanks],
              transformations,
              goodsReceipts,
              itemsMaster,
              liveStockMatrix,
              intermediateRecipes,
            });
        const transferTotalCost = Number((transferQty * tankCostPerLiter).toFixed(2));

        pipeTransferPayload = {
          id: pipeTransferId,
          sourceWarehouse: tank.sourceWarehouse,
          targetWarehouse: factoryWhId,
          transferDate: nowIso.split('T')[0],
          isCustomDate: false,
          isPipelineTransfer: true,
          productionOrderRef: tank.tankNumber ? `TANK-#${tank.tankNumber}` : (tank.shortLotNumber || `BATCH-${tankLot}`),
          notes: isAr
            ? `إذن ضخ ورفع خامة وسيطة عبر خط الأنابيب للتانك (${tank.tankNumber ? `#${tank.tankNumber}` : tank.shortLotNumber || tankLot}) لصالة الإنتاج (${factoryWhObj?.nameAr || 'صالة الإنتاج'})`
            : `Pipeline liquid transfer for Tank (${tank.tankNumber ? `#${tank.tankNumber}` : tank.shortLotNumber || tankLot}) to Factory Floor`,
          lines: [
            {
              itemId: tank.itemCode,
              variantCode: tank.variantCode || (tank.prepCode ? `${tank.itemCode}-${tank.prepCode}` : tank.itemCode),
              code: tank.variantCode || (tank.prepCode ? `${tank.itemCode}-${tank.prepCode}` : tank.itemCode),
              nameAr: tank.itemNameAr,
              nameEn: tank.shortName || tank.itemNameAr,
              specs: tank.recipeName || '',
              smallUnit: tank.yieldUnit || 'لتر',
              largeUnitName: 'تانك',
              packagingRatio: transferLargeQty > 0 ? (transferQty / transferLargeQty) : transferQty,
              qtySmallUnits: transferQty,
              qtyLargeUnits: transferLargeQty,
              lotNumber: tankLot,
              unitPrice: tankCostPerLiter,
              totalPrice: transferTotalCost,
              currency: 'EGP',
              receivedDate: nowIso.split('T')[0],
            }
          ],
          status: 'completed',
          issuedBy: currentUserName,
          issuedById: currentUser?.id || currentUser?.uid || '',
          verifiedBy: currentUserName,
          verifiedAt: nowIso,
          auditTrail: [
            {
              version: '1.0',
              action: 'pipe_transfer_completed',
              status: 'completed',
              performedBy: currentUserName,
              timestamp: nowIso,
              noteAr: `تم إكمال الرفع ونقل رصيد (${transferQty.toLocaleString()} ${tank.yieldUnit || 'لتر'}) لصالة الإنتاج آلياً`,
              noteEn: `Auto-transferred ${transferQty} ${tank.yieldUnit} to floor`,
            }
          ],
        };

        const isWhite = (tank.itemNameAr || '').includes('أبيض') || (tank.itemCode || '').includes('301');
        const isApple = (tank.itemNameAr || '').includes('تفاح');
        const tankNum = tank.tankNumber || (tank.shortLotNumber ? tank.shortLotNumber.replace('#', '') : (tank.lotNumber || tank.id));

        vesselDefaults = {
          materialNameAr: tank.itemNameAr,
          materialNameEn: tank.shortName || tank.itemNameAr,
          vesselType: isWhite ? 'interconnected' : 'single',
          vesselCount: isWhite ? 2 : 1,
          capacityPerVessel: isWhite ? 3000 : (isApple ? 2000 : 3000),
        };
        vesselTopUpEntry = {
          tankId: tank.id,
          tankNumber: tankNum,
          lotNumber: tankLot,
          initialVolume: transferQty,
          remainingVolume: transferQty,
          unitCost: tankCostPerLiter,
          totalCost: transferTotalCost,
          qaAcidity: Number(tank.qaData?.acidity || tank.qaData?.concentration) || 5.0,
          pumpFinishedAt: nowIso,
          pumpedBy: currentUserName,
          rMaterialLots: Array.isArray(tank.rMaterialLots) ? tank.rMaterialLots : [],
          status: 'active',
        };
      }

      const pumpTankFn = httpsCallable(functions, 'inventoryMutateLiquidTankPump');
      await pumpTankFn({
        tankId: tank.id,
        actionType,
        tankPatch,
        auditEntry,
        pipeTransferId,
        pipeTransferPayload,
        vesselMaterialCode: actionType === 'finish' ? tank.itemCode : null,
        vesselTopUpEntry,
        vesselDefaults,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
    } catch (err) {
      console.error('Error updating pump state:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Submit Shift Handover (تسليم الوردية ومطابقة ملصق السيريال)
  const handleSaveShiftHandover = async (e) => {
    e.preventDefault();
    const cleanSerial = Number(normalizeArabicNumerals(handoverData.enteredSerial));

    if (!cleanSerial || isNaN(cleanSerial)) {
      showAlert({ message: isAr ? 'يرجى إدخال رقم السيريال الموجود على الملصق.' : 'Please enter sticker serial number.', variant: 'warning' });
      return;
    }
    if (!handoverData.labelImage) {
      showAlert({ message: isAr ? 'يرجى التقاط صورة ملصق السيريال التالي.' : 'Please capture label image.', variant: 'warning' });
      return;
    }

    const isAligned = cleanSerial === nextRecommendedSerial;
    const nowIso = new Date().toISOString();
    const handoverId = `SH-${Date.now()}-${cleanSerial}`;

    setIsSaving(true);
    try {
      const logHandoverFn = httpsCallable(functions, 'inventoryLogShiftHandover');
      await logHandoverFn({
        handoverId,
        payload: {
          id: handoverId,
          enteredSerial: cleanSerial,
          expectedSerial: nextRecommendedSerial,
          isAligned,
          labelImage: handoverData.labelImage,
          notes: (handoverData.notes || '').trim(),
          handedOverBy: currentUserName,
          timestamp: nowIso,
        },
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      setShowHandoverModal(false);
      setHandoverData({ labelImage: '', enteredSerial: '', notes: '' });

      showAlert({ message: isAligned
          ? (isAr ? 'تم تسليم الوردية وتأكيد مطابقة ملصق السيريال بنجاح.' : 'Shift handed over with verified serial sticker.')
          : (isAr ? `تم توثيق تسليم الوردية مع وجود عدم تطابق (المدخل: #${cleanSerial} | المتوقع: #${nextRecommendedSerial}).` : 'Shift handed over with recorded discrepancy.'), variant: 'success' });
    } catch (err) {
      console.error('Error logging shift handover:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء توثيق تسليم الوردية.' : 'Error documenting handover.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // --- GENERAL ADMIN INTERLINKED TANK REVERSAL & INTEGRITY FRAMEWORK (Phase 2) ---
  const checkTankDownstreamDependencies = (tank) => {
    if (!tank) return { hasBlockers: false, blockers: [] };
    const blockers = [];
    const tId = String(tank.id || '').trim();
    const tNum = String(tank.tankNumber || '').replace('#', '').trim();
    const tLot = String(tank.lotNumber || '').trim();

    // 1. Check floor_liquid_vessels for consumed records by pallets
    let matchedVessel = null;
    let tankEntryInVessel = null;

    for (const v of floorLiquidVessels) {
      const allTanks = [
        ...(Array.isArray(v.activeTanks) ? v.activeTanks : []),
        ...(Array.isArray(v.historyTanks) ? v.historyTanks : []),
      ];

      const found = allTanks.find((t) => {
        const numMatch = tNum && String(t.tankNumber || '').replace('#', '').trim() === tNum;
        const idMatch = tId && String(t.tankId || t.id || '').trim() === tId;
        const lotMatch = tLot && String(t.lotNumber || '').trim() === tLot;
        return numMatch || idMatch || lotMatch;
      });

      if (found) {
        matchedVessel = v;
        tankEntryInVessel = found;

        // Check consumedByPallets
        if (Array.isArray(found.consumedByPallets)) {
          found.consumedByPallets.forEach((cp) => {
            const consumedLiters = Number(cp.consumedLiters || 0);
            if (consumedLiters > 0) {
              const oNum = String(cp.orderNumber || cp.workOrderId || '').trim();
              const pNum = cp.palletNumber !== undefined ? cp.palletNumber : '';
              const pId = cp.palletId || '';

              // Verify if pallet is not reversed in workOrders
              const linkedOrder = workOrders.find((w) => String(w.orderNumber) === oNum || w.id === cp.workOrderId);
              const linkedPallet = linkedOrder?.pallets?.find((p) => p.palletId === pId || Number(p.palletNumber) === Number(pNum));

              if (!linkedPallet || (linkedPallet.status !== 'reversed' && linkedPallet.stagingStatus !== 'reversed')) {
                blockers.push({
                  type: 'pallet_consumption',
                  orderNumber: oNum,
                  workOrderId: cp.workOrderId || linkedOrder?.id || oNum,
                  palletNumber: pNum,
                  palletId: pId,
                  consumedLiters,
                  timestamp: cp.timestamp || '',
                  materialNameAr: v.materialNameAr || tank.itemNameAr,
                  titleAr: `مستهلك في باليتة إنتاج تام #${pNum || ''}`,
                  titleEn: `Consumed in FG Pallet #${pNum || ''}`,
                  messageAr: `تم استهلاك (${consumedLiters.toLocaleString()} لتر) من هذا التانك في تعبئة الباليتة رقم #${pNum} لأمر التشغيل #${oNum}.`,
                  messageEn: `Consumed (${consumedLiters.toLocaleString()} L) for Pallet #${pNum} in Work Order #${oNum}.`,
                  actionType: 'navigate_work_orders',
                  actionTextAr: 'الانتقال لأمر التشغيل لإلغاء الباليتة أولاً',
                  actionTextEn: 'Go to Work Order to reverse pallet first',
                });
              }
            }
          });
        }
      }
    }

    // 2. Cross-verify against stagedFloorPallets and workOrders for any active pallet referencing this tank
    (stagedFloorPallets || []).forEach((sp) => {
      if (sp.status === 'reversed' || sp.stagingStatus === 'reversed') return;
      const hasTank = (Array.isArray(sp.intermediateLiquidTanks) && sp.intermediateLiquidTanks.some((ilt) => {
        const numMatch = tNum && String(ilt.tankNumber || '').replace('#', '').trim() === tNum;
        const idMatch = tId && String(ilt.tankId || '').trim() === tId;
        return numMatch || idMatch;
      })) || (sp.intermediateLiquidTanksDisplay && String(sp.intermediateLiquidTanksDisplay).includes(tNum));

      if (hasTank) {
        const oNum = String(sp.orderNumber || sp.workOrderId || '').trim();
        const pNum = sp.palletNumber || '';
        const alreadyListed = blockers.some((b) => b.orderNumber === oNum && Number(b.palletNumber) === Number(pNum));
        if (!alreadyListed) {
          blockers.push({
            type: 'staged_pallet',
            orderNumber: oNum,
            workOrderId: sp.workOrderId || oNum,
            palletNumber: pNum,
            palletId: sp.id || sp.palletId,
            consumedLiters: 0,
            materialNameAr: tank.itemNameAr,
            titleAr: `مرتبط بباليتة بصالة الإنتاج #${pNum}`,
            titleEn: `Linked to Staged Floor Pallet #${pNum}`,
            messageAr: `الباليتة رقم #${pNum} لأمر التشغيل #${oNum} مرتبطة بهذا التانك كأصل تغذية بالصالة.`,
            messageEn: `Pallet #${pNum} in Order #${oNum} references this feeding tank.`,
            actionType: 'navigate_work_orders',
            actionTextAr: 'الانتقال لأمر التشغيل لإلغاء الباليتة أولاً',
            actionTextEn: 'Go to Work Order to reverse pallet first',
          });
        }
      }
    });

    return {
      hasBlockers: blockers.length > 0,
      blockers,
      matchedVessel,
      tankEntryInVessel,
    };
  };

  const handleOpenAdminTankReversal = (tank) => {
    if (!isGeneralAdmin) {
      showAlert({
        title: isAr ? 'صلاحية غير كافية' : 'Permission Denied',
        message: isAr ? 'إلغاء وعكس حركات التانكات محصور بالمسؤول العام للنظام.' : 'Restricted to General Admin.',
        variant: 'error',
      });
      return;
    }

    const { hasBlockers, blockers, matchedVessel, tankEntryInVessel } = checkTankDownstreamDependencies(tank);

    if (hasBlockers) {
      setAdminDependencyModal({
        open: true,
        tank,
        blockers,
        details: isAr
          ? 'وفقاً لقواعد النزاهة المحاسبية (Strict Dependency Blocker - LIFO)، لا يمكن إلغاء هذا التانك لوجود باليتات منتج تام معتمدة تعتمد عليه.'
          : 'Strict Dependency Blocker: This tank cannot be reversed while downstream finished goods pallets depend on it.',
      });
      return;
    }

    // Resolve constituent raw materials to restore to warehouse
    const transDocId = tank.transformationDocId || `TRANS-${tank.id}`;
    const trans = transformations.find((tr) => tr.id === transDocId || tr.tankId === tank.id);
    const consumedLines = Array.isArray(trans?.consumedComponents) && trans.consumedComponents.length > 0
      ? trans.consumedComponents
      : (Array.isArray(tank.consumedLines) ? tank.consumedLines : []);

    const rawMaterialsToRestore = consumedLines.map((c) => ({
      itemId: c.itemId,
      nameAr: c.nameAr || c.itemNameAr || c.itemId,
      quantity: Number(c.qtySmallUnits || c.quantity || 0),
      unit: c.smallUnit || c.unit || 'كجم',
      lotNumber: c.lotNumber || '—',
      totalCost: Number(c.totalCost || 0),
    }));

    const unconsumedVol = tankEntryInVessel ? Number(tankEntryInVessel.remainingVolume || 0) : 0;

    setAdminReversalModal({
      open: true,
      tank,
      reason: '',
      isSubmitting: false,
      rawMaterialsToRestore,
      unconsumedVolume: unconsumedVol,
      vesselName: matchedVessel?.materialNameAr || matchedVessel?.materialNameEn || '',
    });
  };

  const handleExecuteAdminTankReversal = async () => {
    const { tank, reason } = adminReversalModal;
    if (!reason || reason.trim().length < 5) {
      showAlert({
        title: isAr ? 'سبب الإلغاء مطلوب' : 'Reason Required',
        message: isAr ? 'يرجى إدخال سبب واضح لإلغاء التانك للتوثيق المالي (5 أحرف على الأقل).' : 'Please enter a valid justification reason (at least 5 characters).',
        variant: 'warning',
      });
      return;
    }

    setAdminReversalModal((prev) => ({ ...prev, isSubmitting: true }));
    try {
      const reverseTankFn = httpsCallable(functions, 'inventoryReverseLiquidTankBatch');
      await reverseTankFn({
        tankId: tank.id,
        tankNumber: tank.tankNumber || '',
        reason: reason.trim(),
        affectedVesselIds: floorLiquidVessels.map((v) => v.id || v.materialCode).filter(Boolean),
        pipeTransferDocId: tank.pipeTransferDocId || `TRN-PIPE-${tank.id}`,
        transformationDocId: tank.transformationDocId || `TRANS-${tank.id}`,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      setAdminReversalModal({ open: false, tank: null, reason: '', isSubmitting: false, rawMaterialsToRestore: [], unconsumedVolume: 0, vesselName: '' });
      toast.success(
        isAr ? `تم الإلغاء الإداري للتانك #${tank.tankNumber} واسترجاع المواد الخام بنجاح.` : `Tank #${tank.tankNumber} reversed and raw materials restored.`,
        isAr ? 'إلغاء إداري معتمد' : 'Reversal Completed'
      );
    } catch (err) {
      console.error('Error reversing tank:', err);
      toast.error(isAr ? 'حدث خطأ أثناء إلغاء التانك.' : 'Failed to reverse tank.');
      setAdminReversalModal((prev) => ({ ...prev, isSubmitting: false }));
    }
  };

  const handleDeleteTank = (tank) => {
    handleOpenAdminTankReversal(tank);
  };

  // Period Dashboard Analytics (Ignores M-items not submitted during the period)
  const periodAnalytics = useMemo(() => {
    const periodList = tanks.filter((t) => {
      const tDate = getTankDateStr(t);
      return (!fromDate || !tDate || tDate >= fromDate) && (!toDate || !tDate || tDate <= toDate);
    });

    // M-items submitted during this specific period
    const itemCountsMap = {};
    periodList.forEach((t) => {
      const key = t.shortName || t.itemNameAr || t.itemCode;
      itemCountsMap[key] = (itemCountsMap[key] || 0) + 1;
    });

    // Concentration Analytics across period tanks
    const concTanks = periodList.filter(
      (t) => t.qaData?.concentration !== undefined && t.qaData?.concentration !== null && !isNaN(Number(t.qaData.concentration))
    );

    let avgConc = '—';
    let minConc = null; // { tankNumber, value }
    let maxConc = null; // { tankNumber, value }

    if (concTanks.length > 0) {
      const totalConc = concTanks.reduce((sum, t) => sum + Number(t.qaData.concentration), 0);
      avgConc = (totalConc / concTanks.length).toFixed(2);

      concTanks.forEach((t) => {
        const val = Number(t.qaData.concentration);
        if (!minConc || val < minConc.value) {
          minConc = { tankNumber: t.tankNumber, value: val };
        }
        if (!maxConc || val > maxConc.value) {
          maxConc = { tankNumber: t.tankNumber, value: val };
        }
      });
    }

    return {
      totalTanks: periodList.length,
      itemCountsMap,
      avgConc,
      minConc,
      maxConc,
      analyzedCount: concTanks.length,
    };
  }, [tanks, fromDate, toDate]);

  // Filtered Tanks List: Active pumping/paused tanks stay permanently visible regardless of date
  const filteredTanks = useMemo(() => {
    return tanks.filter((t) => {
      const isUnfinished = t.pumpStatus === 'pumping' || t.pumpStatus === 'paused';
      const tDate = getTankDateStr(t);
      const matchDate = isUnfinished || ((!fromDate || !tDate || tDate >= fromDate) && (!toDate || !tDate || tDate <= toDate));

      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        t.tankNumber?.toString().includes(q) ||
        t.itemNameAr?.includes(q) ||
        t.shortName?.includes(q) ||
        t.prepCode?.includes(q);

      const matchStatus =
        statusFilter === 'all'
          ? (t.status !== 'reversed' && !t.isReversed)
          : statusFilter === 'reversed'
          ? (t.status === 'reversed' || t.isReversed)
          : (t.status !== 'reversed' && !t.isReversed && (
              (statusFilter === 'pumping' && t.pumpStatus === 'pumping') ||
              (statusFilter === 'paused' && t.pumpStatus === 'paused') ||
              (statusFilter === 'completed' && t.pumpStatus === 'completed') ||
              (statusFilter === 'pending_qa' && t.qaStatus === 'pending') ||
              (statusFilter === 'qa_passed' && t.qaStatus === 'passed')
            ));

      return matchDate && matchSearch && matchStatus;
    });
  }, [tanks, fromDate, toDate, searchTerm, statusFilter]);

  return (
    <div className="space-y-4 select-none pb-12 text-slate-800">
      {isSaving && (
        <PeacockLoader
          fullScreen
          size="xl"
          text={isAr ? 'جاري معالجة وتحديث بيانات التانكات...' : 'Syncing Liquid Tanks & QA...'}
        />
      )}

      {/* Top Shift & Tank Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#131722] p-3.5 rounded-2xl border border-slate-800 shadow-lg">
        <div className="flex items-center gap-2">
          {/* Active Tanks Counter Badge */}
          <span
            className="text-xs font-bold text-slate-300 px-3 py-1.5 bg-[#1c2233] border border-slate-700 rounded-xl"
            title={isAr ? 'إجمالي التانكات المسجلة' : 'Total Registered Tanks'}
          >
            {isAr ? `التانكات: ${tanks.length}` : `Tanks: ${tanks.length}`}
          </span>
        </div>

        {/* Action Buttons: R-Stock Balances, Shift Handover, Serial Configurator, Register Tank */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* R-Ingredients Stock Tracker Modal Trigger */}
          {canViewRStock && (
            <button
              type="button"
              onClick={() => setShowRStockModal(true)}
              className="px-3.5 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-cyan-300 border border-cyan-500/30 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
              title={isAr ? 'عرض وتتبع أرصدة خامات التحضير (R-Items)' : 'View R-Items Stock Balances'}
            >
              <Scale className="h-4 w-4 text-cyan-400 shrink-0" />
              <span>{isAr ? 'أرصدة الخامات' : 'R-Items Stock'}</span>
            </button>
          )}

          {/* Shift Handover Action Button with Active-Lifting Validation Guard */}
          {canSubmitHandover && (
            <button
              type="button"
              onClick={() => {
                // Shift Handover Guard: Active pumping tanks must be paused or completed
                const activePumpingTanks = tanks.filter((t) => t.pumpStatus === 'pumping');
                if (activePumpingTanks.length > 0) {
                  const runningTanksStr = activePumpingTanks.map((t) => `#${t.tankNumber} (${t.shortName})`).join('، ');
                  showAlert({ message: isAr
                      ? `🚫 لا يمكن تسليم الوردية أثناء تشغيل الطلمبة!\n\nالتانكات التالية قيد الرفع الفعلي الآن:\n${runningTanksStr}\n\nيرجى إيقاف الرفع مؤقتاً (إيقاف مؤقت) أو إنهاء الرفع بالكامل قبل تسليم الوردية.`
                      : `Cannot handover shift while lifting is active on tanks: ${runningTanksStr}. Please pause or complete lifting first.`, variant: 'error' });
                  return;
                }

                setHandoverData({ labelImage: '', enteredSerial: String(nextRecommendedSerial), notes: '' });
                setShowHandoverModal(true);
              }}
              className="flex-1 sm:flex-initial px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              title={isAr ? 'تسليم الوردية ومطابقة ملصق السيريال' : 'Shift handover and serial sticker audit'}
            >
              <Flag className="h-4 w-4 text-amber-400 shrink-0" />
              <span>{isAr ? 'تسليم الوردية' : 'Shift Handover'}</span>
            </button>
          )}

          {/* Serial Number Configurator Trigger */}
          {canConfigureSerial && (
            <button
              type="button"
              onClick={handleOpenConfigModal}
              className="p-2 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 border border-slate-700 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 shadow-2xs cursor-pointer"
              title={isAr ? 'ضبط السيريال الافتتاحي وترتيب الخامات وطرق التحضير' : 'Configure starting serial, material order, and prep sequence'}
            >
              <Settings2 className="h-4 w-4 text-slate-400 shrink-0" />
              <span className="hidden sm:inline font-mono text-blue-400">#{systemSerialConfig.startingSerialNumber}</span>
            </button>
          )}

          {/* Register New Tank Primary Button */}
          {canCreate && (
            <button
              type="button"
              onClick={handleOpenRegister}
              className="flex-1 sm:flex-initial px-4 py-2 bg-brand-600 hover:bg-blue-500 text-white rounded-xl text-xs font-extrabold transition shadow-md shadow-blue-600/30 flex items-center justify-center gap-1.5 cursor-pointer"
              title={isAr ? 'تسجيل تانك أو تشغيلة جديدة' : 'Register a new tank or batch'}
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>{isAr ? 'تسجيل تانك' : 'Register Tank'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Filter Bar with Date Range, Quick Presets & Status */}
      {(() => {
        const tanksFilterCount = [
          searchTerm.trim() !== '',
          statusFilter !== 'all',
          fromDate !== getTodayIso() || toDate !== getTodayIso(),
        ].filter(Boolean).length;

        return (
          <div className="bg-[#131722] p-3.5 rounded-3xl border border-slate-800 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div
                className="px-3 py-1.5 bg-[#1c2233] border border-slate-700 rounded-xl flex items-center gap-2 text-[11px]"
                title={isAr ? 'السيريال المتوقع التالي للتانكات' : 'Next expected tank serial'}
              >
                <span className="text-slate-400 font-bold flex items-center gap-1">
                  <Hash className="h-3.5 w-3.5 text-blue-400" />
                  <span>{isAr ? 'التالي:' : 'Next:'}</span>
                </span>
                <span className="font-mono font-extrabold text-blue-400 bg-[#131722] px-2 py-0.5 rounded border border-slate-700">
                  #{nextRecommendedSerial}
                </span>
              </div>

              <FilterToggleButton
                size="sm"
                isOpen={isFiltersOpen}
                onClick={() => setIsFiltersOpen((v) => !v)}
                activeCount={tanksFilterCount}
                isAr={isAr}
              />
            </div>

            {isFiltersOpen && (
              <div className="space-y-2.5 pt-2.5 border-t border-slate-800/80 animate-in fade-in duration-150">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <div className="sm:col-span-6 relative">
                    <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="text"
                      placeholder={isAr ? 'بحث...' : 'Search...'}
                      title={isAr ? 'بحث برقم التانك أو الصنف أو طريقة التحضير' : 'Search by tank #, item, or prep code'}
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full ps-8 pe-3 py-2 bg-[#1c2233] border border-slate-700 rounded-xl text-xs font-medium text-slate-100 placeholder-slate-500 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-6">
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      title={isAr ? 'تصفية حسب حالة التانك' : 'Filter by tank status'}
                      className="w-full p-2 bg-[#1c2233] border border-slate-700 rounded-xl font-bold text-slate-200 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <option value="all">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
                      <option value="pumping">{isAr ? 'جاري الرفع' : 'Lifting'}</option>
                      <option value="paused">{isAr ? 'متوقف مؤقتاً' : 'Paused'}</option>
                      <option value="completed">{isAr ? 'مكتمل' : 'Completed'}</option>
                      <option value="pending_qa">{isAr ? 'بانتظار الجودة' : 'Pending QA'}</option>
                      <option value="qa_passed">{isAr ? 'جودة مطابقة' : 'QA Passed'}</option>
                      <option value="reversed">{isAr ? 'ملغاة' : 'Reversed'}</option>
                    </select>
                  </div>
                </div>

                {/* Date Range Pickers & Quick Assignment Chips */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800/80">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5 bg-[#1c2233] px-2.5 py-1 rounded-xl border border-slate-700">
                      <Calendar className="h-3.5 w-3.5 text-blue-400" />
                      <span className="text-[10px] text-slate-400 font-bold">{isAr ? 'من:' : 'From:'}</span>
                      <input
                        type="date"
                        value={fromDate}
                        onChange={(e) => setFromDate(e.target.value)}
                        className="bg-transparent text-white font-mono text-xs font-bold focus:outline-none cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center gap-1.5 bg-[#1c2233] px-2.5 py-1 rounded-xl border border-slate-700">
                      <span className="text-[10px] text-slate-400 font-bold">{isAr ? 'إلى:' : 'To:'}</span>
                      <input
                        type="date"
                        value={toDate}
                        onChange={(e) => setToDate(e.target.value)}
                        className="bg-transparent text-white font-mono text-xs font-bold focus:outline-none cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSetDatePreset('today')}
                      className="px-2.5 py-1 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 hover:text-white rounded-lg border border-slate-700 text-[11px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'اليوم' : 'Today'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetDatePreset('yesterday')}
                      className="px-2.5 py-1 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 hover:text-white rounded-lg border border-slate-700 text-[11px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'أمس' : 'Yesterday'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetDatePreset('last7')}
                      className="px-2.5 py-1 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 hover:text-white rounded-lg border border-slate-700 text-[11px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'آخر ٧ أيام' : 'Last 7 Days'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetDatePreset('thisMonth')}
                      className="px-2.5 py-1 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 hover:text-white rounded-lg border border-slate-700 text-[11px] font-bold transition cursor-pointer"
                    >
                      {isAr ? 'هذا الشهر' : 'This Month'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Period Analytics Dashboard */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {/* KPI 1: Total Tanks in Period */}
        <div
          className="p-3 bg-[#131722] border border-slate-800 rounded-2xl space-y-1"
          title={isAr ? 'إجمالي التانكات المسجلة خلال الفترة المحددة' : 'Total tanks registered in selected period'}
        >
          <div className="flex items-center justify-between text-slate-400 text-[10px] font-bold">
            <span className="flex items-center gap-1">
              <FlaskConical className="h-3.5 w-3.5 text-blue-400" />
              <span>{isAr ? 'التانكات' : 'Tanks'}</span>
            </span>
          </div>
          <div className="font-mono text-xl font-black text-white">
            {periodAnalytics.totalTanks} <span className="text-xs font-sans text-slate-400 font-medium">{isAr ? 'تانك' : 'Tanks'}</span>
          </div>
          {/* Active M-Items Breakdown in Period */}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {Object.keys(periodAnalytics.itemCountsMap).length === 0 ? (
              <span className="text-[10px] text-slate-500 italic">{isAr ? 'لا يوجد' : 'None'}</span>
            ) : (
              Object.entries(periodAnalytics.itemCountsMap).map(([name, count]) => (
                <span key={name} className="px-1.5 py-0.2 rounded bg-[#1c2233] text-blue-300 border border-blue-500/30 text-[10px] font-bold font-mono">
                  {name}: {count}
                </span>
              ))
            )}
          </div>
        </div>

        {/* KPI 2: Average Concentration */}
        <div
          className="p-3 bg-[#131722] border border-slate-800 rounded-2xl space-y-1"
          title={isAr ? 'متوسط نسبة التركيز لكافة التانكات المحللة بالفترة' : 'Average concentration across tested tanks in period'}
        >
          <div className="flex items-center justify-between text-slate-400 text-[10px] font-bold">
            <span className="flex items-center gap-1">
              <BarChart3 className="h-3.5 w-3.5 text-indigo-400" />
              <span>{isAr ? 'متوسط التركيز' : 'Avg Conc'}</span>
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              {periodAnalytics.analyzedCount} {isAr ? 'مفحوص' : 'tested'}
            </span>
          </div>
          <div className="font-mono text-xl font-black text-emerald-400">
            {periodAnalytics.avgConc}{periodAnalytics.avgConc !== '—' ? '%' : ''}
          </div>
        </div>

        {/* KPI 3: Lowest Concentration */}
        <div
          className="p-3 bg-[#131722] border border-slate-800 rounded-2xl space-y-1"
          title={isAr ? 'أدنى نسبة تركيز مسجلة بالفترة' : 'Lowest concentration recorded in period'}
        >
          <div className="flex items-center justify-between text-slate-400 text-[10px] font-bold">
            <span className="flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5 text-rose-400" />
              <span>{isAr ? 'أدنى تركيز' : 'Min Conc'}</span>
            </span>
          </div>
          {periodAnalytics.minConc ? (
            <div>
              <div className="font-mono text-lg font-black text-rose-400">
                {periodAnalytics.minConc.value}%
              </div>
              <span className="font-mono text-[10px] text-slate-400 block font-bold">
                {isAr ? `تانك #${periodAnalytics.minConc.tankNumber}` : `Tank #${periodAnalytics.minConc.tankNumber}`}
              </span>
            </div>
          ) : (
            <div className="font-mono text-sm text-slate-500 pt-2">—</div>
          )}
        </div>

        {/* KPI 4: Highest Concentration */}
        <div
          className="p-3 bg-[#131722] border border-slate-800 rounded-2xl space-y-1"
          title={isAr ? 'أعلى نسبة تركيز مسجلة بالفترة' : 'Highest concentration recorded in period'}
        >
          <div className="flex items-center justify-between text-slate-400 text-[10px] font-bold">
            <span className="flex items-center gap-1">
              <TrendingUp className="h-3.5 w-3.5 text-cyan-400" />
              <span>{isAr ? 'أعلى تركيز' : 'Max Conc'}</span>
            </span>
          </div>
          {periodAnalytics.maxConc ? (
            <div>
              <div className="font-mono text-lg font-black text-cyan-400">
                {periodAnalytics.maxConc.value}%
              </div>
              <span className="font-mono text-[10px] text-slate-400 block font-bold">
                {isAr ? `تانك #${periodAnalytics.maxConc.tankNumber}` : `Tank #${periodAnalytics.maxConc.tankNumber}`}
              </span>
            </div>
          ) : (
            <div className="font-mono text-sm text-slate-500 pt-2">—</div>
          )}
        </div>
      </div>

      {/* Main Workspace: Compact, High-Density Touch Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 min-h-[340px]">
        {loading ? (
          <div className="col-span-full p-16 text-center">
            <PeacockLoader size="lg" text={isAr ? 'جاري تحميل التانكات النشطة...' : 'Loading Active Tanks...'} />
          </div>
        ) : filteredTanks.length === 0 ? (
          <HairlineEmptyState
            compact
            isAr={isAr}
            title={isAr ? 'لا توجد تانكات' : 'No Tanks'}
            subtitle={isAr ? 'لا توجد تانكات مسجلة مطابقة للفلاتر المحددة' : 'No tanks found matching criteria'}
            className="col-span-full bg-slate-50/95 border-slate-300 shadow-xs"
          />
        ) : (
          filteredTanks.map((tank) => {
            const isPumping = tank.pumpStatus === 'pumping';
            const isPaused = tank.pumpStatus === 'paused';
            const isCompleted = tank.pumpStatus === 'completed';
            const hasQAData = Boolean(tank.qaData);
            const isQAPassed = tank.qaStatus === 'passed' || tank.qaStatus === 'bypassed';
            const liftingSec = getTankLiftingSeconds(tank);

            return (
              <div
                key={tank.id}
                data-row-id={tank.id}
                data-comment-doc={tank.id}
                data-comment-number={tank.tankNumber ? `#${tank.tankNumber}` : (tank.shortLotNumber || tank.lotNumber || tank.id)}
                data-comment-tab="liquid_tanks"
                data-comment-module="production"
                className={`p-3.5 sm:p-4 rounded-3xl border transition-all shadow-md flex flex-col justify-between space-y-3 ${
                  isPumping
                    ? 'bg-[#151c2e] border-blue-500 ring-2 ring-blue-500/30'
                    : isPaused
                    ? 'bg-[#231e15] border-amber-500/80 ring-2 ring-amber-500/20'
                    : isCompleted
                    ? 'bg-[#10141d] border-slate-800/80 opacity-80'
                    : 'bg-[#131722] border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* 1. Header: Tank Number, Short Name, Prep Code & Audit Button */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                    <div className="flex items-center gap-2.5">
                      {/* Photo Thumbnail if attached */}
                      {tank.imageFile ? (
                        <div className="w-11 h-11 rounded-2xl bg-black border border-slate-700 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden">
                          <img
                            src={tank.imageFile}
                            alt="Tank"
                            onClick={() => setImagePreviewModal({
                              url: tank.imageFile,
                              title: `${tank.shortName} - #${tank.tankNumber}`,
                              subtitle: tank.prepCode ? `طريقة: ${tank.prepCode}` : ''
                            })}
                            className="w-full h-full object-cover rounded-xl cursor-pointer hover:scale-110 transition"
                            title={isAr ? 'انقر للمعاينة' : 'Preview Photo'}
                          />
                        </div>
                      ) : (
                        <div className="w-11 h-11 rounded-2xl bg-brand-600/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
                          <FlaskConical className="h-6 w-6" />
                        </div>
                      )}

                      <div>
                        <div className="font-mono text-2xl sm:text-3xl font-black text-white tracking-tight flex items-center gap-2">
                          <span>{tank.tankNumber ? `#${tank.tankNumber}` : (tank.shortLotNumber || `تشغيلة #${String(tank.id).slice(-4)}`)}</span>
                          {/* Spinning Yellow Running Gear when Lifting is Active */}
                          {isPumping && (
                            <Cog className="h-6 w-6 text-amber-400 animate-spin shrink-0" title={isAr ? 'الطلمبة قيد الرفع والتشغيل' : 'Lifting Active'} />
                          )}
                          {isPaused && (
                            <span className="w-3 h-3 rounded-full bg-amber-500 shrink-0" title={isAr ? 'الرفع متوقف مؤقتاً' : 'Paused'} />
                          )}
                        </div>
                        {(tank.lotNumber || tank.id) && (
                          <CopyableCode
                            code={tank.lotNumber || tank.id}
                            className="text-slate-400 hover:text-slate-200 mt-0.5"
                          />
                        )}
                      </div>
                    </div>

                    <div className="text-end space-y-1">
                      <span className="px-3.5 py-1 bg-brand-600 text-white rounded-xl font-black text-sm shadow-md shadow-blue-600/20 inline-block">
                        {tank.shortName}
                      </span>
                      {tank.prepCode && (
                        <div className="bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-500/30 w-max ms-auto">
                          <CopyableCode
                            code={tank.prepCode}
                            prefix={isAr ? 'طريقة:' : 'Prep:'}
                            className="text-indigo-300 hover:text-indigo-200 font-bold"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2. Compact QA Metrics & Lab Image Icon on Card */}
                  {tank.needsQA && (
                    <div className="p-2.5 bg-[#1c2233] border border-slate-700/80 rounded-2xl flex items-center justify-between gap-2 text-xs">
                      {hasQAData ? (
                        <div className="flex items-center gap-2 font-mono">
                          <div className="flex items-center gap-1 bg-[#131722] px-2 py-1 rounded-xl border border-slate-700">
                            <span className="text-slate-400 text-[10px] font-sans font-bold">{isAr ? 'التركيز:' : 'Conc:'}</span>
                            <b className="text-emerald-400 font-extrabold text-xs">{tank.qaData.concentration}%</b>
                          </div>

                          {tank.qaData.oxidation && (
                            <div className="flex items-center gap-1 bg-[#131722] px-2 py-1 rounded-xl border border-slate-700">
                              <span className="text-slate-400 text-[10px] font-sans font-bold">{isAr ? 'الأكسدة:' : 'Ox:'}</span>
                              <b className="text-cyan-400 font-extrabold text-xs">{tank.qaData.oxidation}</b>
                            </div>
                          )}

                          {/* Lab Test Photo Preview Icon Button */}
                          {tank.qaData.labImage && (
                            <button
                              type="button"
                              onClick={() => setImagePreviewModal({
                                url: tank.qaData.labImage,
                                title: `${isAr ? 'تقرير فحص المعمل للتانك' : 'Lab Test Report'} #${tank.tankNumber}`,
                                subtitle: `${isAr ? 'تركيز' : 'Conc'}: ${tank.qaData.concentration}%`
                              })}
                              className="p-1.5 bg-indigo-950/60 hover:bg-indigo-900/60 text-indigo-300 border border-indigo-500/40 rounded-xl transition cursor-pointer shrink-0 shadow-2xs"
                              title={isAr ? 'عرض صورة شريط / تقرير فحص المعمل' : 'View Lab Test Photo'}
                            >
                              <ImageIcon className="h-4 w-4 text-indigo-400" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span
                          className="text-[11px] font-bold text-amber-400 flex items-center gap-1 animate-pulse"
                          title={isAr ? 'بانتظار تسجيل نتائج فحص الجودة والمعمل' : 'Awaiting lab QA inspection results'}
                        >
                          <Clock className="h-3.5 w-3.5" />
                          <span>{isAr ? 'بانتظار الجودة' : 'Pending QA'}</span>
                        </span>
                      )}

                      {/* Small / Subtle QA Edit or Action Button */}
                      {!isCompleted && canAnalyzeQA && (
                        hasQAData ? (
                          <button
                            type="button"
                            onClick={() => {
                              setQaFormData({
                                concentration: tank.qaData?.concentration !== undefined ? String(tank.qaData.concentration) : '',
                                oxidation: tank.qaData?.oxidation !== undefined && tank.qaData?.oxidation !== null ? String(tank.qaData.oxidation) : '',
                                notes: tank.qaData?.notes || '',
                                labImage: tank.qaData?.labImage || '',
                              });
                              setShowQAModal(tank);
                            }}
                            className="p-1 text-slate-400 hover:text-indigo-300 hover:bg-[#131722] rounded-lg transition cursor-pointer flex items-center gap-1 text-[10px] font-bold"
                            title={isAr ? 'تعديل نتائج الفحص' : 'Edit QA'}
                          >
                            <Edit3 className="h-3.5 w-3.5 text-slate-400" />
                            <span>{isAr ? 'تعديل' : 'Edit'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setQaFormData({ concentration: '', oxidation: '', notes: '', labImage: '' });
                              setShowQAModal(tank);
                            }}
                            className="px-2.5 py-1 bg-indigo-600/30 hover:bg-indigo-600/40 text-indigo-300 border border-indigo-500/40 rounded-xl text-[10px] font-bold transition flex items-center gap-1 cursor-pointer"
                          >
                            <Activity className="h-3.5 w-3.5 text-indigo-400" />
                            <span>{isAr ? 'فحص QA' : 'QA Test'}</span>
                          </button>
                        )
                      )}
                    </div>
                  )}

                  {/* 2B. Sensitive Data: Formulating R-Materials LOTs & Consumed Quantities */}
                  {canViewRMaterialLots && Array.isArray(tank.rMaterialLots) && tank.rMaterialLots.length > 0 && (
                    <div className="p-2.5 bg-[#171c2b] border border-cyan-900/40 rounded-2xl space-y-1.5 text-xs">
                      <div
                        className="flex items-center justify-between text-[10px] text-cyan-400 font-bold border-b border-slate-800 pb-1"
                        title={isAr ? 'الخامات الأولية المستهلكة ولوطاتها لهذه التشغيلة' : 'Consumed raw materials and LOTs for this batch'}
                      >
                        <span className="flex items-center gap-1">
                          <Boxes className="h-3 w-3 text-cyan-400" />
                          <span>{isAr ? 'خامات التشغيل' : 'R-Materials'}</span>
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 bg-cyan-950/80 text-cyan-300 rounded border border-cyan-800/50 font-mono font-bold">
                          {tank.rMaterialLots.length} {isAr ? 'خامات' : 'items'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {tank.rMaterialLots.map((r, rIdx) => (
                          <div
                            key={rIdx}
                            className="inline-flex items-center gap-1.5 px-2 py-1 bg-[#131722] text-slate-200 rounded-xl font-mono text-[10px] border border-slate-700/80 shadow-2xs"
                            title={`${r.nameAr || r.itemId} - ${r.qtySmallUnits || ''} ${r.smallUnit || ''}`}
                          >
                            <span className="font-bold text-slate-400">{r.nameAr ? r.nameAr.slice(0, 10) : r.itemId}:</span>
                            {r.lotNumber ? (
                              <span className="px-1.5 py-0.2 bg-purple-950/80 border border-purple-700/50 rounded">
                                <CopyableCode
                                  code={r.lotNumber}
                                  className="text-purple-300 hover:text-purple-200 font-black"
                                />
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.2 bg-purple-950/80 text-purple-300 border border-purple-700/50 rounded font-black">—</span>
                            )}
                            {r.qtySmallUnits > 0 && (
                              <span className="text-slate-400 font-sans text-[10px]">
                                ({Number(r.qtySmallUnits).toLocaleString()} {r.smallUnit || 'كجم'})
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 3. Live Lifting Running Timer & Actions Bar */}
                  <div className="flex items-center justify-between text-[11px] font-bold pt-1">
                    {/* Running Timer Display */}
                    {(isPumping || isPaused || isCompleted) ? (
                      <div
                        className="flex items-center gap-1.5 font-mono"
                        title={isCompleted ? (isAr ? 'المدة الصافية للرفع بدون فترات التوقف' : 'Net lifting duration excluding pauses') : (isAr ? 'مدة التشغيل الحالية' : 'Active lifting timer')}
                      >
                        <Timer className={`h-4 w-4 shrink-0 ${isPumping ? 'text-amber-400 animate-pulse' : isPaused ? 'text-amber-500' : 'text-emerald-400'}`} />
                        <span className={`text-sm font-extrabold ${isPumping ? 'text-amber-300' : isPaused ? 'text-amber-400' : 'text-emerald-400'}`}>
                          {formatDurationDisplay(liftingSec)}
                        </span>
                        <span className="text-[10px] font-sans text-slate-400 font-medium">
                          {isCompleted ? (isAr ? 'صافي' : 'Net') : (isAr ? 'مباشر' : 'Live')}
                        </span>
                      </div>
                    ) : (
                      <span
                        className="text-[10px] text-slate-500 font-medium"
                        title={isAr ? 'التانك جاهز لبدء تشغيل طلمبة الرفع' : 'Ready to start lifting pump'}
                      >
                        {isAr ? 'جاهز للرفع' : 'Ready'}
                      </span>
                    )}

                    {/* Secondary Actions (Comment, Audit, Edit, Delete, Admin) */}
                    <div className="inline-flex items-center gap-1.5">
                      <RowCommentButton
                        docId={tank.id}
                        docNumber={tank.tankNumber ? `#${tank.tankNumber}` : (tank.shortLotNumber || tank.lotNumber || tank.id)}
                        tab="liquid_tanks"
                        module="production"
                      />
                      <RowActionMenu
                        isAr={isAr}
                        size="xs"
                        className="bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700 hover:text-white"
                        items={[
                          {
                            key: 'audit',
                            label: isAr ? 'سجل التدقيق' : 'Audit Log',
                            icon: History,
                            tone: 'info',
                            hidden: !canViewAudit,
                            onClick: () => setShowAuditModal(tank),
                          },
                          {
                            key: 'edit',
                            label: isAr ? 'تعديل' : 'Edit',
                            icon: Edit3,
                            tone: 'warning',
                            hidden: !(canEdit && !isCompleted && !tank.isReversed),
                            onClick: () => handleOpenEdit(tank),
                          },
                          {
                            key: 'reverse',
                            label: isAr ? 'إلغاء إداري' : 'Admin Reversal',
                            icon: ShieldAlert,
                            tone: 'purple',
                            dividerBefore: true,
                            hidden: !isGeneralAdmin,
                            onClick: () => handleOpenAdminTankReversal(tank),
                          },
                          {
                            key: 'delete',
                            label: isAr ? 'حذف وإلغاء' : 'Delete',
                            icon: Trash2,
                            tone: 'danger',
                            hidden: !(canDelete && !tank.isReversed),
                            onClick: () => handleDeleteTank(tank),
                          },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                {/* 4. High-Contrast Lifting Controls (Start / Pause / Resume / Finish) */}
                <div className="pt-2 border-t border-slate-800">
                  {tank.isReversed || tank.status === 'reversed' ? (
                    <div
                      className="w-full py-2.5 px-3 bg-rose-950/40 border border-rose-800/50 rounded-2xl text-center space-y-1"
                      title={isAr ? 'تم إلغاء هذا التانك واسترجاع أرصدته من قبل المسؤول العام' : 'This tank was reversed by General Admin'}
                    >
                      <div className="flex items-center justify-center gap-1.5 text-xs font-black text-rose-400">
                        <RotateCcw className="h-4 w-4 shrink-0" />
                        <span>{isAr ? 'ملغي إدارياً' : 'Admin Reversed'}</span>
                      </div>
                      {tank.reversalReason && (
                        <div className="text-[10px] text-slate-400 font-medium truncate" title={tank.reversalReason}>
                          {isAr ? 'السبب:' : 'Reason:'} {tank.reversalReason}
                        </div>
                      )}
                    </div>
                  ) : !isCompleted ? (
                    isPumping ? (
                      <div className="grid grid-cols-2 gap-2">
                        {/* Pause Lifting */}
                        <button
                          type="button"
                          disabled={!canPauseResumePump}
                          onClick={() => handlePumpAction(tank, 'pause')}
                          className="py-3 bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/50 rounded-2xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <Pause className="h-4 w-4 text-amber-400 shrink-0" />
                          <span>{isAr ? 'إيقاف مؤقت' : 'Pause'}</span>
                        </button>

                        {/* Finish Lifting */}
                        <button
                          type="button"
                          disabled={!canFinishPump}
                          onClick={() => handlePumpAction(tank, 'finish')}
                          className="py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black transition shadow-md shadow-emerald-600/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <CheckCircle2 className="h-4 w-4 text-white shrink-0" />
                          <span>{isAr ? 'إنهاء' : 'Finish'}</span>
                        </button>
                      </div>
                    ) : isPaused ? (
                      <div className="grid grid-cols-2 gap-2">
                        {/* Resume Lifting */}
                        <button
                          type="button"
                          disabled={!canPauseResumePump}
                          onClick={() => handlePumpAction(tank, 'resume')}
                          className="py-3 bg-brand-600 hover:bg-blue-500 text-white rounded-2xl text-xs font-black transition shadow-md shadow-blue-600/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <Play className="h-4 w-4 text-white shrink-0" />
                          <span>{isAr ? 'استئناف' : 'Resume'}</span>
                        </button>

                        {/* Finish Lifting */}
                        <button
                          type="button"
                          disabled={!canFinishPump}
                          onClick={() => handlePumpAction(tank, 'finish')}
                          className="py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-black transition shadow-md shadow-emerald-600/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          <CheckCircle2 className="h-4 w-4 text-white shrink-0" />
                          <span>{isAr ? 'إنهاء' : 'Finish'}</span>
                        </button>
                      </div>
                    ) : (
                      /* Start Lifting */
                      <button
                        type="button"
                        disabled={!isQAPassed || !canStartPump}
                        onClick={() => handlePumpAction(tank, 'start')}
                        title={isAr ? 'بدء تشغيل طلمبة الرفع لصالة الإنتاج' : 'Start lifting pump to production floor'}
                        className="w-full py-3.5 bg-brand-600 hover:bg-blue-500 text-white rounded-2xl text-xs font-black transition shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Play className="h-5 w-5 shrink-0" />
                        <span>{isAr ? 'بدء الرفع' : 'Start Lifting'}</span>
                      </button>
                    )
                  ) : (
                    /* Completed State */
                    <div
                      className="w-full py-2.5 bg-slate-900 border border-slate-800 rounded-2xl text-xs font-black text-emerald-400 flex items-center justify-center gap-1.5"
                      title={isAr ? 'اكتمل الرفع في هذه المدة الصافية' : 'Lifting completed in this net duration'}
                    >
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      <span>{isAr ? `مكتمل • ${formatDurationDisplay(liftingSec)}` : `Completed • ${formatDurationDisplay(liftingSec)}`}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ========================================================================= */}
      {/* 1. DARK THEME TANK REGISTRATION & EDIT MODAL                              */}
      {/* ========================================================================= */}
      {showRegisterModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-brand-600/20 text-blue-400 border border-blue-500/30 rounded-xl">
                  {editingTank ? <Edit3 className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                </div>
                <div
                  title={isAr ? 'تحديد الخامة، طريقة التحضير، ورقم السيريال والصورة' : 'Set material, preparation method, serial, and photo'}
                >
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      {editingTank
                        ? (isAr ? 'تعديل تانك' : 'Edit Tank')
                        : (isAr ? 'تسجيل تانك' : 'Register Tank')}
                    </h3>
                    {editingTank && (
                      <CopyableCode
                        code={editingTank.tankNumber ? `#${editingTank.tankNumber}` : (editingTank.lotNumber || editingTank.id)}
                        className="text-blue-300 hover:text-blue-200 font-bold"
                      />
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTank} className="space-y-4 text-xs">
              {/* Field 1: نوع الخامة (Material Type Selector) */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-300 flex items-center gap-1">
                  <Boxes className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                  <span>{isAr ? 'نوع الخامة *' : 'Material Type *'}</span>
                </label>

                <div className="grid grid-cols-4 gap-2">
                  {mItems.map((item) => {
                    const isSelected = selectedItemCode === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => {
                          setSelectedItemCode(item.code);
                          const itemRecs = getSortedRecipesForItem(item.code);
                          const firstValidPrep = itemRecs.find((r) => r.prepCode && r.prepCode.trim())?.prepCode || '';
                          setSelectedPrepCode(firstValidPrep);
                        }}
                        className={`py-3 px-1 rounded-xl text-xs font-extrabold transition-all cursor-pointer text-center truncate ${
                          isSelected
                            ? 'bg-brand-600 text-white shadow-lg shadow-blue-500/30 border border-blue-400 scale-102'
                            : 'bg-[#1c2233] text-slate-300 hover:bg-[#252c3d] border border-slate-700/60'
                        }`}
                      >
                        {item.shortName || item.nameAr}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Field 2: Preparation Method Selector */}
              {selectedItemRecipes.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold text-slate-300 flex items-center gap-1">
                    <Layers className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                    <span>{isAr ? 'طريقة التحضير *' : 'Prep Method *'}</span>
                  </label>

                  <div className="grid grid-cols-4 gap-2">
                    {selectedItemRecipes.map((rec) => {
                      const isSelected = (selectedPrepCode || selectedItemRecipes[0]?.prepCode) === rec.prepCode;
                      return (
                        <button
                          key={rec.code}
                          type="button"
                          onClick={() => setSelectedPrepCode(rec.prepCode)}
                          className={`py-2.5 px-1 rounded-xl text-xs font-extrabold transition-all cursor-pointer text-center ${
                            isSelected
                              ? 'bg-brand-600 text-white shadow-lg shadow-blue-500/30 border border-blue-400 scale-102'
                              : 'bg-[#1c2233] text-slate-300 hover:bg-[#252c3d] border border-slate-700/60'
                          }`}
                        >
                          {rec.prepCode}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Field 3: Quantity Count (Only displayed if tank serial numbering is NOT required) */}
              {!requiresTankSerial && (
                <div className="space-y-1.5">
                  <label
                    className="block text-[11px] font-bold text-slate-300 flex items-center justify-between gap-1"
                    title={isAr ? `حجم التشغيلة الواحدة: ${activeRecipe?.batchYieldQty || 200} ${activeRecipe?.yieldUnit || 'لتر'}` : `Single batch yield: ${activeRecipe?.batchYieldQty || 200} ${activeRecipe?.yieldUnit || 'L'}`}
                  >
                    <span className="flex items-center gap-1">
                      <span>#</span>
                      <span>{isAr ? 'عدد التشغيلات *' : 'Batches *'}</span>
                    </span>
                    <span className="font-mono text-[10px] text-blue-400 font-bold">
                      {activeRecipe?.batchYieldQty || 200} {activeRecipe?.yieldUnit || 'لتر'}
                    </span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    required
                    value={quantityCount}
                    onChange={(e) => setQuantityCount(normalizeArabicNumerals(e.target.value))}
                    className="w-full p-2.5 bg-[#1c2233] border border-slate-700 rounded-xl text-white font-mono font-bold text-center text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              )}

              {/* Field 4: رقم التانك (Displayed & Validated ONLY if Tank Serial is Required) */}
              {requiresTankSerial && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      className="block text-[11px] font-bold text-slate-300 flex items-center gap-1"
                      title={isAr ? 'رقم السيريال المطبوع على التانك' : 'Serial number on tank'}
                    >
                      <span>|||||</span>
                      <span>{isAr ? 'رقم التانك *' : 'Tank Serial *'}</span>
                    </label>
                    {!editingTank && (
                      <span className="font-mono text-[10px] text-blue-400 font-bold">
                        {isAr ? `المتوقع: #${nextRecommendedSerial}` : `Expected: #${nextRecommendedSerial}`}
                      </span>
                    )}
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    required
                    placeholder={isAr ? 'رقم التانك (مثال: 1)' : 'e.g. 1400'}
                    value={tankNumber}
                    onChange={(e) => setTankNumber(normalizeArabicNumerals(e.target.value))}
                    className={`w-full p-2.5 bg-[#1c2233] border rounded-xl text-white font-mono font-bold text-sm focus:ring-2 focus:outline-none ${
                      isDuplicateTank
                        ? 'border-rose-500 ring-1 ring-rose-500 text-rose-300'
                        : isSkippingSerial
                        ? 'border-amber-400 ring-1 ring-amber-400 text-amber-200'
                        : 'border-slate-700 focus:ring-blue-500'
                    }`}
                  />

                  {/* Duplicate Alert Banner */}
                  {isDuplicateTank && (
                    <div
                      className="p-2.5 bg-rose-950/80 border border-rose-500/60 text-rose-200 rounded-xl text-[11px] font-bold flex items-center gap-1.5 animate-in fade-in"
                      title={isAr ? 'هذا التانك مسجل مسبقاً (سيريال مكرر)' : 'Duplicate completed tank serial'}
                    >
                      <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
                      <span>{isAr ? 'سيريال مكرر' : 'Duplicate Serial'}</span>
                    </div>
                  )}

                  {/* Skipping Alert Banner */}
                  {!isDuplicateTank && isSkippingSerial && (
                    <div
                      className="p-2.5 bg-amber-950/80 border border-amber-500/60 text-amber-200 rounded-xl text-[11px] font-bold flex items-center gap-1.5 animate-in fade-in"
                      title={isAr ? `تم تخطي التسلسل المتوقع (#${nextRecommendedSerial})` : `Expected sequence is #${nextRecommendedSerial}`}
                    >
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                      <span>{isAr ? `تخطي التسلسل (#${nextRecommendedSerial})` : `Sequence Gap (#${nextRecommendedSerial})`}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Field 5: صورة التانك (Displayed & Mandatory ONLY if Tank Serial is Required) */}
              {requiresTankSerial && (
                <div className="space-y-1.5">
                  <label
                    className="block text-[11px] font-bold text-slate-300 flex items-center gap-1"
                    title={isAr ? 'صورة التانك حقل إلزامي' : 'Tank photo is required'}
                  >
                    <Camera className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                    <span>{isAr ? 'صورة التانك *' : 'Tank Photo *'}</span>
                  </label>

                  <div className="p-3 bg-[#1c2233] border-2 border-dashed border-slate-700 rounded-2xl flex items-center justify-center text-center">
                    {tankImage ? (
                      <div className="relative w-full h-24 rounded-xl overflow-hidden group">
                        <img src={tankImage} alt="Tank" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setTankImage('')}
                          className="absolute top-1 end-1 p-1 bg-rose-600 text-white rounded-full text-xs cursor-pointer shadow"
                          title={isAr ? 'إزالة الصورة' : 'Remove Photo'}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <label
                        className="w-full py-2 flex items-center justify-center gap-2 text-slate-400 hover:text-white cursor-pointer transition"
                        title={isAr ? 'التقاط صورة التانك بالكاميرا' : 'Capture tank photo with camera'}
                      >
                        <Camera className="h-4 w-4 text-blue-400" />
                        <span className="text-xs font-bold">{isAr ? 'التقاط صورة بالكاميرا' : 'Capture Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const compressed = await compressImage(file);
                              setTankImage(compressed);
                            } catch (err) {
                              console.error('Error compressing photo:', err);
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* Modal Actions */}
              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  className="py-2.5 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 rounded-xl text-xs font-bold border border-slate-700 transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={isSaving || (requiresTankSerial && isDuplicateTank)}
                  className="py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-extrabold transition cursor-pointer shadow-lg shadow-emerald-600/30 disabled:opacity-40"
                >
                  {isAr ? 'حفظ' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. SHIFT HANDOVER MODAL (تسليم الوردية ومطابقة ملصق السيريال)              */}
      {/* ========================================================================= */}
      {showHandoverModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-xl">
                  <Flag className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'تصوير ملصق السيريال التالي وتأكيد عدم وجود فجوات في التسلسل' : 'Capture next serial sticker to verify sequence continuity'}
                >
                  <h3 className="text-sm font-extrabold text-white">
                    {isAr ? 'تسليم الوردية' : 'Shift Handover'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHandoverModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveShiftHandover} className="space-y-4 text-xs">
              {/* Photo of next label */}
              <div className="space-y-1.5">
                <label
                  className="block text-[11px] font-bold text-slate-300 flex items-center gap-1"
                  title={isAr ? 'صورة ملصق السيريال التالي إلزامية' : 'Next serial sticker photo is mandatory'}
                >
                  <Camera className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>{isAr ? 'صورة الملصق *' : 'Sticker Photo *'}</span>
                </label>

                <div className="p-3 bg-[#1c2233] border-2 border-dashed border-slate-700 rounded-2xl flex items-center justify-center text-center">
                  {handoverData.labelImage ? (
                    <div className="relative w-full h-28 rounded-xl overflow-hidden group">
                      <img src={handoverData.labelImage} alt="Next Sticker" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setHandoverData({ ...handoverData, labelImage: '' })}
                        className="absolute top-1 end-1 p-1 bg-rose-600 text-white rounded-full text-xs cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <label
                      className="w-full py-3 flex items-center justify-center gap-2 text-slate-400 hover:text-white cursor-pointer transition"
                      title={isAr ? 'التقاط صورة ملصق السيريال التالي بالكاميرا' : 'Capture next serial sticker photo with camera'}
                    >
                      <Camera className="h-5 w-5 text-amber-400" />
                      <span className="text-xs font-bold">{isAr ? 'التقاط صورة بالكاميرا' : 'Capture Sticker'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImage(file);
                            setHandoverData((prev) => ({ ...prev, labelImage: compressed }));
                          } catch (err) {
                            console.error('Error compressing sticker photo:', err);
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Number verification */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    className="block text-[11px] font-bold text-slate-300"
                    title={isAr ? 'رقم السيريال المقروء من الملصق التالي' : 'Serial number read from the next sticker'}
                  >
                    {isAr ? 'رقم الملصق *' : 'Sticker Serial *'}
                  </label>
                  <span className="font-mono text-[10px] text-blue-400 font-bold">
                    {isAr ? `المتوقع: #${nextRecommendedSerial}` : `Expected: #${nextRecommendedSerial}`}
                  </span>
                </div>

                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  required
                  placeholder={isAr ? `${nextRecommendedSerial}` : `${nextRecommendedSerial}`}
                  value={handoverData.enteredSerial}
                  onChange={(e) => setHandoverData({ ...handoverData, enteredSerial: normalizeArabicNumerals(e.target.value) })}
                  className="w-full p-2.5 bg-[#1c2233] border border-slate-700 rounded-xl text-white font-mono font-extrabold text-base text-center focus:ring-2 focus:ring-amber-500 focus:outline-none"
                />

                {/* Alignment Feedback */}
                {handoverData.enteredSerial && (
                  Number(handoverData.enteredSerial) === nextRecommendedSerial ? (
                    <div
                      className="p-2 bg-emerald-950/80 border border-emerald-500/50 text-emerald-300 rounded-xl text-[11px] font-bold flex items-center gap-1.5"
                      title={isAr ? 'مطابق تماماً لتسلسل النظام التالي' : 'Sticker matches expected sequence'}
                    >
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      <span>{isAr ? 'مطابق للتسلسل' : 'Sequence Matched'}</span>
                    </div>
                  ) : (
                    <div
                      className="p-2 bg-amber-950/80 border border-amber-500/50 text-amber-200 rounded-xl text-[11px] font-bold flex items-center gap-1.5"
                      title={isAr ? `عدم تطابق (المدخل: #${handoverData.enteredSerial} | المتوقع: #${nextRecommendedSerial})` : `Mismatch: entered #${handoverData.enteredSerial} vs expected #${nextRecommendedSerial}`}
                    >
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                      <span>{isAr ? `عدم تطابق (#${handoverData.enteredSerial} ≠ #${nextRecommendedSerial})` : `Mismatch (#${handoverData.enteredSerial} ≠ #${nextRecommendedSerial})`}</span>
                    </div>
                  )
                )}
              </div>

              {/* Handover notes */}
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-slate-300">
                  {isAr ? 'ملاحظات' : 'Notes'}
                </label>
                <input
                  type="text"
                  placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
                  value={handoverData.notes}
                  onChange={(e) => setHandoverData({ ...handoverData, notes: e.target.value })}
                  className="w-full p-2 bg-[#1c2233] border border-slate-700 rounded-xl text-slate-200 text-xs focus:ring-2 focus:ring-amber-500"
                />
              </div>

              {/* Modal Actions */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowHandoverModal(false)}
                  className="py-2.5 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 rounded-xl text-xs font-bold border border-slate-700 transition"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={isSaving || !handoverData.labelImage}
                  className="py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold transition shadow-md disabled:opacity-40"
                >
                  {isAr ? 'توثيق التسليم' : 'Submit Handover'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. TANK AUDIT TRAIL TIMELINE MODAL                                        */}
      {/* ========================================================================= */}
      {showAuditModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto max-h-[85vh] flex flex-col justify-between overflow-hidden">
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-brand-600/20 text-blue-400 border border-blue-500/30 rounded-xl">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      {isAr ? 'سجل التدقيق' : 'Audit Log'}
                    </h3>
                    {showAuditModal.tankNumber && (
                      <CopyableCode
                        code={`#${showAuditModal.tankNumber}`}
                        className="text-blue-300 hover:text-blue-200 font-bold"
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-[10px] text-slate-300 font-bold">{showAuditModal.shortName}</span>
                    <CopyableCode
                      code={showAuditModal.lotNumber || showAuditModal.id}
                      className="text-slate-400 hover:text-slate-200"
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuditModal(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Sensitive Data: Formulating Raw Materials Breakdown (General Admin or authorized only) */}
            {canViewRMaterialLots && Array.isArray(showAuditModal.rMaterialLots) && showAuditModal.rMaterialLots.length > 0 && (
              <div className="p-3 bg-[#171c2b] border border-cyan-900/40 rounded-2xl space-y-1.5 text-xs shrink-0">
                <div
                  className="flex items-center justify-between text-[10px] text-cyan-400 font-bold border-b border-slate-800 pb-1"
                  title={isAr ? 'الخامات الأولية المكونة ولوطاتها لهذه التشغيلة' : 'Formulating raw materials and LOTs for this batch'}
                >
                  <span className="flex items-center gap-1">
                    <Boxes className="h-3.5 w-3.5 text-cyan-400" />
                    <span>{isAr ? 'خامات التشغيل' : 'R-Materials'}</span>
                  </span>
                  <span className="text-[10px] px-1.5 py-0.2 bg-cyan-950/80 text-cyan-300 rounded border border-cyan-800/50 font-mono font-bold">
                    {showAuditModal.rMaterialLots.length} {isAr ? 'خامات' : 'items'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {showAuditModal.rMaterialLots.map((r, rIdx) => (
                    <div
                      key={rIdx}
                      className="inline-flex items-center gap-1.5 px-2 py-1 bg-[#131722] text-slate-200 rounded-xl font-mono text-[10px] border border-slate-700/80 shadow-2xs"
                    >
                      <span className="font-bold text-slate-400">{r.nameAr ? r.nameAr.slice(0, 10) : r.itemId}:</span>
                      {r.lotNumber ? (
                        <span className="px-1.5 py-0.2 bg-purple-950/80 border border-purple-700/50 rounded">
                          <CopyableCode
                            code={r.lotNumber}
                            className="text-purple-300 hover:text-purple-200 font-black"
                          />
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.2 bg-purple-950/80 text-purple-300 border border-purple-700/50 rounded font-black">—</span>
                      )}
                      {r.qtySmallUnits > 0 && (
                        <span className="text-slate-400 font-sans text-[10px]">
                          ({Number(r.qtySmallUnits).toLocaleString()} {r.smallUnit || 'كجم'})
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Timeline Event List */}
            <div className="flex-1 space-y-2.5 overflow-y-auto pe-1 text-xs">
              {(!showAuditModal.auditTrail || showAuditModal.auditTrail.length === 0) ? (
                <div className="p-6 text-center text-slate-500 text-xs italic">
                  {isAr ? 'لا توجد حركات' : 'No entries'}
                </div>
              ) : (
                showAuditModal.auditTrail.map((entry, idx) => (
                  <div key={idx} className="p-3 bg-[#1c2233] rounded-2xl border border-slate-800 space-y-1.5">
                    <div className="flex justify-between items-center font-bold">
                      <span className="text-blue-400 bg-blue-950/60 px-2 py-0.5 rounded-lg border border-blue-500/30 text-[10px]">
                        {isAr ? entry.actionLabelAr || entry.action : entry.actionLabelEn || entry.action}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {new Date(entry.timestamp).toLocaleString(isAr ? 'ar-EG' : 'en-US', { hour12: true })}
                      </span>
                    </div>

                    <p className="text-slate-200 text-xs font-semibold">{entry.summary}</p>
                    <span className="text-[10px] text-slate-400 block font-semibold">
                      {isAr ? 'المسؤول:' : 'By:'} <b className="text-slate-300">{entry.user}</b>
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowAuditModal(null)}
                className="px-5 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-slate-200 rounded-xl text-xs font-bold"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. COMPREHENSIVE CONFIGURATOR MODAL (SERIAL, M-ITEMS & RECIPES ORDER)     */}
      {/* ========================================================================= */}
      {showConfigModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-brand-600/20 text-blue-400 border border-blue-500/30 rounded-xl shrink-0">
                  <Settings2 className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'تحديد السيريال الافتتاحي، ترتيب ظهور الخامات (M)، وترتيب أزرار طرق التحضير' : 'Set starting serial, M-items display order, and recipe preparation sequence'}
                >
                  <h3 className="text-sm font-extrabold text-white">
                    {isAr ? 'إعدادات التانكات' : 'Tank Settings'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSerialConfig} className="space-y-4 text-xs">
              {/* SECTION 1: Starting Serial Number */}
              <div className="p-3.5 bg-[#1c2233] border border-slate-800 rounded-2xl space-y-2">
                <label
                  className="block text-[11px] font-bold text-slate-300 flex items-center justify-between"
                  title={isAr ? 'رقم السيريال الافتتاحي للتانكات' : 'Starting serial number for tanks'}
                >
                  <span className="flex items-center gap-1.5">
                    <Hash className="h-3.5 w-3.5 text-blue-400" />
                    <span>{isAr ? 'السيريال الافتتاحي *' : 'Starting Serial *'}</span>
                  </span>
                  <span className="text-[10px] text-blue-400 font-mono">#{configSerialInput}</span>
                </label>

                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  required
                  value={configSerialInput}
                  onChange={(e) => setConfigSerialInput(normalizeArabicNumerals(e.target.value))}
                  className="w-full p-2.5 bg-[#131722] border border-slate-700 rounded-xl font-mono font-extrabold text-center text-base text-blue-400 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              {/* SECTION 2: Reorder M-Items (Drag-Free Steppers) */}
              <div className="p-3.5 bg-[#1c2233] border border-slate-800 rounded-2xl space-y-2">
                <div
                  className="flex items-center justify-between border-b border-slate-800 pb-2"
                  title={isAr ? 'ترتيب ظهور الخامات المصنعة (M) في نافذة التسجيل' : 'Display order of M-items in registration modal'}
                >
                  <span className="font-extrabold text-slate-200 flex items-center gap-1.5">
                    <Boxes className="h-3.5 w-3.5 text-blue-400" />
                    <span>{isAr ? 'ترتيب الخامات' : 'M-Items Order'}</span>
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {configMItemsList.length} {isAr ? 'خامات' : 'Items'}
                  </span>
                </div>

                <div className="space-y-1.5 max-h-48 overflow-y-auto pe-1">
                  {configMItemsList.map((item, idx) => (
                    <div
                      key={item.code}
                      className="p-2 bg-[#131722] border border-slate-700/80 rounded-xl flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-lg bg-slate-800 text-slate-300 font-mono font-bold text-[10px] flex items-center justify-center border border-slate-700">
                          {idx + 1}
                        </span>
                        <div>
                          <span className="font-bold text-white block text-xs">{item.shortName || item.nameAr}</span>
                          <CopyableCode
                            code={item.code}
                            className="text-slate-400 hover:text-slate-200"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveMItem(idx, -1)}
                          className="p-1 bg-[#1c2233] hover:bg-[#2a3246] text-slate-300 rounded-lg disabled:opacity-20 cursor-pointer border border-slate-700 transition"
                          title={isAr ? 'تقديم الترتيب للأمام' : 'Move Up'}
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === configMItemsList.length - 1}
                          onClick={() => handleMoveMItem(idx, 1)}
                          className="p-1 bg-[#1c2233] hover:bg-[#2a3246] text-slate-300 rounded-lg disabled:opacity-20 cursor-pointer border border-slate-700 transition"
                          title={isAr ? 'تأخير الترتيب للخلف' : 'Move Down'}
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* SECTION 3: Reorder Preparation Recipes per M-Item */}
              <div className="p-3.5 bg-[#1c2233] border border-slate-800 rounded-2xl space-y-2.5">
                <div
                  className="flex items-center justify-between border-b border-slate-800 pb-2"
                  title={isAr ? 'ترتيب أزرار طرق التحضير لكل خامة' : 'Display order of preparation methods per material'}
                >
                  <span className="font-extrabold text-slate-200 flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-blue-400" />
                    <span>{isAr ? 'ترتيب التحضير' : 'Prep Order'}</span>
                  </span>
                </div>

                {/* Select target M-Item to arrange its recipes */}
                <div className="grid grid-cols-4 gap-1.5">
                  {configMItemsList.map((item) => {
                    const isSelected = configSelectedMItemCode === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => setConfigSelectedMItemCode(item.code)}
                        className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition text-center truncate ${
                          isSelected
                            ? 'bg-brand-600 text-white border border-blue-400 shadow-sm'
                            : 'bg-[#131722] text-slate-400 hover:text-white border border-slate-700'
                        }`}
                      >
                        {item.shortName || item.nameAr}
                      </button>
                    );
                  })}
                </div>

                {/* Recipe list for active selected M-item */}
                {(() => {
                  const allItemRecipes = intermediateRecipes.filter((r) => r.targetItemId === configSelectedMItemCode);
                  const recipeCodesOrdered = configRecipeOrders[configSelectedMItemCode] || [];

                  // Map ordered codes to full recipe objects
                  const orderedRecipeObjects = [];
                  recipeCodesOrdered.forEach((code) => {
                    const found = allItemRecipes.find((r) => r.code === code);
                    if (found) orderedRecipeObjects.push(found);
                  });
                  allItemRecipes.forEach((r) => {
                    if (!orderedRecipeObjects.some((obj) => obj.code === r.code)) {
                      orderedRecipeObjects.push(r);
                    }
                  });

                  return orderedRecipeObjects.length === 0 ? (
                    <div className="p-4 bg-[#131722] rounded-xl border border-slate-800 text-center text-slate-500 text-[11px] italic">
                      {isAr ? 'لا توجد تركيبات' : 'No recipes'}
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto pe-1">
                      {orderedRecipeObjects.map((rec, rIdx) => (
                        <div
                          key={rec.code}
                          className="p-2 bg-[#131722] border border-slate-700/80 rounded-xl flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-lg bg-blue-950/60 text-blue-400 font-mono font-bold text-[10px] flex items-center justify-center border border-blue-500/30">
                              {rIdx + 1}
                            </span>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-extrabold text-white text-xs truncate max-w-[180px]">
                                  {rec.nameAr || rec.prepCode}
                                </span>
                                {rec.prepCode && (
                                  <span className="bg-blue-950/60 px-1.5 py-0.2 rounded border border-blue-500/30">
                                    <CopyableCode
                                      code={rec.prepCode}
                                      className="text-blue-400 hover:text-blue-300 font-bold"
                                    />
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={rIdx === 0}
                              onClick={() => handleMoveRecipe(configSelectedMItemCode, rIdx, -1)}
                              className="p-1 bg-[#1c2233] hover:bg-[#2a3246] text-slate-300 rounded-lg disabled:opacity-20 cursor-pointer border border-slate-700 transition"
                              title={isAr ? 'تقديم الترتيب' : 'Move Up'}
                            >
                              <ChevronUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={rIdx === orderedRecipeObjects.length - 1}
                              onClick={() => handleMoveRecipe(configSelectedMItemCode, rIdx, 1)}
                              className="p-1 bg-[#1c2233] hover:bg-[#2a3246] text-slate-300 rounded-lg disabled:opacity-20 cursor-pointer border border-slate-700 transition"
                              title={isAr ? 'تأخير الترتيب' : 'Move Down'}
                            >
                              <ChevronDown className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>

              {/* Modal Actions */}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="px-4 py-2 bg-[#1c2233] border border-slate-700 rounded-xl text-slate-300 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-brand-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-md shadow-blue-600/30 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>{isAr ? 'حفظ الإعدادات' : 'Save Settings'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. QA ANALYSIS MODAL                                                      */}
      {/* ========================================================================= */}
      {showQAModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 rounded-xl">
                  <Activity className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'تسجيل نتائج الفحص المعملي وتوثيق الصورة' : 'Record lab inspection results and photo evidence'}
                >
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-white">
                      {isAr ? 'فحص الجودة' : 'QA Analysis'}
                    </h3>
                    <CopyableCode
                      code={showQAModal.tankNumber ? `#${showQAModal.tankNumber}` : (showQAModal.lotNumber || showQAModal.id)}
                      className="text-indigo-300 hover:text-indigo-200 font-bold"
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {showQAModal.shortName}
                  </span>
                </div>
              </div>
              <button onClick={() => setShowQAModal(null)} className="p-1.5 text-slate-400 hover:text-white rounded-xl">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveQA} className="space-y-3.5 text-xs">
              {/* Concentration (Required) & Oxidation (Optional: 500-1500) */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-300 mb-1">
                    {isAr ? 'التركيز % *' : 'Conc % *'}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    placeholder="5.25"
                    value={qaFormData.concentration}
                    onChange={(e) => setQaFormData({ ...qaFormData, concentration: normalizeArabicNumerals(e.target.value) })}
                    className="w-full p-2.5 bg-[#1c2233] border border-slate-700 rounded-xl font-mono font-bold text-center text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    className="block font-bold text-slate-300 mb-1 flex items-center justify-between"
                    title={isAr ? 'اختياري: قيمة بين 500 و 1500' : 'Optional: value between 500 and 1500'}
                  >
                    <span>{isAr ? 'الأكسدة' : 'Oxidation'}</span>
                    <span className="text-[10px] text-slate-400 font-mono">500-1500</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g. 750"
                    value={qaFormData.oxidation}
                    onChange={(e) => setQaFormData({ ...qaFormData, oxidation: normalizeArabicNumerals(e.target.value) })}
                    className="w-full p-2.5 bg-[#1c2233] border border-slate-700 rounded-xl font-mono font-bold text-center text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Lab Photo Capture Canvas (MANDATORY) */}
              <div className="space-y-1.5">
                <label
                  className="block font-bold text-slate-300 flex items-center justify-between"
                  title={isAr ? 'صورة فحص أو شريط المعمل إلزامية' : 'Lab test strip or report photo is required'}
                >
                  <span className="flex items-center gap-1">
                    <Camera className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    <span>{isAr ? 'صورة الفحص *' : 'Lab Photo *'}</span>
                  </span>
                  {qaFormData.labImage && (
                    <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                      <Check className="h-3 w-3" />
                      <span>{isAr ? 'تم الإرفاق' : 'Attached'}</span>
                    </span>
                  )}
                </label>

                <div className={`p-3 bg-[#1c2233] border-2 border-dashed rounded-2xl flex items-center justify-center text-center transition ${
                  !qaFormData.labImage ? 'border-indigo-500/40 hover:border-indigo-500' : 'border-slate-700'
                }`}>
                  {qaFormData.labImage ? (
                    <div className="relative w-full h-28 rounded-xl overflow-hidden group">
                      <img src={qaFormData.labImage} alt="Lab Test" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setQaFormData({ ...qaFormData, labImage: '' })}
                        className="absolute top-1 end-1 p-1 bg-rose-600 text-white rounded-full text-xs cursor-pointer shadow"
                        title={isAr ? 'إزالة الصورة' : 'Remove'}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <label
                      className="w-full py-3 flex items-center justify-center gap-2 text-slate-400 hover:text-white cursor-pointer transition"
                      title={isAr ? 'التقاط صورة شريط أو تقرير الفحص المعملي بالكاميرا' : 'Capture lab test strip or report photo with camera'}
                    >
                      <Camera className="h-5 w-5 text-indigo-400" />
                      <span className="text-xs font-bold">{isAr ? 'التقاط صورة بالكاميرا' : 'Capture Photo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImage(file);
                            setQaFormData((prev) => ({ ...prev, labImage: compressed }));
                          } catch (err) {
                            console.error('Error compressing lab photo:', err);
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Lab Remarks */}
              <div className="space-y-1">
                <label className="block font-bold text-slate-300">{isAr ? 'ملاحظات' : 'Notes'}</label>
                <input
                  type="text"
                  placeholder={isAr ? 'ملاحظات...' : 'Notes...'}
                  value={qaFormData.notes}
                  onChange={(e) => setQaFormData({ ...qaFormData, notes: e.target.value })}
                  className="w-full p-2.5 bg-[#1c2233] border border-slate-700 rounded-xl text-slate-200 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                />
              </div>

              {/* Modal Actions */}
              <div className="flex justify-end gap-2 pt-2.5 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowQAModal(null)}
                  className="px-4 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 rounded-xl font-bold transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !qaFormData.concentration || !qaFormData.labImage}
                  className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold shadow-md shadow-indigo-600/30 cursor-pointer disabled:opacity-40 transition flex items-center gap-1.5"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{isAr ? 'اعتماد التحليل' : 'Approve QA'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. R-ITEMS STOCK BALANCES MODAL (SOURCE WH VS COMPANY TOTAL)              */}
      {/* ========================================================================= */}
      {showRStockModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-3xl w-full p-5 sm:p-6 shadow-2xl border border-slate-800 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-cyan-600/20 text-cyan-400 border border-cyan-500/30 rounded-xl">
                  <Scale className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'مقارنة الرصيد المتاح بمخزن الصرف وإجمالي مستودعات الشركة (مستبعد منها الخامات الخدمية)' : 'Source Warehouse vs. Total Company inventory balances (excluding utilities)'}
                >
                  <h3 className="text-sm font-extrabold text-white">
                    {isAr ? 'أرصدة الخامات' : 'R-Items Stock'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRStockModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Balances Listing Table */}
            <div className="overflow-x-auto border border-slate-800 rounded-2xl bg-[#1c2233]">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="bg-[#181d2c] text-slate-300 font-bold border-b border-slate-800">
                    <th className="p-3 text-start">{isAr ? 'الخامة' : 'Material'}</th>
                    <th
                      className="p-3 text-center"
                      title={isAr ? 'معدل الشدة بين الوحدة الكبرى والصغرى' : 'Conversion ratio between large and small units'}
                    >
                      {isAr ? 'التعبئة' : 'Pack Ratio'}
                    </th>
                    <th
                      className="p-3 text-center bg-cyan-950/40 border-x border-slate-800 text-cyan-300"
                      title={isAr ? `المتاح بمخزن الصرف (${rItemsStockData[0]?.sourceWhName || 'الخامات'})` : `Available in Source WH (${rItemsStockData[0]?.sourceWhName || 'Raw Materials'})`}
                    >
                      {isAr ? 'مخزن الصرف' : 'Source WH'}
                    </th>
                    <th
                      className="p-3 text-center bg-blue-950/40 text-blue-300"
                      title={isAr ? 'إجمالي الرصيد في كافة مستودعات الشركة' : 'Total balance across all company warehouses'}
                    >
                      {isAr ? 'إجمالي الشركة' : 'Company Total'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {rItemsStockData.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-500 italic">
                        {isAr ? 'لا توجد خامات' : 'No materials'}
                      </td>
                    </tr>
                  ) : (
                    rItemsStockData.map((item) => (
                      <tr key={item.code} className="hover:bg-slate-800/40 transition">
                        <td className="p-3 align-top">
                          <span className="font-bold text-white block">{item.nameAr}</span>
                          <CopyableCode
                            code={item.code}
                            className="text-slate-400 hover:text-slate-200 mt-0.5"
                          />
                        </td>

                        <td className="p-3 align-top text-center font-mono text-[11px] text-slate-400">
                          1 {item.largeUnitName} = {item.packagingRatio} {item.smallUnit}
                        </td>

                        {/* Source WH Column (Large Unit Hero, Small Unit Secondary) */}
                        <td className="p-3 align-top text-center bg-cyan-950/20 border-x border-slate-800 font-mono">
                          <div className="font-black text-cyan-300 text-base">
                            {item.sourceWhLarge.toLocaleString()} <span className="text-[11px] font-sans font-extrabold text-cyan-400">{item.largeUnitName}</span>
                          </div>
                          <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                            = {item.sourceWhSmall.toLocaleString()} {item.smallUnit}
                          </span>
                        </td>

                        {/* Total Company Column (Large Unit Hero, Small Unit Secondary) */}
                        <td className="p-3 align-top text-center bg-blue-950/20 font-mono">
                          <div className="font-black text-blue-300 text-base">
                            {item.totalCompanyLarge.toLocaleString()} <span className="text-[11px] font-sans font-extrabold text-blue-400">{item.largeUnitName}</span>
                          </div>
                          <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                            = {item.totalCompanySmall.toLocaleString()} {item.smallUnit}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowRStockModal(false)}
                className="px-5 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-white rounded-xl text-xs font-bold transition"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 7. HIGH-RESOLUTION IMAGE LIGHTBOX POPOVER                                 */}
      {/* ========================================================================= */}
      {imagePreviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4 z-[99999] animate-in fade-in duration-150"
          onClick={() => setImagePreviewModal(null)}
        >
          <div
            className="bg-[#131722] text-white rounded-3xl max-w-lg w-full p-5 shadow-2xl border border-slate-800 space-y-3 relative flex flex-col items-center max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center w-full border-b border-slate-800 pb-2.5">
              <div>
                <h4 className="text-sm font-extrabold text-white">{imagePreviewModal.title}</h4>
                {imagePreviewModal.subtitle && (
                  <span className="text-[11px] font-mono text-blue-400 font-bold block mt-0.5">
                    {imagePreviewModal.subtitle}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setImagePreviewModal(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="w-full flex-1 flex items-center justify-center bg-black rounded-2xl border border-slate-800 p-2 overflow-hidden min-h-[280px]">
              <img
                src={imagePreviewModal.url}
                alt="Preview"
                className="max-h-[55vh] max-w-full object-contain rounded-xl"
              />
            </div>

            <div className="flex justify-end w-full pt-1">
              <button
                type="button"
                onClick={() => setImagePreviewModal(null)}
                className="px-5 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* GENERAL ADMIN INTERLINKED TANK REVERSAL & DEPENDENCY MODALS (Phase 2)    */}
      {/* ========================================================================= */}

      {/* 1. ADMIN DEPENDENCY BLOCKER MODAL (Strict LIFO Cascade) */}
      {adminDependencyModal.open && adminDependencyModal.tank && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-rose-500/40 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-xl">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'قاعدة الأسبقية الصارمة (Strict Dependency Blocker - LIFO)' : 'Strict LIFO Cascade Policy Active'}
                >
                  <h3 className="font-extrabold text-sm text-white">
                    {isAr ? 'إجراء محظور' : 'Action Blocked'}
                  </h3>
                  <span className="text-[11px] text-rose-400 font-bold">
                    {isAr ? 'تعارض تبعية' : 'Dependency Conflict'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdminDependencyModal({ open: false, tank: null, blockers: [], details: '' })}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {adminDependencyModal.details}
            </p>

            {/* Visual Cascade Tree */}
            <div className="p-3.5 bg-[#171c2b] border border-slate-800 rounded-2xl space-y-2">
              <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                <GitBranch className="h-4 w-4 text-blue-400" />
                <span>{isAr ? 'مسار الارتباط' : 'Dependency Chain'}</span>
              </div>

              <div className="space-y-1.5 text-xs font-mono">
                {/* Tank Level */}
                <div className="flex items-center gap-2 p-2 bg-[#131722] rounded-xl border border-slate-800">
                  <span className="px-1.5 py-0.5 bg-blue-950/80 text-blue-300 border border-blue-800/50 rounded text-[10px] font-bold">
                    {isAr ? 'تانك' : 'Tank'}
                  </span>
                  <CopyableCode
                    code={adminDependencyModal.tank.tankNumber ? `#${adminDependencyModal.tank.tankNumber}` : (adminDependencyModal.tank.lotNumber || adminDependencyModal.tank.id)}
                    className="font-bold text-white hover:text-blue-200 text-xs"
                  />
                  <span className="text-slate-400 font-sans">({adminDependencyModal.tank.itemNameAr})</span>
                </div>

                {/* Vessel Level */}
                <div className="flex items-center gap-2 ps-3 rtl:pe-3 text-slate-500">
                  <CornerDownRight className="h-3.5 w-3.5" />
                  <div className="flex-1 flex items-center gap-2 p-2 bg-[#131722] rounded-xl border border-slate-800 text-slate-300">
                    <span className="px-1.5 py-0.5 bg-indigo-950/80 text-indigo-300 border border-indigo-800/50 rounded text-[10px] font-bold font-sans">
                      {isAr ? 'خزان الصالة' : 'Floor Vessel'}
                    </span>
                    <span className="font-sans text-xs font-bold text-white">{adminDependencyModal.tank.itemNameAr}</span>
                  </div>
                </div>

                {/* Pallet Blocker Rows */}
                {(adminDependencyModal.blockers || []).map((b, bIdx) => (
                  <div key={bIdx} className="flex items-center gap-2 ps-6 rtl:pe-6 text-rose-400">
                    <CornerDownRight className="h-3.5 w-3.5" />
                    <div className="flex-1 p-2 bg-rose-950/30 rounded-xl border border-rose-800/40 text-rose-200 font-sans text-xs">
                      <div className="font-bold flex items-center justify-between">
                        <span>{isAr ? b.titleAr : b.titleEn}</span>
                        {b.consumedLiters > 0 && (
                          <span className="font-mono text-[10px] bg-rose-900/60 px-1.5 py-0.5 rounded border border-rose-700/50 font-bold text-rose-300">
                            {b.consumedLiters.toLocaleString()} L
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-rose-300 mt-1 leading-relaxed">
                        {isAr ? b.messageAr : b.messageEn}
                      </div>
                      {b.actionType && (
                        <div className="mt-2 pt-1.5 border-t border-rose-800/40 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              window.dispatchEvent(new CustomEvent('app_navigate_tab', {
                                detail: {
                                  tab: 'work_orders',
                                  orderNumber: b.orderNumber,
                                }
                              }));
                              setAdminDependencyModal({ open: false, tank: null, blockers: [], details: '' });
                            }}
                            className="px-2.5 py-1 bg-white hover:bg-rose-100 text-rose-900 border border-rose-300 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>{isAr ? b.actionTextAr : b.actionTextEn}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setAdminDependencyModal({ open: false, tank: null, blockers: [], details: '' })}
                className="px-4 py-2 bg-[#1c2233] hover:bg-[#252c3d] text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. ADMIN TANK REVERSAL CONFIRMATION MODAL */}
      {adminReversalModal.open && adminReversalModal.tank && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-[#131722] text-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-purple-500/40 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-purple-500/20 text-purple-400 border border-purple-500/30 rounded-xl">
                  <RotateCcw className="h-5 w-5" />
                </div>
                <div
                  title={isAr ? 'عكس خامات التحضير وتفريغ الخزان وتوثيق السجل' : 'Rollback raw materials, floor storage, and log audit'}
                >
                  <div className="flex items-center gap-2">
                    <h3 className="font-extrabold text-sm text-white">
                      {isAr ? 'إلغاء إداري' : 'Admin Reversal'}
                    </h3>
                    <CopyableCode
                      code={adminReversalModal.tank.tankNumber ? `#${adminReversalModal.tank.tankNumber}` : (adminReversalModal.tank.lotNumber || adminReversalModal.tank.id)}
                      className="text-purple-300 hover:text-purple-200 font-bold"
                    />
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={adminReversalModal.isSubmitting}
                onClick={() => setAdminReversalModal({ open: false, tank: null, reason: '', isSubmitting: false, rawMaterialsToRestore: [], unconsumedVolume: 0, vesselName: '' })}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Tank Summary Header */}
            <div className="p-3 bg-[#171c2b] rounded-2xl border border-slate-800 text-xs space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="font-bold text-white">
                  {adminReversalModal.tank.itemNameAr}
                </span>
                <span className="font-mono font-bold text-slate-300">
                  {adminReversalModal.tank.producedQty || adminReversalModal.tank.yieldVolume || 1000} L
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CopyableCode
                  code={adminReversalModal.tank.lotNumber || adminReversalModal.tank.id}
                  className="text-purple-400 hover:text-purple-300"
                />
              </div>
              {adminReversalModal.unconsumedVolume > 0 && (
                <div className="text-[11px] text-amber-400 font-medium pt-1 border-t border-slate-800 flex items-start gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{isAr ? `سيتم خصم (${adminReversalModal.unconsumedVolume.toLocaleString()} لتر) المتبقية تلقائياً من خزان صالة الإنتاج (${adminReversalModal.vesselName || ''}).` : `Remaining ${adminReversalModal.unconsumedVolume.toLocaleString()} L will be removed from floor storage vessel.`}</span>
                </div>
              )}
            </div>

            {/* Constituent Raw Materials To Restore */}
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-bold text-slate-300 flex items-center justify-between"
                title={isAr ? 'الخامات الأولية المستردة لمخزن الصرف (R-Materials)' : 'Raw materials to be restored to source warehouse'}
              >
                <span>{isAr ? 'الخامات المستردة' : 'Restored Materials'}</span>
                <span className="font-mono text-purple-400 text-[10px]">
                  ({adminReversalModal.rawMaterialsToRestore.length} {isAr ? 'بنود' : 'items'})
                </span>
              </div>
              <div className="max-h-36 overflow-y-auto border border-slate-800 rounded-xl divide-y divide-slate-800/70 text-xs font-mono">
                {adminReversalModal.rawMaterialsToRestore.length === 0 ? (
                  <div
                    className="p-2.5 text-center text-slate-500 font-sans text-xs italic"
                    title={isAr ? 'سيتم استرجاع الخامات وفق نسب معادلة التحضير المعتمدة' : 'Raw materials will be restored based on approved BOM'}
                  >
                    {isAr ? 'حسب معادلة التحضير' : 'Per approved BOM'}
                  </div>
                ) : (
                  adminReversalModal.rawMaterialsToRestore.map((rm, rmIdx) => (
                    <div key={rmIdx} className="p-2 bg-[#171c2b] flex items-center justify-between">
                      <div className="font-sans font-medium text-slate-200 flex items-center gap-1.5">
                        <span>{rm.nameAr}</span>
                        <CopyableCode
                          code={rm.lotNumber}
                          className="text-slate-400 hover:text-slate-200"
                        />
                      </div>
                      <div className="font-bold text-emerald-400">
                        +{rm.quantity.toLocaleString()} {rm.unit}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Reason Textarea */}
            <div className="space-y-1.5">
              <label
                className="block font-bold text-slate-300 text-xs flex items-center gap-1"
                title={isAr ? 'إلزامي للتوثيق المحاسبي — 5 أحرف على الأقل' : 'Mandatory for audit — at least 5 characters'}
              >
                <span>{isAr ? 'سبب الإلغاء *' : 'Reason *'}</span>
              </label>
              <textarea
                required
                rows={2}
                value={adminReversalModal.reason}
                onChange={(e) => setAdminReversalModal((prev) => ({ ...prev, reason: e.target.value }))}
                placeholder={isAr ? 'اكتب سبب الإلغاء...' : 'Enter reversal reason...'}
                className="w-full p-2.5 bg-[#171c2b] border border-slate-700 rounded-xl text-white text-xs focus:ring-2 focus:ring-purple-500 font-medium placeholder-slate-500"
              />
            </div>

            <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                disabled={adminReversalModal.isSubmitting}
                onClick={() => setAdminReversalModal({ open: false, tank: null, reason: '', isSubmitting: false, rawMaterialsToRestore: [], unconsumedVolume: 0, vesselName: '' })}
                className="px-4 py-2 border border-slate-700 rounded-xl text-slate-300 text-xs font-bold hover:bg-slate-800 transition cursor-pointer"
              >
                {isAr ? 'تراجع' : 'Cancel'}
              </button>

              <button
                type="button"
                disabled={adminReversalModal.isSubmitting || !adminReversalModal.reason || adminReversalModal.reason.trim().length < 5}
                onClick={handleExecuteAdminTankReversal}
                className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{adminReversalModal.isSubmitting ? (isAr ? 'جاري التنفيذ...' : 'Processing...') : (isAr ? 'تأكيد الإلغاء' : 'Confirm Reversal')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}