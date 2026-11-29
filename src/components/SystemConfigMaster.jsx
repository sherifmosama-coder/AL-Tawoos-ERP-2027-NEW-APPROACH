import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import {
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp
} from 'firebase/firestore';
import {
  Settings,
  Building2,
  Database,
  SlidersHorizontal,
  CheckCircle2,
  Save,
  ShieldCheck,
  Server,
  Layers,
  MapPin,
  Lock,
  Hash
} from 'lucide-react';
import { MASTER_COLLECTIONS_REGISTRY, COLLECTION_DISPLAY_NAMES, getCollectionDisplayName } from './AdminControlPanel';
import VatNumberInput from './VatNumberInput';
import { extractCoordinates } from '../utils/locationUtils';

export default function SystemConfigMaster({
  currentUser = {},
  permissions = {},
  onOpenTabAppearance = () => {},
  onOpenPermissionsMatrix = () => {}
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';

  const [companyProfile, setCompanyProfile] = useState({
    tradeNameAr: 'شركة الطاووس للصناعات الغذائية والتعبئة',
    tradeNameEn: 'Tawoos Food Industries & Packaging S.A.E',
    legalName: 'شركة الطاووس للصناعات الغذائية والتعبئة ش.م.م',
    taxCardNumber: '104-822-910',
    commercialRegister: '104822',
    taxDistrict: 'مأمورية ضرائب الشركات المساهمة - 6 أكتوبر',
    registeredAddress: 'المنطقة الصناعية الثالثة - قطعة 14/ب - مدينة 6 أكتوبر - الجيزة',
    factoryGpsLocation: '',
    baseCurrency: 'EGP',
    decimalPrecision: 2,
    fiscalYearStart: '01-01',
    standardShiftHours: 8,
    contactEmail: 'operations@tawoos.com',
    contactPhone: '+20 2 3833 0000',
    etaCashSalesCapEgp: 25000,
    taxSerialPrefix: '',
    taxStartingSerial: '',
    taxStartingSerialLocked: false,
    dnSerialPrefix: '',
    dnStartingSerial: '',
    dnStartingSerialLocked: false,
  });

  const [collectionCounts, setCollectionCounts] = useState({});
  const [issuedSeqCounts, setIssuedSeqCounts] = useState({ tax: 0, dn: 0 });
  const [savedProfileBaseline, setSavedProfileBaseline] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // 1. Live subscribe to company_profile doc in system_config
  useEffect(() => {
    const unsubProfile = onSnapshot(doc(db, 'system_config', 'company_profile'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setSavedProfileBaseline(data);
        setCompanyProfile((prev) => ({ ...prev, ...data }));
      } else {
        setSavedProfileBaseline({});
      }
    });

    // Subscribe to sales_invoices to check whether Tax or DN sequences already have issued docs
    const unsubInvoices = onSnapshot(
      collection(db, 'sales_invoices'),
      (snap) => {
        let tax = 0;
        let dn = 0;
        snap.docs.forEach((d) => {
          const item = d.data();
          if (item?.docType === 'DeliveryNote' || item?.sequenceType === 'dn') dn += 1;
          else tax += 1;
        });
        setIssuedSeqCounts({ tax, dn });
      },
      (err) => {
        console.warn('Could not read sales_invoices sequence usage:', err?.message);
      }
    );

    // 2. Live subscribe to the 12 master collections for real-time counts
    const unsubs = MASTER_COLLECTIONS_REGISTRY.map((collName) => {
      return onSnapshot(collection(db, collName), (snap) => {
        setCollectionCounts((prev) => ({ ...prev, [collName]: snap.size }));
      }, (err) => {
        console.warn(`Could not count collection ${collName}:`, err.message);
      });
    });

    return () => {
      unsubProfile();
      unsubInvoices();
      unsubs.forEach((u) => u && u());
    };
  }, []);

  const isTaxStartLocked = Boolean(
    savedProfileBaseline?.taxStartingSerialLocked ||
      Number(savedProfileBaseline?.taxStartingSerial || 0) > 0 ||
      issuedSeqCounts.tax > 0
  );
  const isDnStartLocked = Boolean(
    savedProfileBaseline?.dnStartingSerialLocked ||
      Number(savedProfileBaseline?.dnStartingSerial || 0) > 0 ||
      issuedSeqCounts.dn > 0
  );

  // Save company profile
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!isGeneralAdmin) {
      alert(isAr ? 'تعديل بيانات الشركة مقتصر على المسؤول العام فقط.' : 'Only General Admin can update organization settings.');
      return;
    }

    setIsSaving(true);
    try {
      const profileRef = doc(db, 'system_config', 'company_profile');
      const [latestSnap, taxExistSnap, dnExistSnap] = await Promise.all([
        getDoc(profileRef),
        getDocs(query(collection(db, 'sales_invoices'), where('sequenceType', '==', 'tax'), limit(1))),
        getDocs(query(collection(db, 'sales_invoices'), where('sequenceType', '==', 'dn'), limit(1))),
      ]);
      const latestData = latestSnap.exists() ? latestSnap.data() : {};

      const taxLockedOnServer = Boolean(
        latestData.taxStartingSerialLocked ||
          Number(latestData.taxStartingSerial || 0) > 0 ||
          !taxExistSnap.empty
      );
      const dnLockedOnServer = Boolean(
        latestData.dnStartingSerialLocked ||
          Number(latestData.dnStartingSerial || 0) > 0 ||
          !dnExistSnap.empty
      );

      const parsedTaxStart = Math.floor(Number(companyProfile.taxStartingSerial || 0));
      const parsedDnStart = Math.floor(Number(companyProfile.dnStartingSerial || 0));

      const finalTaxStart = taxLockedOnServer
        ? Number(latestData.taxStartingSerial || 0) || ''
        : parsedTaxStart > 0
          ? parsedTaxStart
          : '';
      const finalDnStart = dnLockedOnServer
        ? Number(latestData.dnStartingSerial || 0) || ''
        : parsedDnStart > 0
          ? parsedDnStart
          : '';

      await setDoc(
        profileRef,
        {
          ...companyProfile,
          taxSerialPrefix: String(companyProfile.taxSerialPrefix || '').trim(),
          dnSerialPrefix: String(companyProfile.dnSerialPrefix || '').trim(),
          taxStartingSerial: finalTaxStart,
          taxStartingSerialLocked: Boolean(taxLockedOnServer || parsedTaxStart > 0),
          dnStartingSerial: finalDnStart,
          dnStartingSerialLocked: Boolean(dnLockedOnServer || parsedDnStart > 0),
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.id || 'admin',
        },
        { merge: true }
      );
      showToast(isAr ? 'تم حفظ إعدادات وتهيئة النظام بنجاح' : 'System configuration saved successfully');
    } catch (err) {
      console.error('Error saving system config:', err);
      alert(isAr ? 'حدث خطأ أثناء حفظ الإعدادات.' : 'Failed to save configuration.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 start-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 text-xs font-bold border border-slate-700 animate-in fade-in slide-in-from-bottom-3">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Grid: Company Profile Form & Live Master Collections Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Organization Profile & Financial Identity (2 cols on lg) */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-emerald-600" />
                <h3 className="font-extrabold text-sm text-slate-900">
                  {isAr ? 'البيانات الرسمية والملف القانوني للمنشأة' : 'Legal Entity & Commercial Credentials'}
                </h3>
              </div>
              <span className="text-[10px] text-slate-400 font-semibold">
                {isAr ? 'مستندات التوريد والفواتير' : 'Invoicing & Tax Compliance'}
              </span>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الشهرة التجاري (عربي)' : 'Trade Name (Arabic)'} *
                  </label>
                  <input
                    type="text"
                    value={companyProfile.tradeNameAr}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, tradeNameAr: e.target.value })}
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'اسم الشهرة التجاري (إنجليزي)' : 'Trade Name (English)'}
                  </label>
                  <input
                    type="text"
                    value={companyProfile.tradeNameEn}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, tradeNameEn: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'اسم الممول القانوني المسجل' : 'Legal Taxpayer Registered Name'} *
                </label>
                <input
                  type="text"
                  value={companyProfile.legalName}
                  disabled={!isGeneralAdmin}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, legalName: e.target.value })}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم البطاقة الضريبية' : 'Tax Card Number'}
                  </label>
                  <VatNumberInput
                    value={companyProfile.taxCardNumber}
                    disabled={!isGeneralAdmin}
                    onChange={(val) => setCompanyProfile((prev) => ({ ...prev, taxCardNumber: val }))}
                    className="w-full justify-center"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم السجل التجاري' : 'Commercial Register'}
                  </label>
                  <input
                    type="text"
                    value={companyProfile.commercialRegister}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, commercialRegister: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'المأمورية التابع لها' : 'Tax District'}
                  </label>
                  <input
                    type="text"
                    value={companyProfile.taxDistrict}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, taxDistrict: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr
                    ? 'حد الفاتورة النقدية بدون بطاقة ضريبية (منظومة الفاتورة الإلكترونية ETA — ج.م)'
                    : 'ETA Cash Sales Invoice Cap Without Buyer Tax Card (EGP)'}
                </label>
                <input
                  type="number"
                  min={1000}
                  step={500}
                  value={companyProfile.etaCashSalesCapEgp ?? 25000}
                  disabled={!isGeneralAdmin}
                  onChange={(e) =>
                    setCompanyProfile({
                      ...companyProfile,
                      etaCashSalesCapEgp: Math.max(1000, Number(e.target.value) || 25000),
                    })
                  }
                  className="w-full sm:w-64 px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                />
              </div>

              {/* Invoice & Delivery Note Sequences (Prefix + One-Time Starting Serial) */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Hash className="w-4 h-4 text-indigo-600" />
                    <h4 className="font-extrabold text-xs text-slate-800">
                      {isAr
                        ? 'ترقيم وبادئة مستندات الفواتير وإذون التسليم (يُحدد رقم البداية مرة واحدة)'
                        : 'Invoice & Delivery Note Serial Sequences & Prefixes (Starting # Set Once)'}
                    </h4>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    {isAr
                      ? 'يُغلق رقم البداية نهائياً بعد الحفظ الأول أو إصدار أول مستند'
                      : 'Starting serial locks permanently after first save or issuance'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Tax Sequence (Unified Tawoos + PL) */}
                  <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-indigo-950 text-xs">
                        {isAr ? 'الفواتير الضريبية (طاووس + علامة خاصة)' : 'Tax Invoices (Tawoos + PL)'}
                      </span>
                      {isTaxStartLocked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-black">
                          <Lock className="w-2.5 h-2.5" />
                          <span>{isAr ? 'مقفل (تم التحديد)' : 'Locked (Set)'}</span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'البادئة الاختيارية (Prefix)' : 'Optional Prefix'}
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={companyProfile.taxSerialPrefix || ''}
                          disabled={!isGeneralAdmin}
                          placeholder="e.g. INV-"
                          onChange={(e) =>
                            setCompanyProfile({ ...companyProfile, taxSerialPrefix: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'رقم بداية التسلسل (مرة واحدة)' : 'Starting Serial # (Once)'}
                        </label>
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step={1}
                          value={companyProfile.taxStartingSerial ?? ''}
                          disabled={!isGeneralAdmin || isTaxStartLocked}
                          placeholder="1"
                          onChange={(e) =>
                            setCompanyProfile({
                              ...companyProfile,
                              taxStartingSerial: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : '',
                            })
                          }
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white disabled:bg-slate-100 disabled:text-slate-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Delivery Notes Sequence */}
                  <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-amber-950 text-xs">
                        {isAr ? 'إذون التسليم (Delivery Notes)' : 'Delivery Notes (DN)'}
                      </span>
                      {isDnStartLocked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
                          <Lock className="w-2.5 h-2.5" />
                          <span>{isAr ? 'مقفل (تم التحديد)' : 'Locked (Set)'}</span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'البادئة الاختيارية (Prefix)' : 'Optional Prefix'}
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={companyProfile.dnSerialPrefix || ''}
                          disabled={!isGeneralAdmin}
                          placeholder="e.g. DN-"
                          onChange={(e) =>
                            setCompanyProfile({ ...companyProfile, dnSerialPrefix: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          {isAr ? 'رقم بداية التسلسل (مرة واحدة)' : 'Starting Serial # (Once)'}
                        </label>
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step={1}
                          value={companyProfile.dnStartingSerial ?? ''}
                          disabled={!isGeneralAdmin || isDnStartLocked}
                          placeholder="1"
                          onChange={(e) =>
                            setCompanyProfile({
                              ...companyProfile,
                              dnStartingSerial: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : '',
                            })
                          }
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono font-bold text-xs bg-white disabled:bg-slate-100 disabled:text-slate-600"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'العنوان والمقر الرئيسي للمصنع' : 'Factory Registered Address'}
                </label>
                <input
                  type="text"
                  value={companyProfile.registeredAddress}
                  disabled={!isGeneralAdmin}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, registeredAddress: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="flex items-center justify-between gap-2 font-bold text-slate-700 mb-1">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    {isAr
                      ? 'موقع المصنع / مخزن التام (رابط خرائط جوجل أو إحداثيات GPS لنقطة انطلاق الرحلات)'
                      : 'Factory / FG Warehouse GPS Location (Google Maps URL or lat, lng for Trip Routes)'}
                  </span>
                  {(() => {
                    const parsed = extractCoordinates(companyProfile.factoryGpsLocation || '');
                    if (!parsed) return null;
                    return (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-mono font-bold">
                        GPS ✓ {parsed.latStr}, {parsed.lngStr}
                      </span>
                    );
                  })()}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={companyProfile.factoryGpsLocation || ''}
                  disabled={!isGeneralAdmin}
                  onChange={(e) => setCompanyProfile({ ...companyProfile, factoryGpsLocation: e.target.value })}
                  placeholder="https://maps.google.com/... or 29.9668, 30.9299"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'البريد الإلكتروني للعمليات' : 'Operations Contact Email'}
                  </label>
                  <input
                    type="email"
                    value={companyProfile.contactEmail}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, contactEmail: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'الهاتف الرئيسي' : 'Main Phone'}
                  </label>
                  <input
                    type="tel"
                    value={companyProfile.contactPhone}
                    disabled={!isGeneralAdmin}
                    onChange={(e) => setCompanyProfile({ ...companyProfile, contactPhone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              {/* Operational Defaults */}
              <div className="pt-3 border-t border-slate-100">
                <h4 className="font-extrabold text-xs text-slate-800 mb-3">
                  {isAr ? 'المحددات التشغيلية والحسابية' : 'Operational & Accounting Defaults'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'العملة الأساسية' : 'Base Currency'}
                    </label>
                    <input
                      type="text"
                      value={companyProfile.baseCurrency}
                      disabled
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 font-mono font-bold"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'عدد الخانات العشرية' : 'Decimal Precision'}
                    </label>
                    <input
                      type="number"
                      value={companyProfile.decimalPrecision}
                      disabled={!isGeneralAdmin}
                      onChange={(e) => setCompanyProfile({ ...companyProfile, decimalPrecision: Number(e.target.value) })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'ساعات الوردية القياسية' : 'Standard Shift Hours'}
                    </label>
                    <input
                      type="number"
                      value={companyProfile.standardShiftHours}
                      disabled={!isGeneralAdmin}
                      onChange={(e) => setCompanyProfile({ ...companyProfile, standardShiftHours: Number(e.target.value) })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              {isGeneralAdmin && (
                <div className="pt-3 border-t border-slate-200 flex justify-end">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold transition shadow-xs disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    <span>{isSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ إعدادات المنشأة' : 'Save Organization Profile')}</span>
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Right Column: Live Master Collections Telemetry (12 Master Collections) */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-indigo-600" />
                <h3 className="font-extrabold text-sm text-slate-900">
                  {isAr ? `مصفوفة البيانات الأساسية (${MASTER_COLLECTIONS_REGISTRY.length})` : `Master Collections (${MASTER_COLLECTIONS_REGISTRY.length})`}
                </h3>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono font-bold text-[10px]">
                Live Cloud Sync
              </span>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              {isAr
                ? `الحالة الفورية لعدد السجلات المعتمدة في المجموعات الـ ${MASTER_COLLECTIONS_REGISTRY.length} الأساسية للنظام.`
                : `Real-time telemetry showing verified records in the ${MASTER_COLLECTIONS_REGISTRY.length} master collections.`}
            </p>

            <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto pe-1 text-xs">
              {MASTER_COLLECTIONS_REGISTRY.map((collKey, idx) => {
                const displayName = getCollectionDisplayName(collKey, isAr);
                const count = collectionCounts[collKey] || 0;
                return (
                  <div key={collKey} className="py-2 flex items-center justify-between gap-2 hover:bg-slate-50/60 px-1 rounded-lg transition">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-500 font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">
                          {displayName}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 truncate">
                          {collKey}
                        </div>
                      </div>
                    </div>

                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono font-bold text-xs shrink-0">
                      {count} {isAr ? 'سجل' : 'docs'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
