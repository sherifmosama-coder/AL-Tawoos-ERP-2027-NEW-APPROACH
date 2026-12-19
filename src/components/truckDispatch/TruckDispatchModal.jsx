import React, { useState, useEffect, useMemo } from 'react';
import { doc, writeBatch } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowDownLeft,
  CheckCircle2,
  Clock,
  Lock,
  PackageCheck,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { db, functions } from '../../firebase.js';
import { httpsCallable } from 'firebase/functions';
import { roundQty } from '../../utils/fgStockEngine.js';
import {
  buildAvailableLotsByCol,
  computeAllExistingStockWeightedCost,
  resolveBestSameSkuCostPerLarge,
  validateManualPalletAllocations,
} from '../../utils/palletCogsHelpers.js';
import {
  buildTripDispatchMatrix,
  sumWorkerEffortPct,
  resolveProductAndOption,
  detectPostDispatchPlanChanges,
} from '../../utils/truckDispatchUtils.js';
import { ORDER_TYPE_META, fmtCtn } from './truckDispatchConstants.js';
import { isBannedDefaultPackingLabel } from '../../utils/packingOptionUtils.js';
import LabourEffortRosterEditor from './LabourEffortRosterEditor.jsx';
import TruckNameBadge from '../TruckNameBadge.jsx';
import { useNotification } from '../../context/NotificationContext';

// DISPATCH MATRIX MODAL (Clients × Products/Options + Extras + Dual Labour)
// =========================================================================
export default function TruckDispatchModal({
  isOpen,
  onClose,
  trip,
  finishedProducts = [],
  stagedPallets = [],
  fgStocktakes = [],
  faultyReturns = [],
  bomRecipes = [],
  intermediateRecipes = [],
  itemsMaster = [],
  goodsReceipts = [],
  workerPool = [],
  stockMatrixSkuMap = {},
  currentUser = {},
  canConfirmDispatch = false,
  onOpenClientProfile = null,
  onSaved,
  isAr = true,
}) {
  const { showAlert } = useNotification();
  const existing = trip?.dispatchDoc || null;

  const { columns: initialColumns, clientRows } = useMemo(() => {
    if (!trip) return { columns: [], clientRows: [] };
    return buildTripDispatchMatrix({
      tripOrders: trip.orders,
      finishedProducts,
      existingDispatch: existing,
    });
  }, [trip, finishedProducts, existing]);

  const [columns, setColumns] = useState([]);
  const [extrasByCol, setExtrasByCol] = useState({});
  const [palletPicksByCol, setPalletPicksByCol] = useState({});
  const [loadingWorkers, setLoadingWorkers] = useState([]);
  const [offloadingWorkers, setOffloadingWorkers] = useState([]);
  const [extraCatalogPick, setExtraCatalogPick] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [bypassPalletPicking, setBypassPalletPicking] = useState(false);
  const [allowInsufficientStockTempSave, setAllowInsufficientStockTempSave] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');

  const isGeneralAdmin = Boolean(
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin'
  );
  const isNeedsPalletizingMode = Boolean(existing?.needsPalletizing && canConfirmDispatch);
  const isPendingAdminApproval = existing?.approvalRequestStatus === 'pending_admin_approval';

  useEffect(() => {
    if (!isOpen || !trip) return;
    setColumns(initialColumns);
    const extMap = {};
    const picksMap = {};
    initialColumns.forEach((c) => {
      extMap[c.colKey] = Number(c.extraQty || 0);
      const savedCol = (existing?.columns || []).find((ec) => ec.colKey === c.colKey);
      picksMap[c.colKey] = Array.isArray(savedCol?.palletAllocations)
        ? savedCol.palletAllocations.map((a) => {
            const pid = String(a.palletId || '');
            const inferredLotType =
              a.lotType || (pid.startsWith('OB-') ? 'opening' : pid.startsWith('ST::') ? 'stocktake' : 'pallet');
            return {
              palletId: a.palletId,
              lotType: inferredLotType,
              ...(inferredLotType === 'stocktake'
                ? {
                    stocktakeId: a.stocktakeId || pid.split('::')[1] || '',
                    optionCode: a.optionCode || pid.split('::')[2] || '',
                  }
                : {}),
              palletNumber: a.palletNumber || '',
              orderNumber: a.orderNumber || '',
              batchRangeDisplay: a.batchRangeDisplay || '',
              pickedQtyLarge: Number(a.pickedQtyLarge || 0),
              costPerLarge: Number(a.costPerLarge || 0),
            };
          })
        : [];
    });
    setExtrasByCol(extMap);
    setPalletPicksByCol(picksMap);
    setLoadingWorkers(Array.isArray(existing?.loadingWorkers) ? existing.loadingWorkers : []);
    setOffloadingWorkers(Array.isArray(existing?.offloadingWorkers) ? existing.offloadingWorkers : []);
    setDispatchNotes(existing?.dispatchNotes || '');
    setExtraCatalogPick('');
    setBypassPalletPicking(Boolean(existing?.approvalRequestFlags?.bypassPalletPicking));
    setAllowInsufficientStockTempSave(Boolean(existing?.approvalRequestFlags?.allowInsufficientStockTempSave));
    setExceptionReason(existing?.approvalRequestReason || '');
  }, [isOpen, trip?.id]);

  const effectiveColsWithTotals = useMemo(
    () =>
      columns.map((c) => {
        const extraQty = roundQty(Math.max(0, Number(extrasByCol[c.colKey] || 0)));
        return {
          ...c,
          extraQty,
          totalDispatchedQty: roundQty((c.lockedQty || 0) + extraQty),
        };
      }),
    [columns, extrasByCol]
  );

  const availableLotsByCol = useMemo(
    () =>
      buildAvailableLotsByCol({
        columns: effectiveColsWithTotals,
        stagedPallets,
        finishedProducts,
        fgStocktakes,
        faultyReturns,
        bomRecipes,
        intermediateRecipes,
        itemsMaster,
        goodsReceipts,
        existingDispatch: existing,
      }),
    [effectiveColsWithTotals, stagedPallets, finishedProducts, fgStocktakes, faultyReturns, bomRecipes, intermediateRecipes, itemsMaster, goodsReceipts, existing]
  );

  const palletValidation = useMemo(
    () =>
      validateManualPalletAllocations({
        columns: effectiveColsWithTotals,
        palletPicksByCol,
        availableLotsByCol,
      }),
    [effectiveColsWithTotals, palletPicksByCol, availableLotsByCol]
  );

  // All catalog SKU::Option variants not already in matrix for "+ Add Extra Variant"
  const extraColumnOptions = useMemo(() => {
    const existingKeys = new Set(columns.map((c) => c.colKey));
    const opts = [];
    finishedProducts.forEach((prod) => {
      if (prod.status === 'inactive') return;
      const code = String(prod.code || prod.id || '').trim();
      const rawOpts =
        Array.isArray(prod.packagingOptions) && prod.packagingOptions.length > 0
          ? prod.packagingOptions.filter((o) => o.isActive !== false)
          : [{ suffix: 'A', packagingRatio: prod.packagingRatio || 1 }];
      rawOpts.forEach((o) => {
        const meta = resolveProductAndOption(finishedProducts, code, o.suffix, o.packagingRatio);
        const key = `${meta.productCode}::${meta.optionSuffix}`;
        if (!existingKeys.has(key)) {
          opts.push({
            colKey: key,
            label: isAr ? `${meta.nameAr} [${meta.optionCode}]` : `${meta.nameEn} [${meta.optionCode}]`,
            meta,
          });
        }
      });
    });
    return opts.sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));
  }, [finishedProducts, columns, isAr]);

  const stockExceptionSummary = useMemo(() => {
    const prodByCode = {};
    finishedProducts.forEach((p) => {
      const code = String(p?.code || p?.id || '').trim();
      if (code) prodByCode[code] = p;
      if (p?.id) prodByCode[p.id] = p;
    });

    const shortfallByCol = {};
    const weightedCostByCol = {};
    const availByCol = {};
    let totalShortfall = 0;

    effectiveColsWithTotals.forEach((col) => {
      if (!col?.colKey || Number(col.totalDispatchedQty || 0) <= 0) return;
      const lots = availableLotsByCol[col.colKey] || [];
      const availQty = roundQty(
        lots.reduce((s, l) => s + Math.max(0, Number(l.remainingQtyLarge || 0)), 0)
      );
      availByCol[col.colKey] = availQty;

      const prod = prodByCode[col.productCode] || prodByCode[col.productId] || null;
      const fallbackCost = resolveBestSameSkuCostPerLarge({
        ratio: Math.max(1, Number(col.packagingRatio || prod?.packagingRatio || 1)),
        prod,
        productIds: [col.productCode, col.productId].filter(Boolean),
        optSuffix: col.optionSuffix || 'A',
        stagedPallets,
        bomRecipes,
        intermediateRecipes,
        itemsMaster,
        goodsReceipts,
      });
      weightedCostByCol[col.colKey] = computeAllExistingStockWeightedCost({
        availableLots: lots,
        fallbackCatalogCost: fallbackCost,
      });

      const reqQty = roundQty(Number(col.totalDispatchedQty || 0));
      if (availQty + 0.001 < reqQty) {
        const diff = roundQty(reqQty - availQty);
        shortfallByCol[col.colKey] = diff;
        totalShortfall = roundQty(totalShortfall + diff);
      }
    });

    return {
      hasInsufficientStock: totalShortfall > 0.001,
      totalShortfall,
      shortfallByCol,
      weightedCostByCol,
      availByCol,
    };
  }, [effectiveColsWithTotals, availableLotsByCol, finishedProducts, stagedPallets, bomRecipes, intermediateRecipes, itemsMaster, goodsReceipts]);

  const palletAssignCheck = useMemo(() => {
    if (!isNeedsPalletizingMode) return { isReady: false, pendingByCol: {} };
    const pendingMap = existing?.pendingDeductionQtyByCol || {};
    let allMatched = true;
    const colsCheck = {};
    effectiveColsWithTotals.forEach((col) => {
      if (!col?.colKey || Number(col.totalDispatchedQty || 0) <= 0) return;
      const pendingShort = roundQty(Math.max(0, Number(pendingMap[col.colKey] || 0)));
      const expectedAlloc = roundQty(Math.max(0, Number(col.totalDispatchedQty || 0) - pendingShort));
      const pickedSum = roundQty(
        (palletPicksByCol[col.colKey] || []).reduce((s, p) => s + Math.max(0, Number(p?.pickedQtyLarge || 0)), 0)
      );
      const ok = Math.abs(expectedAlloc - pickedSum) <= 0.001;
      if (!ok) allMatched = false;
      colsCheck[col.colKey] = { expectedAlloc, pickedSum, pendingShort, ok };
    });
    return { isReady: allMatched, colsCheck };
  }, [isNeedsPalletizingMode, existing?.pendingDeductionQtyByCol, effectiveColsWithTotals, palletPicksByCol]);

  if (!isOpen || !trip) return null;

  const handleAddExtraColumn = () => {
    if (!extraCatalogPick) return;
    const found = extraColumnOptions.find((o) => o.colKey === extraCatalogPick);
    if (!found) return;
    const { meta } = found;
    setColumns((prev) => [
      ...prev,
      {
        colKey: found.colKey,
        productId: meta.productId,
        productCode: meta.productCode,
        optionSuffix: meta.optionSuffix,
        optionCode: meta.optionCode,
        hasMultiplePackingOptions: meta.hasMultiplePackingOptions,
        packagingRatio: meta.packagingRatio,
        nameAr: meta.nameAr,
        nameEn: meta.nameEn,
        shortNameAr: meta.shortNameAr,
        shortNameEn: meta.shortNameEn,
        optionNameAr: meta.optionNameAr,
        optionNameEn: meta.optionNameEn,
        imageFile: meta.imageFile,
        largeUnitName: meta.largeUnitName,
        lockedQty: 0,
        extraQty: 0,
      },
    ]);
    setExtrasByCol((prev) => ({ ...prev, [found.colKey]: '' }));
    setExtraCatalogPick('');
  };

  const getAvailableOnShelfForCol = (col) => {
    const sku = stockMatrixSkuMap[col.productCode];
    if (!sku) return 0;
    if (col.optionSuffix === 'ANY') return Number(sku.physicalOnHandLarge || 0);
    const opt = (sku.optionsBreakdown || []).find((o) => o.suffix === col.optionSuffix);
    const base = opt ? Number(opt.physicalOnHandLarge || 0) : Number(sku.physicalOnHandLarge || 0);
    // Add back previously saved extra on THIS doc so editing doesn't falsely warn against itself
    const prevSavedCol = (existing?.columns || []).find((c) => c.colKey === col.colKey);
    return roundQty(base + Number(prevSavedCol?.extraQty || 0));
  };

  const effectiveBypass = Boolean(bypassPalletPicking);
  const effectiveTempSave = Boolean(allowInsufficientStockTempSave && stockExceptionSummary.hasInsufficientStock);
  const usingAnyException = effectiveBypass || effectiveTempSave;
  const stockCoversRequired = !stockExceptionSummary.hasInsufficientStock || effectiveTempSave;

  const loadingCheck = sumWorkerEffortPct(loadingWorkers);
  const offloadingCheck = sumWorkerEffortPct(offloadingWorkers);
  const crewsValid = loadingCheck.isBalanced && offloadingCheck.isBalanced;
  const dispatchReady =
    crewsValid &&
    stockCoversRequired &&
    (usingAnyException || palletValidation.isValid);

  const totalLockedAll = roundQty(columns.reduce((s, c) => s + Number(c.lockedQty || 0), 0));
  const totalExtrasAll = roundQty(columns.reduce((s, c) => s + Number(extrasByCol[c.colKey] || 0), 0));
  const totalDispatchedAll = roundQty(totalLockedAll + totalExtrasAll);

  const handlePalletPickQtyChange = (colKey, lot, rawValue) => {
    const qty = rawValue === '' ? 0 : roundQty(Math.max(0, Number(rawValue) || 0));
    setPalletPicksByCol((prev) => {
      const list = Array.isArray(prev[colKey]) ? [...prev[colKey]] : [];
      const idx = list.findIndex((p) => p.palletId === lot.palletId);
      if (qty <= 0) {
        return {
          ...prev,
          [colKey]: idx >= 0 ? list.filter((_, i) => i !== idx) : list,
        };
      }
      const nextEntry = {
        palletId: lot.palletId,
        lotType: lot.lotType,
        ...(lot.lotType === 'stocktake'
          ? { stocktakeId: lot.stocktakeId || '', optionCode: lot.optionCode || '' }
          : {}),
        palletNumber: lot.palletNumber || '',
        orderNumber: lot.orderNumber || '',
        batchRangeDisplay: lot.batchRangeDisplay || '',
        pickedQtyLarge: qty,
        costPerLarge: Number(lot.costPerLarge || 0),
      };
      if (idx >= 0) list[idx] = nextEntry;
      else list.push(nextEntry);
      return { ...prev, [colKey]: list };
    });
  };

  const handleConfirmDispatch = async () => {
    if (!canConfirmDispatch || !dispatchReady) return;
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const actorId = currentUser?.id || 'system';
      const actorName = isAr
        ? (currentUser?.nameAr || currentUser?.name || actorId)
        : (currentUser?.name || currentUser?.nameAr || actorId);

      const tripSkuCostsByCol = {};
      const savedCols = columns.map((c) => {
        const extraQty = roundQty(Math.max(0, Number(extrasByCol[c.colKey] || 0)));
        const colRes = palletValidation.colResultsByCol[c.colKey] || {
          allocations: [],
          weightedCostPerLarge: 0,
          totalCost: 0,
        };
        const totalDispatchedQty = roundQty((c.lockedQty || 0) + extraQty);
        tripSkuCostsByCol[c.colKey] = {
          colKey: c.colKey,
          productId: c.productId,
          productCode: c.productCode,
          optionSuffix: c.optionSuffix,
          optionCode: c.optionCode,
          packagingRatio: c.packagingRatio,
          totalDispatchedQty,
          weightedCostPerLarge: colRes.weightedCostPerLarge,
          totalPalletCost: colRes.totalCost,
        };
        return {
          colKey: c.colKey,
          productId: c.productId,
          productCode: c.productCode,
          optionSuffix: c.optionSuffix,
          optionCode: c.optionCode,
          packagingRatio: c.packagingRatio,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          lockedQty: roundQty(c.lockedQty || 0),
          extraQty,
          totalDispatchedQty,
          palletAllocations: colRes.allocations,
          weightedCostPerLarge: colRes.weightedCostPerLarge,
          totalPalletCost: colRes.totalCost,
        };
      });

      const batch = writeBatch(db);
      const dispRef = doc(db, 'truck_dispatches', trip.id);

      const nextDispatchStatus =
        trip.allDispatchedOut && existing?.dispatchStatus === 'returned'
          ? 'returned'
          : trip.allDispatchedOut
          ? 'dispatched'
          : 'loaded';

      // Preserve existing return verification data cleanly while refreshing expectedExtras
      const nextReturnByCol = { ...(existing?.returnByCol || {}) };
      savedCols.forEach((sc) => {
        const prevRet = nextReturnByCol[sc.colKey] || {};
        const expExt = sc.extraQty;
        const expCli = Number(prevRet.expectedClientReturns || 0);
        const whExt = prevRet.whReceivedExtras !== undefined ? Number(prevRet.whReceivedExtras) : expExt;
        const whCli = prevRet.whReceivedClientReturns !== undefined ? Number(prevRet.whReceivedClientReturns) : expCli;
        const acctTot = roundQty(expExt + expCli);
        const whTot = roundQty(whExt + whCli);
        nextReturnByCol[sc.colKey] = {
          expectedExtras: expExt,
          expectedClientReturns: expCli,
          whReceivedExtras: whExt,
          whReceivedClientReturns: whCli,
          faultySwappedExtras: Number(prevRet.faultySwappedExtras || 0),
          shortageExtras: Number(prevRet.shortageExtras || 0),
          accountantExpectedTotal: acctTot,
          whReceivedTotal: whTot,
          variance: roundQty(whTot - acctTot),
        };
      });

      const isEditDispatch = Boolean(existing && existing.dispatchStatus && existing.dispatchStatus !== 'cancelled');
      const prevColsMap = {};
      (existing?.columns || []).forEach((pc) => {
        prevColsMap[pc.colKey] = pc;
      });
      const formatCrewNames = (arr) =>
        (Array.isArray(arr) && arr.length > 0)
          ? [...arr]
              .sort((a, b) => String(a.workerId).localeCompare(String(b.workerId)))
              .map((w) => `${w.name} (${w.effortPct}%)`)
              .join('، ')
          : '—';

      const prevLockedAll = roundQty((existing?.columns || []).reduce((s, c) => s + Number(c.lockedQty || 0), 0));
      const prevExtrasAll = roundQty((existing?.columns || []).reduce((s, c) => s + Number(c.extraQty || 0), 0));
      const prevLoadingStr = formatCrewNames(existing?.loadingWorkers);
      const nextLoadingStr = formatCrewNames(loadingWorkers);
      const prevOffloadingStr = formatCrewNames(existing?.offloadingWorkers);
      const nextOffloadingStr = formatCrewNames(offloadingWorkers);
      const prevNotes = String(existing?.dispatchNotes || '').trim();
      const nextNotes = dispatchNotes.trim();

      const metadataChanges = [];
      if (!isEditDispatch) {
        metadataChanges.push({
          labelAr: 'إجمالي المطلوب (مقفل)',
          labelEn: 'Locked Variant Qty',
          newValue: `${totalLockedAll} ctn`,
        });
        if (totalExtrasAll > 0) {
          metadataChanges.push({
            labelAr: 'إجمالي زيادات الرحلة (Extras)',
            labelEn: 'Trip Extras',
            newValue: `${totalExtrasAll} ctn`,
          });
        }
        if (nextLoadingStr !== '—') {
          metadataChanges.push({ labelAr: 'عمالة التحميل', labelEn: 'Loading Crew', newValue: nextLoadingStr });
        }
        if (nextOffloadingStr !== '—') {
          metadataChanges.push({ labelAr: 'عمالة التفريغ والتوزيع', labelEn: 'Offloading Crew', newValue: nextOffloadingStr });
        }
        if (nextNotes) {
          metadataChanges.push({ labelAr: 'ملاحظات التحميل', labelEn: 'Dispatch Notes', newValue: nextNotes });
        }
      } else {
        if (Math.abs(prevLockedAll - totalLockedAll) > 1e-4) {
          metadataChanges.push({
            labelAr: 'إجمالي المطلوب (مقفل)',
            labelEn: 'Locked Variant Qty',
            oldValue: `${prevLockedAll} ctn`,
            newValue: `${totalLockedAll} ctn`,
          });
        }
        if (Math.abs(prevExtrasAll - totalExtrasAll) > 1e-4) {
          metadataChanges.push({
            labelAr: 'إجمالي زيادات الرحلة (Extras)',
            labelEn: 'Trip Extras',
            oldValue: `${prevExtrasAll} ctn`,
            newValue: `${totalExtrasAll} ctn`,
          });
        }
        if (prevLoadingStr !== nextLoadingStr) {
          metadataChanges.push({
            labelAr: 'عمالة التحميل',
            labelEn: 'Loading Crew',
            oldValue: prevLoadingStr,
            newValue: nextLoadingStr,
          });
        }
        if (prevOffloadingStr !== nextOffloadingStr) {
          metadataChanges.push({
            labelAr: 'عمالة التفريغ والتوزيع',
            labelEn: 'Offloading Crew',
            oldValue: prevOffloadingStr,
            newValue: nextOffloadingStr,
          });
        }
        if (prevNotes !== nextNotes) {
          metadataChanges.push({
            labelAr: 'ملاحظات التحميل',
            labelEn: 'Dispatch Notes',
            oldValue: prevNotes || '—',
            newValue: nextNotes || '—',
          });
        }
      }

      const lineChanges = [];
      savedCols.forEach((sc) => {
        const prevC = prevColsMap[sc.colKey];
        if (!isEditDispatch) {
          if (sc.extraQty > 0 || sc.lockedQty > 0) {
            lineChanges.push({
              productCode: sc.optionCode || sc.productCode,
              productNameAr: sc.nameAr,
              productNameEn: sc.nameEn,
              type: 'added',
              detailAr: `مقفل: ${sc.lockedQty}${sc.extraQty > 0 ? ` + زيادات: ${sc.extraQty}` : ''} = ${sc.totalDispatchedQty} كرتونة`,
              detailEn: `Locked: ${sc.lockedQty}${sc.extraQty > 0 ? ` + Extras: ${sc.extraQty}` : ''} = ${sc.totalDispatchedQty} ctn`,
            });
          }
        } else {
          const prevLocked = Number(prevC?.lockedQty || 0);
          const prevExtra = Number(prevC?.extraQty || 0);
          const changedPartsAr = [];
          const changedPartsEn = [];
          if (!prevC) {
            changedPartsAr.push(`إضافة صنف (زيادات: ${sc.extraQty})`);
            changedPartsEn.push(`Added SKU (Extras: ${sc.extraQty})`);
          } else {
            if (Math.abs(prevLocked - sc.lockedQty) > 1e-4) {
              changedPartsAr.push(`مقفل: ${prevLocked} → ${sc.lockedQty}`);
              changedPartsEn.push(`Locked: ${prevLocked} → ${sc.lockedQty}`);
            }
            if (Math.abs(prevExtra - sc.extraQty) > 1e-4) {
              changedPartsAr.push(`زيادات: ${prevExtra} → ${sc.extraQty}`);
              changedPartsEn.push(`Extras: ${prevExtra} → ${sc.extraQty}`);
            }
          }
          if (changedPartsAr.length > 0) {
            lineChanges.push({
              productCode: sc.optionCode || sc.productCode,
              productNameAr: sc.nameAr,
              productNameEn: sc.nameEn,
              type: prevC ? 'modified' : 'added',
              detailAr: changedPartsAr.join(' | '),
              detailEn: changedPartsEn.join(' | '),
            });
          }
        }
      });

      // Detect Loading Plan / Sales Order drift vs previously confirmed dispatch snapshot
      const planDrift = isEditDispatch
        ? detectPostDispatchPlanChanges({ trip, finishedProducts })
        : { hasPlanDrift: false, changes: [], summaryAr: '', summaryEn: '' };

      if (planDrift.hasPlanDrift) {
        planDrift.changes.forEach((ch) => {
          metadataChanges.push({
            labelAr: ch.labelAr,
            labelEn: ch.labelEn,
            oldValue: ch.oldValue || '—',
            newValue: ch.newValue || '—',
          });
        });
      }

      // Avoid recording redundant audit entry or incrementing count if editing without actual changes
      if (isEditDispatch && metadataChanges.length === 0 && lineChanges.length === 0) {
        onClose();
        return;
      }

      // Preserve previous confirmed dispatch snapshot in dispatchHistory[] before overwriting
      const prevHistory = Array.isArray(existing?.dispatchHistory) ? existing.dispatchHistory : [];
      const nextDispatchHistory = isEditDispatch
        ? [
            ...prevHistory,
            {
              revisionNumber: prevHistory.length + 1,
              archivedAt: nowIso,
              archivedBy: actorName,
              reasonAr: planDrift.hasPlanDrift ? planDrift.summaryAr : 'تحديث يدوي لبيان الصرف',
              reasonEn: planDrift.hasPlanDrift ? planDrift.summaryEn : 'Manual dispatch slip update',
              dispatchedAt: existing?.updatedAt || existing?.dispatchedAt || '',
              dispatchedByName: existing?.updatedByName || existing?.dispatchedByName || '',
              vehicleName: existing?.vehicleName || '',
              driverName: existing?.driverName || '',
              deliveryRepName: existing?.deliveryRepName || '',
              orderIds: Array.isArray(existing?.orderIds) ? existing.orderIds : [],
              columns: Array.isArray(existing?.columns) ? existing.columns : [],
              clientRowsSnapshot: Array.isArray(existing?.clientRowsSnapshot) ? existing.clientRowsSnapshot : [],
              loadingWorkers: Array.isArray(existing?.loadingWorkers) ? existing.loadingWorkers : [],
              offloadingWorkers: Array.isArray(existing?.offloadingWorkers) ? existing.offloadingWorkers : [],
              dispatchNotes: existing?.dispatchNotes || '',
            },
          ]
        : prevHistory;

      // Mark any previously 'current' printed Dispatch Documents as 'superseded' (Legacy)
      const prevDocVersions = Array.isArray(existing?.dispatchDocVersions) ? existing.dispatchDocVersions : [];
      const nextDocVersions = isEditDispatch
        ? prevDocVersions.map((ver) =>
            ver.status === 'current'
              ? {
                  ...ver,
                  status: 'superseded',
                  supersededAt: nowIso,
                  supersededBy: actorName,
                  supersededReasonAr: planDrift.hasPlanDrift
                    ? planDrift.summaryAr
                    : 'تم تعديل بيان الصرف بعد الطباعة',
                }
              : ver
          )
        : prevDocVersions;

      const orderSequencesSnapshot = {};
      trip.orders.forEach((o) => {
        const seq = Number(o.deliverySequence);
        orderSequencesSnapshot[o.id] = Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : null;
      });

      const dispatchAuditEntry = {
        id: `AUD-TD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        userId: actorId,
        userName: actorName,
        performedBy: actorName,
        performedById: actorId,
        action: isEditDispatch ? 'truck_dispatch_updated' : 'truck_dispatch_confirmed',
        summaryAr: isEditDispatch
          ? (planDrift.hasPlanDrift
              ? `تحديث بيان الصرف بعد تعديل خطة تحميل #${trip.loadingOrderNumber}`
              : `تحديث بيان تحميل #${trip.loadingOrderNumber}`)
          : `اعتماد تحميل وصرف تحميل #${trip.loadingOrderNumber} (${trip.vehicleDisplayName}): مقفل ${totalLockedAll} + زيادات ${totalExtrasAll} = ${totalDispatchedAll} كرتونة`,
        summaryEn: isEditDispatch
          ? (planDrift.hasPlanDrift
              ? `Re-confirmed dispatch after Loading Plan changes on Trip #${trip.loadingOrderNumber}`
              : `Updated dispatch slip for Trip #${trip.loadingOrderNumber}`)
          : `Confirmed dispatch slip for Trip #${trip.loadingOrderNumber} (${trip.vehicleDisplayName}): Locked ${totalLockedAll} + Extras ${totalExtrasAll} = ${totalDispatchedAll} ctn`,
        changes: { metadata: metadataChanges, lineChanges },
      };

      const payload = {
        id: trip.id,
        tripKey: trip.tripKey,
        loadingDate: trip.loadingDate,
        loadingOrderNumber: trip.loadingOrderNumber,
        vehicleId: trip.primaryVehicleId || existing?.vehicleId || '',
        vehicleName: trip.vehicleDisplayName || existing?.vehicleName || '',
        plateNumber: trip.primaryVehiclePlate || existing?.plateNumber || '',
        driverId: trip.primaryDriverId || existing?.driverId || '',
        driverName: trip.primaryDriverName || existing?.driverName || '',
        deliveryRepId: trip.primaryRepId || existing?.deliveryRepId || '',
        deliveryRepName: trip.primaryRepName || existing?.deliveryRepName || '',
        orderIds: trip.orders.map((o) => o.id),
        orderSequencesSnapshot,
        dispatchStatus: nextDispatchStatus,
        columns: savedCols,
        tripSkuCostsByCol,
        clientRowsSnapshot: clientRows.map((r) => ({
          orderId: r.orderId,
          serial: r.serial,
          clientId: r.clientId,
          clientName: r.clientName,
          orderType: r.orderType,
          quantitiesByCol: r.quantitiesByCol,
        })),
        loadingWorkers,
        offloadingWorkers,
        dispatchNotes: dispatchNotes.trim(),
        returnHandshakeStatus: existing?.returnHandshakeStatus || 'none',
        returnByCol: nextReturnByCol,
        dispatchContentUpdatedAt: nowIso,
        dispatchHistory: nextDispatchHistory,
        dispatchDocVersions: nextDocVersions,
        auditTrail: [...(Array.isArray(existing?.auditTrail) ? existing.auditTrail : []), dispatchAuditEntry],
        dispatchedBy: existing?.dispatchedBy || actorId,
        dispatchedByName: existing?.dispatchedByName || actorName,
        dispatchedAt: existing?.dispatchedAt || nowIso,
        updatedBy: actorId,
        updatedByName: actorName,
        updatedAt: nowIso,
      };

      const supersedureMeta = isEditDispatch
        ? {
            reasonAr: planDrift.hasPlanDrift ? planDrift.summaryAr : 'تم تعديل بيان الصرف بعد الطباعة',
            reasonEn: planDrift.hasPlanDrift ? planDrift.summaryEn : 'Dispatch slip modified after printing',
          }
        : {};
      const actorMeta = currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null;

      if (usingAnyException && !isGeneralAdmin) {
        const requestFn = httpsCallable(functions, 'salesRequestDispatchExceptionApproval');
        await requestFn({
          tripId: trip.id,
          payload,
          isEditDispatch,
          supersedureMeta,
          bypassPalletPicking: effectiveBypass,
          allowInsufficientStockTempSave: effectiveTempSave,
          shortfallByCol: stockExceptionSummary.shortfallByCol,
          reason: exceptionReason.trim(),
          currentUser: actorMeta,
        });
        if (onSaved) onSaved({ ...payload, approvalRequestStatus: 'pending_admin_approval' }, { isApprovalRequest: true });
        onClose();
      } else {
        const confirmDispatchFn = httpsCallable(functions, 'salesConfirmTruckDispatch');
        const res = await confirmDispatchFn({
          tripId: trip.id,
          payload,
          isEditDispatch,
          supersedureMeta,
          bypassPalletPicking: effectiveBypass,
          allowInsufficientStockTempSave: effectiveTempSave,
          currentUser: actorMeta,
        });
        if (onSaved) onSaved({ ...payload, ...(res?.data || {}) }, { isImmediate: true });
        onClose();
      }
    } catch (err) {
      console.error('Error saving truck dispatch slip:', err);
      showAlert({ message: isAr ? `حدث خطأ أثناء حفظ بيان الصرف: ${err.message}` : `Error saving truck dispatch: ${err.message}`, variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleAssignDeferredPallets = async () => {
    if (!canConfirmDispatch || !palletAssignCheck.isReady) return;
    setIsSaving(true);
    try {
      const assignFn = httpsCallable(functions, 'salesAssignDeferredPallets');
      await assignFn({
        tripId: trip.id,
        palletPicksByCol,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      if (onSaved) onSaved({ id: trip.id, needsPalletizing: false }, { isPalletAssigned: true });
      onClose();
    } catch (err) {
      console.error('Error assigning deferred pallets:', err);
      showAlert({ message: isAr ? `تعذر حفظ تخصيص الباليتات: ${err.message}` : `Error assigning pallets: ${err.message}`, variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleResolveAdminApproval = async (decision) => {
    if (!isGeneralAdmin) return;
    setIsSaving(true);
    try {
      const resolveFn = httpsCallable(functions, 'salesResolveDispatchExceptionApproval');
      await resolveFn({
        tripId: trip.id,
        decision,
        reason: exceptionReason.trim(),
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
      if (onSaved) onSaved({ id: trip.id }, { isResolvedApproval: decision });
      onClose();
    } catch (err) {
      console.error('Error resolving dispatch approval:', err);
      showAlert({ message: isAr ? `تعذر تنفيذ قرار المسؤول العام: ${err.message}` : `Error resolving approval: ${err.message}`, variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden text-start animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5 text-teal-300 rtl:-scale-x-100" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-black">
                  {isAr
                    ? `بيان تحميل وصرف شاحنة — تحميل #${trip.loadingOrderNumber}`
                    : `Truck Loading & Dispatch Matrix — Trip #${trip.loadingOrderNumber}`}
                </h3>
                <span className="px-2 py-0.5 rounded-lg bg-white/10 text-teal-200 font-mono text-[11px] font-bold">
                  {trip.loadingDate}
                </span>
                {trip.isWarehouseConfirmed && (
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 text-[10px] font-black">
                    {isAr ? 'بوابة مخزن التام ✓' : 'FG Gate Confirmed ✓'}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-300 font-medium truncate mt-0.5 flex items-center gap-1.5 flex-wrap">
                <TruckNameBadge
                  vehicle={trip.vehicleObj}
                  name={trip.vehicleDisplayName}
                  plate={trip.plateNumber}
                  isAr={isAr}
                  showIcon={false}
                  nameClassName="text-slate-100 font-bold truncate"
                  copyClassName="text-slate-300 hover:text-white hover:bg-white/15"
                />
                {trip.primaryDriverName && <span>• {isAr ? 'السائق:' : 'Driver:'} {trip.primaryDriverName}</span>}
                {trip.primaryRepName && <span>• {isAr ? 'المندوب:' : 'Rep:'} {trip.primaryRepName}</span>}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-5">
          {/* Post-Dispatch Loading Plan Changes Delta Banner */}
          {trip.planDrift?.hasPlanDrift && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border-2 border-rose-300 text-xs text-rose-950 space-y-2">
              <div className="flex items-center gap-2 font-black text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {isAr
                    ? 'تنبيه: تم تعديل خطة التحميل لهذه الرحلة بعد اعتماد الصرف — راجع التعديلات أدناه ثم اعتمد التحديث:'
                    : 'Alert: Loading Plan changed after dispatch — review the differences below and re-confirm:'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {trip.planDrift.changes.map((ch, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-rose-200 text-[11px] font-bold text-rose-900"
                  >
                    <span>{isAr ? ch.labelAr : ch.labelEn}:</span>
                    {ch.oldValue && ch.oldValue !== '—' && (
                      <>
                        <span className="line-through text-slate-400 font-mono">{ch.oldValue}</span>
                        <span>→</span>
                      </>
                    )}
                    <span className="font-mono font-black text-rose-700">{ch.newValue}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Return Orders Info Note if trip also contains scheduled return orders */}
          {trip.returnOrders.length > 0 && (
            <div className="px-3.5 py-2.5 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center gap-2 font-bold">
              <ArrowDownLeft className="w-4 h-4 text-sky-600 shrink-0" />
              <span>
                {isAr
                  ? `تحتوي هذه الرحلة أيضاً على (${trip.returnOrders.length}) طلب مرتجع عميل — يتم تسجيلها ومطابقتها في نافذة استلام المرتجعات بعد العودة.`
                  : `This trip also includes ${trip.returnOrders.length} commercial client return order(s) handled inside Return / Receiving Inspection.`}
              </span>
            </div>
          )}

          {/* Matrix Toolbar: Quick Add Extra SKU Column */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700">
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {isAr
                  ? 'مصفوفة التحميل (الكميات الأساسية مقفلة وفق خطة التحميل المعتمدة)'
                  : 'Loading Matrix (Client order quantities are locked from Loading Plan)'}
              </span>
            </div>

            {canConfirmDispatch && extraColumnOptions.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  value={extraCatalogPick}
                  onChange={(e) => setExtraCatalogPick(e.target.value)}
                  className="text-xs font-bold bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 max-w-[260px] outline-none focus:border-teal-600"
                >
                  <option value="">
                    {isAr ? '+ إضافة صنف زيادات غير مدرج...' : '+ Add Extra-Only SKU Column...'}
                  </option>
                  {extraColumnOptions.map((o) => (
                    <option key={o.colKey} value={o.colKey}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!extraCatalogPick}
                  onClick={handleAddExtraColumn}
                  className="px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إدراج' : 'Add'}</span>
                </button>
              </div>
            )}
          </div>

          {/* CLIENT (ROWS) × PRODUCT / PACKING-OPTION (COLUMNS) MATRIX */}
          <div className="border border-slate-200 rounded-2xl overflow-x-auto shadow-2xs">
            <table className="w-full border-collapse text-xs text-start min-w-[680px]">
              <thead>
                <tr className="bg-slate-100/90 border-b border-slate-200">
                  <th className="py-2.5 px-3 text-start font-black text-slate-800 sticky start-0 bg-slate-100 z-10 min-w-[200px] border-e border-slate-200">
                    {isAr ? 'العميل / رقم الأمر' : 'Client / Order #'}
                  </th>
                  {columns.map((col) => {
                    const availShelf = getAvailableOnShelfForCol(col);
                    const rawOptDisp = isAr ? col.optionNameAr : (col.optionNameEn || col.optionNameAr);
                    const optDisp =
                      col.hasMultiplePackingOptions === false || isBannedDefaultPackingLabel(rawOptDisp)
                        ? ''
                        : rawOptDisp;
                    return (
                      <th key={col.colKey} className="py-2 px-2.5 text-center min-w-[130px] border-e border-slate-200/70 align-top">
                        <div className="flex flex-col items-center gap-1">
                          {col.imageFile && (
                            <img
                              src={col.imageFile}
                              alt=""
                              className="w-7 h-7 rounded-lg object-cover border border-slate-200 bg-white"
                            />
                          )}
                          <span className="font-extrabold text-slate-900 leading-tight text-[11px] line-clamp-2">
                            {isAr ? col.shortNameAr : col.shortNameEn}
                          </span>
                          {optDisp && (
                            <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-[10px] font-bold text-indigo-800">
                              {optDisp}
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-slate-400">
                            {col.optionCode} • {isAr ? 'متاح:' : 'Shelf:'} {fmtCtn(availShelf)}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                  <th className="py-2.5 px-3 text-center font-black text-slate-800 min-w-[100px] bg-slate-100">
                    {isAr ? 'الإجمالي' : 'Row Total'}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {clientRows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length + 2} className="py-6 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد أوامر بيع منصرفة بهذه الرحلة.' : 'No outbound client orders on this trip.'}
                    </td>
                  </tr>
                ) : (
                  clientRows.map((row) => (
                    <tr key={row.orderId} className="hover:bg-slate-50/70 transition">
                      <td className="py-2 px-3 sticky start-0 bg-white border-e border-slate-200 z-10">
                        {onOpenClientProfile && row.clientId ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenClientProfile({
                                clientId: row.clientId,
                                branchId: row.branchId || '',
                                branchName: row.branchName || '',
                              })
                            }
                            className="font-extrabold text-slate-900 hover:text-indigo-700 hover:underline text-xs truncate max-w-[220px] text-start block cursor-pointer"
                          >
                            {row.clientName}
                          </button>
                        ) : (
                          <div className="font-extrabold text-slate-900 text-xs truncate max-w-[220px]">
                            {row.clientName}
                          </div>
                        )}
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-[10px] font-bold text-slate-500">#{row.serial}</span>
                          <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${ORDER_TYPE_META[row.orderType]?.cls || ''}`}>
                            {isAr ? ORDER_TYPE_META[row.orderType]?.ar : ORDER_TYPE_META[row.orderType]?.en}
                          </span>
                        </div>
                      </td>

                      {columns.map((col) => {
                        const qty = Number(row.quantitiesByCol[col.colKey] || 0);
                        return (
                          <td key={col.colKey} className="py-2 px-2.5 text-center border-e border-slate-100 font-mono">
                            {qty > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-900 font-bold text-xs">
                                <Lock className="w-2.5 h-2.5 text-slate-400" />
                                {fmtCtn(qty)}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}

                      <td className="py-2 px-3 text-center font-mono font-black text-slate-900 bg-slate-50/50">
                        {fmtCtn(row.rowTotal)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* FOOTER ROWS: 1. Locked Totals -> 2. Trip Extras Inputs -> 3. Total Dispatched */}
              <tfoot className="border-t-2 border-slate-300">
                {/* 1. Locked Variant Totals */}
                <tr className="bg-slate-100/90 font-black text-slate-800">
                  <td className="py-2.5 px-3 sticky start-0 bg-slate-100 border-e border-slate-200 z-10">
                    <div className="flex items-center gap-1.5 text-xs">
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>{isAr ? 'إجمالي المطلوب (مقفل)' : 'Total Variant Qty (Locked)'}</span>
                    </div>
                  </td>
                  {columns.map((col) => (
                    <td key={col.colKey} className="py-2.5 px-2.5 text-center font-mono text-xs border-e border-slate-200">
                      {fmtCtn(col.lockedQty)}
                    </td>
                  ))}
                  <td className="py-2.5 px-3 text-center font-mono text-sm text-slate-900">
                    {fmtCtn(totalLockedAll)}
                  </td>
                </tr>

                {/* 2. Add Trip Extras */}
                <tr className="bg-teal-50/75 border-t border-teal-200">
                  <td className="py-2.5 px-3 sticky start-0 bg-teal-50 border-e border-teal-200 z-10">
                    <div className="flex items-center gap-1.5 text-xs font-black text-teal-900">
                      <Plus className="w-3.5 h-3.5 text-teal-600" />
                      <span>{isAr ? '+ زيادات الرحلة (Extras)' : '+ Trip Extras (Precaution)'}</span>
                    </div>
                    <span className="text-[10px] text-teal-700 font-medium block">
                      {isAr ? 'تُخصم مؤقتاً وتُتابع عند العودة' : 'Deducted & tracked for return'}
                    </span>
                  </td>
                  {columns.map((col) => {
                    const rawExt = extrasByCol[col.colKey];
                    const extVal = rawExt === undefined || rawExt === null || rawExt === '' || Number(rawExt) === 0 ? '' : rawExt;
                    const totalColNeed = roundQty((col.lockedQty || 0) + Number(extVal || 0));
                    const availShelf = getAvailableOnShelfForCol(col);
                    const exceedsShelf = Number(extVal || 0) > 0 && totalColNeed > availShelf;
                    return (
                      <td key={col.colKey} className="py-2 px-2 text-center border-e border-teal-200/70">
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          disabled={!canConfirmDispatch}
                          value={extVal}
                          placeholder="0"
                          onChange={(e) => {
                            const raw = e.target.value;
                            const val = raw === '' ? '' : Math.max(0, Number(raw) || 0);
                            setExtrasByCol((prev) => ({ ...prev, [col.colKey]: val }));
                          }}
                          className={`w-20 text-center font-mono text-xs font-black bg-white border rounded-xl py-1 px-2 outline-none focus:ring-2 ${
                            exceedsShelf
                              ? 'border-amber-400 text-amber-900 focus:ring-amber-200'
                              : 'border-teal-300 text-teal-900 focus:ring-teal-200'
                          }`}
                        />
                        {exceedsShelf && (
                          <div className="text-[10px] text-amber-700 font-bold mt-0.5">
                            {isAr ? 'يتجاوز رصيد المخزن' : 'Exceeds shelf'}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2.5 px-3 text-center font-mono font-black text-sm text-teal-800">
                    +{fmtCtn(totalExtrasAll)}
                  </td>
                </tr>

                {/* 3. Total Dispatched */}
                <tr className="bg-slate-900 text-white font-black">
                  <td className="py-2.5 px-3 sticky start-0 bg-slate-900 border-e border-slate-700 z-10 text-xs">
                    {isAr ? 'إجمالي المنصرف بالسيارة' : 'Total Dispatched on Truck'}
                  </td>
                  {columns.map((col) => {
                    const colTotal = roundQty((col.lockedQty || 0) + Number(extrasByCol[col.colKey] || 0));
                    return (
                      <td key={col.colKey} className="py-2.5 px-2.5 text-center font-mono text-sm text-emerald-300 border-e border-slate-800">
                        {fmtCtn(colTotal)}
                      </td>
                    );
                  })}
                  <td className="py-2.5 px-3 text-center font-mono text-base text-emerald-300">
                    {fmtCtn(totalDispatchedAll)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* MANUAL PALLET PICKING PER SKU (Strict Manual Selection for Exact COGS) */}
          <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/80 pb-2">
              <div>
                <div className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                  <PackageCheck className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'انتقاء الباليتات يدوياً لحساب التكلفة الفعلية (Manual Pallet Picking)'
                      : 'Manual Pallet Picking per SKU (Required for Exact COGS)'}
                  </span>
                </div>
                <div className="text-[10px] text-indigo-700 font-medium mt-0.5">
                  {isAr
                    ? 'حدد الكمية المسحوبة من كل باليتة يدوياً حتى يتطابق الإجمالي مع المنصرف بالسيارة، أو فعّل التجاوز بموافقة المسؤول العام.'
                    : 'Enter picked cartons per pallet manually until Total Picked equals Total Dispatched, or request General Admin exception.'}
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-xl text-[11px] font-black border ${
                  effectiveBypass || palletValidation.isValid
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-rose-100 text-rose-900 border-rose-300'
                }`}
              >
                {effectiveBypass
                  ? (isAr ? 'تجاوز الباليتات مفعّل (متوسط مرجح + سحب FIFO)' : 'Pallet Bypass ON (Weighted Cost + FIFO)')
                  : palletValidation.isValid
                  ? (isAr ? 'اكتمل انتقاء جميع الباليتات ✓' : 'All Pallets Allocated ✓')
                  : (isAr
                      ? `يتبقى استكمال (${palletValidation.invalidCols.length}) صنف`
                      : `${palletValidation.invalidCols.length} SKU(s) incomplete`)}
              </span>
            </div>

            {/* Needs Palletizing Banner */}
            {isNeedsPalletizingMode && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="text-amber-950">
                  <div className="font-black flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {isAr
                        ? 'هذا البيان موسوم كـ «يحتاج تخصيص باليتات» — يمكنك مراجعة/تبديل الباليتات أدناه ثم اعتماد التخصيص.'
                        : 'Flagged as «Needs Palletizing» — review or swap actual pallets below, then confirm assignment.'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSaving || !palletAssignCheck.isReady}
                  onClick={handleAssignDeferredPallets}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-[11px] font-black cursor-pointer"
                >
                  {isAr ? 'اعتماد تخصيص الباليتات وإغلاق العلامة ✓' : 'Confirm Assigned Pallets & Clear Flag ✓'}
                </button>
              </div>
            )}

            {/* Pending General Admin Approval Banner inside Modal */}
            {isPendingAdminApproval && (() => {
              const reqFlags = existing?.approvalRequestFlags || {};
              const reqShortMap = existing?.approvalShortfallByCol || {};
              const shortEntries = Object.entries(reqShortMap).filter(([, q]) => Number(q || 0) > 0.001);
              return (
                <div className="p-3 rounded-xl bg-purple-50 border border-purple-300 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="text-purple-950 space-y-1">
                    <div className="font-black flex flex-wrap items-center gap-1.5">
                      <Clock className="w-4 h-4 text-purple-600 shrink-0" />
                      <span>
                        {isAr
                          ? `طلب معلق بانتظار موافقة المسؤول العام (بواسطة: ${existing?.approvalRequestedByName || '—'})`
                          : `Pending General Admin Approval (Requested by: ${existing?.approvalRequestedByName || '—'})`}
                      </span>
                      {reqFlags.bypassPalletPicking && (
                        <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-950 border border-indigo-300 text-[10px] font-black">
                          {isAr ? 'تجاوز انتقاء الباليتات' : 'Bypass Pallet Picking'}
                        </span>
                      )}
                      {reqFlags.allowInsufficientStockTempSave && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-black">
                          {isAr
                            ? `نقص رصيد — حفظ مؤقت (عجز ${fmtCtn(existing?.approvalShortfallTotal || 0)})`
                            : `Stock Shortage — Temp Save (Short ${fmtCtn(existing?.approvalShortfallTotal || 0)})`}
                        </span>
                      )}
                    </div>
                    {shortEntries.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {shortEntries.map(([ck, q]) => {
                          const col = (existing?.pendingApprovalDraft?.payload?.columns || columns).find((c) => c.colKey === ck) || {};
                          return (
                            <span key={ck} className="px-2 py-0.5 rounded bg-white border border-amber-300 font-mono text-amber-950 font-bold">
                              {(isAr ? col.nameAr : col.nameEn) || col.optionCode || ck}: {isAr ? 'عجز' : 'Short'} {fmtCtn(q)}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {existing?.approvalRequestReason && (
                      <div className="text-[11px] text-purple-800">{existing.approvalRequestReason}</div>
                    )}
                  </div>
                  {isGeneralAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleResolveAdminApproval('reject')}
                        className="px-3 py-1.5 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-bold cursor-pointer"
                      >
                        {isAr ? 'رفض الطلب' : 'Reject'}
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleResolveAdminApproval('approve')}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isAr ? 'موافقة المسؤول العام وتنفيذ الصرف ✓' : 'Admin Approve & Execute ✓'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* General Admin Exceptions Controls: Bypass Pallets & Temp Save on Shortfall */}
            {canConfirmDispatch && (
              <div className="p-3 rounded-xl bg-white border border-indigo-200 space-y-2.5 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <label className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${effectiveBypass ? 'bg-indigo-50 border-indigo-400' : 'bg-slate-50/70 border-slate-200 hover:bg-slate-50'}`}>
                    <input
                      type="checkbox"
                      checked={bypassPalletPicking}
                      onChange={(e) => setBypassPalletPicking(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-indigo-600"
                    />
                    <div className="space-y-0.5">
                      <div className="font-black text-slate-900">
                        {isAr ? '1. تجاوز انتقاء الباليتات يدوياً (بموافقة المسؤول العام)' : '1. Bypass Manual Pallet Picking (Admin Approval)'}
                      </div>
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        {isAr
                          ? 'يستخدم المتوسط المرجح لتكلفة كل المخزون المتاح حالياً، يسحب FIFO تلقائياً، ويضع علامة «يحتاج تخصيص باليتات» للمراجعة لاحقاً.'
                          : 'Uses weighted cost of all existing stock, auto-deducts FIFO behind the scenes, and flags «Needs Palletizing» for later assignment.'}
                      </div>
                    </div>
                  </label>

                  <label className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition ${
                    !stockExceptionSummary.hasInsufficientStock
                      ? 'bg-slate-50/40 border-slate-200 opacity-60 cursor-not-allowed'
                      : effectiveTempSave
                        ? 'bg-amber-50 border-amber-400 cursor-pointer'
                        : 'bg-amber-50/40 border-amber-200 hover:bg-amber-50 cursor-pointer'
                  }`}>
                    <input
                      type="checkbox"
                      disabled={!stockExceptionSummary.hasInsufficientStock}
                      checked={allowInsufficientStockTempSave && stockExceptionSummary.hasInsufficientStock}
                      onChange={(e) => setAllowInsufficientStockTempSave(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-amber-600"
                    />
                    <div className="space-y-0.5">
                      <div className="font-black text-slate-900">
                        {isAr ? '2. حفظ مؤقت مع نقص الرصيد (خصم تلقائي عند التوريد)' : '2. Temp Save with Insufficient Stock (Auto-Deduct Later)'}
                      </div>
                      <div className="text-[11px] text-slate-600 leading-relaxed">
                        {stockExceptionSummary.hasInsufficientStock
                          ? isAr
                            ? `يوجد عجز إجمالي (${fmtCtn(stockExceptionSummary.totalShortfall)}). يخصم المتاح الآن جزئياً ويُعلّم كـ «معلق - نقص رصيد» للخصم التلقائي فور إضافة رصيد.`
                            : `Total shortfall: ${fmtCtn(stockExceptionSummary.totalShortfall)}. Partial-deducts available stock now, flags «Pending Stock Deduction», and auto-deducts when stock arrives.`
                          : isAr
                            ? 'الرصيد المتاح كافٍ لجميع الأصناف — لا حاجة للحفظ المؤقت.'
                            : 'Available stock is sufficient for all SKUs.'}
                      </div>
                    </div>
                  </label>
                </div>

                {usingAnyException && (
                  <div className="space-y-2 pt-1">
                    {effectiveBypass && (
                      <div className="p-2 rounded-lg bg-indigo-50/80 border border-indigo-200 text-[11px] text-indigo-950 flex flex-wrap gap-2">
                        <span className="font-black">{isAr ? 'معاينة المتوسط المرجح للمخزون:' : 'All-Stock Weighted Cost Preview:'}</span>
                        {effectiveColsWithTotals
                          .filter((c) => c.totalDispatchedQty > 0)
                          .map((c) => {
                            const wc = stockExceptionSummary.weightedCostByCol[c.colKey]?.weightedCostPerLarge || 0;
                            const sf = stockExceptionSummary.shortfallByCol[c.colKey] || 0;
                            return (
                              <span key={c.colKey} className="px-2 py-0.5 rounded bg-white border border-indigo-200 font-mono">
                                {c.optionCode || c.productCode}: {wc.toFixed(2)} {isAr ? 'ج.م' : 'EGP'}
                                {sf > 0 ? ` (${isAr ? 'عجز' : 'short'} ${fmtCtn(sf)})` : ''}
                              </span>
                            );
                          })}
                      </div>
                    )}
                    <input
                      type="text"
                      value={exceptionReason}
                      onChange={(e) => setExceptionReason(e.target.value)}
                      placeholder={
                        isAr
                          ? 'سبب أو ملاحظة طلب الاستثناء للمسؤول العام (اختياري)...'
                          : 'Optional note/reason for General Admin approval...'
                      }
                      className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="space-y-3">
              {effectiveColsWithTotals
                .filter((c) => c.totalDispatchedQty > 0)
                .map((col) => {
                  const res = palletValidation.colResultsByCol[col.colKey] || {
                    requiredQty: col.totalDispatchedQty,
                    pickedQty: 0,
                    remainingToPick: col.totalDispatchedQty,
                    weightedCostPerLarge: 0,
                    totalCost: 0,
                    isComplete: false,
                    reason: null,
                  };
                  const lots = availableLotsByCol[col.colKey] || [];
                  const pickMap = {};
                  (palletPicksByCol[col.colKey] || []).forEach((p) => {
                    pickMap[p.palletId] = p.pickedQtyLarge;
                  });
                  const totalAvailOnPallets = roundQty(
                    lots.reduce((s, l) => s + Number(l.remainingQtyLarge || 0), 0)
                  );

                  return (
                    <div
                      key={col.colKey}
                      className={`bg-white rounded-xl border p-3 space-y-2 ${
                        res.isComplete ? 'border-emerald-200' : 'border-rose-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-black text-slate-900">
                          {isAr ? col.nameAr : col.nameEn}{' '}
                          <span className="font-mono text-[10px] text-slate-500">[{col.optionCode}]</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono font-bold">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                            {isAr ? 'المطلوب:' : 'Req:'} {fmtCtn(res.requiredQty)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800">
                            {isAr ? 'المسحوب:' : 'Picked:'} {fmtCtn(res.pickedQty)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded ${
                              res.isComplete
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-rose-100 text-rose-900'
                            }`}
                          >
                            {res.isComplete
                              ? (isAr ? 'مطابق ✓' : 'Matched ✓')
                              : `${isAr ? 'الفرق:' : 'Diff:'} ${fmtCtn(res.remainingToPick)}`}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                            {isAr ? 'متوسط التكلفة:' : 'Avg Cost:'} {res.weightedCostPerLarge.toFixed(2)}{' '}
                            {isAr ? 'ج.م' : 'EGP'}
                          </span>
                        </div>
                      </div>

                      {lots.length === 0 ? (
                        <div className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                          {isAr
                            ? 'لا توجد باليتات مستلمة أو رصيد افتتاحي أو جرد معتمد متاح لهذا الصنف حالياً.'
                            : 'No accepted pallets, opening lots, or approved stocktake balance remaining for this SKU.'}
                        </div>
                      ) : (
                        <>
                          {totalAvailOnPallets + 0.001 < res.requiredQty && (
                            <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                              {isAr
                                ? `تحذير: إجمالي المتاح بالباليتات (${fmtCtn(totalAvailOnPallets)}) أقل من المطلوب (${fmtCtn(res.requiredQty)}).`
                                : `Warning: Total available on pallets (${fmtCtn(totalAvailOnPallets)}) is less than required (${fmtCtn(res.requiredQty)}).`}
                            </div>
                          )}
                          <div className="overflow-x-auto">
                            <table className="w-full text-[11px] border-collapse">
                              <thead>
                                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                  <th className="py-1.5 px-2 text-start">{isAr ? 'رقم الباليتة / اللوط' : 'Pallet / Lot ID'}</th>
                                  <th className="py-1.5 px-2 text-start">{isAr ? 'التشغيلة / الصلاحية' : 'Batch / Expiry'}</th>
                                  <th className="py-1.5 px-2 text-center">{isAr ? 'المتاح' : 'Available'}</th>
                                  <th className="py-1.5 px-2 text-center">{isAr ? 'تكلفة الوحدة' : 'Unit Cost'}</th>
                                  <th className="py-1.5 px-2 text-center">{isAr ? 'المسحوب يدوياً' : 'Manual Pick'}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {lots.map((lot) => {
                                  const pickedVal = pickMap[lot.palletId] ?? '';
                                  return (
                                    <tr key={lot.palletId} className={pickedVal > 0 ? 'bg-indigo-50/40' : ''}>
                                      <td className="py-1.5 px-2 font-mono font-bold text-slate-800">
                                        {lot.lotType === 'stocktake' ? (lot.palletNumber || lot.palletId) : lot.palletId}
                                        {lot.isReturnPallet && (
                                          <span className="ms-1.5 px-1 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px]">
                                            {isAr ? 'مرتجع' : 'RET'}
                                          </span>
                                        )}
                                        {lot.lotType === 'opening' && (
                                          <span className="ms-1.5 px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px]">
                                            OB
                                          </span>
                                        )}
                                        {lot.lotType === 'stocktake' && (
                                          <span className="ms-1.5 px-1 py-0.2 rounded bg-teal-100 text-teal-800 text-[10px]">
                                            {isAr ? 'جرد' : 'ST'}
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-1.5 px-2 text-slate-600">
                                        {lot.batchRangeDisplay || '—'} {lot.expDate ? `• ${lot.expDate}` : ''}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-mono font-bold text-emerald-700">
                                        {fmtCtn(lot.remainingQtyLarge)}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-mono font-bold text-slate-700">
                                        {Number(lot.costPerLarge || 0) > 0
                                          ? `${Number(lot.costPerLarge).toFixed(2)}`
                                          : <span className="text-amber-600">0.00</span>}
                                      </td>
                                      <td className="py-1.5 px-2 text-center">
                                        <div className="inline-flex items-center gap-1">
                                          <input
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            max={lot.remainingQtyLarge}
                                            step="any"
                                            disabled={!canConfirmDispatch}
                                            placeholder="0"
                                            value={pickedVal}
                                            onChange={(e) => handlePalletPickQtyChange(col.colKey, lot, e.target.value)}
                                            className="w-20 text-center font-mono text-xs font-black bg-white border border-indigo-300 rounded-lg py-0.5 px-1.5 outline-none focus:ring-2 focus:ring-indigo-200"
                                          />
                                          {canConfirmDispatch && res.remainingToPick > 0 && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const cur = Number(pickMap[lot.palletId] || 0);
                                                const fill = roundQty(
                                                  Math.min(lot.remainingQtyLarge, cur + res.remainingToPick)
                                                );
                                                handlePalletPickQtyChange(col.colKey, lot, fill);
                                              }}
                                              className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-indigo-100 text-indigo-800 text-[10px] font-bold cursor-pointer"
                                            >
                                              {isAr ? 'استكمال' : 'Fill'}
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>

          {/* DUAL LABOUR ROSTER & EFFORT % REGISTRATION */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LabourEffortRosterEditor
              titleAr="١. عمالة تحميل الشاحنة (بالمخزن)"
              titleEn="1. Warehouse Loading Crew"
              accentClass="teal"
              workers={loadingWorkers}
              onChange={setLoadingWorkers}
              workerPool={workerPool}
              disabled={!canConfirmDispatch}
              isAr={isAr}
            />
            <LabourEffortRosterEditor
              titleAr="٢. عمالة التفريغ والتوزيع (المرافقون للرحلة)"
              titleEn="2. Offloading / Accompanying Crew"
              accentClass="indigo"
              workers={offloadingWorkers}
              onChange={setOffloadingWorkers}
              workerPool={workerPool}
              disabled={!canConfirmDispatch}
              isAr={isAr}
            />
          </div>

          {/* Warehouse Loading & Dispatch Comments */}
          <div>
            <label className="text-[11px] font-bold text-slate-700 block mb-1">
              {isAr
                ? 'ملاحظات أمين المخزن عند التحميل والصرف (تظهر في إذن الصرف):'
                : 'Warehouse Loading & Dispatch Comments (printed on Dispatch Document):'}
            </label>
            <textarea
              rows={3}
              disabled={!canConfirmDispatch}
              value={dispatchNotes}
              onChange={(e) => setDispatchNotes(e.target.value)}
              placeholder={
                isAr
                  ? 'رقم السيل، حالة الشاحنة، تعليمات التحميل أو الزيادات، أي ملاحظات للسائق أو البوابة...'
                  : 'Seal #, truck condition, loading/extras instructions, remarks for driver or gate...'
              }
              className="w-full text-xs font-medium border border-slate-300 rounded-xl px-3 py-2 outline-none focus:border-teal-600 resize-y min-h-[72px]"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] font-bold text-slate-500 flex flex-wrap items-center gap-3">
            {!crewsValid && (
              <span className="text-rose-700">
                {isAr
                  ? 'يجب أن يساوي مجموع نسب مجهود العمالة 100% لكل مهمة مسجلة.'
                  : 'Worker effort percentages must total exactly 100% for each assigned crew.'}
              </span>
            )}
            {!stockCoversRequired && (
              <span className="text-amber-700">
                {isAr
                  ? `الرصيد المتاح غير كافٍ (العجز ${fmtCtn(stockExceptionSummary.totalShortfall)}) — فعّل «حفظ مؤقت مع نقص الرصيد» للمتابعة.`
                  : `Insufficient stock (shortfall ${fmtCtn(stockExceptionSummary.totalShortfall)}) — enable «Temp Save with Insufficient Stock» to proceed.`}
              </span>
            )}
            {!usingAnyException && !palletValidation.isValid && !stockExceptionSummary.hasInsufficientStock && (
              <span className="text-rose-700">
                {isAr
                  ? 'يجب انتقاء الباليتات يدوياً بنسبة 100% أو تفعيل «تجاوز انتقاء الباليتات» بموافقة المسؤول العام.'
                  : 'Pick pallets 100% manually or enable «Bypass Pallet Picking» with General Admin approval.'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            {canConfirmDispatch && (
              <button
                type="button"
                disabled={isSaving || !dispatchReady}
                onClick={handleConfirmDispatch}
                className={`px-5 py-2 rounded-xl text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:bg-slate-300 ${
                  usingAnyException && !isGeneralAdmin
                    ? 'bg-purple-600 hover:bg-purple-700'
                    : usingAnyException && isGeneralAdmin
                      ? 'bg-indigo-600 hover:bg-indigo-700'
                      : 'bg-teal-600 hover:bg-teal-700'
                }`}
              >
                {usingAnyException && !isGeneralAdmin ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : usingAnyException && isGeneralAdmin ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : (
                  <PackageCheck className="w-4 h-4" />
                )}
                <span>
                  {isSaving
                    ? (isAr ? 'جاري الحفظ...' : 'Saving...')
                    : usingAnyException && !isGeneralAdmin
                      ? (isAr ? 'إرسال طلب موافقة المسؤول العام' : 'Request General Admin Approval')
                      : usingAnyException && isGeneralAdmin
                        ? (isAr ? 'موافقة المسؤول العام وتأكيد الصرف ✓' : 'Admin Approve & Confirm Dispatch ✓')
                        : trip.isWarehouseConfirmed
                          ? (isAr ? 'تحديث بيان التحميل والصرف' : 'Update Dispatch Slip')
                          : (isAr ? 'اعتماد التحميل وبوابة المخزن' : 'Confirm Load & FG Gate ✓')}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

