import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { app, db, functions } from '../firebase';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
import { canAccessAction } from '../config/appArchitecture';
import { useNotification } from '../context/NotificationContext';
import { useCompanyProfile } from '../hooks/useCompanyProfile';
import FolderTabs from './FolderTabs';
import CopyableCode from './CopyableCode';
import HairlineEmptyState from './HairlineEmptyState';
import PeacockLoader from './PeacockLoader';
import SearchableSelect from './SearchableSelect';
import TollingCustodyPrintSlip from './TollingCustodyPrintSlip';
import {
  isStrategicItem,
  computeTollingSettlement,
  round2,
  roundQty,
} from '../utils/tollingHelpers';
import {
  Repeat,
  Plus,
  Printer,
  RotateCcw,
  ArrowDownLeft,
  Upload,
  X,
  CheckCircle2,
  BarChart3,
  Clock,
  FileText,
  Undo2,
  ShieldAlert,
  ExternalLink,
} from 'lucide-react';

const STATUS_BADGE = {
  open: { ar: 'مفتوحة', en: 'Open', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  partial: { ar: 'جزئية', en: 'Partial', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  closed: { ar: 'مقفلة', en: 'Closed', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  reversed: { ar: 'معكوسة', en: 'Reversed', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  posted: { ar: 'مرحّلة', en: 'Posted', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
};

function calcAgingDays(isoDate) {
  if (!isoDate) return 0;
  const dt = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return 0;
  const diffMs = Date.now() - dt.getTime();
  return Math.max(0, Math.floor(diffMs / 86400000));
}

export default function SupplierTollingMaster({ currentUser, permissions }) {
  const { i18n } = useTranslation();
  const isAr = (i18n.language || 'ar').startsWith('ar');
  const { showAlert, showConfirm, showToast } = useNotification();
  const { companyProfile } = useCompanyProfile();
  const companyName = isAr
    ? companyProfile?.nameAr || 'شركة الطاووس'
    : companyProfile?.nameEn || companyProfile?.nameAr || 'Al-Tawoos Co.';

  const isGeneralAdmin = currentUser?.role === 'general_admin' || currentUser?.isGeneralAdmin === true;
  const canDispatch = isGeneralAdmin || canAccessAction(permissions, 'tolling', 'canDispatchCustody', currentUser);
  const canReceive = isGeneralAdmin || canAccessAction(permissions, 'tolling', 'canReceiveTollingOutput', currentUser);
  const canReturn = isGeneralAdmin || canAccessAction(permissions, 'tolling', 'canReturnCustody', currentUser);
  const canReverse = isGeneralAdmin || canAccessAction(permissions, 'tolling', 'canApproveOrReverse', currentUser);

  const initialParams = useMemo(() => getScopedHashParams(['tolling']), []);
  const [subTab, setSubTab] = useState(() => {
    const s = initialParams.get('subTab');
    return ['custodies', 'dispatches', 'returns', 'reports'].includes(s) ? s : 'custodies';
  });

  useEffect(() => {
    syncTabHashParams(['tolling'], 'purchases', (params) => {
      params.set('subTab', subTab);
    });
  }, [subTab]);

  // Firestore Live Data
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [dispatches, setDispatches] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [returnsList, setReturnsList] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const u1 = onSnapshot(collection(db, 'items'), (snap) => {
      setItems(snap.docs.map((d) => ({ ...d.data(), code: d.id, id: d.id })));
    });
    const u2 = onSnapshot(collection(db, 'suppliers'), (snap) => {
      setSuppliers(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    });
    const u3 = onSnapshot(collection(db, 'warehouses'), (snap) => {
      setWarehouses(snap.docs.map((d) => ({ ...d.data(), id: d.id })).filter((w) => w.isActive !== false));
    });
    const u4 = onSnapshot(collection(db, 'supplier_tolling_dispatches'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => String(b.dispatchDate || '').localeCompare(String(a.dispatchDate || '')));
      setDispatches(list);
      setLoading(false);
    });
    const u5 = onSnapshot(collection(db, 'supplier_tolling_receipts'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => String(b.receiptDate || '').localeCompare(String(a.receiptDate || '')));
      setReceipts(list);
    });
    const u6 = onSnapshot(collection(db, 'supplier_tolling_returns'), (snap) => {
      const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      list.sort((a, b) => String(b.returnDate || '').localeCompare(String(a.returnDate || '')));
      setReturnsList(list);
    });
    return () => {
      u1(); u2(); u3(); u4(); u5(); u6();
    };
  }, []);

  // Modals State
  const [printDispatch, setPrintDispatch] = useState(null);
  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState(null);
  const [returnTarget, setReturnTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const scanInputRef = useRef(null);
  const [scanDispatchId, setScanDispatchId] = useState(null);

  // Dispatch Form (never pre-fill numeric fields with literal 0)
  const todayIso = new Date().toISOString().slice(0, 10);
  const [dForm, setDForm] = useState({
    dispatchDate: todayIso,
    expectedReturnDate: '',
    supplierId: '',
    variantCode: '',
    warehouse: 'WH-STRAT',
    lotNumber: '',
    dispatchedQty: '',
    fifoUnitCost: '',
    marketUnitPrice: '',
    allowedScrapPct: '',
    scrapDeductionBasis: 'fifo_cost',
    notes: '',
  });

  // Receive Output Form
  const [rForm, setRForm] = useState({
    receiptDate: todayIso,
    outputVariantCode: '',
    targetWarehouse: '',
    goodOutputQty: '',
    reportedScrapQty: '',
    blowingFeePerUnit: '',
    vatRate: '',
    whtRate: '',
    allowedScrapPct: '',
    scrapDeductionBasis: 'fifo_cost',
    supplierInvoiceNo: '',
    notes: '',
  });

  // Return Unused Form
  const [retForm, setRetForm] = useState({
    returnDate: todayIso,
    returnQty: '',
    targetWarehouse: '',
    notes: '',
  });

  // Derived Strategic Items & Dropdown Options
  const strategicItems = useMemo(
    () => items.filter((it) => !it.isDeleted && isStrategicItem(it)),
    [items]
  );

  const strategicVariantOptions = useMemo(() => {
    const out = [];
    strategicItems.forEach((it) => {
      const vars = Array.isArray(it.variations) && it.variations.length > 0 ? it.variations : [{ suffix: 'A', variantCode: `${it.code}-A`, stock: it.stock || 0 }];
      vars.forEach((v) => {
        const vCode = v.variantCode || `${it.code}-${v.suffix || 'A'}`;
        out.push({
          value: vCode,
          label: isAr ? (it.nameAr || it.code) : (it.nameEn || it.nameAr || it.code),
          sublabel: `${vCode} • ${isAr ? 'المتاح:' : 'Avail:'} ${Number(v.stock || 0).toLocaleString()} ${v.smallUnit || it.smallUnit || ''}`,
          itemCode: it.code,
          variantCode: vCode,
          availableStock: Number(v.stock || 0),
          defaultFifo: Number(v.openingUnitCost || it.openingUnitCost || 0) || '',
        });
      });
    });
    return out;
  }, [strategicItems, isAr]);

  const supplierOptions = useMemo(
    () =>
      suppliers.map((s) => ({
        value: s.id,
        label: s.name || s.taxpayerLegalName || s.id,
        sublabel: s.id,
      })),
    [suppliers]
  );

  const openCustodies = useMemo(
    () => dispatches.filter((d) => d.status === 'open' || d.status === 'partial'),
    [dispatches]
  );

  // KPIs
  const kpis = useMemo(() => {
    const openQty = roundQty(openCustodies.reduce((s, d) => s + (Number(d.remainingQty) || 0), 0));
    const openBookVal = round2(openCustodies.reduce((s, d) => s + (Number(d.remainingQty) || 0) * (Number(d.fifoUnitCost) || 0), 0));
    const openMarketVal = round2(openCustodies.reduce((s, d) => s + (Number(d.remainingQty) || 0) * (Number(d.marketUnitPrice) || 0), 0));
    const totalHedgingSavings = round2(
      receipts.filter((r) => r.status !== 'reversed').reduce((s, r) => s + (Number(r.hedgingSavings) || 0), 0)
    );
    return { openQty, openBookVal, openMarketVal, totalHedgingSavings };
  }, [openCustodies, receipts]);

  // Open Receive modal via URL deep-link from GoodsReceipt
  useEffect(() => {
    if (initialParams.get('modal') === 'receive' && canReceive && openCustodies.length > 0 && !receiveTarget) {
      openReceiveFor(openCustodies[0]);
    }
  }, [initialParams, openCustodies.length]);

  const openReceiveFor = (disp) => {
    const links = Array.isArray(disp.linkedUsableMaterials) ? disp.linkedUsableMaterials : [];
    const firstLink = links[0] || null;
    setReceiveTarget(disp);
    setRForm({
      receiptDate: todayIso,
      outputVariantCode: firstLink?.targetVariantCode || '',
      targetWarehouse: warehouses[0]?.code || warehouses[0]?.id || 'WH-01',
      goodOutputQty: '',
      reportedScrapQty: '',
      blowingFeePerUnit: '',
      vatRate: '',
      whtRate: '',
      allowedScrapPct: disp.allowedScrapPct > 0 ? String(disp.allowedScrapPct) : '',
      scrapDeductionBasis: disp.scrapDeductionBasis || 'fifo_cost',
      supplierInvoiceNo: '',
      notes: '',
    });
  };

  const receiveLinkedOptions = useMemo(() => {
    if (!receiveTarget) return [];
    const links = Array.isArray(receiveTarget.linkedUsableMaterials) ? receiveTarget.linkedUsableMaterials : [];
    if (links.length > 0) {
      return links.map((lk) => ({
        value: lk.targetVariantCode,
        label: isAr ? (lk.targetNameAr || lk.targetVariantCode) : (lk.targetNameEn || lk.targetNameAr || lk.targetVariantCode),
        sublabel: `${lk.targetVariantCode} • ${isAr ? 'معامل:' : 'Ratio:'} ${lk.conversionRatio || 1}`,
        itemCode: lk.targetItemCode,
        conversionRatio: Number(lk.conversionRatio) || 1,
      }));
    }
    return [];
  }, [receiveTarget, isAr]);

  const liveReceiveSettlement = useMemo(() => {
    if (!receiveTarget) return null;
    const chosen = receiveLinkedOptions.find((o) => o.value === rForm.outputVariantCode);
    return computeTollingSettlement({
      dispatchedQty: receiveTarget.remainingQty,
      goodOutputQty: Number(rForm.goodOutputQty) || 0,
      conversionRatio: chosen?.conversionRatio || 1,
      reportedScrapQty: Number(rForm.reportedScrapQty) || 0,
      allowedScrapPct: rForm.allowedScrapPct === '' ? Number(receiveTarget.allowedScrapPct || 0) : Number(rForm.allowedScrapPct),
      fifoUnitCost: receiveTarget.fifoUnitCost,
      marketUnitPrice: receiveTarget.marketUnitPrice,
      blowingFeePerUnit: Number(rForm.blowingFeePerUnit) || 0,
      scrapDeductionBasis: rForm.scrapDeductionBasis,
      vatRate: Number(rForm.vatRate) || 0,
      whtRate: Number(rForm.whtRate) || 0,
    });
  }, [receiveTarget, receiveLinkedOptions, rForm]);

  const handleSubmitDispatch = async (e) => {
    e.preventDefault();
    const chosenVar = strategicVariantOptions.find((o) => o.value === dForm.variantCode);
    const chosenSup = suppliers.find((s) => s.id === dForm.supplierId);
    if (!chosenVar || !chosenSup || !(Number(dForm.dispatchedQty) > 0)) {
      showAlert({ message: isAr ? 'يرجى اختيار المورد والخامة الاستراتيجية والكمية.' : 'Select supplier, strategic item, and positive qty.', variant: 'warning' });
      return;
    }
    setSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'inventoryDispatchTollingMaterial');
      await fn({
        ...dForm,
        itemCode: chosenVar.itemCode,
        supplierName: chosenSup.name || chosenSup.taxpayerLegalName || chosenSup.id,
        dispatchedQty: Number(dForm.dispatchedQty),
        fifoUnitCost: Number(dForm.fifoUnitCost) || 0,
        marketUnitPrice: Number(dForm.marketUnitPrice) || 0,
        allowedScrapPct: dForm.allowedScrapPct === '' ? 0 : Number(dForm.allowedScrapPct),
      });
      setShowDispatchModal(false);
      showToast?.({ message: isAr ? 'تم تسجيل إذن تسليم العهدة وترحيل القيد.' : 'Custody dispatch posted.', variant: 'success' });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر تسجيل إذن التسليم.' : 'Failed to dispatch custody.'), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReceive = async (e) => {
    e.preventDefault();
    if (!receiveTarget || !rForm.outputVariantCode || !(Number(rForm.goodOutputQty) > 0)) {
      showAlert({ message: isAr ? 'يرجى اختيار الخامة المستلمة وإدخال الكمية السليمة.' : 'Select linked output and positive good qty.', variant: 'warning' });
      return;
    }
    const chosen = receiveLinkedOptions.find((o) => o.value === rForm.outputVariantCode);
    setSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'inventoryReceiveTollingOutput');
      await fn({
        dispatchId: receiveTarget.id,
        outputItemCode: chosen?.itemCode || '',
        outputVariantCode: rForm.outputVariantCode,
        conversionRatio: chosen?.conversionRatio || 1,
        targetWarehouse: rForm.targetWarehouse || 'WH-01',
        goodOutputQty: Number(rForm.goodOutputQty),
        reportedScrapQty: Number(rForm.reportedScrapQty) || 0,
        blowingFeePerUnit: Number(rForm.blowingFeePerUnit) || 0,
        vatRate: Number(rForm.vatRate) || 0,
        whtRate: Number(rForm.whtRate) || 0,
        allowedScrapPct: rForm.allowedScrapPct === '' ? undefined : Number(rForm.allowedScrapPct),
        scrapDeductionBasis: rForm.scrapDeductionBasis,
        receiptDate: rForm.receiptDate,
        supplierInvoiceNo: rForm.supplierInvoiceNo,
        notes: rForm.notes,
      });
      setReceiveTarget(null);
      showToast?.({ message: isAr ? 'تم استلام الإنتاج المصنّع وتسوية العهدة والقيد بنجاح.' : 'Tolling output received & settled.', variant: 'success' });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر استلام الإنتاج المصنّع.' : 'Failed to receive tolling output.'), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReturn = async (e) => {
    e.preventDefault();
    if (!returnTarget || !(Number(retForm.returnQty) > 0)) return;
    setSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'inventoryReturnTollingMaterial');
      await fn({
        dispatchId: returnTarget.id,
        returnQty: Number(retForm.returnQty),
        returnDate: retForm.returnDate,
        targetWarehouse: retForm.targetWarehouse || returnTarget.warehouse,
        notes: retForm.notes,
      });
      setReturnTarget(null);
      showToast?.({ message: isAr ? 'تم استرداد الخامات غير المستخدمة بنجاح.' : 'Unused custody returned.', variant: 'success' });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر استرداد العهدة.' : 'Failed to return custody.'), variant: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (docType, docId) => {
    const ok = await showConfirm({
      message: isAr ? `هل تريد عكس المستند (${docId}) وإلغاء أثره المخزني والمحاسبي؟` : `Reverse ${docId} and revert stock & GL?`,
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const fn = httpsCallable(functions, 'inventoryReverseTollingDocument');
      await fn({ docType, docId, reason: 'User reversal' });
      showToast?.({ message: isAr ? 'تم عكس المستند بنجاح.' : 'Document reversed.', variant: 'success' });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر عكس المستند.' : 'Failed to reverse document.'), variant: 'error' });
    }
  };

  const handleUploadScan = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !scanDispatchId) return;
    const disp = dispatches.find((d) => d.id === scanDispatchId);
    if (!disp) return;
    try {
      const path = `tolling_custody_scans/${scanDispatchId}/${Date.now()}_${file.name}`;
      const sRef = storageRef(getStorage(app), path);
      await uploadBytes(sRef, file);
      const url = await getDownloadURL(sRef);
      const nextAtts = [
        ...(Array.isArray(disp.attachments) ? disp.attachments : []),
        { name: file.name, url, uploadedAt: new Date().toISOString() },
      ];
      const fn = httpsCallable(functions, 'inventoryUpdateTollingDispatchAttachments');
      await fn({ dispatchId: scanDispatchId, attachments: nextAtts });
      showToast?.({ message: isAr ? 'تم إرفاق صورة إقرار الاستلام الموقع.' : 'Signed acknowledgment uploaded.', variant: 'success' });
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر رفع الملف.' : 'Upload failed.'), variant: 'error' });
    } finally {
      setScanDispatchId(null);
    }
  };

  const tabs = [
    { id: 'custodies', label: isAr ? 'العهد المفتوحة' : 'Open Custodies', icon: Clock, count: openCustodies.length },
    { id: 'dispatches', label: isAr ? 'أذون التسليم' : 'Dispatches', icon: FileText, count: dispatches.length },
    { id: 'returns', label: isAr ? 'المرتجعات' : 'Returns', icon: Undo2, count: returnsList.length },
    { id: 'reports', label: isAr ? 'التغطية ووفورات التحوط' : 'Coverage & ROI', icon: BarChart3 },
  ];

  if (loading) return <PeacockLoader />;

  return (
    <div className="space-y-4">
      <input
        ref={scanInputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={handleUploadScan}
      />

      {/* Top Action Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
            <Repeat className="w-5 h-5 text-indigo-700" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">
              {isAr ? 'التصنيع لدى الغير / المخزون الاستراتيجي' : 'Strategic Stock & Supplier Tolling'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'إدارة خامات التحوط (S) • عهد الموردين (1020205) • التسوية بالـ FIFO بدون فواتير بيع'
                : 'Manage S-flagged reserve stock • Supplier custody (1020205) • FIFO settlement'}
            </p>
          </div>
        </div>
        {canDispatch && (
          <button
            type="button"
            onClick={() => {
              setDForm({
                dispatchDate: todayIso,
                expectedReturnDate: '',
                supplierId: '',
                variantCode: '',
                warehouse: warehouses.find((w) => String(w.code || w.id).toUpperCase().includes('STRAT'))?.code || warehouses[0]?.code || 'WH-STRAT',
                lotNumber: '',
                dispatchedQty: '',
                fifoUnitCost: '',
                marketUnitPrice: '',
                allowedScrapPct: '',
                scrapDeductionBasis: 'fifo_cost',
                notes: '',
              });
              setShowDispatchModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            <span>{isAr ? 'إذن تسليم عهدة جديد' : 'New Custody Dispatch'}</span>
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-bold text-slate-500">{isAr ? 'إجمالي الرصيد بعهدة الموردين' : 'Open Custody Qty'}</div>
          <div className="text-xl font-black font-mono text-slate-900 mt-1">{kpis.openQty.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-bold text-slate-500">{isAr ? 'القيمة الدفترية (حـ/ 1020205)' : 'Book Value (1020205)'}</div>
          <div className="text-xl font-black font-mono text-indigo-700 mt-1">{kpis.openBookVal.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-bold text-slate-500">{isAr ? 'القيمة السوقية المعرّضة (مرجعي)' : 'Market Exposure (Memo)'}</div>
          <div className="text-xl font-black font-mono text-amber-700 mt-1">{kpis.openMarketVal.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}</div>
        </div>
        <div className="bg-emerald-50 rounded-xl border border-emerald-200 p-3.5">
          <div className="text-[11px] font-bold text-emerald-800">{isAr ? 'إجمالي وفورات التحوط المحققة' : 'Realized Hedging Savings'}</div>
          <div className="text-xl font-black font-mono text-emerald-700 mt-1">{kpis.totalHedgingSavings.toLocaleString()} {isAr ? 'ج.م' : 'EGP'}</div>
        </div>
      </div>

      {/* Subtabs */}
      <FolderTabs tabs={tabs} activeId={subTab} onChange={setSubTab} ariaLabel={isAr ? 'تبويبات التصنيع لدى الغير' : 'Tolling subtabs'} />

      {/* SUBTAB 1: OPEN CUSTODIES */}
      {subTab === 'custodies' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {openCustodies.length === 0 ? (
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد عهد مفتوحة حالياً لدى الموردين' : 'No open supplier custodies'}
              subtitle={isAr ? 'اضغط «إذن تسليم عهدة جديد» لإرسال خامات استراتيجية (S) لمصنع المورد.' : 'Create a new custody dispatch to send strategic materials to a supplier.'}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الإذن / المورد' : 'Dispatch / Supplier'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الخامة الاستراتيجية' : 'Strategic Item'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'المسلّم / المتبقي' : 'Sent / Remaining'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'العمر' : 'Age'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'التغطية' : 'Progress'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {openCustodies.map((d) => {
                    const pct = d.dispatchedQty > 0 ? Math.min(100, Math.round(((d.dispatchedQty - d.remainingQty) / d.dispatchedQty) * 100)) : 0;
                    const age = calcAgingDays(d.dispatchDate);
                    const st = STATUS_BADGE[d.status] || STATUS_BADGE.open;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <CopyableCode code={d.id} className="font-bold text-slate-900" />
                          <div className="text-[11px] font-bold text-slate-700 mt-0.5">{d.supplierName}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{isAr ? d.itemNameAr : d.itemNameEn}</div>
                          <div className="text-[10px] font-mono text-slate-500">{d.variantCode}</div>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono">
                          <span className="text-slate-500">{Number(d.dispatchedQty).toLocaleString()}</span>
                          <span className="mx-1 text-slate-300">/</span>
                          <span className="font-black text-indigo-700">{Number(d.remainingQty).toLocaleString()}</span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.cls}`}>
                            {age} {isAr ? 'يوم' : 'd'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 w-28">
                          <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="text-[10px] font-mono text-center text-slate-500 mt-0.5">{pct}%</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center justify-center gap-1">
                            {canReceive && (
                              <button
                                type="button"
                                onClick={() => openReceiveFor(d)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                              >
                                <ArrowDownLeft className="w-3 h-3" />
                                <span>{isAr ? 'استلام' : 'Receive'}</span>
                              </button>
                            )}
                            {canReturn && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReturnTarget(d);
                                  setRetForm({ returnDate: todayIso, returnQty: '', targetWarehouse: d.warehouse || '', notes: '' });
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[10px] font-bold cursor-pointer"
                              >
                                <Undo2 className="w-3 h-3" />
                                <span>{isAr ? 'مرتجع' : 'Return'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintDispatch(d)}
                              title={isAr ? 'طباعة إذن التسليم وإقرار العهدة' : 'Print Custody Note'}
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {canDispatch && (
                              <button
                                type="button"
                                onClick={() => {
                                  setScanDispatchId(d.id);
                                  scanInputRef.current?.click();
                                }}
                                title={isAr ? 'رفع صورة الإقرار الموقع' : 'Upload Signed Scan'}
                                className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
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
          )}
        </div>
      )}

      {/* SUBTAB 2: DISPATCHES HISTORY */}
      {subTab === 'dispatches' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="py-2.5 px-3 text-start">{isAr ? 'الإذن' : 'ID'}</th>
                  <th className="py-2.5 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="py-2.5 px-3 text-start">{isAr ? 'المورد' : 'Supplier'}</th>
                  <th className="py-2.5 px-3 text-start">{isAr ? 'الخامة' : 'Item'}</th>
                  <th className="py-2.5 px-3 text-center">{isAr ? 'المسلّم' : 'Qty'}</th>
                  <th className="py-2.5 px-3 text-center">{isAr ? 'FIFO' : 'FIFO'}</th>
                  <th className="py-2.5 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="py-2.5 px-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dispatches.map((d) => {
                  const st = STATUS_BADGE[d.status] || STATUS_BADGE.open;
                  return (
                    <tr key={d.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3">
                        <CopyableCode code={d.id} />
                        {Array.isArray(d.attachments) && d.attachments.length > 0 && (
                          <a href={d.attachments[d.attachments.length - 1].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-700 ms-1 hover:underline">
                            <ExternalLink className="w-3 h-3" />
                            <span>{d.attachments.length}</span>
                          </a>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono">{d.dispatchDate}</td>
                      <td className="py-2 px-3 font-bold">{d.supplierName}</td>
                      <td className="py-2 px-3">{isAr ? d.itemNameAr : d.itemNameEn}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold">{Number(d.dispatchedQty).toLocaleString()}</td>
                      <td className="py-2 px-3 text-center font-mono">{Number(d.fifoUnitCost || 0).toFixed(2)}</td>
                      <td className="py-2 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.cls}`}>
                          {isAr ? st.ar : st.en}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" onClick={() => setPrintDispatch(d)} className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer" title={isAr ? 'طباعة' : 'Print'}>
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {canReverse && d.status === 'open' && Number(d.consumedQty || 0) === 0 && Number(d.returnedQty || 0) === 0 && (
                            <button type="button" onClick={() => handleReverse('dispatch', d.id)} className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer" title={isAr ? 'عكس' : 'Reverse'}>
                              <RotateCcw className="w-3.5 h-3.5" />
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
        </div>
      )}

      {/* SUBTAB 3: RETURNS */}
      {subTab === 'returns' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {returnsList.length === 0 ? (
            <HairlineEmptyState
              isAr={isAr}
              title={isAr ? 'لا توجد مرتجعات عهد مسجلة' : 'No custody returns yet'}
              subtitle={isAr ? 'ستظهر هنا أي خامات استراتيجية مستردة من الموردين.' : 'Any unused strategic materials returned from suppliers will appear here.'}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'رقم المرتجع' : 'Return ID'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الإذن الأصلي' : 'Dispatch'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'المورد' : 'Supplier'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'الكمية المستردة' : 'Qty'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'القيمة' : 'FIFO Value'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="py-2.5 px-3 text-center">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {returnsList.map((rt) => {
                    const st = STATUS_BADGE[rt.status] || STATUS_BADGE.posted;
                    return (
                      <tr key={rt.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3"><CopyableCode code={rt.id} /></td>
                        <td className="py-2 px-3"><CopyableCode code={rt.dispatchId} /></td>
                        <td className="py-2 px-3 font-bold">{rt.supplierName}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold">{Number(rt.returnQty).toLocaleString()}</td>
                        <td className="py-2 px-3 text-center font-mono">{Number(rt.totalFifoValue || 0).toLocaleString()}</td>
                        <td className="py-2 px-3 text-center"><span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.cls}`}>{isAr ? st.ar : st.en}</span></td>
                        <td className="py-2 px-3 text-center">
                          {canReverse && rt.status !== 'reversed' && (
                            <button type="button" onClick={() => handleReverse('return', rt.id)} className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer">
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: REPORTS (Coverage & Hedging ROI) */}
      {subTab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              {isAr ? 'تغطية الخامات القابلة للاستخدام من المخزون الاستراتيجي' : 'Linked Bottle Effective Coverage'}
            </h3>
            {strategicItems.length === 0 ? (
              <p className="text-xs text-slate-500">{isAr ? 'لا توجد خامات استراتيجية (S) معرفة بعد في دليل الخامات.' : 'No S-flagged strategic items defined yet.'}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="py-2 px-3 text-start">{isAr ? 'الخامة الاستراتيجية' : 'Strategic Item'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'بالمخزن (1020204)' : 'In-House'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'لدى الموردين (1020205)' : 'At Suppliers'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'التغطية المكافئة للخامات المرتبطة' : 'Equivalent Usable Coverage'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {strategicItems.map((it) => {
                      const inHouse = Number(it.stock || 0);
                      const atSupp = openCustodies.filter((d) => d.itemCode === it.code).reduce((s, d) => s + Number(d.remainingQty || 0), 0);
                      const totalAvail = roundQty(inHouse + atSupp);
                      const links = Array.isArray(it.linkedUsableMaterials) ? it.linkedUsableMaterials : [];
                      return (
                        <tr key={it.code}>
                          <td className="py-2 px-3 font-bold">{isAr ? it.nameAr : it.nameEn} <span className="font-mono text-[10px] text-slate-400">({it.code})</span></td>
                          <td className="py-2 px-3 text-center font-mono font-bold">{inHouse.toLocaleString()}</td>
                          <td className="py-2 px-3 text-center font-mono font-bold text-indigo-700">{atSupp.toLocaleString()}</td>
                          <td className="py-2 px-3">
                            {links.length === 0 ? '—' : links.map((lk, idx) => (
                              <div key={idx} className="text-[11px] font-semibold text-emerald-800">
                                {isAr ? lk.targetNameAr : lk.targetNameEn}: <span className="font-mono font-black">{Math.floor(totalAvail / (Number(lk.conversionRatio) || 1)).toLocaleString()}</span>
                              </div>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              {isAr ? 'سجل الاستلامات ووفورات التحوط (ROI)' : 'Tolling Receipts & Hedging ROI'}
            </h3>
            {receipts.length === 0 ? (
              <p className="text-xs text-slate-500">{isAr ? 'لا توجد استلامات تصنيع لدى الغير بعد.' : 'No tolling receipts posted yet.'}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="py-2 px-3 text-start">{isAr ? 'الاستلام' : 'Receipt'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'المورد' : 'Supplier'}</th>
                      <th className="py-2 px-3 text-start">{isAr ? 'العبوة المستلمة' : 'Output'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'السليم / الهالك' : 'Good / Scrap'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'تكلفة الوحدة' : 'Unit Cost'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'وفر التحوط' : 'Hedging Savings'}</th>
                      <th className="py-2 px-3 text-center">{isAr ? 'إجراء' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receipts.map((rc) => (
                      <tr key={rc.id}>
                        <td className="py-2 px-3"><CopyableCode code={rc.id} /></td>
                        <td className="py-2 px-3 font-bold">{rc.supplierName}</td>
                        <td className="py-2 px-3">{isAr ? rc.outputNameAr : rc.outputNameEn}</td>
                        <td className="py-2 px-3 text-center font-mono">{Number(rc.goodOutputQty).toLocaleString()} / {Number(rc.totalScrapQty).toLocaleString()}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold">{Number(rc.bottleUnitCost || 0).toFixed(2)}</td>
                        <td className="py-2 px-3 text-center font-mono font-black text-emerald-700">{Number(rc.hedgingSavings || 0).toLocaleString()}</td>
                        <td className="py-2 px-3 text-center">
                          {canReverse && rc.status !== 'reversed' && (
                            <button type="button" onClick={() => handleReverse('receipt', rc.id)} className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer">
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Print Slip Modal */}
      {printDispatch && (
        <TollingCustodyPrintSlip
          dispatch={printDispatch}
          companyName={companyName}
          onClose={() => setPrintDispatch(null)}
        />
      )}

      {/* New Custody Dispatch Modal */}
      {showDispatchModal && createPortal(
        <div role="dialog" aria-modal="true" dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <form onSubmit={handleSubmitDispatch} className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-black">{isAr ? 'إذن تسليم خامة استراتيجية بعهدة مورد' : 'New Strategic Custody Dispatch'}</h3>
              <button type="button" onClick={() => setShowDispatchModal(false)} className="p-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المورد (مصنع التصنيع) *' : 'Supplier *'}</label>
                <SearchableSelect isAr={isAr} allowWrap value={dForm.supplierId} options={supplierOptions} onChange={(v) => setDForm({ ...dForm, supplierId: v || '' })} placeholder={isAr ? 'اختر المورد...' : 'Select supplier...'} />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الخامة الاستراتيجية (S) *' : 'Strategic Item (S) *'}</label>
                <SearchableSelect
                  isAr={isAr}
                  allowWrap
                  value={dForm.variantCode}
                  options={strategicVariantOptions}
                  placeholder={isAr ? 'اختر الخامة الاستراتيجية...' : 'Select S-flagged material...'}
                  onChange={(v) => {
                    const picked = strategicVariantOptions.find((o) => o.value === v);
                    setDForm({ ...dForm, variantCode: v || '', fifoUnitCost: picked?.defaultFifo ? String(picked.defaultFifo) : '' });
                  }}
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكمية المسلّمة *' : 'Dispatched Qty *'}</label>
                  <input type="number" min="0.001" step="any" required placeholder="0" value={dForm.dispatchedQty} onChange={(e) => setDForm({ ...dForm, dispatchedQty: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تكلفة FIFO (داخلي)' : 'FIFO Cost (Internal)'}</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={dForm.fifoUnitCost} onChange={(e) => setDForm({ ...dForm, fifoUnitCost: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'السعر السوقي المرجعي' : 'Market Price (Memo)'}</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={dForm.marketUnitPrice} onChange={(e) => setDForm({ ...dForm, marketUnitPrice: e.target.value })} className="w-full p-2 border border-amber-300 bg-amber-50/40 rounded-lg font-mono font-bold" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'نسبة الهالك المسموح %' : 'Allowed Scrap %'}</label>
                  <input type="number" min="0" max="100" step="0.1" placeholder="0" value={dForm.allowedScrapPct} onChange={(e) => setDForm({ ...dForm, allowedScrapPct: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'أساس خصم الهالك الزائد' : 'Scrap Deduction Basis'}</label>
                  <select value={dForm.scrapDeductionBasis} onChange={(e) => setDForm({ ...dForm, scrapDeductionBasis: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-bold bg-white">
                    <option value="fifo_cost">{isAr ? 'التكلفة الفعلية FIFO (الافتراضي)' : 'Actual FIFO Cost (Default)'}</option>
                    <option value="market_price">{isAr ? 'السعر السوقي الاستبدالي (استثنائي)' : 'Market Price Override'}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ التسليم' : 'Dispatch Date'}</label>
                  <input type="date" value={dForm.dispatchDate} onChange={(e) => setDForm({ ...dForm, dispatchDate: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم اللوط (اختياري)' : 'Lot / Batch #'}</label>
                  <input type="text" placeholder="LOT-..." value={dForm.lotNumber} onChange={(e) => setDForm({ ...dForm, lotNumber: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setShowDispatchModal(false)} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="submit" disabled={submitting} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50">{submitting ? '...' : isAr ? 'ترحيل إذن التسليم' : 'Post Dispatch'}</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Receive Tolling Output Modal */}
      {receiveTarget && createPortal(
        <div role="dialog" aria-modal="true" dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <form onSubmit={handleSubmitReceive} className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-emerald-800 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-black">{isAr ? 'استلام خامات مصنّعة وتسوية العهدة' : 'Receive Converted Output & Settle Custody'}</h3>
                <p className="text-[11px] text-emerald-100">{receiveTarget.id} • {receiveTarget.supplierName} • {isAr ? 'المتبقي:' : 'Remaining:'} {Number(receiveTarget.remainingQty).toLocaleString()}</p>
              </div>
              <button type="button" onClick={() => setReceiveTarget(null)} className="p-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs overflow-y-auto flex-1">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الخامة القابلة للاستخدام المستلمة (مرتبطة بالاسم) *' : 'Linked Usable Material Received *'}</label>
                {receiveLinkedOptions.length === 0 ? (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>{isAr ? 'لا توجد خامات مرتبطة بهذا الصنف الاستراتيجي في دليل الخامات.' : 'No linked usable materials configured on this strategic item.'}</span>
                  </div>
                ) : (
                  <SearchableSelect isAr={isAr} allowWrap value={rForm.outputVariantCode} options={receiveLinkedOptions} onChange={(v) => setRForm({ ...rForm, outputVariantCode: v || '' })} placeholder={isAr ? 'اختر الخامة المستلمة...' : 'Select output material...'} />
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكمية السليمة *' : 'Good Qty *'}</label>
                  <input type="number" min="0.001" step="any" required placeholder="0" value={rForm.goodOutputQty} onChange={(e) => setRForm({ ...rForm, goodOutputQty: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الهالك / العجز' : 'Scrap Qty'}</label>
                  <input type="number" min="0" step="any" placeholder="0" value={rForm.reportedScrapQty} onChange={(e) => setRForm({ ...rForm, reportedScrapQty: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'أجر التصنيع / وحدة' : 'Blowing Fee / unit'}</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={rForm.blowingFeePerUnit} onChange={(e) => setRForm({ ...rForm, blowingFeePerUnit: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'أساس خصم الهالك' : 'Scrap Basis'}</label>
                  <select value={rForm.scrapDeductionBasis} onChange={(e) => setRForm({ ...rForm, scrapDeductionBasis: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg bg-white font-bold">
                    <option value="fifo_cost">FIFO</option>
                    <option value="market_price">{isAr ? 'سوقي' : 'Market'}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ض.ق.م % (إجمالي الأجر)' : 'VAT % (Gross Fee)'}</label>
                  <input type="number" min="0" max="100" step="0.1" placeholder="14" value={rForm.vatRate} onChange={(e) => setRForm({ ...rForm, vatRate: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'ض.خصم % (إجمالي الأجر)' : 'WHT % (Gross Fee)'}</label>
                  <input type="number" min="0" max="100" step="0.1" placeholder="1" value={rForm.whtRate} onChange={(e) => setRForm({ ...rForm, whtRate: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المستودع المستلم' : 'Warehouse'}</label>
                  <select value={rForm.targetWarehouse} onChange={(e) => setRForm({ ...rForm, targetWarehouse: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg bg-white font-bold">
                    {warehouses.map((w) => <option key={w.id} value={w.code || w.id}>{w.code} - {isAr ? w.nameAr : w.nameEn || w.nameAr}</option>)}
                  </select>
                </div>
              </div>

              {liveReceiveSettlement && Number(rForm.goodOutputQty) > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div><span className="text-slate-600 block">{isAr ? 'تكلفة العبوة (1020201)' : 'Bottle Unit Cost'}</span><strong className="font-mono text-emerald-900">{liveReceiveSettlement.bottleUnitCost.toFixed(2)} ج.م</strong></div>
                  <div><span className="text-slate-600 block">{isAr ? 'إجمالي الخامات (1020205)' : 'Cleared (1020205)'}</span><strong className="font-mono">{liveReceiveSettlement.totalClearedFifoValue.toLocaleString()}</strong></div>
                  <div><span className="text-slate-600 block">{isAr ? 'خصم الهالك الزائد' : 'Scrap Deduction'}</span><strong className="font-mono text-rose-700">{liveReceiveSettlement.scrapDeductionAmount.toLocaleString()}</strong></div>
                  <div><span className="text-slate-600 block">{isAr ? 'صافي مستحق المورد' : 'Net Payable'}</span><strong className="font-mono text-indigo-900">{liveReceiveSettlement.netSupplierPayable.toLocaleString()}</strong></div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button type="button" onClick={() => setReceiveTarget(null)} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="submit" disabled={submitting} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"><CheckCircle2 className="w-4 h-4" /><span>{submitting ? '...' : isAr ? 'اعتماد الاستلام والتسوية' : 'Post Tolling Receipt'}</span></button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Return Unused Modal */}
      {returnTarget && createPortal(
        <div role="dialog" aria-modal="true" dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[130] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <form onSubmit={handleSubmitReturn} className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 bg-amber-700 text-white flex items-center justify-between">
              <h3 className="text-sm font-black">{isAr ? 'استرداد خامات غير مستخدمة من المورد' : 'Return Unused Custody'}</h3>
              <button type="button" onClick={() => setReturnTarget(null)} className="p-1 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">{returnTarget.id} • {isAr ? 'المتاح للاسترداد:' : 'Available:'} <strong className="font-mono">{Number(returnTarget.remainingQty).toLocaleString()}</strong></p>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكمية المستردة *' : 'Return Qty *'}</label>
                <input type="number" min="0.001" max={returnTarget.remainingQty} step="any" required placeholder="0" value={retForm.returnQty} onChange={(e) => setRetForm({ ...retForm, returnQty: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono font-bold" />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isAr ? 'تاريخ الاسترداد' : 'Return Date'}</label>
                <input type="date" value={retForm.returnDate} onChange={(e) => setRetForm({ ...retForm, returnDate: e.target.value })} className="w-full p-2 border border-slate-300 rounded-lg font-mono" />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setReturnTarget(null)} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold cursor-pointer">{isAr ? 'إلغاء' : 'Cancel'}</button>
              <button type="submit" disabled={submitting} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50">{submitting ? '...' : isAr ? 'تأكيد الاسترداد' : 'Confirm Return'}</button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
}
