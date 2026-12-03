import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  Search,
  X,
} from 'lucide-react';
import { db } from '../../firebase';
import {
  COMMON_ETA_UNIT_CODES,
  ETA_OFFICIAL_UNIT_TYPES,
} from '../../utils/etaUnitTypes';
import {
  getDefaultEtaUnitCode,
  normalizeEtaUnitKey,
} from '../../utils/etaInvoicingEngine';

const OFFICIAL_CODES_SET = new Set(ETA_OFFICIAL_UNIT_TYPES.map((u) => u.code));

export default function EtaUnitMappingModal({
  isOpen,
  onClose,
  isAr = true,
  isGeneralAdmin = false,
  companyProfile = {},
  currentUser = {},
  onSaved = () => {},
}) {
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [products, setProducts] = useState([]);
  const [mappings, setMappings] = useState({});
  const [searchTerm, setSearchTerm] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitCode, setNewUnitCode] = useState('PK');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setSaveFeedback(null);
    setLoadError('');

    const existing = companyProfile?.etaUnitMappings && typeof companyProfile.etaUnitMappings === 'object'
      ? companyProfile.etaUnitMappings
      : {};
    const normalizedExisting = {};
    Object.entries(existing).forEach(([k, v]) => {
      const nk = normalizeEtaUnitKey(k);
      const nv = String(v || '').trim().toUpperCase();
      if (nk && nv) normalizedExisting[nk] = nv;
    });
    setMappings(normalizedExisting);

    setLoadingProducts(true);
    getDocs(collection(db, 'finished_products'))
      .then((snap) => {
        if (!active) return;
        setProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || (isAr ? 'تعذر تحميل المنتجات' : 'Failed to load products'));
      })
      .finally(() => {
        if (active) setLoadingProducts(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, companyProfile?.etaUnitMappings, isAr]);

  const discoveredUnits = useMemo(() => {
    const byKey = new Map();

    const addUnit = (rawName, role, prodName) => {
      const label = String(rawName || '').trim();
      const key = normalizeEtaUnitKey(label);
      if (!key) return;
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          label,
          usedAsLarge: false,
          usedAsSmall: false,
          productIds: new Set(),
          sampleProducts: [],
        });
      }
      const entry = byKey.get(key);
      if (role === 'large') entry.usedAsLarge = true;
      if (role === 'small') entry.usedAsSmall = true;
      if (prodName && !entry.productIds.has(prodName)) {
        entry.productIds.add(prodName);
        if (entry.sampleProducts.length < 3) {
          entry.sampleProducts.push(prodName);
        }
      }
    };

    products.forEach((p) => {
      const prodLabel = String(
        isAr ? p.nameAr || p.nameEn || p.code || p.id : p.nameEn || p.nameAr || p.code || p.id
      ).trim();
      addUnit(p.largeUnitName, 'large', prodLabel);
      addUnit(p.largeUnitNameEn, 'large', prodLabel);
      addUnit(p.smallUnit, 'small', prodLabel);
      if (Array.isArray(p.packagingOptions)) {
        p.packagingOptions.forEach((opt) => {
          addUnit(opt?.largeUnitName, 'large', prodLabel);
          addUnit(opt?.smallUnit, 'small', prodLabel);
        });
      }
    });

    // Include any saved custom unit keys not currently on a product
    Object.keys(mappings).forEach((k) => {
      if (!byKey.has(k)) {
        byKey.set(k, {
          key: k,
          label: k,
          usedAsLarge: false,
          usedAsSmall: false,
          productIds: new Set(),
          sampleProducts: [],
          isCustomOnly: true,
        });
      }
    });

    return Array.from(byKey.values()).sort((a, b) => {
      if (a.usedAsLarge !== b.usedAsLarge) return a.usedAsLarge ? -1 : 1;
      return b.productIds.size - a.productIds.size || a.label.localeCompare(b.label);
    });
  }, [products, mappings, isAr]);

  const filteredUnits = useMemo(() => {
    const q = normalizeEtaUnitKey(searchTerm);
    if (!q) return discoveredUnits;
    return discoveredUnits.filter(
      (u) =>
        u.key.includes(q) ||
        u.label.toLowerCase().includes(q) ||
        String(mappings[u.key] || getDefaultEtaUnitCode(u.label)).toLowerCase().includes(q) ||
        u.sampleProducts.some((p) => p.toLowerCase().includes(q))
    );
  }, [discoveredUnits, searchTerm, mappings]);

  if (!isOpen) return null;

  const handleSetCode = (unitKey, code) => {
    const clean = String(code || '').trim().toUpperCase();
    setMappings((prev) => ({
      ...prev,
      [unitKey]: clean,
    }));
  };

  const handleResetUnit = (unitKey) => {
    setMappings((prev) => {
      const next = { ...prev };
      delete next[unitKey];
      return next;
    });
  };

  const handleAddCustomUnit = (e) => {
    e.preventDefault();
    const key = normalizeEtaUnitKey(newUnitName);
    const code = String(newUnitCode || '').trim().toUpperCase();
    if (!key || !code) return;
    setMappings((prev) => ({ ...prev, [key]: code }));
    setNewUnitName('');
  };

  const handleSave = async () => {
    if (!isGeneralAdmin) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const cleaned = {};
      Object.entries(mappings).forEach(([k, v]) => {
        const nk = normalizeEtaUnitKey(k);
        const nv = String(v || '').trim().toUpperCase();
        if (nk && nv) cleaned[nk] = nv;
      });
      await setDoc(
        doc(db, 'system_config', 'company_profile'),
        {
          etaUnitMappings: cleaned,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.name || currentUser?.id || 'general_admin',
        },
        { merge: true }
      );
      setSaveFeedback({
        ok: true,
        message: isAr
          ? 'تم حفظ تعيينات وحدات ETA بنجاح. ستُطبق تلقائياً على جميع الفواتير المرسلة.'
          : 'ETA unit mappings saved. All future ETA submissions will use these codes.',
      });
      onSaved(cleaned);
    } catch (err) {
      setSaveFeedback({
        ok: false,
        message: err?.message || (isAr ? 'فشل الحفظ' : 'Failed to save'),
      });
    } finally {
      setSaving(false);
    }
  };

  const commonOptions = ETA_OFFICIAL_UNIT_TYPES.filter((u) => COMMON_ETA_UNIT_CODES.has(u.code));
  const otherOptions = ETA_OFFICIAL_UNIT_TYPES.filter((u) => !COMMON_ETA_UNIT_CODES.has(u.code));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-100 text-indigo-700">
              <Ruler className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isAr
                  ? 'تعيين وحدات المنتجات لبوابة الضرائب (ETA Unit Mapping)'
                  : 'ETA Product Unit Mapping'}
              </h3>
              <p className="text-xs text-slate-500">
                {isAr
                  ? 'حدّد كود الوحدة الرسمي على منظومة ETA لكل وحدة مستخدمة في بطاقات المنتجات.'
                  : 'Map each ERP product unit to its exact official Egypt ETA UnitType code.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Info Banner */}
        <div className="px-5 pt-3 space-y-2">
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 flex items-start gap-2">
            <Package className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">
                {isAr
                  ? 'ملاحظة حول كود "SH": لا يوجد كود رسمي باسم SH في قائمة وحدات بوابة الضرائب (UnitTypes.json).'
                  : 'Note on "SH": ETA’s official UnitTypes.json does not include a code named "SH".'}
              </div>
              <div className="text-[11px] text-sky-800">
                {isAr
                  ? 'للوحدات مثل (شرينك / باكت / عبوة) يُستخدم الكود الرسمي PK (Pack)، وللكرتونة CT (Carton)، وللزجاجة BO (Bottle)، وللجركن/العلبة CA (Canister)، وللبرطمان/القطعة EA (each).'
                  : 'For Shrink / Pack units ETA uses PK (Pack); Carton = CT; Bottle = BO; Canister/Jerrycan = CA; Jar/Piece = EA.'}
              </div>
            </div>
          </div>

          {saveFeedback && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                saveFeedback.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-rose-50 border-rose-300 text-rose-950'
              }`}
            >
              {saveFeedback.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{saveFeedback.message}</span>
            </div>
          )}

          {loadError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold">
              {loadError}
            </div>
          )}

          {/* Search & Count */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'ابحث باسم الوحدة أو المنتج أو الكود...' : 'Search unit, product, or ETA code...'}
                className="w-full ps-9 pe-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-indigo-400 focus:outline-none"
              />
            </div>
            <span className="text-xs font-bold text-slate-500">
              {isAr
                ? `${filteredUnits.length} وحدة من إجمالي ${products.length} منتج`
                : `${filteredUnits.length} unit(s) across ${products.length} product(s)`}
            </span>
          </div>
        </div>

        {/* Units Table */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {loadingProducts ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
              <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
              <span>{isAr ? 'جاري قراءة وحدات المنتجات من قاعدة البيانات...' : 'Loading product units...'}</span>
            </div>
          ) : filteredUnits.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 font-semibold">
              {isAr ? 'لا توجد وحدات مطابقة للبحث.' : 'No matching units found.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-black">
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الوحدة في النظام' : 'ERP Unit'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'الاستخدام والمنتجات' : 'Usage & Products'}</th>
                    <th className="py-2.5 px-3 text-start">{isAr ? 'كود ETA المعتمد' : 'ETA Unit Code'}</th>
                    <th className="py-2.5 px-3 text-end">{isAr ? 'إعادة' : 'Reset'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUnits.map((u) => {
                    const hasOverride = Boolean(mappings[u.key]);
                    const defaultCode = getDefaultEtaUnitCode(u.label);
                    const effectiveCode = mappings[u.key] || defaultCode;
                    const isCustomCode = effectiveCode && !OFFICIAL_CODES_SET.has(effectiveCode);

                    return (
                      <tr key={u.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-black text-slate-900 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{u.label}</span>
                            {hasOverride && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                {isAr ? 'مخصص' : 'Custom'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1 mb-0.5">
                            {u.usedAsLarge && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                                {isAr ? 'وحدة كبرى (فاتورة)' : 'Large (Invoice)'}
                              </span>
                            )}
                            {u.usedAsSmall && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                                {isAr ? 'وحدة صغرى' : 'Small'}
                              </span>
                            )}
                            {u.productIds.size > 0 && (
                              <span className="text-[10px] font-bold text-slate-500">
                                ({u.productIds.size} {isAr ? 'منتج' : 'prod'})
                              </span>
                            )}
                          </div>
                          {u.sampleProducts.length > 0 && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[260px]" title={u.sampleProducts.join(' • ')}>
                              {u.sampleProducts.join(' • ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            dir="ltr"
                            disabled={!isGeneralAdmin}
                            value={isCustomCode ? effectiveCode : effectiveCode}
                            onChange={(e) => handleSetCode(u.key, e.target.value)}
                            className="w-full max-w-[260px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs font-bold text-slate-800 focus:border-indigo-500 focus:outline-none disabled:bg-slate-100"
                          >
                            {isCustomCode && (
                              <option value={effectiveCode}>{effectiveCode} (Custom)</option>
                            )}
                            <optgroup label={isAr ? 'الوحدات الأكثر استخداماً' : 'Common Units'}>
                              {commonOptions.map((opt) => (
                                <option key={opt.code} value={opt.code}>
                                  {opt.code} — {opt.descEn}{opt.descAr ? ` (${opt.descAr})` : ''}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={isAr ? 'جميع وحدات ETA الرسمية' : 'All Official ETA Units'}>
                              {otherOptions.map((opt) => (
                                <option key={opt.code} value={opt.code}>
                                  {opt.code} — {opt.descEn}{opt.descAr ? ` (${opt.descAr})` : ''}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          {hasOverride && isGeneralAdmin && (
                            <button
                              type="button"
                              onClick={() => handleResetUnit(u.key)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                              title={isAr ? `إعادة للافتراضي (${defaultCode})` : `Reset to default (${defaultCode})`}
                            >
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

          {/* Add Custom Unit Row */}
          {isGeneralAdmin && (
            <form onSubmit={handleAddCustomUnit} className="mt-3 p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-700">
                {isAr ? 'إضافة اسم وحدة يدوياً:' : 'Add custom unit name:'}
              </span>
              <input
                type="text"
                value={newUnitName}
                onChange={(e) => setNewUnitName(e.target.value)}
                placeholder={isAr ? 'مثال: صفيحة / طرد' : 'e.g. Tin / Bundle'}
                className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
              />
              <select
                dir="ltr"
                value={newUnitCode}
                onChange={(e) => setNewUnitCode(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold"
              >
                {commonOptions.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.code} — {opt.descEn}
                  </option>
                ))}
                {otherOptions.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.code} — {opt.descEn}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={!newUnitName.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إضافة' : 'Add'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            {isGeneralAdmin
              ? isAr
                ? 'يُطبّق التعيين فوراً على جميع الفواتير المرسلة لبوابة ETA.'
                : 'Changes apply immediately to all ETA invoice submissions.'
              : isAr
                ? 'التعديل متاح للمسؤول العام فقط.'
                : 'Only General Admins can edit ETA unit mappings.'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>
            {isGeneralAdmin && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer disabled:opacity-50 shadow-2xs"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saving
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'حفظ تعيينات الوحدات'
                      : 'Save Unit Mappings'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
