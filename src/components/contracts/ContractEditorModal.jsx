import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Handshake,
  Calendar,
  CreditCard,
  Building2,
  Percent,
  AlertCircle,
  Save,
  Plus,
  Copy,
  Trash2,
  UploadCloud,
  FileText,
  Eye,
  ShieldCheck,
  Sparkles,
  Info
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import MultiSearchableSelect from './MultiSearchableSelect';
import { fileToDataUrl, openBase64Document } from '../../firebase';
import { resolveBranchDisplayName } from '../salesOrders/salesOrderConstants';
import { isProductPrivateLabel, isProductAllowedForClient } from '../../utils/pricingEngine';
import {
  CONTRACT_BRAND_LINES,
  DUE_DATE_ANCHORS,
  RULE_ENFORCEMENTS,
  RULE_FREQUENCIES,
  RULE_VALUE_TYPES,
  RULE_TIER_MODES,
  RULE_BRANCH_SCOPES,
  RULE_PRODUCT_SCOPES,
  normalizeContractRules,
  computeContractLifecycleStatus,
  findOverlappingContract,
  shiftDateByDays,
  generateNextContractCode,
  sanitizeFirestorePayload,
  normalizeDateStr
} from '../../utils/clientContractsEngine';

const makeEmptyRule = (seq = 1) => ({
  id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  shortRef: `R-${seq}`,
  description: '',
  enforcement: 'strict',
  frequency: 'monthly',
  quarter: null,
  valueType: 'percent',
  value: '',
  tierMode: 'retroactive',
  tiers: [{ minSalesPreVat: '', ratePct: '' }],
  branchScope: 'all',
  productScope: 'all',
  categoryIds: [],
  productIds: []
});

export default function ContractEditorModal({
  isOpen,
  onClose,
  onSave,
  editingContract = null,
  renewSourceContract = null,
  existingContracts = [],
  clients = [],
  products = [],
  productCategories = [],
  isAr = true,
  saving = false
}) {
  const currentYear = new Date().getFullYear();
  const todayStr = normalizeDateStr(new Date());

  const [form, setForm] = useState({
    contractNumber: '',
    clientId: '',
    clientName: '',
    brandLine: 'tawoos',
    startDate: `${currentYear}-01-01`,
    endDate: `${currentYear}-12-31`,
    statusOverride: 'auto', // 'auto' | 'draft' | 'terminated'
    deducts1PctWht: true,
    creditDays: '',
    dueDateAnchor: 'invoice_date',
    payoutDayRule: '',
    centralSupplyBranchIds: [],
    rules: [],
    attachments: [],
    notes: ''
  });
  const [autoClosePrevious, setAutoClosePrevious] = useState(true);
  const [error, setError] = useState('');
  const [uploadError, setUploadError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setUploadError('');
    setAutoClosePrevious(true);

    if (editingContract) {
      const rawSt = String(editingContract.status || 'auto').toLowerCase();
      const statusOverride = rawSt === 'draft' || rawSt === 'terminated' ? rawSt : 'auto';
      const normalized = normalizeContractRules(editingContract.rules).map((r) => ({
        ...r,
        value: r.value !== undefined && r.value !== null && r.value !== 0 ? String(r.value) : '',
        tiers:
          Array.isArray(r.tiers) && r.tiers.length > 0
            ? r.tiers.map((t) => ({
                minSalesPreVat:
                  t.minSalesPreVat !== undefined && t.minSalesPreVat !== null && Number(t.minSalesPreVat) !== 0
                    ? String(t.minSalesPreVat)
                    : '',
                ratePct: String(t.ratePct ?? '')
              }))
            : [{ minSalesPreVat: '', ratePct: '' }]
      }));

      setForm({
        contractNumber:
          editingContract.contractNumber || generateNextContractCode(existingContracts, 'CNT', currentYear),
        clientId: editingContract.clientId || '',
        clientName: editingContract.clientName || '',
        brandLine: editingContract.brandLine || 'tawoos',
        startDate: normalizeDateStr(editingContract.startDate) || `${currentYear}-01-01`,
        endDate: normalizeDateStr(editingContract.endDate) || '',
        statusOverride,
        deducts1PctWht: editingContract.deducts1PctWht !== false,
        creditDays: Number(editingContract.creditDays ?? 30),
        dueDateAnchor: editingContract.dueDateAnchor || 'invoice_date',
        payoutDayRule: editingContract.payoutDayRule || '',
        centralSupplyBranchIds: Array.isArray(editingContract.centralSupplyBranchIds)
          ? editingContract.centralSupplyBranchIds
          : [],
        rules: normalized,
        attachments: Array.isArray(editingContract.attachments) ? editingContract.attachments : [],
        notes: editingContract.notes || ''
      });
    } else {
      setForm({
        contractNumber: generateNextContractCode(existingContracts, 'CNT', currentYear),
        clientId: '',
        clientName: '',
        brandLine: 'tawoos',
        startDate: `${currentYear}-01-01`,
        endDate: `${currentYear}-12-31`,
        statusOverride: 'auto',
        deducts1PctWht: true,
        creditDays: '',
        dueDateAnchor: 'invoice_date',
        payoutDayRule: '',
        centralSupplyBranchIds: [],
        rules: [],
        attachments: [],
        notes: ''
      });
    }
  }, [isOpen, editingContract, existingContracts, currentYear]);

  const clientOptions = useMemo(() => {
    return (clients || []).map((c) => {
      const label = isAr
        ? (c.tradeNameAr || c.nameAr || c.name || c.id)
        : (c.tradeNameEn || c.nameEn || c.tradeNameAr || c.id);
      return {
        value: c.id,
        label,
        sublabel: c.code || c.id,
        searchStr: `${c.code || ''} ${c.id} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''} ${c.name || ''}`.toLowerCase()
      };
    });
  }, [clients, isAr]);

  const selectedClient = useMemo(
    () => (clients || []).find((c) => c.id === form.clientId) || null,
    [clients, form.clientId]
  );

  // Branch MultiSearchableSelect options showing human-readable branch name
  const branchOptions = useMemo(() => {
    if (!selectedClient || !Array.isArray(selectedClient.branches)) return [];
    return selectedClient.branches.map((br, idx) => {
      const brId = br.id || `br_${idx}`;
      const displayName =
        resolveBranchDisplayName(br, isAr) ||
        br.nameAr ||
        br.nameEn ||
        br.name ||
        (br.isMain ? (isAr ? 'الفرع الرئيسي' : 'Main Branch') : brId);
      const subParts = [br.region, br.address].filter(Boolean);
      return {
        value: brId,
        label: displayName,
        sublabel: subParts.join(' • '),
        searchStr: `${displayName} ${br.nameAr || ''} ${br.nameEn || ''} ${br.region || ''}`.toLowerCase()
      };
    });
  }, [selectedClient, isAr]);

  // Product Categories options
  const categoryOptions = useMemo(() => {
    const map = new Map();
    (productCategories || []).forEach((cat) => {
      const cid = cat.id || cat.code || cat.nameAr;
      if (!cid) return;
      map.set(String(cid), {
        value: String(cid),
        label: isAr ? (cat.nameAr || cat.name || cid) : (cat.nameEn || cat.nameAr || cid),
        sublabel: cat.code || ''
      });
    });
    (products || []).forEach((p) => {
      const key = p.productionLine || p.categoryId || p.category;
      if (key && !map.has(String(key))) {
        map.set(String(key), { value: String(key), label: String(key), sublabel: '' });
      }
    });
    return Array.from(map.values());
  }, [productCategories, products, isAr]);

  // Product MultiSearchableSelect options scoped by contract brandLine & client
  const productOptions = useMemo(() => {
    return (products || [])
      .filter((p) => {
        if (p.isActive === false) return false;
        const isPl = isProductPrivateLabel(p);
        if (form.brandLine === 'tawoos' && isPl) return false;
        if (form.brandLine === 'private_label' && !isPl) return false;
        if (form.clientId && !isProductAllowedForClient(p, form.clientId, form.clientName)) return false;
        return true;
      })
      .map((p) => ({
        value: p.id,
        label: isAr ? (p.nameAr || p.nameEn || p.id) : (p.nameEn || p.nameAr || p.id),
        sublabel: p.code || p.id
      }));
  }, [products, form.brandLine, form.clientId, form.clientName, isAr]);

  // Live Lifecycle Preview & Non-Overlap Validation
  const effectiveStatus = useMemo(() => {
    if (form.statusOverride === 'draft') return 'draft';
    if (form.statusOverride === 'terminated') return 'terminated';
    return computeContractLifecycleStatus(
      { startDate: form.startDate, endDate: form.endDate || null, status: 'active' },
      todayStr
    );
  }, [form.statusOverride, form.startDate, form.endDate, todayStr]);

  const renewOverlapDetected = useMemo(() => {
    if (!renewSourceContract || !form.startDate) return false;
    const hit = findOverlappingContract(
      {
        id: editingContract?.id || '__NEW__',
        clientId: form.clientId,
        brandLine: form.brandLine,
        startDate: form.startDate,
        endDate: form.endDate || null,
        status: form.statusOverride === 'auto' ? 'active' : form.statusOverride
      },
      [renewSourceContract]
    );
    return Boolean(hit);
  }, [renewSourceContract, editingContract, form]);

  const proposedPrevEndDate = useMemo(() => {
    if (!form.startDate) return '';
    return shiftDateByDays(form.startDate, -1);
  }, [form.startDate]);

  const canAutoClosePrev = Boolean(
    renewOverlapDetected &&
      autoClosePrevious &&
      proposedPrevEndDate &&
      (!renewSourceContract?.startDate || proposedPrevEndDate >= normalizeDateStr(renewSourceContract.startDate))
  );

  const overlappingContract = useMemo(() => {
    if (!form.clientId || !form.startDate) return null;
    if (form.statusOverride === 'draft' || form.statusOverride === 'terminated') return null;
    const ignoreIds = canAutoClosePrev && renewSourceContract?.id ? [renewSourceContract.id] : [];
    return findOverlappingContract(
      {
        id: editingContract?.id || '__NEW__',
        clientId: form.clientId,
        brandLine: form.brandLine,
        startDate: form.startDate,
        endDate: form.endDate || null,
        status: 'active'
      },
      existingContracts,
      ignoreIds
    );
  }, [form, editingContract, existingContracts, canAutoClosePrev, renewSourceContract]);

  const handleClientSelect = (cid) => {
    const cl = (clients || []).find((c) => c.id === cid);
    const cname = cl
      ? (isAr ? (cl.tradeNameAr || cl.nameAr || cl.name || '') : (cl.tradeNameEn || cl.tradeNameAr || ''))
      : '';
    setForm((prev) => ({
      ...prev,
      clientId: cid,
      clientName: cname,
      centralSupplyBranchIds: []
    }));
  };

  // Dynamic Rules CRUD
  const handleAddRule = () => {
    setForm((prev) => ({
      ...prev,
      rules: [...prev.rules, makeEmptyRule(prev.rules.length + 1)]
    }));
  };

  const handleCloneRule = (rule) => {
    setForm((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          ...rule,
          id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          shortRef: `${rule.shortRef}-2`
        }
      ]
    }));
  };

  const handleRemoveRule = (ruleId) => {
    setForm((prev) => ({
      ...prev,
      rules: prev.rules.filter((r) => r.id !== ruleId)
    }));
  };

  const updateRule = (ruleId, patch) => {
    setForm((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r))
    }));
  };

  const handleAddTier = (ruleId) => {
    setForm((prev) => ({
      ...prev,
      rules: prev.rules.map((r) =>
        r.id === ruleId
          ? { ...r, tiers: [...(r.tiers || []), { minSalesPreVat: '', ratePct: '' }] }
          : r
      )
    }));
  };

  const handleUpdateTier = (ruleId, idx, field, val) => {
    setForm((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => {
        if (r.id !== ruleId) return r;
        const nextTiers = [...(r.tiers || [])];
        nextTiers[idx] = { ...nextTiers[idx], [field]: val };
        return { ...r, tiers: nextTiers };
      })
    }));
  };

  const handleRemoveTier = (ruleId, idx) => {
    setForm((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => {
        if (r.id !== ruleId) return r;
        return { ...r, tiers: (r.tiers || []).filter((_, i) => i !== idx) };
      })
    }));
  };

  // File Attachments
  const handleFileUpload = async (e) => {
    setUploadError('');
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const added = [];
    for (const f of files) {
      try {
        const res = await fileToDataUrl(f);
        if (res) {
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: res.name,
            size: res.size,
            type: res.type,
            url: res.url,
            uploadedAt: res.uploadedAt
          });
        }
      } catch (err) {
        setUploadError(err.message || (isAr ? 'فشل رفع الملف' : 'File upload failed'));
      }
    }
    if (added.length > 0) {
      setForm((prev) => ({
        ...prev,
        attachments: [...(prev.attachments || []), ...added]
      }));
    }
    e.target.value = '';
  };

  const handleRemoveAttachment = (attId) => {
    setForm((prev) => ({
      ...prev,
      attachments: (prev.attachments || []).filter((a) => a.id !== attId)
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.contractNumber.trim()) {
      setError(isAr ? 'يرجى إدخال رقم العقد.' : 'Contract number is required.');
      return;
    }
    if (!form.clientId) {
      setError(isAr ? 'يرجى اختيار العميل.' : 'Please select a client.');
      return;
    }
    if (!form.startDate) {
      setError(isAr ? 'يرجى تحديد تاريخ بدء العقد.' : 'Contract start date is required.');
      return;
    }
    if (form.endDate && form.endDate < form.startDate) {
      setError(isAr ? 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البدء.' : 'End date must be on or after start date.');
      return;
    }
    if (overlappingContract) {
      setError(
        isAr
          ? `يوجد تداخل زمني مع العقد "${overlappingContract.contractNumber}" (${overlappingContract.startDate} → ${overlappingContract.endDate || 'مفتوح'}) لنفس العميل والبراند.`
          : `Date overlap with contract "${overlappingContract.contractNumber}" (${overlappingContract.startDate} → ${overlappingContract.endDate || 'Open'}) for the same client and brand.`
      );
      return;
    }

    // Validate dynamic rules
    const cleanRules = [];
    for (let i = 0; i < form.rules.length; i++) {
      const r = form.rules[i];
      if (!String(r.shortRef || '').trim()) {
        setError(isAr ? `يرجى إدخال مرجع قصير (Short Ref) للبند رقم ${i + 1}.` : `Short Ref is required for rule #${i + 1}.`);
        return;
      }
      if (r.valueType === 'tiered_percent') {
        const cleanTiers = (r.tiers || [])
          .map((t) => ({
            minSalesPreVat: Math.max(0, parseFloat(t.minSalesPreVat) || 0),
            ratePct: Math.max(0, parseFloat(t.ratePct) || 0)
          }))
          .filter((t) => t.ratePct > 0);
        if (cleanTiers.length === 0) {
          setError(
            isAr
              ? `يرجى إدخال شريحة واحدة على الأقل بنسبة أكبر من 0 في البند "${r.shortRef}".`
              : `Enter at least one tier with rate > 0 for rule "${r.shortRef}".`
          );
          return;
        }
        cleanRules.push({
          id: r.id,
          shortRef: r.shortRef.trim(),
          description: (r.description || '').trim(),
          enforcement: r.enforcement === 'optional' ? 'optional' : 'strict',
          frequency: r.frequency || 'monthly',
          quarter: r.frequency === 'quarterly' && r.quarter ? Number(r.quarter) : null,
          valueType: 'tiered_percent',
          value: 0,
          tierMode: r.tierMode === 'marginal' ? 'marginal' : 'retroactive',
          tiers: cleanTiers.sort((a, b) => a.minSalesPreVat - b.minSalesPreVat),
          branchScope: r.branchScope === 'central_warehouses' ? 'central_warehouses' : 'all',
          productScope: r.productScope || 'all',
          categoryIds: r.productScope === 'categories' ? r.categoryIds || [] : [],
          productIds: r.productScope === 'products' ? r.productIds || [] : []
        });
      } else {
        const numVal = parseFloat(r.value);
        if (!Number.isFinite(numVal) || numVal <= 0) {
          setError(
            isAr
              ? `يرجى إدخال قيمة أكبر من الصفر للبند "${r.shortRef}".`
              : `Enter a value > 0 for rule "${r.shortRef}".`
          );
          return;
        }
        cleanRules.push({
          id: r.id,
          shortRef: r.shortRef.trim(),
          description: (r.description || '').trim(),
          enforcement: r.enforcement === 'optional' ? 'optional' : 'strict',
          frequency: r.frequency || 'monthly',
          quarter: r.frequency === 'quarterly' && r.quarter ? Number(r.quarter) : null,
          valueType: r.valueType === 'fixed' ? 'fixed' : 'percent',
          value: numVal,
          tierMode: 'retroactive',
          tiers: [],
          branchScope: r.valueType !== 'fixed' && r.branchScope === 'central_warehouses' ? 'central_warehouses' : 'all',
          productScope: r.valueType !== 'fixed' ? r.productScope || 'all' : 'all',
          categoryIds: r.valueType !== 'fixed' && r.productScope === 'categories' ? r.categoryIds || [] : [],
          productIds: r.valueType !== 'fixed' && r.productScope === 'products' ? r.productIds || [] : []
        });
      }

      const lastAdded = cleanRules[cleanRules.length - 1];
      if (lastAdded.branchScope === 'central_warehouses' && form.centralSupplyBranchIds.length === 0 && branchOptions.length > 0) {
        setError(
          isAr
            ? `البند "${lastAdded.shortRef}" مخصص للمخازن المركزية — يرجى اختيار مخزن مركزي واحد على الأقل.`
            : `Rule "${lastAdded.shortRef}" is scoped to Central Warehouses — select at least one branch.`
        );
        return;
      }
    }

    const cl = (clients || []).find((c) => c.id === form.clientId);
    const resolvedName = cl?.tradeNameAr || cl?.nameAr || cl?.name || form.clientName || '';
    const resolvedNameEn = cl?.tradeNameEn || cl?.nameEn || resolvedName;

    const storedStatus =
      form.statusOverride === 'draft' || form.statusOverride === 'terminated'
        ? form.statusOverride
        : effectiveStatus;

    const contractPayload = sanitizeFirestorePayload({
      id: editingContract?.id || `${form.contractNumber.trim().replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
      recordType: 'contract',
      contractNumber: form.contractNumber.trim(),
      code: form.contractNumber.trim(),
      clientId: form.clientId,
      clientCode: cl?.code || form.clientId,
      clientName: resolvedName,
      clientNameEn: resolvedNameEn,
      brandLine: form.brandLine,
      startDate: form.startDate,
      endDate: form.endDate || null,
      status: storedStatus,
      deducts1PctWht: Boolean(form.deducts1PctWht),
      creditDays: form.creditDays === '' ? 30 : Math.max(0, Math.floor(Number(form.creditDays) || 0)),
      dueDateAnchor: form.dueDateAnchor || 'invoice_date',
      payoutDayRule: form.payoutDayRule.trim(),
      centralSupplyBranchIds: form.centralSupplyBranchIds,
      rules: cleanRules,
      attachments: form.attachments || [],
      notes: form.notes.trim()
    });

    const closePreviousContract =
      canAutoClosePrev && renewSourceContract?.id
        ? { id: renewSourceContract.id, endDate: proposedPrevEndDate }
        : null;

    onSave({ contractPayload, closePreviousContract });
  };

  if (!isOpen) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-amber-50/80 via-white to-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center">
              <Handshake className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {renewSourceContract
                  ? (isAr ? 'تجديد عقد عميل' : 'Renew Client Contract')
                  : editingContract?.id
                    ? (isAr ? 'تعديل عقد عميل' : 'Edit Client Contract')
                    : (isAr ? 'تحرير عقد عميل جديد' : 'New Client Contract')}
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                {isAr
                  ? 'بيانات العقد، المخازن المركزية، البنود الديناميكية (بدون ضريبة)، ومرفقات العقد'
                  : 'Contract validity, central warehouses, dynamic VAT-excluded rules, and contract attachments'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Identity & Period */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-amber-600" />
                <span>{isAr ? 'بيانات العقد الأساسية ونطاق البراند والفترة' : 'Contract Identity, Brand Line & Period'}</span>
              </h4>
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                effectiveStatus === 'active'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : effectiveStatus === 'scheduled'
                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                    : effectiveStatus === 'expired'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}>
                {isAr ? 'الحالة المحسوبة:' : 'Derived Status:'} {effectiveStatus}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'رقم العقد *' : 'Contract Number *'}
                </label>
                <input
                  type="text"
                  value={form.contractNumber}
                  onChange={(e) => setForm((p) => ({ ...p, contractNumber: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                  placeholder="CNT-2026-001"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'العميل الرئيسي *' : 'Parent Client *'}
                </label>
                <SearchableSelect
                  options={clientOptions}
                  value={form.clientId}
                  onChange={handleClientSelect}
                  placeholder={isAr ? '-- اختر العميل --' : '-- Select Client --'}
                  isAr={isAr}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'نطاق البراند (Brand)' : 'Brand Line Scope'}
                </label>
                <select
                  value={form.brandLine}
                  onChange={(e) => setForm((p) => ({ ...p, brandLine: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                >
                  {CONTRACT_BRAND_LINES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {isAr ? b.labelAr : b.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ بدء العقد *' : 'Start Date *'}
                </label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ الانتهاء (اتركه فارغاً للمفتوح)' : 'End Date (Blank = Open)'}
                </label>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'وضع الحالة' : 'Lifecycle Mode'}
                </label>
                <select
                  value={form.statusOverride}
                  onChange={(e) => setForm((p) => ({ ...p, statusOverride: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
                >
                  <option value="auto">{isAr ? 'تلقائي حسب التاريخ (Auto)' : 'Auto-Derived from Dates'}</option>
                  <option value="draft">{isAr ? 'مسودة (Draft)' : 'Draft'}</option>
                  <option value="terminated">{isAr ? 'ملغي / منهي (Terminated)' : 'Terminated'}</option>
                </select>
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-300 cursor-pointer w-full">
                  <input
                    type="checkbox"
                    checked={form.deducts1PctWht}
                    onChange={(e) => setForm((p) => ({ ...p, deducts1PctWht: e.target.checked }))}
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                  <span className="text-xs font-bold text-slate-700">
                    {isAr ? 'العميل يخصم 1% أ.ت.ص' : 'Deducts 1% WHT'}
                  </span>
                </label>
              </div>
            </div>

            {renewOverlapDetected && renewSourceContract && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
                <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoClosePrevious}
                    onChange={(e) => setAutoClosePrevious(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                  <span>
                    {isAr
                      ? `إغلاق العقد السابق (${renewSourceContract.contractNumber}) تلقائياً بتاريخ ${proposedPrevEndDate}`
                      : `Auto-close previous contract (${renewSourceContract.contractNumber}) on ${proposedPrevEndDate}`}
                  </span>
                </label>
              </div>
            )}

            {overlappingContract && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? `تعارض فترات: يتداخل هذا العقد مع العقد "${overlappingContract.contractNumber}" (${overlappingContract.startDate} → ${overlappingContract.endDate || 'مفتوح'}). يُسمح بعقد سارٍ واحد فقط بدون تداخل.`
                    : `Period Overlap: Collides with "${overlappingContract.contractNumber}" (${overlappingContract.startDate} → ${overlappingContract.endDate || 'Open'}).`}
                </span>
              </div>
            )}
          </div>

          {/* Section 2: Credit & Collection Terms */}
          <div className="p-4 rounded-2xl bg-sky-50/50 border border-sky-200/80 space-y-3">
            <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5 border-b border-sky-200/70 pb-2">
              <CreditCard className="w-4 h-4 text-sky-600" />
              <span>{isAr ? 'شروط الائتمان وجدولة التحصيلات المستقبلية' : 'Credit Terms & Payout Rules'}</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'فترة الائتمان (بالأيام)' : 'Credit Period (Days)'}
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="1"
                  value={form.creditDays}
                  onChange={(e) => setForm((p) => ({ ...p, creditDays: e.target.value }))}
                  placeholder="30"
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'يبدأ احتساب الاستحقاق من' : 'Due Date Anchor'}
                </label>
                <select
                  value={form.dueDateAnchor}
                  onChange={(e) => setForm((p) => ({ ...p, dueDateAnchor: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                >
                  {DUE_DATE_ANCHORS.map((a) => (
                    <option key={a.id} value={a.id}>{isAr ? a.labelAr : a.labelEn}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'قاعدة يوم الصرف / التحويل' : 'Payout Day Rule'}
                </label>
                <input
                  type="text"
                  value={form.payoutDayRule}
                  onChange={(e) => setForm((p) => ({ ...p, payoutDayRule: e.target.value }))}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-sky-500"
                  placeholder={isAr ? 'مثال: أول يوم خميس بعد يوم 21 / الثلاثاء' : 'e.g. Every Tuesday'}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Central Warehouses Multi-Select */}
          <div className="p-4 rounded-2xl bg-indigo-50/40 border border-indigo-200/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-indigo-600" />
                <span>{isAr ? 'المخازن المركزية للعميل (Central Warehouses / توريد مركزي)' : 'Central Warehouses (Branches)'}</span>
              </h4>
              <span className="text-[11px] font-bold text-indigo-700">
                {form.centralSupplyBranchIds.length} / {branchOptions.length} {isAr ? 'محدد' : 'selected'}
              </span>
            </div>
            {!form.clientId ? (
              <p className="text-xs text-slate-500">
                {isAr ? 'اختر العميل أولاً لعرض فروعه وتحديد المخازن المركزية.' : 'Select a client first to pick Central Warehouse branches.'}
              </p>
            ) : branchOptions.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isAr ? 'لا توجد فروع مسجلة لهذا العميل في ملف العملاء.' : 'No branches registered for this client.'}
              </p>
            ) : (
              <MultiSearchableSelect
                options={branchOptions}
                values={form.centralSupplyBranchIds}
                onChange={(vals) => setForm((p) => ({ ...p, centralSupplyBranchIds: vals }))}
                placeholder={isAr ? 'اختر فرعاً أو أكثر كمخزن مركزي...' : 'Select central warehouse branch(es)...'}
                isAr={isAr}
                accentColor="indigo"
              />
            )}
          </div>

          {/* Section 4: Dynamic Repeatable Deduction Rules (VAT-Excluded) */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div>
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Percent className="w-4 h-4 text-emerald-600" />
                  <span>{isAr ? 'بنود وخصومات العقد الديناميكية' : 'Dynamic Contract Deduction Rules'}</span>
                </h4>
                <div className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isAr
                      ? 'جميع القيم والنسب هنا صافية غير شاملة ضريبة القيمة المضافة (VAT Excluded) — تطبيق الضرائب وتتبع ETA يتم لاحقاً عند الاستحقاق.'
                      : 'All amounts & percentages here are VAT-Excluded (Pre-VAT). Tax & ETA tracking happen later in Deductions.'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddRule}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إضافة بند خصم' : 'Add Rule'}</span>
              </button>
            </div>

            {form.rules.length === 0 ? (
              <div className="p-6 text-center rounded-xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-500 font-semibold">
                {isAr
                  ? 'لا توجد بنود خصم مضافة بعد. اضغط "إضافة بند خصم" لإدراج خصم شهري أو ربع سنوي أو سنوي أو شرائحي.'
                  : 'No rules added yet. Click "Add Rule" to define fixed, percentage, or tiered volume rules.'}
              </div>
            ) : (
              <div className="space-y-3">
                {form.rules.map((r, idx) => {
                  const isTiered = r.valueType === 'tiered_percent';
                  const isFixed = r.valueType === 'fixed';
                  return (
                    <div
                      key={r.id}
                      className={`p-3.5 rounded-2xl border space-y-3 ${
                        r.enforcement === 'optional'
                          ? 'bg-violet-50/40 border-violet-200'
                          : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      {/* Row 1: Short Ref, Enforcement, Frequency, Value Type, Actions */}
                      <div className="flex flex-wrap items-end gap-2.5">
                        <div className="w-36">
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? `المرجع القصير #${idx + 1} *` : `Short Ref #${idx + 1} *`}
                          </label>
                          <input
                            type="text"
                            value={r.shortRef}
                            onChange={(e) => updateRule(r.id, { shortRef: e.target.value })}
                            placeholder="MKT-FEE"
                            className="w-full px-2.5 py-1.5 text-xs font-mono font-black bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                          />
                        </div>

                        <div className="w-44">
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? 'الإلزامية' : 'Enforcement'}
                          </label>
                          <select
                            value={r.enforcement}
                            onChange={(e) => updateRule(r.id, { enforcement: e.target.value })}
                            className={`w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border focus:outline-none ${
                              r.enforcement === 'optional'
                                ? 'bg-violet-50 border-violet-300 text-violet-900'
                                : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            }`}
                          >
                            {RULE_ENFORCEMENTS.map((ef) => (
                              <option key={ef.id} value={ef.id}>{isAr ? ef.labelAr : ef.labelEn}</option>
                            ))}
                          </select>
                        </div>

                        <div className="w-36">
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? 'الدورية' : 'Frequency'}
                          </label>
                          <select
                            value={r.frequency}
                            onChange={(e) => updateRule(r.id, { frequency: e.target.value, quarter: null })}
                            className="w-full px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg"
                          >
                            {RULE_FREQUENCIES.map((fq) => (
                              <option key={fq.id} value={fq.id}>{isAr ? fq.labelAr : fq.labelEn}</option>
                            ))}
                          </select>
                        </div>

                        {r.frequency === 'quarterly' && (
                          <div className="w-32">
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              {isAr ? 'الربع' : 'Quarter'}
                            </label>
                            <select
                              value={r.quarter || ''}
                              onChange={(e) => updateRule(r.id, { quarter: e.target.value ? Number(e.target.value) : null })}
                              className="w-full px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg"
                            >
                              <option value="">{isAr ? 'كل الأرباع (Q1-Q4)' : 'All Quarters'}</option>
                              <option value="1">Q1</option>
                              <option value="2">Q2</option>
                              <option value="3">Q3</option>
                              <option value="4">Q4</option>
                            </select>
                          </div>
                        )}

                        <div className="flex-1 min-w-[180px]">
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">
                            {isAr ? 'نوع الاحتساب (بدون ضريبة)' : 'Calculation Type (Excl. VAT)'}
                          </label>
                          <select
                            value={r.valueType}
                            onChange={(e) => updateRule(r.id, { valueType: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg"
                          >
                            {RULE_VALUE_TYPES.map((vt) => (
                              <option key={vt.id} value={vt.id}>{isAr ? vt.labelAr : vt.labelEn}</option>
                            ))}
                          </select>
                        </div>

                        {!isTiered && (
                          <div className="w-32">
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              {isFixed ? (isAr ? 'المبلغ (EGP)' : 'Amount (EGP)') : (isAr ? 'النسبة (%)' : 'Rate (%)')}
                            </label>
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.01"
                              value={r.value}
                              onChange={(e) => updateRule(r.id, { value: e.target.value })}
                              placeholder="0.00"
                              className="w-full px-2.5 py-1.5 text-xs font-mono font-black text-center bg-white border border-slate-300 rounded-lg"
                            />
                          </div>
                        )}

                        <div className="flex items-center gap-1 pb-0.5">
                          <button
                            type="button"
                            onClick={() => handleCloneRule(r)}
                            className="p-1.5 rounded-lg bg-white border border-slate-300 text-slate-600 hover:text-sky-700 hover:border-sky-300 cursor-pointer"
                            title={isAr ? 'تكرار البند' : 'Duplicate Rule'}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveRule(r.id)}
                            className="p-1.5 rounded-lg bg-white border border-slate-300 text-rose-500 hover:bg-rose-50 hover:border-rose-300 cursor-pointer"
                            title={isAr ? 'حذف البند' : 'Delete Rule'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Tiered Volume Slabs Editor */}
                      {isTiered && (
                        <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-black text-slate-700">
                                {isAr ? 'شرائح مستهدف المبيعات:' : 'Volume Target Slabs:'}
                              </span>
                              <select
                                value={r.tierMode || 'retroactive'}
                                onChange={(e) => updateRule(r.id, { tierMode: e.target.value })}
                                className="px-2.5 py-1 text-[11px] font-bold bg-slate-50 border border-slate-300 rounded-lg"
                              >
                                {RULE_TIER_MODES.map((tm) => (
                                  <option key={tm.id} value={tm.id}>{isAr ? tm.labelAr : tm.labelEn}</option>
                                ))}
                              </select>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAddTier(r.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{isAr ? 'إضافة شريحة' : 'Add Tier'}</span>
                            </button>
                          </div>

                          <div className="space-y-1.5">
                            {(r.tiers || []).map((t, tIdx) => (
                              <div key={tIdx} className="flex items-center gap-2 text-xs">
                                <span className="text-[10px] font-bold text-slate-400 w-14">#{tIdx + 1}</span>
                                <div className="flex-1">
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min="0"
                                    step="1"
                                    value={t.minSalesPreVat === 0 || t.minSalesPreVat === '0' ? '' : t.minSalesPreVat}
                                    onChange={(e) => handleUpdateTier(r.id, tIdx, 'minSalesPreVat', e.target.value)}
                                    placeholder={isAr ? 'الحد الأدنى للمبيعات (قبل الضريبة)' : 'Min Pre-VAT Sales'}
                                    className="w-full px-2.5 py-1 text-xs font-mono font-bold border border-slate-300 rounded-lg"
                                  />
                                </div>
                                <span className="text-slate-400 font-bold">→</span>
                                <div className="w-28">
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="0.01"
                                    value={t.ratePct}
                                    onChange={(e) => handleUpdateTier(r.id, tIdx, 'ratePct', e.target.value)}
                                    placeholder="%"
                                    className="w-full px-2.5 py-1 text-xs font-mono font-black text-center border border-slate-300 rounded-lg"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveTier(r.id, tIdx)}
                                  className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Scope Controls (for % / tiered rules) */}
                      {!isFixed && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              {isAr ? 'نطاق الفروع' : 'Branch Scope'}
                            </label>
                            <select
                              value={r.branchScope || 'all'}
                              onChange={(e) => updateRule(r.id, { branchScope: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg"
                            >
                              {RULE_BRANCH_SCOPES.map((bs) => (
                                <option key={bs.id} value={bs.id}>{isAr ? bs.labelAr : bs.labelEn}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-600 mb-1">
                              {isAr ? 'نطاق المنتجات' : 'Product Scope'}
                            </label>
                            <select
                              value={r.productScope || 'all'}
                              onChange={(e) => updateRule(r.id, { productScope: e.target.value })}
                              className="w-full px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-lg"
                            >
                              {RULE_PRODUCT_SCOPES.map((ps) => (
                                <option key={ps.id} value={ps.id}>{isAr ? ps.labelAr : ps.labelEn}</option>
                              ))}
                            </select>
                          </div>

                          {r.productScope === 'categories' && (
                            <div className="sm:col-span-2">
                              <MultiSearchableSelect
                                options={categoryOptions}
                                values={r.categoryIds || []}
                                onChange={(vals) => updateRule(r.id, { categoryIds: vals })}
                                placeholder={isAr ? 'اختر التصنيفات المشمولة...' : 'Select categories...'}
                                isAr={isAr}
                                accentColor="emerald"
                              />
                            </div>
                          )}

                          {r.productScope === 'products' && (
                            <div className="sm:col-span-2">
                              <MultiSearchableSelect
                                options={productOptions}
                                values={r.productIds || []}
                                onChange={(vals) => updateRule(r.id, { productIds: vals })}
                                placeholder={isAr ? 'اختر الأصناف المشمولة...' : 'Select products...'}
                                isAr={isAr}
                                accentColor="emerald"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Long Description */}
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          {isAr ? 'الوصف التفصيلي للبند' : 'Long Description'}
                        </label>
                        <textarea
                          rows={2}
                          value={r.description}
                          onChange={(e) => updateRule(r.id, { description: e.target.value })}
                          placeholder={isAr ? 'اكتب شروط تطبيق البند أو تفاصيل الحملة / العمولة...' : 'Detailed rule terms, conditions, or promotion notes...'}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 5: Contract Documents & Files Uploader */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <UploadCloud className="w-4 h-4 text-sky-600" />
                <span>{isAr ? 'مرفقات وملفات العقد الموقع (PDF / صور)' : 'Signed Contract Documents & Attachments'}</span>
              </h4>
              <span className="text-[11px] font-bold text-slate-500">
                {(form.attachments || []).length} {isAr ? 'ملفات' : 'files'}
              </span>
            </div>

            {uploadError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {uploadError}
              </div>
            )}

            <label className="border-2 border-dashed border-slate-300 hover:border-amber-500 rounded-2xl p-5 flex flex-col items-center justify-center cursor-pointer bg-white hover:bg-amber-50/30 transition">
              <UploadCloud className="w-7 h-7 text-slate-400 mb-1.5" />
              <span className="text-xs font-bold text-slate-700">
                {isAr ? 'انقر لاختيار ملفات العقد أو اسحبها هنا' : 'Click to upload contract scans or PDFs'}
              </span>
              <span className="text-[10px] text-slate-400 mt-0.5">
                PDF, PNG, JPG ({isAr ? 'الحد الأقصى للملف الواحد 800 كيلوبايت' : 'Max 800 KB per file'})
              </span>
              <input
                type="file"
                multiple
                accept="image/*,.pdf"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {(form.attachments || []).length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(form.attachments || []).map((att) => (
                  <div
                    key={att.id}
                    className="p-2.5 bg-white rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-800">{att.name}</div>
                        {att.size && <div className="text-[10px] text-slate-400 font-mono">{att.size}</div>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {att.url && (
                        <button
                          type="button"
                          onClick={() => openBase64Document(att)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 cursor-pointer"
                          title={isAr ? 'معاينة' : 'Preview'}
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(att.id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title={isAr ? 'حذف' : 'Remove'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* General Contract Notes */}
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات عامة على العقد' : 'General Contract Notes'}
            </label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-amber-500"
            />
          </div>
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 transition cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving || Boolean(overlappingContract)}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-black shadow-xs transition cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ العقد' : 'Save Contract')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
