import React, { useState, useEffect, useMemo } from 'react';
import RowActionMenu from './RowActionMenu';
import HairlineEmptyState from './HairlineEmptyState';
import { useTranslation } from 'react-i18next';
import { db, functions } from '../firebase';
import { getNextSequentialId, assertDocDoesNotExist } from '../utils/sequentialId';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  onSnapshot,
  query,
  where,
  doc,
  setDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import CountBreakdownAuditBadge from './shared/CountBreakdownAuditBadge';
import { isFractionalUnit, resolveItemAllowFractions } from '../utils/stockResolver';
import { buildFgStockMatrix } from '../utils/fgStockEngine';
import {
  sanitizePackingOptionNameForSave,
  hasMultiplePackingOptions,
  resolveDisplayPackingOptionLabel,
} from '../utils/packingOptionUtils';
import {
  Plus,
  Search,
  Package,
  Layers,
  Edit3,
  Trash2,
  Boxes,
  Tag,
  Barcode,
  Sparkles,
  Gift,
  Building2,
  ChevronDown,
  ChevronRight,
  X,
  PlusCircle,
  Receipt,
  Scale,
  Lock,
  UploadCloud,
  CheckCircle2,
  Ban,
  Image as ImageIcon,
  Calendar,
  Warehouse,
  Clock,
  FolderCog,
  ArrowUpDown,
  ExternalLink
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import SearchableSelect from './SearchableSelect';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import { useNotification } from '../context/NotificationContext';

// Lightweight Client-Side Image Compression Helper (<80KB Web-Ready Payloads)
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
      img.onerror = (error) => reject(error);
    };
    reader.onerror = (error) => reject(error);
  });
};

// Initial Seed Categories / Product Lines
const DEFAULT_PRODUCT_LINES = [
  { id: 'white_o', key: 'white_o', sortOrder: 1, nameAr: 'WHITE O (خل اقتصادي)', nameEn: 'WHITE O (Economic)', color: '#d97706' },
  { id: 'white_t', key: 'white_t', sortOrder: 2, nameAr: 'WHITE T (خل عادي / ممتاز)', nameEn: 'WHITE T (Standard)', color: '#0d6cba' },
  { id: 'tahini', key: 'tahini', sortOrder: 3, nameAr: 'طحينة (Tahini)', nameEn: 'Tahini', color: '#ea580c' },
  { id: 'rice', key: 'rice', sortOrder: 4, nameAr: 'أرز (Rice)', nameEn: 'Rice', color: '#059669' },
  { id: 'others', key: 'others', sortOrder: 5, nameAr: 'أخرى (Others)', nameEn: 'Others', color: '#475569' },
];

export default function FinishedProductsMaster({ currentUser = {}, permissions = null }) {
  const { showAlert, showConfirm } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';

  // Dynamic Authority Resolvers
  const canCreate = isGeneralAdmin || (
    permissions?.actions?.['finished_products.canCreate'] !== undefined
      ? permissions.actions['finished_products.canCreate'] === true
      : permissions?.actions?.canCreate === true
  );

  const canEdit = isGeneralAdmin || (
    permissions?.actions?.['finished_products.canEdit'] !== undefined
      ? permissions.actions['finished_products.canEdit'] === true
      : permissions?.actions?.canEdit === true
  );

  const canDelete = isGeneralAdmin || (
    permissions?.actions?.['finished_products.canDelete'] !== undefined
      ? permissions.actions['finished_products.canDelete'] === true
      : permissions?.actions?.canDelete === true
  );

  // Cloud State
  const [categories, setCategories] = useState(DEFAULT_PRODUCT_LINES);
  const [products, setProducts] = useState([]);
  const [clientsList, setClientsList] = useState([]);
  const [warehousesList, setWarehousesList] = useState([]);
  const [stagedPalletsList, setStagedPalletsList] = useState([]);
  const [faultyReturnsList, setFaultyReturnsList] = useState([]);
  const [salesOrdersList, setSalesOrdersList] = useState([]);
  const [truckDispatchesList, setTruckDispatchesList] = useState([]);
  const [fgStocktakesList, setFgStocktakesList] = useState([]);
  const [openingFgRecords, setOpeningFgRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  // Category Management Modal State
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCatId, setEditingCatId] = useState(null);
  const [catFormData, setCatFormData] = useState({ id: '', key: '', sortOrder: 1, nameAr: '', nameEn: '' });
  const [isSavingCategory, setIsSavingCategory] = useState(false);

  // Filters State
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [lineFilter, setLineFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [bonusFilter, setBonusFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Expandable Rows State
  const [expandedProducts, setExpandedProducts] = useState({});

  // Product Modal & Image Lightbox Popover State
  const [showModal, setShowModal] = useState(false);
  const [editingProductCode, setEditingProductCode] = useState(null);
  const [imagePreviewModal, setImagePreviewModal] = useState(null); // { url, title, subtitle }

  // Helper: Auto-calculate Expiry Date from Production Date + Shelf Life Months
  const calculateExpiryDate = (prodDateStr, months) => {
    if (!prodDateStr) return '';
    const d = new Date(prodDateStr);
    if (isNaN(d.getTime())) return '';
    const m = Number(months) || 24;
    d.setMonth(d.getMonth() + m);
    return d.toISOString().split('T')[0];
  };

  // Initial Product Form State
  const initialFormState = {
    code: '',
    nameAr: '',
    nameEn: '',
    shortName: '',
    productType: 'main',
    productionLine: 'white_o',
    brandOwnership: 'own_brand',
    clientName: '',
    privateLabelClientIds: ['', ''],
    smallUnit: 'زجاجة',
    largeUnitName: 'كرتونة',
    packagingRatio: 12,
    allowFractions: false,
    shelfLifeMonths: 24,
    vatRate: '14%',
    isBonusEligible: true,
    reorderLevel: 500,
    status: 'active',
    imageFile: '',
    packagingOptions: [
      {
        id: 'OPT-01',
        suffix: 'A',
        optionCode: '',
        nameAr: '',
        nameEn: '',
        barcodeUnit: '',
        barcodeCase: '',
        etaBarcode: '',
        largeUnitWeightKg: '',
        packagingRatio: 12,
        imageFile: '',
        isActive: true,
        openingWarehouse: '',
        openingQtySmall: '',
        openingQtyLarge: '',
        openingCostPerLarge: '',
        openingBatchNo: '',
        openingProdDate: '',
        openingExpDate: '',
      }
    ]
  };

  const [formData, setFormData] = useState(initialFormState);

  // Subscribe to Firestore Collections (Products, Categories, Warehouses, GRNs, Transfers)
  useEffect(() => {
    const unsubProducts = onSnapshot(collection(db, 'finished_products'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id, code: d.id }));
      list.sort((a, b) => (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }));
      setProducts(list);
      setLoading(false);
    });

    const unsubCategories = onSnapshot(collection(db, 'finished_product_categories'), async (snap) => {
      if (snap.empty) {
        try {
          const batch = writeBatch(db);
          DEFAULT_PRODUCT_LINES.forEach((cat) => {
            batch.set(doc(db, 'finished_product_categories', cat.id), {
              ...cat,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });
          await batch.commit();
        } catch (err) {
          console.error('Error auto-seeding finished product categories:', err);
        }
      } else {
        const list = snap.docs.map((d) => ({
          ...d.data(),
          id: d.id,
          key: d.data().key || d.id,
          sortOrder: Number(d.data().sortOrder) || 1,
        }));
        list.sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        setCategories(list);
      }
    });

    const unsubWh = onSnapshot(collection(db, 'warehouses'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((w) => w.isActive !== false);
      list.sort((a, b) => (a.code || '').localeCompare(b.code || ''));
      setWarehousesList(list);
    });

    const unsubStaged = onSnapshot(collection(db, 'staged_floor_pallets'), (snap) => {
      setStagedPalletsList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubFaulty = onSnapshot(collection(db, 'faulty_fg_returns'), (snap) => {
      setFaultyReturnsList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubSales = onSnapshot(collection(db, 'sales_orders'), (snap) => {
      setSalesOrdersList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubDispatches = onSnapshot(collection(db, 'truck_dispatches'), (snap) => {
      setTruckDispatchesList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubFgStocktakes = onSnapshot(collection(db, 'fg_daily_stocktakes'), (snap) => {
      setFgStocktakesList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubOpeningFg = onSnapshot(
      query(collection(db, 'opening_balance_records'), where('tabId', '==', 'finished_goods')),
      (snap) => {
        setOpeningFgRecords(
          snap.docs
            .map((d) => ({ ...d.data(), id: d.id }))
            .filter((r) => !r.isDeleted && r.recordKind !== 'tab_attachment' && r.recordKind !== 'session_entry')
        );
      },
      () => setOpeningFgRecords([])
    );

    const unsubClients = onSnapshot(collection(db, 'clients'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => (a.tradeNameAr || a.name || '').localeCompare(b.tradeNameAr || b.name || '', 'ar'));
      setClientsList(list);
    });

    return () => {
      unsubProducts();
      unsubCategories();
      unsubWh();
      unsubStaged();
      unsubFaulty();
      unsubSales();
      unsubDispatches();
      unsubFgStocktakes();
      unsubOpeningFg();
      unsubClients();
    };
  }, []);

  // Flattened ascending options for Private Label Client Selectors (Main Clients)
  const privateLabelClientOptions = useMemo(() => {
    const list = (clientsList || []).map((c) => {
      const name = isAr
        ? (c.tradeNameAr || c.legalName || c.tradeNameEn || c.name || c.id)
        : (c.tradeNameEn || c.tradeNameAr || c.legalName || c.name || c.id);
      return {
        value: c.id,
        label: name,
        sublabel: c.id
      };
    });
    list.sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));
    return [
      {
        value: '',
        label: isAr ? '— بدون عميل محدد —' : '— No Client Assigned —',
        sublabel: ''
      },
      ...list
    ];
  }, [clientsList, isAr]);

  // Compute Live Physical Stock Balance per Product using Unified FG SSOT Engine
  const liveStockMap = useMemo(() => {
    const { skuList } = buildFgStockMatrix({
      finishedProducts: products,
      stagedPallets: stagedPalletsList,
      faultyReturns: faultyReturnsList,
      salesOrders: salesOrdersList,
      truckDispatches: truckDispatchesList,
      fgStocktakes: fgStocktakesList,
    });
    const map = {};
    skuList.forEach((sku) => {
      map[sku.code] = sku.physicalOnHandSmall;
    });
    return map;
  }, [products, stagedPalletsList, faultyReturnsList, salesOrdersList, truckDispatchesList, fgStocktakesList]);

  // Sequential Next SKU Code Generator
  const generateNextProductCode = () => {
    const existingNums = products
      .map((p) => {
        const m = (p.code || '').match(/FG-(\d+)/i);
        return m ? parseInt(m[1], 10) : 0;
      })
      .filter((n) => !isNaN(n));

    const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 101;
    return `FG-${nextNum}`;
  };

  // Helper for Category Line Badge
  const getLineBadge = (lineKey) => {
    const cat = categories.find((c) => c.key === lineKey || c.id === lineKey);
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-300">
        <span>{cat ? (isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)) : lineKey}</span>
      </span>
    );
  };

  // ==========================================
  // CATEGORY MANAGEMENT HANDLERS (ADMIN ONLY)
  // ==========================================
  const handleStartAddCategory = () => {
    const maxSort = categories.length > 0 ? Math.max(...categories.map((c) => Number(c.sortOrder) || 0)) : 0;
    setEditingCatId(null);
    setCatFormData({
      id: '',
      key: '',
      sortOrder: maxSort + 1,
      nameAr: '',
      nameEn: '',
    });
  };

  const handleStartEditCategory = (cat) => {
    setEditingCatId(cat.id);
    setCatFormData({
      id: cat.id,
      key: cat.key || cat.id,
      sortOrder: cat.sortOrder || 1,
      nameAr: cat.nameAr || '',
      nameEn: cat.nameEn || '',
    });
  };

  const handleSaveCategory = async (e) => {
    e?.preventDefault();
    if (!catFormData.nameAr.trim()) {
      showAlert({ message: isAr ? 'يرجى إدخال اسم التصنيف بالعربية.' : 'Please enter Arabic category name.', variant: 'warning' });
      return;
    }

    const catKey = (catFormData.key || catFormData.nameAr).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') || getNextSequentialId(categories, { prefix: 'cat_', field: ['key', 'id'], pad: 2 });
    const catDocId = editingCatId || catKey;

    setIsSavingCategory(true);
    try {
      if (!editingCatId) {
        await assertDocDoesNotExist(db, 'finished_product_categories', catDocId, {
          isAr,
          labelAr: 'تصنيف',
          labelEn: 'category',
        });
      }
      await setDoc(
        doc(db, 'finished_product_categories', catDocId),
        {
          id: catDocId,
          key: catDocId,
          sortOrder: Number(catFormData.sortOrder) || 1,
          nameAr: catFormData.nameAr.trim(),
          nameEn: catFormData.nameEn.trim() || catFormData.nameAr.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setEditingCatId(null);
      setCatFormData({ id: '', key: '', sortOrder: 1, nameAr: '', nameEn: '' });
    } catch (err) {
      console.error('Error saving finished product category:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ التصنيف.' : 'Error saving category.', variant: 'error' });
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (catId) => {
    if (!isGeneralAdmin) return;

    // Safety check: Prevent deletion if any product is assigned to this production line
    const linkedProducts = products.filter((p) => p.productionLine === catId);
    if (linkedProducts.length > 0) {
      showAlert({ message: isAr
          ? `لا يمكن حذف هذا التصنيف لأنه مرتبط بـ (${linkedProducts.length}) منتج تام مسجل.`
          : `Cannot delete category. It is currently assigned to (${linkedProducts.length}) finished products.`, variant: 'error' });
      return;
    }

    if (await showConfirm({ message: isAr ? 'هل أنت متأكد من حذف هذا التصنيف نهائياً؟' : 'Delete this category permanently?', variant: 'danger' })) {
      try {
        await deleteDoc(doc(db, 'finished_product_categories', catId));
        if (editingCatId === catId) {
          setEditingCatId(null);
          setCatFormData({ id: '', key: '', sortOrder: 1, nameAr: '', nameEn: '' });
        }
      } catch (err) {
        console.error('Error deleting category:', err);
        showAlert({ message: isAr ? 'حدث خطأ أثناء حذف التصنيف.' : 'Error deleting category.', variant: 'error' });
      }
    }
  };

  // ==========================================
  // FINISHED PRODUCTS CRUD HANDLERS
  // ==========================================
  const handleOpenCreate = () => {
    const nextCode = generateNextProductCode();
    const defaultWh = warehousesList[0]?.id || warehousesList[0]?.code || '';
    const defaultCatKey = categories[0]?.key || categories[0]?.id || 'white_o';

    setEditingProductCode(null);
    setFormData({
      ...initialFormState,
      code: nextCode,
      productionLine: defaultCatKey,
      packagingOptions: [
        {
          id: 'OPT-01',
          suffix: 'A',
          optionCode: `${nextCode}-A`,
          nameAr: '',
          nameEn: '',
          barcodeUnit: '',
          barcodeCase: '',
          etaBarcode: '',
          largeUnitWeightKg: '',
          packagingRatio: 12,
          imageFile: '',
          isActive: true,
          openingWarehouse: defaultWh,
          openingQtySmall: '',
          openingQtyLarge: '',
          openingCostPerLarge: '',
          openingBatchNo: '',
          openingProdDate: '',
          openingExpDate: '',
        }
      ]
    });
    setShowModal(true);
  };

  const handleOpenEdit = (product) => {
    const defaultWh = warehousesList[0]?.id || warehousesList[0]?.code || '';
    const existingPlIds = Array.isArray(product.privateLabelClientIds)
      ? [product.privateLabelClientIds[0] || '', product.privateLabelClientIds[1] || '']
      : ['', ''];
    setEditingProductCode(product.code);
    setFormData({
      code: product.code || '',
      nameAr: product.nameAr || '',
      nameEn: product.nameEn || '',
      shortName: product.shortName || '',
      productType: product.productType || 'main',
      productionLine: product.productionLine || categories[0]?.key || 'white_o',
      brandOwnership: product.brandOwnership || 'own_brand',
      clientName: product.clientName || '',
      privateLabelClientIds: existingPlIds,
      smallUnit: product.smallUnit || 'زجاجة',
      largeUnitName: product.largeUnitName || 'كرتونة',
      packagingRatio: Number(product.packagingRatio) || 12,
      allowFractions: resolveItemAllowFractions(product),
      shelfLifeMonths: Number(product.shelfLifeMonths) || 24,
      vatRate: product.vatRate || '14%',
      isBonusEligible: product.isBonusEligible !== false,
      reorderLevel: product.reorderLevel || 500,
      status: product.status || 'active',
      imageFile: product.imageFile || '',
      packagingOptions: product.packagingOptions?.length
        ? product.packagingOptions.map((opt) => ({
            ...opt,
            nameAr: sanitizePackingOptionNameForSave(opt.nameAr),
            nameEn: sanitizePackingOptionNameForSave(opt.nameEn),
            openingWarehouse: opt.openingWarehouse || defaultWh,
            openingQtySmall: Number(opt.openingQtySmall || 0) > 0 ? opt.openingQtySmall : '',
            openingQtyLarge: Number(opt.openingQtyLarge || 0) > 0 ? opt.openingQtyLarge : '',
            openingCostPerLarge: Number(opt.openingCostPerLarge || 0) > 0 ? opt.openingCostPerLarge : '',
            openingBatchNo: opt.openingBatchNo || '',
            openingProdDate: opt.openingProdDate || '',
            openingExpDate: opt.openingExpDate || '',
          }))
        : [
            {
              id: 'OPT-01',
              suffix: 'A',
              optionCode: `${product.code}-A`,
              nameAr: '',
              nameEn: '',
              barcodeUnit: '',
              barcodeCase: '',
              etaBarcode: '',
              largeUnitWeightKg: '',
              packagingRatio: Number(product.packagingRatio) || 12,
              imageFile: '',
              isActive: true,
              openingWarehouse: defaultWh,
              openingQtySmall: '',
              openingQtyLarge: '',
              openingCostPerLarge: '',
              openingBatchNo: '',
              openingProdDate: '',
              openingExpDate: '',
            }
          ]
    });
    setShowModal(true);
  };

  const handleDeleteProduct = async (code, name) => {
    if (!canDelete) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية حذف المنتجات التامة.' : 'You do not have permission to delete products.', variant: 'error' });
      return;
    }

    const currentStock = liveStockMap[code] || 0;
    if (currentStock > 0) {
      showAlert({ message: isAr
          ? `لا يمكن حذف المنتج التام (${name}) لأن رصيده المخزني الحالي = ${currentStock.toLocaleString()} عبوة. يجب تصفير رصيد المخزن أولاً.`
          : `Cannot delete product (${name}) because current stock balance is ${currentStock}. Zero out stock first.`, variant: 'error' });
      return;
    }

    if (await showConfirm({ message: isAr ? `هل أنت متأكد من حذف المنتج التام (${name}) نهائياً؟` : `Delete product (${name}) permanently?`, variant: 'danger' })) {
      try {
        await deleteDoc(doc(db, 'finished_products', code));
      } catch (err) {
        console.error('Error deleting product:', err);
        showAlert({ message: isAr ? 'حدث خطأ أثناء حذف المنتج.' : 'Error deleting product.', variant: 'error' });
      }
    }
  };

  const handleAddPackagingOption = () => {
    const nextIdx = formData.packagingOptions.length;
    const nextSuffix = String.fromCharCode(65 + nextIdx);
    const parentCode = formData.code || 'FG-101';
    const primaryOption = formData.packagingOptions[0] || {};

    setFormData({
      ...formData,
      packagingOptions: [
        ...formData.packagingOptions,
        {
          id: `OPT-${String(nextIdx + 1).padStart(2, '0')}`,
          suffix: nextSuffix,
          optionCode: `${parentCode}-${nextSuffix}`,
          nameAr: `تصميم / خيار تعبئة (${nextSuffix})`,
          nameEn: `Packaging Option (${nextSuffix})`,
          barcodeUnit: primaryOption.barcodeUnit || '',
          barcodeCase: primaryOption.barcodeCase || '',
          etaBarcode: primaryOption.etaBarcode || '',
          largeUnitWeightKg: primaryOption.largeUnitWeightKg !== undefined ? primaryOption.largeUnitWeightKg : '',
          packagingRatio: formData.packagingRatio || 12,
          imageFile: '',
          isActive: true,
          openingWarehouse: primaryOption.openingWarehouse || warehousesList[0]?.id || '',
          openingQtySmall: '',
          openingQtyLarge: '',
          openingCostPerLarge: '',
          openingBatchNo: '',
          openingProdDate: '',
          openingExpDate: '',
        }
      ]
    });
  };

  const handleRemovePackagingOption = (optIdx) => {
    if (formData.packagingOptions.length === 1) return;
    setFormData({
      ...formData,
      packagingOptions: formData.packagingOptions.filter((_, idx) => idx !== optIdx)
    });
  };

  const handlePackagingOptionChange = (optIdx, field, value) => {
    const updated = [...formData.packagingOptions];
    updated[optIdx][field] = value;

    if (field === 'openingProdDate') {
      updated[optIdx].openingExpDate = calculateExpiryDate(value, formData.shelfLifeMonths);
    }

    setFormData({ ...formData, packagingOptions: updated });
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();

    if (!canCreate && !editingProductCode) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية إضافة منتجات تامة.' : 'Permission denied to create products.', variant: 'error' });
      return;
    }
    if (!canEdit && editingProductCode) {
      showAlert({ message: isAr ? 'ليس لديك صلاحية تعديل المنتجات التامة.' : 'Permission denied to edit products.', variant: 'error' });
      return;
    }

    if (!formData.nameAr.trim()) {
      showAlert({ message: isAr ? 'يرجى إدخال اسم المنتج باللغة العربية.' : 'Please enter Arabic product name.', variant: 'warning' });
      return;
    }

    const selectedPlClientIds = Array.from(
      new Set((formData.privateLabelClientIds || []).map((id) => String(id || '').trim()).filter(Boolean))
    ).slice(0, 2);

    if (
      formData.brandOwnership === 'private_label' &&
      selectedPlClientIds.length === 0 &&
      !formData.clientName.trim()
    ) {
      showAlert({ message: isAr ? 'يرجى اختيار عميل واحد على الأقل للعلامة الخاصة.' : 'Please select at least one client for private label.', variant: 'warning' });
      return;
    }

    const selectedPlClientNames = selectedPlClientIds
      .map((cid) => {
        const cl = clientsList.find((c) => c.id === cid);
        return cl ? (cl.tradeNameAr || cl.name || cl.tradeNameEn || cid) : cid;
      })
      .filter(Boolean);

    const resolvedPlClientDisplay =
      selectedPlClientNames.length > 0
        ? selectedPlClientNames.join(' ، ')
        : formData.clientName.trim();

    const targetCode = formData.code.trim().toUpperCase();
    const currentStock = liveStockMap[targetCode] || 0;

    if (formData.status === 'inactive' && currentStock > 0) {
      showAlert({ message: isAr
          ? `لا يمكن تعطيل المنتج (${formData.nameAr}) لأن رصيده المخزني الفعلي = ${currentStock.toLocaleString()} عبوة.\nيجب تصفير أو صرف الرصيد من المستودعات قبل إيقاف الصنف.`
          : `Cannot deactivate product (${formData.nameAr}) because available stock balance is ${currentStock}. Zero out stock first.`, variant: 'error' });
      return;
    }

    const primaryOption = formData.packagingOptions[0];
    if (!primaryOption || !primaryOption.barcodeUnit || !primaryOption.barcodeUnit.trim()) {
      showAlert({ message: isAr
          ? 'باركود العبوة الصغرى (EAN-13) إلزامي للعبوة الأساسية (Option A).'
          : 'Small unit barcode (EAN-13) is mandatory for primary packaging option (Option A).', variant: 'warning' });
      return;
    }

    setIsSaving(true);
    try {
      // Opening stock fields are read-only here and managed exclusively in #ob_finished_goods.
      const existingProductDoc = editingProductCode ? products.find((p) => p.code === editingProductCode) : null;
      const existingOpts = Array.isArray(existingProductDoc?.packagingOptions) ? existingProductDoc.packagingOptions : [];

      const payload = {
        id: targetCode,
        code: targetCode,
        nameAr: formData.nameAr.trim(),
        nameEn: formData.nameEn.trim() || formData.nameAr.trim(),
        shortName: formData.shortName.trim(),
        productType: formData.productType,
        productionLine: formData.productionLine,
        brandOwnership: formData.brandOwnership,
        clientName: formData.brandOwnership === 'private_label' ? resolvedPlClientDisplay : '',
        privateLabelClientIds: formData.brandOwnership === 'private_label' ? selectedPlClientIds : [],
        smallUnit: formData.smallUnit.trim(),
        largeUnitName: formData.largeUnitName.trim(),
        packagingRatio: Number(formData.packagingRatio) || 1,
        allowFractions: Boolean(formData.allowFractions),
        shelfLifeMonths: Number(formData.shelfLifeMonths) || 24,
        vatRate: formData.vatRate,
        isBonusEligible: Boolean(formData.isBonusEligible),
        reorderLevel: Number(formData.reorderLevel) || 0,
        imageFile: formData.imageFile || '',
        status: formData.status,
        packagingOptionsCount: formData.packagingOptions.length,
        // Explicitly sanitize each map object to prevent invalid nested array entities in Firestore
        packagingOptions: formData.packagingOptions.map((opt, idx) => {
          const optSuffix = (opt.suffix || String.fromCharCode(65 + idx)).trim().toUpperCase();
          const optCode = opt.optionCode || `${targetCode}-${optSuffix}`;
          const existingOpt = editingProductCode
            ? existingOpts.find((eo) => String(eo?.suffix || '').toUpperCase() === optSuffix || eo?.optionCode === optCode)
            : null;
          return {
            id: opt.id || `OPT-${String(idx + 1).padStart(2, '0')}`,
            suffix: optSuffix,
            optionCode: optCode,
            nameAr: sanitizePackingOptionNameForSave(opt.nameAr),
            nameEn: sanitizePackingOptionNameForSave(opt.nameEn),
            barcodeUnit: (opt.barcodeUnit || '').trim(),
            barcodeCase: (opt.barcodeCase || '').trim(),
            etaBarcode: (opt.etaBarcode || '').trim(),
            largeUnitWeightKg: opt.largeUnitWeightKg !== '' && opt.largeUnitWeightKg !== undefined ? Number(opt.largeUnitWeightKg) : 0,
            packagingRatio: Number(opt.packagingRatio) || Number(formData.packagingRatio) || 1,
            imageFile: opt.imageFile || '',
            isActive: opt.isActive !== false,
            openingWarehouse: existingOpt?.openingWarehouse ?? '',
            openingQtySmall: existingOpt ? (Number(existingOpt.openingQtySmall) || 0) : 0,
            openingQtyLarge: existingOpt ? (Number(existingOpt.openingQtyLarge) || 0) : 0,
            openingCostPerLarge: existingOpt ? (Number(existingOpt.openingCostPerLarge) || 0) : 0,
            openingBatchNo: existingOpt?.openingBatchNo ?? '',
            openingProdDate: existingOpt?.openingProdDate ?? '',
            openingExpDate: existingOpt?.openingExpDate ?? '',
            openingCountBreakdown: existingOpt?.openingCountBreakdown ?? null,
          };
        }),
        updatedAt: serverTimestamp(),
      };

      if (!editingProductCode) {
        await assertDocDoesNotExist(db, 'finished_products', targetCode, {
          isAr,
          labelAr: 'منتج تام',
          labelEn: 'finished product',
        });
        payload.createdAt = serverTimestamp();
      }

      await setDoc(doc(db, 'finished_products', targetCode), payload, { merge: true });
      setShowModal(false);
    } catch (err) {
      console.error('Error saving finished product:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ المنتج التام.' : 'Error saving finished product.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Filter products based on search and top filters
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const q = searchTerm.toLowerCase().trim();
      const matchSearch =
        !q ||
        p.code?.toLowerCase().includes(q) ||
        p.nameAr?.toLowerCase().includes(q) ||
        p.nameEn?.toLowerCase().includes(q) ||
        p.shortName?.toLowerCase().includes(q) ||
        p.clientName?.toLowerCase().includes(q) ||
        p.packagingOptions?.some(
          (opt) =>
            opt.optionCode?.toLowerCase().includes(q) ||
            opt.nameAr?.includes(q) ||
            opt.barcodeUnit?.includes(q) ||
            opt.barcodeCase?.includes(q) ||
            opt.etaBarcode?.toLowerCase().includes(q)
        );

      const matchLine = lineFilter === 'all' || p.productionLine === lineFilter;
      const matchType = typeFilter === 'all' || p.productType === typeFilter;
      const matchBrand = brandFilter === 'all' || p.brandOwnership === brandFilter;
      const matchBonus =
        bonusFilter === 'all' ||
        (bonusFilter === 'bonus_eligible' && p.isBonusEligible) ||
        (bonusFilter === 'no_bonus' && !p.isBonusEligible);
      const matchStatus = statusFilter === 'all' || (p.status || 'active') === statusFilter;

      return matchSearch && matchLine && matchType && matchBrand && matchBonus && matchStatus;
    });
  }, [products, searchTerm, lineFilter, typeFilter, brandFilter, bonusFilter, statusFilter]);

  // Group Filtered Products by Categories (Ordered by Category sortOrder)
  const groupedProductsByCategory = useMemo(() => {
    const groups = [];

    categories.forEach((cat) => {
      const catProducts = filteredProducts.filter((p) => (p.productionLine || 'white_o') === cat.key || (p.productionLine || 'white_o') === cat.id);
      if (catProducts.length > 0 || lineFilter === cat.key || lineFilter === cat.id) {
        groups.push({
          category: cat,
          products: catProducts,
        });
      }
    });

    // Capture products with unmapped categories if any
    const mappedCategoryKeys = new Set(categories.map((c) => c.key || c.id));
    const unmappedProducts = filteredProducts.filter((p) => !mappedCategoryKeys.has(p.productionLine));
    if (unmappedProducts.length > 0) {
      groups.push({
        category: { id: 'unmapped', key: 'unmapped', sortOrder: 999, nameAr: 'أصناف غير مصنفة', nameEn: 'Unclassified Products' },
        products: unmappedProducts,
      });
    }

    return groups;
  }, [categories, filteredProducts, lineFilter]);

  const toggleProductExpand = (code) => {
    setExpandedProducts((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  return (
    <div className="space-y-5 select-none">
      {/* Full-Screen Loading Feedback */}
      {isSaving && (
        <PeacockLoader
          fullScreen
          size="xl"
          text={isAr ? 'جاري الحفظ...' : 'Saving...'}
        />
      )}

      {/* Top Action Bar & Collapsible Filter Panel */}
      {(() => {
        const fpFilterCount = [
          searchTerm.trim() !== '',
          lineFilter !== 'all',
          typeFilter !== 'all',
          brandFilter !== 'all',
          bonusFilter !== 'all',
        ].filter(Boolean).length;

        return (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {fpFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setLineFilter('all');
                    setTypeFilter('all');
                    setBrandFilter('all');
                    setBonusFilter('all');
                  }}
                  title={isAr ? 'إعادة ضبط الفلاتر' : 'Reset filters'}
                  className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                >
                  {isAr ? 'ضبط' : 'Reset'}
                </button>
              )}

              <FilterToggleButton
                isOpen={isFiltersOpen}
                onClick={() => setIsFiltersOpen((v) => !v)}
                activeCount={fpFilterCount}
                isAr={isAr}
              />

              {/* Discrete Category Manager Trigger Button (General Admin Only) */}
              {isGeneralAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    handleStartAddCategory();
                    setShowCategoryModal(true);
                  }}
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
                  title={isAr ? 'إدارة تصنيفات وخطوط إنتاج المنتجات التامة وترتيبها' : 'Manage Product Categories & Ordering'}
                >
                  <FolderCog className="h-4 w-4 text-slate-600" />
                  <span>{isAr ? 'التصنيفات' : 'Categories'}</span>
                </button>
              )}

              {canCreate ? (
                <button
                  type="button"
                  onClick={handleOpenCreate}
                  title={isAr ? 'تعريف منتج تام جديد' : 'Add new finished product'}
                  className="px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{isAr ? 'إضافة منتج' : 'Add Product'}</span>
                </button>
              ) : (
                <div
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-500 font-medium"
                  title={isAr ? 'وضع القراءة فقط - لا تملك صلاحية الإضافة' : 'Read-only mode - no create permission'}
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>{isAr ? 'للقراءة فقط' : 'Read-Only'}</span>
                </div>
              )}
            </div>

            {isFiltersOpen && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs animate-in fade-in duration-150">
                <div className="relative lg:col-span-2">
                  <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder={isAr ? 'بحث بالمنتج أو الباركود...' : 'Search product or barcode...'}
                    title={isAr ? 'بحث بالكود، الاسم، الباركود، أو العميل' : 'Search by code, name, barcode, or client'}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full ps-8 pe-3 py-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <select
                    value={lineFilter}
                    onChange={(e) => setLineFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب خط الإنتاج والتصنيف' : 'Filter by production line'}
                    className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-bold text-slate-800 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                  >
                    <option value="all">{isAr ? `كل الخطوط (${categories.length})` : `All Lines (${categories.length})`}</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.key || cat.id}>
                        {isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <select
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب نوع المنتج' : 'Filter by product type'}
                    className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 cursor-pointer"
                  >
                    <option value="all">{isAr ? 'كل الأنواع' : 'All Types'}</option>
                    <option value="main">{isAr ? 'رئيسي' : 'Standard'}</option>
                    <option value="promotional_bundle">{isAr ? 'عرض ترويجي' : 'Promo Bundle'}</option>
                  </select>
                </div>

                <div>
                  <select
                    value={brandFilter}
                    onChange={(e) => setBrandFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب ملكية العلامة التجارية' : 'Filter by brand ownership'}
                    className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 cursor-pointer"
                  >
                    <option value="all">{isAr ? 'كل العلامات' : 'All Brands'}</option>
                    <option value="own_brand">{isAr ? 'الطاووس' : 'Own Brand'}</option>
                    <option value="private_label">{isAr ? 'تشغيل للغير' : 'Private Label'}</option>
                  </select>
                </div>

                <div>
                  <select
                    value={bonusFilter}
                    onChange={(e) => setBonusFilter(e.target.value)}
                    title={isAr ? 'تصفية حسب أهلية عروض البونص' : 'Filter by bonus eligibility'}
                    className="w-full p-1.5 bg-white border border-slate-300 rounded-xl font-medium text-slate-800 cursor-pointer"
                  >
                    <option value="all">{isAr ? 'البونص' : 'Bonus'}</option>
                    <option value="bonus_eligible">{isAr ? 'يقبل بونص' : 'Eligible'}</option>
                    <option value="no_bonus">{isAr ? 'بدون بونص' : 'No Bonus'}</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Main Table: Grouped by Categories (Sorted by Category sortOrder) */}
      <div className="overflow-x-auto border border-slate-200 rounded-2xl shadow-xs bg-white min-h-[360px]">
        {loading ? (
          <div className="p-16 text-center">
            <PeacockLoader size="lg" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="p-6">
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد منتجات' : 'No products'}
              subtitle={isAr ? 'لا توجد منتجات تامة مطابقة للفلاتر المحددة' : 'No finished products match the selected criteria'}
            />
          </div>
        ) : (
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/90 text-slate-700 font-bold border-b border-slate-200">
                <th className="p-3 text-center w-10"></th>
                <th className="p-3 text-start" title={isAr ? 'اسم الصنف وكود المنتج' : 'Product name and SKU code'}>
                  {isAr ? 'المنتج' : 'Product'}
                </th>
                <th className="p-3 text-start" title={isAr ? 'خط الإنتاج ونوع الصنف وملكية العلامة' : 'Production line, type, and brand ownership'}>
                  {isAr ? 'الخط والعلامة' : 'Line & Brand'}
                </th>
                <th className="p-3 text-start" title={isAr ? 'وحدات التعبئة ومعدل الشدة' : 'Packaging units and pack ratio'}>
                  {isAr ? 'الوحدات' : 'Units'}
                </th>
                <th className="p-3 text-center" title={isAr ? 'مدة الصلاحية القياسية بالأشهر' : 'Standard shelf life in months'}>
                  {isAr ? 'الصلاحية' : 'Shelf Life'}
                </th>
                <th className="p-3 text-start" title={isAr ? 'خيارات وتصميمات العبوة والباركود' : 'Packaging options and barcodes'}>
                  {isAr ? 'التعبئة' : 'Options'}
                </th>
                <th className="p-3 text-center" title={isAr ? 'الرصيد المخزني الفعلي الحالي' : 'Current live physical stock'}>
                  {isAr ? 'الرصيد' : 'Stock'}
                </th>
                <th className="p-3 text-center" title={isAr ? 'أهلية الصنف لعروض البونص' : 'Bonus eligibility'}>
                  {isAr ? 'البونص' : 'Bonus'}
                </th>
                <th className="p-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                {(canEdit || canDelete) && <th className="p-3 text-center">{isAr ? 'إجراء' : 'Actions'}</th>}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {groupedProductsByCategory.map((group) => {
                const cat = group.category;
                const catProducts = group.products;

                return (
                  <React.Fragment key={cat.id}>
                    {/* CATEGORY SECTION HEADER ROW */}
                    <tr className="bg-slate-100/90 border-t-2 border-b border-slate-200">
                      <td colSpan={10} className="p-2.5 ps-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold bg-slate-200 text-slate-800 px-2 py-0.5 rounded-md">
                              #{cat.sortOrder || 1}
                            </span>
                            <span className="font-extrabold text-slate-900 text-xs flex items-center gap-1.5">
                              <Layers className="h-3.5 w-3.5 text-blue-600" />
                              <span>{isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)}</span>
                            </span>
                            <span
                              className="text-[11px] font-mono text-slate-500 font-semibold"
                              title={isAr ? 'عدد الأصناف المسجلة في هذا التصنيف' : 'Number of products in this category'}
                            >
                              ({catProducts.length})
                            </span>
                          </div>
                        </div>
                      </td>
                    </tr>

                    {/* Products belonging to this category */}
                    {catProducts.map((product) => {
                      const isExpanded = Boolean(expandedProducts[product.code]);
                      const hasOptions = Array.isArray(product.packagingOptions) && product.packagingOptions.length > 0;
                      const currentStock = liveStockMap[product.code] || 0;

                      return (
                        <React.Fragment key={product.code}>
                          <tr className={`transition ${isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'}`}>
                            <td className="p-3 text-center">
                              {hasOptions && (
                                <button
                                  type="button"
                                  onClick={() => toggleProductExpand(product.code)}
                                  className="p-1 text-slate-400 hover:text-blue-600 rounded-md transition cursor-pointer"
                                  title={isAr ? 'عرض خيارات التعبئة والباركود' : 'Expand packaging options'}
                                >
                                  {isExpanded ? <ChevronDown className="h-4 w-4 text-blue-600" /> : <ChevronRight className="h-4 w-4 rtl:rotate-180" />}
                                </button>
                              )}
                            </td>

                            {/* First-Column Hierarchy: Thumbnail, Bold Name on Top, CopyableCode Below */}
                            <td className="p-3 align-top">
                              <div className="flex items-center gap-2.5">
                                {product.imageFile ? (
                                  <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/90 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden group/img">
                                    <img
                                      src={product.imageFile}
                                      alt={product.code}
                                      onClick={() => setImagePreviewModal({
                                        url: product.imageFile,
                                        title: isAr ? product.nameAr : (product.nameEn || product.nameAr),
                                        subtitle: `${product.code} ${product.shortName ? `(${product.shortName})` : ''}`
                                      })}
                                      className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                      title={isAr ? 'انقر لعرض الصورة بالحجم الكامل' : 'Click to preview full image'}
                                    />
                                  </div>
                                ) : (
                                  <div className="w-11 h-11 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs">
                                    <Package className="h-5 w-5" />
                                  </div>
                                )}

                                <div className="min-w-0">
                                  <span
                                    className="font-bold text-slate-900 block leading-snug"
                                    title={[isAr ? product.nameEn : product.nameAr, product.shortName].filter(Boolean).join(' • ') || undefined}
                                  >
                                    {isAr ? product.nameAr : (product.nameEn || product.nameAr)}
                                  </span>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <CopyableCode code={product.code} />
                                    {product.shortName && (
                                      <span className="text-[10px] text-slate-400 font-medium truncate">
                                        {product.shortName}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* 3-Way Categorization */}
                            <td className="p-3 align-top space-y-1">
                              <div>{getLineBadge(product.productionLine)}</div>
                              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                {product.productType === 'promotional_bundle' ? (
                                  <span
                                    className="px-1.5 py-0.2 bg-purple-50 text-purple-800 border border-purple-200 rounded font-bold"
                                    title={isAr ? 'عروض ترويجية / مؤقت' : 'Promotional bundle'}
                                  >
                                    {isAr ? 'ترويجي' : 'Promo'}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.2 bg-slate-100 text-slate-600 rounded font-medium">
                                    {isAr ? 'رئيسي' : 'Standard'}
                                  </span>
                                )}

                                {product.brandOwnership === 'private_label' ? (
                                  <span
                                    className="px-1.5 py-0.2 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded font-bold"
                                    title={isAr ? `تشغيل للغير: ${product.clientName || 'عميل'}` : `Private Label: ${product.clientName || 'Client'}`}
                                  >
                                    {isAr ? 'تشغيل للغير' : 'Private Label'}
                                  </span>
                                ) : (
                                  <span
                                    className="px-1.5 py-0.2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded font-semibold"
                                    title={isAr ? 'علامة الشركة (الطاووس)' : 'Own brand (Al-Tawoos)'}
                                  >
                                    {isAr ? 'الطاووس' : 'Own Brand'}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Units & Ratio */}
                            <td className="p-3 align-top text-xs text-slate-700">
                              <div className="font-semibold">{product.smallUnit} / {product.largeUnitName}</div>
                              <div className="text-[10px] text-emerald-800 font-bold mt-0.5">
                                1 {product.largeUnitName} = {product.packagingRatio} {product.smallUnit}
                              </div>
                            </td>

                            {/* Shelf Life Months */}
                            <td className="p-3 align-top text-center">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 font-bold text-xs">
                                <Clock className="h-3 w-3 text-indigo-600" />
                                <span>{product.shelfLifeMonths || 24} {isAr ? 'شهر' : 'mos'}</span>
                              </span>
                            </td>

                            {/* Packaging Options Badge */}
                            <td className="p-3 align-top">
                              {hasOptions ? (
                                <button
                                  type="button"
                                  onClick={() => toggleProductExpand(product.code)}
                                  title={isAr ? 'انقر لعرض خيارات التعبئة والباركود' : 'Click to view packaging options and barcodes'}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-[11px] font-bold transition cursor-pointer"
                                >
                                  <Barcode className="h-3 w-3 text-indigo-600" />
                                  <span>
                                    {hasMultiplePackingOptions(product)
                                      ? `${product.packagingOptions.length} ${isAr ? 'خيارات' : 'Options'}`
                                      : (isAr ? 'خيار واحد' : 'Single')}
                                  </span>
                                </button>
                              ) : (
                                <span className="text-slate-400 italic text-[11px]">{isAr ? 'خيار واحد' : 'Single'}</span>
                              )}
                            </td>

                            {/* Live Stock Balance */}
                            <td className="p-3 align-top text-center font-mono font-bold text-slate-900">
                              <div>{currentStock.toLocaleString()} {product.smallUnit}</div>
                              {product.packagingRatio > 1 && (
                                <span className="text-[10px] text-slate-400 block font-normal">
                                  ({(currentStock / product.packagingRatio).toFixed(1)} {product.largeUnitName})
                                </span>
                              )}
                            </td>

                            {/* Bonus Eligibility Flag */}
                            <td className="p-3 align-top text-center">
                              {product.isBonusEligible ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300"
                                  title={isAr ? 'يقبل عروض البونص والكميات المجانية' : 'Eligible for bonus and free quantities'}
                                >
                                  <Gift className="h-3 w-3 text-emerald-600" />
                                  <span>{isAr ? 'مؤهل' : 'Eligible'}</span>
                                </span>
                              ) : (
                                <span
                                  className="text-[10px] text-slate-400 italic"
                                  title={isAr ? 'غير مؤهل لعروض البونص' : 'Not eligible for bonus'}
                                >
                                  {isAr ? 'بدون' : 'None'}
                                </span>
                              )}
                            </td>

                            {/* Status */}
                            <td className="p-3 align-top">
                              {product.status === 'inactive' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500">
                                  <Ban className="h-3 w-3 text-slate-400" />
                                  <span>{isAr ? 'معطل' : 'Inactive'}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                  <span>{isAr ? 'نشط' : 'Active'}</span>
                                </span>
                              )}
                            </td>

                            {/* Actions */}
                            {(canEdit || canDelete) && (
                              <td className="p-3 align-top text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <RowActionMenu
                                    isAr={isAr}
                                    items={[
                                      {
                                        key: 'edit',
                                        label: isAr ? 'تعديل' : 'Edit',
                                        icon: Edit3,
                                        tone: 'info',
                                        hidden: !canEdit,
                                        onClick: () => handleOpenEdit(product),
                                      },
                                      {
                                        key: 'delete',
                                        label: isAr ? 'حذف' : 'Delete',
                                        icon: Trash2,
                                        tone: 'danger',
                                        dividerBefore: true,
                                        hidden: !canDelete,
                                        onClick: () => handleDeleteProduct(product.code, product.nameAr),
                                      },
                                    ]}
                                  />
                                </div>
                              </td>
                            )}
                          </tr>

                          {/* Nested Packaging Options Sub-Grid */}
                          {isExpanded && hasOptions && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={10} className="p-3 ps-12 pe-6">
                                <div className="bg-white border border-blue-200 rounded-xl p-3 shadow-2xs space-y-2">
                                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                    <span
                                      className="text-xs font-bold text-blue-950 flex items-center gap-1.5"
                                      title={isAr ? `خيارات وتصميمات العبوة والباركود لـ (${product.nameAr})` : `Packaging options & barcodes for (${product.nameEn || product.nameAr})`}
                                    >
                                      <Barcode className="h-4 w-4 text-blue-600" />
                                      <span>{isAr ? 'خيارات التعبئة' : 'Packaging Options'}</span>
                                    </span>
                                    <CopyableCode code={product.code} prefix="SKU:" />
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                                    {product.packagingOptions.map((opt, optIdx) => (
                                      <div key={optIdx} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                                        <div className="flex justify-between items-start">
                                          <div className="flex items-center gap-2">
                                      {opt.imageFile ? (
                                        <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 shadow-2xs flex items-center justify-center p-0.5 shrink-0 overflow-hidden">
                                          <img
                                            src={opt.imageFile}
                                            alt={opt.optionCode}
                                            onClick={() => setImagePreviewModal({
                                              url: opt.imageFile,
                                              title: `${isAr ? product.nameAr : (product.nameEn || product.nameAr)} - ${opt.nameAr}`,
                                              subtitle: opt.optionCode
                                            })}
                                            className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                            title={isAr ? 'انقر لمعاينة صورة العبوة' : 'Click to preview variant image'}
                                          />
                                        </div>
                                      ) : (
                                        <div className="w-10 h-10 rounded-lg bg-slate-200/60 border border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                                          <Package className="h-5 w-5" />
                                        </div>
                                      )}
                                            <div className="min-w-0">
                                              {(() => {
                                                const cleanOptLabel = resolveDisplayPackingOptionLabel({
                                                  product,
                                                  suffix: opt.suffix,
                                                  code: opt.optionCode,
                                                  rawNameAr: opt.nameAr,
                                                  rawNameEn: opt.nameEn,
                                                  isAr,
                                                });
                                                return (
                                                  <>
                                                    {cleanOptLabel && (
                                                      <div className="font-bold text-slate-900 text-xs leading-snug">{cleanOptLabel}</div>
                                                    )}
                                                    <CopyableCode
                                                      code={opt.optionCode}
                                                      className={cleanOptLabel ? 'mt-0.5' : ''}
                                                    />
                                                  </>
                                                );
                                              })()}
                                            </div>
                                          </div>

                                          <div className="text-end">
                                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 block">
                                              {isAr ? 'الشدة:' : 'Pack:'} {opt.packagingRatio || product.packagingRatio} {product.smallUnit}
                                            </span>
                                            {opt.largeUnitWeightKg > 0 && (
                                              <span className="text-[10px] font-mono font-bold text-slate-600 block mt-0.5">
                                                {opt.largeUnitWeightKg} kg / {product.largeUnitName}
                                              </span>
                                            )}
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-200 text-[11px]">
                                          <div>
                                            <span
                                              className="text-slate-400 block text-[10px]"
                                              title={isAr ? 'باركود العبوة الصغرى (EAN-13)' : 'Small unit barcode (EAN-13)'}
                                            >
                                              {isAr ? 'باركود الوحدة' : 'Unit Barcode'}
                                            </span>
                                            {opt.barcodeUnit ? (
                                              <CopyableCode code={opt.barcodeUnit} className="text-[11px] font-bold text-indigo-700" />
                                            ) : (
                                              <span className="font-mono text-slate-400">—</span>
                                            )}
                                          </div>
                                          <div>
                                            <span
                                              className="text-slate-400 block text-[10px]"
                                              title={isAr ? 'باركود الكرتونة الكبرى (ITF-14)' : 'Case barcode (ITF-14)'}
                                            >
                                              {isAr ? 'باركود الكرتونة' : 'Case Barcode'}
                                            </span>
                                            {opt.barcodeCase ? (
                                              <CopyableCode code={opt.barcodeCase} className="text-[11px] font-bold text-slate-800" />
                                            ) : (
                                              <span className="font-mono text-slate-400">—</span>
                                            )}
                                          </div>
                                          <div>
                                            <span
                                              className="text-slate-400 block text-[10px]"
                                              title={isAr ? 'كود الفاتورة الإلكترونية (ETA)' : 'Electronic Tax Authority code'}
                                            >
                                              {isAr ? 'كود ETA' : 'ETA Code'}
                                            </span>
                                            {opt.etaBarcode ? (
                                              <CopyableCode code={opt.etaBarcode} className="text-[11px] font-bold text-emerald-700" />
                                            ) : (
                                              <span className="font-mono text-slate-400">—</span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* DYNAMIC CATEGORY MANAGEMENT MODAL (GENERAL ADMIN ONLY) */}
      {showCategoryModal && isGeneralAdmin && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 my-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-slate-100 text-slate-800 rounded-xl">
                  <FolderCog className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="text-base font-extrabold text-slate-900"
                    title={
                      isAr
                        ? 'تعديل أسماء خطوط الإنتاج والترتيب الرقمي لتنظيم جدول الأصناف التامة'
                        : 'Manage category names and sequence sorting in products grid'
                    }
                  >
                    {isAr ? 'تصنيفات المنتجات التامة' : 'Product Categories'}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Categories Table with Sorting Order */}
            <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs max-h-64 overflow-y-auto text-xs">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                    <th className="p-2.5 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th className="p-2.5 text-start">{isAr ? 'إنجليزي' : 'Arabic'}</th>
                    <th className="p-2.5 text-center w-16">{isAr ? 'الترتيب' : 'Sort'}</th>
                    <th className="p-2.5 text-center w-20">{isAr ? 'إجراء' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.map((cat) => (
                    <tr key={cat.id} className="hover:bg-slate-50/70 transition">
                      <td className="p-2.5">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-bold text-slate-900">{isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)}</span>
                          <CopyableCode code={cat.key || cat.id} />
                        </div>
                      </td>
                      <td className="p-2.5 text-slate-500">{isAr ? (cat.nameEn || '—') : (cat.nameAr || '—')}</td>
                      <td className="p-2.5 text-center font-mono font-extrabold text-blue-700 bg-blue-50/40">
                        #{cat.sortOrder || 1}
                      </td>
                      <td className="p-2.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStartEditCategory(cat)}
                            className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition cursor-pointer"
                            title={isAr ? 'تعديل' : 'Edit'}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer"
                            title={isAr ? 'حذف' : 'Delete'}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Category Add/Edit Form */}
            <form onSubmit={handleSaveCategory} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <span
                  className="font-bold text-slate-800"
                  title={editingCatId ? (isAr ? `تعديل التصنيف (${catFormData.nameAr || editingCatId})` : `Edit Category (${editingCatId})`) : (isAr ? 'إضافة تصنيف منتج تام جديد' : 'Add New Category')}
                >
                  {editingCatId
                    ? (isAr ? 'تعديل تصنيف' : 'Edit Category')
                    : (isAr ? 'إضافة تصنيف' : 'Add Category')}
                </span>
                {editingCatId && (
                  <button
                    type="button"
                    onClick={handleStartAddCategory}
                    title={isAr ? 'إنشاء تصنيف جديد بدلاً من التعديل' : 'Create new category instead'}
                    className="text-xs text-blue-600 font-bold hover:underline cursor-pointer"
                  >
                    {isAr ? '+ تصنيف جديد' : '+ New category'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-3">
                  <label
                    className="block text-[10px] font-bold text-slate-600 mb-0.5"
                    title={isAr ? 'الترتيب الرقمي للعرض (Sort)' : 'Numeric display sort order'}
                  >
                    {isAr ? 'الترتيب *' : 'Sort *'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="1"
                    required
                    value={catFormData.sortOrder}
                    onChange={(e) => setCatFormData({ ...catFormData, sortOrder: Number(e.target.value) })}
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-blue-700 text-center"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label
                    className="block text-[10px] font-bold text-slate-600 mb-0.5"
                    title={isAr ? 'معرف الكود البرمجي (Key / ID)' : 'Unique category key / ID'}
                  >
                    {isAr ? 'الكود *' : 'Key *'}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingCatId)}
                    placeholder="e.g. vinegar_apple"
                    value={catFormData.key}
                    onChange={(e) => setCatFormData({ ...catFormData, key: e.target.value.toLowerCase().replace(/\s+/g, '_') })}
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                    {isAr ? 'الاسم (عربي) *' : 'Name (Ar) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={catFormData.nameAr}
                    onChange={(e) => setCatFormData({ ...catFormData, nameAr: e.target.value })}
                    placeholder={isAr ? 'مثال: خل تفاح' : 'e.g. Apple Vinegar'}
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                  {isAr ? 'الاسم (إنجليزي)' : 'Name (En)'}
                </label>
                <input
                  type="text"
                  value={catFormData.nameEn}
                  onChange={(e) => setCatFormData({ ...catFormData, nameEn: e.target.value })}
                  placeholder="e.g. Natural Apple Vinegar"
                  className="w-full p-2 bg-white border border-slate-300 rounded-lg font-medium text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={isSavingCategory}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSavingCategory ? <PeacockLoader size="xxs" inline variant="white" /> : null}
                  <span>{editingCatId ? (isAr ? 'حفظ التعديل' : 'Update') : (isAr ? 'حفظ التصنيف' : 'Save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE & EDIT PRODUCT MODAL */}
      {showModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-6 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-4 my-6">
            {/* Modal Header */}
            <div className="flex justify-between items-center pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl">
                  <Package className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={
                      isAr
                        ? 'التصنيفات الثلاثية، وحدات التعبئة، والرصيد الافتتاحي وتواريخ الصلاحية'
                        : '3-way categorization, dual packaging, opening stock & shelf life'
                    }
                  >
                    {editingProductCode
                      ? (isAr ? `تعديل منتج تام (${editingProductCode})` : `Edit Product (${editingProductCode})`)
                      : (isAr ? 'منتج تام جديد' : 'New Finished Product')}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <CopyableCode
                  code={formData.code}
                  className="font-mono text-xs font-bold text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-md hover:text-blue-900"
                />

                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  title={isAr ? 'إغلاق' : 'Close'}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-4 text-xs">
              {/* SECTION 1: 3-WAY CATEGORIZATION */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <h4
                  className="font-extrabold text-slate-900 flex items-center gap-1.5"
                  title={isAr ? 'التصنيف الثلاثي للصنف (خط الإنتاج، الطبيعة، العلامة)' : '3-way product classification'}
                >
                  <Layers className="h-4 w-4 text-blue-600" />
                  <span>{isAr ? '١- التصنيف' : '1. Classification'}</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Dynamic Category Selector */}
                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'خط الإنتاج والتصنيف الصناعي' : 'Production line and industrial category'}
                    >
                      {isAr ? 'خط الإنتاج *' : 'Line *'}
                    </label>
                    <select
                      value={formData.productionLine}
                      onChange={(e) => setFormData({ ...formData, productionLine: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-800 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.key || cat.id}>
                          {isAr ? cat.nameAr : (cat.nameEn || cat.nameAr)} (#{cat.sortOrder || 1})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 2. Product Type */}
                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'طبيعة المنتج (رئيسي أو عرض ترويجي)' : 'Product type (standard or promotional)'}
                    >
                      {isAr ? 'النوع *' : 'Type *'}
                    </label>
                    <select
                      value={formData.productType}
                      onChange={(e) => setFormData({ ...formData, productType: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="main">{isAr ? 'رئيسي' : 'Standard'}</option>
                      <option value="promotional_bundle">{isAr ? 'عرض ترويجي' : 'Promo Bundle'}</option>
                    </select>
                  </div>

                  {/* 3. Brand Ownership */}
                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'ملكية العلامة التجارية' : 'Brand ownership'}
                    >
                      {isAr ? 'العلامة *' : 'Brand *'}
                    </label>
                    <select
                      value={formData.brandOwnership}
                      onChange={(e) => setFormData({ ...formData, brandOwnership: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="own_brand">{isAr ? 'الطاووس' : 'Own Brand'}</option>
                      <option value="private_label">{isAr ? 'تشغيل للغير' : 'Private Label'}</option>
                    </select>
                  </div>
                </div>

                {formData.brandOwnership === 'private_label' && (
                  <div className="pt-2 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label
                        className="block font-bold text-indigo-950"
                        title={isAr ? 'العملاء المعتمدون لتوريد هذا الصنف (بحد أقصى عميلين رئيسيين)' : 'Assigned main clients for private label (max 2)'}
                      >
                        {isAr ? 'عملاء العلامة الخاصة *' : 'Private Label Clients *'}
                      </label>
                      <span
                        className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200"
                        title={isAr ? 'عملاء رئيسيون فقط (وليس فروع)' : 'Main clients only, not branches'}
                      >
                        {isAr ? 'رئيسيون فقط' : 'Main Only'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'العميل الأول *' : 'Primary Client *'}
                        </label>
                        <SearchableSelect
                          options={privateLabelClientOptions}
                          value={formData.privateLabelClientIds?.[0] || ''}
                          onChange={(val) => {
                            const second = formData.privateLabelClientIds?.[1] || '';
                            const cl1 = clientsList.find((c) => c.id === val);
                            const cl2 = clientsList.find((c) => c.id === second);
                            const names = [
                              cl1 ? (cl1.tradeNameAr || cl1.name || cl1.tradeNameEn) : '',
                              cl2 && second !== val ? (cl2.tradeNameAr || cl2.name || cl2.tradeNameEn) : ''
                            ].filter(Boolean);
                            setFormData({
                              ...formData,
                              privateLabelClientIds: [val, second === val ? '' : second],
                              clientName: names.join(' ، ')
                            });
                          }}
                          placeholder={isAr ? 'اختر العميل الأول...' : 'Select client...'}
                          searchPlaceholder={isAr ? 'ابحث باسم العميل...' : 'Search client...'}
                          isAr={isAr}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'العميل الثاني' : 'Secondary Client'}
                        </label>
                        <SearchableSelect
                          options={privateLabelClientOptions.filter(
                            (opt) => !opt.value || opt.value !== formData.privateLabelClientIds?.[0]
                          )}
                          value={formData.privateLabelClientIds?.[1] || ''}
                          onChange={(val) => {
                            const first = formData.privateLabelClientIds?.[0] || '';
                            const cl1 = clientsList.find((c) => c.id === first);
                            const cl2 = clientsList.find((c) => c.id === val);
                            const names = [
                              cl1 ? (cl1.tradeNameAr || cl1.name || cl1.tradeNameEn) : '',
                              cl2 ? (cl2.tradeNameAr || cl2.name || cl2.tradeNameEn) : ''
                            ].filter(Boolean);
                            setFormData({
                              ...formData,
                              privateLabelClientIds: [first, val],
                              clientName: names.join(' ، ')
                            });
                          }}
                          placeholder={isAr ? 'اختر العميل الثاني...' : 'Select optional client...'}
                          searchPlaceholder={isAr ? 'ابحث باسم العميل...' : 'Search client...'}
                          isAr={isAr}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* SECTION 2: PRODUCT IDENTITY, SHELF LIFE & PACKAGING UNITS */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <h4
                  className="font-extrabold text-slate-900 flex items-center gap-1.5"
                  title={isAr ? 'بيانات التسمية والصلاحية ووحدات القياس' : 'Nomenclature, shelf life, and packaging units'}
                >
                  <Package className="h-4 w-4 text-blue-600" />
                  <span>{isAr ? '٢- الهوية والوحدات' : '2. Identity & Units'}</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم (عربي) *' : 'Name (Ar) *'}</label>
                    <input
                      type="text"
                      required
                      placeholder={isAr ? 'مثال: خل أبيض 1 لتر' : 'e.g. White Vinegar 1L'}
                      value={formData.nameAr}
                      onChange={(e) => setFormData({ ...formData, nameAr: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-semibold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم (إنجليزي)' : 'Name (En)'}</label>
                    <input
                      type="text"
                      placeholder="e.g. White Vinegar 1L"
                      value={formData.nameEn}
                      onChange={(e) => setFormData({ ...formData, nameEn: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-medium"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم المختصر' : 'Short Name'}</label>
                    <input
                      type="text"
                      placeholder={isAr ? 'مثال: خل 1ل O' : 'e.g. Vinegar 1L O'}
                      value={formData.shortName}
                      onChange={(e) => setFormData({ ...formData, shortName: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-medium"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
                  <div>
                    <label
                      className="block font-bold text-indigo-950 mb-1 flex items-center gap-1"
                      title={isAr ? 'مدة الصلاحية القياسية بالأشهر' : 'Standard shelf life in months'}
                    >
                      <Clock className="h-3 w-3 text-indigo-600" />
                      <span>{isAr ? 'الصلاحية *' : 'Shelf Life *'}</span>
                    </label>
                    <select
                      value={formData.shelfLifeMonths}
                      onChange={(e) => {
                        const m = Number(e.target.value);
                        setFormData({
                          ...formData,
                          shelfLifeMonths: m,
                          packagingOptions: formData.packagingOptions.map((opt) => ({
                            ...opt,
                            openingExpDate: opt.openingProdDate ? calculateExpiryDate(opt.openingProdDate, m) : opt.openingExpDate,
                          }))
                        });
                      }}
                      className="w-full p-2 border border-indigo-300 rounded-xl bg-white font-bold text-indigo-900 focus:ring-2 focus:ring-indigo-500"
                    >
                      {Array.from({ length: 36 }, (_, i) => i + 1).map((m) => (
                        <option key={m} value={m}>
                          {m} {isAr ? (m === 1 ? 'شهر' : m <= 10 ? 'أشهر' : 'شهر') : 'mo'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'الوحدة الصغرى للمعاملات والتعبئة' : 'Base small unit for transactions and packing'}
                    >
                      {isAr ? 'الوحدة الصغرى *' : 'Small Unit *'}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={isAr ? 'زجاجة / عبوة' : 'Bottle / Jar'}
                      value={formData.smallUnit}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData({ 
                          ...formData, 
                          smallUnit: val,
                          allowFractions: isFractionalUnit(val)
                        });
                      }}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-semibold"
                    />
                  </div>

                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'الوحدة الكبرى للشحن والتوزيع' : 'Large unit for shipping and distribution'}
                    >
                      {isAr ? 'الوحدة الكبرى *' : 'Large Unit *'}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={isAr ? 'كرتونة / شيرنك' : 'Carton / Shrink'}
                      value={formData.largeUnitName}
                      onChange={(e) => setFormData({ ...formData, largeUnitName: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-semibold"
                    />
                  </div>

                  <div>
                    <label
                      className="block font-extrabold text-blue-950 mb-1"
                      title={isAr ? 'معدل الشدة الافتراضي (عدد الصغرى داخل الكبرى)' : 'Default pack ratio (small units per large unit)'}
                    >
                      {isAr ? 'الشدة *' : 'Pack Ratio *'}
                    </label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      required
                      value={formData.packagingRatio}
                      onChange={(e) => setFormData({ ...formData, packagingRatio: Number(e.target.value) })}
                      className="w-full p-2 border-2 border-blue-400 rounded-xl bg-white font-mono font-extrabold text-center text-sm"
                    />
                  </div>
                </div>

                {/* Fraction Acceptance Toggle */}
                <div className="p-3 bg-white border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                  <div
                    className="flex items-center gap-2"
                    title={
                      formData.allowFractions
                        ? (isAr
                            ? 'الوحدة الصغرى تقبل كسوراً عشرية (سوائل فلكية، أوزان بالكجم، صب بدون تعبئة محددة).'
                            : 'Small unit accepts decimal fractions (bulk liquid, weights in kg, unmetered bulk).')
                        : (isAr
                            ? 'الوحدة الصغرى (زجاجة، برطمان، عبوة) غير قابلة للتجزئة وتُقيد كأعداد صحيحة فقط. يمكن للوحدة الكبرى (كرتونة) أن تكون كسراً.'
                            : 'Small base unit is indivisible and integer-only. Large units can be fractional (e.g. 1.5 cartons).')
                    }
                  >
                    <span className="text-xs font-bold text-slate-800">
                      {isAr ? 'تجزئة الوحدة الصغرى' : 'Small Unit Fractions'}
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      formData.allowFractions 
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : 'bg-blue-100 text-blue-800 border border-blue-300'
                    }`}>
                      {formData.allowFractions 
                        ? (isAr ? 'كسور عشرية' : 'Decimals')
                        : (isAr ? 'أعداد صحيحة' : 'Integers')}
                    </span>
                  </div>

                  <label className="relative inline-flex items-center cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(formData.allowFractions)}
                      onChange={(e) => setFormData({ ...formData, allowFractions: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                  </label>
                </div>

                {/* Master Product Image Upload */}
                <div className="p-3 bg-white rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-2">
                    {formData.imageFile ? (
                      <img
                        src={formData.imageFile}
                        alt="Product Preview"
                        onClick={() => window.open(formData.imageFile, '_blank')}
                        className="w-12 h-12 rounded-xl object-cover border border-slate-200 shadow-2xs cursor-pointer hover:opacity-80 transition"
                        title={isAr ? 'انقر للمعاينة' : 'Preview Image'}
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shadow-2xs">
                        <ImageIcon className="h-6 w-6" />
                      </div>
                    )}
                    <div>
                      <span
                        className="font-bold text-slate-800 block text-xs"
                        title={isAr ? 'الصورة الرئيسية للمنتج التام (اختياري)' : 'Master product image (optional)'}
                      >
                        {isAr ? 'صورة المنتج' : 'Product Image'}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {formData.imageFile ? (isAr ? 'مرفقة' : 'Attached') : 'JPG / PNG'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {formData.imageFile ? (
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, imageFile: '' })}
                        className="px-3 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-semibold transition cursor-pointer"
                      >
                        {isAr ? 'إزالة' : 'Remove'}
                      </button>
                    ) : (
                      <label className="px-3.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs">
                        <UploadCloud className="h-3.5 w-3.5" />
                        <span>{isAr ? 'رفع صورة' : 'Upload'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const compressed = await compressImage(file);
                              setFormData((prev) => ({ ...prev, imageFile: compressed }));
                            } catch (err) {
                              console.error('Error compressing product image:', err);
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* SECTION 3: TAXATION & BONUS PARAMETERS */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4
                    className="font-extrabold text-slate-900 flex items-center gap-1.5"
                    title={isAr ? 'الضريبة وموقف البونص وحالة الصنف' : 'Tax, bonus eligibility, and active status'}
                  >
                    <Receipt className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٣- الضريبة والحالة' : '3. Tax & Status'}</span>
                  </h4>

                  <label
                    className="flex items-center gap-2 text-xs font-bold text-emerald-950 bg-emerald-50 px-3 py-1 rounded-xl border border-emerald-200 cursor-pointer"
                    title={isAr ? 'يقبل بونص وكميات مجانية' : 'Eligible for bonus and free quantities'}
                  >
                    <Gift className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? 'يقبل بونص' : 'Bonus Eligible'}</span>
                    <input
                      type="checkbox"
                      checked={formData.isBonusEligible}
                      onChange={(e) => setFormData({ ...formData, isBonusEligible: e.target.checked })}
                      className="h-4 w-4 rounded accent-emerald-600 cursor-pointer"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'فئة ضريبة القيمة المضافة' : 'VAT rate'}
                    >
                      {isAr ? 'الضريبة *' : 'VAT *'}
                    </label>
                    <select
                      value={formData.vatRate}
                      onChange={(e) => setFormData({ ...formData, vatRate: e.target.value })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-bold"
                    >
                      <option value="14%">{isAr ? '14% خاضع' : '14% Taxable'}</option>
                      <option value="0%">{isAr ? '0% معفى' : '0% Exempt'}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'حد الأمان وإعادة التصنيع بالعبوات' : 'Safety stock / reorder level in units'}
                    >
                      {isAr ? 'حد الأمان' : 'Safety Stock'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      placeholder="500"
                      value={formData.reorderLevel}
                      onChange={(e) => setFormData({ ...formData, reorderLevel: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-300 rounded-xl bg-white font-mono font-bold"
                    />
                  </div>

                  <div>
                    <label
                      className="block font-bold text-slate-700 mb-1"
                      title={isAr ? 'حالة تفعيل الصنف (التعطيل يشترط رصيد صفر)' : 'Product status (deactivation requires stock = 0)'}
                    >
                      {isAr ? 'الحالة *' : 'Status *'}
                    </label>
                    <select
                      value={formData.status}
                      onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                      title={isAr ? 'التعطيل يشترط رصيد مخزني صفري' : 'Deactivation requires zero stock balance'}
                      className={`w-full p-2 border rounded-xl font-bold ${
                        formData.status === 'active'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                      <option value="inactive">{isAr ? 'معطل' : 'Inactive'}</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* SECTION 4: PACKAGING OPTIONS, ARTWORK, BARCODES, WEIGHTS & OPENING STOCK */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4
                      className="font-extrabold text-slate-900 flex items-center gap-1.5"
                      title={
                        isAr
                          ? 'الباركود إلزامي للعبوة الأساسية (A)، وتتوارث الخيارات الإضافية الباركود والأوزان تلقائياً'
                          : 'Unit barcode required on Option A; sub-options inherit barcodes and gross weight'
                      }
                    >
                      <Barcode className="h-4 w-4 text-indigo-600" />
                      <span>{isAr ? '٤- التعبئة والباركود' : '4. Packaging & Barcodes'}</span>
                    </h4>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddPackagingOption}
                    title={isAr ? 'إضافة تصميم أو خيار تعبئة جديد' : 'Add new packaging option or artwork'}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-300 rounded-xl font-bold transition flex items-center gap-1 cursor-pointer"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>{isAr ? 'إضافة خيار' : 'Add Option'}</span>
                  </button>
                </div>

                <div className="space-y-3.5 max-h-80 overflow-y-auto pe-1">
                  {formData.packagingOptions.map((opt, optIdx) => {
                    const isOptionA = optIdx === 0;

                    return (
                      <div key={optIdx} className="p-4 bg-white rounded-2xl border border-slate-200 space-y-3 shadow-2xs">
                        <div className="flex justify-between items-center border-b border-slate-100 pb-1.5">
                          <div className="flex items-center gap-2">
                            <CopyableCode
                              code={`${formData.code || 'FG'}-${opt.suffix || String.fromCharCode(65 + optIdx)}`}
                              className="font-mono text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-lg hover:text-indigo-900"
                            />
                            {isOptionA && (
                              <span
                                className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200"
                                title={isAr ? 'العبوة الأساسية (Option A)' : 'Primary packaging option (A)'}
                              >
                                {isAr ? 'أساسي (A)' : 'Primary (A)'}
                              </span>
                            )}
                          </div>

                          {!isOptionA && (
                            <button
                              type="button"
                              onClick={() => handleRemovePackagingOption(optIdx)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                              title={isAr ? 'إزالة هذا الخيار' : 'Remove Option'}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>

                        {/* Top row: Name, Unit Barcode, Case Barcode */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                          <div className="sm:col-span-4">
                            <label
                              className="block text-[10px] font-bold text-slate-600 mb-0.5"
                              title={
                                isAr
                                  ? 'اسم التصميم / الخيار (يُتجاهل للخيار الواحد)'
                                  : 'Artwork / option name (ignored for single option)'
                              }
                            >
                              {isAr ? `اسم الخيار${formData.packagingOptions.length > 1 ? ' *' : ''}` : `Option Name${formData.packagingOptions.length > 1 ? ' *' : ''}`}
                            </label>
                            <input
                              type="text"
                              required={formData.packagingOptions.length > 1}
                              placeholder={
                                formData.packagingOptions.length > 1
                                  ? (isAr ? 'مثال: تصميم 2026' : 'e.g. Label 2026')
                                  : (isAr ? 'اختياري' : 'Optional')
                              }
                              value={opt.nameAr}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'nameAr', e.target.value)}
                              className="w-full p-1.5 border border-slate-300 rounded-lg font-semibold"
                            />
                          </div>

                          <div className="sm:col-span-4">
                            <label
                              className="block text-[10px] font-bold text-slate-700 mb-0.5"
                              title={
                                isOptionA
                                  ? (isAr ? 'باركود العبوة الصغرى EAN-13 (إلزامي)' : 'Small unit barcode EAN-13 (mandatory)')
                                  : (isAr ? 'باركود العبوة الصغرى (متوارث من الخيار الأساسي)' : 'Small unit barcode (inherited)')
                              }
                            >
                              {isOptionA
                                ? (isAr ? 'باركود الوحدة *' : 'Unit Barcode *')
                                : (isAr ? 'باركود الوحدة' : 'Unit Barcode')}
                            </label>
                            <input
                              type="text"
                              required={isOptionA}
                              placeholder="6224001234567"
                              value={opt.barcodeUnit}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'barcodeUnit', e.target.value)}
                              className={`w-full p-1.5 border rounded-lg font-mono font-bold text-xs ${
                                isOptionA && !opt.barcodeUnit
                                  ? 'border-amber-400 bg-amber-50/50 text-amber-900'
                                  : 'border-slate-300 bg-white text-indigo-700'
                              }`}
                            />
                          </div>

                          <div className="sm:col-span-4">
                            <label
                              className="block text-[10px] font-bold text-slate-600 mb-0.5"
                              title={isAr ? 'باركود الكرتونة الكبرى ITF-14' : 'Case barcode (ITF-14)'}
                            >
                              {isAr ? 'باركود الكرتونة' : 'Case Barcode'}
                            </label>
                            <input
                              type="text"
                              placeholder="16224001234564"
                              value={opt.barcodeCase}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'barcodeCase', e.target.value)}
                              className="w-full p-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white text-slate-800"
                            />
                          </div>
                        </div>

                        {/* Middle row: ETA Code, Weight (KG), Packaging Ratio */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1 border-t border-slate-100">
                          <div className="sm:col-span-5">
                            <label
                              className="block text-[10px] font-bold text-slate-600 mb-0.5"
                              title={isAr ? 'كود الفاتورة الإلكترونية (ETA Barcode Override)' : 'ETA barcode override'}
                            >
                              {isAr ? 'كود ETA' : 'ETA Code'}
                            </label>
                            <input
                              type="text"
                              placeholder="e.g. EG-10002345-FG101"
                              value={opt.etaBarcode || ''}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'etaBarcode', e.target.value)}
                              className="w-full p-1.5 border border-slate-300 rounded-lg font-mono text-emerald-800 font-bold text-xs bg-white"
                            />
                          </div>

                          <div className="sm:col-span-4">
                            <label
                              className="block text-[10px] font-bold text-slate-600 mb-0.5"
                              title={isAr ? 'وزن الوحدة الكبرى الإجمالي (كجم / كرتونة)' : 'Large unit gross weight (KG)'}
                            >
                              {isAr ? 'وزن الكرتونة (كجم)' : 'Case Weight (kg)'}
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="12.80"
                              value={opt.largeUnitWeightKg !== undefined ? opt.largeUnitWeightKg : ''}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'largeUnitWeightKg', e.target.value)}
                              className="w-full p-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white text-center"
                            />
                          </div>

                          <div className="sm:col-span-3">
                            <label
                              className="block text-[10px] font-bold text-slate-600 mb-0.5"
                              title={isAr ? 'معدل الشدة المخصص لهذا الخيار' : 'Custom pack ratio for this option'}
                            >
                              {isAr ? 'الشدة' : 'Pack Ratio'}
                            </label>
                            <input
                              type="number"
                              placeholder="0"
                              min="1"
                              value={opt.packagingRatio}
                              onChange={(e) => handlePackagingOptionChange(optIdx, 'packagingRatio', Number(e.target.value))}
                              className="w-full p-1.5 border border-slate-300 rounded-lg font-mono font-bold text-center text-xs bg-white"
                            />
                          </div>
                        </div>

                        {/* Read-Only Opening Stock Summary Card — managed exclusively via #ob_finished_goods */}
                        {(() => {
                          const pCode = editingProductCode || formData.code || '';
                          const optSuffix = String(opt.suffix || String.fromCharCode(65 + optIdx)).toUpperCase();
                          const optCode = opt.optionCode || (pCode ? `${pCode}-${optSuffix}` : '');
                          const obRecs = pCode
                            ? openingFgRecords.filter(
                                (r) =>
                                  (String(r.productId || r.productCode || '') === pCode &&
                                    String(r.suffix || 'A').toUpperCase() === optSuffix) ||
                                  (optCode && r.optionCode === optCode)
                              )
                            : [];
                          const resolveWhLabel = (whVal) => {
                            const w = warehousesList.find((x) => x.id === whVal || x.code === whVal);
                            return w ? `${w.code ? `${w.code} - ` : ''}${isAr ? w.nameAr : w.nameEn || w.nameAr}` : (whVal || '—');
                          };
                          const largeQty = Number(opt.openingQtyLarge || 0);
                          const smallQty = Number(opt.openingQtySmall || 0);
                          const costPerLarge = Number(opt.openingCostPerLarge || 0);
                          const activeObRec = obRecs.find((r) => Number(r.qtyLarge || 0) > 0) || obRecs[0] || null;
                          const displayBreakdown = activeObRec?.countBreakdown || opt.openingCountBreakdown || null;

                          return (
                            <div className="p-3 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
                                <span className="font-extrabold text-slate-800 flex items-center gap-1.5">
                                  <Lock className="h-3.5 w-3.5 text-slate-500" />
                                  <span>{isAr ? 'الرصيد الافتتاحي (للقراءة فقط)' : 'Opening Stock (Read-Only)'}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowModal(false);
                                    window.location.hash = '#ob_finished_goods';
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-50 hover:bg-brand-100 border border-brand-200 text-[10px] font-bold text-brand-700 transition cursor-pointer"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>{isAr ? 'إدارة الأرصدة الافتتاحية' : 'Manage in Opening Balances'}</span>
                                </button>
                              </div>

                              {obRecs.length > 0 && obRecs.some((r) => Number(r.qtyLarge || 0) > 0) ? (
                                <div className="space-y-1.5">
                                  {obRecs
                                    .filter((r) => Number(r.qtyLarge || 0) > 0)
                                    .map((r) => (
                                      <div
                                        key={r.id}
                                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200"
                                      >
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                          <span className="font-bold text-slate-800">{resolveWhLabel(r.warehouse || opt.openingWarehouse)}</span>
                                          <span className="font-mono font-black text-emerald-700">
                                            {Number(r.qtyLarge || 0).toLocaleString()} {formData.largeUnitName}
                                          </span>
                                          {Number(r.costPerLarge || 0) > 0 && (
                                            <span className="font-mono text-slate-600">
                                              @ {Number(r.costPerLarge).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                            </span>
                                          )}
                                          {r.batchNo && (
                                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 font-mono text-[10px] font-bold text-indigo-800">
                                              {r.batchNo}
                                            </span>
                                          )}
                                        </div>
                                        <CountBreakdownAuditBadge
                                          isAr={isAr}
                                          countBreakdown={r.countBreakdown || opt.openingCountBreakdown || null}
                                          itemCode={optCode}
                                          itemTitle={isAr ? formData.nameAr : (formData.nameEn || formData.nameAr)}
                                          unitLabel={formData.largeUnitName}
                                          sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (منتج تام)"
                                          sourceLabelEn="Finished Goods Opening Balance Breakdown"
                                          sourceHash="#ob_finished_goods"
                                          meta={{
                                            warehouse: resolveWhLabel(r.warehouse || opt.openingWarehouse),
                                            batchNo: r.batchNo || opt.openingBatchNo || '',
                                            qty: Number(r.qtyLarge || 0),
                                            unit: formData.largeUnitName,
                                            countedBy: r.updatedByName || r.createdByName || '',
                                            date: r.updatedAt ? String(r.updatedAt).slice(0, 10) : (opt.openingProdDate || ''),
                                            docRef: r.id,
                                            notes: r.notes || '',
                                          }}
                                        />
                                      </div>
                                    ))}
                                </div>
                              ) : largeQty > 0 || smallQty > 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200">
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="font-bold text-slate-800">{resolveWhLabel(opt.openingWarehouse)}</span>
                                    <span className="font-mono font-black text-emerald-700">
                                      {largeQty.toLocaleString()} {formData.largeUnitName}
                                      {smallQty > 0 ? ` (${smallQty.toLocaleString()} ${formData.smallUnit})` : ''}
                                    </span>
                                    {costPerLarge > 0 && (
                                      <span className="font-mono text-slate-600">
                                        @ {costPerLarge.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                      </span>
                                    )}
                                    {opt.openingBatchNo && (
                                      <span className="font-mono text-[10px] text-slate-500">{opt.openingBatchNo}</span>
                                    )}
                                    {opt.openingExpDate && (
                                      <span className="font-mono text-[10px] text-slate-500">
                                        {isAr ? 'صلاحية:' : 'Exp:'} {opt.openingExpDate}
                                      </span>
                                    )}
                                  </div>
                                  <CountBreakdownAuditBadge
                                    isAr={isAr}
                                    countBreakdown={displayBreakdown}
                                    itemCode={optCode}
                                    itemTitle={isAr ? formData.nameAr : (formData.nameEn || formData.nameAr)}
                                    unitLabel={formData.largeUnitName}
                                    sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (منتج تام)"
                                    sourceLabelEn="Finished Goods Opening Balance Breakdown"
                                    sourceHash="#ob_finished_goods"
                                    meta={{
                                      warehouse: resolveWhLabel(opt.openingWarehouse),
                                      batchNo: opt.openingBatchNo || '',
                                      qty: largeQty,
                                      unit: formData.largeUnitName,
                                      date: opt.openingProdDate || '',
                                      docRef: `OB-${optCode}`,
                                    }}
                                  />
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500">
                                  {isAr
                                    ? 'لا يوجد رصيد افتتاحي مسجل لهذه العبوة. لإضافة أو تعديل الأرصدة الافتتاحية مع القيد المحاسبي (JE-OB-FG)، استخدم وحدة الأرصدة الافتتاحية.'
                                    : 'No opening stock recorded for this packaging option. Use the Opening Balances module to record or adjust opening stock with GL posting (JE-OB-FG).'}
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        {/* Variant Image Upload */}
                        <div className="flex items-center justify-between p-2 bg-slate-50 rounded-xl border border-slate-200 mt-2">
                          <div className="flex items-center gap-2">
                            {opt.imageFile ? (
                              <div className="w-10 h-10 rounded-xl bg-white border border-slate-300 shadow-2xs flex items-center justify-center p-0.5 overflow-hidden shrink-0">
                                <img
                                  src={opt.imageFile}
                                  alt="Variant Preview"
                                  onClick={() => setImagePreviewModal({
                                    url: opt.imageFile,
                                    title: `${formData.nameAr || ''} - ${opt.nameAr || ''}`,
                                    subtitle: `${formData.code || 'FG'}-${opt.suffix || ''}`
                                  })}
                                  className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                  title={isAr ? 'معاينة' : 'Preview'}
                                />
                              </div>
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                                <ImageIcon className="h-4 w-4" />
                              </div>
                            )}
                            <span
                              className="text-[11px] font-semibold text-slate-700"
                              title={isAr ? 'صورة التصميم أو الاستيكر لهذا الخيار (اختياري)' : 'Variant image or artwork (optional)'}
                            >
                              {isAr ? 'صورة الخيار' : 'Variant Image'}
                            </span>
                          </div>

                          {opt.imageFile ? (
                            <button
                              type="button"
                              onClick={() => handlePackagingOptionChange(optIdx, 'imageFile', '')}
                              className="text-xs text-rose-600 hover:underline font-bold"
                            >
                              {isAr ? 'إزالة' : 'Remove'}
                            </button>
                          ) : (
                            <label className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold cursor-pointer shadow-2xs">
                              <span>{isAr ? 'رفع صورة' : 'Upload'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const compressed = await compressImage(file);
                                    handlePackagingOptionChange(optIdx, 'imageFile', compressed);
                                  } catch (err) {
                                    console.error('Error compressing variant image:', err);
                                  }
                                }}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Modal Actions */}
              <div className="flex justify-between items-center pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-slate-700 font-bold cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{editingProductCode ? (isAr ? 'حفظ التعديلات' : 'Save Changes') : (isAr ? 'حفظ المنتج' : 'Save Product')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* High-Resolution In-App Image Preview Lightbox / Popover */}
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
            {/* Header */}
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

            {/* Large Image Canvas */}
            <div className="w-full flex-1 flex items-center justify-center bg-slate-50/80 rounded-2xl border border-slate-200/80 p-3 overflow-hidden min-h-[320px] max-h-[65vh]">
              <img
                src={imagePreviewModal.url}
                alt={imagePreviewModal.title || 'Preview'}
                className="max-h-[60vh] max-w-full object-contain rounded-xl shadow-sm"
              />
            </div>

            {/* Footer */}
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
    </div>
  );
}