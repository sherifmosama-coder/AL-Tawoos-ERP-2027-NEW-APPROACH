import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { db, functions } from '../firebase';
import { httpsCallable } from 'firebase/functions';
import {
  doc,
  setDoc,
  onSnapshot,
  collection,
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
  Hash,
  KeyRound,
  FlaskConical,
  Wifi,
  Upload,
  RefreshCw,
  AlertTriangle,
  Usb,
  Ruler
} from 'lucide-react';
import { MASTER_COLLECTIONS_REGISTRY, COLLECTION_DISPLAY_NAMES, getCollectionDisplayName } from '../utils/adminCatalogs';
import PeacockLoader from './PeacockLoader';
import VatNumberInput from './VatNumberInput';
import { extractCoordinates } from '../utils/locationUtils';
import EtaUnitMappingModal from './invoicing/EtaUnitMappingModal';
import { useNotification } from '../context/NotificationContext';

export default function SystemConfigMaster({
  currentUser = {},
  permissions = {},
  onOpenTabAppearance = () => {},
  onOpenPermissionsMatrix = () => {}
}) {
  const { showAlert } = useNotification();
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
  const [isSaving, setIsSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  // ETA Portal Integration & Environment Vault state
  const [etaVaultForm, setEtaVaultForm] = useState({
    etaActivityCode: '1079',
    etaBranchCode: '0',
    preprodClientId: '',
    preprodSecret1: '',
    preprodSecret2: '',
    prodClientId: '',
    prodSecret1: '',
    prodSecret2: '',
  });
  const [isSavingEtaVault, setIsSavingEtaVault] = useState(false);
  const [etaTestResult, setEtaTestResult] = useState(null);
  const [isTestingEtaEnv, setIsTestingEtaEnv] = useState('');
  const [showProdConfirmBox, setShowProdConfirmBox] = useState(false);
  const [prodConfirmInput, setProdConfirmInput] = useState('');
  const [isSwitchingEtaEnv, setIsSwitchingEtaEnv] = useState(false);
  const [showEtaUnitModal, setShowEtaUnitModal] = useState(false);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // 1. Live subscribe to company_profile doc in system_config
  useEffect(() => {
    const unsubProfile = onSnapshot(doc(db, 'system_config', 'company_profile'), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setCompanyProfile((prev) => ({ ...prev, ...data }));
        setEtaVaultForm((prev) => ({
          ...prev,
          etaActivityCode: String(data.etaActivityCode || prev.etaActivityCode || '1079'),
          etaBranchCode: String(data.etaBranchCode ?? prev.etaBranchCode ?? '0'),
        }));
      }
    });

    // Subscribe to active sales_invoices to show how many docs currently exist per sequence
    const unsubInvoices = onSnapshot(
      collection(db, 'sales_invoices'),
      (snap) => {
        let tax = 0;
        let dn = 0;
        snap.docs.forEach((d) => {
          const item = d.data();
          const st = String(item?.status || 'issued').toLowerCase();
          if (st === 'voided' || st === 'superseded' || item?.isLatestVersion === false) return;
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

  // Save company profile (General Admin can freely adjust starting serials before going live)
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!isGeneralAdmin) {
      showAlert({ message: isAr ? 'تعديل بيانات الشركة مقتصر على المسؤول العام فقط.' : 'Only General Admin can update organization settings.', variant: 'warning' });
      return;
    }

    setIsSaving(true);
    try {
      const profileRef = doc(db, 'system_config', 'company_profile');
      const parsedTaxStart = Math.floor(Number(companyProfile.taxStartingSerial || 0));
      const parsedDnStart = Math.floor(Number(companyProfile.dnStartingSerial || 0));

      const finalTaxStart = parsedTaxStart > 0 ? parsedTaxStart : '';
      const finalDnStart = parsedDnStart > 0 ? parsedDnStart : '';

      await setDoc(
        profileRef,
        {
          ...companyProfile,
          taxSerialPrefix: String(companyProfile.taxSerialPrefix || '').trim(),
          dnSerialPrefix: String(companyProfile.dnSerialPrefix || '').trim(),
          taxStartingSerial: finalTaxStart,
          taxStartingSerialLocked: false,
          dnStartingSerial: finalDnStart,
          dnStartingSerialLocked: false,
          updatedAt: serverTimestamp(),
          updatedBy: currentUser?.id || 'admin',
        },
        { merge: true }
      );
      showToast(isAr ? 'تم حفظ إعدادات وتهيئة النظام بنجاح' : 'System configuration saved successfully');
    } catch (err) {
      console.error('Error saving system config:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ الإعدادات.' : 'Failed to save configuration.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleImportEtaCredentialsFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let section = null;
      const next = { ...etaVaultForm };
      for (const line of lines) {
        const lower = line.toLowerCase();
        if (lower.includes('pre-prod') || lower.includes('preprod')) {
          section = 'preprod';
          continue;
        }
        if (lower.includes('production') || lower.startsWith('prod')) {
          section = 'production';
          continue;
        }
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const key = line.slice(0, colonIdx).trim().toLowerCase();
        const val = line.slice(colonIdx + 1).trim();
        if (key.includes('activity')) {
          next.etaActivityCode = val || '1079';
          continue;
        }
        if (key.includes('branch')) {
          next.etaBranchCode = val || '0';
          continue;
        }
        if (section === 'preprod') {
          if (key.includes('client id') || key === 'clientid') next.preprodClientId = val;
          else if (key.includes('secret 1') || key === 'secret1') next.preprodSecret1 = val;
          else if (key.includes('secret 2') || key === 'secret2') next.preprodSecret2 = val;
        } else if (section === 'production') {
          if (key.includes('client id') || key === 'clientid') next.prodClientId = val;
          else if (key.includes('secret 1') || key === 'secret1') next.prodSecret1 = val;
          else if (key.includes('secret 2') || key === 'secret2') next.prodSecret2 = val;
        }
      }
      setEtaVaultForm(next);
      showToast(
        isAr
          ? 'تم استيراد مفاتيح ETA محلياً. اضغط "حفظ مفاتيح الربط المشفرة" لاعتمادها على الخادم.'
          : 'Loaded ETA keys locally. Click "Save Encrypted ETA Keys" to store server-side.'
      );
    } catch (err) {
      showAlert({ message: err?.message || 'Failed to parse credentials file.', variant: 'error' });
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveEtaCredentials = async (e) => {
    e.preventDefault();
    if (!isGeneralAdmin) return;
    setIsSavingEtaVault(true);
    try {
      const fn = httpsCallable(functions, 'salesSaveEtaCredentials');
      const payload = {
        etaActivityCode: String(etaVaultForm.etaActivityCode || '1079').trim(),
        etaBranchCode: String(etaVaultForm.etaBranchCode ?? '0').trim(),
        currentUser,
      };
      if (etaVaultForm.preprodClientId || etaVaultForm.preprodSecret1 || etaVaultForm.preprodSecret2) {
        payload.preprod = {
          clientId: etaVaultForm.preprodClientId.trim(),
          secret1: etaVaultForm.preprodSecret1.trim(),
          secret2: etaVaultForm.preprodSecret2.trim(),
        };
      }
      if (etaVaultForm.prodClientId || etaVaultForm.prodSecret1 || etaVaultForm.prodSecret2) {
        payload.production = {
          clientId: etaVaultForm.prodClientId.trim(),
          secret1: etaVaultForm.prodSecret1.trim(),
          secret2: etaVaultForm.prodSecret2.trim(),
        };
      }
      await fn(payload);
      // Clear raw secret strings from browser state immediately after secure server save
      setEtaVaultForm((prev) => ({
        ...prev,
        preprodClientId: '',
        preprodSecret1: '',
        preprodSecret2: '',
        prodClientId: '',
        prodSecret1: '',
        prodSecret2: '',
      }));
      showToast(
        isAr
          ? 'تم حفظ مفاتيح منظومة الفاتورة الإلكترونية (ETA) في الخزينة المحمية بالخادم'
          : 'ETA credentials securely saved in server-only vault'
      );
    } catch (err) {
      console.error('salesSaveEtaCredentials error:', err);
      showAlert({ message: err?.message || (isAr ? 'تعذر حفظ مفاتيح ETA.' : 'Failed to save ETA credentials.'), variant: 'error' });
    } finally {
      setIsSavingEtaVault(false);
    }
  };

  const handleTestEtaConnection = async (env) => {
    setIsTestingEtaEnv(env);
    setEtaTestResult(null);
    try {
      const fn = httpsCallable(functions, 'salesTestEtaConnection');
      const res = await fn({ environment: env });
      const data = res.data || {};
      setEtaTestResult({
        env,
        ...data,
        ok: Boolean(data.ok || data.success),
        idUrl:
          data.idUrl ||
          (env === 'production' ? 'id.eta.gov.eg' : 'id.preprod.eta.gov.eg'),
      });
    } catch (err) {
      setEtaTestResult({
        env,
        ok: false,
        error: err?.message || (isAr ? 'فشل اختبار الاتصال' : 'Connection test failed'),
      });
    } finally {
      setIsTestingEtaEnv('');
    }
  };

  const handleSwitchEtaEnvironment = async (targetEnv) => {
    if (!isGeneralAdmin) return;
    if (targetEnv === 'production' && prodConfirmInput.trim().toUpperCase() !== 'PRODUCTION') {
      showAlert({ message: isAr ? 'اكتب كلمة PRODUCTION للتأكيد الصريح.' : 'Type PRODUCTION to confirm switching live.', variant: 'warning' });
      return;
    }
    setIsSwitchingEtaEnv(true);
    try {
      const fn = httpsCallable(functions, 'salesSwitchEtaEnvironment');
      await fn({
        environment: targetEnv,
        confirmPhrase: targetEnv === 'production' ? prodConfirmInput.trim().toUpperCase() : '',
        currentUser,
      });
      setShowProdConfirmBox(false);
      setProdConfirmInput('');
      showToast(
        targetEnv === 'production'
          ? isAr
            ? 'تم التحويل إلى بيئة التشغيل الفعلي (ETA Production LIVE)'
            : 'Switched to ETA Production (LIVE)'
          : isAr
            ? 'تم التحويل إلى بيئة الاختبار (ETA Pre-Prod Sandbox)'
            : 'Switched to ETA Pre-Production Sandbox'
      );
    } catch (err) {
      showAlert({ message: err?.message || (isAr ? 'تعذر تغيير البيئة.' : 'Failed to switch ETA environment.'), variant: 'error' });
    } finally {
      setIsSwitchingEtaEnv(false);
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
                  placeholder="0"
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

              {/* Invoice & Delivery Note Sequences (Prefix + Starting Serial) */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Hash className="w-4 h-4 text-indigo-600" />
                    <h4 className="font-extrabold text-xs text-slate-800">
                      {isAr
                        ? 'ترقيم وبادئة مستندات الفواتير وإذون التسليم'
                        : 'Invoice & Delivery Note Serial Sequences & Prefixes'}
                    </h4>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                    <ShieldCheck className="w-3 h-3" />
                    <span>
                      {isAr
                        ? 'قابل للتعديل بواسطة المسؤول العام فقط'
                        : 'Editable by General Admin only'}
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Tax Sequence (Unified Tawoos + PL) */}
                  <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-indigo-950 text-xs">
                        {isAr ? 'الفواتير الضريبية (طاووس + علامة خاصة)' : 'Tax Invoices (Tawoos + PL)'}
                      </span>
                      {issuedSeqCounts.tax > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-black font-mono">
                          {issuedSeqCounts.tax} {isAr ? 'مستند صادر' : 'issued'}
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
                          {isAr ? 'رقم بداية التسلسل' : 'Starting Serial #'}
                        </label>
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step={1}
                          value={companyProfile.taxStartingSerial ?? ''}
                          disabled={!isGeneralAdmin}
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
                      {issuedSeqCounts.dn > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black font-mono">
                          {issuedSeqCounts.dn} {isAr ? 'مستند صادر' : 'issued'}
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
                          {isAr ? 'رقم بداية التسلسل' : 'Starting Serial #'}
                        </label>
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step={1}
                          value={companyProfile.dnStartingSerial ?? ''}
                          disabled={!isGeneralAdmin}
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
                      placeholder="0"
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
                      placeholder="0"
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

          {/* ETA Portal Integration & Environment Vault (Server-Side Secrets) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-sky-600" />
                <div>
                  <h3
                    className="font-extrabold text-sm text-slate-900"
                    title={isAr
                      ? 'يتم تخزين المفاتيح السرية في خزينة الخادم فقط (system_secrets) ولا تصل للمتصفح.'
                      : 'Client secrets are stored exclusively in server-side system_secrets and never exposed to browsers.'}
                  >
                    {isAr
                      ? 'تكامل الفاتورة الإلكترونية (ETA API & e-Token)'
                      : 'Egypt ETA e-Invoicing Integration'}
                  </h3>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowEtaUnitModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-black cursor-pointer transition"
                  title={isAr ? 'تعيين أكواد وحدات المنتجات الرسمية لبوابة الضرائب (ETA)' : 'Map product units to official ETA UnitTypes'}
                >
                  <Ruler className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{isAr ? 'تعيين وحدات ETA للمنتجات' : 'ETA Product Units'}</span>
                  {companyProfile?.etaUnitMappings && Object.keys(companyProfile.etaUnitMappings).length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-mono">
                      {Object.keys(companyProfile.etaUnitMappings).length}
                    </span>
                  )}
                </button>

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-black ${
                    companyProfile.etaEnvironment === 'production'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-sky-50 border-sky-300 text-sky-900'
                  }`}
                >
                  {companyProfile.etaEnvironment === 'production' ? (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{isAr ? 'بيئة التشغيل الفعلي: PRODUCTION v1.0' : 'ACTIVE: PRODUCTION (v1.0)'}</span>
                    </>
                  ) : (
                    <>
                      <FlaskConical className="w-3.5 h-3.5 text-sky-600" />
                      <span>{isAr ? 'بيئة الاختبار: PRE-PROD Sandbox' : 'ACTIVE: PRE-PROD Sandbox'}</span>
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* Active Environment Switcher (General Admin Explicit Confirmation Guard) */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-black text-slate-800">
                  {isAr ? 'تبديل بيئة الإرسال لمصلحة الضرائب' : 'Active ETA Submission Environment'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isAr
                    ? 'الإرسال لبيئة التشغيل الفعلي يتطلب تأكيد المسؤول العام + توقيع USB e-Token.'
                    : 'Switching to Live Production requires explicit General Admin confirmation and Windows USB e-Token signing.'}
                </div>
              </div>

              {isGeneralAdmin ? (
                <div className="flex flex-wrap items-center gap-2">
                  {companyProfile.etaEnvironment === 'production' ? (
                    <button
                      type="button"
                      disabled={isSwitchingEtaEnv}
                      onClick={() => handleSwitchEtaEnvironment('preprod')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100 font-bold cursor-pointer"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      <span>{isAr ? 'العودة إلى Pre-Prod Sandbox' : 'Switch to Pre-Prod Sandbox'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!companyProfile.etaProdConfigured}
                      onClick={() => setShowProdConfirmBox((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-400 bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-50"
                      title={
                        !companyProfile.etaProdConfigured
                          ? isAr
                            ? 'احفظ مفاتيح Production أولاً'
                            : 'Save Production credentials first'
                          : ''
                      }
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{isAr ? 'التحويل إلى التشغيل الفعلي (Production)' : 'Switch to Production LIVE'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                  <Lock className="w-3 h-3" />
                  <span>{isAr ? 'مقتصر على المسؤول العام' : 'General Admin only'}</span>
                </span>
              )}
            </div>

            {showProdConfirmBox && isGeneralAdmin && companyProfile.etaEnvironment !== 'production' && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-xs">
                <div className="flex items-start gap-2 text-amber-950 font-black">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    {isAr
                      ? 'تنبيه هام: التحويل إلى Production سيجعل كل الموافقات ترسل مستندات ضريبية رسمية لمصلحة الضرائب المصرية.'
                      : 'Explicit Confirmation Required: Production mode transmits legally binding invoices signed via USB e-Token to Egypt ETA.'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={prodConfirmInput}
                    onChange={(e) => setProdConfirmInput(e.target.value)}
                    placeholder="Type PRODUCTION"
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-mono font-bold text-xs w-48"
                  />
                  <button
                    type="button"
                    disabled={isSwitchingEtaEnv || prodConfirmInput.trim().toUpperCase() !== 'PRODUCTION'}
                    onClick={() => handleSwitchEtaEnvironment('production')}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer disabled:opacity-50"
                  >
                    {isSwitchingEtaEnv
                      ? isAr
                        ? 'جاري التحويل...'
                        : 'Switching...'
                      : isAr
                        ? 'تأكيد التحويل إلى Production'
                        : 'Confirm Switch to Production'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowProdConfirmBox(false);
                      setProdConfirmInput('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}

            {/* Status Cards & Quick Connection Test */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-slate-800">
                    {isAr ? 'Pre-Production (بيئة التجارب)' : 'Pre-Production Sandbox'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                      companyProfile.etaPreprodConfigured
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {companyProfile.etaPreprodConfigured
                      ? isAr
                        ? 'مُهيأ'
                        : 'Configured'
                      : isAr
                        ? 'غير مهيأ'
                        : 'Not Set'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  Client ID: {companyProfile.etaPreprodClientIdMasked || '—'}
                </div>
                {isGeneralAdmin && companyProfile.etaPreprodConfigured && (
                  <button
                    type="button"
                    disabled={Boolean(isTestingEtaEnv)}
                    onClick={() => handleTestEtaConnection('preprod')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-[11px] font-bold text-slate-800 cursor-pointer"
                  >
                    {isTestingEtaEnv === 'preprod' ? (
                      <PeacockLoader size="xxs" inline />
                    ) : (
                      <Wifi className="w-3 h-3 text-sky-600" />
                    )}
                    <span>{isAr ? 'اختبار اتصال Pre-Prod' : 'Test Pre-Prod OAuth'}</span>
                  </button>
                )}
              </div>

              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-slate-800">
                    {isAr ? 'Production (البيئة الفعلية)' : 'Production (Live Tax Authority)'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                      companyProfile.etaProdConfigured
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {companyProfile.etaProdConfigured
                      ? isAr
                        ? 'مُهيأ'
                        : 'Configured'
                      : isAr
                        ? 'غير مهيأ'
                        : 'Not Set'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  Client ID: {companyProfile.etaProdClientIdMasked || '—'}
                </div>
                {isGeneralAdmin && companyProfile.etaProdConfigured && (
                  <button
                    type="button"
                    disabled={Boolean(isTestingEtaEnv)}
                    onClick={() => handleTestEtaConnection('production')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-[11px] font-bold text-slate-800 cursor-pointer"
                  >
                    {isTestingEtaEnv === 'production' ? (
                      <PeacockLoader size="xxs" inline />
                    ) : (
                      <Wifi className="w-3 h-3 text-emerald-600" />
                    )}
                    <span>{isAr ? 'اختبار اتصال Production' : 'Test Production OAuth'}</span>
                  </button>
                )}
              </div>
            </div>

            {etaTestResult && (
              <div
                className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                  etaTestResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <span>
                  {etaTestResult.ok
                    ? isAr
                      ? `اتصال ${etaTestResult.env} ناجح (${etaTestResult.idUrl}) • صلاحية التوكن ${etaTestResult.expiresIn} ثانية`
                      : `${etaTestResult.env} OAuth Connected (${etaTestResult.idUrl}) • expires in ${etaTestResult.expiresIn}s`
                    : `${etaTestResult.env}: ${etaTestResult.error}`}
                </span>
              </div>
            )}

            {/* General Admin Encrypted Key Entry + Quick File Import */}
            {isGeneralAdmin && (
              <form onSubmit={handleSaveEtaCredentials} className="space-y-3 pt-2 border-t border-slate-100 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-800">
                    {isAr ? 'تحديث بيانات الربط السرية (تُحفظ بالخادم فقط)' : 'Update ETA Credentials (Write-Only Server Vault)'}
                  </span>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isAr ? 'استيراد ملف ETA PORTAL.TXT' : 'Import ETA PORTAL.TXT'}</span>
                    <input
                      type="file"
                      accept=".txt,text/plain"
                      onChange={handleImportEtaCredentialsFile}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'كود النشاط الضريبي (Activity Code)' : 'Taxpayer Activity Code'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={etaVaultForm.etaActivityCode}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, etaActivityCode: e.target.value })}
                      placeholder="1079"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-xl font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      {isAr ? 'كود الفرع المسجل (Branch Code)' : 'ETA Registered Branch Code'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={etaVaultForm.etaBranchCode}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, etaBranchCode: e.target.value })}
                      placeholder="0"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-xl font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl border border-sky-200 bg-sky-50/40 space-y-2">
                    <div className="font-black text-sky-900 text-[11px]">Pre-Production (Sandbox)</div>
                    <input
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      value={etaVaultForm.preprodClientId}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, preprodClientId: e.target.value })}
                      placeholder={companyProfile.etaPreprodClientIdMasked || 'Pre-Prod Client ID'}
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={etaVaultForm.preprodSecret1}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, preprodSecret1: e.target.value })}
                      placeholder="Pre-Prod Secret 1 (leave blank to keep)"
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={etaVaultForm.preprodSecret2}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, preprodSecret2: e.target.value })}
                      placeholder="Pre-Prod Secret 2 (optional)"
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                  </div>

                  <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-2">
                    <div className="font-black text-emerald-900 text-[11px]">Production (Live)</div>
                    <input
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      value={etaVaultForm.prodClientId}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, prodClientId: e.target.value })}
                      placeholder={companyProfile.etaProdClientIdMasked || 'Production Client ID'}
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={etaVaultForm.prodSecret1}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, prodSecret1: e.target.value })}
                      placeholder="Production Secret 1 (leave blank to keep)"
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={etaVaultForm.prodSecret2}
                      onChange={(e) => setEtaVaultForm({ ...etaVaultForm, prodSecret2: e.target.value })}
                      placeholder="Production Secret 2 (optional)"
                      className="w-full px-2.5 py-1.5 border border-slate-300 bg-white rounded-lg font-mono text-[11px]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Usb className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>
                      {isAr
                        ? 'جهاز التوقيع على ويندوز: شغّل tools/eta-usb-signer-windows/Start-EtaSigner.bat (منفذ 18499).'
                        : 'Windows USB Token Signer: Run tools/eta-usb-signer-windows/Start-EtaSigner.bat on port 18499.'}
                    </span>
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingEtaVault}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {isSavingEtaVault
                        ? isAr
                          ? 'جاري التشفير والحفظ...'
                          : 'Encrypting & Saving...'
                        : isAr
                          ? 'حفظ مفاتيح ETA في الخادم'
                          : 'Save Encrypted ETA Keys'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Right Column: Live Master Collections Telemetry (12 Master Collections) */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div
                className="flex items-center gap-2"
                title={isAr
                  ? `الحالة الفورية لعدد السجلات المعتمدة في المجموعات الـ ${MASTER_COLLECTIONS_REGISTRY.length} الأساسية للنظام.`
                  : `Real-time telemetry showing verified records in the ${MASTER_COLLECTIONS_REGISTRY.length} master collections.`}
              >
                <Server className="h-4 w-4 text-indigo-600" />
                <h3 className="font-extrabold text-sm text-slate-900">
                  {isAr ? `مصفوفة البيانات الأساسية (${MASTER_COLLECTIONS_REGISTRY.length})` : `Master Collections (${MASTER_COLLECTIONS_REGISTRY.length})`}
                </h3>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 font-mono font-bold text-[10px]">
                Live Cloud Sync
              </span>
            </div>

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

      <EtaUnitMappingModal
        isOpen={showEtaUnitModal}
        onClose={() => setShowEtaUnitModal(false)}
        isAr={isAr}
        isGeneralAdmin={isGeneralAdmin}
        companyProfile={companyProfile}
        currentUser={currentUser}
        onSaved={() => showToast(isAr ? 'تم حفظ تعيينات وحدات ETA بنجاح' : 'ETA unit mappings saved')}
      />
    </div>
  );
}
