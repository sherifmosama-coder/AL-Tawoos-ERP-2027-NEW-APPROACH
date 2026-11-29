import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { httpsCallable } from 'firebase/functions';
import {
  Send,
  RefreshCw,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  FlaskConical,
  Usb,
  Globe,
  Eye,
  Lock,
  Code2,
  ExternalLink,
  Clock,
} from 'lucide-react';
import { functions } from '../../firebase';
import {
  ETA_ENVIRONMENTS,
  buildEtaDocumentPayload,
  canonicalizeEtaDocument,
  reconcileEtaAlignment,
} from '../../utils/etaInvoicingEngine';
import { formatSerialWithPrefix } from '../../utils/salesInvoicingEngine';

const USB_SIGNER_URL = 'http://127.0.0.1:18499';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const CATEGORY_STYLE = {
  valid: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  submitted: 'bg-sky-50 text-sky-900 border-sky-300',
  invalid: 'bg-rose-50 text-rose-900 border-rose-300',
  ready: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  blocked: 'bg-amber-50 text-amber-900 border-amber-300',
  portal_only: 'bg-violet-50 text-violet-900 border-violet-300',
};

export default function EtaSyncSubtab({
  invoices = [],
  etaPortalDocs = [],
  companyProfile = {},
  clientsMap = {},
  productsMap = {},
  canApproveAndSubmitEta = false,
  currentUser = {},
  searchTerm = '',
  isAr = true,
  onOpenPreview = () => {},
}) {
  const activeEnv =
    companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
      ? ETA_ENVIRONMENTS.PRODUCTION
      : ETA_ENVIRONMENTS.PREPROD;
  const isProd = activeEnv === ETA_ENVIRONMENTS.PRODUCTION;

  const [categoryFilter, setCategoryFilter] = useState('all'); // 'all' | 'ready' | 'blocked' | 'submitted' | 'valid' | 'invalid' | 'portal_only'
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [lastSyncBanner, setLastSyncBanner] = useState(null);
  const [pushingDocId, setPushingDocId] = useState('');
  const [pushFeedback, setPushFeedback] = useState(null);
  const [expandedJsonDocId, setExpandedJsonDocId] = useState('');
  const [barcodeSelectionsByDocId, setBarcodeSelectionsByDocId] = useState({});
  const [usbStatus, setUsbStatus] = useState({
    checking: false,
    online: false,
    tokenDetected: false,
    selectedCertificate: null,
    error: '',
  });

  const checkUsbSignerHealth = useCallback(async () => {
    setUsbStatus((prev) => ({ ...prev, checking: true, error: '' }));
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(`${USB_SIGNER_URL}/health`, { signal: controller.signal });
      clearTimeout(t);
      const data = await res.json().catch(() => ({}));
      setUsbStatus({
        checking: false,
        online: Boolean(res.ok && data?.ok),
        tokenDetected: Boolean(data?.tokenDetected),
        selectedCertificate: data?.selectedCertificate || null,
        error: '',
      });
    } catch {
      setUsbStatus({
        checking: false,
        online: false,
        tokenDetected: false,
        selectedCertificate: null,
        error: isAr
          ? 'جسر التوقيع المحلي غير متصل (127.0.0.1:18499)'
          : 'Local USB signer bridge offline (127.0.0.1:18499)',
      });
    }
  }, [isAr]);

  useEffect(() => {
    if (isProd) {
      checkUsbSignerHealth();
    }
  }, [isProd, checkUsbSignerHealth]);

  const handleSyncNow = useCallback(
    async ({ silent = false } = {}) => {
      setIsSyncing(true);
      if (!silent) setLastSyncBanner(null);
      try {
        const fn = httpsCallable(functions, 'salesSyncEtaDocuments');
        const res = await fn({ currentUser });
        const d = res.data || {};
        setLastSyncBanner({
          ok: true,
          message: isAr
            ? `تمت المزامنة (${d.environment}) • مستندات البوابة: ${d.syncedPortalCount || 0} • تحديثات ERP: ${d.updatedErpCount || 0}`
            : `Synced (${d.environment}) • Portal docs: ${d.syncedPortalCount || 0} • ERP status updates: ${d.updatedErpCount || 0}`,
        });
      } catch (err) {
        if (!silent) {
          setLastSyncBanner({
            ok: false,
            message: err?.message || (isAr ? 'فشلت مزامنة ETA.' : 'Failed to sync with ETA.'),
          });
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [currentUser, isAr]
  );

  useEffect(() => {
    if (!autoSyncEnabled) return undefined;
    handleSyncNow({ silent: true });
    const interval = setInterval(() => {
      handleSyncNow({ silent: true });
    }, 60000);
    return () => clearInterval(interval);
  }, [autoSyncEnabled, handleSyncNow]);

  const envPortalDocs = useMemo(
    () => (etaPortalDocs || []).filter((p) => !p.environment || p.environment === activeEnv),
    [etaPortalDocs, activeEnv]
  );

  const alignment = useMemo(
    () =>
      reconcileEtaAlignment(invoices, envPortalDocs, {
        companyProfile,
        clientsMap,
        productsMap,
        barcodeSelectionsByDocId,
      }),
    [invoices, envPortalDocs, companyProfile, clientsMap, productsMap, barcodeSelectionsByDocId]
  );

  const filteredErpEntries = useMemo(() => {
    const q = String(searchTerm || '').trim().toLowerCase();
    return (alignment.erpEntries || []).filter((entry) => {
      if (categoryFilter === 'portal_only') return false;
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (!q) return true;
      const d = entry.docItem || {};
      const hay = `${d.serialNo || ''} ${d.orderNo || ''} ${d.clientName || ''} ${d.etaUuid || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [alignment.erpEntries, categoryFilter, searchTerm]);

  const filteredPortalOnly = useMemo(() => {
    if (categoryFilter !== 'all' && categoryFilter !== 'portal_only') return [];
    const q = String(searchTerm || '').trim().toLowerCase();
    return (alignment.portalOnlyDocs || []).filter((p) => {
      if (!q) return true;
      const hay = `${p.internalId || ''} ${p.uuid || ''} ${p.receiverName || ''} ${p.receiverId || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [alignment.portalOnlyDocs, categoryFilter, searchTerm]);

  const handleApproveAndPush = async (entry) => {
    if (!canApproveAndSubmitEta) return;
    const docItem = entry.docItem;
    const docId = docItem.id || docItem.docId;
    setPushingDocId(docId);
    setPushFeedback(null);

    try {
      const client = entry.client;
      const etaDocument = buildEtaDocumentPayload(docItem, {
        companyProfile,
        client,
        productsMap,
        environment: activeEnv,
        barcodeSelections: barcodeSelectionsByDocId?.[docId] || {},
      });

      let signatures = [];
      if (isProd) {
        const canonicalString = canonicalizeEtaDocument(etaDocument);
        let signRes;
        try {
          signRes = await fetch(`${USB_SIGNER_URL}/sign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ canonicalString }),
          });
        } catch {
          throw new Error(
            isAr
              ? 'جسر التوقيع الإلكتروني (Windows USB e-Token) غير متصل على http://127.0.0.1:18499. شغّل ملف tools/eta-usb-signer-windows/Start-EtaSigner.bat على جهاز الويندوز أولاً.'
              : 'Windows USB e-Token Signing Bridge is not running on http://127.0.0.1:18499. Run tools/eta-usb-signer-windows/Start-EtaSigner.bat on Windows first.'
          );
        }
        const signJson = await signRes.json().catch(() => ({}));
        if (!signRes.ok || !signJson?.ok || !signJson?.value) {
          throw new Error(
            signJson?.error ||
              (isAr ? 'فشل التوقيع باستخدام التوكين الإلكتروني (USB e-Token).' : 'USB e-Token CAdES-BES signing failed.')
          );
        }
        signatures = [{ signatureType: signJson.signatureType || 'I', value: signJson.value }];
      }

      const fn = httpsCallable(functions, 'salesSubmitInvoiceToEta');
      const res = await fn({
        docId,
        etaDocument,
        signatures,
        currentUser,
      });
      const resData = res.data || {};
      const isAccepted = Boolean(resData.success || resData.accepted);
      if (isAccepted) {
        setPushFeedback({
          ok: true,
          message: isAr
            ? `تم اعتماد وإرسال الفاتورة #${docItem.serialNo} إلى ETA (${resData.environment}) • UUID: ${resData.etaUuid || 'Pending'}`
            : `Approved & pushed invoice #${docItem.serialNo} to ETA (${resData.environment}) • UUID: ${resData.etaUuid || 'Pending'}`,
        });
      } else {
        const errSummary =
          Array.isArray(resData.validationErrors) && resData.validationErrors.length > 0
            ? resData.validationErrors
                .map((ve) =>
                  Array.isArray(ve.details) && ve.details.length > 0
                    ? ve.details
                        .map((d) => `${d.target ? `[${d.target}] ` : ''}${d.message || d.code}`.trim())
                        .join(' | ')
                    : ve.message || ve.code
                )
                .join(' | ')
            : resData.errorMessage || '';
        setPushFeedback({
          ok: false,
          message: isAr
            ? `رفضت منظومة ETA الفاتورة #${docItem.serialNo}: ${errSummary || 'راجع الأخطاء'}`
            : `ETA rejected invoice #${docItem.serialNo}: ${errSummary || 'Check validation errors'}`,
        });
      }
    } catch (err) {
      setPushFeedback({
        ok: false,
        message: err?.message || (isAr ? 'حدث خطأ أثناء إرسال الفاتورة إلى ETA.' : 'Failed to push invoice to ETA.'),
      });
    } finally {
      setPushingDocId('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Top ETA Control Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-black ${
                isProd
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-sky-50 border-sky-300 text-sky-950'
              }`}
            >
              {isProd ? <ShieldCheck className="w-4 h-4 text-emerald-600" /> : <FlaskConical className="w-4 h-4 text-sky-600" />}
              <span>
                {isProd
                  ? isAr
                    ? 'البيئة النشطة: PRODUCTION (v1.0 فعلي)'
                    : 'Active Env: PRODUCTION (v1.0 LIVE)'
                  : isAr
                    ? 'البيئة النشطة: PRE-PROD Sandbox (v0.9)'
                    : 'Active Env: PRE-PROD Sandbox (v0.9)'}
              </span>
            </span>

            <span className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] font-bold text-slate-700">
              RIN: {companyProfile?.taxCardNumber || '—'} • Activity: {companyProfile?.etaActivityCode || '1079'} • Br:{' '}
              {companyProfile?.etaBranchCode ?? '0'}
            </span>

            {canApproveAndSubmitEta ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-[11px] font-black">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                <span>{isAr ? 'مصرّح بالاعتماد والإرسال لـ ETA' : 'ETA Approver Authorized'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-bold">
                <Lock className="w-3.5 h-3.5" />
                <span>{isAr ? 'صلاحية عرض فقط (الاعتماد للمفوضين)' : 'Read-Only (Approval Role Required)'}</span>
              </span>
            )}
          </div>

          {/* Sync + Auto-Sync + USB Bridge Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {isProd && (
              <button
                type="button"
                onClick={checkUsbSignerHealth}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                  usbStatus.online && usbStatus.tokenDetected
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : usbStatus.online
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
                title={usbStatus.selectedCertificate?.subject || usbStatus.error || 'Click to test local USB token bridge'}
              >
                <Usb className={`w-3.5 h-3.5 ${usbStatus.checking ? 'animate-pulse' : ''}`} />
                <span>
                  {usbStatus.checking
                    ? isAr
                      ? 'فحص USB...'
                      : 'Checking USB...'
                    : usbStatus.online && usbStatus.tokenDetected
                      ? isAr
                        ? 'USB e-Token متصل وجاهز'
                        : 'USB e-Token Ready'
                      : usbStatus.online
                        ? isAr
                          ? 'الجسر متصل • أدخل التوكين'
                          : 'Bridge On • Plug Token'
                        : isAr
                          ? 'جسر USB غير متصل'
                          : 'USB Bridge Offline'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setAutoSyncEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                autoSyncEnabled
                  ? 'bg-indigo-600 text-white border-indigo-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{isAr ? (autoSyncEnabled ? 'مزامنة تلقائية: مفعّلة (60ث)' : 'تفعيل المزامنة التلقائية') : autoSyncEnabled ? 'Auto-Sync ON (60s)' : 'Enable Auto-Sync'}</span>
            </button>

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => handleSyncNow({ silent: false })}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? (isAr ? 'جاري المزامنة...' : 'Syncing ETA...') : isAr ? 'مزامنة مع بوابة ETA الآن' : 'Sync with ETA Now'}</span>
            </button>
          </div>
        </div>

        {(lastSyncBanner || pushFeedback) && (
          <div className="space-y-1.5">
            {lastSyncBanner && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs font-bold ${
                  lastSyncBanner.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {lastSyncBanner.message}
              </div>
            )}
            {pushFeedback && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs font-bold ${
                  pushFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {pushFeedback.message}
              </div>
            )}
          </div>
        )}

        {/* Clickable Alignment Scorecards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
          {[
            { id: 'all', labelAr: 'الكل', labelEn: 'All Tracked', count: alignment.counts.totalErpTax + alignment.counts.portalOnly, cls: 'bg-slate-50 border-slate-200 text-slate-900' },
            { id: 'ready', labelAr: 'جاهز للإرسال', labelEn: 'Ready to Push', count: alignment.counts.ready, cls: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
            { id: 'blocked', labelAr: 'بيانات ناقصة', labelEn: 'Blocked', count: alignment.counts.blocked, cls: 'bg-amber-50 border-amber-200 text-amber-900' },
            { id: 'submitted', labelAr: 'قيد المراجعة بـ ETA', labelEn: 'Submitted', count: alignment.counts.submitted, cls: 'bg-sky-50 border-sky-200 text-sky-900' },
            { id: 'valid', labelAr: 'صحيح ومعتمد (Valid)', labelEn: 'ETA Valid', count: alignment.counts.valid, cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
            { id: 'invalid', labelAr: 'مرفوض (Invalid)', labelEn: 'Invalid / Retry', count: alignment.counts.invalid, cls: 'bg-rose-50 border-rose-200 text-rose-900' },
            { id: 'portal_only', labelAr: 'صادر من البوابة يدوياً', labelEn: 'Portal-Only Manual', count: alignment.counts.portalOnly, cls: 'bg-violet-50 border-violet-200 text-violet-900' },
          ].map((tile) => (
            <button
              key={tile.id}
              type="button"
              onClick={() => setCategoryFilter(tile.id)}
              className={`text-start rounded-xl border px-3 py-2 cursor-pointer transition ${tile.cls} ${
                categoryFilter === tile.id ? 'ring-2 ring-slate-900 shadow-2xs' : 'opacity-90 hover:opacity-100'
              }`}
            >
              <div className="text-[10.5px] font-bold opacity-80 truncate">{isAr ? tile.labelAr : tile.labelEn}</div>
              <div className="font-mono font-black text-sm mt-0.5">{tile.count}</div>
            </button>
          ))}
        </div>
      </div>

      {/* ERP Tax Documents Alignment Queue */}
      {categoryFilter !== 'portal_only' && (
        <div className="space-y-2.5">
          {filteredErpEntries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-bold text-slate-400">
              {isAr ? 'لا توجد فواتير ضريبية مطابقة لهذا الفلتر.' : 'No tax invoices match this ETA alignment filter.'}
            </div>
          ) : (
            filteredErpEntries.map((entry) => {
              const { docItem, client, readiness, portalMatch, category, effectiveEtaStatus } = entry;
              const docId = docItem.id || docItem.docId;
              const formattedSerial = formatSerialWithPrefix(
                docItem.serialNo,
                docItem.docType,
                companyProfile
              );
              const isJsonOpen = expandedJsonDocId === docId;
              const previewPayload = isJsonOpen
                ? buildEtaDocumentPayload(docItem, {
                    companyProfile,
                    client,
                    productsMap,
                    environment: activeEnv,
                    barcodeSelections: barcodeSelectionsByDocId?.[docId] || {},
                  })
                : null;
              const dualItemChecks = (readiness.itemChecks || []).filter(
                (chk) => chk.largeBarcode && chk.smallBarcode && chk.largeBarcode !== chk.smallBarcode && chk.source !== 'eta_code'
              );
              const canPushThisDoc =
                canApproveAndSubmitEta &&
                readiness.ready &&
                (category === 'ready' || category === 'invalid');

              return (
                <div key={docId} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-black text-sm text-slate-900">#{formattedSerial}</span>
                      <span className="px-2 py-0.5 rounded-full border text-[10.5px] font-black bg-slate-50 border-slate-200 text-slate-700">
                        SO #{docItem.orderNo || docItem.orderId}
                      </span>
                      <span className="font-bold text-slate-800">{docItem.clientName || '—'}</span>
                      {docItem.cashSales && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-black">
                          {isAr ? 'بيع نقدي (Person)' : 'Cash Sales (P)'}
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-slate-500">{docItem.invoiceDate}</span>
                      <span className="font-mono font-black text-indigo-700">
                        {fmtMoney(docItem.totalAmount)} EGP
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2.5 py-1 rounded-full border text-[11px] font-black ${CATEGORY_STYLE[category] || CATEGORY_STYLE.ready}`}>
                        {category === 'valid'
                          ? isAr
                            ? 'معتمد بـ ETA (Valid)'
                            : 'ETA Valid'
                          : category === 'submitted'
                            ? isAr
                              ? 'تم الإرسال (Submitted)'
                              : 'ETA Submitted'
                            : category === 'invalid'
                              ? isAr
                                ? 'مرفوض (Invalid)'
                                : `ETA ${effectiveEtaStatus}`
                              : category === 'blocked'
                                ? isAr
                                  ? 'نواقص قبل الإرسال'
                                  : 'Blocked (Missing Fields)'
                                : isAr
                                  ? 'جاهز للاعتماد والإرسال'
                                  : 'Ready for Approval'}
                      </span>

                      <button
                        type="button"
                        onClick={() => onOpenPreview(docItem)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{isAr ? 'معاينة' : 'Preview'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedJsonDocId(isJsonOpen ? '' : docId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        <span>{isJsonOpen ? 'Hide JSON' : 'ETA JSON'}</span>
                      </button>

                      {(docItem.etaPublicUrl || portalMatch?.publicUrl) && (
                        <a
                          href={docItem.etaPublicUrl || portalMatch?.publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>ETA Link</span>
                        </a>
                      )}

                      {canPushThisDoc && (
                        <button
                          type="button"
                          disabled={Boolean(pushingDocId)}
                          onClick={() => handleApproveAndPush(entry)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer disabled:opacity-50 shadow-2xs"
                        >
                          {pushingDocId === docId ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {pushingDocId === docId
                              ? isAr
                                ? 'جاري الإرسال...'
                                : 'Pushing...'
                              : isProd
                                ? isAr
                                  ? 'توقيع USB وإرسال لـ ETA'
                                  : 'Sign (USB) & Push to ETA'
                                : isAr
                                  ? 'اعتماد وإرسال (Sandbox)'
                                  : 'Approve & Push (Pre-Prod)'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* UUID / Errors / Readiness Feedback */}
                  {(docItem.etaUuid || docItem.etaLastError || (Array.isArray(docItem.etaValidationErrors) && docItem.etaValidationErrors.length > 0)) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      {docItem.etaUuid && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          UUID: {docItem.etaUuid}
                        </span>
                      )}
                      {docItem.etaLastError && (
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                          ETA Error: {docItem.etaLastError}
                        </span>
                      )}
                      {Array.isArray(docItem.etaValidationErrors) && docItem.etaValidationErrors.length > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                          ETA Validation:{' '}
                          {docItem.etaValidationErrors
                            .map((ve) =>
                              Array.isArray(ve.details) && ve.details.length > 0
                                ? ve.details.map((d) => `${d.target || ''} ${d.message || d.code}`.trim()).join(' | ')
                                : ve.message || ve.code
                            )
                            .join(' | ')}
                        </span>
                      )}
                    </div>
                  )}

                  {readiness.blockers.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                      {readiness.blockers.map((b, idx) => (
                        <div key={idx} className="flex items-start gap-1.5 font-bold">
                          <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                          <span>{isAr ? b.messageAr : b.messageEn}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {dualItemChecks.length > 0 && category !== 'valid' && category !== 'submitted' && (
                    <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs space-y-1.5">
                      <div className="font-black text-sky-950">
                        {isAr
                          ? 'تحديد مستوى الباركود المرسل إلى ETA:'
                          : 'Select Barcode Level (Large vs Small Unit) for ETA:'}
                      </div>
                      <div className="space-y-1">
                        {dualItemChecks.map((chk) => {
                          const currentSel =
                            barcodeSelectionsByDocId?.[docId]?.[chk.lineKey] || chk.selectedLevel || '';
                          return (
                            <div
                              key={chk.lineKey}
                              className="flex flex-wrap items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-sky-200"
                            >
                              <span className="font-bold text-slate-800">{chk.name}</span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBarcodeSelectionsByDocId((prev) => ({
                                      ...prev,
                                      [docId]: { ...(prev[docId] || {}), [chk.lineKey]: 'large' },
                                    }))
                                  }
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-bold cursor-pointer ${
                                    currentSel === 'large'
                                      ? 'bg-indigo-600 text-white border-indigo-700'
                                      : 'bg-slate-50 text-slate-700 border-slate-300'
                                  }`}
                                >
                                  {isAr ? `وحدة كبرى (${chk.largeBarcode})` : `Large (${chk.largeBarcode})`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBarcodeSelectionsByDocId((prev) => ({
                                      ...prev,
                                      [docId]: { ...(prev[docId] || {}), [chk.lineKey]: 'small' },
                                    }))
                                  }
                                  className={`px-2 py-0.5 rounded-md border text-[11px] font-bold cursor-pointer ${
                                    currentSel === 'small'
                                      ? 'bg-indigo-600 text-white border-indigo-700'
                                      : 'bg-slate-50 text-slate-700 border-slate-300'
                                  }`}
                                >
                                  {isAr ? `وحدة صغرى (${chk.smallBarcode})` : `Small (${chk.smallBarcode})`}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {readiness.warnings.length > 0 && (
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-0.5">
                      {readiness.warnings.map((w, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span>{isAr ? w.messageAr : w.messageEn}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {isJsonOpen && previewPayload && (
                    <pre
                      dir="ltr"
                      className="p-3 rounded-xl bg-slate-900 text-emerald-300 text-[10.5px] font-mono overflow-x-auto max-h-72"
                    >
                      {JSON.stringify(previewPayload, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Portal-Only Manual Invoices Section (Created directly on ETA Web Portal) */}
      {(categoryFilter === 'all' || categoryFilter === 'portal_only') && filteredPortalOnly.length > 0 && (
        <div className="bg-white rounded-2xl border border-violet-200 p-4 shadow-2xs space-y-3">
          <div className="flex items-center gap-2 text-violet-950 font-black text-xs">
            <Globe className="w-4 h-4 text-violet-600" />
            <span>
              {isAr
                ? `مستندات صادرة يدوياً من بوابة الضرائب وغير مربوطة بأمر في النظام (${filteredPortalOnly.length})`
                : `Portal-Only Manual Documents on ETA (${filteredPortalOnly.length})`}
            </span>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {filteredPortalOnly.map((p) => (
              <div key={p.uuid} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-black text-slate-900">#{p.internalId || '—'}</span>
                  <span className="font-bold text-slate-700">{p.receiverName || p.receiverId || '—'}</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {String(p.dateTimeIssued || '').slice(0, 10)}
                  </span>
                  <span className="font-mono font-bold text-violet-800">{fmtMoney(p.total)} EGP</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-violet-50 border border-violet-200 text-violet-900 font-bold">
                    {p.status || 'Valid'}
                  </span>
                  {p.publicUrl && (
                    <a
                      href={p.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-bold"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>ETA</span>
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
