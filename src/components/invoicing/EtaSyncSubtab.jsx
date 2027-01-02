import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  MoreVertical,
  ExternalLink,
  Clock,
  Building2,
  Hash,
  ArrowRightLeft,
  Pencil,
  Barcode,
  CheckCircle2,
  X,
  FileText,
  Search,
  Calendar,
  RotateCcw,
  Copy,
  Check,
  Users,
} from 'lucide-react';
import AnchoredPortalPopover from './AnchoredPortalPopover';
import FilterToggleButton from '../FilterToggleButton';
import PeacockLoader from '../PeacockLoader';
import HairlineEmptyState from '../HairlineEmptyState';
import SearchableSelect from '../SearchableSelect';
import { db, functions } from '../../firebase';
import { openOrArchiveEtaPdf } from '../../utils/etaPdfArchiveClient';
import {
  ETA_ENVIRONMENTS,
  buildEtaDocumentPayload,
  canonicalizeEtaDocument,
  getConciseEtaStatusLabel,
  reconcileEtaAlignment,
  resolveProductEtaItemCode,
} from '../../utils/etaInvoicingEngine';
import {
  DOC_TYPES,
  extractInvoiceSubtotalBreakdown,
  formatSerialWithPrefix,
  getMonthDateRange,
} from '../../utils/salesInvoicingEngine';
import { resolveBranchDisplayName } from '../salesOrders/salesOrderConstants';
import { formatCairoDateTime } from '../../utils/cairoTime';
import InvoiceQuantitiesChip from './InvoiceQuantitiesChip';
import { RowCommentButton } from '../comments';

const USB_SIGNER_URL = 'http://127.0.0.1:18499';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const CATEGORY_STYLE = {
  valid: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  submitted: 'bg-sky-50 text-sky-900 border-sky-300',
  external_mismatch: 'bg-amber-50 text-amber-950 border-amber-400',
  invalid: 'bg-rose-50 text-rose-900 border-rose-300',
  ready: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  blocked: 'bg-amber-50 text-amber-900 border-amber-300',
  portal_only: 'bg-violet-50 text-violet-900 border-violet-300',
};

const DOC_TYPE_META = {
  [DOC_TYPES.TAWOOS]: {
    labelAr: 'ضريبية (طاووس)',
    labelEn: 'Tax (Tawoos)',
    chipClasses: 'bg-blue-50 text-blue-900 border-blue-200',
    accentBorder: 'border-s-indigo-500',
  },
  [DOC_TYPES.PL]: {
    labelAr: 'ضريبية (علامة خاصة)',
    labelEn: 'Tax (Private Label)',
    chipClasses: 'bg-purple-50 text-purple-900 border-purple-200',
    accentBorder: 'border-s-purple-500',
  },
};

export default function EtaSyncSubtab({
  invoices = [],
  etaPortalDocs = [],
  companyProfile = {},
  clientsMap = {},
  productsMap = {},
  ordersMap = {},
  evaluationByOrderId = {},
  canIssueInvoice = false,
  canApproveAndSubmitEta = false,
  currentUser = {},
  searchTerm: controlledSearchTerm = undefined,
  onSearchTermChange = null,
  globalSearch: controlledGlobalSearch = undefined,
  onToggleGlobalSearch = null,
  isAr = true,
  onOpenClientProfile = null,
  onEditSerialDate = null,
  onOpenPreview = () => {},
}) {
  const activeEnv =
    companyProfile?.etaEnvironment === ETA_ENVIRONMENTS.PRODUCTION
      ? ETA_ENVIRONMENTS.PRODUCTION
      : ETA_ENVIRONMENTS.PREPROD;
  const isProd = activeEnv === ETA_ENVIRONMENTS.PRODUCTION;

  const currentMonthRange = useMemo(() => getMonthDateRange(0), []);
  const prevMonthRange = useMemo(() => getMonthDateRange(-1), []);

  const [localSearchTerm, setLocalSearchTerm] = useState('');
  const [localGlobalSearch, setLocalGlobalSearch] = useState(false);
  const searchTerm = controlledSearchTerm !== undefined ? controlledSearchTerm : localSearchTerm;
  const setSearchTerm = useCallback(
    (val) => {
      if (onSearchTermChange) onSearchTermChange(val);
      else setLocalSearchTerm(val);
    },
    [onSearchTermChange]
  );
  const globalSearch = controlledGlobalSearch !== undefined ? controlledGlobalSearch : localGlobalSearch;
  const toggleGlobalSearch = useCallback(() => {
    if (onToggleGlobalSearch) onToggleGlobalSearch();
    else setLocalGlobalSearch((v) => !v);
  }, [onToggleGlobalSearch]);

  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [periodPreset, setPeriodPreset] = useState('all'); // 'all' | 'current_month' | 'prev_month' | 'custom'
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [clientFilter, setClientFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('needs_action'); // 'needs_action' | 'all' | 'ready' | 'blocked' | 'submitted' | 'valid' | 'invalid' | 'portal_only'
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [lastSyncBanner, setLastSyncBanner] = useState(null);
  const [pushingDocId, setPushingDocId] = useState('');
  const [pushFeedback, setPushFeedback] = useState(null);
  const [openActionMenuDocId, setOpenActionMenuDocId] = useState('');
  const [openUuidDocId, setOpenUuidDocId] = useState('');
  const [copiedUuidDocId, setCopiedUuidDocId] = useState('');
  const actionMenuAnchorRefs = useRef({});
  const uuidAnchorRefs = useRef({});
  const autoSyncTimersRef = useRef([]);
  const copyTimerRef = useRef(null);
  const [barcodeSelectionsByDocId, setBarcodeSelectionsByDocId] = useState({});
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockSyncSource, setClockSyncSource] = useState('local'); // 'local' | 'server' | 'eta'
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [verifyingCodes, setVerifyingCodes] = useState(false);
  const [codeVerifyReport, setCodeVerifyReport] = useState(null);
  const [codeVerifyError, setCodeVerifyError] = useState('');
  const [archivingPdfDocId, setArchivingPdfDocId] = useState('');
  const [usbStatus, setUsbStatus] = useState({
    checking: false,
    online: false,
    tokenDetected: false,
    selectedCertificate: null,
    error: '',
  });

  useEffect(() => {
    return () => {
      autoSyncTimersRef.current.forEach((t) => clearTimeout(t));
      autoSyncTimersRef.current = [];
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!openActionMenuDocId && !openUuidDocId) return undefined;
    const handleDocMouseDown = (event) => {
      if (openActionMenuDocId) {
        const anchorEl = actionMenuAnchorRefs.current[openActionMenuDocId];
        if (!(anchorEl && anchorEl.contains(event.target)) && !event.target.closest?.('[data-eta-action-menu="true"]')) {
          setOpenActionMenuDocId('');
        }
      }
      if (openUuidDocId) {
        const uuidAnchorEl = uuidAnchorRefs.current[openUuidDocId];
        if (!(uuidAnchorEl && uuidAnchorEl.contains(event.target)) && !event.target.closest?.('[data-eta-uuid-popover="true"]')) {
          setOpenUuidDocId('');
        }
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpenActionMenuDocId('');
        setOpenUuidDocId('');
      }
    };
    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openActionMenuDocId, openUuidDocId]);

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
    const timer = setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const syncServerClock = useCallback(async () => {
    try {
      const fn = httpsCallable(functions, 'salesGetEtaClockStatus');
      const t0 = Date.now();
      const res = await fn({});
      const rtt = Date.now() - t0;
      const d = res.data || {};
      if (Number.isFinite(Number(d.serverNowMs))) {
        setServerOffsetMs(Number(d.serverNowMs) - (t0 + Math.round(rtt / 2)));
        setClockSyncSource('server');
      }
    } catch {
      // Fall back cleanly to browser Africa/Cairo Intl timezone
    }
  }, []);

  useEffect(() => {
    syncServerClock();
  }, [syncServerClock]);

  const cairoClockDisplay = useMemo(
    () => formatCairoDateTime(nowTickMs, serverOffsetMs),
    [nowTickMs, serverOffsetMs]
  );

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
        const authMs = Number(d.etaServerNowMs || d.serverNowMs || 0);
        if (authMs > 0) {
          setServerOffsetMs(authMs - Date.now());
          setClockSyncSource(d.etaServerNowMs ? 'eta' : 'server');
        }
        setLastSyncBanner({
          ok: true,
          message: isAr
            ? `تمت المزامنة (${d.environment}) • مستندات البوابة: ${d.syncedPortalCount || 0} • تحديثات ERP: ${d.updatedErpCount || 0}${d.archivedPdfCount ? ` • PDF محفوظة: ${d.archivedPdfCount}` : ''}`
            : `Synced (${d.environment}) • Portal docs: ${d.syncedPortalCount || 0} • ERP updates: ${d.updatedErpCount || 0}${d.archivedPdfCount ? ` • Archived PDFs: ${d.archivedPdfCount}` : ''}`,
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

  const handleVerifyCodesWithEta = async () => {
    setVerifyingCodes(true);
    setCodeVerifyError('');
    try {
      const codeItems = [];
      const seen = new Set();
      const addCode = (code, type, label) => {
        const clean = String(code || '').trim();
        if (!clean || seen.has(clean.toLowerCase())) return;
        seen.add(clean.toLowerCase());
        codeItems.push({ itemCode: clean, itemType: type || 'GS1', label: label || '' });
      };

      (alignment.erpEntries || []).forEach((entry) => {
        const docItem = entry.docItem || {};
        const docId = docItem.id || docItem.docId;
        const lines = Array.isArray(docItem?.modelSnapshot?.lines) ? docItem.modelSnapshot.lines : [];
        lines.forEach((line, idx) => {
          const prod = (line.productId && productsMap?.[line.productId]) || {};
          const lineKey = String(line.lineKey || line.productId || idx);
          const pref = barcodeSelectionsByDocId?.[docId]?.[lineKey] || line.selectedBarcodeLevel || '';
          const info = resolveProductEtaItemCode(line, prod, pref);
          if (info.itemCode) {
            addCode(info.itemCode, info.itemType, line.nameAr || line.nameEn || prod.nameAr || '');
          }
        });
      });

      // Fallback: also include defined ETA/barcode codes from finished products master if queue is empty
      if (codeItems.length === 0) {
        Object.values(productsMap || {}).forEach((prod) => {
          if (!prod) return;
          const info = resolveProductEtaItemCode({}, prod, '');
          if (info.itemCode) {
            addCode(info.itemCode, info.itemType, prod.nameAr || prod.nameEn || '');
          }
        });
      }

      const fn = httpsCallable(functions, 'salesVerifyEtaCodes');
      const res = await fn({ codes: codeItems });
      setCodeVerifyReport(res.data || null);
    } catch (err) {
      setCodeVerifyError(
        err?.message || (isAr ? 'تعذر فحص الأكواد من بوابة الضرائب.' : 'Failed to verify codes with ETA.')
      );
    } finally {
      setVerifyingCodes(false);
    }
  };

  const handleOpenOrArchivePdf = async (docItem) => {
    const id = String(docItem?.docId || docItem?.id || '').trim();
    if (!id) return;
    setArchivingPdfDocId(id);
    setPushFeedback(null);
    try {
      const archived = await openOrArchiveEtaPdf({
        db,
        functions,
        docItem,
        currentUser,
      });
      if (!docItem?.etaPdfArchived) {
        setPushFeedback({
          ok: true,
          message: isAr
            ? `تم حفظ وأرشفة ملف PDF الضريبي رسمياً في النظام (${archived.fileName})`
            : `Archived official ETA PDF permanently (${archived.fileName})`,
        });
      }
    } catch (err) {
      setPushFeedback({
        ok: false,
        message: err?.message || (isAr ? 'تعذر تحميل/أرشفة ملف PDF من ETA.' : 'Failed to archive/open ETA PDF.'),
      });
    } finally {
      setArchivingPdfDocId('');
    }
  };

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
        nowMs: nowTickMs,
        serverOffsetMs,
      }),
    [invoices, envPortalDocs, companyProfile, clientsMap, productsMap, barcodeSelectionsByDocId, nowTickMs, serverOffsetMs]
  );

  const applyPeriodPreset = useCallback(
    (preset) => {
      setPeriodPreset(preset);
      if (preset === 'current_month') {
        setDateFrom(currentMonthRange.from);
        setDateTo(currentMonthRange.to);
      } else if (preset === 'prev_month') {
        setDateFrom(prevMonthRange.from);
        setDateTo(prevMonthRange.to);
      } else if (preset === 'all') {
        setDateFrom('');
        setDateTo('');
      }
    },
    [currentMonthRange, prevMonthRange]
  );

  const clientOptions = useMemo(() => {
    const map = new Map();
    const putClient = (key, label, taxId = '') => {
      const cleanKey = String(key || '').trim();
      const cleanLabel = String(label || '').trim();
      if (!cleanKey || !cleanLabel) return;
      if (!map.has(cleanKey)) {
        map.set(cleanKey, { id: cleanKey, label: cleanLabel, taxId: String(taxId || '').trim() });
      }
    };

    Object.entries(clientsMap || {}).forEach(([cid, c]) => {
      if (!c) return;
      const key = c.id || cid;
      const label = isAr
        ? c.tradeNameAr || c.name || c.tradeNameEn
        : c.tradeNameEn || c.tradeNameAr || c.name;
      putClient(key, label, c.taxCardNumber || c.taxCard || c.taxNumber);
    });

    (alignment.erpEntries || []).forEach((entry) => {
      const d = entry.docItem || {};
      const c = entry.client || {};
      const key = String(d.clientId || c.id || d.clientName || '').trim();
      const label = isAr
        ? c.tradeNameAr || c.name || d.clientName
        : c.tradeNameEn || c.tradeNameAr || c.name || d.clientName;
      putClient(key, label, c.taxCardNumber || c.taxCard || c.taxNumber);
    });

    (alignment.portalOnlyDocs || []).forEach((p) => {
      const key = String(p.receiverId || p.receiverName || '').trim();
      putClient(key, p.receiverName || key, p.receiverId);
    });

    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [clientsMap, alignment.erpEntries, alignment.portalOnlyDocs, isAr]);

  const clientFilterOptions = useMemo(
    () => [
      { value: 'all', label: isAr ? 'كل العملاء' : 'All Clients', sublabel: '' },
      ...clientOptions.map((c) => ({
        value: c.id,
        label: c.label,
        sublabel: '',
      })),
    ],
    [clientOptions, isAr]
  );

  const selectedClientTaxDigits = useMemo(() => {
    if (clientFilter === 'all') return '';
    const c = clientsMap?.[clientFilter];
    return String(c?.taxCardNumber || c?.taxCard || c?.taxNumber || '').replace(/\D+/g, '');
  }, [clientsMap, clientFilter]);

  const scopedErpEntries = useMemo(() => {
    const q = String(searchTerm || '').trim().toLowerCase();
    return (alignment.erpEntries || []).filter((entry) => {
      const d = entry.docItem || {};
      const c = entry.client || {};
      const parentOrder = ordersMap[d.orderId] || {};
      if (!globalSearch && periodPreset !== 'all') {
        const docDate = String(d.invoiceDate || parentOrder.invoiceDate || '').slice(0, 10);
        if (dateFrom && (!docDate || docDate < dateFrom)) return false;
        if (dateTo && (!docDate || docDate > dateTo)) return false;
      }
      if (clientFilter !== 'all') {
        const cKey = String(d.clientId || c.id || d.clientName || '').trim();
        if (cKey !== clientFilter) return false;
      }
      if (!q) return true;
      const formatted = formatSerialWithPrefix(d.serialNo, d.docType, companyProfile);
      const hay = `${d.serialNo || ''} ${formatted} ${d.orderNo || ''} ${d.orderId || ''} ${d.poNumber || ''} ${d.clientName || ''} ${c.tradeNameAr || ''} ${c.tradeNameEn || ''} ${c.name || ''} ${d.branchName || ''} ${d.etaUuid || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [alignment.erpEntries, ordersMap, globalSearch, periodPreset, dateFrom, dateTo, clientFilter, searchTerm, companyProfile]);

  const scopedPortalOnly = useMemo(() => {
    const q = String(searchTerm || '').trim().toLowerCase();
    return (alignment.portalOnlyDocs || []).filter((p) => {
      if (!globalSearch && periodPreset !== 'all') {
        const docDate = String(p.dateTimeIssued || '').slice(0, 10);
        if (dateFrom && (!docDate || docDate < dateFrom)) return false;
        if (dateTo && (!docDate || docDate > dateTo)) return false;
      }
      if (clientFilter !== 'all') {
        const pKey = String(p.receiverId || p.receiverName || '').trim();
        const pDigits = String(p.receiverId || '').replace(/\D+/g, '');
        const matchesKey = pKey === clientFilter;
        const matchesTax = Boolean(selectedClientTaxDigits && pDigits && pDigits === selectedClientTaxDigits);
        if (!matchesKey && !matchesTax) return false;
      }
      if (!q) return true;
      const hay = `${p.internalId || ''} ${p.uuid || ''} ${p.receiverName || ''} ${p.receiverId || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [alignment.portalOnlyDocs, globalSearch, periodPreset, dateFrom, dateTo, clientFilter, selectedClientTaxDigits, searchTerm]);

  const scopedCounts = useMemo(() => {
    const counts = {
      needsAction: 0,
      needsActionValue: 0,
      totalErpTax: scopedErpEntries.length,
      ready: 0,
      blocked: 0,
      submitted: 0,
      valid: 0,
      invalid: 0,
      mismatch: 0,
      portalOnly: scopedPortalOnly.length,
      totalErpValue: 0,
      readyValue: 0,
      blockedValue: 0,
      submittedValue: 0,
      validValue: 0,
      invalidValue: 0,
      mismatchValue: 0,
      portalOnlyValue: 0,
    };
    scopedErpEntries.forEach((entry) => {
      const val = Number(entry.breakdown?.grandTotal ?? extractInvoiceSubtotalBreakdown(entry.docItem).grandTotal ?? 0);
      counts.totalErpValue += val;
      if (entry.category !== 'valid') {
        counts.needsAction += 1;
        counts.needsActionValue += val;
      }
      if (entry.category === 'valid') {
        counts.valid += 1;
        counts.validValue += val;
      } else if (entry.category === 'external_mismatch') {
        counts.mismatch += 1;
        counts.mismatchValue += val;
      } else if (entry.category === 'submitted') {
        counts.submitted += 1;
        counts.submittedValue += val;
      } else if (entry.category === 'invalid') {
        counts.invalid += 1;
        counts.invalidValue += val;
      } else if (entry.category === 'blocked') {
        counts.blocked += 1;
        counts.blockedValue += val;
      } else {
        counts.ready += 1;
        counts.readyValue += val;
      }
    });
    scopedPortalOnly.forEach((p) => {
      if (!p.isSupersededByValid) {
        counts.portalOnlyValue += Number(p.total || 0);
      }
    });
    return counts;
  }, [scopedErpEntries, scopedPortalOnly]);

  const filteredErpEntries = useMemo(() => {
    if (categoryFilter === 'portal_only') return [];
    if (categoryFilter === 'needs_action') {
      return scopedErpEntries.filter((entry) => entry.category !== 'valid');
    }
    if (categoryFilter === 'all') return scopedErpEntries;
    return scopedErpEntries.filter((entry) => entry.category === categoryFilter);
  }, [scopedErpEntries, categoryFilter]);

  const filteredPortalOnly = useMemo(() => {
    if (categoryFilter !== 'all' && categoryFilter !== 'portal_only') return [];
    return scopedPortalOnly;
  }, [scopedPortalOnly, categoryFilter]);

  const activeFilterCount =
    (String(searchTerm || '').trim() ? 1 : 0) +
    (categoryFilter !== 'needs_action' ? 1 : 0) +
    (periodPreset !== 'all' ? 1 : 0) +
    (clientFilter !== 'all' ? 1 : 0);

  const handleCopyUuid = useCallback(async (docId, uuid) => {
    const clean = String(uuid || '').trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedUuidDocId(docId);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedUuidDocId(''), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  }, []);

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
        serverOffsetMs,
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
      const authMs = Number(resData.etaServerNowMs || resData.serverNowMs || 0);
      if (authMs > 0) {
        setServerOffsetMs(authMs - Date.now());
        setClockSyncSource(resData.etaServerNowMs ? 'eta' : 'server');
      }
      const isVerifiedExternal = Boolean(resData.verifiedExternalValid);
      const isExternalMismatch = Boolean(resData.externalMismatch);
      const isAccepted = Boolean(resData.success || resData.accepted);
      if (isVerifiedExternal) {
        setPushFeedback({
          ok: true,
          message: isAr
            ? `الفاتورة #${docItem.serialNo} معتمدة خارجياً على ETA ومطابقة بالكامل (تم تحديث الحالة إلى: صالح خارجي) • UUID: ${resData.etaUuid || '—'}`
            : `Invoice #${docItem.serialNo} is already Valid externally on ETA and all fields are aligned (marked External Valid) • UUID: ${resData.etaUuid || '—'}`,
        });
      } else if (isExternalMismatch) {
        const fieldsList = (Array.isArray(resData.mismatches) ? resData.mismatches : [])
          .map((m) => (isAr ? m.labelAr : m.labelEn))
          .filter(Boolean)
          .join(' • ');
        setPushFeedback({
          ok: false,
          message: isAr
            ? `يوجد مستند بنفس المسلسل على بوابة ETA للفاتورة #${docItem.serialNo} لكن تم رصد اختلافات (${fieldsList || 'راجع التفاصيل بالجدول'}).`
            : `ETA Portal already holds a Valid doc for #${docItem.serialNo} with discrepancies (${fieldsList || 'check row details'}).`,
        });
      } else if (isAccepted) {
        setPushFeedback({
          ok: true,
          message: isAr
            ? `تم اعتماد وإرسال الفاتورة #${docItem.serialNo} إلى ETA (${resData.environment}) • UUID: ${resData.etaUuid || 'Pending'} — جاري التحقق وأرشفة PDF تلقائياً...`
            : `Approved & pushed invoice #${docItem.serialNo} to ETA (${resData.environment}) • UUID: ${resData.etaUuid || 'Pending'} — auto-syncing & archiving PDF...`,
        });
        // Automatically poll ETA after submission so status becomes Valid & PDF auto-archives
        autoSyncTimersRef.current.forEach((t) => clearTimeout(t));
        autoSyncTimersRef.current = [
          setTimeout(() => handleSyncNow({ silent: true }), 6000),
          setTimeout(() => handleSyncNow({ silent: true }), 15000),
        ];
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
              title={
                isProd
                  ? 'PRODUCTION (v1.0 LIVE)'
                  : 'PRE-PROD Sandbox (v0.9)'
              }
            >
              {isProd ? <ShieldCheck className="w-4 h-4 text-emerald-600" /> : <FlaskConical className="w-4 h-4 text-sky-600" />}
              <span>{isProd ? (isAr ? 'وضع فعلي' : 'Live') : 'وضع تجريبي'}</span>
            </span>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border font-mono text-[11px] font-bold ${
                Math.abs(serverOffsetMs) > 30000
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
              title={
                isAr
                  ? `توقيت القاهرة المعتمد (Africa/Cairo) • مصدر الساعة: ${clockSyncSource === 'eta' ? 'بوابة ETA' : clockSyncSource === 'server' ? 'الخادم' : 'المتصفح'} • فرق التوقيت: ${Math.round(serverOffsetMs / 1000)}ث`
                  : `Cairo Time (Africa/Cairo) • Source: ${clockSyncSource} • Offset: ${Math.round(serverOffsetMs / 1000)}s`
              }
            >
              <Clock className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {isAr ? 'القاهرة:' : 'Cairo:'} {cairoClockDisplay.cairoDateTime}
              </span>
            </span>
          </div>

          {/* Sync + Auto-Sync + USB Bridge Controls (Icon-only until hover) */}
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
              className={`group inline-flex items-center justify-center px-2.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all duration-200 ${
                autoSyncEnabled
                  ? 'bg-indigo-600 text-white border-indigo-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={
                isAr
                  ? autoSyncEnabled
                    ? 'مزامنة تلقائية: مفعّلة (60ث)'
                    : 'تفعيل المزامنة التلقائية'
                  : autoSyncEnabled
                    ? 'Auto-Sync ON (60s)'
                    : 'Enable Auto-Sync'
              }
              aria-label={isAr ? 'مزامنة تلقائية' : 'Auto-Sync'}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-[180px] group-hover:ms-1.5 group-hover:opacity-100 group-focus-visible:max-w-[180px] group-focus-visible:ms-1.5 group-focus-visible:opacity-100 transition-all duration-200">
                {isAr
                  ? autoSyncEnabled
                    ? 'مزامنة تلقائية: مفعّلة (60ث)'
                    : 'تفعيل المزامنة التلقائية'
                  : autoSyncEnabled
                    ? 'Auto-Sync ON (60s)'
                    : 'Enable Auto-Sync'}
              </span>
            </button>

            {canApproveAndSubmitEta && (
              <button
                type="button"
                disabled={verifyingCodes}
                onClick={handleVerifyCodesWithEta}
                className="group inline-flex items-center justify-center px-2.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold cursor-pointer disabled:opacity-50 transition-all duration-200"
                title={
                  isAr
                    ? 'فحص حالة تسجيل أكواد المنتجات على بوابة ETA للبيئة النشطة'
                    : 'Verify ETA Codes'
                }
                aria-label={isAr ? 'فحص الأكواد بـ ETA' : 'Verify ETA Codes'}
              >
                <Barcode className={`w-4 h-4 shrink-0 ${verifyingCodes ? 'animate-pulse' : ''}`} />
                <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-[160px] group-hover:ms-1.5 group-hover:opacity-100 group-focus-visible:max-w-[160px] group-focus-visible:ms-1.5 group-focus-visible:opacity-100 transition-all duration-200">
                  {verifyingCodes
                    ? isAr
                      ? 'جاري الفحص...'
                      : 'Checking...'
                    : isAr
                      ? 'فحص الأكواد بـ ETA'
                      : 'Verify ETA Codes'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => handleSyncNow({ silent: false })}
              className="group inline-flex items-center justify-center px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer disabled:opacity-50 transition-all duration-200"
              title={isAr ? 'مزامنة مع بوابة ETA الآن' : 'Sync with ETA Now'}
              aria-label={isAr ? 'مزامنة مع بوابة ETA الآن' : 'Sync with ETA Now'}
            >
              {isSyncing ? (
                <PeacockLoader size="xxs" inline variant="white" />
              ) : (
                <RefreshCw className="w-4 h-4 shrink-0" />
              )}
              <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 group-hover:max-w-[180px] group-hover:ms-1.5 group-hover:opacity-100 group-focus-visible:max-w-[180px] group-focus-visible:ms-1.5 group-focus-visible:opacity-100 transition-all duration-200">
                {isSyncing
                  ? isAr
                    ? 'جاري المزامنة...'
                    : 'Syncing ETA...'
                  : isAr
                    ? 'مزامنة مع بوابة ETA الآن'
                    : 'Sync with ETA Now'}
              </span>
            </button>
          </div>
        </div>

        {/* Universal Filter Bar Controls (Search + Secondary Filters Collapsed by Default) */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={toggleGlobalSearch}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
              globalSearch
                ? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
            title={
              isAr
                ? 'البحث عبر كل الفترات متجاهلاً نطاق التاريخ'
                : 'Search across all dates ignoring period filter'
            }
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{isAr ? 'بحث شامل' : 'Global Search'}</span>
          </button>

          <FilterToggleButton
            size="sm"
            isOpen={filtersExpanded}
            onClick={() => setFiltersExpanded((v) => !v)}
            activeCount={activeFilterCount}
            isAr={isAr}
            title={isAr ? 'إظهار/إخفاء البحث والفلاتر والحالة والعميل والتاريخ' : 'Toggle search, status, date & client filters'}
          />

          {(activeFilterCount > 0 || searchTerm || globalSearch) && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                if (globalSearch) toggleGlobalSearch();
                applyPeriodPreset('all');
                setClientFilter('all');
                setCategoryFilter('needs_action');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'ضبط' : 'Reset'}</span>
            </button>
          )}
        </div>

        {(codeVerifyError || codeVerifyReport) && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-black text-indigo-950">
                <Barcode className="w-4 h-4 text-indigo-600" />
                <span>
                  {isAr
                    ? `نتائج فحص أكواد المنتجات على ETA (${codeVerifyReport?.environment === 'production' ? 'PRODUCTION' : 'PRE-PROD'})`
                    : `ETA Product Code Verification (${codeVerifyReport?.environment === 'production' ? 'PRODUCTION' : 'PRE-PROD'})`}
                </span>
                {codeVerifyReport && (
                  <span className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 font-mono text-[11px] text-indigo-800">
                    {isAr
                      ? `المسجل بحسابك: ${codeVerifyReport.myApprovedCount || 0} معتمد / ${codeVerifyReport.myTotalCount || 0}`
                      : `My Account: ${codeVerifyReport.myApprovedCount || 0} Approved / ${codeVerifyReport.myTotalCount || 0}`}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {codeVerifyReport?.portalCodesUrl && (
                  <a
                    href={codeVerifyReport.portalCodesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-100 font-bold text-[11px]"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{isAr ? 'فتح صفحة الأكواد ببوابة ETA' : 'Open ETA Codes Portal'}</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCodeVerifyReport(null);
                    setCodeVerifyError('');
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {codeVerifyError && (
              <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold">
                {codeVerifyError}
              </div>
            )}

            {codeVerifyReport && Array.isArray(codeVerifyReport.results) && codeVerifyReport.results.length > 0 && (
              <div className="overflow-x-auto bg-white rounded-xl border border-indigo-100">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                      <th className="py-1.5 px-2.5 text-start">{isAr ? 'الصنف' : 'Product'}</th>
                      <th className="py-1.5 px-2.5 text-start">{isAr ? 'النوع والكود' : 'Type & Code'}</th>
                      <th className="py-1.5 px-2.5 text-start">{isAr ? 'المسمى بـ ETA' : 'ETA Description'}</th>
                      <th className="py-1.5 px-2.5 text-center">{isAr ? 'الحالة بـ ETA' : 'ETA Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {codeVerifyReport.results.map((r) => {
                      const isApprovedActive =
                        r.foundInMyRequests &&
                        String(r.status || '').toLowerCase() === 'approved' &&
                        r.active;
                      const isCatalogOnly = !r.foundInMyRequests && r.foundInCatalog;
                      return (
                        <tr key={r.itemCode}>
                          <td className="py-1.5 px-2.5 font-bold text-slate-800">{r.label || '—'}</td>
                          <td className="py-1.5 px-2.5 font-mono font-bold text-slate-900">
                            <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 me-1.5 text-[10px]">
                              {r.itemType}
                            </span>
                            {r.itemCode}
                          </td>
                          <td className="py-1.5 px-2.5 text-slate-600">{r.codeName || '—'}</td>
                          <td className="py-1.5 px-2.5 text-center">
                            {isApprovedActive ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-black text-[10px]">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{isAr ? 'معتمد ونشط ✓' : 'Approved & Active ✓'}</span>
                              </span>
                            ) : isCatalogOnly ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-black text-[10px]">
                                <span>{isAr ? 'بالفهرس العام (قد يلزم طلب ربط)' : 'Global Catalog (Usage Req)'}</span>
                              </span>
                            ) : r.foundInMyRequests ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-900 font-black text-[10px]">
                                <span>{r.status}{r.active ? '' : ' (Inactive)'}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 font-black text-[10px]">
                                <XCircle className="w-3 h-3" />
                                <span>{isAr ? 'غير مسجل بهذه البيئة' : 'Not Registered Here'}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {codeVerifyReport && codeVerifyReport.environment !== 'production' && (
              <div className="text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                {isAr
                  ? 'ملاحظة: بيئة التجارب (Pre-Prod) منفصلة عن البوابة الفعلية (Production) — الأكواد المسجلة على الإنتاج يجب إضافتها/ربطها أيضاً على Pre-Prod للاختبار.'
                  : 'Note: Pre-Prod Sandbox maintains a separate code registry from Live Production — Production codes must also be requested on Pre-Prod for sandbox testing.'}
              </div>
            )}
          </div>
        )}

        {(lastSyncBanner || pushFeedback) && (
          <div className="space-y-1.5">
            {lastSyncBanner && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                  lastSyncBanner.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <span>{lastSyncBanner.message}</span>
                <button
                  type="button"
                  onClick={() => setLastSyncBanner(null)}
                  className="p-0.5 rounded hover:bg-black/5 text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  aria-label={isAr ? 'إغلاق' : 'Dismiss'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {pushFeedback && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                  pushFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <span>{pushFeedback.message}</span>
                <button
                  type="button"
                  onClick={() => setPushFeedback(null)}
                  className="p-0.5 rounded hover:bg-black/5 text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  aria-label={isAr ? 'إغلاق' : 'Dismiss'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Filter Bar (Collapsed by default: Search, Date Periods, Client, & Status Toggles) */}
        {filtersExpanded && (
          <div className="pt-3 border-t border-slate-200 space-y-3 animate-in fade-in duration-150">
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={
                  isAr
                    ? 'بحث شامل (مسلسل، رقم الأمر، العميل، PO، أو UUID)...'
                    : 'Universal search (serial #, order #, client, PO, UUID)...'
                }
                className="w-full ps-9 pe-8 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {/* Date Periods & Client Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-black text-slate-600 inline-flex items-center gap-1 me-1">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{isAr ? 'الفترة:' : 'Period:'}</span>
                </span>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset('all')}
                  className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                    periodPreset === 'all'
                      ? 'bg-indigo-600 text-white border-indigo-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isAr ? 'كل الفترات' : 'All Dates'}
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset('current_month')}
                  className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                    periodPreset === 'current_month'
                      ? 'bg-indigo-600 text-white border-indigo-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isAr
                    ? `الشهر الحالي (${currentMonthRange.monthKey})`
                    : `Current Month (${currentMonthRange.monthKey})`}
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset('prev_month')}
                  className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                    periodPreset === 'prev_month'
                      ? 'bg-indigo-600 text-white border-indigo-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isAr
                    ? `الشهر السابق (${prevMonthRange.monthKey})`
                    : `Previous Month (${prevMonthRange.monthKey})`}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setPeriodPreset('custom');
                      setDateFrom(e.target.value);
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 font-mono text-[11px] bg-white"
                  />
                  <span className="text-slate-400 font-bold">→</span>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setPeriodPreset('custom');
                      setDateTo(e.target.value);
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 font-mono text-[11px] bg-white"
                  />
                </div>

                <div className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <div className="min-w-[210px] max-w-[260px]">
                    <SearchableSelect
                      options={clientFilterOptions}
                      value={clientFilter}
                      onChange={(val) => setClientFilter(val || 'all')}
                      placeholder={isAr ? 'كل العملاء' : 'All Clients'}
                      isAr={isAr}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Clickable Status Filtering Toggles (Default: Needs Action) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2 pt-1">
              {[
                { id: 'needs_action', labelAr: 'تحتاج إجراء', labelEn: 'Needs Action', count: scopedCounts.needsAction, value: scopedCounts.needsActionValue || 0, cls: 'bg-orange-50 border-orange-200 text-orange-950' },
                { id: 'all', labelAr: 'الكل', labelEn: 'All Tracked', count: scopedCounts.totalErpTax + scopedCounts.portalOnly, value: Number(scopedCounts.totalErpValue || 0) + Number(scopedCounts.portalOnlyValue || 0), cls: 'bg-slate-50 border-slate-200 text-slate-900' },
                { id: 'ready', labelAr: 'جاهز', labelEn: 'Ready', count: scopedCounts.ready, value: scopedCounts.readyValue || 0, cls: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
                { id: 'blocked', labelAr: 'غير مكتمل', labelEn: 'Blocked', count: scopedCounts.blocked, value: scopedCounts.blockedValue || 0, cls: 'bg-amber-50 border-amber-200 text-amber-900' },
                { id: 'submitted', labelAr: 'مُرسل', labelEn: 'Submitted', count: scopedCounts.submitted, value: scopedCounts.submittedValue || 0, cls: 'bg-sky-50 border-sky-200 text-sky-900' },
                { id: 'valid', labelAr: 'صالح', labelEn: 'Valid', count: scopedCounts.valid, value: scopedCounts.validValue || 0, cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
                { id: 'external_mismatch', labelAr: 'تعارض', labelEn: 'Mismatch', count: scopedCounts.mismatch, value: scopedCounts.mismatchValue || 0, cls: 'bg-amber-50 border-amber-300 text-amber-950' },
                { id: 'invalid', labelAr: 'مرفوض', labelEn: 'Invalid', count: scopedCounts.invalid, value: scopedCounts.invalidValue || 0, cls: 'bg-rose-50 border-rose-200 text-rose-900' },
                { id: 'portal_only', labelAr: 'بوابة فقط', labelEn: 'Portal-Only', count: scopedCounts.portalOnly, value: scopedCounts.portalOnlyValue || 0, cls: 'bg-violet-50 border-violet-200 text-violet-900' },
              ].map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => setCategoryFilter(tile.id)}
                  className={`text-start rounded-xl border px-3 py-2 cursor-pointer transition ${tile.cls} ${
                    categoryFilter === tile.id ? 'ring-2 ring-slate-900 shadow-2xs' : 'opacity-90 hover:opacity-100'
                  }`}
                >
                  <div className="text-[11px] font-bold opacity-80 truncate">{isAr ? tile.labelAr : tile.labelEn}</div>
                  <div className="flex items-baseline justify-between gap-1.5 mt-0.5">
                    <span className="font-mono font-black text-sm">{tile.count}</span>
                    <span className="font-mono text-[10px] font-bold opacity-75 truncate">
                      {fmtMoney(tile.value)} EGP
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ERP Tax Documents Alignment Table (Aligned with Tax Documents Issued) */}
      {categoryFilter !== 'portal_only' && (
        filteredErpEntries.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <HairlineEmptyState
              compact
              isAr={isAr}
              title={
                isAr
                  ? 'لا توجد فواتير ضريبية مطابقة لهذا الفلتر.'
                  : 'No tax invoices match this ETA alignment filter.'
              }
            />
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black text-[11px]">
                    <th className="py-2.5 px-3 text-start whitespace-nowrap">
                      {isAr ? 'المسلسل والنوع' : 'Serial & Type'}
                    </th>
                    <th className="py-2.5 px-3 text-start whitespace-nowrap">
                      {isAr ? 'العميل والأمر' : 'Client & Order'}
                    </th>
                    <th className="py-2.5 px-3 text-start whitespace-nowrap">
                      {isAr ? 'الكميات' : 'Cases'}
                    </th>
                    <th className="py-2.5 px-3 text-start whitespace-nowrap">
                      {isAr ? 'الصافي والضرائب' : 'Tax Breakdown'}
                    </th>
                    <th className="py-2.5 px-3 text-end whitespace-nowrap">
                      {isAr ? 'الإجمالي (ج.م)' : 'Total (EGP)'}
                    </th>
                    <th className="py-2.5 px-3 text-start whitespace-nowrap">
                      {isAr ? 'حالة ETA' : 'ETA Status'}
                    </th>
                    <th className="py-2.5 px-3 text-end whitespace-nowrap">
                      {isAr ? 'إجراءات' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredErpEntries.map((entry) => {
                    const { docItem, client, readiness, portalMatch, category, effectiveEtaStatus } = entry;
                    const docId = docItem.id || docItem.docId;
                    const parentOrder = ordersMap[docItem.orderId] || {};
                    const meta = DOC_TYPE_META[docItem.docType] || DOC_TYPE_META[DOC_TYPES.TAWOOS];
                    const breakdown = entry.breakdown || extractInvoiceSubtotalBreakdown(docItem);
                    const verNum = Number(docItem.version || 1);
                    const formattedSerial = formatSerialWithPrefix(
                      docItem.serialNo,
                      docItem.docType,
                      companyProfile
                    );
                    const branchObj =
                      (client?.branches || []).find(
                        (b) => (b.id || 'br_main') === (docItem.branchId || parentOrder.branchId)
                      ) || null;
                    const branchLabel = resolveBranchDisplayName(
                      branchObj || docItem.branchName || parentOrder.branchName,
                      isAr
                    );
                    const clientDisplayName = docItem.cashSales
                      ? isAr
                        ? `بيع نقدي (${client?.tradeNameAr || client?.name || docItem.clientName || '—'})`
                        : `Cash Sales (${client?.tradeNameEn || client?.name || docItem.clientName || '—'})`
                      : (isAr
                          ? client?.tradeNameAr || client?.name || docItem.clientName
                          : client?.tradeNameEn || client?.tradeNameAr || client?.name || docItem.clientName) || '—';

                    const parentEval = evaluationByOrderId[docItem.orderId];
                    const docNeedsRevision = Boolean(
                      parentEval?.revisionDocTypes?.includes(docItem.docType)
                    );
                    const dualItemChecks = (readiness.itemChecks || []).filter(
                      (chk) => chk.largeBarcode && chk.smallBarcode && chk.largeBarcode !== chk.smallBarcode && chk.source !== 'eta_code'
                    );
                    const canEditDocSerialDate = Boolean(
                      onEditSerialDate &&
                        canIssueInvoice &&
                        category !== 'valid' &&
                        effectiveEtaStatus !== 'valid' &&
                        effectiveEtaStatus !== 'external_valid' &&
                        docItem.glPosted !== true
                    );
                    const canPushThisDoc =
                      canApproveAndSubmitEta &&
                      readiness.ready &&
                      !docNeedsRevision &&
                      (category === 'ready' ||
                        category === 'invalid' ||
                        category === 'external_mismatch');

                    const externalMismatches = Array.isArray(docItem.etaExternalComparison?.mismatches)
                      ? docItem.etaExternalComparison.mismatches
                      : [];
                    const hasExpandDetails = Boolean(
                      docItem.etaLastError ||
                        (Array.isArray(docItem.etaValidationErrors) && docItem.etaValidationErrors.length > 0) ||
                        (category === 'external_mismatch' && externalMismatches.length > 0) ||
                        readiness.blockers.length > 0 ||
                        (dualItemChecks.length > 0 && category !== 'valid' && category !== 'submitted') ||
                        readiness.warnings.length > 0 ||
                        docNeedsRevision
                    );
                    const etaStatusLabel = getConciseEtaStatusLabel(
                      effectiveEtaStatus,
                      category,
                      isAr
                    );

                    return (
                      <React.Fragment key={docId}>
                        <tr
                          data-comment-doc={docItem.orderId || docItem.id}
                          data-highlight-id={docItem.orderId || docItem.id}
                          data-comment-tab="sales_invoicing"
                          data-comment-module="sales"
                          className={`transition align-top ${
                            docNeedsRevision
                              ? 'bg-amber-50/40 hover:bg-amber-50/70'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          {/* 1. Serial, Date, Doc Type & Tax Tags */}
                          <td className={`py-3 px-3 whitespace-nowrap border-s-[4px] ${meta.accentBorder}`}>
                            <div className="flex flex-col gap-1 items-start">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-black text-sm text-slate-900">
                                  #{formattedSerial}
                                </span>
                                {verNum > 1 && (
                                  <span className="text-[10px] font-black px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                    v{verNum}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                <span className={`px-2 py-0.2 rounded-md border text-[10px] font-black ${meta.chipClasses}`}>
                                  {isAr ? meta.labelAr : meta.labelEn}
                                </span>
                                {docItem.sliceIndex && (
                                  <span className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-900 border border-sky-200 font-mono text-[10px] font-black">
                                    {isAr ? `شريحة ${docItem.sliceIndex}` : `Slice ${docItem.sliceIndex}`}
                                    {docItem.sliceTotal ? `/${docItem.sliceTotal}` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="font-mono font-bold text-slate-500">
                                  {docItem.invoiceDate}
                                </span>
                                {docItem.cashSales && (
                                  <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-900 border border-amber-200 text-[10px] font-black">
                                    {isAr ? 'نقدي (Person)' : 'Cash (P)'}
                                  </span>
                                )}
                                {docItem.isInternalTaxTransformation && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-black">
                                    <ArrowRightLeft className="w-2.5 h-2.5" />
                                    <span>{isAr ? 'تحويل داخلي' : 'Int. Tax'}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 2. Client Profile & Order Link */}
                          <td className="py-3 px-3 min-w-[190px] max-w-[280px]">
                            <div className="flex flex-col gap-1.5 items-start">
                              {onOpenClientProfile ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenClientProfile({
                                      client,
                                      clientId: docItem.clientId || parentOrder.clientId,
                                      focusBranchId: docItem.branchId || parentOrder.branchId,
                                      focusBranchName: docItem.branchName || parentOrder.branchName,
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 text-start group cursor-pointer max-w-full"
                                >
                                  <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <span className="font-black text-xs text-slate-900 group-hover:text-indigo-700 group-hover:underline truncate">
                                    {clientDisplayName}
                                  </span>
                                  {!docItem.cashSales && branchLabel && (
                                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                                      ({branchLabel})
                                    </span>
                                  )}
                                </button>
                              ) : (
                                <div className="inline-flex items-center gap-1.5 max-w-full">
                                  <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <span className="font-black text-xs text-slate-900 truncate">
                                    {clientDisplayName}
                                  </span>
                                  {!docItem.cashSales && branchLabel && (
                                    <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                                      ({branchLabel})
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (typeof window !== 'undefined' && docItem.orderId) {
                                      window.location.hash = `#sales_orders?highlight=${encodeURIComponent(docItem.orderId)}`;
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono font-bold text-[11px] cursor-pointer"
                                  title={isAr ? 'فتح أمر البيع' : 'Open source Sales Order'}
                                >
                                  <Hash className="w-2.5 h-2.5" />
                                  <span>SO-{docItem.orderNo || docItem.orderId}</span>
                                </button>

                                {docItem.poNumber && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 font-mono text-[10px] font-bold text-slate-600">
                                    PO: {docItem.poNumber}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 3. Quantities Chip (Tax Invoices never show logistics) */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <InvoiceQuantitiesChip
                              docItem={docItem}
                              parentOrder={parentOrder}
                              isAr={isAr}
                            />
                          </td>

                          {/* 4. Tax Breakdown */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="space-y-0.5 text-[11px]">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-slate-500 font-semibold">
                                  {isAr ? 'الصافي:' : 'Net:'}
                                </span>
                                <span className="font-mono font-bold text-slate-900">
                                  {fmtMoney(breakdown.netTotal)}
                                </span>
                              </div>
                              {breakdown.subtotal14 > 0 && breakdown.subtotal0 > 0 && (
                                <div className="text-[10px] font-mono text-slate-400">
                                  14%: {fmtMoney(breakdown.subtotal14)} • 0%: {fmtMoney(breakdown.subtotal0)}
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-emerald-700 font-semibold">
                                  {isAr ? 'ق.م (14%):' : 'VAT:'}
                                </span>
                                <span className="font-mono font-bold text-emerald-800">
                                  {fmtMoney(breakdown.vatTotal)}
                                </span>
                              </div>
                              {breakdown.whtTotal > 0 && (
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-amber-700 font-semibold">
                                    {isAr ? 'أ.ت.ص (1%):' : 'WHT:'}
                                  </span>
                                  <span className="font-mono font-bold text-amber-800">
                                    -{fmtMoney(breakdown.whtTotal)}
                                  </span>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* 5. Grand Total */}
                          <td className="py-3 px-3 text-end whitespace-nowrap">
                            <div className="font-mono font-black text-sm text-indigo-950">
                              {fmtMoney(breakdown.grandTotal)}
                            </div>
                            <div className="text-[10px] font-bold text-slate-400">EGP</div>
                          </td>

                          {/* 6. ETA Status & Needs Revision */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1.5 items-start">
                              {docItem.etaUuid ? (
                                <div className="relative inline-flex">
                                  <button
                                    type="button"
                                    ref={(el) => {
                                      if (el) uuidAnchorRefs.current[docId] = el;
                                      else delete uuidAnchorRefs.current[docId];
                                    }}
                                    onClick={() =>
                                      setOpenUuidDocId((prev) => (prev === docId ? '' : docId))
                                    }
                                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-black cursor-pointer hover:ring-1 hover:ring-slate-400 transition ${CATEGORY_STYLE[category] || CATEGORY_STYLE.ready}`}
                                    title={isAr ? 'اضغط لعرض ونسخ مرجع UUID' : 'Click to view & copy ETA UUID'}
                                  >
                                    <span>{etaStatusLabel}</span>
                                    <Copy className="w-2.5 h-2.5 opacity-60" />
                                  </button>

                                  <AnchoredPortalPopover
                                    isOpen={openUuidDocId === docId}
                                    anchorRef={{ current: uuidAnchorRefs.current[docId] || null }}
                                    preferredAlign="start"
                                    preferredSide="bottom"
                                    className="w-72 rounded-xl bg-slate-900 text-white border border-slate-700 shadow-xl p-2.5"
                                  >
                                    <div data-eta-uuid-popover="true" className="space-y-1.5">
                                      <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-slate-300">
                                        <span>ETA UUID</span>
                                        <button
                                          type="button"
                                          onClick={() => handleCopyUuid(docId, docItem.etaUuid)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer transition"
                                        >
                                          {copiedUuidDocId === docId ? (
                                            <>
                                              <Check className="w-3 h-3 text-emerald-400" />
                                              <span className="text-emerald-300">{isAr ? 'تم النسخ' : 'Copied'}</span>
                                            </>
                                          ) : (
                                            <>
                                              <Copy className="w-3 h-3" />
                                              <span>{isAr ? 'نسخ' : 'Copy'}</span>
                                            </>
                                          )}
                                        </button>
                                      </div>
                                      <div
                                        dir="ltr"
                                        className="font-mono text-[11px] font-bold text-emerald-300 bg-slate-950/80 px-2 py-1 rounded-lg border border-slate-800 break-all select-all"
                                      >
                                        {docItem.etaUuid}
                                      </div>
                                    </div>
                                  </AnchoredPortalPopover>
                                </div>
                              ) : (
                                <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-black ${CATEGORY_STYLE[category] || CATEGORY_STYLE.ready}`}>
                                  {etaStatusLabel}
                                </span>
                              )}

                              {category === 'valid' && docItem.etaUuid && (
                                <button
                                  type="button"
                                  disabled={archivingPdfDocId === docId}
                                  onClick={() => handleOpenOrArchivePdf(docItem)}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-black cursor-pointer disabled:opacity-50 transition ${
                                    docItem.etaPdfArchived
                                      ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800'
                                      : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
                                  }`}
                                  title={
                                    docItem.etaPdfArchived
                                      ? isAr
                                        ? `نسخة PDF محفوظة دائماً (${docItem.etaPdfFileName || ''})`
                                        : `Archived ETA PDF (${docItem.etaPdfFileName || ''})`
                                      : isAr
                                        ? 'حفظ نسخة PDF من ETA في أرشيف النظام'
                                        : 'Archive official ETA PDF in ERP'
                                  }
                                >
                                  <FileText className={`w-2.5 h-2.5 ${archivingPdfDocId === docId ? 'animate-pulse' : ''}`} />
                                  <span>
                                    {archivingPdfDocId === docId
                                      ? isAr
                                        ? 'جاري الحفظ...'
                                        : 'Archiving...'
                                      : docItem.etaPdfArchived
                                        ? isAr
                                          ? 'PDF محفوظ ✓'
                                          : 'PDF Archived ✓'
                                        : isAr
                                          ? 'أرشفة PDF'
                                          : 'Archive PDF'}
                                  </span>
                                </button>
                              )}

                              {docNeedsRevision && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black animate-pulse">
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  <span>{isAr ? 'يحتاج مراجعة' : 'Needs Revision'}</span>
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 7. Actions */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {canPushThisDoc && (
                                <button
                                  type="button"
                                  disabled={Boolean(pushingDocId)}
                                  onClick={() => handleApproveAndPush(entry)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black cursor-pointer disabled:opacity-50 shadow-2xs"
                                >
                                  {pushingDocId === docId ? (
                                    <PeacockLoader size="xxs" inline variant="white" />
                                  ) : (
                                    <Send className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {pushingDocId === docId
                                      ? isAr
                                        ? 'جاري التحقق...'
                                        : 'Checking...'
                                      : category === 'external_mismatch'
                                        ? isAr
                                          ? 'إعادة التحقق'
                                          : 'Re-verify ETA'
                                        : isProd
                                          ? isAr
                                            ? 'توقيع USB وإرسال لـ ETA'
                                            : 'Sign (USB) & Push'
                                          : isAr
                                            ? 'اعتماد وإرسال (Sandbox)'
                                            : 'Push (Sandbox)'}
                                  </span>
                                </button>
                              )}

                              <RowCommentButton
                                docId={docItem.orderId || docItem.id}
                                docNumber={`SO-${docItem.orderNo || docItem.orderId}`}
                                tab="sales_invoicing"
                                module="sales"
                                subTab="eta_sync"
                              />

                              <div className="relative inline-flex">
                                <button
                                  type="button"
                                  ref={(el) => {
                                    if (el) actionMenuAnchorRefs.current[docId] = el;
                                    else delete actionMenuAnchorRefs.current[docId];
                                  }}
                                  onClick={() =>
                                    setOpenActionMenuDocId((prev) => (prev === docId ? '' : docId))
                                  }
                                  className={`p-1.5 rounded-xl border transition cursor-pointer ${
                                    openActionMenuDocId === docId
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                                  }`}
                                  title={isAr ? 'المزيد من الإجراءات' : 'More Actions'}
                                  aria-label={isAr ? 'المزيد من الإجراءات' : 'More Actions'}
                                  aria-expanded={openActionMenuDocId === docId}
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>

                                <AnchoredPortalPopover
                                  isOpen={openActionMenuDocId === docId}
                                  anchorRef={{ current: actionMenuAnchorRefs.current[docId] || null }}
                                  preferredAlign="end"
                                  preferredSide="bottom"
                                  className="w-56 rounded-2xl bg-white border border-slate-200 shadow-xl py-1.5"
                                >
                                  <div data-eta-action-menu="true" className="flex flex-col">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuDocId('');
                                        onOpenPreview(docItem);
                                      }}
                                      className="w-full px-3.5 py-2 text-start text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                      <span>{isAr ? 'معاينة المستند' : 'Preview Document'}</span>
                                    </button>

                                    {canEditDocSerialDate && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionMenuDocId('');
                                          onEditSerialDate(docItem);
                                        }}
                                        className="w-full px-3.5 py-2 text-start text-xs font-bold text-amber-900 hover:bg-amber-50 flex items-center gap-2 cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                        <span>{isAr ? 'تعديل المسلسل والتاريخ' : 'Edit Serial & Date'}</span>
                                      </button>
                                    )}

                                    {(docItem.etaPublicUrl || portalMatch?.publicUrl) && (
                                      <a
                                        href={docItem.etaPublicUrl || portalMatch?.publicUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={() => setOpenActionMenuDocId('')}
                                        className="w-full px-3.5 py-2 text-start text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                        <span>{isAr ? 'فتح رابط ETA (مؤقت)' : 'Open ETA Link (Temp)'}</span>
                                      </a>
                                    )}
                                  </div>
                                </AnchoredPortalPopover>
                              </div>
                            </div>
                          </td>
                        </tr>

                        {hasExpandDetails && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={7} className="px-4 py-2.5 space-y-2">
                              {docNeedsRevision && (
                                <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-center gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                  <span>
                                    {isAr
                                      ? 'تم تعديل أمر البيع بعد إصدار الفاتورة — راجع الفاتورة وأصدر نسخة محدثة قبل الإرسال لـ ETA.'
                                      : 'Order edited after invoice issuance — revise document before pushing to ETA.'}
                                  </span>
                                </div>
                              )}

                              {category === 'external_mismatch' && externalMismatches.length > 0 && (
                                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-2">
                                  <div className="flex items-center gap-1.5 font-black text-amber-950">
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                    <span>
                                      {isAr
                                        ? 'فوارق مكتشفة بين مستند النظام ومستند بوابة ETA:'
                                        : 'Discrepancies found between ERP invoice and ETA Portal Valid document:'}
                                    </span>
                                  </div>
                                  <div className="overflow-x-auto bg-white rounded-lg border border-amber-200">
                                    <table className="w-full text-[11px] border-collapse">
                                      <thead>
                                        <tr className="bg-amber-50/70 border-b border-amber-200 text-amber-950 font-black">
                                          <th className="py-1 px-2 text-start">{isAr ? 'البند' : 'Field'}</th>
                                          <th className="py-1 px-2 text-start">{isAr ? 'بالنظام (ERP)' : 'ERP Value'}</th>
                                          <th className="py-1 px-2 text-start">{isAr ? 'ببوابة ETA' : 'ETA Portal Value'}</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-amber-100">
                                        {externalMismatches.map((m, idx) => (
                                          <tr key={`${m.field || idx}`}>
                                            <td className="py-1 px-2 font-black text-slate-800 whitespace-nowrap">
                                              {isAr ? m.labelAr || m.field : m.labelEn || m.field}
                                            </td>
                                            <td className="py-1 px-2 font-mono text-slate-700">{m.erpValue || '—'}</td>
                                            <td className="py-1 px-2 font-mono font-bold text-amber-900">{m.portalValue || '—'}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}

                              {(docItem.etaLastError || (Array.isArray(docItem.etaValidationErrors) && docItem.etaValidationErrors.length > 0)) && (
                                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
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
                                <div className="p-2 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-700 space-y-0.5">
                                  {readiness.warnings.map((w, idx) => (
                                    <div key={idx} className="flex items-start gap-1.5">
                                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                      <span>{isAr ? w.messageAr : w.messageEn}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* Portal-Only & Superseded Historical Portal Records */}
      {(categoryFilter === 'all' || categoryFilter === 'portal_only') && filteredPortalOnly.length > 0 && (
        <div className="bg-white rounded-2xl border border-violet-200 shadow-2xs overflow-hidden">
          <div className="px-4 py-3 bg-violet-50/70 border-b border-violet-200 flex items-center gap-2 text-violet-950 font-black text-xs">
            <Globe className="w-4 h-4 text-violet-600" />
            <span>
              {filteredPortalOnly.every((p) => p.isSupersededByValid)
                ? isAr
                  ? `سجلات بوابة ETA السابقة المستبدلة بمستندات صالحة (${filteredPortalOnly.length})`
                  : `Superseded ETA Portal Records (${filteredPortalOnly.length})`
                : isAr
                  ? `مستندات بوابة ETA غير المربوطة أو المستبدلة (${filteredPortalOnly.length})`
                  : `Unlinked & Superseded ETA Portal Records (${filteredPortalOnly.length})`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black text-[11px]">
                  <th className="py-2 px-3 text-start whitespace-nowrap">{isAr ? 'الرقم الداخلي والتاريخ' : 'Internal ID & Date'}</th>
                  <th className="py-2 px-3 text-start whitespace-nowrap">{isAr ? 'العميل' : 'Receiver'}</th>
                  <th className="py-2 px-3 text-end whitespace-nowrap">{isAr ? 'الصافي' : 'Net'}</th>
                  <th className="py-2 px-3 text-end whitespace-nowrap">{isAr ? 'الإجمالي (ج.م)' : 'Total (EGP)'}</th>
                  <th className="py-2 px-3 text-center whitespace-nowrap">{isAr ? 'الحالة والرابط' : 'Status & Link'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPortalOnly.map((p) => {
                  const superseded = Boolean(p.isSupersededByValid);
                  return (
                    <tr
                      key={p.uuid}
                      className={
                        superseded
                          ? 'bg-slate-50/60 text-slate-400 opacity-60 hover:opacity-90 transition'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className={`font-mono font-black ${superseded ? 'text-slate-400' : 'text-slate-900'}`}>
                          #{p.internalId || '—'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {String(p.dateTimeIssued || '').slice(0, 10)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className={`font-bold ${superseded ? 'text-slate-400' : 'text-slate-800'}`}>
                          {p.receiverName || '—'}
                        </div>
                        {p.receiverId && (
                          <div className="font-mono text-[11px] text-slate-400">RIN: {p.receiverId}</div>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-end font-mono font-bold whitespace-nowrap ${
                          superseded ? 'text-slate-400 line-through decoration-slate-300' : 'text-slate-700'
                        }`}
                      >
                        {fmtMoney(p.netAmount)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-end font-mono font-black whitespace-nowrap ${
                          superseded ? 'text-slate-400 line-through decoration-slate-300' : 'text-violet-900'
                        }`}
                      >
                        {fmtMoney(p.total)} EGP
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center justify-center gap-1.5 font-mono text-[11px]">
                          <span
                            className={`px-2 py-0.5 rounded-full border font-bold ${
                              superseded
                                ? 'bg-slate-100 border-slate-200 text-slate-500'
                                : 'bg-violet-50 border-violet-200 text-violet-900'
                            }`}
                          >
                            {getConciseEtaStatusLabel(p.status || 'valid', 'valid', isAr)}
                          </span>
                          {superseded && (
                            <span
                              className="px-2 py-0.5 rounded-full bg-emerald-50/70 border border-emerald-200 text-emerald-700 font-sans text-[10px] font-bold"
                              title={
                                isAr
                                  ? 'توجد نسخة صالحة ومعتمدة لهذا المسلسل على بوابة ETA تغني عن هذا السجل المرفوض'
                                  : 'A Valid submission already exists for this invoice serial on ETA Portal'
                              }
                            >
                              {isAr ? 'يوجد سجل صالح بديل' : 'Valid record exists'}
                            </span>
                          )}
                          {p.publicUrl && (
                            <a
                              href={p.publicUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 font-bold hover:underline ${
                                superseded ? 'text-slate-500' : 'text-emerald-700'
                              }`}
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>ETA</span>
                            </a>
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
    </div>
  );
}
