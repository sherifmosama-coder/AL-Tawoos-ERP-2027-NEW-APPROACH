import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../../firebase';
import { writeBatch, doc, serverTimestamp } from 'firebase/firestore';
import {
  X,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Handshake,
  Tag,
  CheckSquare,
  Square
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import { matchSales2026SeedToFirestore } from '../../utils/sales2026ContractsSeed';
import {
  CONTRACT_BRAND_LINES,
  CONTRACT_RULE_DEFINITIONS,
  normalizeContractRules,
  computeContractLifecycleStatus,
  dateRangesOverlap,
  normalizeDateStr,
  sanitizeFirestorePayload
} from '../../utils/clientContractsEngine';

export default function ImportSales2026Modal({
  isOpen,
  onClose,
  clients = [],
  products = [],
  existingDocs = [],
  currentUserId = 'usr_unknown',
  currentUserName = 'User',
  isAr = true
}) {
  const [scopeFilter, setScopeFilter] = useState('active_2026'); // 'active_2026' | 'all'
  const [selectedContractIds, setSelectedContractIds] = useState(new Set());
  const [selectedDiscountIds, setSelectedDiscountIds] = useState(new Set());
  const [clientOverrides, setClientOverrides] = useState({});
  const [importing, setImporting] = useState(false);
  const [resultMsg, setResultMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const existingIdSet = useMemo(
    () => new Set((existingDocs || []).map((d) => String(d.id || '').trim())),
    [existingDocs]
  );

  const matchedData = useMemo(
    () => matchSales2026SeedToFirestore(clients, products),
    [clients, products]
  );

  const clientOptions = useMemo(() => {
    return (clients || []).map((c) => ({
      value: c.id,
      label: isAr ? (c.tradeNameAr || c.nameAr || c.name || c.id) : (c.tradeNameEn || c.tradeNameAr || c.id),
      sublabel: c.code || c.id,
      searchStr: `${c.code || ''} ${c.id} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''}`.toLowerCase()
    }));
  }, [clients, isAr]);

  const clientsById = useMemo(() => {
    const map = {};
    (clients || []).forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [clients]);

  const visibleContracts = useMemo(() => {
    return matchedData.contracts.filter((c) => {
      if (scopeFilter === 'active_2026') {
        return !c.endDate || c.endDate >= '2026-01-01';
      }
      return true;
    });
  }, [matchedData.contracts, scopeFilter]);

  const visibleDiscounts = useMemo(() => {
    return matchedData.invoiceDiscounts.filter((d) => {
      if (scopeFilter === 'active_2026') {
        return !d.endDate || d.endDate >= '2026-01-01';
      }
      return true;
    });
  }, [matchedData.invoiceDiscounts, scopeFilter]);

  // Pre-select matched & not-yet-imported items on open or scope change
  useEffect(() => {
    if (!isOpen) return;
    setResultMsg('');
    setErrorMsg('');
    const cSet = new Set();
    visibleContracts.forEach((c) => {
      const effCid = clientOverrides[c.seedId] || c.matchedClientId;
      if (effCid && !existingIdSet.has(c.seedId)) {
        cSet.add(c.seedId);
      }
    });
    const dSet = new Set();
    visibleDiscounts.forEach((d) => {
      const effCid = clientOverrides[d.seedId] || d.matchedClientId;
      const prodCount = Object.keys(d.matchedProductDiscounts || {}).length;
      if (effCid && prodCount > 0 && !existingIdSet.has(d.seedId)) {
        dSet.add(d.seedId);
      }
    });
    setSelectedContractIds(cSet);
    setSelectedDiscountIds(dSet);
  }, [isOpen, scopeFilter, visibleContracts, visibleDiscounts, existingIdSet]);

  if (!isOpen) return null;

  const toggleContract = (id) => {
    setSelectedContractIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleDiscount = (id) => {
    setSelectedDiscountIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleImport = async () => {
    setErrorMsg('');
    setResultMsg('');
    const ops = [];
    const nowIso = new Date().toISOString();
    const todayStr = normalizeDateStr(new Date());
    const importedContractsByClient = {};

    visibleContracts.forEach((c) => {
      if (!selectedContractIds.has(c.seedId)) return;
      const cid = clientOverrides[c.seedId] || c.matchedClientId;
      const cl = clientsById[cid];
      if (!cid || !cl) return;

      const resolvedName = cl.tradeNameAr || cl.nameAr || cl.name || c.clientNameAr;
      const resolvedNameEn = cl.tradeNameEn || cl.nameEn || resolvedName;
      const derivedStatus = computeContractLifecycleStatus(
        { startDate: c.startDate, endDate: c.endDate, status: 'active' },
        todayStr
      );

      const contractData = sanitizeFirestorePayload({
        id: c.seedId,
        recordType: 'contract',
        contractNumber: c.seedId,
        code: c.seedId,
        legacySeq: c.legacySeq,
        legacyClientCode: c.legacyClientCode || '',
        clientId: cid,
        clientCode: cl.code || cid,
        clientName: resolvedName,
        clientNameEn: resolvedNameEn,
        brandLine: c.brandLine,
        startDate: c.startDate,
        endDate: c.endDate || null,
        status: derivedStatus,
        deducts1PctWht: Boolean(c.deducts1PctWht),
        creditDays: Number(c.creditDays || 0),
        dueDateAnchor: c.dueDateAnchor || 'invoice_date',
        payoutDayRule: c.payoutDayRule || '',
        centralSupplyBranchIds: [],
        rules: normalizeContractRules(c.rules || {}),
        attachments: [],
        notes: c.notes || '',
        importedFrom: 'sales_2026_sheet',
        updatedAt: nowIso,
        updatedAtServer: serverTimestamp(),
        updatedBy: currentUserId,
        updatedByName: currentUserName,
        createdAt: nowIso,
        createdAtServer: serverTimestamp(),
        createdBy: currentUserId,
        createdByName: currentUserName
      });

      if (!importedContractsByClient[cid]) importedContractsByClient[cid] = [];
      importedContractsByClient[cid].push(contractData);
      ops.push({ id: c.seedId, data: contractData });
    });

    // Combine existing contracts + newly imported ones for linking invoice discounts
    const existingContracts = (existingDocs || []).filter((docItem) => !docItem.recordType || docItem.recordType === 'contract');

    visibleDiscounts.forEach((d) => {
      if (!selectedDiscountIds.has(d.seedId)) return;
      const cid = clientOverrides[d.seedId] || d.matchedClientId;
      const cl = clientsById[cid];
      if (!cid || !cl) return;
      const prodDiscounts = d.matchedProductDiscounts || {};
      if (Object.keys(prodDiscounts).length === 0) return;

      const resolvedName = cl.tradeNameAr || cl.nameAr || cl.name || d.clientNameAr;
      const resolvedNameEn = cl.tradeNameEn || cl.nameEn || resolvedName;

      // Link to matching parent contract for this client & overlapping period
      const pool = [
        ...(importedContractsByClient[cid] || []),
        ...existingContracts.filter((ec) => ec.clientId === cid && ec.status !== 'draft' && ec.status !== 'terminated')
      ].filter((ec) => dateRangesOverlap(d.startDate, d.endDate, ec.startDate, ec.endDate));
      pool.sort((a, b) => {
        const aTawoos = a.brandLine === 'tawoos' ? 1 : 0;
        const bTawoos = b.brandLine === 'tawoos' ? 1 : 0;
        if (aTawoos !== bTawoos) return bTawoos - aTawoos;
        return String(b.startDate || '').localeCompare(String(a.startDate || ''));
      });
      const linkedContract = pool[0] || null;
      const isExpired = Boolean(d.endDate && d.endDate < '2026-01-01');

      ops.push({
        id: d.seedId,
        data: sanitizeFirestorePayload({
          id: d.seedId,
          recordType: 'invoice_discount',
          code: d.seedId,
          scheduleCode: d.seedId,
          contractId: linkedContract?.id || null,
          contractNumber: linkedContract?.contractNumber || null,
          brandLine: linkedContract?.brandLine || 'both',
          legacyClientCode: d.legacyClientCode || '',
          clientId: cid,
          clientCode: cl.code || cid,
          clientName: resolvedName,
          clientNameEn: resolvedNameEn,
          applyToAllBranches: d.applyToAllBranches !== false,
          branchIds: [],
          startDate: linkedContract?.startDate || d.startDate,
          endDate: linkedContract ? (linkedContract.endDate || null) : (d.endDate || null),
          status: linkedContract ? linkedContract.status : (isExpired ? 'expired' : 'active'),
          productDiscounts: prodDiscounts,
          unmatchedProductNames: d.unmatchedProductNames || [],
          notes: d.notes || '',
          importedFrom: 'sales_2026_sheet',
          updatedAt: nowIso,
          updatedAtServer: serverTimestamp(),
          updatedBy: currentUserId,
          updatedByName: currentUserName,
          createdAt: nowIso,
          createdAtServer: serverTimestamp(),
          createdBy: currentUserId,
          createdByName: currentUserName
        })
      });
    });

    if (ops.length === 0) {
      setErrorMsg(
        isAr
          ? 'يرجى تحديد عقد أو جدول خصم واحد على الأقل مرتبط بعميل صالح في النظام.'
          : 'Select at least one contract or schedule matched to a valid client.'
      );
      return;
    }

    setImporting(true);
    try {
      for (let i = 0; i < ops.length; i += 400) {
        const chunk = ops.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((op) => {
          batch.set(doc(db, 'client_contracts', op.id), op.data, { merge: true });
        });
        await batch.commit();
      }
      setResultMsg(
        isAr
          ? `تم استيراد ${ops.length} سجل بنجاح إلى قاعدة البيانات!`
          : `Successfully imported ${ops.length} record(s) into Firestore!`
      );
    } catch (err) {
      console.error('Import Sales 2026 failed:', err);
      setErrorMsg((isAr ? 'فشل الاستيراد: ' : 'Import failed: ') + (err.message || err));
    } finally {
      setImporting(false);
    }
  };

  const matchedContractsCount = visibleContracts.filter((c) => clientOverrides[c.seedId] || c.matchedClientId).length;
  const matchedDiscountsCount = visibleDiscounts.filter((d) => (clientOverrides[d.seedId] || d.matchedClientId) && Object.keys(d.matchedProductDiscounts || {}).length > 0).length;

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50/80 via-white to-amber-50/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isAr ? 'استيراد العقود وخصومات الفواتير من ملف Sales 2026' : 'Import Contracts & Fixed Discounts from Sales 2026'}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {isAr
                  ? 'مطابقة تلقائية للعملاء والأصناف مع قاعدة البيانات قبل الاعتماد'
                  : 'Auto-matches legacy sheet clients & SKUs to live Firestore records before importing'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Scope & Summary */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setScopeFilter('active_2026')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                  scopeFilter === 'active_2026' ? 'bg-amber-600 text-white' : 'bg-white text-slate-600 border border-slate-300'
                }`}
              >
                {isAr ? 'عقود 2026 السارية فقط' : 'Active 2026 Only'}
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                  scopeFilter === 'all' ? 'bg-amber-600 text-white' : 'bg-white text-slate-600 border border-slate-300'
                }`}
              >
                {isAr ? `الكل (2024–2026: ${matchedData.contracts.length} عقد)` : `All Historical (${matchedData.contracts.length})`}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                {isAr ? `عقود مطابقة: ${matchedContractsCount}/${visibleContracts.length}` : `Matched Contracts: ${matchedContractsCount}/${visibleContracts.length}`}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                {isAr ? `جداول خصم مطابقة: ${matchedDiscountsCount}/${visibleDiscounts.length}` : `Matched Schedules: ${matchedDiscountsCount}/${visibleDiscounts.length}`}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {resultMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{resultMsg}</span>
            </div>
          )}

          {/* Contracts Preview Table */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 bg-amber-50/70 border-b border-amber-200/70 flex items-center justify-between">
              <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                <Handshake className="w-4 h-4 text-amber-600" />
                <span>{isAr ? `عقود العملاء ("عقود عملاء" - ${visibleContracts.length})` : `Client Contracts (${visibleContracts.length})`}</span>
              </h4>
              <span className="text-[11px] font-bold text-amber-800">
                {selectedContractIds.size} {isAr ? 'محدد' : 'selected'}
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                  <tr>
                    <th className="py-2 px-3 w-10"></th>
                    <th className="py-2 px-3 text-start">{isAr ? 'الكود' : 'ID'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'اسم العميل بالملف' : 'Sheet Client'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'العميل المطابق بالنظام' : 'Matched ERP Client'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'البراند والفترة' : 'Brand & Period'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'البنود والائتمان' : 'Terms & Rules'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleContracts.map((c) => {
                    const effCid = clientOverrides[c.seedId] || c.matchedClientId;
                    const isChecked = selectedContractIds.has(c.seedId);
                    const alreadyExists = existingIdSet.has(c.seedId);
                    const brandDef = CONTRACT_BRAND_LINES.find((b) => b.id === c.brandLine);
                    const rulePills = CONTRACT_RULE_DEFINITIONS.filter((def) => Number(c.rules?.[def.key]?.value) > 0);

                    return (
                      <tr key={c.seedId} className={alreadyExists ? 'bg-slate-50/70' : 'hover:bg-amber-50/20'}>
                        <td className="py-2 px-3 text-center">
                          <button type="button" onClick={() => toggleContract(c.seedId)} className="cursor-pointer">
                            {isChecked ? <CheckSquare className="w-4 h-4 text-amber-600" /> : <Square className="w-4 h-4 text-slate-300" />}
                          </button>
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                          <div>{c.seedId}</div>
                          {alreadyExists && (
                            <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              {isAr ? 'مستورد مسبقاً' : 'Imported'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-800">{c.clientNameAr}</div>
                          {c.legacyClientCode && <div className="text-[10px] font-mono text-slate-400">#{c.legacyClientCode}</div>}
                        </td>
                        <td className="py-2 px-3 min-w-[200px]">
                          {effCid ? (
                            <div className="flex items-center gap-1.5 text-emerald-700 font-bold">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[160px]">
                                {clientsById[effCid]?.tradeNameAr || c.matchedClientName || effCid}
                              </span>
                            </div>
                          ) : (
                            <SearchableSelect
                              options={clientOptions}
                              value={clientOverrides[c.seedId] || ''}
                              onChange={(val) => {
                                setClientOverrides((p) => ({ ...p, [c.seedId]: val }));
                                if (val) setSelectedContractIds((prev) => new Set([...prev, c.seedId]));
                              }}
                              placeholder={isAr ? 'ربط يدوي بعميل...' : 'Map client...'}
                              isAr={isAr}
                            />
                          )}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-bold text-[11px]">{isAr ? brandDef?.labelAr : brandDef?.labelEn}</div>
                          <div className="font-mono text-[10px] text-slate-500">{c.startDate} → {c.endDate || '∞'}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="text-[10px] font-bold text-sky-800">{c.creditDays}d ({c.dueDateAnchor})</div>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {rulePills.map((def) => (
                              <span key={def.key} className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[9px] font-bold">
                                {def.code}:{c.rules[def.key].value}{def.isPercent ? '%' : ''}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Fixed Invoice Discounts Preview */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 bg-emerald-50/70 border-b border-emerald-200/70 flex items-center justify-between">
              <h4 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-emerald-600" />
                <span>{isAr ? `خصومات الفواتير الثابتة (${visibleDiscounts.length})` : `Fixed Invoice Discounts (${visibleDiscounts.length})`}</span>
              </h4>
              <span className="text-[11px] font-bold text-emerald-800">
                {selectedDiscountIds.size} {isAr ? 'محدد' : 'selected'}
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                  <tr>
                    <th className="py-2 px-3 w-10"></th>
                    <th className="py-2 px-3 text-start">{isAr ? 'الكود' : 'Code'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'العميل' : 'Client'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'الفترة' : 'Period'}</th>
                    <th className="py-2 px-3 text-start">{isAr ? 'مطابقة الأصناف' : 'SKU Matching'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleDiscounts.map((d) => {
                    const effCid = clientOverrides[d.seedId] || d.matchedClientId;
                    const isChecked = selectedDiscountIds.has(d.seedId);
                    const matchedCount = Object.keys(d.matchedProductDiscounts || {}).length;
                    const unmatchedCount = (d.unmatchedProductNames || []).length;
                    const alreadyExists = existingIdSet.has(d.seedId);

                    return (
                      <tr key={d.seedId} className={alreadyExists ? 'bg-slate-50/70' : 'hover:bg-emerald-50/20'}>
                        <td className="py-2 px-3 text-center">
                          <button type="button" onClick={() => toggleDiscount(d.seedId)} className="cursor-pointer">
                            {isChecked ? <CheckSquare className="w-4 h-4 text-emerald-600" /> : <Square className="w-4 h-4 text-slate-300" />}
                          </button>
                        </td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-800">
                          <div>{d.seedId}</div>
                          {alreadyExists && (
                            <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              {isAr ? 'مستورد مسبقاً' : 'Imported'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-800">{d.clientNameAr}</div>
                          {effCid ? (
                            <div className="text-[10px] text-emerald-700 font-bold">
                              ✓ {clientsById[effCid]?.tradeNameAr || d.matchedClientName}
                            </div>
                          ) : (
                            <div className="mt-1">
                              <SearchableSelect
                                options={clientOptions}
                                value={clientOverrides[d.seedId] || ''}
                                onChange={(val) => setClientOverrides((p) => ({ ...p, [d.seedId]: val }))}
                                placeholder={isAr ? 'ربط بعميل...' : 'Map client...'}
                                isAr={isAr}
                              />
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono text-[10px] text-slate-600 whitespace-nowrap">
                          {d.startDate} → {d.endDate || '∞'}
                        </td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {matchedCount} {isAr ? 'صنف مطابق' : 'matched'}
                          </span>
                          {unmatchedCount > 0 && (
                            <span
                              className="ms-1.5 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold"
                              title={d.unmatchedProductNames.join(', ')}
                            >
                              {unmatchedCount} {isAr ? 'غير مطابق' : 'unmatched'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer">
            {isAr ? 'إغلاق' : 'Close'}
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black shadow-xs cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>
              {importing
                ? (isAr ? 'جاري الاستيراد...' : 'Importing...')
                : (isAr
                    ? `استيراد المحدد (${selectedContractIds.size + selectedDiscountIds.size})`
                    : `Import Selected (${selectedContractIds.size + selectedDiscountIds.size})`)}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
