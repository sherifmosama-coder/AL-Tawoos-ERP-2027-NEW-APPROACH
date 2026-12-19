import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Calendar as CalendarIcon,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  FileText,
  Landmark,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Printer,
  Lock,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import PeacockLoader from '../PeacockLoader';
import {
  buildMonthCoverageMap,
  computeErpBalanceAsOfDate,
  getAccountBookBalance,
  getAccountDisplayName,
  inferBankGroup,
  resolveBankGroupBrand,
  sortBankAccountsCurrentNonCpsFirst,
} from '../../utils/bankEngine';
import {
  addDaysIso,
  buildAccountWaterfall,
  computeTreasuryForecastAndAlerts,
} from '../../utils/bankWaterfallEngine';
import {
  deleteBankStatementAndBlobs,
  loadBankStatementPdfBlob,
  openBankStatementPdf,
} from '../../utils/bankStatementStorage';
import AdaptiveSelect from './AdaptiveSelect';
import FolderTabs from '../FolderTabs';
import BankGroupAvatar from './BankGroupAvatar';
import BankStatementUploadModal from './BankStatementUploadModal';
import BankTransactionsJournal from './BankTransactionsJournal';
import { canAccessAction } from '../../config/appArchitecture';

function formatMoney(n) {
  return Number(n || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatFileSize(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return '—';
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / 1024).toFixed(1)} KB`;
}

const WEEKDAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];
const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function BankStatementsWorkspace({
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  bankStatements = [],
  accountsList = [],
  clientsList = [],
  suppliersList = [],
  cashSafesList = [],
  costCentersList = [],
  accountingLinks = {},
  permissions = {},
  lockedAccountId = '',
  initialAccountId = '',
  canEditBankTx = false,
  canSignOffBankStatements = false,
  currentUser = {},
  reviewMode: controlledReviewMode,
  onReviewModeChange,
  onInspectJournalAsOf = () => {},
  onOpenTxInJournal = () => {},
  isAr = true,
}) {
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const canCreateBankTx = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canCreateBankTx', currentUser);
  const canUploadStatements = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canUploadBankStatements', currentUser);
  const canDeleteStatements = isGeneralAdmin || canAccessAction(permissions, 'banks', 'canDeleteBankStatements', currentUser);
  const canSignOff = isGeneralAdmin || canSignOffBankStatements || canAccessAction(permissions, 'banks', 'canSignOffBankStatements', currentUser);

  const sortedAccounts = useMemo(
    () => sortBankAccountsCurrentNonCpsFirst((banksList || []).filter((b) => !b.isDeleted)),
    [banksList]
  );

  const [selectedAccountId, setSelectedAccountId] = useState(
    () => lockedAccountId || initialAccountId || sortedAccounts[0]?.id || ''
  );

  useEffect(() => {
    if (lockedAccountId) {
      setSelectedAccountId(lockedAccountId);
    } else if (initialAccountId && sortedAccounts.some((a) => a.id === initialAccountId)) {
      setSelectedAccountId(initialAccountId);
    } else if (!selectedAccountId && sortedAccounts[0]?.id) {
      setSelectedAccountId(sortedAccounts[0].id);
    }
  }, [lockedAccountId, initialAccountId, sortedAccounts, selectedAccountId]);

  const activeAccount = useMemo(
    () => sortedAccounts.find((a) => a.id === selectedAccountId) || sortedAccounts[0] || null,
    [sortedAccounts, selectedAccountId]
  );

  const accountStatements = useMemo(
    () =>
      (bankStatements || [])
        .filter((s) => s && !s.isDeleted && s.bankAccountId === activeAccount?.id)
        .sort(
          (a, b) =>
            String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')) ||
            String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        ),
    [bankStatements, activeAccount?.id]
  );

  // Calendar drawer state + date cursor
  const [isCalendarSidebarOpen, setIsCalendarSidebarOpen] = useState(false);
  const nowDate = new Date();
  const [viewYear, setViewYear] = useState(() => nowDate.getUTCFullYear());
  const [viewMonth0, setViewMonth0] = useState(() => nowDate.getUTCMonth());
  const [selectedDateStr, setSelectedDateStr] = useState(() => nowDate.toISOString().slice(0, 10));

  // Inline 2-Panel Split Reconciliation state
  const [activeReconcileStmtId, setActiveReconcileStmtId] = useState('');
  const [widePdfSplit, setWidePdfSplit] = useState(false);
  const [addMissingTriggerSeq, setAddMissingTriggerSeq] = useState(0);
  const [pdfPreviewState, setPdfPreviewState] = useState({
    stmtId: '',
    blobUrl: '',
    loading: false,
    error: '',
  });

  // Upload / delete / action states
  const [uploadModalState, setUploadModalState] = useState({
    isOpen: false,
    editingStatement: null,
    seedDates: null,
  });
  const [busyPdfId, setBusyPdfId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [signOffBusyId, setSignOffBusyId] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // 4-Mode Account Review & Forecast Switcher
  const [localReviewMode, setLocalReviewMode] = useState('DONE'); // 'DONE' | 'UPCOMING' | 'ALL' | 'FORECAST'
  const reviewMode = controlledReviewMode !== undefined ? controlledReviewMode : localReviewMode;
  const setReviewMode = onReviewModeChange || setLocalReviewMode;
  const [fromDateFilter, setFromDateFilter] = useState('');
  const [toDateFilter, setToDateFilter] = useState('');
  const [upcomingHorizon, setUpcomingHorizon] = useState('30'); // '7' | '30' | '60' | '90' | 'all'

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const upcomingToDate = useMemo(() => {
    if (upcomingHorizon === 'all') return '';
    return addDaysIso(todayIso, Number(upcomingHorizon) || 30);
  }, [upcomingHorizon, todayIso]);

  const activeWaterfall = useMemo(() => {
    if (!activeAccount || reviewMode === 'FORECAST') return null;
    return buildAccountWaterfall({
      account: activeAccount,
      transactions: bankTransactions,
      viewType: reviewMode,
      fromDate: fromDateFilter,
      toDate: reviewMode === 'UPCOMING' ? upcomingToDate : toDateFilter,
      todayStr: todayIso,
    });
  }, [activeAccount, bankTransactions, reviewMode, fromDateFilter, toDateFilter, upcomingToDate, todayIso]);

  const treasuryForecast = useMemo(
    () =>
      computeTreasuryForecastAndAlerts({
        accounts: banksList,
        transactions: bankTransactions,
        todayStr: todayIso,
      }),
    [banksList, bankTransactions, todayIso]
  );

  const handleSignOffStatement = async (stmt, erpBal) => {
    if (!canSignOff || !stmt?.id) return;
    setSignOffBusyId(stmt.id);
    setActionError('');
    try {
      const fn = httpsCallable(functions, 'financeSignOffBankStatement');
      const res = await fn({
        statementId: stmt.id,
        erpClearedBalance: erpBal,
        currentUser,
      });
      const lockedCnt = res?.data?.lockedTxCount ?? 0;
      setToastMsg(
        isAr
          ? `تم اعتماد وإغلاق مطابقة الكشف (${stmt.periodStart} → ${stmt.periodEnd}) وتثبيت ${lockedCnt} حركة ✓`
          : `Signed off & locked statement (${stmt.periodStart} → ${stmt.periodEnd}) + locked ${lockedCnt} Done tx ✓`
      );
      setTimeout(() => setToastMsg(''), 4500);
    } catch (err) {
      setActionError(err?.message || 'Failed to sign off bank statement');
    } finally {
      setSignOffBusyId('');
    }
  };

  // Reset cursor & close split view when switching accounts
  useEffect(() => {
    setActiveReconcileStmtId('');
    const latest = accountStatements[0];
    if (latest?.periodEnd && /^\d{4}-\d{2}-\d{2}$/.test(latest.periodEnd)) {
      const [yy, mm] = latest.periodEnd.split('-').map(Number);
      setViewYear(yy);
      setViewMonth0(mm - 1);
      setSelectedDateStr(latest.periodEnd);
    } else {
      const d = new Date();
      setViewYear(d.getUTCFullYear());
      setViewMonth0(d.getUTCMonth());
      setSelectedDateStr(d.toISOString().slice(0, 10));
    }
  }, [activeAccount?.id]);

  // Close Calendar Drawer on ESC
  useEffect(() => {
    if (!isCalendarSidebarOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setIsCalendarSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isCalendarSidebarOpen]);

  const reconcileStatement = useMemo(
    () => accountStatements.find((s) => s.id === activeReconcileStmtId) || null,
    [accountStatements, activeReconcileStmtId]
  );

  // Load embedded PDF Blob URL for the active split reconciliation panel
  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';

    if (!reconcileStatement) {
      setPdfPreviewState({ stmtId: '', blobUrl: '', loading: false, error: '' });
      return undefined;
    }

    setPdfPreviewState({
      stmtId: reconcileStatement.id,
      blobUrl: '',
      loading: true,
      error: '',
    });

    loadBankStatementPdfBlob({ db, statement: reconcileStatement })
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setPdfPreviewState({
          stmtId: reconcileStatement.id,
          blobUrl: createdUrl,
          loading: false,
          error: '',
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setPdfPreviewState({
          stmtId: reconcileStatement.id,
          blobUrl: '',
          loading: false,
          error: err?.message || (isAr ? 'تعذر تحميل ملف PDF.' : 'Failed to load PDF preview.'),
        });
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [
    reconcileStatement?.id,
    reconcileStatement?.blobId,
    reconcileStatement?.blobChunkCount,
    isAr,
  ]);

  const coverage = useMemo(
    () =>
      activeAccount
        ? buildMonthCoverageMap(bankStatements, activeAccount.id, viewYear, viewMonth0)
        : null,
    [bankStatements, activeAccount, viewYear, viewMonth0]
  );

  const selectedDayInfo = coverage?.dayMap?.[selectedDateStr] || null;
  const statementsForSelectedDay = selectedDayInfo?.covering || [];

  const shiftMonth = (delta) => {
    const d = new Date(Date.UTC(viewYear, viewMonth0 + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth0(d.getUTCMonth());
    const pad = (n) => String(n).padStart(2, '0');
    setSelectedDateStr(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`);
  };

  const jumpToLatestStatement = () => {
    const latest = accountStatements[0];
    if (!latest?.periodEnd) return;
    const [yy, mm] = latest.periodEnd.split('-').map(Number);
    setViewYear(yy);
    setViewMonth0(mm - 1);
    setSelectedDateStr(latest.periodEnd);
  };

  const handleOpenReconcileSplit = (stmt) => {
    if (!stmt?.id) return;
    setActiveReconcileStmtId(stmt.id);
    setIsCalendarSidebarOpen(false);
    if (stmt.periodEnd && /^\d{4}-\d{2}-\d{2}$/.test(stmt.periodEnd)) {
      const [yy, mm] = stmt.periodEnd.split('-').map(Number);
      setViewYear(yy);
      setViewMonth0(mm - 1);
      setSelectedDateStr(stmt.periodEnd);
    }
  };

  const handleOpenPdf = async (stmt, download = false) => {
    setActionError('');
    setBusyPdfId(stmt.id);
    try {
      await openBankStatementPdf({ db, statement: stmt, download });
    } catch (err) {
      setActionError(err?.message || (isAr ? 'تعذر فتح ملف PDF.' : 'Failed to open PDF statement.'));
    } finally {
      setBusyPdfId('');
    }
  };

  const handleConfirmDelete = async (stmt) => {
    setActionError('');
    setIsDeleting(true);
    try {
      await deleteBankStatementAndBlobs({ db, statement: stmt });
      if (activeReconcileStmtId === stmt.id) setActiveReconcileStmtId('');
      setConfirmDeleteId('');
    } catch (err) {
      setActionError(err?.message || (isAr ? 'تعذر حذف كشف الحساب.' : 'Failed to delete statement.'));
    } finally {
      setIsDeleting(false);
    }
  };

  const statementCountByAccount = useMemo(() => {
    const map = {};
    (bankStatements || []).forEach((s) => {
      if (s && !s.isDeleted && s.bankAccountId) {
        map[s.bankAccountId] = (map[s.bankAccountId] || 0) + 1;
      }
    });
    return map;
  }, [bankStatements]);

  // Live metrics for the active Split Reconciliation statement
  const reconcileMetrics = useMemo(() => {
    if (!reconcileStatement || !activeAccount) return null;
    const asOf = computeErpBalanceAsOfDate(
      activeAccount,
      bankTransactions,
      reconcileStatement.periodEnd
    );
    const variance = Number(
      ((Number(reconcileStatement.statementClosingBalance) || 0) - asOf.erpAsOfBalance).toFixed(2)
    );
    const isMatched = Math.abs(variance) < 0.01;

    let inPeriodCount = 0;
    let inPeriodRevisedCount = 0;
    (bankTransactions || []).forEach((tx) => {
      if (!tx || tx.isDeleted) return;
      if ((tx.bankAccountId || tx.bankId) !== activeAccount.id) return;
      const effDate = String(
        tx.status === 'done'
          ? tx.valueDate || tx.postingDate
          : tx.expectedValueDate || tx.postingDate || ''
      ).slice(0, 10);
      if (
        effDate &&
        effDate >= reconcileStatement.periodStart &&
        effDate <= reconcileStatement.periodEnd
      ) {
        inPeriodCount += 1;
        if (tx.isRevised) inPeriodRevisedCount += 1;
      }
    });

    return {
      asOf,
      variance,
      isMatched,
      inPeriodCount,
      inPeriodRevisedCount,
    };
  }, [reconcileStatement, activeAccount, bankTransactions]);

  if (!activeAccount) {
    return (
      <div className="bg-white border border-slate-200 rounded-3xl p-8 text-center text-slate-500 text-sm font-bold">
        {isAr
          ? 'لا توجد حسابات بنكية مسجلة بعد. يرجى إضافة حساب أولاً.'
          : 'No corporate bank accounts configured yet.'}
      </div>
    );
  }

  const bankGroup = inferBankGroup(activeAccount);
  const brand = resolveBankGroupBrand(bankGroup, bankConfig);
  const liveBalance = getAccountBookBalance(activeAccount);
  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          body * { visibility: hidden !important; }
          .statement-print-area,
          .statement-print-area * { visibility: visible !important; }
          .statement-print-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            box-shadow: none !important;
            border: none !important;
          }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* Top 4-Mode Level-2 Folder Tabs (BANKS 25-26 Review Pattern + Forecast Tab) */}
      <div>
        {!lockedAccountId && (
          <div className="no-print">
            <FolderTabs
              size="sm"
              ariaLabel={isAr ? 'أوضاع كشوف الحساب والتدفقات' : 'Statements & Waterfall Modes'}
              activeId={reviewMode}
              onChange={setReviewMode}
              tabs={[
                { id: 'DONE', label: isAr ? 'المنفذ وكشوف البنك (DONE)' : 'DONE & Bank Statements' },
                { id: 'UPCOMING', label: isAr ? 'التدفقات القادمة والعجز (Up Coming)' : 'Up Coming Waterfall' },
                { id: 'ALL', label: isAr ? 'التدفق التراكمي الكامل (ALL)' : 'ALL (3-Track Waterfall)' },
                {
                  id: 'FORECAST',
                  icon: TrendingUp,
                  label: isAr ? 'توقعات السيولة والتنبيهات (30/60/90)' : 'Treasury Forecast & Alerts',
                  count: treasuryForecast.alerts.length > 0 ? treasuryForecast.alerts.length : undefined,
                },
              ]}
            />
          </div>
        )}

        <div className={!lockedAccountId ? 'bg-white border border-slate-200 rounded-2xl p-4 space-y-4 relative z-10' : 'space-y-4'}>
          {!lockedAccountId && reviewMode !== 'FORECAST' && (
            <div className="no-print flex items-center justify-end pb-2 border-b border-slate-100">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-extrabold cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{isAr ? 'طباعة كشف A4' : 'Print A4 Report'}</span>
              </button>
            </div>
          )}

      {toastMsg && (
        <div className="no-print flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* VIEW 4: TREASURY FORECAST & SHORTFALL ALERTS (30/60/90 DAYS + FX + MAIN ACCOUNT) */}
      {reviewMode === 'FORECAST' && !lockedAccountId ? (
        <div className="space-y-4">
          {/* Macro Liquidity KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
              <span className="text-[11px] font-bold text-slate-500 block">
                {isAr ? 'السيولة المنفذة (جاري وتوفير EGP)' : 'Cleared Operating (EGP)'}
              </span>
              <span className="text-lg font-black font-mono text-slate-900 mt-1 block">
                {formatMoney(treasuryForecast.egpSummary.clearedOperating)} EGP
              </span>
              <span className="text-[10px] text-slate-400 font-bold">
                {isAr ? '+ متاح سحب مكشوف:' : '+ OD Headroom:'}{' '}
                {formatMoney(treasuryForecast.egpSummary.overdraftHeadroom)}
              </span>
            </div>

            {[
              { lblAr: 'التدفق المتوقع (30 يوم)', lblEn: '30-Day Closing (EGP)', val: treasuryForecast.egpSummary.d30Closing, inV: treasuryForecast.egpSummary.d30In, outV: treasuryForecast.egpSummary.d30Out },
              { lblAr: 'التدفق المتوقع (60 يوم)', lblEn: '60-Day Closing (EGP)', val: treasuryForecast.egpSummary.d60Closing, inV: treasuryForecast.egpSummary.d60In, outV: treasuryForecast.egpSummary.d60Out },
              { lblAr: 'التدفق المتوقع (90 يوم)', lblEn: '90-Day Closing (EGP)', val: treasuryForecast.egpSummary.d90Closing, inV: treasuryForecast.egpSummary.d90In, outV: treasuryForecast.egpSummary.d90Out },
            ].map((h) => (
              <div key={h.lblEn} className="bg-white border border-slate-200 rounded-2xl p-3.5">
                <span className="text-[11px] font-bold text-slate-500 block">{isAr ? h.lblAr : h.lblEn}</span>
                <span className={`text-lg font-black font-mono mt-1 block ${h.val < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {formatMoney(h.val)} EGP
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  +{formatMoney(h.inV)} / -{formatMoney(h.outV)}
                </span>
              </div>
            ))}
          </div>

          {/* Approaching Payment & Sufficient-Balance Alerts */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-4 py-3 bg-rose-50/70 border-b border-rose-200 flex items-center justify-between">
              <h3 className="text-xs font-black text-rose-950 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <span>
                  {isAr
                    ? `تنبيهات العجز ومواعيد الاستحقاق المقتربة (${treasuryForecast.alerts.length})`
                    : `Approaching Payment & Shortfall Alerts (${treasuryForecast.alerts.length})`}
                </span>
              </h3>
              {treasuryForecast.mainAccount && (
                <span className="text-[11px] font-bold text-slate-700">
                  {isAr ? 'الحساب الرئيسي (#1):' : 'Main Account (#1):'}{' '}
                  <strong>{getAccountDisplayName(treasuryForecast.mainAccount, isAr)}</strong> (
                  <span className="font-mono">{formatMoney(getAccountBookBalance(treasuryForecast.mainAccount))}</span>)
                </span>
              )}
            </div>
            {treasuryForecast.alerts.length === 0 ? (
              <div className="p-6 text-center text-xs font-bold text-emerald-700">
                {isAr
                  ? 'لا توجد تنبيهات عجز سيولة خلال الـ 90 يوماً القادمة ✓'
                  : 'No projected cash shortfalls across the next 90 days ✓'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {treasuryForecast.alerts.map((al, idx) => (
                  <div key={`${al.accountId}-${idx}`} className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-rose-50/30">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-black text-slate-900">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            al.severity === 'critical_7d'
                              ? 'bg-rose-600 text-white'
                              : al.severity === 'warning_30d'
                              ? 'bg-amber-500 text-white'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {al.firstShortfallDate}
                        </span>
                        <span>{isAr ? al.accountNameAr : al.accountNameEn}</span>
                        <span className="text-rose-700 font-mono">
                          {isAr ? 'العجز المتوقع:' : 'Deficit:'} -{formatMoney(al.deficitAmount)} {al.currency}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">{al.triggeringDesc || al.triggeringTxId}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAccountId(al.accountId);
                        setUpcomingHorizon('90');
                        setReviewMode('UPCOMING');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      {isAr ? 'معاينة في Up Coming' : 'Inspect Up Coming'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* FX Currencies Strip */}
          {treasuryForecast.fxSummaries.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-black text-slate-800">
                {isAr ? 'ملخص السيولة بالعملات الأجنبية (FX Summary)' : 'Foreign Currency (FX) Liquidity Summary'}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {treasuryForecast.fxSummaries.map((fx) => (
                  <div key={fx.currency} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="flex items-center justify-between font-black text-slate-900">
                      <span>{fx.currency}</span>
                      <span className="font-mono">{formatMoney(fx.clearedOperating)}</span>
                    </div>
                    <div className="mt-1 text-[10px] font-mono text-slate-500">
                      30D: {formatMoney(fx.d30Closing)} • 90D: {formatMoney(fx.d90Closing)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Account-by-Account 30/60/90 Projection Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-extrabold">
                  <tr>
                    <th className="p-3 text-start">{isAr ? 'الحساب' : 'Account'}</th>
                    <th className="p-3 text-end">{isAr ? 'الرصيد المنفذ' : 'Cleared'}</th>
                    <th className="p-3 text-end">{isAr ? 'توقع 30 يوم' : '30D Proj'}</th>
                    <th className="p-3 text-end">{isAr ? 'توقع 60 يوم' : '60D Proj'}</th>
                    <th className="p-3 text-end">{isAr ? 'توقع 90 يوم' : '90D Proj'}</th>
                    <th className="p-3 text-center">{isAr ? 'حالة السيولة' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {treasuryForecast.accountForecasts.map(({ account: fAcc, liveBalance: lb, h30, h60, h90, shortfallCount }) => (
                    <tr
                      key={fAcc.id}
                      onClick={() => {
                        setSelectedAccountId(fAcc.id);
                        setReviewMode('UPCOMING');
                      }}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="p-3 font-bold text-slate-900">
                        {getAccountDisplayName(fAcc, isAr)}{' '}
                        <span className="text-[10px] font-mono text-slate-400">({fAcc.currency || 'EGP'})</span>
                      </td>
                      <td className="p-3 text-end font-mono font-bold">{formatMoney(lb)}</td>
                      <td className={`p-3 text-end font-mono font-bold ${h30.closing < 0 ? 'text-rose-700' : ''}`}>
                        {formatMoney(h30.closing)}
                      </td>
                      <td className={`p-3 text-end font-mono font-bold ${h60.closing < 0 ? 'text-rose-700' : ''}`}>
                        {formatMoney(h60.closing)}
                      </td>
                      <td className={`p-3 text-end font-mono font-bold ${h90.closing < 0 ? 'text-rose-700' : ''}`}>
                        {formatMoney(h90.closing)}
                      </td>
                      <td className="p-3 text-center">
                        {shortfallCount > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                            {shortfallCount} {isAr ? 'عجز' : 'shortfall'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                            OK
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
      {/* Top Action & Account Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        {!lockedAccountId ? (
          <div className="flex items-center gap-2.5 flex-1 min-w-[260px]">
            <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="sm" />
            <div className="flex-1 min-w-0 max-w-md">
              <span className="text-[10px] font-bold text-slate-400 block mb-0.5">
                {isAr ? 'الحساب البنكي المحدد:' : 'Selected Bank Account:'}
              </span>
              <AdaptiveSelect
                value={activeAccount.id}
                onChange={(val) => {
                  if (val) setSelectedAccountId(val);
                }}
                isAr={isAr}
                options={sortedAccounts.map((acc) => {
                  const cnt = statementCountByAccount[acc.id] || 0;
                  return {
                    value: acc.id,
                    label: `${getAccountDisplayName(acc, isAr)} (${acc.currency || 'EGP'}) — ${cnt} ${
                      isAr ? 'كشف' : 'stmts'
                    }`,
                  };
                })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-extrabold text-slate-900"
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-slate-700">
              {isAr ? 'كشوف الحساب المحفوظة:' : 'Archived Statements:'}{' '}
              <span className="font-mono text-slate-900">{accountStatements.length}</span>
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <span className="text-slate-500 font-semibold me-1.5">
              {isAr ? 'الرصيد المنفذ:' : 'Cleared Book:'}
            </span>
            <span className="font-mono font-black text-slate-900">
              {formatMoney(liveBalance)} {activeAccount.currency || 'EGP'}
            </span>
          </div>

          {/* Calendar Sidebar Toggle Icon Button */}
          <button
            type="button"
            onClick={() => setIsCalendarSidebarOpen(true)}
            aria-expanded={isCalendarSidebarOpen}
            title={
              isAr
                ? 'فتح تقويم التغطية وكشوف الأيام في الشريط الجانبي'
                : 'Open Statement Coverage Calendar & Day Inspector'
            }
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
              isCalendarSidebarOpen
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-slate-100 hover:bg-blue-50 text-slate-800 hover:text-blue-800 border-slate-200 hover:border-blue-300'
            }`}
          >
            <CalendarDays className="h-4 w-4 text-blue-600 shrink-0" />
            <span>{isAr ? 'تقويم الكشوف' : 'Coverage Calendar'}</span>
            {coverage && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black font-mono ${
                  coverage.coveragePct === 100
                    ? 'bg-emerald-100 text-emerald-800'
                    : coverage.coveragePct > 0
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-slate-200 text-slate-700'
                }`}
              >
                {coverage.coveragePct}%
              </span>
            )}
          </button>

          {canUploadStatements && (
            <button
              type="button"
              onClick={() =>
                setUploadModalState({
                  isOpen: true,
                  editingStatement: null,
                  seedDates: null,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'رفع كشف حساب PDF' : 'Upload Statement PDF'}</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* INLINE 2-PANEL SPLIT RECONCILIATION SECTION */}
      {reconcileStatement && reconcileMetrics && (
        <div className="rounded-3xl border-2 border-blue-200 bg-white shadow-sm overflow-hidden">
          {/* Top Reconciliation Scorecard & Tools */}
          <div className="px-4 py-3 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <div className="p-2 rounded-xl bg-blue-500/20 border border-blue-400/30 shrink-0">
                <Columns2 className="h-4 w-4 text-blue-300" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs sm:text-sm font-black">
                    {isAr ? 'مطابقة كشف الحساب البنكي' : 'Bank Statement Reconciliation'}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-white/10 font-mono text-[11px] font-bold text-amber-200">
                    {reconcileStatement.periodStart} → {reconcileStatement.periodEnd}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black ${
                      reconcileMetrics.isMatched
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                        : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    }`}
                  >
                    {reconcileMetrics.isMatched ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {reconcileMetrics.isMatched
                        ? isAr
                          ? 'مطابق 0.00'
                          : 'Matched 0.00'
                        : isAr
                          ? `فرق ${
                              reconcileMetrics.variance > 0
                                ? `+${formatMoney(reconcileMetrics.variance)}`
                                : formatMoney(reconcileMetrics.variance)
                            }`
                          : `Var ${
                              reconcileMetrics.variance > 0
                                ? `+${formatMoney(reconcileMetrics.variance)}`
                                : formatMoney(reconcileMetrics.variance)
                            }`}
                    </span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 mt-1">
                  <span>
                    {isAr ? 'ختامي الكشف:' : 'Stmt Closing:'}{' '}
                    <strong className="text-white font-mono">
                      {formatMoney(reconcileStatement.statementClosingBalance)}
                    </strong>
                  </span>
                  <span>•</span>
                  <span>
                    {isAr ? 'دفتر النظام (حتى الإقفال):' : 'ERP As-Of End:'}{' '}
                    <strong className="text-sky-300 font-mono">
                      {formatMoney(reconcileMetrics.asOf.erpAsOfBalance)}
                    </strong>
                  </span>
                  <span>•</span>
                  <span>
                    {isAr ? 'مراجعة الفترة:' : 'Period Revised:'}{' '}
                    <strong className="text-emerald-300 font-mono">
                      {reconcileMetrics.inPeriodRevisedCount}/{reconcileMetrics.inPeriodCount}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {canSignOff && reconcileMetrics.isMatched && reconcileStatement.reconciliationStatus !== 'reconciled_locked' && (
                <button
                  type="button"
                  disabled={signOffBusyId === reconcileStatement.id}
                  onClick={() =>
                    handleSignOffStatement(reconcileStatement, reconcileMetrics.asOf.erpAsOfBalance)
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    {signOffBusyId === reconcileStatement.id
                      ? '...'
                      : isAr
                        ? 'اعتماد وإغلاق الفترة'
                        : 'Sign Off & Lock'}
                  </span>
                </button>
              )}

              {reconcileStatement.reconciliationStatus === 'reconciled_locked' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-black">
                  <Lock className="h-3.5 w-3.5" />
                  <span>{isAr ? 'مغلق ومعتمد ✓' : 'Locked ✓'}</span>
                </span>
              )}

              {canCreateBankTx && (
                <button
                  type="button"
                  onClick={() => setAddMissingTriggerSeq((s) => s + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isAr ? 'إضافة حركة ناقصة' : 'Add Missing Entry'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setWidePdfSplit((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition cursor-pointer"
                title={isAr ? 'تبديل نسبة عرض PDF' : 'Toggle PDF panel width'}
              >
                {widePdfSplit ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                <span>{widePdfSplit ? (isAr ? '50/50' : '50/50') : isAr ? 'توسيع PDF' : 'Wide PDF'}</span>
              </button>

              {canUploadStatements && (
                <button
                  type="button"
                  onClick={() =>
                    setUploadModalState({
                      isOpen: true,
                      editingStatement: reconcileStatement,
                      seedDates: null,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition cursor-pointer"
                >
                  <Edit2 className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تعديل الكشف' : 'Edit'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveReconcileStmtId('')}
                aria-label={isAr ? 'إغلاق وضع المطابقة' : 'Close split view'}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white border border-white/15 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 2 Vertical Split Panels (Swaps Left/Right naturally with RTL/LTR language toggle) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 bg-slate-50/50 items-start">
            {/* Start Panel: Transactions Entries (Prominent in-period, dimmed out-of-period, chronological) */}
            <div
              className={`${
                widePdfSplit ? 'lg:col-span-5' : 'lg:col-span-6'
              } space-y-2.5 min-w-0`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-white border border-slate-200 text-[11px]">
                <span className="font-extrabold text-slate-800">
                  {isAr ? 'حركات الحساب (تعديل ومراجعة وفق الصلاحيات)' : 'Account Transactions (RBAC-Editable)'}
                </span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1 font-bold text-blue-800">
                    <span className="w-2.5 h-2.5 rounded-xs bg-brand-600 inline-block" />
                    <span>{isAr ? 'ضمن فترة الكشف' : 'In Target Period'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-bold text-slate-400">
                    <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" />
                    <span>{isAr ? 'خارج الفترة' : 'Other Dates'}</span>
                  </span>
                </div>
              </div>

              <div className="lg:max-h-[760px] lg:overflow-y-auto pe-0.5 space-y-2">
                <BankTransactionsJournal
                  banksList={banksList}
                  bankConfig={bankConfig}
                  bankTransactions={bankTransactions}
                  accountsList={accountsList}
                  clientsList={clientsList}
                  suppliersList={suppliersList}
                  cashSafesList={cashSafesList}
                  costCentersList={costCentersList}
                  accountingLinks={accountingLinks}
                  currentUser={currentUser}
                  permissions={permissions}
                  reconciliationContext={{
                    bankAccountId: activeAccount.id,
                    periodStart: reconcileStatement.periodStart,
                    periodEnd: reconcileStatement.periodEnd,
                    addTriggerSeq: addMissingTriggerSeq,
                  }}
                  isAr={isAr}
                />
              </div>
            </div>

            {/* End Panel: Embedded PDF + Reconciliation Tools */}
            <div
              className={`${
                widePdfSplit ? 'lg:col-span-7' : 'lg:col-span-6'
              } bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs lg:sticky lg:top-2 flex flex-col`}
            >
              {/* PDF Toolbar */}
              <div className="px-3.5 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 text-rose-600 shrink-0" />
                  <span className="text-xs font-extrabold text-slate-900 truncate">
                    {reconcileStatement.fileName || 'statement.pdf'}
                  </span>
                  <span className="text-[10px] text-slate-500 shrink-0">
                    ({formatFileSize(reconcileStatement.fileSizeBytes)})
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!pdfPreviewState.blobUrl}
                    onClick={() => {
                      if (pdfPreviewState.blobUrl) {
                        window.open(pdfPreviewState.blobUrl, '_blank', 'noopener,noreferrer');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{isAr ? 'فتح بنافذة جديدة' : 'New Tab'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenPdf(reconcileStatement, true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    <span>{isAr ? 'تنزيل' : 'Download'}</span>
                  </button>
                </div>
              </div>

              {/* Statement Notes */}
              {reconcileStatement.notes && (
                <div className="px-3.5 py-2 bg-amber-50/70 border-b border-amber-200/70 text-[11px] text-amber-950">
                  <span className="font-extrabold me-1">{isAr ? 'ملاحظات الكشف:' : 'Notes:'}</span>
                  <span>{reconcileStatement.notes}</span>
                </div>
              )}

              {/* Embedded PDF Viewport */}
              <div className="relative bg-slate-100 h-[640px] lg:h-[700px] flex items-center justify-center">
                {pdfPreviewState.loading && (
                  <div className="p-8 text-center">
                    <PeacockLoader size="sm" text={isAr ? 'جاري فك ضغط وتحميل ملف PDF...' : 'Decompressing & loading PDF...'} />
                  </div>
                )}

                {!pdfPreviewState.loading && pdfPreviewState.error && (
                  <div className="p-6 text-center space-y-2 max-w-sm">
                    <AlertTriangle className="h-8 w-8 text-amber-500 mx-auto" />
                    <div className="text-xs font-bold text-rose-700">{pdfPreviewState.error}</div>
                    <button
                      type="button"
                      onClick={() => handleOpenPdf(reconcileStatement, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{isAr ? 'تنزيل PDF' : 'Download PDF'}</span>
                    </button>
                  </div>
                )}

                {!pdfPreviewState.loading && !pdfPreviewState.error && pdfPreviewState.blobUrl && (
                  <iframe
                    title={reconcileStatement.fileName || 'Bank Statement PDF'}
                    src={pdfPreviewState.blobUrl}
                    className="w-full h-full border-0"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ALL ARCHIVED STATEMENTS TABLE (DONE / Reconciliation mode) */}
      {reviewMode === 'DONE' && (
        <div className="no-print bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-slate-600" />
            <h3 className="text-xs font-black text-slate-800">
              {isAr
                ? `جميع كشوف الحساب المحفوظة (${accountStatements.length})`
                : `Archived Statements for Account (${accountStatements.length})`}
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            {isAr
              ? 'اضغط "مطابقة" لفتح عرض الشاشتين (الحركات + PDF) أو افتح تقويم الكشوف من الأعلى'
              : 'Click "Reconcile" to open the 2-panel split workspace, or open the Coverage Calendar above'}
          </span>
        </div>

        {accountStatements.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <FileText className="h-8 w-8 text-slate-300 mx-auto" />
            <div className="text-xs font-bold text-slate-400">
              {isAr
                ? 'لم يتم رفع أي كشوف حساب لهذا الحساب بعد.'
                : 'No PDF statements uploaded for this account yet.'}
            </div>
            {canUploadStatements && (
              <button
                type="button"
                onClick={() =>
                  setUploadModalState({
                    isOpen: true,
                    editingStatement: null,
                    seedDates: null,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{isAr ? 'رفع أول كشف حساب PDF' : 'Upload First Statement PDF'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-100/80 text-slate-600 font-extrabold border-b border-slate-200">
                <tr>
                  <th className="px-3.5 py-2.5 text-start">{isAr ? 'الفترة' : 'Period'}</th>
                  <th className="px-3.5 py-2.5 text-end">{isAr ? 'رصيد كشف البنك' : 'Statement Closing'}</th>
                  <th className="px-3.5 py-2.5 text-end">{isAr ? 'رصيد النظام (حتى النهاية)' : 'ERP As-Of End'}</th>
                  <th className="px-3.5 py-2.5 text-end">{isAr ? 'الفرق' : 'Variance'}</th>
                  <th className="px-3.5 py-2.5 text-start">{isAr ? 'الملف' : 'PDF File'}</th>
                  <th className="px-3.5 py-2.5 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
                  <th className="px-3.5 py-2.5 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accountStatements.map((stmt) => {
                  const asOf = computeErpBalanceAsOfDate(
                    activeAccount,
                    bankTransactions,
                    stmt.periodEnd
                  );
                  const variance = Number(
                    ((Number(stmt.statementClosingBalance) || 0) - asOf.erpAsOfBalance).toFixed(2)
                  );
                  const isMatched = Math.abs(variance) < 0.01;
                  const isReconcilingThis = activeReconcileStmtId === stmt.id;

                  return (
                    <tr
                      key={stmt.id}
                      className={`transition-colors ${
                        isReconcilingThis ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-300' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-3.5 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {stmt.periodStart} → {stmt.periodEnd}
                      </td>
                      <td className="px-3.5 py-2.5 text-end font-mono font-black text-slate-900 whitespace-nowrap">
                        {formatMoney(stmt.statementClosingBalance)}
                      </td>
                      <td className="px-3.5 py-2.5 text-end font-mono font-bold text-indigo-700 whitespace-nowrap">
                        {formatMoney(asOf.erpAsOfBalance)}
                      </td>
                      <td className="px-3.5 py-2.5 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                              isMatched
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {isMatched
                              ? isAr
                                ? 'مطابق'
                                : 'Matched'
                              : variance > 0
                                ? `+${formatMoney(variance)}`
                                : formatMoney(variance)}
                          </span>
                          {stmt.reconciliationStatus === 'reconciled_locked' && (
                            <span
                              title={`${stmt.reconciledBy || ''} • ${stmt.reconciledAt || ''}`}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-slate-900 text-emerald-300 text-[10px] font-black"
                            >
                              <Lock className="h-2.5 w-2.5" />
                              <span>{isAr ? 'مغلق' : 'Locked'}</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 max-w-[180px] truncate text-slate-600">
                        {stmt.fileName || 'statement.pdf'}{' '}
                        <span className="text-[10px] text-slate-400">
                          ({formatFileSize(stmt.fileSizeBytes)})
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 max-w-[180px] truncate text-slate-500">
                        {stmt.notes || '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-end whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              isReconcilingThis
                                ? setActiveReconcileStmtId('')
                                : handleOpenReconcileSplit(stmt)
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                              isReconcilingThis
                                ? 'bg-slate-900 text-white'
                                : 'bg-brand-600 hover:bg-brand-700 text-white'
                            }`}
                            title={
                              isAr
                                ? 'فتح لوحة المطابقة المقسمة (حركات + PDF)'
                                : 'Open Split Reconciliation View (Transactions + PDF)'
                            }
                          >
                            <Columns2 className="h-3.5 w-3.5" />
                            <span>
                              {isReconcilingThis
                                ? isAr
                                  ? 'مفتوح'
                                  : 'Open'
                                : isAr
                                  ? 'مطابقة'
                                  : 'Reconcile'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenPdf(stmt, false)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            title={isAr ? 'عرض PDF' : 'View PDF'}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenPdf(stmt, true)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            title={isAr ? 'تنزيل PDF' : 'Download PDF'}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          {canSignOff && isMatched && stmt.reconciliationStatus !== 'reconciled_locked' && (
                            <button
                              type="button"
                              disabled={signOffBusyId === stmt.id}
                              onClick={() => handleSignOffStatement(stmt, asOf.erpAsOfBalance)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black cursor-pointer disabled:opacity-50"
                              title={isAr ? 'اعتماد وإغلاق الفترة' : 'Sign Off & Lock Period'}
                            >
                              <Lock className="h-3 w-3" />
                              <span>{isAr ? 'إغلاق' : 'Lock'}</span>
                            </button>
                          )}
                          {canUploadStatements && (
                            <button
                              type="button"
                              onClick={() =>
                                setUploadModalState({
                                  isOpen: true,
                                  editingStatement: stmt,
                                  seedDates: null,
                                })
                              }
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 cursor-pointer"
                              title={isAr ? 'تعديل' : 'Edit'}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canDeleteStatements && (
                            confirmDeleteId === stmt.id ? (
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => handleConfirmDelete(stmt)}
                                className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold cursor-pointer"
                              >
                                {isDeleting ? '...' : isAr ? 'تأكيد' : 'Confirm'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(stmt.id)}
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-500 hover:text-rose-700 cursor-pointer"
                                title={isAr ? 'حذف' : 'Delete'}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )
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

      {/* INTEGRATED BANKS 25-26 WATERFALL LEDGER (DONE | Up Coming | ALL) */}
      {activeWaterfall && (
        <div className="statement-print-area bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs sm:text-sm font-black text-slate-900">
                {getAccountDisplayName(activeAccount, isAr)} —{' '}
                {reviewMode === 'DONE'
                  ? isAr
                    ? 'كشف الحركات المنفذة (DONE)'
                    : 'Cleared Statement (DONE)'
                  : reviewMode === 'UPCOMING'
                  ? isAr
                    ? 'جدول التدفقات القادمة والعجز (Up Coming)'
                    : 'Up Coming Waterfall & Shortfall Monitor'
                  : isAr
                  ? 'الجدول التراكمي الكامل (ALL: Done | Not Yet | Expected)'
                  : 'Full 3-Track Waterfall (ALL)'}
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">
                {activeAccount.accountNumber || activeAccount.id} • {activeAccount.currency || 'EGP'}
              </span>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              {reviewMode === 'UPCOMING' ? (
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
                  {[
                    ['7', isAr ? '7 أيام' : '7D'],
                    ['30', isAr ? '30 يوم' : '30D'],
                    ['60', isAr ? '60 يوم' : '60D'],
                    ['90', isAr ? '90 يوم' : '90D'],
                    ['all', isAr ? 'الكل' : 'All'],
                  ].map(([hVal, hLbl]) => (
                    <button
                      key={hVal}
                      type="button"
                      onClick={() => setUpcomingHorizon(hVal)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                        upcomingHorizon === hVal ? 'bg-slate-900 text-white' : 'text-slate-600'
                      }`}
                    >
                      {hLbl}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <input
                    type="date"
                    value={fromDateFilter}
                    onChange={(e) => setFromDateFilter(e.target.value)}
                    className="px-2 py-1 border border-slate-200 rounded-lg font-mono bg-white"
                  />
                  <span className="text-slate-400">→</span>
                  <input
                    type="date"
                    value={toDateFilter}
                    onChange={(e) => setToDateFilter(e.target.value)}
                    className="px-2 py-1 border border-slate-200 rounded-lg font-mono bg-white"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-100/90 text-slate-600 font-extrabold border-b border-slate-200">
                <tr>
                  <th className="p-2.5 text-start">#</th>
                  <th className="p-2.5 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th className="p-2.5 text-start">{isAr ? 'البيان' : 'Description'}</th>
                  <th className="p-2.5 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                  {(reviewMode === 'DONE' || reviewMode === 'ALL') && (
                    <>
                      <th className="p-2.5 text-end bg-emerald-50/70">Done Debit</th>
                      <th className="p-2.5 text-end bg-emerald-50/70">Done Credit</th>
                      <th className="p-2.5 text-end bg-emerald-50 text-emerald-900">Done Bal</th>
                    </>
                  )}
                  {(reviewMode === 'UPCOMING' || reviewMode === 'ALL') && (
                    <>
                      <th className="p-2.5 text-end bg-amber-50/70">NotYet Debit</th>
                      <th className="p-2.5 text-end bg-amber-50/70">NotYet Credit</th>
                      <th className="p-2.5 text-end bg-amber-50 text-amber-900">NotYet Bal</th>
                      <th className="p-2.5 text-end bg-sky-50/70">Exp Debit</th>
                      <th className="p-2.5 text-end bg-sky-50/70">Exp Credit</th>
                      <th className="p-2.5 text-end bg-sky-50 text-sky-900">Expected Bal</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {/* Opening / Anchor Balance Row */}
                <tr className="bg-slate-50 font-black text-slate-800">
                  <td className="p-2.5">—</td>
                  <td className="p-2.5 font-mono">{activeWaterfall.anchorDate || '—'}</td>
                  <td className="p-2.5">
                    {reviewMode === 'UPCOMING'
                      ? isAr
                        ? 'الرصيد المنفذ الحالي (نقطة البداية للتوقعات)'
                        : 'CURRENT CLEARED BALANCE (FORECAST ANCHOR)'
                      : isAr
                      ? 'الرصيد الافتتاحي للفترة (OPENING BALANCE)'
                      : 'OPENING BALANCE'}
                  </td>
                  <td className="p-2.5 text-center">—</td>
                  {(reviewMode === 'DONE' || reviewMode === 'ALL') && (
                    <>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end font-mono">{formatMoney(activeWaterfall.anchorBalance)}</td>
                    </>
                  )}
                  {(reviewMode === 'UPCOMING' || reviewMode === 'ALL') && (
                    <>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end font-mono">{formatMoney(activeWaterfall.anchorBalance)}</td>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end">—</td>
                      <td className="p-2.5 text-end font-mono">{formatMoney(activeWaterfall.anchorBalance)}</td>
                    </>
                  )}
                </tr>

                {activeWaterfall.rows.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="p-6 text-center text-slate-400 font-bold">
                      {isAr ? 'لا توجد حركات في هذا النطاق.' : 'No transactions in this range.'}
                    </td>
                  </tr>
                ) : (
                  activeWaterfall.rows.map((r) => (
                    <tr
                      key={r.tx.id}
                      className={r.isShortfall ? 'bg-rose-50/80' : 'hover:bg-slate-50/70'}
                    >
                      <td className="p-2.5 font-mono">
                        <button
                          type="button"
                          onClick={() => onOpenTxInJournal(r.tx.id)}
                          className="text-indigo-700 hover:underline font-bold cursor-pointer"
                          title={isAr ? 'فتح في سجل الحركات' : 'Open in Journal'}
                        >
                          {r.tx.id}
                        </button>
                      </td>
                      <td className="p-2.5 font-mono whitespace-nowrap">{r.effDate || '—'}</td>
                      <td className="p-2.5 max-w-[240px] truncate font-medium text-slate-800">
                        {r.tx.description || r.tx.partnerName || '—'}
                        {r.isShortfall && (
                          <span className="ms-2 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                            -{formatMoney(r.deficitAmount)}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            r.status === 'done'
                              ? 'bg-emerald-100 text-emerald-800'
                              : r.status === 'not_yet'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      {(reviewMode === 'DONE' || reviewMode === 'ALL') && (
                        <>
                          <td className="p-2.5 text-end font-mono text-emerald-700">
                            {r.doneDebit > 0 ? formatMoney(r.doneDebit) : ''}
                          </td>
                          <td className="p-2.5 text-end font-mono text-rose-700">
                            {r.doneCredit > 0 ? formatMoney(r.doneCredit) : ''}
                          </td>
                          <td className="p-2.5 text-end font-mono font-black text-slate-900 bg-emerald-50/40">
                            {formatMoney(r.doneBalance)}
                          </td>
                        </>
                      )}
                      {(reviewMode === 'UPCOMING' || reviewMode === 'ALL') && (
                        <>
                          <td className="p-2.5 text-end font-mono text-emerald-700">
                            {r.notYetDebit > 0 ? formatMoney(r.notYetDebit) : ''}
                          </td>
                          <td className="p-2.5 text-end font-mono text-rose-700">
                            {r.notYetCredit > 0 ? formatMoney(r.notYetCredit) : ''}
                          </td>
                          <td
                            className={`p-2.5 text-end font-mono font-black bg-amber-50/40 ${
                              r.notYetBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {formatMoney(r.notYetBalance)}
                          </td>
                          <td className="p-2.5 text-end font-mono text-emerald-700">
                            {r.expectedDebit > 0 ? formatMoney(r.expectedDebit) : ''}
                          </td>
                          <td className="p-2.5 text-end font-mono text-rose-700">
                            {r.expectedCredit > 0 ? formatMoney(r.expectedCredit) : ''}
                          </td>
                          <td
                            className={`p-2.5 text-end font-mono font-black bg-sky-50/40 ${
                              r.expectedBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {formatMoney(r.expectedBalance)}
                          </td>
                        </>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}

      {/* SLIDE-OVER SIDEBAR: CALENDAR ON TOP + STATEMENTS COVERING BELOW (Portaled to escape ancestor stacking contexts) */}
      {isCalendarSidebarOpen && typeof document !== 'undefined' && createPortal(
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[110] flex justify-start bg-slate-950/45 backdrop-blur-2xs"
          onClick={() => setIsCalendarSidebarOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] h-full bg-white shadow-2xl border-e border-slate-200 flex flex-col overflow-hidden"
          >
            {/* Sidebar Header */}
            <div className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <CalendarDays className="h-5 w-5 text-blue-300 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-black truncate">
                    {isAr ? 'تقويم تغطية كشوف الحساب' : 'Statements Coverage Calendar'}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {getAccountDisplayName(activeAccount, isAr)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCalendarSidebarOpen(false)}
                aria-label={isAr ? 'إغلاق الشريط الجانبي' : 'Close sidebar'}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Sidebar Body: Stacked Vertically (Calendar on Top, Statements Covering Below) */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 bg-slate-50/40">
              {/* 1. Coverage Calendar Card */}
              <div className="bg-white border border-slate-200 rounded-3xl p-3.5 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => shiftMonth(-1)}
                      aria-label={isAr ? 'الشهر السابق' : 'Previous month'}
                      className="p-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                    >
                      {isAr ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                    </button>
                    <div className="px-2.5 py-1 rounded-xl bg-slate-100 font-extrabold text-xs text-slate-900 min-w-[120px] text-center">
                      {isAr ? MONTHS_AR[viewMonth0] : MONTHS_EN[viewMonth0]} {viewYear}
                    </div>
                    <button
                      type="button"
                      onClick={() => shiftMonth(1)}
                      aria-label={isAr ? 'الشهر التالي' : 'Next month'}
                      className="p-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer"
                    >
                      {isAr ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </div>

                  {accountStatements.length > 0 && (
                    <button
                      type="button"
                      onClick={jumpToLatestStatement}
                      className="px-2.5 py-1 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-bold cursor-pointer"
                    >
                      {isAr ? 'أحدث كشف' : 'Latest'}
                    </button>
                  )}
                </div>

                {coverage && (
                  <>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-extrabold">
                        <span className="text-slate-700">
                          {isAr
                            ? `تغطية الشهر: ${coverage.coveredDaysCount} / ${coverage.daysInMonth} يوم`
                            : `Month Coverage: ${coverage.coveredDaysCount} / ${coverage.daysInMonth} days`}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            coverage.coveragePct === 100
                              ? 'bg-emerald-100 text-emerald-800'
                              : coverage.coveragePct > 0
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {coverage.coveragePct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            coverage.coveragePct === 100 ? 'bg-emerald-500' : 'bg-blue-500'
                          }`}
                          style={{ width: `${coverage.coveragePct}%` }}
                        />
                      </div>
                      {coverage.gapRanges.length > 0 && coverage.coveredDaysCount > 0 && (
                        <div className="text-[10px] text-amber-800 font-semibold">
                          {isAr ? 'فترات ناقصة:' : 'Gaps:'}{' '}
                          <span className="font-mono">
                            {coverage.gapRanges
                              .slice(0, 2)
                              .map((g) => (g.start === g.end ? g.start : `${g.start}..${g.end}`))
                              .join(', ')}
                            {coverage.gapRanges.length > 2 ? ' ...' : ''}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="grid grid-cols-7 gap-1 text-center">
                        {(isAr ? WEEKDAYS_AR : WEEKDAYS_EN).map((dayLabel) => (
                          <div
                            key={dayLabel}
                            className="py-0.5 text-[10px] font-extrabold text-slate-500"
                          >
                            {dayLabel}
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-7 gap-1">
                        {Array.from({ length: coverage.firstDayOfWeek }, (_, idx) => (
                          <div key={`pad-${idx}`} className="h-10 rounded-xl bg-transparent" />
                        ))}

                        {Object.values(coverage.dayMap).map((cell) => {
                          const isSelected = selectedDateStr === cell.dateStr;
                          const isToday = todayStr === cell.dateStr;
                          const coverCount = cell.covering.length;
                          const hasEndpoint = cell.endingHere.length > 0;

                          let cellClasses =
                            'border-dashed border-slate-200 bg-slate-50/50 text-slate-500 hover:bg-slate-100';
                          if (coverCount === 1) {
                            cellClasses =
                              'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100';
                          } else if (coverCount > 1) {
                            cellClasses =
                              'border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100';
                          }

                          return (
                            <button
                              key={cell.dateStr}
                              type="button"
                              onClick={() => setSelectedDateStr(cell.dateStr)}
                              className={`relative h-10 rounded-xl border text-xs font-extrabold flex flex-col items-center justify-center transition cursor-pointer ${cellClasses} ${
                                isSelected ? 'ring-2 ring-blue-600 ring-offset-1 shadow-xs z-10' : ''
                              } ${isToday && !isSelected ? 'ring-1 ring-slate-400' : ''}`}
                            >
                              <span className="tabular-nums leading-none">{cell.day}</span>
                              <div className="flex items-center gap-0.5 mt-0.5 h-2">
                                {coverCount > 1 && (
                                  <span className="text-[10px] font-black px-1 rounded bg-indigo-600 text-white leading-tight">
                                    {coverCount}×
                                  </span>
                                )}
                                {hasEndpoint && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 ring-1 ring-white" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 text-[10px] font-bold text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-emerald-100 border border-emerald-300 inline-block" />
                          <span>{isAr ? 'مغطى' : 'Covered'}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded bg-indigo-100 border border-indigo-300 inline-block" />
                          <span>{isAr ? 'تداخل' : 'Overlap'}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                          <span>{isAr ? 'نهاية فترة' : 'End'}</span>
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* 2. Statements Covering Selected Date (Stacked Directly Underneath) */}
              <div className="bg-white border border-slate-200 rounded-3xl p-3.5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-1.5">
                    <CalendarIcon className="h-4 w-4 text-blue-600" />
                    <h3 className="text-xs font-black text-slate-900">
                      {isAr ? `كشوف يوم ${selectedDateStr}` : `Statements Covering ${selectedDateStr}`}
                    </h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700">
                    {statementsForSelectedDay.length}
                  </span>
                </div>

                {statementsForSelectedDay.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center space-y-2.5">
                    <div className="text-xs font-bold text-slate-600">
                      {isAr
                        ? `لا يوجد كشف يغطي ${selectedDateStr}`
                        : `No statement covers ${selectedDateStr}`}
                    </div>
                    {canUploadStatements && (
                      <button
                        type="button"
                        onClick={() => {
                          const [yy, mm] = selectedDateStr.split('-').map(Number);
                          const monthEnd =
                            yy && mm
                              ? new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10)
                              : selectedDateStr;
                          setIsCalendarSidebarOpen(false);
                          setUploadModalState({
                            isOpen: true,
                            editingStatement: null,
                            seedDates: { periodStart: selectedDateStr, periodEnd: monthEnd },
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>
                          {isAr
                            ? `رفع كشف يبدأ ${selectedDateStr}`
                            : `Upload from ${selectedDateStr}`}
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {statementsForSelectedDay.map((stmt) => {
                      const asOf = computeErpBalanceAsOfDate(
                        activeAccount,
                        bankTransactions,
                        stmt.periodEnd
                      );
                      const variance = Number(
                        ((Number(stmt.statementClosingBalance) || 0) - asOf.erpAsOfBalance).toFixed(2)
                      );
                      const isMatched = Math.abs(variance) < 0.01;
                      const isBusy = busyPdfId === stmt.id;

                      return (
                        <div
                          key={stmt.id}
                          className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white font-mono text-[10px] font-bold">
                              {stmt.periodStart} → {stmt.periodEnd}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                                isMatched
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-100 text-amber-900 border-amber-200'
                              }`}
                            >
                              {isMatched
                                ? isAr
                                  ? 'مطابق'
                                  : 'Matched'
                                : variance > 0
                                  ? `+${formatMoney(variance)}`
                                  : formatMoney(variance)}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 bg-white border border-slate-200 rounded-xl p-2 text-[11px]">
                            <div>
                              <span className="text-[10px] text-slate-400 block">
                                {isAr ? 'ختامي الكشف' : 'Stmt Closing'}
                              </span>
                              <span className="font-mono font-black text-slate-900">
                                {formatMoney(stmt.statementClosingBalance)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 block">
                                {isAr ? 'رصيد النظام' : 'ERP As-Of'}
                              </span>
                              <span className="font-mono font-black text-indigo-700">
                                {formatMoney(asOf.erpAsOfBalance)}
                              </span>
                            </div>
                          </div>

                          {stmt.notes && (
                            <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                              {stmt.notes}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-200/70">
                            <button
                              type="button"
                              onClick={() => handleOpenReconcileSplit(stmt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-extrabold cursor-pointer"
                            >
                              <Columns2 className="h-3.5 w-3.5" />
                              <span>{isAr ? 'فتح لوحة المطابقة' : 'Reconcile Split View'}</span>
                            </button>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleOpenPdf(stmt, false)}
                                className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer"
                                title={isAr ? 'عرض PDF' : 'View PDF'}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleOpenPdf(stmt, true)}
                                className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer"
                                title={isAr ? 'تنزيل PDF' : 'Download'}
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setIsCalendarSidebarOpen(false);
                                  onInspectJournalAsOf({
                                    accountId: activeAccount.id,
                                    endDate: stmt.periodEnd,
                                  });
                                }}
                                className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 cursor-pointer"
                                title={isAr ? 'فتح السجل الكامل' : 'Open Full Journal'}
                              >
                                <ArrowRight className={`h-3.5 w-3.5 ${isAr ? 'rotate-180' : ''}`} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>,
        document.body
      )}
        </div>
      </div>

      {/* Upload / Edit Modal */}
      <BankStatementUploadModal
        isOpen={uploadModalState.isOpen}
        onClose={() =>
          setUploadModalState({ isOpen: false, editingStatement: null, seedDates: null })
        }
        bankAccount={activeAccount}
        bankConfig={bankConfig}
        bankTransactions={bankTransactions}
        existingStatements={bankStatements}
        editingStatement={uploadModalState.editingStatement}
        seedDates={uploadModalState.seedDates}
        currentUser={currentUser}
        onSaved={(saved) => {
          if (saved?.id) {
            setActiveReconcileStmtId(saved.id);
          }
          if (saved?.periodEnd && /^\d{4}-\d{2}-\d{2}$/.test(saved.periodEnd)) {
            const [yy, mm] = saved.periodEnd.split('-').map(Number);
            setViewYear(yy);
            setViewMonth0(mm - 1);
            setSelectedDateStr(saved.periodEnd);
          }
        }}
        isAr={isAr}
      />
    </div>
  );
}
