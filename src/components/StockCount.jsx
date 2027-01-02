import React, { useState, useEffect, useMemo } from 'react';
import RowActionMenu from './RowActionMenu';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import SplitUploadQrButton from './SplitUploadQrButton';
import { useTranslation } from 'react-i18next';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import { db, functions, fileToDataUrl } from '../firebase';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  serverTimestamp
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { canAccessAction, isTabReadOnly } from '../config/appArchitecture';
import {
  ClipboardCheck,
  Plus,
  Search,
  Download,
  UploadCloud,
  Printer,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Paperclip,
  Eye,
  Trash2,
  Edit3,
  History,
  X,
  Sparkles,
  ShieldCheck,
  Lock,
  ChevronRight,
  Warehouse,
  Boxes,
  Tag,
  Clock,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Image as ImageIcon,
  ExternalLink,
  CheckSquare,
  Square,
  Layers,
  Check,
  Send,
  SlidersHorizontal,
  FileUp,
  Filter,
  CheckCheck,
  CreditCard,
  Receipt,
  Building2,
  Sliders
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import SearchableSelect from './SearchableSelect';
import VariantComboBox from './VariantComboBox';
import VariantIdentifierChip from './VariantIdentifierChip';
import CopyableCode from './CopyableCode';
import {
  buildLiveStockMatrix,
  matchWarehouse,
  formatLotLabel,
  formatVariantLabel,
  formatLotDate,
  formatQuantity,
  resolveItemAllowFractions
} from '../utils/stockResolver';
import { exportSheetsToXlsx, readXlsxBufferToRows } from '../utils/excelWorkbook';
import { useNotification } from '../context/NotificationContext';
import { createActionRequired, completeActionRequired } from '../utils/notificationEngine';
import HairlineEmptyState from './HairlineEmptyState';

// 5-Priority Hierarchical Sorting Helper: Warehouse -> Category -> Item -> Variant -> Lot
const sortStockCountLines = (lines = []) => {
  return [...lines].sort((a, b) => {
    // 1. Warehouse
    const whA = String(a.warehouseCode || a.warehouseId || '');
    const whB = String(b.warehouseCode || b.warehouseId || '');
    const whCmp = whA.localeCompare(whB, undefined, { numeric: true });
    if (whCmp !== 0) return whCmp;

    // 2. Category
    const catA = Number(a.categoryId || 0);
    const catB = Number(b.categoryId || 0);
    if (catA !== catB) return catA - catB;

    // 3. Item Code / ID
    const itemA = String(a.itemCode || a.itemId || '');
    const itemB = String(b.itemCode || b.itemId || '');
    const itemCmp = itemA.localeCompare(itemB, undefined, { numeric: true });
    if (itemCmp !== 0) return itemCmp;

    // 4. Variant Code
    const varA = String(a.variantCode || '');
    const varB = String(b.variantCode || '');
    const varCmp = varA.localeCompare(varB, undefined, { numeric: true });
    if (varCmp !== 0) return varCmp;

    // 5. Lot Number (FIFO Chronological)
    const lotA = String(a.lotNumber || '');
    const lotB = String(b.lotNumber || '');
    return lotA.localeCompare(lotB, undefined, { numeric: true });
  });
};

export default function StockCount({ currentUser = {}, permissions = null }) {
  const { showAlert, showConfirm, showToast } = useNotification();
  const { companyProfile } = useCompanyProfile();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';

  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';
  const isReadOnlyCount = isTabReadOnly(permissions, 'stock_count', currentUser);
  const canCreateCount = !isReadOnlyCount && (isGeneralAdmin || canAccessAction(permissions, 'stock_count', 'canCreate', currentUser));
  const canAdjustCount = !isReadOnlyCount && (isGeneralAdmin || canAccessAction(permissions, 'stock_count', 'canApprove', currentUser));
  const currentUserId = currentUser?.id || currentUser?.uid || '';
  const currentUserName = isAr ? (currentUser?.nameAr || 'المسؤول') : (currentUser?.name || 'Authorized User');
  const canViewPrices = permissions ? permissions.sensitive?.canViewPrices !== false : true;

  // Cloud Collections State
  const [sessions, setSessions] = useState([]);
  const [itemsMaster, setItemsMaster] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [goodsReceipts, setGoodsReceipts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [transformations, setTransformations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [suppliersList, setSuppliersList] = useState([]);
  const [loading, setLoading] = useState(true);

  useRecordDeepLinkTarget({
    routeTabId: 'stock_count',
    loading,
    hasRecord: (id) => sessions.some((s) => s.id === id),
    onNotFound: (id) => {
      showToast?.(isAr ? `جلسة الجرد (${id}) غير موجودة` : `Stock count session (${id}) was not found`, 'warning');
    },
  });

  // Active UI & Modals State
  const [activeSession, setActiveSession] = useState(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditLineModal, setShowEditLineModal] = useState(null); // { session, line, lineIndex }
  const [showAttachmentModal, setShowAttachmentModal] = useState(null);
  const [showSessionAuditModal, setShowSessionAuditModal] = useState(null); // Session Audit Trail Modal
  const [showLineHistoryModal, setShowLineHistoryModal] = useState(null); // Row-Level History Modal
  const [printSessionData, setPrintSessionData] = useState(null);

  // Direct Stock & Lot Level Adjustment State
  const [showDirectAdjModal, setShowDirectAdjModal] = useState(false);
  const [isSavingDirectAdj, setIsSavingDirectAdj] = useState(false);
  const [directAdjForm, setDirectAdjForm] = useState({
    warehouseId: '',
    itemId: '',
    variantCode: '',
    lotMode: 'existing', // 'existing' | 'new'
    selectedLotNumber: '',
    newLotNumber: '',
    bookSmallQty: 0,
    actualLargeQty: '',
    actualSmallRemainingQty: '',
    actualSmallQty: '',
    unitCost: '',
    supplierId: '',
    supplierName: '',
    affectSupplierBalance: false, // Default: No effect on supplier due balance
    supplierBatchNo: '',
    productionDate: '',
    expiryDate: '',
    reason: '',
  });

  // Helper: Create Structured Audit Log Entry
  const createAuditLog = (action, actionAr, actionEn, details = {}) => {
    const now = new Date();
    return {
      id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      action,
      actionAr,
      actionEn,
      user: currentUserName,
      userId: currentUserId,
      timestamp: now.toISOString(),
      displayDate: now.toISOString().split('T')[0],
      displayTime: now.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' }),
      details,
    };
  };

  // Filters inside active session review
  const [varianceFilter, setVarianceFilter] = useState('all'); // 'all' | 'variance_only' | 'surplus' | 'deficit' | 'matched' | 'uncounted'
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [selectedLineIndices, setSelectedLineIndices] = useState([]);
  const [isProcessingApproval, setIsProcessingApproval] = useState(false);

  // -------------------------------------------------------------
  // SMART CASCADING SCOPE FORM STATE (Multi-Select at all levels)
  // -------------------------------------------------------------
  const [scopeWarehouses, setScopeWarehouses] = useState(['all']);
  const [scopeCategories, setScopeCategories] = useState(['all']);
  const [scopeItems, setScopeItems] = useState(['all']);
  const [scopeVariants, setScopeVariants] = useState(['all']);
  const [scopeLots, setScopeLots] = useState(['all']);
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  const [lotSearchQuery, setLotSearchQuery] = useState('');
  const [sessionNotes, setSessionNotes] = useState('');

  // Subscribe to Cloud Firestore
  useEffect(() => {
    const unsubSessions = onSnapshot(collection(db, 'stock_counts'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0) - (a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0));
      setSessions(list);
    });

    const unsubItems = onSnapshot(collection(db, 'items'), (snap) => {
      setItemsMaster(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubWh = onSnapshot(collection(db, 'warehouses'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((w) => w.isActive !== false);
      list.sort((a, b) => (a.code || '').localeCompare(b.code || ''));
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

    const unsubCategories = onSnapshot(collection(db, 'categories'), (snap) => {
      setCategories(snap.docs.map((d) => ({ ...d.data(), id: Number(d.id) || d.data().id })));
      setLoading(false);
    });

    const unsubSuppliers = onSnapshot(collection(db, 'suppliers'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, name: d.data().name || d.id, ...d.data() }));
      setSuppliersList(list);
    });

    return () => {
      unsubSessions();
      unsubItems();
      unsubWh();
      unsubGrns();
      unsubTransfers();
      unsubCategories();
      unsubSuppliers();
    };
  }, []);

  // Sync activeSession with fresh Firestore state
  useEffect(() => {
    if (activeSession) {
      const fresh = sessions.find((s) => s.id === activeSession.id);
      if (fresh) setActiveSession(fresh);
    }
  }, [sessions]);

  // Master Live Stock Matrix Engine
  const liveStockMatrix = useMemo(() => {
    return buildLiveStockMatrix({
      itemsMaster,
      warehouses,
      goodsReceipts,
      transfers,
      transformations,
    });
  }, [itemsMaster, warehouses, goodsReceipts, transfers, transformations]);

  const getWarehouseName = (identifier) => {
    if (!identifier || identifier === 'all') return isAr ? 'كافة المستودعات' : 'All Warehouses';
    const wh = warehouses.find((w) => matchWarehouse(identifier, w));
    return wh ? (isAr ? (wh.nameAr || wh.code) : (wh.nameEn || wh.nameAr || wh.code)) : identifier;
  };

  const getCategoryName = (catId) => {
    const cat = categories.find((c) => Number(c.id) === Number(catId));
    return cat ? (isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)) : `Category ${catId || '1'}`;
  };

  // Generate Next Stock Count ID (STK-YYYYMMDD-01)
  const generateNextStockCountId = () => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const datePrefix = `STK-${yyyy}${mm}${dd}`;

    const todaysSessions = sessions.filter((s) => s.id && s.id.startsWith(datePrefix));
    const nextSeq = String(todaysSessions.length + 1).padStart(2, '0');
    return `${datePrefix}-${nextSeq}`;
  };

  // =========================================================================
  // 🔗 SMART SEQUENTIAL CASCADING FILTERS
  // =========================================================================

  // =========================================================================
  // ⚡ DIRECT STOCK & LOT-LEVEL ADJUSTMENT ENGINE
  // =========================================================================
  const handleOpenDirectAdjustment = () => {
    const defaultWh = warehouses[0]?.id || warehouses[0]?.code || '';
    const todayCompact = new Date().toISOString().split('T')[0].replace(/-/g, '');
    setDirectAdjForm({
      warehouseId: defaultWh,
      itemId: '',
      variantCode: '',
      lotMode: 'existing',
      selectedLotNumber: '',
      newLotNumber: `ADJ-LOT-${todayCompact}-${Math.random().toString(36).substr(2, 4).toUpperCase()}`,
      bookSmallQty: 0,
      actualLargeQty: '',
      actualSmallRemainingQty: '',
      actualSmallQty: '',
      unitCost: '',
      supplierId: '',
      supplierName: '',
      affectSupplierBalance: false, // Strictly Default: No effect on supplier balance
      supplierBatchNo: '',
      productionDate: '',
      expiryDate: '',
      reason: '',
    });
    setShowDirectAdjModal(true);
  };

  const handleSaveDirectAdjustment = async (e) => {
    e.preventDefault();
    if (!canAdjustCount) return;
    const {
      warehouseId,
      itemId,
      variantCode,
      lotMode,
      selectedLotNumber,
      newLotNumber,
      actualSmallQty,
      bookSmallQty,
      unitCost,
      supplierId,
      supplierName,
      affectSupplierBalance,
      supplierBatchNo,
      productionDate,
      expiryDate,
      reason,
    } = directAdjForm;

    if (!warehouseId || !itemId || !variantCode) {
      showAlert({ message: isAr ? 'يرجى تحديد المستودع، الخامة، والتنوع.' : 'Please specify warehouse, item, and variation.', variant: 'warning' });
      return;
    }

    const targetLotNumber = lotMode === 'existing' ? selectedLotNumber : newLotNumber.trim();
    if (!targetLotNumber) {
      showAlert({ message: isAr ? 'يرجى تحديد أو إدخال رقم اللوط.' : 'Please specify lot number.', variant: 'warning' });
      return;
    }

    const itemObj = itemsMaster.find((i) => i.code === itemId || i.id === itemId);
    const allowFractions = resolveItemAllowFractions(itemObj);

    if (actualSmallQty === '' || actualSmallQty === null || isNaN(Number(actualSmallQty))) {
      showAlert({ message: isAr ? 'يرجى إدخال الرصيد الفعلي بعد التسوية.' : 'Please enter actual count.', variant: 'warning' });
      return;
    }

    if (!allowFractions && !Number.isInteger(Number(actualSmallQty))) {
      showAlert({ message: isAr ? 'هذا البند وحداته غير قابلة للكسور (أعداد صحيحة فقط).' : 'This item does not accept decimal fractions (whole integers only).', variant: 'warning' });
      return;
    }

    if (lotMode === 'new' && (unitCost === '' || Number(unitCost) < 0 || isNaN(Number(unitCost)))) {
      showAlert({ message: isAr ? 'تكلفة الوحدة إلزامية للوطات الجديدة لحساب تقييم الـ FIFO.' : 'Unit cost is mandatory for new lot valuation.', variant: 'warning' });
      return;
    }

    if (!reason.trim()) {
      showAlert({ message: isAr ? 'يرجى كتابة سبب / تبرير التسوية المخزنية (إلزامي).' : 'Please enter adjustment reason.', variant: 'warning' });
      return;
    }

    const actualCount = allowFractions ? Number(actualSmallQty) : Math.round(Number(actualSmallQty));
    const bookCount = lotMode === 'existing' ? Number(bookSmallQty || 0) : 0;
    const varianceDelta = actualCount - bookCount;

    if (varianceDelta === 0 && lotMode === 'existing') {
      showAlert({ message: isAr ? 'الرصيد الفعلي مطابق تماماً للرصيد الدفتري الحالي (الفارق = 0).' : 'Actual count equals book balance (Variance = 0).', variant: 'warning' });
      return;
    }

    if (lotMode === 'new' && actualCount <= 0) {
      showAlert({ message: isAr ? 'كمية اللوط الجديد يجب أن تكون أكبر من الصفر.' : 'New lot quantity must be greater than zero.', variant: 'warning' });
      return;
    }

    setIsSavingDirectAdj(true);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayCompact = todayStr.replace(/-/g, '');
      const adjId = `ADJ-${todayCompact}-${Math.random().toString(36).substr(2, 5).toUpperCase()}-${targetLotNumber}`;

      const itemObj = itemsMaster.find((i) => i.code === itemId || i.id === itemId);
      const variantObj = (itemObj?.variations || []).find((v) => v.variantCode === variantCode) || {};
      const ratio = Number(variantObj.packagingRatio || itemObj?.packagingRatio || 1);
      const isSurplus = varianceDelta > 0;
      const varianceAbs = Math.abs(varianceDelta);
      const finalUnitCost = Number(unitCost || variantObj.openingUnitCost || 0);
      const targetSupId = supplierId || variantObj.supplierId || '';

      const receiptPayload = {
        id: adjId,
        docType: 'inventory_reconciliation',
        isDirectAdjustment: true,
        status: 'approved',
        supplierId: targetSupId || 'STOCK_COUNT_ADJUSTMENT',
        supplierName: supplierName || variantObj.supplierName || (isAr ? 'تسوية جردية مباشرة' : 'Direct Stock Adjustment'),
        affectSupplierBalance: Boolean(affectSupplierBalance),
        receiptDate: todayStr,
        targetWarehouse: warehouseId,
        placedBy: currentUserName,
        oldBalance: bookCount,
        actualBalance: actualCount,
        lines: [
          {
            lotNumber: targetLotNumber,
            itemId: itemObj?.code || itemId,
            code: variantCode,
            variantCode: variantCode,
            variantSuffix: variantObj.suffix || '',
            nameAr: itemObj?.nameAr || '',
            nameEn: itemObj?.nameEn || '',
            specs: variantObj.mergedSpecs || '',
            targetWarehouse: warehouseId,
            largeUnitName: variantObj.largeUnitName || itemObj?.largeUnitName || 'كرتونة',
            receivedLargeUnits: Number((varianceAbs / ratio).toFixed(2)),
            packagingRatio: ratio,
            smallUnit: variantObj.smallUnit || itemObj?.smallUnit || 'قطعة',
            receivedSmallUnits: isSurplus ? varianceAbs : -varianceAbs,
            oldBookBalance: bookCount,
            actualFoundQty: actualCount,
            variance: varianceDelta,
            unitPrice: finalUnitCost,
            currency: 'EGP',
            hasBatchTracking: Boolean(supplierBatchNo),
            supplierBatchNo: supplierBatchNo || 'ADJ-LOT',
            productionDate: productionDate || '',
            expiryDate: expiryDate || '',
            qcStatus: 'accepted',
            notes: `Direct Adjustment: Book=${bookCount}, Actual=${actualCount}, Diff=${varianceDelta}. Reason: ${reason.trim()}`,
          },
        ],
        receivedBy: currentUserName,
      };

      const ledgerPayload = {
        grnId: adjId,
        lotNumber: targetLotNumber,
        action: isSurplus ? 'direct_adjustment_surplus' : 'direct_adjustment_deficit',
        docType: 'inventory_reconciliation',
        isDirectAdjustment: true,
        itemId: itemObj?.code || itemId,
        variantCode: variantCode,
        materialNameAr: itemObj?.nameAr || '',
        oldBalance: bookCount,
        newActualBalance: actualCount,
        qty: isSurplus ? varianceAbs : -varianceAbs,
        variance: varianceDelta,
        unit: variantObj.smallUnit || itemObj?.smallUnit || 'قطعة',
        warehouse: warehouseId,
        supplierId: targetSupId,
        supplierName: supplierName || variantObj.supplierName || '',
        affectSupplierBalance: Boolean(affectSupplierBalance),
        placedBy: currentUserName,
        receiptDate: todayStr,
        batchNo: supplierBatchNo || 'ADJ-LOT',
        productionDate: productionDate || null,
        expiryDate: expiryDate || null,
        unitPrice: finalUnitCost,
        currency: 'EGP',
        financialImpact: varianceDelta * finalUnitCost,
        approvedBy: currentUserName,
        approverId: currentUserId,
      };

      const postDirectAdjFn = httpsCallable(functions, 'inventoryPostDirectStockAdjustment');
      await postDirectAdjFn({
        adjId,
        receiptPayload,
        ledgerPayload,
        affectSupplierBalance: Boolean(affectSupplierBalance),
        supplierId: targetSupId,
        financialImpact: varianceDelta * finalUnitCost,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      setShowDirectAdjModal(false);
      showAlert({ message: isAr ? `تمت التسوية المخزنية المباشرة للبند (${variantCode}) ورقم اللوط (${targetLotNumber}) بنجاح!` : `Direct stock adjustment for (${variantCode}) Lot (${targetLotNumber}) posted successfully!`, variant: 'success' });
    } catch (err) {
      console.error('Error executing direct adjustment:', err);
      showAlert({ message: err.message || (isAr ? 'حدث خطأ أثناء تنفيذ التسوية المباشرة.' : 'Error saving direct adjustment.'), variant: 'error' });
    } finally {
      setIsSavingDirectAdj(false);
    }
  };

  // Master Pool of all positive active lots
  const activeLotsPool = useMemo(() => {
    return Object.values(liveStockMatrix.lotMap).filter((l) => l.availableQty > 0);
  }, [liveStockMatrix]);

  // 1. Lots filtered by Selected Warehouses
  const lotsInSelectedWarehouses = useMemo(() => {
    if (scopeWarehouses.includes('all') || scopeWarehouses.length === 0) return activeLotsPool;
    return activeLotsPool.filter((l) =>
      scopeWarehouses.some((wId) => matchWarehouse(wId, l.warehouseObj) || l.warehouseId === wId)
    );
  }, [activeLotsPool, scopeWarehouses]);

  // 2. Categories available based on Selected Warehouses
  const availableCategoriesInScope = useMemo(() => {
    const catIds = new Set();
    lotsInSelectedWarehouses.forEach((lot) => {
      const itemObj = itemsMaster.find((i) => i.code === lot.itemId || i.id === lot.itemId);
      if (itemObj?.categoryId) catIds.add(String(itemObj.categoryId));
    });
    return categories.filter((c) => catIds.has(String(c.id)));
  }, [lotsInSelectedWarehouses, itemsMaster, categories]);

  // 3. Lots filtered by Selected Categories
  const lotsInSelectedCategories = useMemo(() => {
    if (scopeCategories.includes('all') || scopeCategories.length === 0) return lotsInSelectedWarehouses;
    return lotsInSelectedWarehouses.filter((lot) => {
      const itemObj = itemsMaster.find((i) => i.code === lot.itemId || i.id === lot.itemId);
      return scopeCategories.includes(String(itemObj?.categoryId));
    });
  }, [lotsInSelectedWarehouses, scopeCategories, itemsMaster]);

  // 4. Items available based on Selected Warehouses & Categories
  const availableItemsInScope = useMemo(() => {
    const itemCodes = new Set();
    lotsInSelectedCategories.forEach((lot) => {
      if (lot.itemId) itemCodes.add(lot.itemId);
    });
    return itemsMaster.filter((i) => itemCodes.has(i.code || i.id));
  }, [lotsInSelectedCategories, itemsMaster]);

  // 5. Lots filtered by Selected Items
  const lotsInSelectedItems = useMemo(() => {
    if (scopeItems.includes('all') || scopeItems.length === 0) return lotsInSelectedCategories;
    return lotsInSelectedCategories.filter((lot) =>
      scopeItems.includes(lot.itemId) || scopeItems.includes(lot.itemCode)
    );
  }, [lotsInSelectedCategories, scopeItems]);

  // 6. Variants available based on Selected Warehouses, Categories & Items
  const availableVariantsInScope = useMemo(() => {
    const varMap = new Map();
    lotsInSelectedItems.forEach((lot) => {
      const varKey = `${lot.itemId}_${lot.variantCode}`;
      if (!varMap.has(varKey)) {
        varMap.set(varKey, {
          key: varKey,
          itemId: lot.itemId,
          variantCode: lot.variantCode,
          nameAr: lot.nameAr,
          specs: lot.specs,
          packagingRatio: lot.packagingRatio,
          smallUnit: lot.smallUnit,
          largeUnitName: lot.largeUnitName,
          availableQty: 0,
        });
      }
      varMap.get(varKey).availableQty += lot.availableQty;
    });
    return Array.from(varMap.values());
  }, [lotsInSelectedItems]);

  // 7. Lots filtered by Selected Variants
  const lotsInSelectedVariants = useMemo(() => {
    if (scopeVariants.includes('all') || scopeVariants.length === 0) return lotsInSelectedItems;
    return lotsInSelectedItems.filter((lot) => {
      const varKey = `${lot.itemId}_${lot.variantCode}`;
      return scopeVariants.includes(varKey) || scopeVariants.includes(lot.variantCode);
    });
  }, [lotsInSelectedItems, scopeVariants]);

  // 8. Lots available based on Selected Variants
  const availableLotsInScope = useMemo(() => {
    return lotsInSelectedVariants;
  }, [lotsInSelectedVariants]);

  // 9. FINAL MATCHING LOTS (Applying Specific Lots Selection)
  const finalMatchingLots = useMemo(() => {
    if (scopeLots.includes('all') || scopeLots.length === 0) return lotsInSelectedVariants;
    return lotsInSelectedVariants.filter((lot) => scopeLots.includes(lot.lotNumber));
  }, [lotsInSelectedVariants, scopeLots]);

  // -------------------------------------------------------------
  // AUTO-PRUNING: Keep child selections valid on parent changes
  // -------------------------------------------------------------
  useEffect(() => {
    if (!scopeCategories.includes('all')) {
      const validCatIds = new Set(availableCategoriesInScope.map((c) => String(c.id)));
      const pruned = scopeCategories.filter((id) => validCatIds.has(id));
      if (pruned.length !== scopeCategories.length) {
        setScopeCategories(pruned.length === 0 ? ['all'] : pruned);
      }
    }
  }, [availableCategoriesInScope]);

  useEffect(() => {
    if (!scopeItems.includes('all')) {
      const validCodes = new Set(availableItemsInScope.map((i) => i.code || i.id));
      const pruned = scopeItems.filter((code) => validCodes.has(code));
      if (pruned.length !== scopeItems.length) {
        setScopeItems(pruned.length === 0 ? ['all'] : pruned);
      }
    }
  }, [availableItemsInScope]);

  useEffect(() => {
    if (!scopeVariants.includes('all')) {
      const validVarKeys = new Set(availableVariantsInScope.map((v) => v.key));
      const pruned = scopeVariants.filter((k) => validVarKeys.has(k));
      if (pruned.length !== scopeVariants.length) {
        setScopeVariants(pruned.length === 0 ? ['all'] : pruned);
      }
    }
  }, [availableVariantsInScope]);

  useEffect(() => {
    if (!scopeLots.includes('all')) {
      const validLotNos = new Set(availableLotsInScope.map((l) => l.lotNumber));
      const pruned = scopeLots.filter((lotNo) => validLotNos.has(lotNo));
      if (pruned.length !== scopeLots.length) {
        setScopeLots(pruned.length === 0 ? ['all'] : pruned);
      }
    }
  }, [availableLotsInScope]);

  // Open Create Modal and Reset Scope
  const handleOpenCreateSession = () => {
    setScopeWarehouses(['all']);
    setScopeCategories(['all']);
    setScopeItems(['all']);
    setScopeVariants(['all']);
    setScopeLots(['all']);
    setItemSearchQuery('');
    setLotSearchQuery('');
    setSessionNotes('');
    setShowCreateModal(true);
  };

  // Create Snapshot Session from Final Scope
  const handleCreateSnapshotSession = async (e) => {
    e.preventDefault();
    if (finalMatchingLots.length === 0) {
      showAlert({ message: isAr ? 'لا توجد أصناف أو لوطات مطابقة للنطاق المحدد لبدء الجرد.' : 'No items match the selected scope.', variant: 'warning' });
      return;
    }

    const sessionId = generateNextStockCountId();
    const todayStr = new Date().toISOString().split('T')[0];

    const snapshotLines = finalMatchingLots.map((lot) => {
      const itemObj = itemsMaster.find((i) => i.code === lot.itemId || i.id === lot.itemId);
      const ratio = Number(lot.packagingRatio || itemObj?.packagingRatio || 1);
      const bookQty = Number(lot.availableQty || 0);

      return {
        warehouseId: lot.warehouseId,
        warehouseNameAr: lot.warehouseObj?.nameAr || lot.warehouseId,
        warehouseCode: lot.warehouseObj?.code || lot.warehouseId,
        categoryId: itemObj?.categoryId || 1,
        categoryName: getCategoryName(itemObj?.categoryId || 1),
        itemId: lot.itemId,
        itemCode: itemObj?.code || lot.itemId,
        itemNameAr: itemObj?.nameAr || lot.nameAr,
        itemNameEn: itemObj?.nameEn || lot.nameEn || '',
        variantCode: lot.variantCode,
        variantSpecs: lot.specs || '',
        lotNumber: lot.lotNumber,
        unitCost: Number(lot.unitPrice || 0),
        currency: lot.currency || 'EGP',
        smallUnit: lot.smallUnit || 'قطعة',
        largeUnitName: lot.largeUnitName || 'كرتونة',
        packagingRatio: ratio,
        allowFractions: lot.allowFractions !== undefined ? lot.allowFractions : resolveItemAllowFractions(itemObj),
        // Book Balances
        bookLargeQty: Number((bookQty / ratio).toFixed(2)),
        bookSmallQty: bookQty,
        // Actual Findings (Initially Blank for Real-Life Audit)
        actualLargeQty: '',
        actualSmallRemainingQty: '',
        actualSmallQty: null,
        variance: null,
        status: 'pending',
        notes: '',
        approvedBy: null,
        approvedAt: null,
        history: [], // Row-level audit trail
      };
    });

    const targetWhList = Array.from(new Set(finalMatchingLots.map((l) => l.warehouseId)));
    const sortedSnapshotLines = sortStockCountLines(snapshotLines);

    const initAuditLog = createAuditLog(
      'cycle_initiated',
      'بدء دورة جرد جديدة وتثبيت اللقطة الدفترية',
      'Stock count session initiated and book snapshot locked',
      {
        totalLines: sortedSnapshotLines.length,
        warehousesCount: targetWhList.length,
        notes: sessionNotes || '',
      }
    );

    const newSession = {
      id: sessionId,
      sessionDate: todayStr,
      scope: {
        warehouses: scopeWarehouses,
        categories: scopeCategories,
        items: scopeItems,
        variants: scopeVariants,
        lots: scopeLots,
      },
      targetWarehouses: targetWhList,
      notes: sessionNotes,
      status: 'pending',
      hasDownloadedXlsx: false,
      hasPrintedSheet: false,
      createdBy: currentUserName,
      createdById: currentUserId,
      totalLinesCount: sortedSnapshotLines.length,
      lines: sortedSnapshotLines,
      attachments: [],
      auditLogs: [initAuditLog],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      const { createdAt: _c, updatedAt: _u, ...serializableSession } = newSession;
      await manageCountFn({
        action: 'create',
        sessionId,
        session: serializableSession,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      setShowCreateModal(false);
      setActiveSession({ ...serializableSession, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    } catch (err) {
      console.error('Error creating stock count session:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء بدء دورة الجرد.' : 'Error creating stock count session.', variant: 'error' });
    }
  };

  // =========================================================================
  // 2. EXPORT STANDARDIZED & STYLED MULTI-TAB XLSX WORKBOOK
  // =========================================================================
  const handleExportMultiTabXlsx = async (session) => {
    // Group snapshot lines by warehouse
    const linesByWarehouse = {};
    (session.lines || []).forEach((line) => {
      const whKey = line.warehouseCode || line.warehouseId || 'WH';
      if (!linesByWarehouse[whKey]) linesByWarehouse[whKey] = [];
      linesByWarehouse[whKey].push(line);
    });

    // 1. Sort Warehouse Tabs in Numerical/Alphabetical Sequence
    const sortedWarehouseKeys = Object.keys(linesByWarehouse).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );

    const colWidths = [
      6,   // #
      24,  // Category
      14,  // Item Code
      28,  // Item Name
      34,  // Variant & Specs
      26,  // Lot #
      14,  // Large Unit
      13,  // Ratio
      14,  // Small Unit
      18,  // Book Large
      22,  // Book Total Small
      20,  // Actual Large
      22,  // Actual Loose Small
      20,  // Actual Total Small
      30,  // Notes
    ];

    const sheets = sortedWarehouseKeys.map((whCode) => {
      const lines = linesByWarehouse[whCode];

      // 2. Sort Records within Sheet: Category -> Item -> Variant -> Lot
      const sortedLines = sortStockCountLines(lines);

      // Fixed Standardized 15-Column Table (No Dynamic Unit Splitting)
      const sheetData = sortedLines.map((l, idx) => ({
        [isAr ? 'م' : '#']: idx + 1,
        [isAr ? 'التصنيف' : 'Category']: l.categoryName,
        [isAr ? 'كود الصنف' : 'Item Code']: l.itemCode,
        [isAr ? 'اسم الخامة' : 'Item Name']: l.itemNameAr,
        [isAr ? 'كود التنوع والمواصفات' : 'Variant & Specs']: `${l.variantCode} ${l.variantSpecs ? `(${l.variantSpecs})` : ''}`.trim(),
        [isAr ? 'رقم اللوط / التشغيلة' : 'Lot Number']: l.lotNumber,
        [isAr ? 'الوحدة الكبرى' : 'Large Unit']: l.largeUnitName || 'كرتونة',
        [isAr ? 'معامل الشدة' : 'Packaging Ratio']: l.packagingRatio || 1,
        [isAr ? 'الوحدة الصغرى' : 'Small Unit']: l.smallUnit || 'قطعة',
        [isAr ? 'الرصيد الدفتري (كبرى)' : 'Book Qty (Large)']: l.bookLargeQty,
        [isAr ? 'الرصيد الدفتري (إجمالي صغرى)' : 'Book Qty (Total Small)']: l.bookSmallQty,
        [isAr ? 'الفعلي المخزني (كبرى)' : 'Actual Found (Large)']: l.actualLargeQty !== '' && l.actualLargeQty !== null && l.actualLargeQty !== undefined ? l.actualLargeQty : '',
        [isAr ? 'الفعلي المتبقي فرط (صغرى)' : 'Actual Loose (Small)']: l.actualSmallRemainingQty !== '' && l.actualSmallRemainingQty !== null && l.actualSmallRemainingQty !== undefined ? l.actualSmallRemainingQty : '',
        [isAr ? 'إجمالي الفعلي (صغرى)' : 'Actual Total (Small)']: l.actualSmallQty !== null && l.actualSmallQty !== undefined ? l.actualSmallQty : '',
        [isAr ? 'ملاحظات لجان الجرد' : 'Auditor Notes']: l.notes || '',
      }));

      return {
        name: `${whCode}`.substring(0, 30),
        rows: sheetData,
        rtl: isAr,
        colWidths,
      };
    });

    const fileName = `${session.id}_Physical_Stock_Count.xlsx`;
    await exportSheetsToXlsx({ fileName, sheets });

    const newStatus = session.status === 'pending' ? 'in-process' : session.status;
    const exportLog = createAuditLog(
      'xlsx_exported',
      'تصدير وتنزيل شيت الجرد بصيغة Excel متعدد المستودعات',
      'Exported multi-tab physical stock count Excel workbook',
      { fileName }
    );

    try {
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'mark_exported',
        sessionId: session.id,
        auditLog: exportLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
    } catch (err) {
      console.error('Error updating session flags:', err);
    }
  };

  // Trigger Print Sheet
  const handleOpenPrint = async (session) => {
    setPrintSessionData(session);
    const newStatus = session.status === 'pending' ? 'in-process' : session.status;
    const printLog = createAuditLog(
      'sheet_printed',
      'فتح ومعاينة استمارة الجرد الرسمية للطباعة',
      'Opened official physical count form for printing'
    );

    try {
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'mark_printed',
        sessionId: session.id,
        auditLog: printLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
    } catch (err) {
      console.error('Error updating print flag:', err);
    }
  };

  // =========================================================================
  // 3. RE-IMPORT FILLED XLSX WORKBOOK (Robust Fixed Schema Mapping)
  // =========================================================================
  const handleImportFilledXlsx = async (e, session) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const importedRows = await readXlsxBufferToRows(buffer);

      if (importedRows.length === 0) {
        showAlert({ message: isAr ? 'الملف فارغ أو لا يحتوي على صفوف صالحة.' : 'Empty or invalid spreadsheet.', variant: 'error' });
        return;
      }

      const updatedLines = session.lines.map((line) => {
        // Match row strictly by Lot Number or Item Code
        const matchedRow = importedRows.find((row) => {
          const rowLot =
            row[isAr ? 'رقم اللوط / التشغيلة' : 'Lot Number'] ||
            row['رقم اللوط / التشغيلة'] ||
            row['Lot Number'] ||
            row['Lot #'] ||
            row['lotNumber'];

          return rowLot && String(rowLot).trim() === String(line.lotNumber).trim();
        });

        if (matchedRow) {
          const actualTotalCol =
            matchedRow[isAr ? 'إجمالي الفعلي (صغرى)' : 'Actual Total (Small)'] ||
            matchedRow['إجمالي الفعلي (صغرى)'] ||
            matchedRow['Actual Total (Small)'] ||
            matchedRow['Actual Total Found'];

          const actualLargeCol =
            matchedRow[isAr ? 'الفعلي المخزني (كبرى)' : 'Actual Found (Large)'] ||
            matchedRow['الفعلي المخزني (كبرى)'] ||
            matchedRow['Actual Found (Large)'] ||
            matchedRow['Actual Large Found'];

          const actualRemCol =
            matchedRow[isAr ? 'الفعلي المتبقي فرط (صغرى)' : 'Actual Loose (Small)'] ||
            matchedRow['الفعلي المتبقي فرط (صغرى)'] ||
            matchedRow['Actual Loose (Small)'] ||
            matchedRow['Actual Small Remaining'];

          const notesCol =
            matchedRow[isAr ? 'ملاحظات لجان الجرد' : 'Auditor Notes'] ||
            matchedRow['ملاحظات لجان الجرد'] ||
            matchedRow['Auditor Notes'] ||
            matchedRow['Auditor Remarks'] ||
            '';

          const ratio = Number(line.packagingRatio || 1);
          let totalActual = null;

          if (actualTotalCol !== undefined && actualTotalCol !== '' && !isNaN(Number(actualTotalCol))) {
            totalActual = Number(actualTotalCol);
          } else if ((actualLargeCol !== '' && actualLargeCol !== undefined) || (actualRemCol !== '' && actualRemCol !== undefined)) {
            totalActual = (Number(actualLargeCol || 0) * ratio) + Number(actualRemCol || 0);
          }

          if (totalActual !== null) {
            const prevCount = line.actualSmallQty;
            const hasChanged = prevCount !== totalActual;
            const now = new Date();
            const rowHistoryEntry = hasChanged ? {
              id: `hist_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
              user: currentUserName,
              userId: currentUserId,
              previousCount: prevCount !== null && prevCount !== undefined ? prevCount : null,
              newCount: totalActual,
              unit: line.smallUnit,
              source: 'xlsx_import',
              timestamp: now.toISOString(),
              displayDate: now.toISOString().split('T')[0],
              displayTime: now.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' }),
            } : null;

            return {
              ...line,
              actualLargeQty: actualLargeCol !== undefined && actualLargeCol !== '' ? actualLargeCol : '',
              actualSmallRemainingQty: actualRemCol !== undefined && actualRemCol !== '' ? actualRemCol : '',
              actualSmallQty: totalActual,
              variance: totalActual - Number(line.bookSmallQty || 0),
              notes: notesCol || line.notes,
              history: rowHistoryEntry ? [...(line.history || []), rowHistoryEntry] : (line.history || []),
            };
          }
        }
        return line;
      });

      const importLog = createAuditLog(
        'xlsx_imported',
        `استيراد وتحديث الكميات الفعلية من ملف Excel (${file.name})`,
        `Imported actual count findings from Excel (${file.name})`,
        { fileName: file.name, rowsImported: importedRows.length }
      );

      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'import_lines',
        sessionId: session.id,
        lines: updatedLines,
        auditLog: importLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      showAlert({ message: isAr ? 'تم استيراد وتحديث الكميات الفعلية من ملف Excel بنجاح!' : 'Actual counts imported from Excel successfully!', variant: 'success' });
    } catch (err) {
      console.error('Error importing XLSX:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء قراءة ملف Excel.' : 'Error parsing Excel file.', variant: 'error' });
    }
  };

  // ==========================================
  // 4. ATTACHMENT HANDLER (Images & PDFs)
  // ==========================================
  const handleUploadAttachment = async (e, session) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    const newAttachments = [];
    for (const file of files) {
      try {
        const res = await fileToDataUrl(file);
        if (!res?.url) continue;
        newAttachments.push({
          id: `att_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          name: res.name || file.name,
          type: String(res.type || file.type || '').includes('pdf') ? 'pdf' : 'image',
          size: res.size || `${(file.size / 1024).toFixed(1)} KB`,
          data: res.url,
          uploadedBy: currentUserName,
          uploadedAt: res.uploadedAt || new Date().toISOString(),
        });
      } catch (err) {
        console.error('Error processing stock count attachment:', err);
        showAlert({
          title: isAr ? 'تعذر إرفاق الملف' : 'Attachment Failed',
          message: err?.message || (isAr ? 'حدث خطأ أثناء معالجة الملف.' : 'Failed to process file.'),
          variant: 'error',
        });
      }
    }
    if (newAttachments.length === 0) return;

    try {
      const updatedList = [...(session.attachments || []), ...newAttachments];
      const attachLog = createAuditLog(
        'attachment_uploaded',
        `رفع (${newAttachments.length}) مرفق/استمارة جرد موقعة`,
        `Uploaded (${newAttachments.length}) scanned audit attachment(s)`,
        { fileNames: newAttachments.map((a) => a.name).join(', ') }
      );

      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'update_attachments',
        sessionId: session.id,
        attachments: updatedList,
        auditLog: attachLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
    } catch (err) {
      console.error('Error saving attachments:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ المرفقات.' : 'Error uploading attachments.', variant: 'error' });
    }
  };

  const handleDeleteAttachment = async (attId, session) => {
    if (!(await showConfirm({ message: isAr ? 'حذف هذا المرفق نهائياً؟' : 'Delete this attachment?', variant: 'danger' }))) return;
    const targetAtt = (session.attachments || []).find((a) => a.id !== attId);
    const deleteLog = createAuditLog(
      'attachment_deleted',
      `حذف مرفق جرد (${targetAtt?.name || attId})`,
      `Deleted audit attachment (${targetAtt?.name || attId})`
    );

    try {
      const updated = (session.attachments || []).filter((a) => a.id !== attId);
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'update_attachments',
        sessionId: session.id,
        attachments: updated,
        auditLog: deleteLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
    } catch (err) {
      console.error('Error deleting attachment:', err);
    }
  };

  // ==========================================
  // 5. IN-APP EDITING & SUBMITTING FINDINGS
  // ==========================================
  const handleSaveLineFoundCount = async (e) => {
    e.preventDefault();
    if (!canCreateCount) return;
    if (!showEditLineModal) return;

    const { session, lineIndex, line: editedLine } = showEditLineModal;

    const ratio = Number(editedLine.packagingRatio || 1);
    const allowFractions = editedLine.allowFractions !== undefined
      ? editedLine.allowFractions
      : resolveItemAllowFractions(itemsMaster.find(i => i.code === editedLine.itemId || i.id === editedLine.itemId));
    let totalActual = editedLine.actualSmallQty;

    // If user filled Large Units or Loose Small Units
    if (editedLine.actualLargeQty !== '' || editedLine.actualSmallRemainingQty !== '') {
      const lQty = Number(editedLine.actualLargeQty || 0);
      const sQty = Number(editedLine.actualSmallRemainingQty || 0);
      const rawTotal = (lQty * ratio) + sQty;
      totalActual = allowFractions ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal);
    }

    if (totalActual === null || totalActual === '' || isNaN(Number(totalActual))) {
      showAlert({ message: isAr ? 'يرجى إدخال الكمية الفعلية المحصورة.' : 'Please enter the actual counted quantity.', variant: 'warning' });
      return;
    }

    if (!allowFractions && !Number.isInteger(Number(totalActual))) {
      showAlert({ message: isAr ? 'هذا البند وحداته غير قابلة للكسور (أعداد صحيحة فقط).' : 'This item does not accept decimal fractions (whole integers only).', variant: 'warning' });
      return;
    }

    totalActual = allowFractions ? Number(totalActual) : Math.round(Number(totalActual));
    const prevCount = session.lines[lineIndex]?.actualSmallQty;
    const now = new Date();

    const rowHistoryEntry = {
      id: `rhist_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      user: currentUserName,
      userId: currentUserId,
      previousCount: prevCount !== null && prevCount !== undefined ? prevCount : null,
      newCount: totalActual,
      unit: editedLine.smallUnit,
      largeCount: editedLine.actualLargeQty !== '' ? Number(editedLine.actualLargeQty) : null,
      looseCount: editedLine.actualSmallRemainingQty !== '' ? Number(editedLine.actualSmallRemainingQty) : null,
      largeUnitName: editedLine.largeUnitName,
      source: 'manual_edit',
      timestamp: now.toISOString(),
      displayDate: now.toISOString().split('T')[0],
      displayTime: now.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' }),
    };

    const updatedLine = {
      ...editedLine,
      actualSmallQty: totalActual,
      variance: totalActual - Number(editedLine.bookSmallQty || 0),
      history: [...(editedLine.history || []), rowHistoryEntry],
    };

    const updatedLines = [...session.lines];
    updatedLines[lineIndex] = updatedLine;

    const editLineLog = createAuditLog(
      'line_count_edited',
      `تسجيل/تعديل الجرد الفعلي للبند [${editedLine.itemCode} - ${editedLine.variantCode}] لوط (${editedLine.lotNumber})`,
      `Updated actual count for item [${editedLine.itemCode}] lot (${editedLine.lotNumber})`,
      {
        item: editedLine.itemNameAr,
        lotNumber: editedLine.lotNumber,
        previousActual: prevCount !== null && prevCount !== undefined ? prevCount : (isAr ? 'فارغ' : 'Empty'),
        newActual: totalActual,
        unit: editedLine.smallUnit,
        variance: totalActual - Number(editedLine.bookSmallQty || 0),
      }
    );

    try {
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'update_lines',
        sessionId: session.id,
        lines: updatedLines,
        auditLog: editLineLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      setShowEditLineModal(null);
    } catch (err) {
      console.error('Error updating line count:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تحديث الكميات.' : 'Error updating quantities.', variant: 'error' });
    }
  };

  const handleSubmitFindings = async (session) => {
    if (isReadOnlyCount) return;
    const uncountedCount = (session.lines || []).filter((l) => l.actualSmallQty === null || l.actualSmallQty === undefined).length;
    if (uncountedCount > 0) {
      if (!(await showConfirm({ message: isAr
          ? `يوجد (${uncountedCount}) بند لم يتم إدخال نتائج جرده بعد. هل تريد تسليم الجرد الآن؟`
          : `There are ${uncountedCount} uncounted items. Submit findings anyway?`, variant: 'warning' }))) return;
    }

    const submitLog = createAuditLog(
      'findings_submitted',
      'تسليم نتائج الجرد الفعلي للمسؤول العام للاعتماد والتسوية',
      'Submitted physical count findings for General Admin reconciliation signoff'
    );

    try {
      const manageCountFn = httpsCallable(functions, 'inventoryManageStockCountSession');
      await manageCountFn({
        action: 'submit',
        sessionId: session.id,
        auditLog: submitLog,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      try {
        const varianceLines = (session.lines || []).filter(
          (l) => l.variance !== null && l.variance !== undefined && l.variance !== 0
        ).length;
        await createActionRequired({
          actionType: 'stock_count_variance',
          docId: session.id,
          docNumber: session.id,
          title: `مراجعة واعتماد جرد المخزون (${session.id})`,
          titleEn: `Review & Approve Stock Count (${session.id})`,
          message:
            varianceLines > 0
              ? `تم تسليم دورة الجرد (${session.id}) للمراجعة وبها (${varianceLines}) بند بفروقات.`
              : `تم تسليم دورة الجرد (${session.id}) للمراجعة والاعتماد النهائي.`,
          messageEn:
            varianceLines > 0
              ? `Stock count session (${session.id}) submitted for review with ${varianceLines} variance line(s).`
              : `Stock count session (${session.id}) submitted for review and final approval.`,
          targetModule: 'purchases',
          targetTab: 'stock_count',
          highlightId: session.id,
          targetRoles: ['general_admin'],
          includeGeneralAdmins: true,
          createdBy: currentUserId || 'system',
          createdByName: currentUserName,
          metadata: {
            sessionId: session.id,
            varianceLines,
            totalLines: (session.lines || []).length,
          },
        });
      } catch (notifErr) {
        console.error('Error creating stock count action required:', notifErr);
      }
      showAlert({ message: isAr ? 'تم تسليم نتائج الجرد بنجاح! بانتظار مراجعة واعتماد المسؤول العام.' : 'Findings submitted for Admin Review.', variant: 'success' });
    } catch (err) {
      console.error('Error submitting findings:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء تسليم الجرد.' : 'Error submitting findings.', variant: 'error' });
    }
  };

  // ==========================================
  // 6. GRANULAR APPROVAL & RECONCILIATION
  // ==========================================
  const handleApproveReconciliationLines = async (session, indicesToApprove) => {
    if (!isGeneralAdmin) {
      showAlert({ message: isAr ? 'اعتماد التسويات المخزنية مقصور حصراً على المسؤول العام.' : 'Reconciliation approval is strictly restricted to General Admin.', variant: 'warning' });
      return;
    }

    if (indicesToApprove.length === 0) {
      showAlert({ message: isAr ? 'يرجى تحديد بند واحد على الأقل للاعتماد.' : 'Please select lines to approve.', variant: 'warning' });
      return;
    }

    setIsProcessingApproval(true);
    try {
      const approveCountFn = httpsCallable(functions, 'inventoryApproveStockCountLines');
      const approveRes = await approveCountFn({
        sessionId: session.id,
        indicesToApprove,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });

      const nextStatus = approveRes?.data?.status;
      const remainingUnapproved = (session.lines || []).filter(
        (l, idx) => l.status !== 'approved' && !indicesToApprove.includes(idx)
      ).length;
      if (nextStatus === 'done' || nextStatus === 'completed' || remainingUnapproved === 0) {
        try {
          await completeActionRequired({
            actionType: 'stock_count_variance',
            docId: session.id,
            completedBy: currentUserId || 'unknown',
            completedByName: currentUserName,
            resolutionNote: isAr
              ? `تم اعتماد وتسوية جميع بنود دورة الجرد (${session.id}).`
              : `All lines approved and reconciled for stock count (${session.id}).`,
          });
        } catch (notifErr) {
          console.error('Error completing stock count action required:', notifErr);
        }
      }

      setSelectedLineIndices([]);
      showAlert({ message: isAr ? `تم اعتماد وتسوية (${indicesToApprove.length}) بند بنجاح وتحديث أرصدة المخازن فورياً!` : `Approved (${indicesToApprove.length}) reconciliation lines successfully!`, variant: 'success' });
    } catch (err) {
      console.error('Error approving reconciliation:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء اعتماد التسوية.' : 'Error approving reconciliation.', variant: 'error' });
    } finally {
      setIsProcessingApproval(false);
    }
  };

  const renderStatusBadge = (status, lines = []) => {
    const approvedCount = lines.filter((l) => l.status === 'approved').length;
    const totalCount = lines.length;

    switch (status) {
      case 'pending':
        return (
          <span
            title={isAr ? 'بانتظار بدء الجرد' : 'Awaiting start of count'}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300"
          >
            <Clock className="h-3 w-3 text-slate-500" />
            <span>{isAr ? 'معلق' : 'Pending'}</span>
          </span>
        );
      case 'in-process':
        return (
          <span
            title={isAr ? 'جاري التنفيذ (تحت الجرد)' : 'Count currently in progress'}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300 animate-pulse"
          >
            <Boxes className="h-3 w-3 text-amber-600" />
            <span>{isAr ? 'قيد التنفيذ' : 'In-Process'}</span>
          </span>
        );
      case 'submitted':
        return (
          <span
            title={isAr ? 'تم التسليم (بانتظار الاعتماد)' : 'Submitted and awaiting approval'}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-300"
          >
            <Send className="h-3 w-3 text-indigo-600" />
            <span>{isAr ? 'مُسلّم' : 'Submitted'}</span>
          </span>
        );
      case 'under-review':
        return (
          <span
            title={isAr ? `قيد الاعتماد (${approvedCount}/${totalCount})` : `Under review (${approvedCount}/${totalCount})`}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-800 border border-purple-300"
          >
            <ShieldCheck className="h-3 w-3 text-purple-600" />
            <span>{isAr ? `قيد الاعتماد (${approvedCount}/${totalCount})` : `Under Review (${approvedCount}/${totalCount})`}</span>
          </span>
        );
      case 'done':
      case 'completed':
        return (
          <span
            title={isAr ? 'مكتمل ومعتمد بالكامل' : 'Fully completed and approved'}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300"
          >
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            <span>{isAr ? 'مكتمل' : 'Done'}</span>
          </span>
        );
      default:
        return null;
    }
  };

  // Filter and 5-Level Hierarchically Sort Lines for Detailed Review
  const filteredSessionLines = useMemo(() => {
    if (!activeSession) return [];
    const filtered = (activeSession.lines || []).filter((l) => {
      const matchWh = warehouseFilter === 'all' || l.warehouseId === warehouseFilter;
      let matchVar = true;
      if (varianceFilter === 'variance_only') matchVar = l.variance !== null && l.variance !== 0;
      if (varianceFilter === 'surplus') matchVar = l.variance !== null && l.variance > 0;
      if (varianceFilter === 'deficit') matchVar = l.variance !== null && l.variance < 0;
      if (varianceFilter === 'matched') matchVar = l.variance === 0;
      if (varianceFilter === 'uncounted') matchVar = l.actualSmallQty === null || l.actualSmallQty === undefined;

      return matchWh && matchVar;
    });
    return sortStockCountLines(filtered);
  }, [activeSession, warehouseFilter, varianceFilter]);

  return (
    <div className="space-y-5 select-none">
      {/* Top Action Bar */}
      {(canAdjustCount || canCreateCount) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Direct Stock & Lot Adjustment Button */}
          {canAdjustCount && (
            <button
              type="button"
              onClick={handleOpenDirectAdjustment}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              title={isAr ? 'إجراء تسوية فورية على مستوى التنوع ورقم اللوط بمستودع محدد' : 'Apply Direct Stock Adjustment on Variant & Lot'}
            >
              <Sliders className="h-4 w-4" />
              <span>{isAr ? 'تسوية مباشرة' : 'Direct Adjustment'}</span>
            </button>
          )}

          {canCreateCount && (
            <button
              type="button"
              onClick={handleOpenCreateSession}
              title={isAr ? 'بدء دورة جرد جديدة وتحديد النطاق' : 'Start a new stock count session and define scope'}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'دورة جرد جديدة' : 'New Stock Count'}</span>
            </button>
          )}
        </div>
      )}

      {/* Main Sessions Table */}
      {!activeSession && (
        <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs bg-white min-h-[350px]">
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center text-xs">
            <span
              className="font-extrabold text-slate-800 flex items-center gap-2"
              title={isAr ? 'سجل دورات الجرد والتسويات المخزنية' : 'Stock Count Sessions History'}
            >
              <History className="h-4 w-4 text-indigo-600" />
              <span>{isAr ? 'دورات الجرد' : 'Count Sessions'}</span>
            </span>
          </div>

          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/80 text-slate-700 font-bold border-b border-slate-200">
                <th className="p-3 text-start" title={isAr ? 'تاريخ ورقم دورة الجرد' : 'Stock Count Date & Session ID'}>{isAr ? 'التاريخ والدورة' : 'Date & Session'}</th>
                <th className="p-3 text-start">{isAr ? 'المنسق' : 'Auditor'}</th>
                <th className="p-3 text-start" title={isAr ? 'نطاق الجرد' : 'Count Scope'}>{isAr ? 'النطاق' : 'Scope'}</th>
                <th className="p-3 text-center" title={isAr ? 'حالة ملفات Excel والطباعة' : 'Excel & Print Sheet Status'}>{isAr ? 'الملفات' : 'Files'}</th>
                <th className="p-3 text-center">{isAr ? 'المرفقات' : 'Proof'}</th>
                <th className="p-3 text-center" title={isAr ? 'حالة الجرد' : 'Session Status'}>{isAr ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-12 text-center">
                    <PeacockLoader size="lg" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
                  </td>
                </tr>
              ) : sessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-4">
                    <HairlineEmptyState
                      compact
                      isAr={isAr}
                      title={isAr ? 'لا توجد دورات جرد' : 'No count sessions'}
                    />
                  </td>
                </tr>
              ) : (
                sessions.map((sess) => {
                  return (
                    <tr
                      key={sess.id}
                      id={`row-${sess.id}`}
                      data-row-id={sess.id}
                      data-comment-doc={sess.id}
                      data-highlight-id={sess.id}
                      data-comment-tab="stock_count"
                      data-comment-module="purchases"
                      className="hover:bg-slate-50/70 transition"
                    >
                      <td className="p-3 align-top">
                        <div className="flex flex-col items-start gap-0.5">
                          <span className="font-bold text-slate-900 text-xs tabular-nums">{sess.sessionDate}</span>
                          <CopyableCode code={sess.id} />
                        </div>
                      </td>
                      <td className="p-3 align-top">
                        <span className="font-semibold text-slate-700 text-xs block">{sess.createdBy}</span>
                      </td>

                      {/* Scope Summary */}
                      <td className="p-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1">
                            {(sess.targetWarehouses || []).slice(0, 2).map((wId) => (
                              <span key={wId} className="px-1.5 py-0.2 bg-slate-100 border border-slate-200 text-slate-800 rounded font-bold text-[10px]">
                                {getWarehouseName(wId)}
                              </span>
                            ))}
                            {(sess.targetWarehouses || []).length > 2 && (
                              <span className="text-[10px] text-slate-400 font-bold">
                                +{(sess.targetWarehouses || []).length - 2}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-500 block" title={isAr ? 'لوط مدرج بالجرد' : 'Lots in Scope'}>
                            {sess.lines?.length || 0} {isAr ? 'لوط' : 'Lots'}
                          </span>
                        </div>
                      </td>

                      {/* Spreadsheet & Printout Readiness Icons */}
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <span
                            title={sess.hasDownloadedXlsx ? (isAr ? 'تم تنزيل شيت Excel' : 'XLSX Downloaded') : (isAr ? 'لم ينزل شيت Excel' : 'XLSX Not Downloaded')}
                            className={`p-1.5 rounded-lg border ${
                              sess.hasDownloadedXlsx
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-50 text-slate-300 border-slate-200'
                            }`}
                          >
                            <FileSpreadsheet className="h-4 w-4" />
                          </span>

                          <span
                            title={sess.hasPrintedSheet ? (isAr ? 'تمت طباعة استمارة الجرد' : 'Sheet Printed') : (isAr ? 'لم تطبع الاستمارة' : 'Not Printed')}
                            className={`p-1.5 rounded-lg border ${
                              sess.hasPrintedSheet
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-50 text-slate-300 border-slate-200'
                            }`}
                          >
                            <Printer className="h-4 w-4" />
                          </span>
                        </div>
                      </td>

                      {/* Scanned Proof Attachments */}
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => setShowAttachmentModal(sess)}
                          className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition flex items-center gap-1 mx-auto cursor-pointer"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-indigo-600" />
                          <span>{sess.attachments?.length || 0}</span>
                        </button>
                      </td>

                      {/* 5-Stage Status Badge */}
                      <td className="p-3 text-center">{renderStatusBadge(sess.status, sess.lines)}</td>

                      {/* Actions */}
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <RowCommentButton
                            docId={sess.id}
                            docNumber={sess.id}
                            tab="stock_count"
                            module="purchases"
                          />
                          <RowActionMenu
                            isAr={isAr}
                            items={[
                              {
                                key: 'open',
                                label: isAr ? 'فتح' : 'Open',
                                icon: Eye,
                                tone: 'primary',
                                onClick: () => setActiveSession(sess),
                              },
                              {
                                key: 'audit',
                                label: isAr ? 'سجل التدقيق' : 'Audit Trail',
                                icon: History,
                                tone: 'info',
                                onClick: () => setShowSessionAuditModal(sess),
                              },
                              {
                                key: 'export',
                                label: isAr ? 'تصدير Excel' : 'Export XLSX',
                                icon: FileSpreadsheet,
                                tone: 'success',
                                onClick: () => handleExportMultiTabXlsx(sess),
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

      {/* DETAILED SESSION AUDIT VIEW */}
      {activeSession && (
        <div className="space-y-4">
          {/* Top Session Summary Header */}
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setActiveSession(null);
                  setSelectedLineIndices([]);
                }}
                className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                title={isAr ? 'رجوع لسجل الجرد' : 'Back to Sessions'}
              >
                <ChevronRight className={`h-5 w-5 ${isAr ? '' : 'rotate-180'}`} />
              </button>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold text-base text-indigo-900">
                    <CopyableCode
                      code={activeSession.id}
                      className="text-base font-extrabold text-indigo-900 hover:text-indigo-700"
                      iconClassName="h-3.5 w-3.5"
                    />
                  </h3>
                  {renderStatusBadge(activeSession.status, activeSession.lines)}
                </div>
                <span
                  className="text-xs text-slate-500 font-medium"
                  title={isAr ? `تاريخ اللقطة: ${activeSession.sessionDate} • المنسق: ${activeSession.createdBy}` : `Snapshot Date: ${activeSession.sessionDate} • Auditor: ${activeSession.createdBy}`}
                >
                  {activeSession.sessionDate} • {activeSession.createdBy}
                </span>
              </div>
            </div>

            {/* Session Actions Group */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Session Audit Trail Button */}
              <button
                type="button"
                onClick={() => setShowSessionAuditModal(activeSession)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-indigo-50 text-indigo-800 border border-slate-300 rounded-xl text-xs font-bold transition shadow-2xs flex items-center gap-1.5 cursor-pointer"
                title={isAr ? 'عرض سجل وتاريخ كافة عمليات الجرد' : 'View Audit Trail'}
              >
                <History className="h-4 w-4 text-indigo-600" />
                <span>{isAr ? 'سجل التدقيق' : 'Audit Trail'} ({activeSession.auditLogs?.length || 1})</span>
              </button>

              {/* Export XLSX Button */}
              <button
                type="button"
                onClick={() => handleExportMultiTabXlsx(activeSession)}
                title={isAr ? 'تصدير شيت الجرد (XLSX)' : 'Export multi-tab count sheet (XLSX)'}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{isAr ? 'تصدير Excel' : 'Export XLSX'}</span>
              </button>

              {/* Import Filled XLSX Button */}
              {activeSession.status !== 'done' && (
                <label
                  title={isAr ? 'استيراد شيت الجرد المعبأ (Excel)' : 'Import filled count sheet (XLSX)'}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <FileUp className="h-4 w-4" />
                  <span>{isAr ? 'استيراد Excel' : 'Import XLSX'}</span>
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    onChange={(e) => handleImportFilledXlsx(e, activeSession)}
                    className="sr-only"
                  />
                </label>
              )}

              {/* Printable Count Sheet */}
              <button
                type="button"
                onClick={() => handleOpenPrint(activeSession)}
                title={isAr ? 'طباعة استمارة الجرد الرسمية' : 'Print official count sheet'}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="h-4 w-4" />
                <span>{isAr ? 'طباعة' : 'Print'}</span>
              </button>

              {/* Scanned Proof / Attachments */}
              <button
                type="button"
                onClick={() => setShowAttachmentModal(activeSession)}
                title={isAr ? 'المرفقات الممسوحة وأوراق الجرد' : 'Scanned proof and count sheets'}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition border border-slate-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Paperclip className="h-4 w-4 text-indigo-600" />
                <span>{isAr ? 'المرفقات' : 'Attachments'} ({activeSession.attachments?.length || 0})</span>
              </button>

              {/* Finalize / Submit Findings Button */}
              {activeSession.status === 'in-process' && (
                <button
                  type="button"
                  onClick={() => handleSubmitFindings(activeSession)}
                  title={isAr ? 'تسليم نتائج الجرد للاعتماد النهائي' : 'Submit count findings for final approval'}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  <span>{isAr ? 'تسليم للاعتماد' : 'Submit Count'}</span>
                </button>
              )}

              {/* Bulk Approval Button (General Admin Only) */}
              {isGeneralAdmin && activeSession.status !== 'done' && (
                <button
                  type="button"
                  disabled={selectedLineIndices.length === 0 || isProcessingApproval}
                  onClick={() => handleApproveReconciliationLines(activeSession, selectedLineIndices)}
                  title={isAr ? 'اعتماد البنود المحددة وترحيل الفروقات' : 'Approve selected lines and post variances'}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{isAr ? `اعتماد المحدد (${selectedLineIndices.length})` : `Approve (${selectedLineIndices.length})`}</span>
                </button>
              )}
            </div>
          </div>

          {/* Filter Bar inside Active Session */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs">
            <div>
              <label
                className="block text-[10px] font-bold text-slate-500 mb-1"
                title={isAr ? 'تصفية حسب المستودع' : 'Filter by Warehouse'}
              >
                {isAr ? 'المستودع' : 'Warehouse'}
              </label>
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
                className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-800"
              >
                <option value="all">{isAr ? 'كل المستودعات' : 'All Warehouses'}</option>
                {activeSession.targetWarehouses?.map((wId) => (
                  <option key={wId} value={wId}>{getWarehouseName(wId)}</option>
                ))}
              </select>
            </div>

            <div>
              <label
                className="block text-[10px] font-bold text-slate-500 mb-1"
                title={isAr ? 'تصفية الفروقات والتطابق' : 'Filter Variances and Matches'}
              >
                {isAr ? 'الفروقات' : 'Variances'}
              </label>
              <select
                value={varianceFilter}
                onChange={(e) => setVarianceFilter(e.target.value)}
                className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-800"
              >
                <option value="all">{isAr ? 'كل البنود' : 'All Lines'}</option>
                <option value="uncounted">{isAr ? 'غير مجرود' : 'Uncounted'}</option>
                <option value="variance_only">{isAr ? 'الفروقات فقط' : 'Variances Only'}</option>
                <option value="surplus">{isAr ? 'زيادة (+)' : 'Surplus (+)'}</option>
                <option value="deficit">{isAr ? 'عجز (-)' : 'Deficit (-)'}</option>
                <option value="matched">{isAr ? 'مطابق' : 'Matched'}</option>
              </select>
            </div>

            {isGeneralAdmin && activeSession.status !== 'done' && (
              <div className="flex items-end justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const pendingIndices = (activeSession.lines || [])
                      .map((l, i) => (l.status !== 'approved' && l.actualSmallQty !== null ? i : null))
                      .filter((i) => i !== null);
                    setSelectedLineIndices(pendingIndices);
                  }}
                  title={isAr ? 'تحديد كافة البنود الجاهزة للاعتماد' : 'Select All Ready Lines'}
                  className="w-full sm:w-auto px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                >
                  {isAr ? 'تحديد الجاهز' : 'Select Ready'}
                </button>
              </div>
            )}
          </div>

          {/* Granular Reconciliation Matrix Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-xs bg-white">
            <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 font-bold border-b border-slate-200">
                  {isGeneralAdmin && activeSession.status !== 'done' && <th className="p-3 text-center w-10">#</th>}
                  <th className="p-3 text-start" title={isAr ? 'المستودع والتصنيف' : 'Warehouse & Category'}>{isAr ? 'المستودع' : 'Warehouse'}</th>
                  <th className="p-3 text-start" title={isAr ? 'الخامة ورقم اللوط (FIFO)' : 'Item, Variant & Lot #'}>{isAr ? 'الصنف واللوط' : 'Item & Lot'}</th>
                  <th className="p-3 text-center bg-slate-50">{isAr ? 'الرصيد الدفتري' : 'Book Qty'}</th>
                  <th className="p-3 text-center bg-indigo-50/50" title={isAr ? 'الجرد الفعلي المحصور' : 'Actual Found'}>{isAr ? 'الجرد الفعلي' : 'Actual Qty'}</th>
                  <th className="p-3 text-center" title={isAr ? 'فارق الجرد' : 'Variance'}>{isAr ? 'الفارق' : 'Variance'}</th>
                  {canViewPrices && <th className="p-3 text-end" title={isAr ? 'الأثر المالي للفارق' : 'Financial Impact'}>{isAr ? 'الأثر المالي' : 'Impact'}</th>}
                  <th className="p-3 text-center" title={isAr ? 'الحالة والاعتماد' : 'Status & Approval'}>{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="p-3 text-center">{isAr ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSessionLines.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7 + (isGeneralAdmin && activeSession.status !== 'done' ? 1 : 0) + (canViewPrices ? 1 : 0)}
                      className="p-4"
                    >
                      <HairlineEmptyState
                        compact
                        isAr={isAr}
                        title={isAr ? 'لا توجد بنود مطابقة' : 'No matching lines'}
                      />
                    </td>
                  </tr>
                ) : (
                  filteredSessionLines.map((line, lIdx) => {
                    const originalIdx = (activeSession.lines || []).findIndex((l) => l === line);
                    const isSelected = selectedLineIndices.includes(originalIdx);
                    const isApproved = line.status === 'approved';
                    const isUncounted = line.actualSmallQty === null || line.actualSmallQty === undefined;
                    const hasVariance = !isUncounted && line.variance !== 0;

                    return (
                      <tr key={lIdx} className={`hover:bg-slate-50/80 transition ${hasVariance ? 'bg-amber-50/20' : ''}`}>
                        {isGeneralAdmin && activeSession.status !== 'done' && (
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              disabled={isApproved || isUncounted}
                              onClick={() => {
                                setSelectedLineIndices((prev) =>
                                  prev.includes(originalIdx) ? prev.filter((i) => i !== originalIdx) : [...prev, originalIdx]
                                );
                              }}
                              className="cursor-pointer disabled:opacity-30"
                            >
                              {isSelected ? (
                                <CheckSquare className="h-4 w-4 text-indigo-600" />
                              ) : (
                                <Square className="h-4 w-4 text-slate-300" />
                              )}
                            </button>
                          </td>
                        )}

                        <td className="p-3 align-top">
                          <span className="font-bold text-slate-900 block">{getWarehouseName(line.warehouseId)}</span>
                          <span className="text-[10px] text-slate-400 block mt-0.5">{line.categoryName}</span>
                        </td>

                        <td className="p-3 align-top">
                          <span className="font-bold text-slate-900 block">{line.itemNameAr}</span>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <CopyableCode code={line.variantCode} />
                            {(() => {
                              const itm = itemsMaster.find((i) => i.code === line.itemId || i.id === line.itemId);
                              const vr = itm?.variations?.find((v) => v.variantCode === line.variantCode || v.suffix === line.variantCode);
                              return vr ? <VariantIdentifierChip variant={vr} size="sm" /> : null;
                            })()}
                            <CopyableCode code={line.lotNumber} prefix="Lot:" className="text-indigo-600/80 hover:text-indigo-800" />
                          </div>
                        </td>

                        {/* Book Qty */}
                        <td className="p-3 align-top text-center font-mono font-bold text-slate-700 bg-slate-50/40">
                          <div>{formatQuantity(line.bookSmallQty, line.allowFractions)} {line.smallUnit}</div>
                          {line.packagingRatio > 1 && (
                            <span className="text-[10px] text-slate-400 block font-normal">
                              ({line.bookLargeQty} {line.largeUnitName})
                            </span>
                          )}
                        </td>

                        {/* Actual Found Qty (Unbiased) */}
                        <td className="p-3 align-top text-center font-mono font-extrabold text-indigo-950 bg-indigo-50/30">
                          {isUncounted ? (
                            <span
                              className="text-slate-400 font-normal italic"
                              title={isAr ? 'لم يتم إدخال الكمية الفعلية بعد' : 'Actual count not entered yet'}
                            >
                              {isAr ? 'غير محدد' : 'Unset'}
                            </span>
                          ) : (
                            <>
                              <div>{formatQuantity(line.actualSmallQty, line.allowFractions)} {line.smallUnit}</div>
                              {line.packagingRatio > 1 && (
                                <span className="text-[10px] text-slate-500 block font-normal">
                                  ({(line.actualSmallQty / line.packagingRatio).toFixed(2)} {line.largeUnitName})
                                </span>
                              )}
                            </>
                          )}
                        </td>

                        {/* Variance */}
                        <td className="p-3 align-top text-center font-mono font-bold">
                          {isUncounted ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-xs ${
                                line.variance > 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : line.variance < 0
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {line.variance > 0 ? `+${line.variance.toLocaleString()}` : line.variance.toLocaleString()} {line.smallUnit}
                            </span>
                          )}
                        </td>

                        {/* Financial Impact */}
                        {canViewPrices && (
                          <td className="p-3 align-top text-end font-mono">
                            {isUncounted ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <>
                                <span
                                  className={`font-bold block ${
                                    line.variance > 0
                                      ? 'text-emerald-700'
                                      : line.variance < 0
                                      ? 'text-rose-700'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {(line.variance * (line.unitCost || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <span className="text-[10px] text-slate-400 font-normal">EGP</span>
                              </>
                            )}
                          </td>
                        )}

                        {/* Line Status */}
                        <td className="p-3 align-top text-center">
                          {isApproved ? (
                            <div>
                              <span className="text-emerald-700 font-bold text-xs flex items-center justify-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{isAr ? 'تمت التسوية' : 'Reconciled'}</span>
                              </span>
                              <span className="text-[10px] text-slate-400 block font-mono mt-0.5">{line.approvedBy}</span>
                            </div>
                          ) : isUncounted ? (
                            <span
                              className="text-slate-400 text-xs"
                              title={isAr ? 'بانتظار الجرد الفعلي' : 'Pending Count'}
                            >
                              {isAr ? 'غير محدد' : 'Pending'}
                            </span>
                          ) : (
                            <span
                              className="text-amber-700 font-bold text-xs bg-amber-50 px-2 py-0.5 rounded border border-amber-200"
                              title={isAr ? 'جاهز للاعتماد' : 'Ready for Review'}
                            >
                              {isAr ? 'جاهز' : 'Ready'}
                            </span>
                          )}
                        </td>

                        {/* Line Actions */}
                        <td className="p-3 align-top text-center">
                          <div className="flex items-center justify-center gap-1">
                            {/* Row-Level Audit Trail Button */}
                            <button
                              type="button"
                              onClick={() => setShowLineHistoryModal({ line, session: activeSession })}
                              className={`p-1.5 rounded-lg transition cursor-pointer flex items-center gap-1 text-[10px] font-bold ${
                                (line.history?.length || 0) > 0
                                  ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200'
                                  : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                              }`}
                              title={isAr ? `سجل تعديلات هذا اللوط (${line.history?.length || 0})` : `Row Audit History (${line.history?.length || 0})`}
                            >
                              <History className="h-3.5 w-3.5" />
                              {(line.history?.length || 0) > 0 && (
                                <span className="font-mono">{line.history.length}</span>
                              )}
                            </button>

                            {!isApproved && (
                              <button
                                type="button"
                                onClick={() => setShowEditLineModal({ session: activeSession, line: { ...line }, lineIndex: originalIdx })}
                                className="p-1.5 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition cursor-pointer"
                                title={isAr ? 'إدخال / تعديل الكمية الفعلية' : 'Enter Found Count'}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {isGeneralAdmin && !isApproved && !isUncounted && (
                              <button
                                type="button"
                                onClick={() => handleApproveReconciliationLines(activeSession, [originalIdx])}
                                className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer shadow-2xs"
                                title={isAr ? 'اعتماد تسوية هذا البند' : 'Approve Line'}
                              >
                                {isAr ? 'اعتماد' : 'Approve'}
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
        </div>
      )}

      {/* ========================================================================= */}
      {/* 🚀 SMART SEQUENTIAL CASCADING SCOPE MODAL (MULTI-SELECT AT ALL LEVELS)  */}
      {/* ========================================================================= */}
      {showCreateModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                  <SlidersHorizontal className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900"
                    title={
                      isAr
                        ? 'فلترة تتابعية ذكية: المستودعات ← التصنيفات ← الخامات ← التنوعات ← اللوطات'
                        : 'Sequential Filter Tree: Warehouses ➔ Categories ➔ Items ➔ Variants ➔ Lots'
                    }
                  >
                    {isAr ? 'نطاق الجرد' : 'Count Scope'}
                  </h3>
                </div>
              </div>
              <button onClick={() => setShowCreateModal(false)} className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSnapshotSession} className="space-y-4 text-xs">
              
              {/* STEP 1: TARGET WAREHOUSES */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'اختيار المستودعات المستهدفة بالجرد' : 'Target Warehouses'}
                  >
                    <Warehouse className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? '١. المستودعات' : '1. Warehouses'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setScopeWarehouses(scopeWarehouses.includes('all') ? [] : ['all'])}
                    className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    {scopeWarehouses.includes('all') ? (isAr ? 'إلغاء الكل' : 'Deselect All') : (isAr ? 'تحديد الكل' : 'Select All')}
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <label className="flex items-center gap-2 p-2 bg-white rounded-xl border border-slate-200 cursor-pointer font-bold text-slate-900 hover:border-indigo-300">
                    <input
                      type="checkbox"
                      checked={scopeWarehouses.includes('all')}
                      onChange={() => setScopeWarehouses(scopeWarehouses.includes('all') ? [] : ['all'])}
                      className="rounded text-indigo-600"
                    />
                    <span>{isAr ? 'كل المستودعات' : 'All Warehouses'}</span>
                  </label>
                  {warehouses.map((wh) => {
                    const id = wh.id || wh.code;
                    const isChecked = scopeWarehouses.includes('all') || scopeWarehouses.includes(id);
                    return (
                      <label key={id} className="flex items-center gap-2 p-2 bg-white rounded-xl border border-slate-200 cursor-pointer hover:border-indigo-300">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            const withoutAll = scopeWarehouses.filter((x) => x !== 'all');
                            const next = withoutAll.includes(id) ? withoutAll.filter((x) => x !== id) : [...withoutAll, id];
                            setScopeWarehouses(next.length === 0 ? ['all'] : next);
                          }}
                          className="rounded text-indigo-600"
                        />
                        <span className="truncate font-semibold text-slate-800">{getWarehouseName(id)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* STEP 2: CATEGORIES (Cascaded from Warehouses) */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'تصنيفات الخامات المتاحة بالمستودعات المختارة' : 'Categories in Selected Warehouses'}
                  >
                    <Layers className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٢. التصنيفات' : '2. Categories'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setScopeCategories(scopeCategories.includes('all') ? [] : ['all'])}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    {scopeCategories.includes('all') ? (isAr ? 'إلغاء الكل' : 'Deselect All') : (isAr ? 'تحديد الكل' : 'Select All')}
                  </button>
                </div>

                {availableCategoriesInScope.length === 0 ? (
                  <div
                    className="p-3 text-center text-slate-400 bg-white rounded-xl border border-dashed border-slate-200"
                    title={isAr ? 'لا توجد تصنيفات بها أرصدة نشطة في المستودعات المحددة.' : 'No active categories in selected warehouses.'}
                  >
                    {isAr ? 'لا توجد تصنيفات نشطة' : 'No active categories'}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <label className="flex items-center gap-2 p-2 bg-white rounded-xl border border-slate-200 cursor-pointer font-bold text-slate-900 hover:border-emerald-300">
                      <input
                        type="checkbox"
                        checked={scopeCategories.includes('all')}
                        onChange={() => setScopeCategories(scopeCategories.includes('all') ? [] : ['all'])}
                        className="rounded text-emerald-600"
                      />
                      <span>{isAr ? 'كل التصنيفات' : 'All Categories'}</span>
                    </label>
                    {availableCategoriesInScope.map((cat) => {
                      const id = String(cat.id);
                      const isChecked = scopeCategories.includes('all') || scopeCategories.includes(id);
                      return (
                        <label key={id} className="flex items-center gap-2 p-2 bg-white rounded-xl border border-slate-200 cursor-pointer hover:border-emerald-300">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              const withoutAll = scopeCategories.filter((x) => x !== 'all');
                              const next = withoutAll.includes(id) ? withoutAll.filter((x) => x !== id) : [...withoutAll, id];
                              setScopeCategories(next.length === 0 ? ['all'] : next);
                            }}
                            className="rounded text-emerald-600"
                          />
                          <span className="truncate font-semibold text-slate-800">{isAr ? cat.nameAr : cat.nameEn}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* STEP 3: ITEMS & MATERIALS (Cascaded from Categories & Warehouses) */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'الخامات والأصناف المتاحة' : 'Items & Raw Materials'}
                  >
                    <Boxes className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? '٣. الأصناف' : '3. Items'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setScopeItems(scopeItems.includes('all') ? [] : ['all'])}
                    className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    {scopeItems.includes('all') ? (isAr ? 'إلغاء الكل' : 'Deselect All') : (isAr ? 'تحديد الكل' : 'Select All')}
                  </button>
                </div>

                {/* Quick Search inside available items */}
                <div className="relative">
                  <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={itemSearchQuery}
                    onChange={(e) => setItemSearchQuery(e.target.value)}
                    placeholder={isAr ? 'بحث بالاسم أو الكود...' : 'Search item...'}
                    className="w-full ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto p-1">
                  <label className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={scopeItems.includes('all')}
                      onChange={() => setScopeItems(scopeItems.includes('all') ? [] : ['all'])}
                      className="rounded text-indigo-600"
                    />
                    <span>{isAr ? 'كل الأصناف' : 'All Items'}</span>
                  </label>
                  {availableItemsInScope
                    .filter((item) => {
                      if (!itemSearchQuery.trim()) return true;
                      const q = itemSearchQuery.toLowerCase();
                      return item.code?.toLowerCase().includes(q) || item.nameAr?.includes(q) || item.nameEn?.toLowerCase().includes(q);
                    })
                    .map((item) => {
                      const code = item.code || item.id;
                      const isChecked = scopeItems.includes('all') || scopeItems.includes(code);
                      return (
                        <label key={code} className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-100">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              const withoutAll = scopeItems.filter((x) => x !== 'all');
                              const next = withoutAll.includes(code) ? withoutAll.filter((x) => x !== code) : [...withoutAll, code];
                              setScopeItems(next.length === 0 ? ['all'] : next);
                            }}
                            className="rounded text-indigo-600"
                          />
                          <span className="truncate font-semibold text-slate-800 font-mono text-[11px]">
                            [{item.code}] {item.nameAr}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>

              {/* STEP 4: VARIATIONS & PACKAGING (Cascaded from Items) */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'تنوعات الخامات ومواصفات التعبئة' : 'Item Variants & Packaging'}
                  >
                    <Tag className="h-4 w-4 text-indigo-600" />
                    <span>{isAr ? '٤. التنوعات' : '4. Variants'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setScopeVariants(scopeVariants.includes('all') ? [] : ['all'])}
                    className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                  >
                    {scopeVariants.includes('all') ? (isAr ? 'إلغاء الكل' : 'Deselect All') : (isAr ? 'تحديد الكل' : 'Select All')}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto p-1">
                  <label className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={scopeVariants.includes('all')}
                      onChange={() => setScopeVariants(scopeVariants.includes('all') ? [] : ['all'])}
                      className="rounded text-indigo-600"
                    />
                    <span>{isAr ? 'كل التنوعات' : 'All Variants'}</span>
                  </label>
                  {availableVariantsInScope.map((v) => {
                    const isChecked = scopeVariants.includes('all') || scopeVariants.includes(v.key);
                    return (
                      <label key={v.key} className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-100">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            const withoutAll = scopeVariants.filter((x) => x !== 'all');
                            const next = withoutAll.includes(v.key) ? withoutAll.filter((x) => x !== v.key) : [...withoutAll, v.key];
                            setScopeVariants(next.length === 0 ? ['all'] : next);
                          }}
                          className="rounded text-indigo-600"
                        />
                        <div className="truncate text-start">
                          <span className="font-mono font-bold text-indigo-900 block">{v.variantCode}</span>
                          <span className="text-[10px] text-slate-500 truncate block">
                            {v.nameAr} {v.specs ? `(${v.specs})` : ''} • ({v.availableQty.toLocaleString()} {v.smallUnit})
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* STEP 5: SPECIFIC LOTS & BATCHES (Cascaded from Variants) */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'أرقام التشغيلات واللوطات (FIFO Lots)' : 'Specific FIFO Lots'}
                  >
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٥. اللوطات' : '5. Lots'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setScopeLots(scopeLots.includes('all') ? [] : ['all'])}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    {scopeLots.includes('all') ? (isAr ? 'إلغاء الكل' : 'Deselect All') : (isAr ? 'تحديد الكل' : 'Select All')}
                  </button>
                </div>

                {/* Quick Lot Search */}
                <div className="relative">
                  <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={lotSearchQuery}
                    onChange={(e) => setLotSearchQuery(e.target.value)}
                    placeholder={isAr ? 'بحث برقم اللوط...' : 'Search lot #...'}
                    className="w-full ps-8 pe-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-1">
                  <label className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={scopeLots.includes('all')}
                      onChange={() => setScopeLots(scopeLots.includes('all') ? [] : ['all'])}
                      className="rounded text-emerald-600"
                    />
                    <span>{isAr ? 'كل اللوطات' : 'All Lots'}</span>
                  </label>
                  {availableLotsInScope
                    .filter((lot) => {
                      if (!lotSearchQuery.trim()) return true;
                      return lot.lotNumber.toLowerCase().includes(lotSearchQuery.toLowerCase());
                    })
                    .map((lot) => {
                      const isChecked = scopeLots.includes('all') || scopeLots.includes(lot.lotNumber);
                      return (
                        <label key={`${lot.lotNumber}_${lot.warehouseId}`} className="flex items-center gap-2 p-1.5 bg-white rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-100">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              const withoutAll = scopeLots.filter((x) => x !== 'all');
                              const next = withoutAll.includes(lot.lotNumber) ? withoutAll.filter((x) => x !== lot.lotNumber) : [...withoutAll, lot.lotNumber];
                              setScopeLots(next.length === 0 ? ['all'] : next);
                            }}
                            className="rounded text-emerald-600"
                          />
                          <div className="truncate text-start font-mono text-[11px]">
                            <span className="font-bold text-indigo-900 block">{formatLotLabel(lot, isAr)}</span>
                          </div>
                        </label>
                      );
                    })}
                </div>
              </div>

              {/* LIVE SCOPE MATCHING SUMMARY BANNER */}
              <div
                className="p-3.5 bg-gradient-to-r from-indigo-50 to-emerald-50 border border-indigo-200 rounded-2xl flex items-center justify-between"
                title={isAr ? 'سيتم توليد شيتات Excel مستقلة لكل مستودع مشمول بالنطاق' : 'Dedicated worksheet will be generated for each warehouse in scope'}
              >
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-indigo-600" />
                  <span className="font-extrabold text-xs text-slate-900 block">
                    {isAr ? 'ملخص النطاق' : 'Scope Summary'}
                  </span>
                </div>
                <div className="text-end">
                  <span className="font-mono font-extrabold text-base text-indigo-800 bg-white px-3 py-1 rounded-xl border border-indigo-200 shadow-2xs">
                    {isAr ? `${finalMatchingLots.length} لوط` : `${finalMatchingLots.length} Lots`}
                  </span>
                </div>
              </div>

              {/* Notes Textarea */}
              <div>
                <label
                  className="block text-xs font-bold text-slate-800 mb-1"
                  title={isAr ? 'ملاحظات وتوجيهات دورة الجرد' : 'Session Remarks'}
                >
                  {isAr ? 'ملاحظات' : 'Notes'}
                </label>
                <textarea
                  rows="2"
                  value={sessionNotes}
                  onChange={(e) => setSessionNotes(e.target.value)}
                  placeholder={isAr ? 'ملاحظات الدورة...' : 'Count remarks...'}
                  className="w-full p-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={finalMatchingLots.length === 0}
                  title={isAr ? 'تأكيد وقفل النطاق وبدء دورة الجرد' : 'Lock scope and start stock count'}
                  className="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>{isAr ? 'بدء الجرد' : 'Start Count'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT FOUND LINE COUNT MODAL */}
      {showEditLineModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit3 className="h-5 w-5 text-indigo-600" />
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr ? 'إدخال نتائج الجرد الفعلي' : 'Enter Actual Count Findings'}
                  >
                    {isAr ? 'تسجيل الجرد' : 'Enter Count'}
                  </h3>
                  {showEditLineModal.session?.id && (
                    <CopyableCode code={showEditLineModal.session.id} />
                  )}
                </div>
              </div>
              <button onClick={() => setShowEditLineModal(null)} className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveLineFoundCount} className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <span className="font-bold text-slate-900 block">{showEditLineModal.line.itemNameAr}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyableCode code={showEditLineModal.line.variantCode} />
                  <CopyableCode code={showEditLineModal.line.lotNumber} prefix="Lot:" className="text-indigo-600/80 hover:text-indigo-800" />
                </div>
                <div className="text-[11px] font-bold text-slate-700 pt-1 border-t border-slate-200 flex justify-between">
                  <span>{isAr ? 'الرصيد الدفتري' : 'Book Qty'}</span>
                  <span className="font-mono text-indigo-700">{showEditLineModal.line.bookSmallQty?.toLocaleString()} {showEditLineModal.line.smallUnit}</span>
                </div>
              </div>

              {(() => {
                const lineAllowFractions = showEditLineModal.line.allowFractions !== undefined
                  ? showEditLineModal.line.allowFractions
                  : resolveItemAllowFractions(itemsMaster.find((i) => i.code === showEditLineModal.line.itemId || i.id === showEditLineModal.line.itemId));

                return (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label
                          className="block text-[10px] font-bold text-slate-700 mb-0.5"
                          title={isAr ? 'الكمية الفعلية بالوحدة الكبرى' : 'Found Large Units'}
                        >
                          {isAr ? `الفعلي (${showEditLineModal.line.largeUnitName})` : `Actual (${showEditLineModal.line.largeUnitName})`}
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          placeholder="0"
                          value={showEditLineModal.line.actualLargeQty !== undefined ? showEditLineModal.line.actualLargeQty : ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const ratio = Number(showEditLineModal.line.packagingRatio || 1);
                            const rem = Number(showEditLineModal.line.actualSmallRemainingQty || 0);
                            const lQty = val === '' ? 0 : Number(val);
                            const hasInputs = val !== '' || showEditLineModal.line.actualSmallRemainingQty !== '';
                            const rawTotal = (lQty * ratio) + rem;
                            const calculatedSmall = hasInputs ? (lineAllowFractions ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal)) : null;
                            const updatedLine = {
                              ...showEditLineModal.line,
                              actualLargeQty: val,
                              actualSmallQty: calculatedSmall,
                            };
                            setShowEditLineModal({ ...showEditLineModal, line: updatedLine });
                          }}
                          className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold text-slate-900"
                        />
                      </div>

                      <div>
                        <label
                          className="block text-[10px] font-bold text-slate-700 mb-0.5"
                          title={isAr ? 'المتبقي فرط بالوحدة الصغرى' : 'Remaining Loose Small'}
                        >
                          {isAr ? `فرط (${showEditLineModal.line.smallUnit})` : `Loose (${showEditLineModal.line.smallUnit})`}
                        </label>
                        <input
                          type="number"
                          step={lineAllowFractions ? "0.001" : "1"}
                          min="0"
                          placeholder="0"
                          value={showEditLineModal.line.actualSmallRemainingQty !== undefined ? showEditLineModal.line.actualSmallRemainingQty : ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const ratio = Number(showEditLineModal.line.packagingRatio || 1);
                            const lQty = Number(showEditLineModal.line.actualLargeQty || 0);
                            const rem = val === '' ? 0 : Number(val);
                            const hasInputs = showEditLineModal.line.actualLargeQty !== '' || val !== '';
                            const rawTotal = (lQty * ratio) + rem;
                            const calculatedSmall = hasInputs ? (lineAllowFractions ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal)) : null;
                            const updatedLine = {
                              ...showEditLineModal.line,
                              actualSmallRemainingQty: val,
                              actualSmallQty: calculatedSmall,
                            };
                            setShowEditLineModal({ ...showEditLineModal, line: updatedLine });
                          }}
                          className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold text-slate-900"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        className="block text-[10px] font-bold text-slate-700 mb-0.5"
                        title={isAr ? 'إجمالي الفعلي بالوحدة الصغرى' : 'Total Found in Small Unit'}
                      >
                        {isAr ? `الإجمالي (${showEditLineModal.line.smallUnit}) *` : `Total (${showEditLineModal.line.smallUnit}) *`}
                      </label>
                      <input
                        type="number"
                        step={lineAllowFractions ? "0.001" : "1"}
                        required
                        min="0"
                        placeholder="0"
                        value={showEditLineModal.line.actualSmallQty !== null && showEditLineModal.line.actualSmallQty !== undefined ? showEditLineModal.line.actualSmallQty : ''}
                        onChange={(e) => {
                          let val = e.target.value === '' ? null : Number(e.target.value);
                          if (val !== null && !lineAllowFractions) {
                            val = Math.round(val);
                          }
                          const ratio = Number(showEditLineModal.line.packagingRatio || 1);
                          const updatedLine = {
                            ...showEditLineModal.line,
                            actualSmallQty: val,
                            actualLargeQty: val !== null && ratio > 1 ? Number((val / ratio).toFixed(2)) : '',
                            actualSmallRemainingQty: '',
                          };
                          setShowEditLineModal({ ...showEditLineModal, line: updatedLine });
                        }}
                        className="w-full p-2 bg-indigo-50/50 border border-indigo-300 rounded-xl font-mono font-extrabold text-sm text-indigo-900"
                      />
                    </div>
                  </>
                );
              })()}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditLineModal(null)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-xs cursor-pointer"
                >
                  {isAr ? 'حفظ الفعلي' : 'Save Count'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ATTACHMENT MANAGER MODAL (Images & PDFs) */}
      {showAttachmentModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Paperclip className="h-5 w-5 text-indigo-600" />
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr ? 'أوراق واستمارات الجرد الممسوحة يدوياً' : 'Handwritten Count Attachments'}
                  >
                    {isAr ? 'مرفقات الجرد' : 'Attachments'}
                  </h3>
                  <CopyableCode code={showAttachmentModal.id} />
                </div>
              </div>
              <button onClick={() => setShowAttachmentModal(null)} className="p-1 text-slate-400 hover:text-slate-700 rounded-lg">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 border-2 border-dashed border-indigo-200 rounded-2xl bg-indigo-50/40 flex flex-col items-center justify-center gap-2 text-center">
              <SplitUploadQrButton
                isAr={isAr}
                variant="primary"
                multiple
                accept="image/*,application/pdf"
                label={isAr ? 'رفع المرفقات' : 'Upload Files'}
                sessionLabel={isAr ? 'أوراق الجرد' : 'Count Sheets'}
                currentUser={currentUser}
                onFilesSelect={(files) => handleUploadAttachment({ target: { files, value: '' } }, showAttachmentModal)}
                className="min-w-[230px]"
              />
              <span className="text-[10px] text-slate-400">JPG, PNG, PDF</span>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
              {showAttachmentModal.attachments?.length === 0 ? (
                <div className="p-6 text-center text-slate-400">
                  {isAr ? 'لا توجد مرفقات' : 'No attachments'}
                </div>
              ) : (
                showAttachmentModal.attachments?.map((att) => (
                  <div key={att.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      {att.type === 'pdf' ? <FileText className="h-4 w-4 text-rose-600 shrink-0" /> : <ImageIcon className="h-4 w-4 text-indigo-600 shrink-0" />}
                      <span className="font-bold text-slate-800 truncate">{att.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono shrink-0">({att.size})</span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={att.data}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1 text-indigo-600 hover:bg-indigo-100 rounded transition"
                        title={isAr ? 'معاينة المرفق' : 'Preview'}
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteAttachment(att.id, showAttachmentModal)}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded transition cursor-pointer"
                        title={isAr ? 'حذف المرفق' : 'Delete'}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAttachmentModal(null)}
                className="px-4 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-bold"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE OFFICIAL STOCK COUNT SHEET MODAL */}
      {printSessionData && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3 print:hidden">
              <div className="flex items-center gap-2">
                <Printer className="h-5 w-5 text-indigo-600" />
                <h3
                  className="font-extrabold text-sm text-slate-900"
                  title={isAr ? 'استمارة جرد المخزون الفعلي الرسمية' : 'Official Physical Stock Count Sheet'}
                >
                  {isAr ? 'استمارة الجرد' : 'Count Sheet'}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  title={isAr ? 'طباعة استمارة الجرد' : 'Print Form'}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>{isAr ? 'طباعة' : 'Print'}</span>
                </button>
                <button onClick={() => setPrintSessionData(null)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Printable Form Content */}
            <div className="space-y-4 text-xs">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-start">
                <div>
                  <h1 className="text-base font-extrabold text-slate-900">
                    {isAr
                      ? (companyProfile.tradeNameAr || companyProfile.legalName)
                      : (companyProfile.tradeNameEn || companyProfile.legalName)}
                  </h1>
                  <h2 className="text-sm font-bold text-indigo-900 mt-0.5">{isAr ? 'استمارة ولائحة حصر الجرد المخزني الفعلي' : 'Physical Inventory Count Sheet'}</h2>
                  <span className="font-mono text-slate-500 font-bold block mt-1">{isAr ? 'رقم الإذن:' : 'ID:'} {printSessionData.id}</span>
                </div>
                <div className="text-end font-mono text-xs">
                  <div>{isAr ? 'تاريخ الجرد:' : 'Date:'} {printSessionData.sessionDate}</div>
                  <div>{isAr ? 'المسؤول المنسق:' : 'Auditor:'} {printSessionData.createdBy}</div>
                </div>
              </div>

              {/* Printable Table */}
              <table className="w-full border-collapse border border-slate-400 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-900 font-bold border-b border-slate-400">
                    <th className="border border-slate-400 p-1.5 text-center w-8">#</th>
                    <th className="border border-slate-400 p-1.5 text-start">{isAr ? 'المستودع' : 'WH'}</th>
                    <th className="border border-slate-400 p-1.5 text-start">{isAr ? 'كود واسم الخامة' : 'Item'}</th>
                    <th className="border border-slate-400 p-1.5 text-start">{isAr ? 'رقم اللوط / التشغيلة' : 'Lot #'}</th>
                    <th className="border border-slate-400 p-1.5 text-center">{isAr ? 'الرصيد الدفتري المتوقع' : 'Book Expected'}</th>
                    <th className="border border-slate-400 p-1.5 text-center w-28">{isAr ? 'الفعلي المحصور (كبرى)' : 'Actual (Large)'}</th>
                    <th className="border border-slate-400 p-1.5 text-center w-28">{isAr ? 'إجمالي الفعلي (صغرى)' : 'Actual (Total Small)'}</th>
                    <th className="border border-slate-400 p-1.5 text-start w-36">{isAr ? 'ملاحظات وتوقيع اللجان' : 'Auditor Notes'}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortStockCountLines(printSessionData.lines || []).map((l, idx) => (
                    <tr key={idx} className="border-b border-slate-300">
                      <td className="border border-slate-300 p-1 text-center font-mono">{idx + 1}</td>
                      <td className="border border-slate-300 p-1 font-bold">{getWarehouseName(l.warehouseId)}</td>
                      <td className="border border-slate-300 p-1">
                        <div className="font-bold">{l.itemNameAr}</div>
                        <div className="font-mono text-[10px] text-slate-500">{l.variantCode} {l.variantSpecs ? `(${l.variantSpecs})` : ''}</div>
                      </td>
                      <td className="border border-slate-300 p-1 font-mono font-bold text-indigo-900">{l.lotNumber}</td>
                      <td className="border border-slate-300 p-1 text-center font-mono font-bold">
                        <div>{l.bookSmallQty.toLocaleString()} {l.smallUnit}</div>
                        {l.packagingRatio > 1 && (
                          <span className="text-[10px] text-slate-500 font-normal">({l.bookLargeQty} {l.largeUnitName})</span>
                        )}
                      </td>
                      <td className="border border-slate-300 p-1 text-center font-mono">
                        {l.actualLargeQty !== '' && l.actualLargeQty !== null && l.actualLargeQty !== undefined ? l.actualLargeQty : '...........'}
                      </td>
                      <td className="border border-slate-300 p-1 text-center font-mono">
                        {l.actualSmallQty !== null && l.actualSmallQty !== undefined ? l.actualSmallQty.toLocaleString() : '...........'}
                      </td>
                      <td className="border border-slate-300 p-1 text-slate-500">{l.notes || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* 3 Signatures Box */}
              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-300 text-center text-xs">
                <div className="p-3 border border-slate-300 rounded-xl bg-slate-50">
                  <span className="text-slate-500 block mb-1">{isAr ? 'عضو لجنة الجرد المخزني' : 'Audit Committee Member'}</span>
                  <span className="font-bold block mt-3">....................................</span>
                </div>
                <div className="p-3 border border-slate-300 rounded-xl bg-slate-50">
                  <span className="text-slate-500 block mb-1">{isAr ? 'أمين العهدة والمخزن' : 'Storekeeper in Charge'}</span>
                  <span className="font-bold block mt-3">....................................</span>
                </div>
                <div className="p-3 border border-slate-300 rounded-xl bg-slate-50">
                  <span className="text-slate-500 block mb-1">{isAr ? 'المسؤول العام / الإدارة المالية' : 'General Admin / Finance'}</span>
                  <span className="font-bold block mt-3">....................................</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SESSION AUDIT TRAIL MODAL */}
      {showSessionAuditModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[88vh] flex flex-col justify-between overflow-hidden">
            {/* Modal Header */}
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-base text-slate-900"
                    title={isAr ? 'سجل التدقيق والعمليات لدورة الجرد' : 'Stock Count Session Audit Trail'}
                  >
                    {isAr ? 'سجل التدقيق' : 'Audit Trail'}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <CopyableCode code={showSessionAuditModal.id} className="text-indigo-700 hover:text-indigo-900" />
                    <span className="text-[10px] text-slate-400">•</span>
                    <span className="text-[10px] font-mono text-slate-500 tabular-nums">{showSessionAuditModal.sessionDate}</span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setShowSessionAuditModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Audit Logs Timeline */}
            <div className="flex-1 overflow-y-auto space-y-3 p-1 text-xs">
              {(!showSessionAuditModal.auditLogs || showSessionAuditModal.auditLogs.length === 0) ? (
                <div className="p-8 text-center text-slate-400">
                  {isAr ? 'لا توجد سجلات' : 'No audit logs'}
                </div>
              ) : (
                [...showSessionAuditModal.auditLogs].reverse().map((log, lIdx) => (
                  <div
                    key={log.id || lIdx}
                    className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl space-y-1.5 hover:bg-slate-100/60 transition"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
                        <CheckCircle2 className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span>{isAr ? log.actionAr : log.actionEn || log.actionAr}</span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 font-bold bg-white px-2 py-0.5 rounded border border-slate-200">
                        {log.displayDate || log.timestamp?.split('T')[0]} {log.displayTime ? `• ${log.displayTime}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1 border-t border-slate-200/60">
                      <span className="flex items-center gap-1">
                        <span className="font-semibold text-slate-500">{isAr ? 'المنفذ:' : 'By:'}</span>
                        <span className="font-bold text-slate-800">{log.user}</span>
                      </span>

                      {log.details && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
                          {log.details.item && <span>{log.details.item} • </span>}
                          {log.details.lotNumber && (
                            <CopyableCode code={log.details.lotNumber} prefix="Lot:" className="text-indigo-600/80 hover:text-indigo-800" />
                          )}
                          {log.details.newActual !== undefined && (
                            <span>
                              [{log.details.previousActual} {isAr ? '←' : '➔'} <b className="text-emerald-700">{log.details.newActual} {log.details.unit}</b>]
                            </span>
                          )}
                          {log.details.approvedCount && (
                            <span className="font-bold text-emerald-700">({log.details.approvedCount} {isAr ? 'معتمد' : 'approved'})</span>
                          )}
                          {log.details.fileNames && <span>({log.details.fileNames})</span>}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSessionAuditModal(null)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ROW-LEVEL AUDIT TRAIL MODAL (PER SINGLE ITEM / LOT) */}
      {showLineHistoryModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] animate-in fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[85vh] flex flex-col justify-between overflow-hidden">
            {/* Modal Header */}
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3
                      className="font-extrabold text-sm text-slate-900"
                      title={isAr ? 'سجل وتاريخ تعديلات اللوط' : 'Lot Count Change History'}
                    >
                      {isAr ? 'سجل اللوط' : 'Lot History'}
                    </h3>
                    {showLineHistoryModal.session?.id && (
                      <CopyableCode code={showLineHistoryModal.session.id} />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <span className="text-[11px] font-semibold text-slate-700">{showLineHistoryModal.line.itemNameAr}</span>
                    {showLineHistoryModal.line.variantCode && (
                      <CopyableCode code={showLineHistoryModal.line.variantCode} />
                    )}
                    <CopyableCode code={showLineHistoryModal.line.lotNumber} prefix="Lot:" className="text-indigo-600/80 hover:text-indigo-800" />
                  </div>
                </div>
              </div>
              <button
                onClick={() => setShowLineHistoryModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scope & Book Summary Bar */}
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 grid grid-cols-3 gap-2 text-center text-xs">
              <div>
                <span className="text-[10px] text-slate-400 block">{isAr ? 'المستودع' : 'Warehouse'}</span>
                <span className="font-bold text-slate-800 text-[11px]">{getWarehouseName(showLineHistoryModal.line.warehouseId)}</span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">{isAr ? 'الرصيد الدفتري' : 'Book Expected'}</span>
                <span className="font-mono font-bold text-slate-900 text-[11px]">
                  {showLineHistoryModal.line.bookSmallQty?.toLocaleString()} {showLineHistoryModal.line.smallUnit}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 block">{isAr ? 'الفعلي' : 'Actual'}</span>
                <span className="font-mono font-extrabold text-indigo-700 text-[11px]">
                  {showLineHistoryModal.line.actualSmallQty !== null && showLineHistoryModal.line.actualSmallQty !== undefined
                    ? `${Number(showLineHistoryModal.line.actualSmallQty).toLocaleString()} ${showLineHistoryModal.line.smallUnit}`
                    : (isAr ? 'غير محدد' : 'Unset')}
                </span>
              </div>
            </div>

            {/* Change History Timeline */}
            <div className="flex-1 overflow-y-auto space-y-2.5 p-1 text-xs">
              {(!showLineHistoryModal.line.history || showLineHistoryModal.line.history.length === 0) ? (
                <div className="p-8 text-center text-slate-400">
                  {isAr ? 'لا توجد تعديلات' : 'No changes logged'}
                </div>
              ) : (
                [...showLineHistoryModal.line.history].reverse().map((entry, idx) => {
                  const stepNum = showLineHistoryModal.line.history.length - idx;
                  const prevText = entry.previousCount !== null && entry.previousCount !== undefined
                    ? `${Number(entry.previousCount).toLocaleString()}`
                    : (isAr ? 'فارغ' : 'Empty');

                  return (
                    <div
                      key={entry.id || idx}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-1.5 hover:bg-indigo-50/20 transition"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.2 bg-indigo-100 text-indigo-800 font-mono font-bold rounded text-[10px]">
                            #{stepNum}
                          </span>
                          <span className="font-bold text-slate-800">
                            {entry.source === 'xlsx_import' 
                              ? (isAr ? 'استيراد Excel' : 'Excel Import') 
                              : (isAr ? 'تعديل يدوي' : 'Manual Edit')}
                          </span>
                        </div>

                        <span className="text-[10px] font-mono text-slate-400 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {entry.displayDate} • {entry.displayTime}
                        </span>
                      </div>

                      {/* Values Change Progression (RTL / LTR Adaptive) */}
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/60 text-[11px]">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="text-slate-400 line-through">{prevText}</span>
                          <span className="text-indigo-600 font-extrabold text-sm">{isAr ? '←' : '➔'}</span>
                          <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            {Number(entry.newCount).toLocaleString()} {entry.unit}
                          </span>
                        </div>

                        <span className="text-[10px] text-slate-500 font-medium">
                          {isAr ? 'بواسطة:' : 'By:'} <b className="text-slate-800">{entry.user}</b>
                        </span>
                      </div>

                      {/* Large unit breakdown if available */}
                      {(entry.largeCount !== null && entry.largeCount !== undefined) && (
                        <div className="text-[10px] text-slate-500 font-mono">
                          ({entry.largeCount} {entry.largeUnitName} + {entry.looseCount || 0} {entry.unit})
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowLineHistoryModal(null)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DIRECT STOCK & LOT LEVEL ADJUSTMENT MODAL */}
      {showDirectAdjModal && (() => {
        const {
          warehouseId,
          itemId,
          variantCode,
          lotMode,
          selectedLotNumber,
          newLotNumber,
          bookSmallQty,
          actualSmallQty,
          actualLargeQty,
          actualSmallRemainingQty,
          unitCost,
          supplierId,
          supplierName,
          affectSupplierBalance,
          supplierBatchNo,
          productionDate,
          expiryDate,
          reason,
        } = directAdjForm;

        const selectedItem = itemsMaster.find((i) => i.code === itemId || i.id === itemId);
        const itemAllowFractions = resolveItemAllowFractions(selectedItem);
        const variations = selectedItem?.variations || [];
        const selectedVariant = variations.find((v) => v.variantCode === variantCode) || {};
        const ratio = Number(selectedVariant.packagingRatio || selectedItem?.packagingRatio || 1);

        // All company lots of this item & variant (so users can select an existing lot to adjust/add into this warehouse)
        const allMatchingCompanyLots = Object.values(liveStockMatrix.lotMap).filter((l) => {
          const matchItem = l.itemId === itemId;
          const matchVar = l.variantCode === variantCode;
          return matchItem && matchVar && l.availableQty > 0;
        });

        // Group by unique lotNumber: prioritize local warehouse entry if present
        const uniqueLotsMap = new Map();
        allMatchingCompanyLots.forEach((l) => {
          const isLocal = l.warehouseId === warehouseId || matchWarehouse(warehouseId, l.warehouseObj);
          const existing = uniqueLotsMap.get(l.lotNumber);
          if (!existing || isLocal) {
            uniqueLotsMap.set(l.lotNumber, {
              ...l,
              isLocal,
              localQty: isLocal ? l.availableQty : 0,
              whName: getWarehouseName(l.warehouseId),
              warehouseName: getWarehouseName(l.warehouseId),
              allowFractions: itemAllowFractions,
            });
          }
        });
        const activeLotsForSelection = Array.from(uniqueLotsMap.values());

        const actualNum = actualSmallQty === '' || actualSmallQty === null ? 0 : Number(actualSmallQty);
        const bookNum = lotMode === 'existing' ? Number(bookSmallQty || 0) : 0;
        const varianceDelta = actualNum - bookNum;
        const finalCost = Number(unitCost || selectedVariant.openingUnitCost || 0);
        const financialImpact = varianceDelta * finalCost;

        return (
          <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-[9999] overflow-y-auto animate-in fade-in duration-150">
            <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
              {/* Header */}
              <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-50 text-emerald-700 rounded-xl">
                    <Sliders className="h-5 w-5" />
                  </div>
                  <div>
                    <h3
                      className="font-extrabold text-sm text-slate-900"
                      title={
                        isAr
                          ? 'تسوية فورية على مستوى التنوع واللوط مع خيار التأثير المالي على المورد'
                          : 'Adjust specific variant & lot with optional supplier balance impact'
                      }
                    >
                      {isAr ? 'تسوية مباشرة' : 'Direct Adjustment'}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDirectAdjModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveDirectAdjustment} className="space-y-3.5 text-xs">
                {/* 1. Target Warehouse, Item & Variation */}
                <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {/* Warehouse */}
                    <div>
                      <label
                        className="block text-[10px] font-bold text-slate-700 mb-1"
                        title={isAr ? 'المستودع المستهدف' : 'Target Warehouse'}
                      >
                        {isAr ? 'المستودع *' : 'Warehouse *'}
                      </label>
                      <select
                        value={warehouseId}
                        onChange={(e) => {
                          const wId = e.target.value;
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            warehouseId: wId,
                            selectedLotNumber: '',
                            bookSmallQty: 0,
                            actualSmallQty: '',
                            actualLargeQty: '',
                            actualSmallRemainingQty: '',
                          }));
                        }}
                        className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-800 text-xs focus:ring-2 focus:ring-emerald-500"
                        required
                      >
                        {warehouses.map((wh) => (
                          <option key={wh.id || wh.code} value={wh.id || wh.code}>
                            [{wh.code}] {isAr ? wh.nameAr : (wh.nameEn || wh.nameAr)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Item Master */}
                    <div>
                      <label
                        className="block text-[10px] font-bold text-slate-700 mb-1"
                        title={isAr ? 'الخامة / الصنف' : 'Raw Material / Item'}
                      >
                        {isAr ? 'الصنف *' : 'Item *'}
                      </label>
                      <SearchableSelect
                        value={itemId}
                        onChange={(code) => {
                          const item = itemsMaster.find((i) => i.code === code || i.id === code);
                          const vars = item?.variations || [];
                          const firstVar = vars[0];
                          const supId = firstVar?.supplierId || '';
                          const resolvedSupName = firstVar?.supplierName || suppliersList.find((s) => s.id === supId)?.name || '';

                          setDirectAdjForm((prev) => ({
                            ...prev,
                            itemId: code,
                            variantCode: firstVar?.variantCode || '',
                            selectedLotNumber: '',
                            bookSmallQty: 0,
                            actualSmallQty: '',
                            actualLargeQty: '',
                            actualSmallRemainingQty: '',
                            unitCost: firstVar?.openingUnitCost || '',
                            supplierId: supId,
                            supplierName: resolvedSupName,
                          }));
                        }}
                        options={itemsMaster.filter((i) => i.status !== 'inactive').map((item) => ({
                          value: item.code,
                          label: item.nameAr,
                          sublabel: item.code,
                        }))}
                        placeholder={isAr ? 'اختر الصنف...' : 'Select Item...'}
                        isAr={isAr}
                        required
                      />
                    </div>

                    {/* Variant */}
                    <div>
                      <label
                        className="block text-[10px] font-bold text-slate-700 mb-1"
                        title={isAr ? 'تنوع الخامة والمواصفة' : 'Variation & Specs'}
                      >
                        {isAr ? 'التنوع *' : 'Variant *'}
                      </label>
                      <VariantComboBox
                        variations={variations}
                        value={variantCode}
                        disabled={!itemId}
                        onChange={(vCode, vObj) => {
                          const supId = vObj?.supplierId || '';
                          const resolvedSupName = vObj?.supplierName || suppliersList.find((s) => s.id === supId)?.name || '';

                          setDirectAdjForm((prev) => ({
                            ...prev,
                            variantCode: vCode,
                            selectedLotNumber: '',
                            bookSmallQty: 0,
                            actualSmallQty: '',
                            actualLargeQty: '',
                            actualSmallRemainingQty: '',
                            unitCost: vObj?.openingUnitCost || prev.unitCost,
                            supplierId: supId || prev.supplierId,
                            supplierName: resolvedSupName || prev.supplierName,
                          }));
                        }}
                        returnKey="variantCode"
                        isAr={isAr}
                        size="md"
                      />
                    </div>
                  </div>
                  {(itemId || variantCode) && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                      {itemId && <CopyableCode code={itemId} prefix={isAr ? 'الصنف:' : 'Item:'} />}
                      {variantCode && <CopyableCode code={variantCode} prefix={isAr ? 'التنوع:' : 'Variant:'} />}
                    </div>
                  )}
                </div>

                {/* 2. Lot Mode Toggle (Existing Lot vs New Lot) */}
                <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span
                      className="font-extrabold text-slate-900 flex items-center gap-1.5"
                      title={isAr ? 'تحديد رقم التشغيلة واللوط (LOT Target)' : 'Target Lot Configuration'}
                    >
                      <Tag className="h-4 w-4 text-indigo-600" />
                      <span>{isAr ? '٢. اللوط' : '2. Lot'}</span>
                    </span>

                    <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            lotMode: 'existing',
                            actualSmallQty: '',
                            actualLargeQty: '',
                            actualSmallRemainingQty: '',
                          }));
                        }}
                        className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                          lotMode === 'existing' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? 'لوط حالي' : 'Existing Lot'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            lotMode: 'new',
                            selectedLotNumber: '',
                            bookSmallQty: 0,
                            actualSmallQty: '',
                            actualLargeQty: '',
                            actualSmallRemainingQty: '',
                          }));
                        }}
                        className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                          lotMode === 'new' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {isAr ? '+ لوط جديد' : '+ New Lot'}
                      </button>
                    </div>
                  </div>

                  {lotMode === 'existing' ? (
                    <div>
                      <label
                        className="block text-[10px] font-bold text-slate-700 mb-1"
                        title={isAr ? 'اختر اللوط المراد تعديل رصيده' : 'Select Lot to Adjust'}
                      >
                        {isAr ? 'اللوط *' : 'Lot *'}
                      </label>
                      <select
                        value={selectedLotNumber}
                        disabled={!variantCode}
                        onChange={(e) => {
                          const lotNo = e.target.value;
                          const targetLotObj = activeLotsForSelection.find((l) => l.lotNumber === lotNo);
                          const bookQty = targetLotObj ? (targetLotObj.isLocal ? targetLotObj.localQty : 0) : 0;

                          setDirectAdjForm((prev) => {
                            const supId = targetLotObj?.supplierId || selectedVariant.supplierId || prev.supplierId || '';
                            const resolvedSupName = targetLotObj?.supplierName || selectedVariant.supplierName || suppliersList.find((s) => s.id === supId)?.name || prev.supplierName || '';
                            return {
                              ...prev,
                              selectedLotNumber: lotNo,
                              bookSmallQty: bookQty,
                              unitCost: targetLotObj?.unitPrice !== undefined ? targetLotObj.unitPrice : prev.unitCost,
                              supplierId: supId,
                              supplierName: resolvedSupName,
                              actualSmallQty: '',
                              actualLargeQty: '',
                              actualSmallRemainingQty: '',
                            };
                          });
                        }}
                        className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-slate-900 text-xs focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100"
                        required
                      >
                        <option value="">{variantCode ? (isAr ? 'اختر اللوط...' : 'Select Lot...') : (isAr ? 'اختر التنوع أولاً' : 'Select Variant First')}</option>
                        {activeLotsForSelection.map((lot) => (
                          <option key={lot.lotNumber} value={lot.lotNumber}>
                            {formatLotLabel(lot, isAr)}
                          </option>
                        ))}
                      </select>

                      {selectedLotNumber && (
                        <div className="p-2.5 bg-indigo-50/70 border border-indigo-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-[11px] mt-2 font-mono">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-indigo-950">{isAr ? 'الرصيد الدفتري' : 'Book Balance'}</span>
                            <CopyableCode code={selectedLotNumber} prefix="Lot:" className="text-indigo-700 hover:text-indigo-900" />
                          </div>
                          <span className="font-extrabold text-indigo-800 bg-white px-2 py-0.5 rounded border border-indigo-200">
                            {Number(bookSmallQty).toLocaleString()} {selectedVariant.smallUnit || selectedItem?.smallUnit || 'قطعة'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* New Lot Creation Inputs */
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <div className="flex items-center justify-between mb-0.5">
                            <label
                              className="block text-[10px] font-bold text-slate-700"
                              title={isAr ? 'رقم اللوط الجديد (تلقائي أو مخصص)' : 'New Lot # (Auto or Custom)'}
                            >
                              {isAr ? 'رقم اللوط *' : 'Lot # *'}
                            </label>
                            {newLotNumber?.trim() && <CopyableCode code={newLotNumber} />}
                          </div>
                          <input
                            type="text"
                            required
                            value={newLotNumber}
                            onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, newLotNumber: e.target.value }))}
                            className="w-full p-2 border border-emerald-300 rounded-xl bg-white font-mono font-bold text-emerald-950 text-xs"
                          />
                        </div>

                        <div>
                          <label
                            className="block text-[10px] font-bold text-slate-700 mb-0.5"
                            title={isAr ? 'تكلفة شراء الوحدة (EGP)' : 'Unit Cost (EGP)'}
                          >
                            {isAr ? 'تكلفة الوحدة *' : 'Unit Cost *'}
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            placeholder="0.00"
                            value={unitCost}
                            onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, unitCost: e.target.value }))}
                            className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-xs"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label
                            className="block text-[10px] font-bold text-slate-500 mb-0.5"
                            title={isAr ? 'تشغيلة المورد (اختياري)' : 'Supplier Batch # (Optional)'}
                          >
                            {isAr ? 'تشغيلة المورد' : 'Supplier Batch'}
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. LOT-SUP-01"
                            value={supplierBatchNo}
                            onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, supplierBatchNo: e.target.value }))}
                            className="w-full p-1.5 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                            {isAr ? 'تاريخ الإنتاج:' : 'Production Date:'}
                          </label>
                          <input
                            type="date"
                            value={productionDate}
                            onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, productionDate: e.target.value }))}
                            className="w-full p-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                            {isAr ? 'تاريخ الصلاحية:' : 'Expiry Date:'}
                          </label>
                          <input
                            type="date"
                            value={expiryDate}
                            onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, expiryDate: e.target.value }))}
                            className="w-full p-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Actual Count & Live Variance Calculation */}
                <div className="p-3.5 bg-emerald-50/50 border border-emerald-200 rounded-2xl space-y-2.5">
                  <span
                    className="font-extrabold text-emerald-950 block"
                    title={isAr ? 'الرصيد الفعلي بعد الجرد والتسوية' : 'Actual Reconciled Balance'}
                  >
                    {isAr ? '٣. الرصيد الفعلي' : '3. Actual Balance'}
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                        {isAr ? `الفعلي (${selectedVariant.largeUnitName || selectedItem?.largeUnitName || 'كرتونة'})` : `Actual (${selectedVariant.largeUnitName || selectedItem?.largeUnitName || 'Large'})`}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="0"
                        value={actualLargeQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          const lQty = val === '' ? 0 : Number(val);
                          const rem = Number(actualSmallRemainingQty || 0);
                          const rawTotal = (lQty * ratio) + rem;
                          const total = val === '' && !actualSmallRemainingQty ? '' : (itemAllowFractions ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal));
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            actualLargeQty: val,
                            actualSmallQty: total,
                          }));
                        }}
                        className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                        {isAr ? `فرط (${selectedVariant.smallUnit || selectedItem?.smallUnit || 'قطعة'})` : `Loose (${selectedVariant.smallUnit || selectedItem?.smallUnit || 'Unit'})`}
                      </label>
                      <input
                        type="number"
                        step={itemAllowFractions ? "0.001" : "1"}
                        min="0"
                        placeholder="0"
                        value={actualSmallRemainingQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          const lQty = Number(actualLargeQty || 0);
                          const rem = val === '' ? 0 : Number(val);
                          const rawTotal = (lQty * ratio) + rem;
                          const total = !actualLargeQty && val === '' ? '' : (itemAllowFractions ? Math.round(rawTotal * 1000) / 1000 : Math.round(rawTotal));
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            actualSmallRemainingQty: val,
                            actualSmallQty: total,
                          }));
                        }}
                        className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold text-center text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-extrabold text-emerald-950 mb-0.5">
                        {isAr ? `الإجمالي (${selectedVariant.smallUnit || selectedItem?.smallUnit || 'قطعة'}) *` : `Total (${selectedVariant.smallUnit || selectedItem?.smallUnit || 'Unit'}) *`}
                      </label>
                      <input
                        type="number"
                        step={itemAllowFractions ? "0.001" : "1"}
                        required
                        min="0"
                        placeholder="0"
                        value={actualSmallQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          let sNum = val === '' ? '' : Number(val);
                          if (sNum !== '' && !itemAllowFractions) {
                            sNum = Math.round(sNum);
                          }
                          setDirectAdjForm((prev) => ({
                            ...prev,
                            actualSmallQty: sNum !== '' ? sNum : '',
                            actualLargeQty: sNum !== '' && ratio > 1 ? Number((sNum / ratio).toFixed(2)) : '',
                            actualSmallRemainingQty: '',
                          }));
                        }}
                        className="w-full p-2 border-2 border-emerald-400 rounded-xl bg-white font-mono font-extrabold text-center text-sm text-emerald-900"
                      />
                    </div>
                  </div>

                  {/* Variance Delta Summary */}
                  {actualSmallQty !== '' && (
                    <div className={`p-2.5 rounded-xl border flex items-center justify-between text-xs font-mono font-bold ${
                      varianceDelta > 0
                        ? 'bg-emerald-100 text-emerald-950 border-emerald-300'
                        : varianceDelta < 0
                        ? 'bg-rose-100 text-rose-950 border-rose-300'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                      <span title={isAr ? 'فارق التسوية (الفعلي - الدفتري)' : 'Reconciliation Variance (Actual - Book)'}>
                        {isAr ? 'فارق التسوية' : 'Variance'}:{' '}
                        <b className="text-sm">{varianceDelta > 0 ? `+${varianceDelta.toLocaleString()}` : varianceDelta.toLocaleString()} {selectedVariant.smallUnit || selectedItem?.smallUnit || 'قطعة'}</b>
                      </span>
                      {canViewPrices && (
                        <span>
                          {isAr ? 'الأثر المالي:' : 'Impact:'} {financialImpact.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* 4. Supplier Financial Impact Toggle (Default: False) */}
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                  <div
                    className="flex items-center justify-between"
                    title={
                      isAr
                        ? 'القيمة الافتراضية غير مفعلة (تسوية مخزنية داخلية بحتة دون المساس بحساب المورد). قم بالتفعيل فقط إذا كان الفارق سيتم قيده أو خصمه من كشف حساب المورد المعتمد.'
                        : 'Default: Pure inventory adjustment without altering vendor balance. Enable only if variance affects accounts payable.'
                    }
                  >
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900 select-none">
                      <input
                        type="checkbox"
                        checked={affectSupplierBalance}
                        onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, affectSupplierBalance: e.target.checked }))}
                        className="h-4 w-4 rounded accent-indigo-600"
                      />
                      <span className="flex items-center gap-1.5">
                        <CreditCard className="h-4 w-4 text-indigo-600" />
                        <span>{isAr ? 'تأثير على المورد' : 'Affect Supplier'}</span>
                      </span>
                    </label>

                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border bg-white text-slate-700">
                      {affectSupplierBalance ? (isAr ? 'مفعل' : 'Enabled') : (isAr ? 'داخلية' : 'Internal')}
                    </span>
                  </div>

                  {affectSupplierBalance && (() => {
                    const activeSupplierId = supplierId || selectedVariant.supplierId || '';
                    const activeSupplierName = supplierName || selectedVariant.supplierName || suppliersList.find((s) => s.id === activeSupplierId)?.name || (isAr ? 'غير مسجل' : 'Unknown');

                    return (
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        {/* Auto-Detected Linked Supplier Badge */}
                        <div className="p-2.5 bg-white border border-indigo-200 rounded-xl flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Building2 className="h-4 w-4 text-indigo-600 shrink-0" />
                            <div>
                              <span
                                className="text-[10px] text-slate-400 block font-medium"
                                title={isAr ? 'المورد المرتبط تلقائياً بالتنوع / اللوط المحدد' : 'Auto-Detected Linked Supplier'}
                              >
                                {isAr ? 'المورد المرتبط' : 'Linked Supplier'}
                              </span>
                              <span className="font-bold text-slate-900 text-xs block">
                                {activeSupplierName}
                              </span>
                              {activeSupplierId && <CopyableCode code={activeSupplierId} />}
                            </div>
                          </div>
                          {activeSupplierId && (
                            <span
                              title={isAr ? 'تم الربط التلقائي' : 'Auto-linked'}
                              className="text-[10px] font-mono font-bold px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md"
                            >
                              {isAr ? 'مرتبط' : 'Linked'}
                            </span>
                          )}
                        </div>

                        {/* Dropdown Selector */}
                        <div>
                          <label
                            className="block text-[10px] font-bold text-slate-600 mb-1"
                            title={isAr ? 'أو اختر مورد آخر للتأثير على حسابه (تجاوز)' : 'Or select different supplier (Override)'}
                          >
                            {isAr ? 'تغيير المورد' : 'Change Supplier'}
                          </label>
                          <select
                            value={activeSupplierId}
                            onChange={(e) => {
                              const sId = e.target.value;
                              const sObj = suppliersList.find((s) => s.id === sId);
                              setDirectAdjForm((prev) => ({ ...prev, supplierId: sId, supplierName: sObj?.name || '' }));
                            }}
                            className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-xs focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value="">{isAr ? 'اختر المورد...' : 'Select Supplier...'}</option>
                            {suppliersList.map((sup) => (
                              <option key={sup.id} value={sup.id}>
                                {sup.name} ({sup.id})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* 5. Justification / Reason */}
                <div>
                  <label
                    className="block text-[10px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'سبب ومبرر التسوية المخزنية (إلزامي)' : 'Adjustment Reason & Justification (Required)'}
                  >
                    {isAr ? 'سبب التسوية *' : 'Reason *'}
                  </label>
                  <textarea
                    rows={2}
                    required
                    placeholder={isAr ? 'سبب التسوية...' : 'Adjustment reason...'}
                    value={reason}
                    onChange={(e) => setDirectAdjForm((prev) => ({ ...prev, reason: e.target.value }))}
                    className="w-full p-2 border border-slate-300 rounded-xl bg-white text-xs"
                  />
                </div>

                {/* Footer Actions */}
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowDirectAdjModal(false)}
                    className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>

                  <button
                    type="submit"
                    disabled={isSavingDirectAdj}
                    title={isAr ? 'تأكيد وتنفيذ التسوية الفورية' : 'Confirm & Post Adjustment'}
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{isAr ? 'تنفيذ التسوية' : 'Post Adjustment'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}