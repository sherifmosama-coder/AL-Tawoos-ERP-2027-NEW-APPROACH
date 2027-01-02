import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Plus,
  Trash2,
  Download,
  Upload,
  Save,
  Search,
  Wand2,
  AlertTriangle,
  SlidersHorizontal,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Layers,
  X,
  RotateCcw,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import SearchableSelect from '../SearchableSelect';
import MultiplierCountInput from '../shared/MultiplierCountInput';
import CountBreakdownAuditBadge from '../shared/CountBreakdownAuditBadge';
import { RowCommentButton } from '../comments';
import OpenRecordInNewTabButton from './OpenRecordInNewTabButton';
import { useOpeningDeepLinkTarget } from '../../hooks/useOpeningDeepLinkTarget';
import { useNotification } from '../../context/NotificationContext';
import { formatBreakdownSummary } from '../../utils/multiplierCountHelpers';
import {
  OPENING_RECORDS_COLLECTION,
  OPENING_SESSIONS_COLLECTION,
} from '../../utils/openingBalancesSchema';
import {
  flattenItemVariations,
  computeRawLotValue,
  summarizeRawRecords,
  isOpeningDataRecord,
  roundQty,
  isMissingOpeningCost,
  generateUniqueOpeningLotCode,
  findDuplicateLotCodes,
  getWarehouseColor,
  mergeRemoteOpeningRawRecords,
  buildGroupedRawRows,
} from '../../utils/openingBalancesInventoryHelpers';
import {
  exportRawOpeningTemplate,
  parseRawOpeningImport,
} from '../../utils/openingBalancesExcel';

function makeLotKey() {
  return `lot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Opening Balances — Raw Materials, Packaging & Spare Parts (`ob_raw_materials`).
 * Displays EVERY active non-utility item variation with:
 * - Floating sticky bar (search, collapsed filter panel, group-by, refresh, unsaved counter, save draft)
 * - Smart per-row dirty tracking & multi-user merge on Refresh
 * - Distinct warehouse color-coded rows & collapsible Warehouse / Category / Nested groups
 */
export default function OpeningRawMaterialsTab({ tab, currentUser, isAr = true, isLocked = false }) {
  const { showAlert, showToast } = useNotification();
  const fileInputRef = useRef(null);
  const latestRemoteSavedRef = useRef([]);
  const hasHydratedOnceRef = useRef(false);

  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [suppliersMap, setSuppliersMap] = useState({});
  const [categoriesMap, setCategoriesMap] = useState({});
  const [rows, setRows] = useState([]);
  const [savedIds, setSavedIds] = useState(new Set());
  const [dirtyRowIds, setDirtyRowIds] = useState(() => new Set());
  const [removedIds, setRemovedIds] = useState([]);
  const [hasRemoteUpdates, setHasRemoteUpdates] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Refs mirroring dirty/removed for live snapshot callback without resubscribing
  const dirtyRowIdsRef = useRef(dirtyRowIds);
  const removedIdsRef = useRef(removedIds);
  useEffect(() => {
    dirtyRowIdsRef.current = dirtyRowIds;
  }, [dirtyRowIds]);
  useEffect(() => {
    removedIdsRef.current = removedIds;
  }, [removedIds]);

  // Filters & Grouping
  const [searchTerm, setSearchTerm] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [materialFilter, setMaterialFilter] = useState(''); // parent itemCode (not variant)
  const [flagFilter, setFlagFilter] = useState('all');
  const [missingCostOnly, setMissingCostOnly] = useState(false);
  const [duplicateLotOnly, setDuplicateLotOnly] = useState(false);
  const [groupMode, setGroupMode] = useState('none'); // 'none' | 'warehouse' | 'category' | 'warehouse_category'
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stickyTopPx, setStickyTopPx] = useState(68);

  // Measure sticky top navbar height dynamically so the bar floats cleanly right below it
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const headerEl = document.querySelector('header');
    const measure = () => {
      const h = headerEl ? Math.ceil(headerEl.getBoundingClientRect().height) : 60;
      setStickyTopPx(h + 8);
    };
    measure();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && headerEl) {
      ro = new ResizeObserver(measure);
      ro.observe(headerEl);
    }
    window.addEventListener('resize', measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const actorId = currentUser?.uid || currentUser?.id || 'unknown';
  const actorName = isAr
    ? currentUser?.nameAr || currentUser?.name || actorId
    : currentUser?.name || currentUser?.nameAr || actorId;

  const unsavedCount = dirtyRowIds.size + removedIds.length;

  const defaultWh = useMemo(() => {
    const raw = warehouses.find((w) => String(w.code || w.id).toUpperCase() === 'WH-01');
    return raw?.code || raw?.id || warehouses[0]?.code || warehouses[0]?.id || 'WH-01';
  }, [warehouses]);

  const flattenedVars = useMemo(
    () => flattenItemVariations(items, defaultWh, suppliersMap, categoriesMap),
    [items, defaultWh, suppliersMap, categoriesMap]
  );

  // Distinct parent materials list for Material Name filter (not variants)
  const parentMaterialOptions = useMemo(() => {
    const seen = new Map();
    flattenedVars.forEach((v) => {
      if (!seen.has(v.itemCode)) {
        const label = isAr ? v.nameAr || v.itemCode : v.nameEn || v.nameAr || v.itemCode;
        seen.set(v.itemCode, {
          value: v.itemCode,
          label,
          sublabel: v.itemCode,
        });
      }
    });
    const list = Array.from(seen.values()).sort((a, b) =>
      String(a.label).localeCompare(String(b.label))
    );
    return [{ value: '', label: isAr ? 'كل الخامات (بدون تصفية)' : 'All Materials' }, ...list];
  }, [flattenedVars, isAr]);

  const categoryOptions = useMemo(() => {
    const ids = new Set();
    flattenedVars.forEach((v) => {
      if (v.categoryId) ids.add(v.categoryId);
    });
    return Array.from(ids)
      .map((id) => {
        const cat = categoriesMap[id];
        return {
          id,
          label: isAr
            ? cat?.nameAr || cat?.name || id
            : cat?.nameEn || cat?.name || id,
        };
      })
      .sort((a, b) => String(a.label).localeCompare(String(b.label)));
  }, [flattenedVars, categoriesMap, isAr]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (categoryFilter !== 'all') n += 1;
    if (warehouseFilter !== 'all') n += 1;
    if (materialFilter) n += 1;
    if (flagFilter !== 'all') n += 1;
    if (missingCostOnly) n += 1;
    if (duplicateLotOnly) n += 1;
    return n;
  }, [categoryFilter, warehouseFilter, materialFilter, flagFilter, missingCostOnly, duplicateLotOnly]);

  const resetAllFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setWarehouseFilter('all');
    setMaterialFilter('');
    setFlagFilter('all');
    setMissingCostOnly(false);
    setDuplicateLotOnly(false);
  };

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'items')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'warehouses')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'suppliers')).catch(() => ({ docs: [] })),
      getDocs(collection(db, 'categories')).catch(() => ({ docs: [] })),
    ]).then(([iSnap, wSnap, sSnap, cSnap]) => {
      setItems(iSnap.docs.map((d) => ({ id: d.id, code: d.id, ...d.data() })));
      setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((w) => !w.isDeleted));
      const sMap = {};
      sSnap.docs.forEach((d) => {
        sMap[d.id] = { id: d.id, ...d.data() };
      });
      setSuppliersMap(sMap);
      const cMap = {};
      cSnap.docs.forEach((d) => {
        cMap[String(d.id)] = { id: d.id, ...d.data() };
      });
      setCategoriesMap(cMap);
    });
  }, []);

  useEffect(() => {
    if (items.length === 0) return undefined;
    const recQuery = query(
      collection(db, OPENING_RECORDS_COLLECTION),
      where('tabId', '==', 'raw_materials')
    );
    const unsub = onSnapshot(
      recQuery,
      (snap) => {
        const saved = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isOpeningDataRecord);
        latestRemoteSavedRef.current = saved;
        setSavedIds(new Set(saved.map((r) => r.id)));

        const hasLocalDirty = dirtyRowIdsRef.current.size > 0 || removedIdsRef.current.length > 0;
        if (!hasHydratedOnceRef.current || !hasLocalDirty) {
          const { mergedRows } = mergeRemoteOpeningRawRecords({
            localRows: [],
            remoteSavedRecords: saved,
            flattenedVars,
            dirtyRowIds: new Set(),
            removedIds: [],
            defaultWh,
          });
          setRows(mergedRows);
          setHasRemoteUpdates(false);
          hasHydratedOnceRef.current = true;
        } else {
          setHasRemoteUpdates(true);
        }
        setLoading(false);
      },
      (err) => {
        console.warn('Could not load raw opening records:', err?.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [items, flattenedVars, defaultWh]);

  // Smart Merge Refresh: pulls colleagues' latest saved rows while preserving local dirty edits
  const handleRefreshRemote = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const recQuery = query(
        collection(db, OPENING_RECORDS_COLLECTION),
        where('tabId', '==', 'raw_materials')
      );
      const snap = await getDocs(recQuery);
      const saved = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter(isOpeningDataRecord);
      latestRemoteSavedRef.current = saved;
      setSavedIds(new Set(saved.map((r) => r.id)));

      let keptCount = 0;
      let changedCount = 0;
      setRows((prevRows) => {
        const res = mergeRemoteOpeningRawRecords({
          localRows: prevRows,
          remoteSavedRecords: saved,
          flattenedVars,
          dirtyRowIds: dirtyRowIdsRef.current,
          removedIds: removedIdsRef.current,
          defaultWh,
        });
        keptCount = dirtyRowIdsRef.current.size + removedIdsRef.current.length;
        changedCount = res.remoteChangedCount;
        return res.mergedRows;
      });
      setHasRemoteUpdates(false);

      if (keptCount > 0) {
        showToast(
          isAr
            ? `تم التحديث (${changedCount} تغيير من الزملاء) مع الحفاظ على تعديلاتك غير المحفوظة (${keptCount})`
            : `Synced (${changedCount} remote update(s)) while keeping ${keptCount} unsaved edit(s)`
        );
      } else {
        showToast(
          isAr
            ? `تم تحديث البيانات من الخادم (${changedCount} تغيير)`
            : `Synced with server (${changedCount} update(s))`
        );
      }
    } catch (err) {
      console.error('Failed to refresh raw opening records:', err);
      showAlert({
        title: isAr ? 'خطأ في التحديث' : 'Refresh Error',
        message: err?.message,
        variant: 'error',
      });
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, flattenedVars, defaultWh, isAr, showToast, showAlert]);

  const summary = useMemo(
    () =>
      summarizeRawRecords(
        flattenedVars,
        rows.map((r) => ({ ...r, qtySmall: Number(r.qtySmall) || 0, unitCost: Number(r.unitCost) || 0 }))
      ),
    [flattenedVars, rows]
  );

  const missingCostCount = useMemo(
    () => rows.filter((r) => isMissingOpeningCost(r.qtySmall, r.unitCost)).length,
    [rows]
  );

  const duplicateLotSet = useMemo(
    () => findDuplicateLotCodes(rows.map((r) => r.batchNo)),
    [rows]
  );

  const duplicateLotRowCount = useMemo(
    () => rows.filter((r) => duplicateLotSet.has(String(r.batchNo || '').trim().toUpperCase())).length,
    [rows, duplicateLotSet]
  );

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      if (categoryFilter !== 'all' && String(r.categoryId || '') !== categoryFilter) return false;
      if (warehouseFilter !== 'all' && String(r.warehouse || defaultWh) !== warehouseFilter) return false;
      if (materialFilter && r.itemCode !== materialFilter) return false;
      if (flagFilter !== 'all' && !String(r.flags || '').includes(flagFilter)) return false;
      if (missingCostOnly && !isMissingOpeningCost(r.qtySmall, r.unitCost)) return false;
      if (duplicateLotOnly && !duplicateLotSet.has(String(r.batchNo || '').trim().toUpperCase())) return false;
      if (q) {
        const hay = `${r.itemCode} ${r.variantCode} ${r.nameAr} ${r.nameEn} ${r.shortName || ''} ${r.specsLabel || ''} ${r.packingLabel || ''} ${r.supplierNameAr || ''} ${r.supplierNameEn || ''} ${r.categoryNameAr || ''} ${r.categoryNameEn || ''} ${r.batchNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, searchTerm, categoryFilter, warehouseFilter, materialFilter, flagFilter, missingCostOnly, duplicateLotOnly, duplicateLotSet, defaultWh]);

  const groupedData = useMemo(
    () =>
      buildGroupedRawRows(filteredRows, {
        groupMode,
        warehouses,
        categoriesMap,
        isAr,
        defaultWh,
      }),
    [filteredRows, groupMode, warehouses, categoriesMap, isAr, defaultWh]
  );

  const allGroupKeys = useMemo(() => {
    if (!groupedData) return [];
    const keys = [];
    groupedData.forEach((g) => {
      keys.push(g.key);
      if (g.subgroups) g.subgroups.forEach((sg) => keys.push(sg.key));
    });
    return keys;
  }, [groupedData]);

  const { highlightedRecordId } = useOpeningDeepLinkTarget({
    routeTabId: tab?.routeTabId || 'ob_raw_materials',
    loading,
    hasRecord: (id) => rows.some((r) => r.id === id),
    onRevealRecord: (id) => {
      if (!filteredRows.some((r) => r.id === id)) {
        setSearchTerm('');
        setCategoryFilter('all');
        setWarehouseFilter('all');
        setMaterialFilter('');
        setFlagFilter('all');
        setMissingCostOnly(false);
        setDuplicateLotOnly(false);
      }
      if (collapsedGroups.size > 0) {
        setCollapsedGroups(new Set());
      }
    },
    onNotFound: (id) => {
      showToast(
        isAr ? `السجل (${id}) غير موجود في الأرصدة الافتتاحية للخامات` : `Record (${id}) was not found in Raw Materials`,
        'warning'
      );
    },
  });

  const toggleGroupCollapsed = (key) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleAllGroups = () => {
    if (allGroupKeys.length === 0) return;
    setCollapsedGroups((prev) => {
      const allCollapsed = allGroupKeys.every((k) => prev.has(k));
      return allCollapsed ? new Set() : new Set(allGroupKeys);
    });
  };

  const markRowDirty = (recId) => {
    setDirtyRowIds((prev) => {
      if (prev.has(recId)) return prev;
      const next = new Set(prev);
      next.add(recId);
      return next;
    });
  };

  const updateRow = (recId, patch) => {
    if (isLocked) return;
    setRows((prev) => prev.map((r) => (r.id === recId ? { ...r, ...patch } : r)));
    markRowDirty(recId);
  };

  const handleGenerateLotForRow = (row) => {
    if (isLocked) return;
    const existing = new Set(rows.filter((x) => x.id !== row.id).map((x) => x.batchNo));
    const code = generateUniqueOpeningLotCode(row, existing);
    updateRow(row.id, { batchNo: code });
  };

  const handleBulkGenerateLots = () => {
    if (isLocked) return;
    const existing = new Set(rows.map((x) => x.batchNo).filter((b) => String(b || '').trim()));
    const touchedIds = [];
    const nextRows = rows.map((r) => {
      if (Number(r.qtySmall) > 0 && !String(r.batchNo || '').trim()) {
        const code = generateUniqueOpeningLotCode(r, existing);
        existing.add(code);
        touchedIds.push(r.id);
        return { ...r, batchNo: code };
      }
      return r;
    });
    if (touchedIds.length === 0) {
      showToast(isAr ? 'لا توجد صفوف بكمية وبدون كود لوط فارغ' : 'No counted rows with blank LOT codes');
      return;
    }
    setRows(nextRows);
    setDirtyRowIds((prev) => {
      const next = new Set(prev);
      touchedIds.forEach((id) => next.add(id));
      return next;
    });
    showToast(
      isAr
        ? `تم توليد ${touchedIds.length} كود لوط فريد`
        : `Generated ${touchedIds.length} unique LOT code(s)`
    );
  };

  const handleAddLot = (baseRow) => {
    if (isLocked) return;
    const key = `${baseRow.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_')}_${makeLotKey()}`;
    const newId = `OBREC-raw_materials-${key}`;
    const newRow = {
      ...baseRow,
      id: newId,
      entityId: key,
      batchNo: '',
      expiryDate: '',
      qtySmall: '',
      countBreakdown: null,
      notes: '',
      isExtraLot: true,
    };
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.id === baseRow.id);
      if (idx === -1) return [...prev, newRow];
      const next = [...prev];
      next.splice(idx + 1, 0, newRow);
      return next;
    });
    markRowDirty(newId);
  };

  const handleRemoveLot = (row) => {
    if (isLocked) return;
    if (savedIds.has(row.id)) {
      setRemovedIds((prev) => (prev.includes(row.id) ? prev : [...prev, row.id]));
    }
    setDirtyRowIds((prev) => {
      if (!prev.has(row.id)) return prev;
      const next = new Set(prev);
      next.delete(row.id);
      return next;
    });
    setRows((prev) => prev.filter((r) => r.id !== row.id));
  };

  // Per-row dirty save: writes ONLY rows modified by this user (plus soft-deletes)
  const handleSaveDraft = async () => {
    if (isLocked) return;
    if (dirtyRowIds.size === 0 && removedIds.length === 0) {
      showToast(isAr ? 'لا توجد تعديلات غير محفوظة' : 'No unsaved changes to save');
      return;
    }
    setSaving(true);
    try {
      const ops = [];
      for (const id of removedIds) {
        ops.push((b) =>
          b.set(
            doc(db, OPENING_RECORDS_COLLECTION, id),
            {
              tabId: 'raw_materials',
              isDeleted: true,
              updatedBy: actorId,
              updatedByName: actorName,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      const dirtyRowsToSave = rows.filter((r) => dirtyRowIds.has(r.id));
      for (const r of dirtyRowsToSave) {
        const qtySmall = roundQty(Math.max(0, Number(r.qtySmall) || 0));
        const unitCost = Math.max(0, Number(r.unitCost) || 0);
        const shouldPersist =
          qtySmall > 0 ||
          savedIds.has(r.id) ||
          String(r.notes || '').trim() ||
          String(r.batchNo || '').trim();
        if (!shouldPersist) continue;

        ops.push((b) =>
          b.set(
            doc(db, OPENING_RECORDS_COLLECTION, r.id),
            {
              tabId: 'raw_materials',
              entityId: r.entityId,
              variantKey: r.variantKey,
              itemCode: r.itemCode,
              suffix: r.suffix,
              variantCode: r.variantCode,
              nameAr: r.nameAr,
              nameEn: r.nameEn,
              smallUnit: r.smallUnit,
              warehouse: r.warehouse || defaultWh,
              batchNo: String(r.batchNo || '').trim(),
              expiryDate: String(r.expiryDate || '').slice(0, 10),
              qtySmall,
              unitCost,
              totalValueEgp: computeRawLotValue(qtySmall, unitCost),
              countBreakdown: r.countBreakdown || null,
              notes: String(r.notes || '').trim(),
              isExtraLot: Boolean(r.isExtraLot),
              isDeleted: false,
              ...(savedIds.has(r.id)
                ? {}
                : { createdBy: actorId, createdByName: actorName, createdAt: serverTimestamp() }),
              updatedBy: actorId,
              updatedByName: actorName,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          )
        );
      }

      for (let i = 0; i < ops.length; i += 350) {
        const batch = writeBatch(db);
        ops.slice(i, i + 350).forEach((fn) => fn(batch));
        await batch.commit();
      }

      const sessionBatch = writeBatch(db);
      sessionBatch.set(
        doc(db, OPENING_SESSIONS_COLLECTION, 'raw_materials'),
        {
          tabId: 'raw_materials',
          status: 'in_progress',
          totalItems: summary.totalItems,
          completedItems: summary.completedItems,
          totalDebitEgp: summary.totalDebitEgp,
          totalCreditEgp: 0,
          netSuspenseDeltaEgp: summary.totalDebitEgp,
          lastActiveUserId: actorId,
          lastActiveUserName: actorName,
          lastSavedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await sessionBatch.commit();

      const savedCount = dirtyRowIds.size + removedIds.length;
      setRemovedIds([]);
      setDirtyRowIds(new Set());
      setHasRemoteUpdates(false);
      showToast(
        isAr
          ? `تم حفظ ${savedCount} تعديل بنجاح`
          : `Saved ${savedCount} change(s) successfully`
      );
    } catch (err) {
      console.error('Failed to save raw materials opening:', err);
      showAlert({ title: isAr ? 'خطأ في الحفظ' : 'Save Error', message: err?.message, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      await exportRawOpeningTemplate(rows, isAr);
      showToast(isAr ? 'تم تحميل قالب Excel للخامات' : 'Raw materials Excel template downloaded');
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في التصدير' : 'Export Error', message: err?.message, variant: 'error' });
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    try {
      const { imported, skipped } = await parseRawOpeningImport(file, flattenedVars);
      if (imported.length === 0) {
        showAlert({
          title: isAr ? 'لا توجد صفوف مطابقة' : 'No Matching Rows',
          message: isAr ? 'تأكد من تطابق variant_key أو variant_code.' : 'Check variant_key or variant_code columns.',
          variant: 'warning',
        });
        return;
      }
      const touchedIds = [];
      setRows((prev) => {
        const next = [...prev];
        imported.forEach((imp) => {
          const existingIdx = next.findIndex(
            (r) => r.variantKey === imp.variantKey && !r.isExtraLot && r.qtySmall === '' && !r.batchNo
          );
          if (existingIdx >= 0) {
            next[existingIdx] = { ...next[existingIdx], ...imp };
            touchedIds.push(next[existingIdx].id);
          } else {
            const key = `${imp.variantKey.replace(/[^a-zA-Z0-9_-]/g, '_')}_${makeLotKey()}`;
            const newId = `OBREC-raw_materials-${key}`;
            next.push({
              id: newId,
              entityId: key,
              ...imp,
              countBreakdown: null,
              isExtraLot: true,
            });
            touchedIds.push(newId);
          }
        });
        return next;
      });
      setDirtyRowIds((prev) => {
        const next = new Set(prev);
        touchedIds.forEach((id) => next.add(id));
        return next;
      });
      showToast(
        isAr
          ? `تم استيراد ${imported.length} سطر (تجاهل ${skipped}) — اضغط حفظ المسودة.`
          : `Imported ${imported.length} row(s) (${skipped} skipped) — click Save Draft.`
      );
    } catch (err) {
      showAlert({ title: isAr ? 'خطأ في الاستيراد' : 'Import Error', message: err?.message, variant: 'error' });
    }
  };

  const renderMaterialRow = (r) => {
    const val = computeRawLotValue(r.qtySmall, r.unitCost);
    const formula = formatBreakdownSummary(r.countBreakdown, { isAr });
    const whCode = r.warehouse || defaultWh;
    const whColor = getWarehouseColor(warehouses, whCode);
    const missingCost = isMissingOpeningCost(r.qtySmall, r.unitCost);
    const normBatch = String(r.batchNo || '').trim().toUpperCase();
    const isDupLot = Boolean(normBatch && duplicateLotSet.has(normBatch));
    const isRowDirty = dirtyRowIds.has(r.id);

    return (
      <tr
        key={r.id}
        id={`row-${r.id}`}
        data-comment-doc={r.id}
        data-highlight-id={r.id}
        data-comment-tab={tab?.routeTabId || 'ob_raw_materials'}
        data-comment-module="opening_balances"
        style={{
          borderInlineStartColor: whColor,
          backgroundColor: highlightedRecordId === r.id ? undefined : missingCost ? undefined : `${whColor}14`,
        }}
        className={`border-s-[6px] scroll-mt-56 transition-colors ${
          highlightedRecordId === r.id
            ? 'ring-2 ring-inset ring-amber-400 bg-amber-100/80'
            : missingCost
            ? 'bg-rose-50/75 hover:bg-rose-100/70'
            : 'hover:brightness-[0.97]'
        }`}
      >
        <td className="py-2 px-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-black text-slate-900 leading-snug">
              {isAr ? r.nameAr : r.nameEn}
            </span>
            <span
              style={{
                borderColor: `${whColor}80`,
                backgroundColor: `${whColor}1f`,
                color: whColor,
              }}
              className="inline-flex items-center px-1.5 py-0.5 rounded-md border font-mono text-[9.5px] font-black leading-none shrink-0"
              title={isAr ? `المستودع: ${whCode}` : `Warehouse: ${whCode}`}
            >
              {whCode}
            </span>
            {isRowDirty && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                title={isAr ? 'تعديل غير محفوظ' : 'Unsaved edit'}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1 mt-1">
            {r.specsLabel && (
              <span
                title={r.specsLabel}
                className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/80 border border-slate-200 text-[10px] font-semibold text-slate-700 leading-tight"
              >
                {r.specsLabel}
              </span>
            )}
            {r.packingLabel && (
              <span
                title={isAr ? 'التعبئة / الشدة' : 'Packing'}
                className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200/80 text-[10px] font-bold text-indigo-800 leading-tight"
              >
                {r.packingLabel}
              </span>
            )}
            {(isAr ? r.supplierNameAr : r.supplierNameEn) && (
              <span
                title={isAr ? 'المورد' : 'Supplier'}
                className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-tight ${
                  r.isInHouse
                    ? 'bg-violet-50 border-violet-200 text-violet-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {isAr ? r.supplierNameAr : r.supplierNameEn}
              </span>
            )}
            {String(r.batchNo || '').trim() && (
              <CopyableCode code={String(r.batchNo).trim()} prefix="LOT" />
            )}
          </div>
        </td>
        <td className="py-1.5 px-2">
          <select
            disabled={isLocked}
            value={whCode}
            onChange={(e) => updateRow(r.id, { warehouse: e.target.value })}
            style={{
              borderColor: `${whColor}80`,
              backgroundColor: `${whColor}22`,
              color: whColor,
            }}
            className="w-full h-8 px-1.5 rounded-lg border font-bold text-[11px] focus:outline-none disabled:opacity-75"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.code || w.id} style={{ color: '#0f172a', backgroundColor: '#ffffff' }}>
                {isAr ? w.nameAr || w.code || w.id : w.nameEn || w.code || w.id}
              </option>
            ))}
          </select>
        </td>
        <td className="py-1.5 px-2">
          <div className="flex items-center gap-1">
            <input
              type="text"
              disabled={isLocked}
              value={r.batchNo || ''}
              onChange={(e) => updateRow(r.id, { batchNo: e.target.value })}
              placeholder="OB-LOT-01"
              title={
                isDupLot
                  ? isAr
                    ? 'كود لوط مكرر — يُرجى التعديل أو التوليد الفريد'
                    : 'Duplicate LOT code — must be unique'
                  : undefined
              }
              className={`w-full h-8 px-2 rounded-lg border font-mono text-xs focus:outline-none disabled:bg-slate-100 ${
                isDupLot
                  ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold'
                  : 'border-slate-200 bg-white text-slate-800 placeholder:text-slate-300 focus:border-brand-600'
              }`}
            />
            {!isLocked && (
              <button
                type="button"
                onClick={() => handleGenerateLotForRow(r)}
                title={isAr ? 'توليد كود لوط فريد لهذا الصف' : 'Generate unique LOT code'}
                aria-label={isAr ? 'توليد كود لوط' : 'Generate LOT'}
                className="p-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer shrink-0"
              >
                <Wand2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {isDupLot && (
            <div className="text-[9.5px] font-bold text-amber-700 mt-0.5 flex items-center gap-0.5">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>{isAr ? 'مكرر' : 'Duplicate'}</span>
            </div>
          )}
        </td>
        <td className="py-1.5 px-2">
          <input
            type="date"
            disabled={isLocked}
            dir="ltr"
            value={r.expiryDate || ''}
            onChange={(e) => updateRow(r.id, { expiryDate: e.target.value })}
            className="w-full h-8 px-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-700 focus:border-brand-600 outline-none disabled:bg-slate-100"
          />
        </td>
        <td className="py-1.5 px-2">
          <div className="flex items-center gap-1">
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              disabled={isLocked}
              placeholder="0"
              value={r.qtySmall ?? ''}
              onChange={(e) =>
                updateRow(r.id, {
                  qtySmall: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
                  countBreakdown: null,
                })
              }
              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-black text-slate-900 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
            />
            <MultiplierCountInput
              compact
              isAr={isAr}
              disabled={isLocked}
              value={r.qtySmall ?? ''}
              breakdown={r.countBreakdown || null}
              onChange={({ total, breakdown }) =>
                updateRow(r.id, {
                  qtySmall: breakdown ? String(total) : '',
                  countBreakdown: breakdown || null,
                })
              }
              groupLabelAr="عبوة/باليت"
              groupLabelEn="Packs / Pallets"
              unitLabelAr={r.smallUnit}
              unitLabelEn={r.smallUnit}
              looseLabelAr="فرط"
              looseLabelEn="Loose"
              resultUnitLabelAr={r.smallUnit}
              resultUnitLabelEn={r.smallUnit}
              itemSubtitle={`${r.variantCode} — ${isAr ? r.nameAr : r.nameEn}`}
            />
          </div>
          {formula && (
            <div className="mt-0.5 max-w-[165px]">
              <CountBreakdownAuditBadge
                isAr={isAr}
                countBreakdown={r.countBreakdown}
                itemCode={r.variantCode}
                itemTitle={isAr ? r.nameAr : r.nameEn}
                unitLabel={r.smallUnit}
                sourceLabelAr="تفاصيل عد الرصيد الافتتاحي (خامات)"
                sourceLabelEn="Raw Material Opening Balance Breakdown"
                meta={{
                  warehouse: r.warehouse || '',
                  batchNo: r.batchNo || '',
                  qty: Number(r.qtySmall) || 0,
                  unit: r.smallUnit,
                  countedBy: r.updatedByName || r.createdByName || '',
                  date: r.updatedAt ? String(r.updatedAt).slice(0, 10) : '',
                  docRef: r.id,
                  notes: r.notes || '',
                }}
              />
            </div>
          )}
        </td>
        <td className="py-1.5 px-2">
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            disabled={isLocked}
            placeholder="0"
            value={r.unitCost ?? ''}
            onChange={(e) =>
              updateRow(r.id, {
                unitCost: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)),
              })
            }
            className={`w-full h-8 px-2 rounded-lg border text-center font-mono text-xs font-bold placeholder:text-slate-300 focus:outline-none disabled:bg-slate-100 ${
              missingCost
                ? 'border-rose-500 bg-rose-50 text-rose-900 ring-1 ring-rose-300'
                : 'border-slate-200 bg-white text-slate-900 focus:border-brand-600'
            }`}
          />
          {missingCost && (
            <div className="text-[9.5px] font-bold text-rose-600 text-center mt-0.5">
              {isAr ? 'مطلوب' : 'Required'}
            </div>
          )}
        </td>
        <td className="py-2 px-3 text-end font-mono font-black text-slate-900 tabular-nums whitespace-nowrap">
          {val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </td>
        <td className="py-1.5 px-2">
          <input
            type="text"
            disabled={isLocked}
            value={r.notes || ''}
            onChange={(e) => updateRow(r.id, { notes: e.target.value })}
            placeholder={isAr ? 'ملاحظة...' : 'Note...'}
            className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-300 focus:border-brand-600 outline-none disabled:bg-slate-100"
          />
        </td>
        <td className="py-1.5 px-2 text-center">
          <div className="inline-flex items-center gap-1">
            {!isLocked && (
              <button
                type="button"
                onClick={() => handleAddLot(r)}
                title={isAr ? 'إضافة لوط آخر لنفس المتغير' : 'Add another lot for this variation'}
                aria-label={isAr ? 'إضافة لوط' : 'Add lot'}
                className="p-1.5 rounded-lg text-brand-600 hover:bg-brand-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
            <RowCommentButton
              docId={r.id}
              docNumber={`RAW • ${r.variantCode}`}
              tab={tab?.routeTabId || 'ob_raw_materials'}
              module="opening_balances"
            />
            <OpenRecordInNewTabButton
              tab={tab?.routeTabId || 'ob_raw_materials'}
              module="opening_balances"
              recordId={r.id}
              isAr={isAr}
            />
            {!isLocked && r.isExtraLot && (
              <button
                type="button"
                onClick={() => handleRemoveLot(r)}
                aria-label={isAr ? 'حذف اللوط' : 'Remove lot'}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center">
        <PeacockLoader size="md" variant="royal" text={isAr ? 'جاري التحميل...' : 'Loading...'} />
      </div>
    );
  }

  const allCollapsed = allGroupKeys.length > 0 && allGroupKeys.every((k) => collapsedGroups.has(k));

  return (
    <div className="space-y-3">
      {/* Static Secondary Utilities Row (NOT on floating sticky bar) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="text-slate-500 font-bold">
          {isAr
            ? `المعروض: ${filteredRows.length} من ${rows.length} صف`
            : `Showing ${filteredRows.length} of ${rows.length} row(s)`}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isLocked && (
            <button
              type="button"
              onClick={handleBulkGenerateLots}
              title={isAr ? 'توليد أكواد لوط فريدة للصفوف الفارغة التي تحتوي على كمية (دون تعديل الأكواد الموجودة)' : 'Generate unique LOT codes for blank counted rows (keeps existing codes)'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-bold text-indigo-800 transition cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isAr ? 'توليد أكواد اللوط' : 'Generate LOTs'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportTemplate}
            title={isAr ? 'تحميل قالب Excel للخامات' : 'Download raw materials Excel template'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'قالب Excel' : 'Excel Template'}</span>
          </button>

          {!isLocked && (
            <>
              <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={handleImportFile} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={isAr ? 'استيراد أرصدة الخامات من ملف Excel' : 'Import raw materials balances from Excel'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Import Excel'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Floating Sticky Action & Quick-Filter Bar */}
      <div
        data-sticky-materials-bar="true"
        style={{ top: `${stickyTopPx}px` }}
        className="sticky z-40 bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-lg ring-1 ring-slate-900/5 rounded-2xl px-3 py-2 space-y-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isAr ? 'بحث بالاسم، المواصفات، المورد، اللوط...' : 'Search name, specs, supplier, LOT...'}
              className="w-full h-8 ps-8 pe-7 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Collapsed Filter Icon Button */}
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            title={isAr ? 'إظهار / إخفاء التصفية' : 'Toggle filters'}
            aria-expanded={filtersOpen}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer shrink-0 ${
              filtersOpen || activeFilterCount > 0
                ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isAr ? 'تصفية' : 'Filters'}</span>
            {activeFilterCount > 0 && (
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-600 text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* Group-By Selector */}
          <div className="inline-flex items-center gap-1 shrink-0">
            <Layers className="w-3.5 h-3.5 text-slate-500 hidden sm:block" />
            <select
              value={groupMode}
              onChange={(e) => {
                setGroupMode(e.target.value);
                setCollapsedGroups(new Set());
              }}
              aria-label={isAr ? 'تجميع حسب' : 'Group by'}
              className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 focus:border-brand-600 outline-none"
            >
              <option value="none">{isAr ? 'بدون تجميع' : 'No Grouping'}</option>
              <option value="warehouse">{isAr ? 'حسب المستودع' : 'By Warehouse'}</option>
              <option value="category">{isAr ? 'حسب التصنيف' : 'By Category'}</option>
              <option value="warehouse_category">{isAr ? 'المستودع ← التصنيف' : 'Warehouse → Category'}</option>
            </select>
            {groupMode !== 'none' && allGroupKeys.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllGroups}
                title={allCollapsed ? (isAr ? 'توسيع الكل' : 'Expand All') : (isAr ? 'طي الكل' : 'Collapse All')}
                aria-label={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
              >
                {allCollapsed ? <ChevronsUpDown className="w-3.5 h-3.5" /> : <ChevronsDownUp className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>

          {/* Refresh Button (Smart Merge with Colleagues' Saves) */}
          <button
            type="button"
            onClick={handleRefreshRemote}
            disabled={refreshing}
            title={
              hasRemoteUpdates
                ? isAr
                  ? 'توجد تعديلات محفوظة من زملاء — اضغط للمزامنة مع الحفاظ على تعديلاتك'
                  : 'New updates saved by colleagues — click to sync while keeping your edits'
                : isAr
                ? 'تحديث ومزامنة البيانات المحفوظة من الخادم'
                : 'Refresh & sync saved data from server'
            }
            aria-label={isAr ? 'تحديث البيانات' : 'Refresh data'}
            className={`relative h-8 w-8 inline-flex items-center justify-center rounded-lg border transition cursor-pointer shrink-0 disabled:opacity-60 ${
              hasRemoteUpdates
                ? 'border-emerald-400 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {hasRemoteUpdates && (
              <span className="absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white animate-pulse" />
            )}
          </button>

          {/* Unsaved Changes Counter */}
          <span
            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-[11px] font-bold shrink-0 ${
              unsavedCount > 0
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
            title={isAr ? 'عدد الصفوف المعدّلة غير المحفوظة' : 'Number of unsaved modified rows'}
          >
            <span className="hidden md:inline">{isAr ? 'غير محفوظ:' : 'Unsaved:'}</span>
            <span className="font-mono font-black">{unsavedCount}</span>
          </span>

          {/* Save Draft Button (Moved into Floating Bar) */}
          {!isLocked && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveDraft}
              title={isAr ? 'حفظ التعديلات غير المحفوظة فقط (دون الكتابة فوق تعديلات الزملاء)' : 'Save only your modified rows (safe for concurrent users)'}
              className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-[11px] font-black transition cursor-pointer shrink-0 disabled:opacity-50 ${
                unsavedCount > 0
                  ? 'bg-brand-600 hover:bg-brand-700 text-white shadow-xs'
                  : 'bg-slate-800 hover:bg-slate-700 text-white'
              }`}
            >
              {saving ? <PeacockLoader size="xxs" inline variant="white" /> : <Save className="w-3.5 h-3.5" />}
              <span>{isAr ? 'حفظ المسودة' : 'Save Draft'}</span>
            </button>
          )}
        </div>

        {/* Collapsible Filter Panel */}
        {filtersOpen && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {/* Material Category Filter */}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                  {isAr ? 'تصنيف الخامة' : 'Material Category'}
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 focus:border-brand-600 outline-none"
                >
                  <option value="all">{isAr ? 'كل التصنيفات' : 'All Categories'}</option>
                  {categoryOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Warehouse Filter */}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                  {isAr ? 'المستودع' : 'Warehouse'}
                </label>
                <select
                  value={warehouseFilter}
                  onChange={(e) => setWarehouseFilter(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 focus:border-brand-600 outline-none"
                >
                  <option value="all">{isAr ? 'كل المستودعات' : 'All Warehouses'}</option>
                  {warehouses.map((w) => {
                    const code = w.code || w.id;
                    return (
                      <option key={w.id} value={code}>
                        {isAr ? w.nameAr || code : w.nameEn || code} ({code})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Parent Material Name Filter (Not Variant) */}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                  {isAr ? 'اسم الخامة (الأصل بدون متغير)' : 'Material Name (Parent Item)'}
                </label>
                <SearchableSelect
                  options={parentMaterialOptions}
                  value={materialFilter}
                  onChange={(val) => setMaterialFilter(val || '')}
                  placeholder={isAr ? 'كل الخامات' : 'All Materials'}
                  isAr={isAr}
                  className="h-8 text-xs"
                />
              </div>

              {/* Item Type (R/M/X) */}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                  {isAr ? 'نوع الصنف' : 'Item Type'}
                </label>
                <select
                  value={flagFilter}
                  onChange={(e) => setFlagFilter(e.target.value)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 focus:border-brand-600 outline-none"
                >
                  <option value="all">{isAr ? 'الكل' : 'All'}</option>
                  <option value="R">{isAr ? 'خامات (R)' : 'Raw (R)'}</option>
                  <option value="M">{isAr ? 'وسيطة (M)' : 'Intermediate (M)'}</option>
                  <option value="X">{isAr ? 'قطع غيار (X)' : 'Spare Parts (X)'}</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMissingCostOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                    missingCostOnly
                      ? 'bg-rose-600 border-rose-700 text-white'
                      : missingCostCount > 0
                      ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                      : 'bg-white border-slate-300 text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? 'بدون تكلفة' : 'Missing Cost'}</span>
                  <span className="font-mono text-[10px] px-1.5 rounded-full bg-white/80 text-slate-900">
                    {missingCostCount}
                  </span>
                </button>

                {duplicateLotRowCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setDuplicateLotOnly((v) => !v)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                      duplicateLotOnly
                        ? 'bg-amber-600 border-amber-700 text-white'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'لوط مكرر' : 'Duplicate LOT'}</span>
                    <span className="font-mono text-[10px] px-1.5 rounded-full bg-white/80 text-slate-900">
                      {duplicateLotRowCount}
                    </span>
                  </button>
                )}
              </div>

              {(activeFilterCount > 0 || searchTerm) && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {filteredRows.length === 0 ? (
        <HairlineEmptyState
          compact
          isAr={isAr}
          title={isAr ? 'لا توجد خامات.' : 'No raw materials.'}
          subtitle={
            isAr
              ? 'لا توجد خامات مطابقة لمعايير البحث أو التصفية'
              : 'No raw materials match the current search or filter'
          }
        />
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th
                  className="py-2 px-3 text-start font-black min-w-[270px]"
                  title={isAr ? 'اسم الصنف مع المواصفات والتعبئة والمورد لكل متغير' : 'Item name with variation specs, packing, and supplier'}
                >
                  {isAr ? 'الصنف والمتغير (المواصفات • التعبئة • المورد)' : 'Item & Variation (Specs • Packing • Supplier)'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[115px]">{isAr ? 'المستودع' : 'Warehouse'}</th>
                <th
                  className="py-2 px-2 text-start font-black min-w-[115px]"
                  title={isAr ? 'رقم التشغيلة أو اللوط' : 'Batch or lot number'}
                >
                  {isAr ? 'اللوط' : 'Batch / Lot'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[120px]"
                  title={isAr ? 'تاريخ انتهاء الصلاحية' : 'Expiry date'}
                >
                  {isAr ? 'الصلاحية' : 'Expiry'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[140px]"
                  title={isAr ? 'الكمية بالوحدة الصغرى' : 'Quantity in small unit'}
                >
                  {isAr ? 'الكمية' : 'Qty'}
                </th>
                <th
                  className="py-2 px-2 text-center font-black min-w-[95px]"
                  title={isAr ? 'التكلفة للوحدة الصغرى' : 'Cost per small unit'}
                >
                  {isAr ? 'التكلفة' : 'Unit Cost'}
                </th>
                <th
                  className="py-2 px-3 text-end font-black min-w-[105px]"
                  title={isAr ? 'إجمالي القيمة بالجنيه المصري' : 'Total value in EGP'}
                >
                  {isAr ? 'القيمة' : 'Value'}
                </th>
                <th className="py-2 px-2 text-start font-black min-w-[120px]">{isAr ? 'ملاحظات' : 'Notes'}</th>
                <th className="py-2 px-2 text-center w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70">
              {!groupedData
                ? filteredRows.map(renderMaterialRow)
                : groupedData.map((group) => {
                    const isCollapsed = collapsedGroups.has(group.key);
                    return (
                      <React.Fragment key={group.key}>
                        {/* Top-level Group Header */}
                        <tr
                          onClick={() => toggleGroupCollapsed(group.key)}
                          style={{
                            borderInlineStartColor: group.color,
                            backgroundColor: `${group.color}20`,
                          }}
                          className="border-s-[6px] cursor-pointer select-none hover:brightness-95 transition"
                        >
                          <td colSpan={9} className="py-2 px-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-black text-slate-900 text-xs">
                                {isCollapsed ? (
                                  <ChevronRight className="w-4 h-4 text-slate-600 shrink-0 rtl:rotate-180" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-slate-600 shrink-0" />
                                )}
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: group.color }}
                                />
                                <span>{group.label}</span>
                                {group.code && (
                                  <span className="font-mono text-[10px] font-bold text-slate-500">
                                    ({group.code})
                                  </span>
                                )}
                                <span className="px-2 py-0.5 rounded-full bg-white/80 border border-slate-300/60 text-[10px] font-mono text-slate-700">
                                  {group.count} {isAr ? 'صف' : 'rows'}
                                </span>
                              </div>
                              <div className="font-mono font-black text-xs text-slate-900 tabular-nums">
                                {group.subtotalEgp.toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}{' '}
                                EGP
                              </div>
                            </div>
                          </td>
                        </tr>

                        {!isCollapsed &&
                          (group.subgroups
                            ? group.subgroups.map((sg) => {
                                const isSubCollapsed = collapsedGroups.has(sg.key);
                                return (
                                  <React.Fragment key={sg.key}>
                                    <tr
                                      onClick={() => toggleGroupCollapsed(sg.key)}
                                      style={{ borderInlineStartColor: group.color }}
                                      className="border-s-[6px] bg-slate-100/90 hover:bg-slate-200/70 cursor-pointer select-none transition"
                                    >
                                      <td colSpan={9} className="py-1.5 ps-7 pe-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex items-center gap-1.5 font-extrabold text-slate-700 text-[11px]">
                                            {isSubCollapsed ? (
                                              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0 rtl:rotate-180" />
                                            ) : (
                                              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                            )}
                                            <span>{sg.label}</span>
                                            <span className="px-1.5 py-0.2 rounded-full bg-white border border-slate-200 text-[10px] font-mono text-slate-600">
                                              {sg.count}
                                            </span>
                                          </div>
                                          <div className="font-mono font-bold text-[11px] text-slate-700 tabular-nums">
                                            {sg.subtotalEgp.toLocaleString(undefined, {
                                              minimumFractionDigits: 2,
                                              maximumFractionDigits: 2,
                                            })}{' '}
                                            EGP
                                          </div>
                                        </div>
                                      </td>
                                    </tr>
                                    {!isSubCollapsed && sg.rows.map(renderMaterialRow)}
                                  </React.Fragment>
                                );
                              })
                            : group.rows.map(renderMaterialRow))}
                      </React.Fragment>
                    );
                  })}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-black">
              <tr>
                <td
                  colSpan={6}
                  className="py-2.5 px-3 text-start"
                  title={isAr ? 'المتغيرات المرصودة من الإجمالي وعدد اللوطات النشطة' : 'Counted variations out of total and active lots count'}
                >
                  {isAr
                    ? `المرصود: ${summary.completedItems}/${summary.totalItems} • اللوطات: ${summary.activeLotsCount}`
                    : `Counted: ${summary.completedItems}/${summary.totalItems} • Lots: ${summary.activeLotsCount}`}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums">
                  {summary.totalDebitEgp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
