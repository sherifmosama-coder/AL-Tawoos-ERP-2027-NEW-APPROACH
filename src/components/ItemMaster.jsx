import React, { useState, useEffect, useMemo } from 'react';
import RowActionMenu from './RowActionMenu';
import HairlineEmptyState from './HairlineEmptyState';
import { useTranslation } from 'react-i18next';
import { db, functions } from '../firebase';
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
import { getNextSequentialNumber, assertDocDoesNotExist } from '../utils/sequentialId';
import SearchableSelect from './SearchableSelect';
import PeacockLoader from './PeacockLoader';
import VariantIdentifierChip, { VARIANT_PALETTE, DEFAULT_VARIANT_COLOR, getVariantIdentifierText } from './VariantIdentifierChip';
import { isFractionalUnit, resolveItemAllowFractions } from '../utils/stockResolver';
import { 
  Plus, 
  Search, 
  AlertTriangle, 
  AlertCircle,
  Edit3, 
  Trash2, 
  PlusCircle, 
  SlidersHorizontal,
  Lock,
  Layers,
  FileText,
  Scale,
  Receipt,
  XCircle,
  Building2,
  Factory,
  Package,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  Ban,
  Boxes,
  Copy,
  X,
  FolderCog,
  Settings2,
  Sparkles,
  UploadCloud,
  Eye,
  MessageSquare,
  ExternalLink
} from 'lucide-react';
import { RowCommentButton, useRecordComments } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import { useNotification } from '../context/NotificationContext';

export default function ItemMaster({ currentUser = {}, permissions = null }) {
  const { showAlert, showConfirm, showToast } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';

  // Dynamic Authority Resolvers from Admin Permissions (Tab-Scoped)
  const canCreate = isGeneralAdmin || (
    permissions?.actions?.['items.canCreate'] !== undefined
      ? permissions.actions['items.canCreate'] === true
      : permissions?.actions?.canCreate === true
  );
  const canEdit = isGeneralAdmin || (
    permissions?.actions?.['items.canEdit'] !== undefined
      ? permissions.actions['items.canEdit'] === true
      : permissions?.actions?.canEdit === true
  );
  const canDelete = isGeneralAdmin || (
    permissions?.actions?.['items.canDelete'] !== undefined
      ? permissions.actions['items.canDelete'] === true
      : permissions?.actions?.canDelete === true
  );

  const { registerRowActions } = useRecordComments();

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

  // Initial fallback seeds (loaded once to Firestore if categories collection is empty)
  const DEFAULT_CATEGORIES = [
    { id: 1, base: 100, nameAr: '١- عبوات بلاستيكية', nameEn: '1- Primary Containers (Plastic)' },
    { id: 2, base: 200, nameAr: '٢- أغطية للعبوات البلاستيكية', nameEn: '2- Container Closures & Caps' },
    { id: 3, base: 300, nameAr: '٣- خامات أساسية (خل، طحينة...)', nameEn: '3- Raw Food Ingredients' },
    { id: 4, base: 400, nameAr: '٤- استيكر ومستلزمات تغليف', nameEn: '4- Labels & Branding' },
    { id: 5, base: 500, nameAr: '٥- كرتون', nameEn: '5- Outer Cartons & Boxes' },
    { id: 6, base: 600, nameAr: '٦- مواد تغليف خارجية', nameEn: '6- Secondary Bundling & Films' },
    { id: 7, base: 700, nameAr: '٧- مستهلكات النقل والتخزين', nameEn: '7- Logistics & Palletizing' },
    { id: 8, base: 800, nameAr: '٨- مستلزمات تشغيل (حبر، فلاتر)', nameEn: '8- Line Consumables' },
    { id: 9, base: 900, nameAr: '٩- قطع غيار واسطمبات', nameEn: '9- Spare Parts & Fixed Assets' },
    { id: 10, base: 1000, nameAr: '١٠- خامات استراتيجية — تصنيع لدى الغير', nameEn: '10- Strategic / Supplier-Bound Materials' },
  ];

  // Real-time Cloud State
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [items, setItems] = useState([]);
  const [suppliersList, setSuppliersList] = useState([]);
  const [warehousesList, setWarehousesList] = useState([]);
  const [goodsReceiptsList, setGoodsReceiptsList] = useState([]);
  const [transfersList, setTransfersList] = useState([]);
  const [openingLedgerLots, setOpeningLedgerLots] = useState([]);
  const [loading, setLoading] = useState(true);

  // Category Management Modal State (General Admin Only)
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCatId, setEditingCatId] = useState(null);
  const [catFormData, setCatFormData] = useState({ id: '', base: '', nameAr: '', nameEn: '' });
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'

  useRecordDeepLinkTarget({
    routeTabId: 'items',
    loading,
    hasRecord: (id) => items.some((i) => i.code === id || i.id === id),
    onRevealRecord: () => {
      const hadFilters = Boolean(searchTerm.trim() || statusFilter !== 'all');
      setSearchTerm('');
      setStatusFilter('all');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار الصنف' : 'Filters cleared to show the target item', 'info');
      }
    },
    onNotFound: (id) => {
      showToast?.(isAr ? `الصنف (${id}) غير موجود` : `Item (${id}) was not found`, 'warning');
    },
  });
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [expandedItems, setExpandedItems] = useState({}); // { 'F-101': true }
  
  const [showModal, setShowModal] = useState(false);
  const [editingItemCode, setEditingItemCode] = useState(null);
  const [imagePreviewModal, setImagePreviewModal] = useState(null); // { url, title, subtitle }

  // Wizard Modal Step (Step 1: Master & Specs | Step 2: Variations & Vendors)
  const [modalStep, setModalStep] = useState(1);
  const [activeItemCode, setActiveItemCode] = useState(null);

  // Form State - Parent Level (Clean Placeholders, No Hardcoded Text)
  const [selectedCatId, setSelectedCatId] = useState(1);
  const [flags, setFlags] = useState({ R: false, M: false, F: true, X: false, S: false });
  const [linkedUsableMaterials, setLinkedUsableMaterials] = useState([]);
  const [formData, setFormData] = useState({
    nameAr: '',
    nameEn: '',
    shortName: '',
    smallUnit: '',
    largeUnitName: '',
    allowFractions: false,
    vatRate: '14%',
    whtRate: '1%',
    nonDeductibleVatToCost: false,
    reorderLevel: '',
    status: 'active',
    isStocklessUtility: false,
    skipOrdinaryStockTransfer: false,
    rawMaterialSourceWh: '',
    needsQA: false,
  });

  // Master Technical Specs (Defined in Step 1)
  const [masterSpecs, setMasterSpecs] = useState([{ label: '', value: '' }]);

  // Form State - Child Variations List (Configured in Step 2)
  const [variations, setVariations] = useState([]);
  const [activeColorPickerIndex, setActiveColorPickerIndex] = useState(null);

  // Subscribe to live Firestore updates (Items, Suppliers, Warehouses, GRNs, Transfers, Categories)
  useEffect(() => {
    const unsubItems = onSnapshot(
      collection(db, 'items'),
      (snapshot) => {
        const cloudItems = snapshot.docs.map((docSnap) => ({
          ...docSnap.data(),
          code: docSnap.id
        }));
        setItems(cloudItems);
        setLoading(false);
      },
      (error) => {
        console.error('Firestore items subscription error:', error);
        setLoading(false);
      }
    );

    const unsubSuppliers = onSnapshot(
      collection(db, 'suppliers'),
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, name: d.data().name }));
        setSuppliersList(list);
      }
    );

    const unsubWarehouses = onSnapshot(
      collection(db, 'warehouses'),
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .filter((w) => w.isActive !== false);
        list.sort((a, b) => (a.code || '').localeCompare(b.code || ''));
        setWarehousesList(list);
      }
    );

    const unsubGrns = onSnapshot(collection(db, 'goods_receipts'), (snap) => {
      setGoodsReceiptsList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubTransfers = onSnapshot(collection(db, 'stock_transfers'), (snap) => {
      setTransfersList(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });

    const unsubObLedger = onSnapshot(
      query(collection(db, 'stock_ledger'), where('originModule', '==', 'opening_balances')),
      (snap) => {
        setOpeningLedgerLots(
          snap.docs
            .map((d) => ({ ...d.data(), id: d.id }))
            .filter((ld) => !ld.isDeleted && ld.isOpeningBalance)
        );
      },
      () => setOpeningLedgerLots([])
    );

    // Subscribe to dynamic categories and auto-seed on initial launch
    const unsubCategories = onSnapshot(collection(db, 'categories'), async (snapshot) => {
      if (snapshot.empty) {
        try {
          const batch = writeBatch(db);
          DEFAULT_CATEGORIES.forEach((cat) => {
            batch.set(doc(db, 'categories', String(cat.id)), {
              ...cat,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });
          await batch.commit();
        } catch (err) {
          console.error('Error auto-seeding categories:', err);
        }
      } else {
        const list = snapshot.docs.map((d) => ({
          ...d.data(),
          id: Number(d.id) || d.data().id,
          base: Number(d.data().base) || (Number(d.id) * 100),
        }));
        list.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
        setCategories(list);
      }
    });

    return () => {
      unsubItems();
      unsubSuppliers();
      unsubWarehouses();
      unsubCategories();
      unsubGrns();
      unsubTransfers();
      unsubObLedger();
    };
  }, []);

  // Category Memory: Auto-suggest spec labels
  const rememberedSpecLabels = useMemo(() => {
    const labels = new Set();
    if (selectedCatId === 1) ['الجراماج (الوزن)', 'السعة الإجمالية', 'مقاس العنق', 'نوع الخامة', 'اللون'].forEach((l) => labels.add(l));
    if (selectedCatId === 2) ['مقاس القلاووظ', 'نوع البطانة', 'اللون', 'مانع تسريب'].forEach((l) => labels.add(l));
    if (selectedCatId === 3) ['نسبة التركيز', 'الرقم الهيدروجيني pH', 'اللزوجة', 'الكثافة', 'درجة النقاوة'].forEach((l) => labels.add(l));
    if (selectedCatId === 4) ['الأبعاد (ارتفاع×عرض)', 'كود التصميم Artwork', 'قطر الكور'].forEach((l) => labels.add(l));
    if (selectedCatId === 5) ['الأبعاد (طول×عرض×ارتفاع)', 'نوع الفلوت Flute', 'الجراماج GSM'].forEach((l) => labels.add(l));
    if (selectedCatId === 8) ['موديل الطابعة', 'نوع المذيب', 'حجم العبوة'].forEach((l) => labels.add(l));
    if (selectedCatId === 9) ['رقم القطعة Part No', 'الماكينة التابعة', 'عدد العيون'].forEach((l) => labels.add(l));

    items
      .filter((i) => i.categoryId === Number(selectedCatId))
      .forEach((item) => {
        if (Array.isArray(item.variations)) {
          item.variations.forEach((v) => {
            if (Array.isArray(v.specs)) {
              v.specs.forEach((s) => {
                if (s.label?.trim()) labels.add(s.label.trim());
              });
            }
          });
        }
      });

    return Array.from(labels);
  }, [items, selectedCatId]);

  // Sequential Number Generator for new parent items (reads BOTH serialNum AND code suffix)
  const getNextNumber = (catId) => {
    const targetCat = categories.find((c) => Number(c.id) === Number(catId));
    const base = targetCat ? Number(targetCat.base) : (Number(catId) * 100);
    const catItems = items.filter((item) => Number(item.categoryId) === Number(catId));
    if (catItems.length === 0) return base + 1;
    let maxNum = base;
    for (const item of catItems) {
      const sNum = Number(item.serialNum);
      if (Number.isFinite(sNum) && sNum >= base && sNum > maxNum) {
        maxNum = sNum;
      }
      const codeMatch = String(item.code || '').match(/-(\d+)$/);
      if (codeMatch) {
        const cNum = parseInt(codeMatch[1], 10);
        if (Number.isFinite(cNum) && cNum >= base && cNum > maxNum) {
          maxNum = cNum;
        }
      }
    }
    return maxNum + 1;
  };

  // Category Manager Handlers (General Admin Only)
  const handleStartAddCategory = () => {
    const nextId = categories.length > 0 ? Math.max(...categories.map((c) => Number(c.id) || 0)) + 1 : 1;
    setEditingCatId(null);
    setCatFormData({
      id: nextId,
      base: nextId * 100,
      nameAr: '',
      nameEn: '',
    });
  };

  const handleStartEditCategory = (cat) => {
    setEditingCatId(cat.id);
    setCatFormData({
      id: cat.id,
      base: cat.base,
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

    const catIdNum = Number(catFormData.id);
    const catBaseNum = Number(catFormData.base) || (catIdNum * 100);

    setIsSavingCategory(true);
    try {
      await setDoc(
        doc(db, 'categories', String(catIdNum)),
        {
          id: catIdNum,
          base: catBaseNum,
          nameAr: catFormData.nameAr.trim(),
          nameEn: catFormData.nameEn.trim() || catFormData.nameAr.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setEditingCatId(null);
      setCatFormData({ id: '', base: '', nameAr: '', nameEn: '' });
    } catch (err) {
      console.error('Error saving category:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ التصنيف.' : 'Error saving category.', variant: 'error' });
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (catId) => {
    if (!isGeneralAdmin) return;

    // Safety check: Prevent deletion if any items are linked to this category
    const linkedItems = items.filter((i) => Number(i.categoryId) === Number(catId));
    if (linkedItems.length > 0) {
      showAlert({ message: isAr
          ? `لا يمكن حذف هذا التصنيف لأنه مرتبط بـ (${linkedItems.length}) خامة في قاعدة البيانات.`
          : `Cannot delete category. It is currently linked to (${linkedItems.length}) materials.`, variant: 'error' });
      return;
    }

    if (await showConfirm({ message: isAr ? 'هل أنت متأكد من حذف هذا التصنيف نهائياً؟' : 'Delete this category permanently?', variant: 'danger' })) {
      try {
        await deleteDoc(doc(db, 'categories', String(catId)));
        if (editingCatId === catId) {
          setEditingCatId(null);
          setCatFormData({ id: '', base: '', nameAr: '', nameEn: '' });
        }
      } catch (err) {
        console.error('Error deleting category:', err);
        showAlert({ message: isAr ? 'حدث خطأ أثناء حذف التصنيف.' : 'Error deleting category.', variant: 'error' });
      }
    }
  };

  // SKU Prefix Generator
  const getPrefix = () => {
    if (flags.X) return 'X';
    if (flags.S) return 'S';
    const active = [];
    if (flags.F) active.push('F');
    if (flags.M) active.push('M');
    if (flags.R) active.push('R');
    return active.length > 0 ? active.join('') : 'F';
  };

  // Usage Flags Mutually Exclusive Logic
  const handleFlagToggle = (flagKey) => {
    setFlags((prev) => {
      if (flagKey === 'X') {
        const nextX = !prev.X;
        return { R: false, M: false, F: false, X: nextX, S: false };
      } else if (flagKey === 'S') {
        const nextS = !prev.S;
        return { R: false, M: false, F: false, X: false, S: nextS };
      } else {
        const nextVal = !prev[flagKey];
        return { ...prev, [flagKey]: nextVal, X: false, S: false };
      }
    });
  };

  // Searchable dropdown options showing actual Arabic/English material names (never raw codes only)
  const usableMaterialOptions = useMemo(() => {
    const out = [];
    items
      .filter((it) => {
        if (!it || it.isDeleted || it.isStocklessUtility) return false;
        if (Array.isArray(it.flags) && it.flags.includes('S')) return false;
        if (String(it.code || '').toUpperCase().startsWith('S-')) return false;
        if (editingItemCode && it.code === editingItemCode) return false;
        return true;
      })
      .forEach((it) => {
        const baseName = isAr ? (it.nameAr || it.nameEn || it.code) : (it.nameEn || it.nameAr || it.code);
        const vars = Array.isArray(it.variations) && it.variations.length > 0 ? it.variations : [{ suffix: 'A', variantCode: `${it.code}-A` }];
        vars.forEach((v) => {
          const vCode = v.variantCode || `${it.code}-${v.suffix || 'A'}`;
          const specsText = v.mergedSpecs || (Array.isArray(v.specs) ? v.specs.filter((s) => s?.label && s?.value).map((s) => `${s.label}: ${s.value}`).join(' • ') : '');
          const supName = v.supplierName || '';
          const parts = [vCode, specsText, supName].filter(Boolean).join(' • ');
          out.push({
            value: vCode,
            label: baseName,
            sublabel: parts,
            itemCode: it.code,
            variantCode: vCode,
            nameAr: it.nameAr || baseName,
            nameEn: it.nameEn || baseName,
          });
        });
      });
    out.sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));
    return out;
  }, [items, editingItemCode, isAr]);

  // Toggle Parent Item Expansion in Table
  const toggleItemExpand = (code) => {
    setExpandedItems((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  // Dynamic Parent Unit Handlers that sync down to child variations
  const handleParentSmallUnitChange = (newUnit) => {
    const oldUnit = formData.smallUnit;
    const autoFractions = isFractionalUnit(newUnit);
    setFormData((prev) => ({ 
      ...prev, 
      smallUnit: newUnit,
      allowFractions: autoFractions 
    }));
    setVariations((prevVars) =>
      prevVars.map((v) => {
        // If variation unit is empty or matches previous parent unit, sync with new parent unit
        if (!v.smallUnit || v.smallUnit === oldUnit || v.smallUnit === 'عبوة') {
          return { ...v, smallUnit: newUnit };
        }
        return v;
      })
    );
  };

  const handleParentLargeUnitChange = (newUnit) => {
    const oldUnit = formData.largeUnitName;
    setFormData((prev) => ({ ...prev, largeUnitName: newUnit }));
    setVariations((prevVars) =>
      prevVars.map((v) => {
        // If variation unit is empty or matches previous parent unit, sync with new parent unit
        if (!v.largeUnitName || v.largeUnitName === oldUnit || v.largeUnitName === 'كرتونة') {
          return { ...v, largeUnitName: newUnit };
        }
        return v;
      })
    );
  };

  // Variation Handlers with Auto-Preset / Cloning Logic
  const handleAddVariation = () => {
    const nextIndex = variations.length;
    const nextSuffix = String.fromCharCode(65 + nextIndex); // A, B, C...
    const parentCode = editingItemCode || `${getPrefix()}-${getNextNumber(selectedCatId)}`;
    const lastVar = variations[variations.length - 1];

    // Default supplier from previous variant, in-house production (if M-flag), or first available supplier
    const isM = Boolean(flags.M);
    const targetSupplierId = lastVar?.supplierId || (isM ? 'IN_HOUSE' : (suppliersList[0]?.id || ''));
    const targetSupplierName = targetSupplierId === 'IN_HOUSE'
      ? (isAr ? 'إنتاج داخلي' : 'In-House Production')
      : (suppliersList.find((s) => s.id === targetSupplierId)?.name || lastVar?.supplierName || '');

    // Inherit specs from masterSpecs defined in Step 1
    const inheritedSpecs = masterSpecs.filter((s) => s.label.trim() && s.value.trim()).length > 0
      ? masterSpecs.map((s) => ({ ...s }))
      : (lastVar?.specs ? lastVar.specs.map((s) => ({ ...s })) : [{ label: '', value: '' }]);

    const newVariant = {
      suffix: nextSuffix,
      variantCode: `${parentCode}-${nextSuffix}`,
      colorCode: DEFAULT_VARIANT_COLOR,
      supplierId: targetSupplierId,
      supplierName: targetSupplierName,
      packagingRatio: lastVar?.packagingRatio !== undefined ? lastVar.packagingRatio : '',
      smallUnit: formData.smallUnit || lastVar?.smallUnit || '',
      largeUnitName: formData.largeUnitName || lastVar?.largeUnitName || '',
      specs: inheritedSpecs.map((s) => ({ ...s, isIdentifier: Boolean(s.isIdentifier) })),
      stock: 0,
      isActive: true,
      // Opening Balance (OB) Attributes
      openingWarehouse: warehousesList[0]?.id || warehousesList[0]?.code || '',
      openingQtySmall: '',
      openingQtyLarge: '',
      openingUnitCost: '',
      openingBatchNo: '',
      openingProdDate: '',
      openingExpDate: '',
    };

    setVariations([...variations, newVariant]);
  };

  const handleRemoveVariation = async (index) => {
    if (variations.length === 1) {
      if (await showConfirm({ message: isAr ? 'حذف هذا التنوع سيجعل الخامة غير نشطة (Inactive). هل تريد المتابعة؟' : 'Removing the only variation will make the material inactive. Proceed?', variant: 'danger' })) {
        setVariations([]);
      }
      return;
    }
    setVariations(variations.filter((_, i) => i !== index));
  };

  const handleVariationChange = (index, field, value) => {
    const updated = [...variations];
    updated[index][field] = value;

    if (field === 'supplierId') {
      if (value === 'IN_HOUSE') {
        updated[index].supplierName = isAr ? 'إنتاج داخلي' : 'In-House Production';
      } else {
        const sup = suppliersList.find((s) => s.id === value);
        updated[index].supplierName = sup?.name || '';
      }
    }

    setVariations(updated);
  };

  // Variation Spec Handlers
  const handleAddVariantSpec = (varIndex) => {
    const updated = [...variations];
    updated[varIndex].specs.push({ label: '', value: '', isIdentifier: false });
    setVariations(updated);
  };

  const handleRemoveVariantSpec = (varIndex, specIndex) => {
    const updated = [...variations];
    updated[varIndex].specs = updated[varIndex].specs.filter((_, sIdx) => sIdx !== specIndex);
    setVariations(updated);
  };

  const handleVariantSpecChange = (varIndex, specIndex, field, value) => {
    const updated = [...variations];
    updated[varIndex].specs[specIndex][field] = value;
    setVariations(updated);
  };

  // Master Specs Row Handlers (Step 1)
  const handleAddMasterSpec = () => {
    setMasterSpecs([...masterSpecs, { label: '', value: '' }]);
  };

  const handleRemoveMasterSpec = (idx) => {
    if (masterSpecs.length === 1) return;
    setMasterSpecs(masterSpecs.filter((_, i) => i !== idx));
  };

  const handleMasterSpecChange = (idx, field, value) => {
    const updated = [...masterSpecs];
    updated[idx][field] = value;
    setMasterSpecs(updated);
  };

  // Modal Open Handlers
  const handleOpenCreate = () => {
    setEditingItemCode(null);
    setActiveItemCode(null);
    setModalStep(1);
    setSelectedCatId(1);
    setFlags({ R: false, M: false, F: true, X: false });
    setFormData({
      nameAr: '',
      nameEn: '',
      shortName: '',
      smallUnit: '',
      largeUnitName: '',
      allowFractions: false,
      vatRate: '14%',
      whtRate: '1%',
      nonDeductibleVatToCost: false,
      reorderLevel: '',
      status: 'active',
      isStocklessUtility: false,
    });
    setMasterSpecs([{ label: '', value: '' }]);
    setVariations([]);
    setFlags({ R: false, M: false, F: true, X: false, S: false });
    setLinkedUsableMaterials([]);
    setShowModal(true);
  };

  const handleOpenEdit = (item) => {
    setEditingItemCode(item.code);
    setActiveItemCode(item.code);
    setModalStep(1);
    setSelectedCatId(item.categoryId || 1);
    setFlags({
      R: item.flags?.includes('R') || false,
      M: item.flags?.includes('M') || false,
      F: item.flags?.includes('F') || false,
      X: item.flags?.includes('X') || false,
      S: item.flags?.includes('S') || false,
    });
    setLinkedUsableMaterials(
      Array.isArray(item.linkedUsableMaterials)
        ? item.linkedUsableMaterials.map((lk) => ({
            targetItemCode: lk.targetItemCode || '',
            targetVariantCode: lk.targetVariantCode || '',
            targetNameAr: lk.targetNameAr || '',
            targetNameEn: lk.targetNameEn || '',
            conversionRatio: lk.conversionRatio ?? 1,
            defaultAllowedScrapPct: lk.defaultAllowedScrapPct ?? '',
            notes: lk.notes || '',
          }))
        : []
    );
    setFormData({
      nameAr: item.nameAr || '',
      nameEn: item.nameEn || '',
      shortName: item.shortName || '',
      smallUnit: item.smallUnit || '',
      largeUnitName: item.largeUnitName || '',
      allowFractions: resolveItemAllowFractions(item),
      vatRate: item.vatRate || '14%',
      whtRate: item.whtRate || '1%',
      nonDeductibleVatToCost: Boolean(item.nonDeductibleVatToCost),
      reorderLevel: item.reorderLevel || '',
      status: item.status || 'active',
      isStocklessUtility: item.isStocklessUtility || false,
      skipOrdinaryStockTransfer: item.skipOrdinaryStockTransfer || false,
      rawMaterialSourceWh: item.rawMaterialSourceWh || '',
      needsQA: item.needsQA || false,
    });

    // Populate master specs from item
    if (Array.isArray(item.masterSpecs) && item.masterSpecs.length > 0) {
      setMasterSpecs(item.masterSpecs.map((s) => ({ ...s })));
    } else if (Array.isArray(item.specs) && item.specs.length > 0) {
      setMasterSpecs(item.specs.map((s) => ({ ...s })));
    } else {
      setMasterSpecs([{ label: '', value: '' }]);
    }

    // Populate variations with full supplier and live Opening Balance resolution
    if (Array.isArray(item.variations) && item.variations.length > 0) {
      setVariations(
        item.variations.map((v) => {
          const vCode = v.variantCode || `${item.code}-${v.suffix}`;
          
          // Prioritize self-contained variation attributes with fallback to legacy OB receipts
          let existingObLine = null;
          let existingObReceipt = null;
          goodsReceiptsList.forEach((grn) => {
            if (grn.docType === 'opening_balance' || grn.id?.startsWith('OB-')) {
              const matchLine = (grn.lines || []).find(
                (l) => l.code === vCode || l.variantCode === vCode || (l.itemId === item.code && l.variantSuffix === v.suffix)
              );
              if (matchLine) {
                existingObLine = matchLine;
                existingObReceipt = grn;
              }
            }
          });

          const ratio = Number(v.packagingRatio) || 1;
          const openQty = Number(v.openingQtySmall !== undefined && v.openingQtySmall !== '' ? v.openingQtySmall : (existingObLine?.receivedSmallUnits || v.stock || 0));
          const openWarehouse = v.openingWarehouse || existingObLine?.targetWarehouse || existingObReceipt?.targetWarehouse || warehousesList[0]?.id || warehousesList[0]?.code || '';
          const openUnitCost = v.openingUnitCost !== undefined && v.openingUnitCost !== '' ? v.openingUnitCost : (existingObLine?.unitPrice !== undefined ? existingObLine.unitPrice : '');
          const openBatchNo = v.openingBatchNo || existingObLine?.supplierBatchNo || '';
          const openProdDate = v.openingProdDate || existingObLine?.productionDate || '';
          const openExpDate = v.openingExpDate || existingObLine?.expiryDate || '';

          return {
            ...v,
            colorCode: v.colorCode || DEFAULT_VARIANT_COLOR,
            supplierName: v.supplierName || suppliersList.find((s) => s.id === v.supplierId)?.name || '',
            specs: v.specs ? v.specs.map((s) => ({ ...s, isIdentifier: Boolean(s.isIdentifier) })) : [{ label: '', value: '', isIdentifier: false }],
            imageFile: v.imageFile || '',
            openingWarehouse: openWarehouse,
            openingQtySmall: openQty > 0 ? openQty : '',
            openingQtyLarge: openQty > 0 ? Number((openQty / ratio).toFixed(2)) : '',
            openingUnitCost: openUnitCost,
            openingBatchNo: openBatchNo,
            openingProdDate: openProdDate,
            openingExpDate: openExpDate,
          };
        })
      );
    } else {
      setVariations([]);
    }

    setShowModal(true);
  };

  // Delete Handler
  const handleDeleteItem = async (codeToDelete) => {
    if (!canDelete) {
      showAlert({ message: isAr ? 'عذراً، ليس لديك صلاحية حذف الخامات من النظام.' : 'You do not have permission to delete items.', variant: 'error' });
      return;
    }

    const confirmMsg = isAr
      ? `هل أنت متأكد من حذف الخامة (${codeToDelete}) وجميع تنوعاتها نهائياً من قاعدة البيانات؟`
      : `Are you sure you want to permanently delete (${codeToDelete}) and its variations?`;

    if (await showConfirm({ message: confirmMsg, variant: 'warning' })) {
      try {
        await deleteDoc(doc(db, 'items', codeToDelete));
      } catch (error) {
        console.error('Error deleting item:', error);
        showAlert({ message: isAr ? 'حدث خطأ أثناء حذف الخامة.' : 'Error deleting item.', variant: 'error' });
      }
    }
  };

  // Step 1: Validate & Transition to Step 2 (Dynamically computes parent code from flags + category)
  const handleProceedToStep2 = (e) => {
    e?.preventDefault();

    if (!formData.nameAr.trim()) {
      showAlert({ message: isAr ? 'يرجى إدخال اسم الخامة بالعربية.' : 'Please enter Arabic name.', variant: 'warning' });
      return;
    }
    if (!formData.smallUnit.trim() || !formData.largeUnitName.trim()) {
      showAlert({ message: isAr ? 'يرجى تحديد الوحدة الصغرى واسم الوحدة الكبرى.' : 'Please enter small and large unit names.', variant: 'warning' });
      return;
    }

    const activeFlagsList = Object.keys(flags).filter((k) => flags[k]);
    if (activeFlagsList.length === 0) {
      showAlert({ message: isAr ? 'يجب اختيار طريقة استخدام واحدة على الأقل (F / M / R / X)' : 'Select at least one usage flag', variant: 'warning' });
      return;
    }

    const originalItem = items.find((i) => i.code === editingItemCode);
    const isCatChanged = originalItem && Number(originalItem.categoryId) !== Number(selectedCatId);
    const parentCode = (!editingItemCode || isCatChanged)
      ? `${getPrefix()}-${getNextNumber(selectedCatId)}`
      : editingItemCode;
    setActiveItemCode(parentCode);

    // If variations are empty, initialize Variation (A) pre-filled with Step 1 master specs & supplier / In-House
    if (variations.length === 0) {
      const validMasterSpecs = masterSpecs.filter((s) => s.label.trim() && s.value.trim());
      const isM = Boolean(flags.M);
      const defaultSupplierId = isM ? 'IN_HOUSE' : (suppliersList[0]?.id || '');
      const defaultSupplierName = isM 
        ? (isAr ? 'إنتاج داخلي' : 'In-House Production') 
        : (suppliersList[0]?.name || '');

      setVariations([
        {
          suffix: 'A',
          variantCode: `${parentCode}-A`,
          supplierId: defaultSupplierId,
          supplierName: defaultSupplierName,
          packagingRatio: '',
          smallUnit: formData.smallUnit.trim(),
          largeUnitName: formData.largeUnitName.trim(),
          specs: validMasterSpecs.length > 0 ? validMasterSpecs.map((s) => ({ ...s })) : [{ label: '', value: '' }],
          stock: 0,
          isActive: true,
          // Opening Balance (OB) Attributes
          openingWarehouse: warehousesList[0]?.id || warehousesList[0]?.code || '',
          openingQtySmall: '',
          openingQtyLarge: '',
          openingUnitCost: '',
          openingBatchNo: '',
          openingProdDate: '',
          openingExpDate: '',
        }
      ]);
    } else {
      // If user went back to Step 1 and changed category/flags, sync the variant codes
      setVariations((prevVars) =>
        prevVars.map((v) => ({
          ...v,
          variantCode: `${parentCode}-${v.suffix}`,
        }))
      );
    }

    setModalStep(2);
  };

  // Direct Save as Inactive (Skip Step 2)
  const handleSaveAsInactive = async () => {
    if (!formData.nameAr.trim()) {
      showAlert({ message: isAr ? 'يرجى إدخال اسم الخامة بالعربية.' : 'Please enter Arabic name.', variant: 'warning' });
      return;
    }
    if (!formData.smallUnit.trim() || !formData.largeUnitName.trim()) {
      showAlert({ message: isAr ? 'يرجى تحديد الوحدة الصغرى واسم الوحدة الكبرى.' : 'Please enter small and large unit names.', variant: 'warning' });
      return;
    }

    const confirmInactive = await showConfirm({ message: isAr
        ? 'هل ترغب في حفظ هذه الخامة كـ "غير نشطة" (Inactive) بدون تنوعات أو موردين؟\n(يمكنك تفعيلها لاحقاً في أي وقت بإضافة تنوع ومورد)'
        : 'Save this material as "Inactive" without variations or suppliers?', variant: 'warning' });

    if (confirmInactive) {
      await finalizeSaveItem([], 'inactive');
    }
  };

  // Final Atomic Save (Single Firestore Document Execution)
  const finalizeSaveItem = async (variationsListToSave, enforcedStatus = null) => {
    if (editingItemCode && !canEdit) {
      showAlert({ message: isAr ? 'عذراً، ليس لديك صلاحية تعديل بيانات الخامات.' : 'You do not have permission to edit items.', variant: 'error' });
      return;
    }
    if (!editingItemCode && !canCreate) {
      showAlert({ message: isAr ? 'عذراً، ليس لديك صلاحية إضافة خامات جديدة.' : 'You do not have permission to create items.', variant: 'error' });
      return;
    }

    const activeFlagsList = Object.keys(flags).filter((k) => flags[k]);
    const validMasterSpecs = masterSpecs.filter((s) => s.label.trim() && s.value.trim());
    const mergedMasterSpecs = validMasterSpecs.map((s) => `${s.label.trim()}: ${s.value.trim()}`).join(' | ');

    // Validate suppliers for all variations if variations exist
    if (variationsListToSave.length > 0) {
      for (const v of variationsListToSave) {
        if (!v.supplierId) {
          showAlert({ message: isAr
              ? `يرجى اختيار المورد المعتمد للتنوع (${v.suffix}) أو حذف هذا التنوع.`
              : `Please select a supplier for variation (${v.suffix}) or remove it.`, variant: 'warning' });
          return;
        }
      }
    }

    // Check duplicate variations for same vendor
    if (variationsListToSave.length > 1) {
      for (let i = 0; i < variationsListToSave.length; i++) {
        for (let j = i + 1; j < variationsListToSave.length; j++) {
          const v1 = variationsListToSave[i];
          const v2 = variationsListToSave[j];
          if (v1.supplierId === v2.supplierId) {
            const v1SpecsStr = v1.specs.map((s) => `${s.label}:${s.value}`).join('|');
            const v2SpecsStr = v2.specs.map((s) => `${s.label}:${s.value}`).join('|');
            if (v1SpecsStr === v2SpecsStr && v1.packagingRatio === v2.packagingRatio) {
              showAlert({ message: isAr
                  ? `تنبيه: التنوعان (${v1.suffix}) و (${v2.suffix}) متطابقان تماماً لنفس المورد. يرجى تعديل المواصفات أو معدل الشدة للتمييز بينهما.`
                  : `Notice: Variations (${v1.suffix}) and (${v2.suffix}) are identical for the same supplier.`, variant: 'warning' });
              return;
            }
          }
        }
      }
    }

    const originalItem = items.find((i) => i.code === editingItemCode);
    const oldCatId = originalItem ? Number(originalItem.categoryId) : null;
    const newCatId = Number(selectedCatId);
    const isCatChanged = editingItemCode && oldCatId !== null && oldCatId !== newCatId;

    const targetCode = (!editingItemCode || isCatChanged)
      ? `${getPrefix()}-${getNextNumber(selectedCatId)}`
      : editingItemCode;
    const finalStatus = enforcedStatus || (variationsListToSave.length > 0 ? 'active' : 'inactive');

    // Opening balances are managed exclusively in #ob_raw_materials (read-only here).
    const existingVars = Array.isArray(originalItem?.variations) ? originalItem.variations : [];

    // Process variations, preserve imageFile, live stock & Opening Balance metadata untouched
    const processedVariations = variationsListToSave.map((v, idx) => {
      const validSpecs = (v.specs || []).filter((s) => s.label?.trim() && s.value?.trim());
      const merged = validSpecs.map((s) => `${s.label.trim()}: ${s.value.trim()}`).join(' | ');
      const identifierSpecs = validSpecs.filter((s) => Boolean(s.isIdentifier));
      const identifierBadgeText = identifierSpecs.map((s) => s.value.trim()).join(' • ');
      const colorCode = v.colorCode || DEFAULT_VARIANT_COLOR;
      const suffix = v.suffix || String.fromCharCode(65 + idx);
      const vCode = `${targetCode}-${suffix}`;
      const isSelfMade = v.supplierId === 'IN_HOUSE';
      const sup = isSelfMade ? { name: isAr ? 'إنتاج داخلي' : 'In-House Production' } : suppliersList.find((s) => s.id === v.supplierId);
      const supplierNameResolved = isSelfMade ? (isAr ? 'إنتاج داخلي' : 'In-House Production') : (sup?.name || v.supplierName || '');
      const existingVar = editingItemCode
        ? existingVars.find((ev) => String(ev?.suffix || '').toUpperCase() === String(suffix).toUpperCase() || ev?.variantCode === vCode)
        : null;

      return {
        suffix,
        variantCode: vCode,
        colorCode,
        identifierBadgeText,
        supplierId: v.supplierId || '',
        supplierName: supplierNameResolved,
        packagingRatio: Number(v.packagingRatio) || 1,
        smallUnit: (v.smallUnit || formData.smallUnit).trim(),
        largeUnitName: (v.largeUnitName || formData.largeUnitName).trim(),
        specs: validSpecs,
        mergedSpecs: merged,
        imageFile: v.imageFile || '',
        stock: existingVar ? (Number(existingVar.stock) || 0) : (editingItemCode ? (Number(v.stock) || 0) : 0),
        isActive: v.isActive !== false,
        openingWarehouse: existingVar?.openingWarehouse ?? (editingItemCode ? (v.openingWarehouse || '') : ''),
        openingQtySmall: existingVar ? (Number(existingVar.openingQtySmall) || 0) : 0,
        openingUnitCost: existingVar ? (Number(existingVar.openingUnitCost) || 0) : 0,
        openingBatchNo: existingVar?.openingBatchNo ?? '',
        openingProdDate: existingVar?.openingProdDate ?? '',
        openingExpDate: existingVar?.openingExpDate ?? '',
      };
    });

    const totalStock = processedVariations.reduce((sum, v) => sum + (v.stock || 0), 0);
    const codeSuffixMatch = String(editingItemCode || targetCode || '').match(/-(\d+)$/);
    const parsedCodeSerial = codeSuffixMatch ? parseInt(codeSuffixMatch[1], 10) : null;
    const nextNum = (!editingItemCode || isCatChanged)
      ? getNextNumber(selectedCatId)
      : (Number(originalItem?.serialNum) || parsedCodeSerial || getNextNumber(selectedCatId));

    const itemPayload = {
      code: targetCode,
      serialNum: nextNum,
      flags: activeFlagsList,
      categoryId: Number(selectedCatId),
      nameAr: formData.nameAr.trim(),
      nameEn: formData.nameEn.trim() || formData.nameAr.trim(),
      shortName: formData.shortName.trim(),
      smallUnit: formData.smallUnit.trim(),
      largeUnitName: formData.largeUnitName.trim(),
      allowFractions: Boolean(formData.allowFractions),
      vatRate: formData.vatRate,
      whtRate: formData.whtRate,
      nonDeductibleVatToCost: formData.vatRate !== '0%' ? Boolean(formData.nonDeductibleVatToCost) : false,
      reorderLevel: Number(formData.reorderLevel) || 0,
      masterSpecs: validMasterSpecs,
      mergedSpecs: mergedMasterSpecs,
      status: finalStatus,
      isStocklessUtility: Boolean(formData.isStocklessUtility),
      skipOrdinaryStockTransfer: Boolean(formData.skipOrdinaryStockTransfer),
      rawMaterialSourceWh: formData.skipOrdinaryStockTransfer ? formData.rawMaterialSourceWh : '',
      needsQA: Boolean(formData.needsQA),
      linkedUsableMaterials: flags.S
        ? linkedUsableMaterials
            .filter((lk) => lk.targetVariantCode || lk.targetItemCode)
            .map((lk) => ({
              targetItemCode: String(lk.targetItemCode || '').trim(),
              targetVariantCode: String(lk.targetVariantCode || '').trim(),
              targetNameAr: String(lk.targetNameAr || '').trim(),
              targetNameEn: String(lk.targetNameEn || '').trim(),
              conversionRatio: Math.max(0.0001, Number(lk.conversionRatio) || 1),
              defaultAllowedScrapPct: Math.max(0, Math.min(100, Number(lk.defaultAllowedScrapPct) || 0)),
              notes: String(lk.notes || '').trim(),
            }))
        : [],
      variationsCount: processedVariations.length,
      variations: processedVariations,
      stock: formData.isStocklessUtility ? 0 : totalStock,
      updatedAt: serverTimestamp(),
    };

    if (!editingItemCode) {
      itemPayload.createdAt = serverTimestamp();
    }

    try {
      // Strict collision guard: never silently overwrite an existing item on create or rename
      if (!editingItemCode || (isCatChanged && targetCode !== editingItemCode)) {
        await assertDocDoesNotExist(db, 'items', targetCode, {
          isAr,
          labelAr: 'خامة',
          labelEn: 'item',
        });
      }

      const batch = writeBatch(db);

      // Development Mode: Full Resequencing of Source and Destination Categories
      if (isCatChanged) {
        // 1. Delete original document key
        batch.delete(doc(db, 'items', editingItemCode));

        // 2. Resequence remaining items in OLD category to close sequence gaps
        const oldCatObj = categories.find((c) => Number(c.id) === oldCatId);
        const oldBase = oldCatObj ? Number(oldCatObj.base) : (oldCatId * 100);
        const remainingOldItems = items
          .filter((i) => Number(i.categoryId) === oldCatId && i.code !== editingItemCode)
          .sort((a, b) => (Number(a.serialNum) || 0) - (Number(b.serialNum) || 0));

        remainingOldItems.forEach((itm, idx) => {
          const newSerial = oldBase + 1 + idx;
          const pfx = (itm.flags && itm.flags.length > 0) ? itm.flags.join('') : (itm.code.split('-')[0] || 'F');
          const newItmCode = `${pfx}-${newSerial}`;

          if (newItmCode !== itm.code) {
            batch.delete(doc(db, 'items', itm.code));
          }

          const updatedVars = (itm.variations || []).map((v) => ({
            ...v,
            variantCode: `${newItmCode}-${v.suffix}`,
          }));

          batch.set(doc(db, 'items', newItmCode), {
            ...itm,
            code: newItmCode,
            serialNum: newSerial,
            variations: updatedVars,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        });

        // 3. Resequence NEW category items including the newly moved item
        const newCatObj = categories.find((c) => Number(c.id) === newCatId);
        const newBase = newCatObj ? Number(newCatObj.base) : (newCatId * 100);
        const existingNewItems = items
          .filter((i) => Number(i.categoryId) === newCatId && i.code !== editingItemCode)
          .sort((a, b) => (Number(a.serialNum) || 0) - (Number(b.serialNum) || 0));

        const allNewList = [...existingNewItems, itemPayload];
        allNewList.forEach((itm, idx) => {
          const newSerial = newBase + 1 + idx;
          const pfx = (itm.flags && itm.flags.length > 0) ? itm.flags.join('') : (itm.code.split('-')[0] || 'F');
          const newItmCode = `${pfx}-${newSerial}`;

          if (itm.code && itm.code !== newItmCode && itm.code !== editingItemCode) {
            batch.delete(doc(db, 'items', itm.code));
          }

          const updatedVars = (itm.variations || []).map((v) => ({
            ...v,
            variantCode: `${newItmCode}-${v.suffix}`,
          }));

          batch.set(doc(db, 'items', newItmCode), {
            ...itm,
            code: newItmCode,
            serialNum: newSerial,
            variations: updatedVars,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        });
      } else {
        if (editingItemCode && editingItemCode !== targetCode) {
          batch.delete(doc(db, 'items', editingItemCode));
        }
        batch.set(doc(db, 'items', targetCode), itemPayload, { merge: true });
      }

      await batch.commit();
      setShowModal(false);
    } catch (error) {
      console.error('Error saving item to Firestore:', error);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ الخامة في السحابة.' : 'Error saving item.', variant: 'error' });
    }
  };

  // Step 2 Form Submission
  const handleSaveItem = async (e) => {
    e?.preventDefault();
    await finalizeSaveItem(variations);
  };

  // Filter Items

// Helper: Match warehouse by ID, code, or name
  const matchWh = (val, target) => {
    if (!val || !target) return false;
    return val === target.id || val === target.code || val === target.nameAr || val === target.nameEn;
  };

  // Master Stock Calculation Engine (Strictly excludes Quarantine and Scrap Warehouses from Usable Stock)
  const stockMetricsMap = useMemo(() => {
    const map = {}; // key: `${itemCode}_${variantCode}` -> { usableStock, quarantineStock, scrapStock, totalStock, byWarehouse: {} }

    // Identify non-usable warehouse IDs
    const nonUsableWhMap = {};
    warehousesList.forEach((w) => {
      const whId = w.id || w.code;
      const isNonUsable = w.classification === 'returns' || w.classification === 'scrap' || w.isFactoryLinked === false && (w.classification === 'quarantine');
      nonUsableWhMap[whId] = {
        classification: w.classification,
        isNonUsable,
      };
    });

    // 1. Process Opening Balances directly from Item Variations
    items.forEach((item) => {
      if (item.isStocklessUtility) return;
      (item.variations || []).forEach((v) => {
        const openQty = Number(v.openingQtySmall || 0);
        if (openQty <= 0 || !v.openingWarehouse) return;

        const pId = item.code;
        const vCode = v.variantCode || `${pId}-${v.suffix}`;
        const targetWhObj = warehousesList.find((w) => matchWh(v.openingWarehouse, w)) || { id: v.openingWarehouse, code: v.openingWarehouse };
        const whId = targetWhObj.id || targetWhObj.code;

        const key = `${pId}_${vCode}`;
        if (!map[key]) {
          map[key] = { usableStock: 0, quarantineStock: 0, scrapStock: 0, totalStock: 0, byWarehouse: {} };
        }

        map[key].totalStock += openQty;
        map[key].byWarehouse[whId] = (map[key].byWarehouse[whId] || 0) + openQty;

        const whType = nonUsableWhMap[whId]?.classification;
        if (whType === 'returns') {
          map[key].quarantineStock += openQty;
        } else if (whType === 'scrap') {
          map[key].scrapStock += openQty;
        } else {
          map[key].usableStock += openQty;
        }
      });
    });

    // 2. Process inward GRNs & outward RTNs (strictly excluding opening balances)
    goodsReceiptsList.forEach((grn) => {
      if (grn.status === 'cancelled' || grn.status === 'rejected') return;
      if (grn.docType === 'opening_balance' || grn.id?.startsWith('OB-')) return;
      const isReturn = grn.docType === 'return' || grn.id?.startsWith('RTN');

      (grn.lines || []).forEach((line) => {
        const pId = line.itemId || (line.code ? line.code.split('-')[0] : '');
        const vCode = line.variantCode || line.code || pId;
        const targetWhObj = warehousesList.find((w) => matchWh(line.targetWarehouse, w)) || { id: line.targetWarehouse, code: line.targetWarehouse };
        const whId = targetWhObj.id || targetWhObj.code;
        const qty = Number(line.receivedSmallUnits || 0) * (isReturn ? -1 : 1);

        const key = `${pId}_${vCode}`;
        if (!map[key]) {
          map[key] = { usableStock: 0, quarantineStock: 0, scrapStock: 0, totalStock: 0, byWarehouse: {} };
        }

        map[key].totalStock += qty;
        map[key].byWarehouse[whId] = (map[key].byWarehouse[whId] || 0) + qty;

        const whType = nonUsableWhMap[whId]?.classification;
        if (whType === 'returns') {
          map[key].quarantineStock += qty;
        } else if (whType === 'scrap') {
          map[key].scrapStock += qty;
        } else {
          map[key].usableStock += qty;
        }
      });
    });

    // 2. Process stock transfers
    transfersList.forEach((trn) => {
      if (trn.status !== 'completed') return;

      const srcWhObj = warehousesList.find((w) => matchWh(trn.sourceWarehouse, w)) || { id: trn.sourceWarehouse, code: trn.sourceWarehouse };
      const tgtWhObj = warehousesList.find((w) => matchWh(trn.targetWarehouse, w)) || { id: trn.targetWarehouse, code: trn.targetWarehouse };
      const srcWhId = srcWhObj.id || srcWhObj.code;
      const tgtWhId = tgtWhObj.id || tgtWhObj.code;

      (trn.lines || []).forEach((line) => {
        const pId = line.itemId || (line.code ? line.code.split('-')[0] : '');
        const vCode = line.variantCode || line.code || pId;
        const qty = Number(line.qtySmallUnits || 0);

        const key = `${pId}_${vCode}`;
        if (!map[key]) {
          map[key] = { usableStock: 0, quarantineStock: 0, scrapStock: 0, totalStock: 0, byWarehouse: {} };
        }

        map[key].byWarehouse[srcWhId] = (map[key].byWarehouse[srcWhId] || 0) - qty;
        map[key].byWarehouse[tgtWhId] = (map[key].byWarehouse[tgtWhId] || 0) + qty;

        // Re-compute totals for source
        const srcType = nonUsableWhMap[srcWhId]?.classification;
        if (srcType === 'returns') map[key].quarantineStock -= qty;
        else if (srcType === 'scrap') map[key].scrapStock -= qty;
        else map[key].usableStock -= qty;

        // Re-compute totals for target
        const tgtType = nonUsableWhMap[tgtWhId]?.classification;
        if (tgtType === 'returns') map[key].quarantineStock += qty;
        else if (tgtType === 'scrap') map[key].scrapStock += qty;
        else map[key].usableStock += qty;
      });
    });

    return map;
  }, [items, warehousesList, goodsReceiptsList, transfersList]);

  const filteredItems = items.filter((item) => {
    const matchSearch =
      item.code?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.nameAr?.includes(searchTerm) ||
      item.nameEn?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.variations?.some(
        (v) =>
          v.variantCode?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          v.supplierName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          v.mergedSpecs?.includes(searchTerm)
      );

    if (statusFilter === 'all') return matchSearch;
    return matchSearch && (item.status || 'active') === statusFilter;
  });

  return (
    <div>
      {/* Category Spec Memory Suggestion Datalist */}
      <datalist id="category-spec-suggestions">
        {rememberedSpecLabels.map((lbl, idx) => (
          <option key={idx} value={lbl} />
        ))}
      </datalist>

      {/* Top Header Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2 mb-4">
        <FilterToggleButton
          isOpen={isFiltersOpen}
          onClick={() => setIsFiltersOpen((prev) => !prev)}
          activeCount={(searchTerm.trim() ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0)}
          isAr={isAr}
          size="md"
        />

        <div className="flex items-center gap-2">
          {/* Master Category Management (General Admin Only) */}
          {isGeneralAdmin && (
            <button
              type="button"
              onClick={() => {
                handleStartAddCategory();
                setShowCategoryModal(true);
              }}
              className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-2xs"
              title={isAr ? 'إدارة تصنيفات ومجموعات التكويد (للمسؤول العام فقط)' : 'Manage ERP Categories (Admin)'}
            >
              <FolderCog className="h-4 w-4 text-slate-600" />
              <span className="hidden md:inline">{isAr ? 'التصنيفات' : 'Categories'}</span>
            </button>
          )}

          {/* Dynamic Add Material Trigger */}
          {canCreate ? (
            <button
              onClick={handleOpenCreate}
              className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer shadow-xs"
              title={isAr ? 'تعريف وتكويد خامة جديدة' : 'Define and code a new material'}
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'إضافة خامة' : 'Add Material'}</span>
            </button>
          ) : (
            <div
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-xs text-slate-500 font-medium"
              title={isAr ? 'وضع القراءة فقط — لا توجد صلاحية إضافة' : 'Read-Only mode — no create permission'}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{isAr ? 'قراءة فقط' : 'Read-Only'}</span>
            </div>
          )}
        </div>
      </div>

      {isFiltersOpen && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-6 p-3 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 h-4 w-4" />
            <input
              type="text"
              placeholder={isAr ? 'بحث بالكود، الاسم، المورد، المواصفات...' : 'Search code, name, supplier, specs...'}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full ps-10 pe-4 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            title={isAr ? 'تصفية حسب حالة الخامة' : 'Filter by material status'}
            className="p-2 border border-slate-300 rounded-lg text-xs bg-white text-slate-700 font-medium"
          >
            <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
            <option value="active">{isAr ? 'نشطة' : 'Active'}</option>
            <option value="inactive">{isAr ? 'غير نشطة' : 'Inactive'}</option>
          </select>
        </div>
      )}

      {/* Master Items Hierarchical Grid */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-xs bg-white">
        <table className="w-full text-start border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 text-xs">
              <th className="p-3 text-start w-10"></th>
              <th className="p-3 text-start">{isAr ? 'الخامة' : 'Material'}</th>
              <th className="p-3 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
              <th className="p-3 text-start">{isAr ? 'الوحدات' : 'Units'}</th>
              <th className="p-3 text-start">{isAr ? 'التنوعات' : 'Variations'}</th>
              <th className="p-3 text-center">{isAr ? 'الرصيد المتاح' : 'Usable Stock'}</th>
              <th className="p-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
              <th className="p-3 text-center">{isAr ? 'إجراء' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-4">
                  <HairlineEmptyState
                    compact
                    isAr={isAr}
                    title={isAr ? 'لا توجد خامات' : 'No materials found'}
                  />
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const isExpanded = Boolean(expandedItems[item.code]);
                const catObj = categories.find((c) => Number(c.id) === Number(item.categoryId));
                const hasVariations = Array.isArray(item.variations) && item.variations.length > 0;

                // Register row actions for item right-click context menu
                const itemRowActions = [
                  ...(canEdit ? [
                    {
                      id: 'edit',
                      label: 'تعديل الخامة',
                      labelAr: 'تعديل الخامة',
                      labelEn: 'Edit Material',
                      icon: Edit3,
                      onClick: () => handleOpenEdit(item)
                    }
                  ] : []),
                  ...(hasVariations ? [
                    {
                      id: 'toggle_variations',
                      label: isExpanded ? 'طي التنوعات' : 'عرض التنوعات',
                      labelAr: isExpanded ? 'طي التنوعات' : 'عرض التنوعات',
                      labelEn: isExpanded ? 'Collapse Variations' : 'Expand Variations',
                      icon: Layers,
                      onClick: () => toggleItemExpand(item.code)
                    }
                  ] : []),
                  ...(canDelete ? [
                    {
                      id: 'delete',
                      label: 'حذف الخامة',
                      labelAr: 'حذف الخامة',
                      labelEn: 'Delete Material',
                      icon: Trash2,
                      variant: 'danger',
                      onClick: () => handleDeleteItem(item.code)
                    }
                  ] : [])
                ];
                registerRowActions(item.code, itemRowActions);

                return (
                  <React.Fragment key={item.code}>
                    {/* Master Parent Row */}
                    <tr
                      id={`item-row-${item.code}`}
                      data-comment-doc={item.code}
                      data-comment-number={item.code}
                      data-comment-label={isAr ? item.nameAr : item.nameEn}
                      data-comment-tab="items"
                      data-comment-module="master_data"
                      data-comment-type="table_row"
                      className={`transition ${isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'}`}
                    >
                      {/* Accordion Expand Chevron */}
                      <td className="p-3 text-center">
                        {hasVariations && (
                          <button
                            onClick={() => toggleItemExpand(item.code)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-200/60 transition cursor-pointer"
                            title={isAr ? 'عرض تنوعات الخامة والموردين' : 'Expand variations'}
                          >
                            {isExpanded ? <ChevronDown className="h-4 w-4 text-emerald-600" /> : <ChevronRight className="h-4 w-4 rtl:rotate-180" />}
                          </button>
                        )}
                      </td>

                      {/* First-Column Hierarchy: Material Name bold on top, CopyableCode & flags subtle below */}
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{isAr ? item.nameAr : item.nameEn}</div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <CopyableCode code={item.code} />
                          {item.flags?.map((f) => (
                            <span
                              key={f}
                              className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${
                                f === 'R' ? 'bg-red-50 text-red-700 border border-red-200' :
                                f === 'M' ? 'bg-blue-50 text-blue-700 border border-blue-200' :
                                f === 'F' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                                f === 'S' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                                'bg-purple-50 text-purple-700 border border-purple-200'
                              }`}
                            >
                              {f}
                            </span>
                          ))}
                          {item.shortName && (
                            <span className="text-[10px] text-slate-400">({item.shortName})</span>
                          )}
                          {item.nonDeductibleVatToCost && item.vatRate !== '0%' && (
                            <span
                              title={isAr ? 'ضريبة مدخلات غير قابلة للخصم — تُضاف للتكلفة عند تفعيل الضريبة في GRN' : 'Non-deductible input VAT capitalized into cost when VAT is checked on GRN'}
                              className="text-[10px] px-1.5 py-0.2 rounded font-mono font-bold bg-amber-50 text-amber-800 border border-amber-200"
                            >
                              VAT→Cost
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Category */}
                      <td className="p-3">
                        <span className="text-xs text-slate-600">
                          {isAr ? catObj?.nameAr : catObj?.nameEn}
                        </span>
                      </td>

                      {/* Units */}
                      <td className="p-3 text-xs text-slate-600">
                        <div><span className="text-slate-400">{isAr ? 'صغرى:' : 'Small:'}</span> <span className="font-semibold text-slate-800">{item.smallUnit}</span></div>
                        <div><span className="text-slate-400">{isAr ? 'كبرى:' : 'Large:'}</span> <span className="font-semibold text-slate-800">{item.largeUnitName}</span></div>
                      </td>

                      {/* Variations Count Badge */}
                      <td className="p-3">
                        {hasVariations ? (
                          <button
                            onClick={() => toggleItemExpand(item.code)}
                            title={isAr ? 'عرض التنوعات والموردين' : 'Show variations & vendors'}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold transition cursor-pointer"
                          >
                            <Layers className="h-3.5 w-3.5 text-emerald-600" />
                            <span>{item.variations.length} {isAr ? 'تنوع' : 'Vars'}</span>
                          </button>
                        ) : (
                          <span
                            title={isAr ? 'لا توجد تنوعات مضافة لهذه الخامة' : 'No variations added to this material'}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded text-xs font-medium"
                          >
                            <AlertCircle className="h-3 w-3" />
                            <span>{isAr ? 'بدون تنوع' : 'None'}</span>
                          </span>
                        )}
                      </td>

                      {/* Usable Stock Level (Calculated across all usable warehouses) */}
                      <td className="p-3 text-center">
                        {item.isStocklessUtility ? (
                          <span
                            title={isAr ? 'خامة خدمية متجددة بدون رصيد مخزني' : 'Stockless utility material'}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-50 text-cyan-900 border border-cyan-300"
                          >
                            <span>∞</span>
                            <span>{isAr ? 'خدمية' : 'Stockless'}</span>
                          </span>
                        ) : (() => {
                          const totalUsable = (item.variations || []).reduce((sum, v) => {
                            const key = `${item.code}_${v.variantCode || `${item.code}-${v.suffix}`}`;
                            return sum + (stockMetricsMap[key]?.usableStock || v.stock || 0);
                          }, 0);

                          const totalQuarantine = (item.variations || []).reduce((sum, v) => {
                            const key = `${item.code}_${v.variantCode || `${item.code}-${v.suffix}`}`;
                            return sum + (stockMetricsMap[key]?.quarantineStock || 0);
                          }, 0);

                          const totalScrap = (item.variations || []).reduce((sum, v) => {
                            const key = `${item.code}_${v.variantCode || `${item.code}-${v.suffix}`}`;
                            return sum + (stockMetricsMap[key]?.scrapStock || 0);
                          }, 0);

                          return (
                            <div>
                              <span className="font-mono font-extrabold text-slate-900 block text-xs">
                                {totalUsable.toLocaleString()} {item.smallUnit}
                              </span>
                              {(totalQuarantine > 0 || totalScrap > 0) && (
                                <div className="flex flex-wrap items-center justify-center gap-1 mt-1 text-[10px]">
                                  {totalQuarantine > 0 && (
                                    <span className="px-1.5 py-0.2 bg-amber-50 text-amber-800 border border-amber-200 rounded font-semibold" title={isAr ? 'في الحجر / المرتجعات (غير متاح)' : 'Quarantine'}>
                                      {totalQuarantine.toLocaleString()} {isAr ? 'حجر' : 'Quarantine'}
                                    </span>
                                  )}
                                  {totalScrap > 0 && (
                                    <span className="px-1.5 py-0.2 bg-rose-50 text-rose-800 border border-rose-200 rounded font-semibold" title={isAr ? 'هوالك ومخلفات (غير متاح)' : 'Scrap'}>
                                      {totalScrap.toLocaleString()} {isAr ? 'هوالك' : 'Scrap'}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Active / Inactive Status */}
                      <td className="p-3">
                        {item.status === 'inactive' || !hasVariations ? (
                          <span
                            title={isAr ? 'خامة موقوفة أو بدون تنوعات معتمدة' : 'Inactive or no approved variations'}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-300"
                          >
                            <Ban className="h-3 w-3 text-slate-400" />
                            {isAr ? 'غير نشط' : 'Inactive'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-300">
                            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                            {isAr ? 'نشط' : 'Active'}
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {/* Quick Row Comment Button */}
                          <RowCommentButton
                            docId={item.code}
                            docNumber={item.code}
                            tab="items"
                            module="master_data"
                          />
                          <RowActionMenu
                            isAr={isAr}
                            items={[
                              {
                                key: 'edit',
                                label: isAr ? 'تعديل الخامة' : 'Edit Material',
                                icon: Edit3,
                                tone: 'success',
                                hidden: !canEdit,
                                onClick: () => handleOpenEdit(item),
                              },
                              {
                                key: 'delete',
                                label: isAr ? 'حذف الخامة' : 'Delete Material',
                                icon: Trash2,
                                tone: 'danger',
                                dividerBefore: true,
                                hidden: !canDelete,
                                onClick: () => handleDeleteItem(item.code),
                              },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>

                    {/* Expandable Nested Variations Sub-Grid */}
                    {isExpanded && hasVariations && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={8} className="p-3 ps-12 pe-6">
                          <div className="bg-white border border-emerald-200 rounded-xl p-3 shadow-2xs space-y-2">
                            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                              <span
                                className="text-xs font-bold text-emerald-900 flex items-center gap-1.5"
                                title={isAr ? `تنوعات وموردي الخامة (${item.nameAr})` : `Approved Variations for (${item.nameEn})`}
                              >
                                <Boxes className="h-4 w-4 text-emerald-600" />
                                <span>{isAr ? 'التنوعات المعتمدة' : 'Variations'}</span>
                              </span>
                              <CopyableCode code={item.code} prefix="SKU:" />
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                              {item.variations.map((v, idx) => {
                                const vCode = v.variantCode || `${item.code}-${v.suffix}`;
                                const vKey = `${item.code}_${vCode}`;
                                const vStockData = stockMetricsMap[vKey] || { usableStock: v.stock || 0, quarantineStock: 0, scrapStock: 0, byWarehouse: {} };

                                return (
                                  <div key={idx} className="p-3 bg-slate-50/70 border border-slate-200 rounded-xl text-xs space-y-2">
                                    <div className="flex justify-between items-start">
                                      <div className="flex items-center gap-2">
                                        {/* Optional Variant Image Thumbnail */}
                                        {v.imageFile ? (
                                          <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center p-0.5 overflow-hidden shrink-0">
                                            <img
                                              src={v.imageFile}
                                              alt={vCode}
                                              onClick={() => setImagePreviewModal({
                                                url: v.imageFile,
                                                title: `${isAr ? item.nameAr : item.nameEn} - (${v.suffix})`,
                                                subtitle: vCode
                                              })}
                                              className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                              title={isAr ? 'معاينة الصورة' : 'Preview image'}
                                            />
                                          </div>
                                        ) : (
                                          <div className="w-11 h-11 rounded-xl bg-slate-200/70 border border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                                            <Package className="h-5 w-5" />
                                          </div>
                                        )}
                                        <div>
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="font-bold text-slate-900 text-xs">
                                              {isAr ? `تنوع (${v.suffix})` : `Variant (${v.suffix})`}
                                            </span>
                                            <VariantIdentifierChip variant={v} size="sm" />
                                          </div>
                                          <div className="mt-0.5">
                                            <CopyableCode code={vCode} />
                                          </div>
                                          <div className="mt-1">
                                            {v.supplierId === 'IN_HOUSE' || v.supplierName === 'إنتاج داخلي' || v.supplierName === 'In-House Production' ? (
                                              <span
                                                title={isAr ? 'إنتاج أو تشغيل داخلي' : 'In-House Production'}
                                                className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[10px]"
                                              >
                                                <Factory className="h-3 w-3 text-amber-600" />
                                                <span>{isAr ? 'إنتاج داخلي' : 'In-House'}</span>
                                              </span>
                                            ) : (
                                              <div className="text-[11px] text-slate-600 font-semibold flex items-center gap-1">
                                                <Building2 className="h-3 w-3 text-slate-400" />
                                                <span>{v.supplierName || suppliersList.find((s) => s.id === v.supplierId)?.name || '—'}</span>
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      <div className="text-end">
                                        <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 block">
                                          1 {v.largeUnitName || item.largeUnitName} = {v.packagingRatio} {v.smallUnit || item.smallUnit}
                                        </span>
                                        <span className="text-[11px] font-mono font-extrabold text-slate-900 block mt-1">
                                          {isAr ? 'المتاح:' : 'Usable:'} {vStockData.usableStock.toLocaleString()} {v.smallUnit || item.smallUnit}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Warehouse Breakdown for this Variant */}
                                    <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-200/60">
                                      {warehousesList.map((wh) => {
                                        const whId = wh.id || wh.code;
                                        const qty = vStockData.byWarehouse[whId] || 0;
                                        if (qty === 0) return null;

                                        const isNonUsable = wh.classification === 'returns' || wh.classification === 'scrap';

                                        return (
                                          <span
                                            key={whId}
                                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                                              isNonUsable
                                                ? (wh.classification === 'returns' ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-rose-50 text-rose-900 border-rose-300')
                                                : 'bg-white text-slate-800 border-slate-200 shadow-2xs'
                                            }`}
                                          >
                                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: wh.color || '#0d6cba' }} />
                                            <span>{wh.code || wh.nameAr}:</span>
                                            <b>{qty.toLocaleString()}</b>
                                          </span>
                                        );
                                      })}
                                    </div>

                                    <div className="text-[11px] text-slate-600 bg-white p-2 rounded-lg border border-slate-200">
                                      <span className="text-slate-400 font-medium block mb-0.5">{isAr ? 'المواصفات الفنية:' : 'Specs:'}</span>
                                      <span>{v.mergedSpecs || <span className="text-slate-400 italic">—</span>}</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* 2-Step Wizard Modal */}
      {showModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            {/* Sticky Modal Header & Step Indicator */}
            <div className="sticky -top-6 -mt-6 pt-6 bg-white z-30 flex flex-wrap items-center justify-between gap-3 pb-3 mb-5 border-b border-slate-100">
              <div
                title={
                  modalStep === 1
                    ? (isAr ? 'الخطوة ١: البيانات الأساسية، وحدات القياس، والمواصفات الفنية المعتمدة' : 'Step 1: Master Catalog, Units & Technical Specs')
                    : (isAr ? 'الخطوة ٢: تخصيص تنوعات الخامة، الموردين، ومعدل التعبئة (الشدة)' : 'Step 2: Assign Variations, Vendors & Packaging Ratios')
                }
              >
                <h3 className="text-lg font-bold text-slate-900">
                  {editingItemCode
                    ? (isAr ? 'تعديل الخامة' : 'Edit Material')
                    : (isAr ? 'إضافة خامة' : 'Add Material')
                  }
                </h3>
                <div className="mt-0.5">
                  <CopyableCode
                    code={editingItemCode || `${getPrefix()}-${getNextNumber(selectedCatId)}`}
                    className="text-xs"
                  />
                </div>
              </div>

              {/* Step Navigation Pill & Quick-Close X Button */}
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setModalStep(1)}
                    title={isAr ? 'الخطوة ١: البيانات الأساسية، وحدات القياس، والمواصفات الفنية المعتمدة' : 'Step 1: Master Catalog, Units & Technical Specs'}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      modalStep === 1 ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? '١- المواصفات' : '1- Specs'}
                  </button>
                  <button
                    type="button"
                    onClick={handleProceedToStep2}
                    title={isAr ? 'الخطوة ٢: تخصيص تنوعات الخامة، الموردين، ومعدل التعبئة (الشدة)' : 'Step 2: Assign Variations, Vendors & Packaging Ratios'}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      modalStep === 2 ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? '٢- التنوعات' : '2- Variations'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                  title={isAr ? 'إغلاق' : 'Close'}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* STEP 1: Master Definition, Units & Master Specs */}
            {modalStep === 1 && (
              <form onSubmit={handleProceedToStep2} className="space-y-5">
                {/* 1. Category & Usage Scope */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '١- التصنيف والاستخدام' : '1. Category & Scope'}</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        title={isAr ? 'التصنيف الرئيسي (مجموعات التكويد)' : 'Master Category (Coding Series)'}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        {isAr ? 'التصنيف *' : 'Category *'}
                      </label>
                      <select
                        value={selectedCatId}
                        onChange={(e) => setSelectedCatId(Number(e.target.value))}
                        className="w-full p-2.5 border border-slate-300 rounded-lg text-xs bg-white font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {isAr ? c.nameAr : c.nameEn} ({c.base})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        title={isAr ? 'طريقة الاستخدام في المصنع' : 'Usage Scope in Operations'}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        {isAr ? 'الاستخدام *' : 'Usage *'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        <label
                          title={isAr ? 'مباشر — يُستخدم مباشرة في التجميع النهائي' : 'Final — used directly in final assembly'}
                          className={`flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition select-none ${flags.F ? 'bg-emerald-50 border-emerald-400 font-bold text-emerald-900 shadow-2xs' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                        >
                          <input type="checkbox" checked={flags.F} onChange={() => handleFlagToggle('F')} className="accent-emerald-600" />
                          <span>{isAr ? 'F: مباشر' : 'F: Final'}</span>
                        </label>

                        <label
                          title={isAr ? 'تصنيع داخلي — نصف مصنّع' : 'Made — manufactured in-house'}
                          className={`flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition select-none ${flags.M ? 'bg-blue-50 border-blue-400 font-bold text-blue-900 shadow-2xs' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                        >
                          <input type="checkbox" checked={flags.M} onChange={() => handleFlagToggle('M')} className="accent-blue-600" />
                          <span>{isAr ? 'M: تصنيع' : 'M: Made'}</span>
                        </label>

                        <label
                          title={isAr ? 'خامة أولية — مدخل في معادلات التصنيع' : 'Raw — recipe/BOM input material'}
                          className={`flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition select-none ${flags.R ? 'bg-red-50 border-red-400 font-bold text-red-900 shadow-2xs' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                        >
                          <input type="checkbox" checked={flags.R} onChange={() => handleFlagToggle('R')} className="accent-red-600" />
                          <span>{isAr ? 'R: خامة' : 'R: Raw'}</span>
                        </label>

                        <label
                          title={isAr ? 'مستهلكات أو قطع غيار غير تصنيعية' : 'Non-production / consumables / spare parts'}
                          className={`flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition select-none ${flags.X ? 'bg-purple-50 border-purple-400 font-bold text-purple-900 shadow-2xs' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                        >
                          <input type="checkbox" checked={flags.X} onChange={() => handleFlagToggle('X')} className="accent-purple-600" />
                          <span>{isAr ? 'X: غير تصنيعي' : 'X: Non-Prod'}</span>
                        </label>

                        <label
                          title={isAr ? 'خامات استراتيجية احتياطية تُسلم للموردين للتصنيع لدى الغير (مثل البريفورم) — مستبعدة من وصفات الإنتاج' : 'Strategic reserve / supplier-bound tolling material (excluded from internal BOMs & Work Orders)'}
                          className={`col-span-2 flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition select-none ${flags.S ? 'bg-indigo-50 border-indigo-400 font-bold text-indigo-900 shadow-2xs' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(flags.S)}
                            onChange={() => {
                              const nextS = !flags.S;
                              handleFlagToggle('S');
                              if (nextS && categories.some((c) => Number(c.id) === 10)) {
                                setSelectedCatId(10);
                              }
                            }}
                            className="accent-indigo-600"
                          />
                          <span>{isAr ? 'S: استراتيجي (تصنيع لدى الغير — مستبعد من الإنتاج)' : 'S: Strategic / Tolling (Excluded from internal BOMs)'}</span>
                        </label>
                      </div>

                      <label
                        className={`mt-2 flex items-center justify-between p-2 rounded-xl border transition cursor-pointer select-none ${formData.isStocklessUtility ? 'bg-cyan-50 border-cyan-400 text-cyan-950 font-bold shadow-2xs' : 'bg-slate-50/70 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
                        title={isAr ? 'تُستخدم في معادلات الـ BOM كمدخل (R) بدون فحص أرصدة المستودعات أو تقييم FIFO' : 'Used as component (R) without warehouse stock validation or FIFO cost'}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(formData.isStocklessUtility)}
                            onChange={(e) => setFormData({ ...formData, isStocklessUtility: e.target.checked })}
                            className="accent-cyan-600 h-4 w-4 rounded"
                          />
                          <span className="text-xs">
                            {isAr ? 'خدمية بدون رصيد' : 'Stockless Utility'}
                          </span>
                        </div>
                        <span className="font-mono text-xs font-extrabold text-cyan-700 bg-white px-2 py-0.5 rounded border border-cyan-200">
                          ∞ Stockless
                        </span>
                      </label>

                      {/* 1. Skip Ordinary Stock Transfer Checkbox & Source Warehouse */}
                      <div className={`mt-2 p-2.5 rounded-xl border transition ${formData.skipOrdinaryStockTransfer ? 'bg-amber-50 border-amber-300' : 'bg-slate-50/70 border-slate-200'}`}>
                        <label
                          className="flex items-center justify-between cursor-pointer select-none"
                          title={isAr ? 'يتم استبعاد الصنف من أذون التحويل العادية، وتصنيعه وضخه مباشرة عبر خطوط الأنابيب' : 'Excludes item from casual transfers and handles via liquid tanks'}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={Boolean(formData.skipOrdinaryStockTransfer)}
                              onChange={(e) => setFormData({ ...formData, skipOrdinaryStockTransfer: e.target.checked })}
                              className="accent-amber-600 h-4 w-4 rounded"
                            />
                            <span className="text-xs font-bold text-slate-800">
                              {isAr ? 'ضخ عبر تانكات' : 'Piped / Bulk'}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] font-bold text-amber-800 bg-white px-2 py-0.5 rounded border border-amber-200">
                            Piped
                          </span>
                        </label>

                        {formData.skipOrdinaryStockTransfer && (
                          <div className="mt-2 pt-2 border-t border-amber-200 flex items-center gap-2">
                            <span
                              title={isAr ? 'مخزن سحب الخامات (المصدر)' : 'Raw Materials Source Warehouse'}
                              className="text-[11px] font-bold text-amber-950 shrink-0"
                            >
                              {isAr ? 'مخزن المصدر *' : 'Source WH *'}
                            </span>
                            <select
                              value={formData.rawMaterialSourceWh}
                              onChange={(e) => setFormData({ ...formData, rawMaterialSourceWh: e.target.value })}
                              className="w-full p-1.5 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-900 focus:ring-2 focus:ring-amber-500"
                              required={formData.skipOrdinaryStockTransfer}
                            >
                              <option value="">{isAr ? 'اختر المخزن...' : 'Select WH...'}</option>
                              {warehousesList.map((w) => (
                                <option key={w.id || w.code} value={w.id || w.code}>
                                  {w.code ? `${w.code} - ` : ''}{isAr ? w.nameAr : w.nameEn || w.nameAr}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {/* 2. Needs QA Checkbox */}
                      <label
                        className={`mt-2 flex items-center justify-between p-2 rounded-xl border transition cursor-pointer select-none ${formData.needsQA ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-bold shadow-2xs' : 'bg-slate-50/70 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
                        title={isAr ? 'يلزم تسجيل واعتماد نتائج التحليل الكيميائي/الفيزيائي قبل السماح بضخ التانك لصالة الإنتاج' : 'Mandatory lab verification before pump release'}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(formData.needsQA)}
                            onChange={(e) => setFormData({ ...formData, needsQA: e.target.checked })}
                            className="accent-indigo-600 h-4 w-4 rounded"
                          />
                          <span className="text-xs">
                            {isAr ? 'فحص جودة' : 'Requires QA'}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] font-extrabold text-indigo-700 bg-white px-2 py-0.5 rounded border border-indigo-200">
                          QA
                        </span>
                      </label>
                    </div>
                  </div>

                  {flags.S && (
                    <div className="mt-3 p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/60 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-extrabold text-indigo-950">
                            {isAr ? 'الخامات القابلة للاستخدام المرتبطة (بعد التصنيع لدى المورد)' : 'Linked Usable Materials (Post-Tolling Output)'}
                          </h4>
                          <p className="text-[11px] text-indigo-700/90">
                            {isAr
                              ? 'اختر الخامات بالاسم الفعلي التي يقوم المورد بتصنيعها من هذه الخامة الاستراتيجية (مثال: بريفورم ← زجاجة 500 مل).'
                              : 'Select by material name the usable materials suppliers convert this strategic input into.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLinkedUsableMaterials((prev) => [
                              ...prev,
                              {
                                targetItemCode: '',
                                targetVariantCode: '',
                                targetNameAr: '',
                                targetNameEn: '',
                                conversionRatio: 1,
                                defaultAllowedScrapPct: '',
                                notes: '',
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer shrink-0"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isAr ? 'ربط خامة' : 'Link Material'}</span>
                        </button>
                      </div>

                      {linkedUsableMaterials.length === 0 ? (
                        <p className="text-[11px] text-indigo-700/80 italic">
                          {isAr ? 'لم يتم ربط خامات بعد — اضغط «ربط خامة» للاختيار.' : 'No usable materials linked yet — click "Link Material" to add.'}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {linkedUsableMaterials.map((lk, idx) => (
                            <div key={idx} className="grid grid-cols-12 gap-2.5 items-end p-2.5 rounded-xl bg-white border border-indigo-200/80">
                              <div className="col-span-12 sm:col-span-7">
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  {isAr ? 'الخامة القابلة للاستخدام (بالاسم)' : 'Usable Material (by Name)'}
                                </label>
                                <SearchableSelect
                                  isAr={isAr}
                                  allowWrap
                                  value={lk.targetVariantCode || ''}
                                  options={usableMaterialOptions}
                                  placeholder={isAr ? 'ابحث باسم الخامة...' : 'Search by material name...'}
                                  onChange={(val) => {
                                    const picked = usableMaterialOptions.find((o) => o.value === val);
                                    setLinkedUsableMaterials((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              targetVariantCode: val || '',
                                              targetItemCode: picked?.itemCode || '',
                                              targetNameAr: picked?.nameAr || '',
                                              targetNameEn: picked?.nameEn || '',
                                            }
                                          : row
                                      )
                                    );
                                  }}
                                />
                              </div>

                              <div className="col-span-5 sm:col-span-2">
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  {isAr ? 'معامل التحويل' : 'Ratio'}
                                </label>
                                <input
                                  type="number"
                                  min="0.0001"
                                  step="any"
                                  placeholder="1"
                                  value={lk.conversionRatio === '' ? '' : lk.conversionRatio}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setLinkedUsableMaterials((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, conversionRatio: raw === '' ? '' : Number(raw) } : row))
                                    );
                                  }}
                                  className="w-full p-2 border border-slate-300 rounded-lg bg-white text-center font-mono text-xs font-bold"
                                />
                              </div>

                              <div className="col-span-5 sm:col-span-2">
                                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                                  {isAr ? 'نسبة سماح %' : 'Allowed Scrap %'}
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.1"
                                  placeholder="0"
                                  value={lk.defaultAllowedScrapPct === '' ? '' : lk.defaultAllowedScrapPct}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setLinkedUsableMaterials((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? { ...row, defaultAllowedScrapPct: raw === '' ? '' : Number(raw) } : row
                                      )
                                    );
                                  }}
                                  className="w-full p-2 border border-slate-300 rounded-lg bg-white text-center font-mono text-xs font-bold"
                                />
                              </div>

                              <div className="col-span-2 sm:col-span-1 flex justify-center pb-0.5">
                                <button
                                  type="button"
                                  onClick={() => setLinkedUsableMaterials((prev) => prev.filter((_, i) => i !== idx))}
                                  className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title={isAr ? 'حذف' : 'Remove'}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Nomenclature & Master Names */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٢- التسمية' : '2. Names'}</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'الاسم عربي *' : 'Arabic Name *'}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={isAr ? 'مثال: زجاجة 1 لتر' : 'e.g. 1L HDPE Bottle'}
                        value={formData.nameAr}
                        onChange={(e) => setFormData({ ...formData, nameAr: e.target.value })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'الاسم إنجليزي' : 'English Name'}
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 1L HDPE Bottle"
                        value={formData.nameEn}
                        onChange={(e) => setFormData({ ...formData, nameEn: e.target.value })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'الاسم المختصر' : 'Short Name'}
                      </label>
                      <input
                        type="text"
                        placeholder={isAr ? 'مثال: زجاجة 1 لتر' : 'e.g. 1L Bottle'}
                        value={formData.shortName}
                        onChange={(e) => setFormData({ ...formData, shortName: e.target.value })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Units of Measure */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Scale className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٣- وحدات القياس' : '3. Units'}</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <label
                        title={isAr ? 'وحدة الخصم والمعادلات الافتراضية' : 'Default deduction & recipe unit'}
                        className="block text-xs font-bold text-slate-800"
                      >
                        {isAr ? 'الوحدة الصغرى *' : 'Small Unit *'}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={isAr ? 'عبوة / كجم / لتر' : 'Piece / Kg / Liter'}
                        value={formData.smallUnit}
                        onChange={(e) => handleParentSmallUnitChange(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                      />
                    </div>

                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <label
                        title={isAr ? 'وحدة التوريد والتعبئة الافتراضية' : 'Default purchasing & packaging unit'}
                        className="block text-xs font-bold text-slate-800"
                      >
                        {isAr ? 'الوحدة الكبرى *' : 'Large Unit *'}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={isAr ? 'كرتونة / شيكارة / برميل' : 'Carton / Bag / Drum'}
                        value={formData.largeUnitName}
                        onChange={(e) => handleParentLargeUnitChange(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                      />
                    </div>

                    {/* Fraction Acceptance Toggle */}
                    <div className="sm:col-span-2 p-3 bg-white border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                      <div
                        className="flex items-center gap-2"
                        title={
                          formData.allowFractions
                            ? (isAr
                                ? 'الخامة تقبل مقادير عشرية في الصرف والجرد والتحويل (سوائل، أوزان، أطوال كاللتر والكجم).'
                                : 'Material allows decimal quantities (liquids, weights, lengths such as Liters and Kg).')
                            : (isAr
                                ? 'الخامة غير قابلة للتجزئة وتُقيد كأعداد صحيحة فقط (عبوات، كراتين، أغطية، قطع، زجاجات).'
                                : 'Material is indivisible and strictly restricted to whole integer numbers (bottles, cartons, caps).')
                        }
                      >
                        <span className="text-xs font-bold text-slate-800">
                          {isAr ? 'الكسور العشرية' : 'Fractional Decimals'}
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
                  </div>
                </div>

                {/* 4. Taxes & Reorder */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Receipt className="h-4 w-4 text-emerald-600" />
                    <span>{isAr ? '٤- الضرائب وحد الطلب' : '4. Taxes & Reorder'}</span>
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label title="VAT" className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'قيمة مضافة' : 'VAT Rate'}
                      </label>
                      <select
                        value={formData.vatRate}
                        onChange={(e) => setFormData({ ...formData, vatRate: e.target.value })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                      >
                        <option value="14%">{isAr ? '14% (خاضع)' : '14% (Taxable)'}</option>
                        <option value="0%">{isAr ? '0% (معفى)' : '0% (Exempt)'}</option>
                      </select>
                    </div>

                    <div>
                      <label title="WHT" className="block text-xs font-semibold text-slate-700 mb-1">
                        {isAr ? 'خصم وإضافة' : 'WHT Rate'}
                      </label>
                      <select
                        value={formData.whtRate}
                        onChange={(e) => setFormData({ ...formData, whtRate: e.target.value })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                      >
                        <option value="1%">{isAr ? '1% (سلع)' : '1% (Goods)'}</option>
                        <option value="3%">{isAr ? '3% (خدمات)' : '3% (Services)'}</option>
                      </select>
                    </div>

                    <div>
                      <label
                        title={isAr ? 'حد إعادة الطلب للتنبيه المخزني' : 'Inventory reorder alert threshold'}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        {isAr ? 'حد الطلب' : 'Reorder Level'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        placeholder={isAr ? 'مثال: 5000' : 'e.g. 5000'}
                        value={formData.reorderLevel}
                        onChange={(e) => setFormData({ ...formData, reorderLevel: Number(e.target.value) })}
                        className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-mono"
                      />
                      <a
                        href="#stock?module=materials&subTab=thresholds"
                        title={isAr ? 'تعديل جماعي لكل المستويات (مراقبة / طلب / حرج)' : 'Batch edit all levels (Watch / Reorder / Critical)'}
                        className="inline-block mt-1 text-[10px] font-bold text-brand-600 hover:underline"
                      >
                        {isAr ? 'تعديل المستويات ←' : 'Edit Levels →'}
                      </a>
                    </div>
                  </div>

                  {formData.vatRate !== '0%' && (
                    <label
                      className={`mt-2 flex items-center justify-between gap-2 p-2.5 rounded-xl border transition cursor-pointer select-none ${
                        formData.nonDeductibleVatToCost
                          ? 'bg-amber-50 border-amber-400 text-amber-950 font-bold shadow-2xs'
                          : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(formData.nonDeductibleVatToCost)}
                          onChange={(e) => setFormData({ ...formData, nonDeductibleVatToCost: e.target.checked })}
                          className="accent-amber-600 h-4 w-4 rounded mt-0.5 shrink-0"
                        />
                        <div className="text-xs leading-snug">
                          <div>
                            {isAr
                              ? 'ضريبة مدخلات غير قابلة للخصم — تُضاف للتكلفة (سلع معفاة كالأرز والطحينة)'
                              : 'Non-Deductible Input VAT → Add to Cost (dedicated to VAT-exempt FGs)'}
                          </div>
                          <div className="text-[10px] font-medium text-slate-500 mt-0.5">
                            {isAr
                              ? 'عند تفعيل خيار الضريبة (VAT) في إذن الاستلام (GRN)، تُرسمل الـ 14% ضمن تكلفة الصنف (1020201) بدلاً من حـ/ 1020404.'
                              : 'Only when the VAT checkbox is checked on GRN, 14% VAT is capitalized into item cost (1020201) instead of 1020404.'}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[10px] font-extrabold text-amber-800 bg-white px-2 py-0.5 rounded border border-amber-200 shrink-0">
                        VAT→Cost
                      </span>
                    </label>
                  )}
                </div>

                {/* 5. Master Technical Specs Defined in Step 1 */}
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <div className="flex justify-between items-center">
                    <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                      <SlidersHorizontal className="h-4 w-4 text-emerald-600" />
                      <span>{isAr ? '٥- المواصفات الفنية' : '5. Specifications'}</span>
                    </h4>
                    <button
                      type="button"
                      onClick={handleAddMasterSpec}
                      className="flex items-center gap-1 text-xs text-emerald-700 hover:text-emerald-800 font-semibold cursor-pointer"
                    >
                      <PlusCircle className="h-3.5 w-3.5" />
                      <span>{isAr ? 'إضافة مواصفة' : 'Add Spec'}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {masterSpecs.map((spec, index) => (
                      <div key={index} className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-xl">
                        <div className="flex-1">
                          <input
                            type="text"
                            list="category-spec-suggestions"
                            placeholder={isAr ? 'اسم المواصفة' : 'Spec Label'}
                            value={spec.label}
                            onChange={(e) => handleMasterSpecChange(index, 'label', e.target.value)}
                            className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                          />
                        </div>

                        <div className="flex-1">
                          <input
                            type="text"
                            placeholder={isAr ? 'القيمة' : 'Value'}
                            value={spec.value}
                            onChange={(e) => handleMasterSpecChange(index, 'value', e.target.value)}
                            className="w-full p-2 border border-slate-300 rounded-lg text-xs bg-white font-medium"
                          />
                        </div>

                        {masterSpecs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMasterSpec(index)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                            title={isAr ? 'حذف المواصفة' : 'Delete Spec'}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Step 1 Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="px-4 py-2 border border-slate-300 rounded-lg text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>

                  <div className="flex items-center gap-2">
                    {/* Direct Save as Inactive (Skip Step 2) */}
                    <button
                      type="button"
                      onClick={handleSaveAsInactive}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-sm font-semibold cursor-pointer border border-slate-300"
                      title={isAr ? 'حفظ البيانات الأساسية بدون تنوعات كخامة غير نشطة' : 'Save as Inactive without variations'}
                    >
                      {isAr ? 'حفظ كموقوف' : 'Save Inactive'}
                    </button>

                    {/* Proceed to Step 2 */}
                    <button
                      type="submit"
                      title={isAr ? 'متابعة لتخصيص التنوعات والموردين (الخطوة ٢)' : 'Proceed to assign variations & suppliers (Step 2)'}
                      className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold cursor-pointer shadow-xs flex items-center gap-1.5"
                    >
                      <span>{isAr ? 'التالي: التنوعات' : 'Next: Variations'}</span>
                      <ChevronLeft className={`h-4 w-4 ${isAr ? '' : 'rotate-180'}`} />
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* STEP 2: Variations, Packaging Ratio (الشدة) & Suppliers */}
            {modalStep === 2 && (
              <form onSubmit={handleSaveItem} className="space-y-5">
                {/* Summary Banner of Parent Material */}
                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-emerald-950 block text-sm">{formData.nameAr}</span>
                    <div className="flex items-center gap-2 flex-wrap mt-0.5">
                      <span className="text-slate-500">{formData.nameEn || formData.nameAr}</span>
                      <CopyableCode code={activeItemCode || editingItemCode} prefix="SKU:" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      title={isAr ? 'الوحدات الصغرى / الكبرى' : 'Small / Large units'}
                      className="text-emerald-900 bg-white px-2.5 py-1 rounded-md border border-emerald-200 font-semibold"
                    >
                      {formData.smallUnit} / {formData.largeUnitName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModalStep(1)}
                      className="px-2.5 py-1 text-emerald-700 hover:bg-emerald-100 rounded-md font-bold transition cursor-pointer"
                    >
                      {isAr ? 'تعديل الأساسيات' : 'Edit Master'}
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <div>
                      <h4
                        className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5"
                        title={
                          isAr
                            ? 'تم استيراد المواصفات الفنية تلقائياً من الخطوة ١. يمكنك تخصيص مورد ومعدل شدة لكل تنوع.'
                            : 'Specs inherited from Step 1. Assign suppliers and packaging ratios.'
                        }
                      >
                        <Boxes className="h-4 w-4 text-emerald-600" />
                        <span>{isAr ? 'التنوعات والموردون' : 'Variations & Vendors'}</span>
                      </h4>
                    </div>

                    <button
                      type="button"
                      onClick={handleAddVariation}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold cursor-pointer transition shadow-2xs"
                    >
                      <PlusCircle className="h-4 w-4 text-emerald-600" />
                      <span>{isAr ? 'إضافة تنوع' : 'Add Variation'}</span>
                    </button>
                  </div>

                  {variations.length === 0 ? (
                    <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span>{isAr ? 'لا توجد تنوعات — ستُحفظ غير نشطة.' : 'No variations — saved as Inactive.'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddVariation}
                        className="px-3 py-1 bg-amber-600 text-white rounded-md font-bold text-[11px]"
                      >
                        {isAr ? 'إضافة تنوع' : 'Add Variation'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {variations.map((variant, vIdx) => {
                        const parentCode = activeItemCode || editingItemCode || `${getPrefix()}-${getNextNumber(selectedCatId)}`;
                        const variantCode = `${parentCode}-${variant.suffix}`;

                        return (
                          <div key={vIdx} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3 relative shadow-2xs">
                            {/* Variation Header */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-bold text-emerald-900">
                                      {isAr ? `تنوع (${variant.suffix})` : `Variation (${variant.suffix})`}
                                    </span>
                                    {/* Live Identifier Badge */}
                                    <VariantIdentifierChip variant={variant} size="sm" />
                                  </div>
                                  <CopyableCode code={variantCode} />
                                </div>

                                {/* Color Picker Dropdown */}
                                <div className="relative">
                                  <button
                                    type="button"
                                    onClick={() => setActiveColorPickerIndex(activeColorPickerIndex === vIdx ? null : vIdx)}
                                    className="flex items-center gap-1.5 px-2 py-0.5 bg-white border border-slate-300 rounded-md text-[11px] font-bold text-slate-700 hover:bg-slate-50 shadow-2xs cursor-pointer"
                                    title={isAr ? 'تخصيص لون التمييز البصري' : 'Customize Variant Color'}
                                  >
                                    <span
                                      className="w-3 h-3 rounded-full border border-black/15 shrink-0 shadow-2xs"
                                      style={{ backgroundColor: variant.colorCode || DEFAULT_VARIANT_COLOR }}
                                    />
                                    <span>{isAr ? 'اللون' : 'Color'}</span>
                                  </button>

                                  {activeColorPickerIndex === vIdx && (
                                    <div className="absolute z-30 mt-1 start-0 p-2.5 bg-white border border-slate-200 rounded-xl shadow-xl w-64 space-y-2 animate-in fade-in duration-100">
                                      <div className="text-[11px] font-bold text-slate-800 border-b border-slate-100 pb-1 flex items-center justify-between">
                                        <span>{isAr ? 'لون التمييز' : 'Variant Color'}</span>
                                        <button
                                          type="button"
                                          onClick={() => setActiveColorPickerIndex(null)}
                                          className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      </div>

                                      <div className="grid grid-cols-4 gap-1.5">
                                        {VARIANT_PALETTE.map((p) => {
                                          const isSelected = (variant.colorCode || DEFAULT_VARIANT_COLOR).toLowerCase() === p.color.toLowerCase();
                                          return (
                                            <button
                                              key={p.id}
                                              type="button"
                                              onClick={() => {
                                                handleVariationChange(vIdx, 'colorCode', p.color);
                                                setActiveColorPickerIndex(null);
                                              }}
                                              className={`p-1 rounded-lg border flex flex-col items-center gap-1 transition cursor-pointer ${
                                                isSelected ? 'ring-2 ring-indigo-500 border-indigo-400 bg-slate-50' : 'border-slate-200 hover:bg-slate-100'
                                              }`}
                                              title={isAr ? p.labelAr : p.labelEn}
                                            >
                                              <span className="w-5 h-5 rounded-full border border-black/10 shadow-2xs" style={{ backgroundColor: p.color }} />
                                              <span className="text-[10px] font-bold text-slate-600 truncate max-w-full">
                                                {isAr ? p.labelAr.split(' ')[0] : p.labelEn.split(' ')[0]}
                                              </span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                {variations.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveVariation(vIdx)}
                                    className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition cursor-pointer"
                                    title={isAr ? 'حذف هذا التنوع' : 'Remove Variation'}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Variation Fields: Supplier, Packaging Ratio, Units */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center text-xs">
                              {/* Designated Supplier / In-House Searchable Select */}
                              <div className="sm:col-span-5">
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {isAr ? (flags.M ? 'المصدر / المورد *' : 'المورد *') : (flags.M ? 'Source *' : 'Supplier *')}
                                </label>
                                <SearchableSelect
                                  value={variant.supplierId}
                                  onChange={(val) => handleVariationChange(vIdx, 'supplierId', val)}
                                  options={[
                                    ...(flags.M
                                      ? [
                                          {
                                            value: 'IN_HOUSE',
                                            label: isAr ? 'إنتاج داخلي' : 'In-House Production',
                                            sublabel: 'IN-HOUSE',
                                          },
                                        ]
                                      : []),
                                    ...suppliersList.map((sup) => ({
                                      value: sup.id,
                                      label: sup.name,
                                      sublabel: sup.id,
                                    })),
                                  ]}
                                  placeholder={isAr ? 'اختر المورد...' : 'Select supplier...'}
                                  isAr={isAr}
                                  required
                                />
                              </div>

                              {/* Packaging Conversion Factor (الشدة) */}
                              <div className="sm:col-span-3">
                                <label
                                  title={isAr ? 'معدل التعبئة (الشدة): عدد الوحدات الصغرى في الوحدة الكبرى' : 'Packaging Ratio: small units per large unit'}
                                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                                >
                                  {isAr ? 'الشدة *' : 'Ratio *'}
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  required
                                  placeholder="0"
                                  value={variant.packagingRatio}
                                  onChange={(e) => handleVariationChange(vIdx, 'packagingRatio', e.target.value === '' ? '' : Number(e.target.value))}
                                  className="w-full p-2 border border-slate-300 rounded-lg bg-white font-mono font-bold text-center"
                                />
                              </div>

                              {/* Editable Small Unit */}
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {isAr ? 'الوحدة الصغرى' : 'Small Unit'}
                                </label>
                                <input
                                  type="text"
                                  placeholder={formData.smallUnit || (isAr ? 'عبوة' : 'Piece')}
                                  value={variant.smallUnit}
                                  onChange={(e) => handleVariationChange(vIdx, 'smallUnit', e.target.value)}
                                  className="w-full p-2 border border-slate-300 rounded-lg bg-white text-center font-medium"
                                />
                              </div>

                              {/* Editable Large Unit Name */}
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  {isAr ? 'الوحدة الكبرى' : 'Large Unit'}
                                </label>
                                <input
                                  type="text"
                                  placeholder={formData.largeUnitName || (isAr ? 'كرتونة' : 'Carton')}
                                  value={variant.largeUnitName}
                                  onChange={(e) => handleVariationChange(vIdx, 'largeUnitName', e.target.value)}
                                  className="w-full p-2 border border-slate-300 rounded-lg bg-white text-center font-medium"
                                />
                              </div>
                            </div>

{/* Optional Variant Image Upload (With Optional Smart Compression) */}
                            <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {variant.imageFile ? (
                                  <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-300 shadow-2xs flex items-center justify-center p-0.5 overflow-hidden shrink-0">
                                    <img
                                      src={variant.imageFile}
                                      alt="Variant"
                                      onClick={() => setImagePreviewModal({
                                        url: variant.imageFile,
                                        title: `${formData.nameAr || ''} - (${variant.suffix})`,
                                        subtitle: variant.variantCode || `${activeItemCode || editingItemCode}-${variant.suffix}`
                                      })}
                                      className="w-full h-full object-contain cursor-pointer hover:scale-110 transition duration-150"
                                      title={isAr ? 'انقر لمعاينة الصورة' : 'Click to preview image'}
                                    />
                                  </div>
                                ) : (
                                  <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                                    <Package className="h-5 w-5" />
                                  </div>
                                )}
                                <div>
                                  <span
                                    title={isAr ? 'صورة توضيحية اختيارية للتنوع' : 'Optional image for this variation'}
                                    className="text-[11px] font-bold text-slate-700 block"
                                  >
                                    {isAr ? 'صورة التنوع' : 'Variant Image'}
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    {variant.imageFile ? (isAr ? 'مرفقة' : 'Attached') : 'JPG / PNG'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {variant.imageFile ? (
                                  <button
                                    type="button"
                                    onClick={() => handleVariationChange(vIdx, 'imageFile', '')}
                                    className="px-2.5 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg text-xs font-semibold transition cursor-pointer"
                                  >
                                    {isAr ? 'إزالة' : 'Remove'}
                                  </button>
                                ) : (
                                  <label className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer shadow-2xs">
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
                                          handleVariationChange(vIdx, 'imageFile', compressed);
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

                            {/* Live Packaging Ratio Indicator */}
                            <div className="text-[11px] text-slate-500 bg-white/80 p-2 rounded-lg border border-slate-200 flex items-center justify-between">
                              <span title={isAr ? 'معادلة التعبئة (الشدة)' : 'Packaging ratio'}>
                                1 {variant.largeUnitName || formData.largeUnitName} = {variant.packagingRatio || 1} {variant.smallUnit || formData.smallUnit}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAddVariantSpec(vIdx)}
                                className="text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <PlusCircle className="h-3 w-3" />
                                <span>{isAr ? 'إضافة خاصية' : 'Add Spec'}</span>
                              </button>
                            </div>

                            {/* Read-Only Opening Balance Summary Card — managed exclusively via #ob_raw_materials */}
                            {(() => {
                              const resolvedItemCode = editingItemCode || activeItemCode || '';
                              const resolvedVariantCode = resolvedItemCode ? `${resolvedItemCode}-${variant.suffix}` : '';
                              const ledgerLots = resolvedVariantCode
                                ? openingLedgerLots.filter(
                                    (ld) =>
                                      String(ld.itemId || '') === resolvedItemCode &&
                                      String(ld.variantCode || '') === resolvedVariantCode &&
                                      Number(ld.qty || 0) > 0
                                  )
                                : [];
                              const legacyQty = Number(variant.openingQtySmall || 0);
                              const totalObQty = ledgerLots.length > 0
                                ? ledgerLots.reduce((s, l) => s + (Number(l.qty) || 0), 0)
                                : legacyQty;
                              const unitLabel = variant.smallUnit || formData.smallUnit || '';
                              const resolveWhLabel = (whVal) => {
                                const w = warehousesList.find((x) => x.id === whVal || x.code === whVal);
                                return w ? `${w.code ? `${w.code} - ` : ''}${isAr ? w.nameAr : w.nameEn || w.nameAr}` : (whVal || '—');
                              };

                              return (
                                <div className="p-3 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2 text-xs">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
                                    <span className="font-extrabold text-slate-800 flex items-center gap-1.5">
                                      <Lock className="h-3.5 w-3.5 text-slate-500" />
                                      <span>{isAr ? 'الرصيد الافتتاحي (للقراءة فقط)' : 'Opening Balance (Read-Only)'}</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setShowModal(false);
                                        window.location.hash = '#ob_raw_materials';
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-50 hover:bg-brand-100 border border-brand-200 text-[10px] font-bold text-brand-700 transition cursor-pointer"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      <span>{isAr ? 'إدارة الأرصدة الافتتاحية' : 'Manage in Opening Balances'}</span>
                                    </button>
                                  </div>

                                  {ledgerLots.length > 0 ? (
                                    <div className="space-y-1.5">
                                      {ledgerLots.map((ld) => (
                                        <div
                                          key={ld.id}
                                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200"
                                        >
                                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                            <span className="font-bold text-slate-800">{resolveWhLabel(ld.warehouse)}</span>
                                            <span className="font-mono font-black text-emerald-700">
                                              {Number(ld.qty || 0).toLocaleString()} {ld.unit || unitLabel}
                                            </span>
                                            {Number(ld.unitPrice || 0) > 0 && (
                                              <span className="font-mono text-slate-600">
                                                @ {Number(ld.unitPrice).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                              </span>
                                            )}
                                            {ld.batchNo && (
                                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 font-mono text-[10px] font-bold text-indigo-800">
                                                {ld.batchNo}
                                              </span>
                                            )}
                                            {ld.expiryDate && (
                                              <span className="font-mono text-[10px] text-slate-500">
                                                {isAr ? 'صلاحية:' : 'Exp:'} {ld.expiryDate}
                                              </span>
                                            )}
                                          </div>
                                          <CountBreakdownAuditBadge
                                            isAr={isAr}
                                            showWhenEmpty={false}
                                            countBreakdown={ld.countBreakdown || null}
                                            itemCode={resolvedVariantCode}
                                            itemTitle={isAr ? formData.nameAr : (formData.nameEn || formData.nameAr)}
                                            unitLabel={ld.unit || unitLabel}
                                            sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (خامات)"
                                            sourceLabelEn="Raw Material Opening Balance Breakdown"
                                            sourceHash="#ob_raw_materials"
                                            meta={{
                                              warehouse: resolveWhLabel(ld.warehouse),
                                              batchNo: ld.batchNo || ld.lotNumber || '',
                                              qty: Number(ld.qty || 0),
                                              unit: ld.unit || unitLabel,
                                              countedBy: ld.receivedBy || '',
                                              date: ld.receiptDate || '',
                                              docRef: ld.id,
                                              notes: ld.notes || '',
                                            }}
                                          />
                                        </div>
                                      ))}
                                      {ledgerLots.length > 1 && (
                                        <div className="flex items-center justify-between px-2.5 pt-1 text-[11px] font-bold text-slate-700">
                                          <span>{isAr ? `إجمالي (${ledgerLots.length} لوطات):` : `Total (${ledgerLots.length} lots):`}</span>
                                          <span className="font-mono font-black text-emerald-800">
                                            {totalObQty.toLocaleString()} {unitLabel}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  ) : legacyQty > 0 ? (
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-slate-700">
                                      <span className="font-bold">{resolveWhLabel(variant.openingWarehouse)}</span>
                                      <span className="font-mono font-black text-emerald-700">
                                        {legacyQty.toLocaleString()} {unitLabel}
                                      </span>
                                      {Number(variant.openingUnitCost || 0) > 0 && (
                                        <span className="font-mono text-slate-600">
                                          @ {Number(variant.openingUnitCost).toLocaleString()} {isAr ? 'ج.م' : 'EGP'}
                                        </span>
                                      )}
                                      {variant.openingBatchNo && (
                                        <span className="font-mono text-[10px] text-slate-500">{variant.openingBatchNo}</span>
                                      )}
                                      <span className="text-[10px] font-semibold text-amber-700">
                                        {isAr ? '(رصيد قديم — يُرجى الترحيل من الأرصدة الافتتاحية)' : '(Legacy entry — reconcile in Opening Balances)'}
                                      </span>
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-slate-500">
                                      {isAr
                                        ? 'لا يوجد رصيد افتتاحي مسجل لهذا التنوع. لإضافة أو تعديل الأرصدة الافتتاحية مع القيد المحاسبي (JE-OB-RAW)، استخدم وحدة الأرصدة الافتتاحية.'
                                        : 'No opening balance recorded for this variation. Use the Opening Balances module to record or adjust opening stock with GL posting (JE-OB-RAW).'}
                                    </p>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Variation Specs Table */}
                            <div className="space-y-1.5 pt-1">
                              {variant.specs?.map((spec, sIdx) => {
                                const isIdentifier = Boolean(spec.isIdentifier);
                                const vColor = variant.colorCode || DEFAULT_VARIANT_COLOR;
                                return (
                                  <div
                                    key={sIdx}
                                    style={
                                      isIdentifier && vColor.toLowerCase() !== DEFAULT_VARIANT_COLOR.toLowerCase()
                                        ? { borderColor: `${vColor}70`, backgroundColor: `${vColor}0d` }
                                        : undefined
                                    }
                                    className={`flex items-center gap-2 p-1.5 rounded-lg border transition ${
                                      isIdentifier
                                        ? 'bg-slate-100/80 border-slate-400 shadow-2xs'
                                        : 'bg-white border-slate-200'
                                    }`}
                                  >
                                    <input
                                      type="text"
                                      list="category-spec-suggestions"
                                      placeholder={isAr ? 'الخاصية' : 'Spec'}
                                      value={spec.label}
                                      onChange={(e) => handleVariantSpecChange(vIdx, sIdx, 'label', e.target.value)}
                                      className="w-5/12 p-1.5 border border-slate-300 rounded text-xs bg-white font-medium"
                                    />
                                    <input
                                      type="text"
                                      placeholder={isAr ? 'القيمة' : 'Value'}
                                      value={spec.value}
                                      onChange={(e) => handleVariantSpecChange(vIdx, sIdx, 'value', e.target.value)}
                                      className="w-5/12 p-1.5 border border-slate-300 rounded text-xs bg-white font-medium"
                                    />

                                    {/* Pure Text Identifier Mark Toggle Button (No Emojis) */}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const updated = [...variations];
                                        updated[vIdx].specs[sIdx].isIdentifier = !isIdentifier;
                                        setVariations(updated);
                                      }}
                                      style={
                                        isIdentifier && vColor.toLowerCase() !== DEFAULT_VARIANT_COLOR.toLowerCase()
                                          ? { backgroundColor: vColor, borderColor: vColor, color: '#ffffff' }
                                          : undefined
                                      }
                                      className={`px-2 py-1.5 rounded text-[10px] font-bold border transition cursor-pointer select-none shrink-0 ${
                                        isIdentifier
                                          ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                                          : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200 hover:text-slate-800'
                                      }`}
                                      title={isAr ? 'تحديد كعلامة تمييز فارقة للتنوع' : 'Toggle Unique Identifier Spec'}
                                    >
                                      {isAr ? (isIdentifier ? 'فارقة' : 'تمييز') : (isIdentifier ? 'ID' : 'Mark')}
                                    </button>

                                    {variant.specs.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveVariantSpec(vIdx, sIdx)}
                                        className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                                      >
                                        <XCircle className="h-3.5 w-3.5" />
                                      </button>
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

                {/* Step 2 Actions */}
                <div className="flex justify-between items-center pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalStep(1)}
                    className="px-4 py-2 border border-slate-300 rounded-lg text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {isAr ? 'رجوع' : 'Back'}
                  </button>

                  <button
                    type="submit"
                    className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold cursor-pointer shadow-xs"
                  >
                    {isAr ? 'حفظ وإنهاء' : 'Save & Finish'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* DYNAMIC CATEGORY MANAGEMENT MODAL (GENERAL ADMIN ONLY) */}
      {showCategoryModal && isGeneralAdmin && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-5">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div
                className="flex items-center gap-2"
                title={isAr ? 'تعديل أسماء المجموعات وسلسلة الأرقام أو إضافة تصنيفات جديدة سحابياً' : 'Edit category names, series numbers, or add new groups'}
              >
                <div className="p-2 bg-slate-100 text-slate-800 rounded-xl">
                  <FolderCog className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {isAr ? 'إدارة التصنيفات' : 'Categories'}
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

            {/* Categories Live Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs max-h-60 overflow-y-auto text-xs">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                    <th className="p-2.5 text-center w-12">#</th>
                    <th className="p-2.5 text-start">{isAr ? 'عربي' : 'Arabic'}</th>
                    <th className="p-2.5 text-start">{isAr ? 'إنجليزي' : 'English'}</th>
                    <th className="p-2.5 text-center">{isAr ? 'السلسلة' : 'Series'}</th>
                    <th className="p-2.5 text-center w-20">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.map((cat) => (
                    <tr key={cat.id} className="hover:bg-slate-50/70 transition">
                      <td className="p-2.5 text-center font-mono font-bold text-slate-500">{cat.id}</td>
                      <td className="p-2.5 font-bold text-slate-900">{cat.nameAr}</td>
                      <td className="p-2.5 text-slate-500">{cat.nameEn || '—'}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-indigo-700 bg-indigo-50/40">
                        {cat.base}
                      </td>
                      <td className="p-2.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStartEditCategory(cat)}
                            className="p-1 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded transition cursor-pointer"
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
            <form onSubmit={handleSaveCategory} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <span className="font-bold text-slate-800">
                  {editingCatId
                    ? (isAr ? `تعديل #${editingCatId}` : `Edit #${editingCatId}`)
                    : (isAr ? 'تصنيف جديد' : 'New Category')}
                </span>
                {editingCatId && (
                  <button
                    type="button"
                    onClick={handleStartAddCategory}
                    className="text-xs text-indigo-600 font-bold hover:underline cursor-pointer"
                  >
                    {isAr ? '+ جديد' : '+ New'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                    {isAr ? 'المعرف *' : 'ID *'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    required
                    disabled={Boolean(editingCatId)}
                    value={catFormData.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCatFormData({ ...catFormData, id: val, base: Number(val) * 100 });
                    }}
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                    {isAr ? 'السلسلة *' : 'Base *'}
                  </label>
                  <input
                    type="number"
                    required
                    step="100"
                    value={catFormData.base}
                    onChange={(e) => setCatFormData({ ...catFormData, base: e.target.value })}
                    placeholder="e.g. 1000"
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-indigo-700"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                    {isAr ? 'الاسم عربي *' : 'Arabic Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={catFormData.nameAr}
                    onChange={(e) => setCatFormData({ ...catFormData, nameAr: e.target.value })}
                    placeholder={isAr ? 'مثال: ١٠- استيكر حراري' : 'e.g. 10- Thermal Stickers'}
                    className="w-full p-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                  {isAr ? 'الاسم إنجليزي' : 'English Name'}
                </label>
                <input
                  type="text"
                  value={catFormData.nameEn}
                  onChange={(e) => setCatFormData({ ...catFormData, nameEn: e.target.value })}
                  placeholder="e.g. 10- Thermal Stickers"
                  className="w-full p-2 bg-white border border-slate-300 rounded-lg font-medium text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="submit"
                  disabled={isSavingCategory}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold transition cursor-pointer shadow-xs disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSavingCategory ? <PeacockLoader size="xxs" inline variant="white" /> : null}
                  <span>{editingCatId ? (isAr ? 'تحديث' : 'Update') : (isAr ? 'حفظ' : 'Save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* High-Resolution Image Lightbox Popover */}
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
                  <CopyableCode code={imagePreviewModal.subtitle} className="mt-0.5" />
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