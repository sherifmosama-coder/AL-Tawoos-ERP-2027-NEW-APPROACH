import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit2,
  Eye,
  FileText,
  Landmark,
  Plus,
  Scale,
  Trash2,
  Upload,
} from 'lucide-react';
import { db } from '../../firebase';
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
  deleteBankStatementAndBlobs,
  openBankStatementPdf,
} from '../../utils/bankStatementStorage';
import AdaptiveSelect from './AdaptiveSelect';
import BankGroupAvatar from './BankGroupAvatar';
import BankStatementUploadModal from './BankStatementUploadModal';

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
  lockedAccountId = '',
  initialAccountId = '',
  canEditBankTx = false,
  currentUser = {},
  onInspectJournalAsOf = () => {},
  isAr = true,
}) {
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

  // Calendar month/year cursor (defaults to latest statement's month or today)
  const nowDate = new Date();
  const [viewYear, setViewYear] = useState(() => nowDate.getUTCFullYear());
  const [viewMonth0, setViewMonth0] = useState(() => nowDate.getUTCMonth());
  const [selectedDateStr, setSelectedDateStr] = useState(() => nowDate.toISOString().slice(0, 10));

  // When switching accounts, jump to its latest statement end date if available
  useEffect(() => {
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
  }, [activeAccount?.id]); // intentionally only on account switch

  const [uploadModalState, setUploadModalState] = useState({
    isOpen: false,
    editingStatement: null,
    seedDates: null,
  });
  const [busyPdfId, setBusyPdfId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionError, setActionError] = useState('');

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
      setConfirmDeleteId('');
    } catch (err) {
      setActionError(err?.message || (isAr ? 'تعذر حذف كشف الحساب.' : 'Failed to delete statement.'));
    } finally {
      setIsDeleting(false);
    }
  };

  // Account counts badge map for the switcher
  const statementCountByAccount = useMemo(() => {
    const map = {};
    (bankStatements || []).forEach((s) => {
      if (s && !s.isDeleted && s.bankAccountId) {
        map[s.bankAccountId] = (map[s.bankAccountId] || 0) + 1;
      }
    });
    return map;
  }, [bankStatements]);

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
      {/* Top Account Switcher (when in Subtab mode, not locked inside single-account modal) */}
      {!lockedAccountId && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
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

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-500 font-semibold me-1.5">
                {isAr ? 'الرصيد المنفذ:' : 'Cleared Book:'}
              </span>
              <span className="font-mono font-black text-slate-900">
                {formatMoney(liveBalance)} {activeAccount.currency || 'EGP'}
              </span>
            </div>

            {canEditBankTx && (
              <button
                type="button"
                onClick={() =>
                  setUploadModalState({
                    isOpen: true,
                    editingStatement: null,
                    seedDates: null,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>{isAr ? 'رفع كشف حساب PDF' : 'Upload Statement PDF'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {actionError && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Main Split: Calendar (Start) + Selected Date Statements Inspector (End) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Coverage Calendar Panel */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-3xl p-4 shadow-2xs space-y-3.5">
          {/* Calendar Header & Month Nav */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label={isAr ? 'الشهر السابق' : 'Previous month'}
                className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer transition"
              >
                {isAr ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
              </button>
              <div className="px-3 py-1.5 rounded-xl bg-slate-100 font-extrabold text-xs text-slate-900 min-w-[140px] text-center">
                {isAr ? MONTHS_AR[viewMonth0] : MONTHS_EN[viewMonth0]} {viewYear}
              </div>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label={isAr ? 'الشهر التالي' : 'Next month'}
                className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer transition"
              >
                {isAr ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {accountStatements.length > 0 && (
                <button
                  type="button"
                  onClick={jumpToLatestStatement}
                  className="px-2.5 py-1.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-[11px] font-bold transition cursor-pointer"
                >
                  {isAr ? 'أحدث كشف' : 'Latest Statement'}
                </button>
              )}
              {lockedAccountId && canEditBankTx && (
                <button
                  type="button"
                  onClick={() =>
                    setUploadModalState({
                      isOpen: true,
                      editingStatement: null,
                      seedDates: null,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold transition cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{isAr ? 'رفع PDF' : 'Upload PDF'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Monthly Coverage Progress Strip */}
          {coverage && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-extrabold">
                <span className="text-slate-700">
                  {isAr
                    ? `تغطية الشهر: ${coverage.coveredDaysCount} / ${coverage.daysInMonth} يوم`
                    : `Month Coverage: ${coverage.coveredDaysCount} / ${coverage.daysInMonth} days`}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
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
              <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    coverage.coveragePct === 100 ? 'bg-emerald-500' : 'bg-blue-500'
                  }`}
                  style={{ width: `${coverage.coveragePct}%` }}
                />
              </div>
              {coverage.gapRanges.length > 0 && coverage.coveredDaysCount > 0 && (
                <div className="text-[10px] text-amber-800 font-semibold pt-0.5">
                  {isAr ? 'فترات بدون كشف:' : 'Uncovered gaps:'}{' '}
                  <span className="font-mono">
                    {coverage.gapRanges
                      .slice(0, 3)
                      .map((g) => (g.start === g.end ? g.start : `${g.start}..${g.end}`))
                      .join(', ')}
                    {coverage.gapRanges.length > 3 ? ' ...' : ''}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Calendar Grid */}
          {coverage && (
            <div className="space-y-1.5">
              <div className="grid grid-cols-7 gap-1 text-center">
                {(isAr ? WEEKDAYS_AR : WEEKDAYS_EN).map((dayLabel) => (
                  <div
                    key={dayLabel}
                    className="py-1 text-[10px] font-extrabold text-slate-500 uppercase"
                  >
                    {dayLabel}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: coverage.firstDayOfWeek }, (_, idx) => (
                  <div key={`pad-${idx}`} className="h-11 rounded-xl bg-transparent" />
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
                      title={
                        coverCount > 0
                          ? `${cell.dateStr} (${coverCount} ${isAr ? 'كشف' : 'stmt'})`
                          : `${cell.dateStr} (${isAr ? 'غير مغطى' : 'No statement'})`
                      }
                      className={`relative h-11 rounded-xl border text-xs font-extrabold flex flex-col items-center justify-center transition cursor-pointer ${cellClasses} ${
                        isSelected ? 'ring-2 ring-blue-600 ring-offset-1 shadow-xs z-10' : ''
                      } ${isToday && !isSelected ? 'ring-1 ring-slate-400' : ''}`}
                    >
                      <span className="tabular-nums leading-none">{cell.day}</span>
                      <div className="flex items-center gap-0.5 mt-1 h-2">
                        {coverCount > 1 && (
                          <span className="text-[9px] font-black px-1 rounded bg-indigo-600 text-white leading-tight">
                            {coverCount}×
                          </span>
                        )}
                        {hasEndpoint && (
                          <span
                            className="w-2 h-2 rounded-full bg-amber-500 ring-1 ring-white"
                            title={isAr ? 'تاريخ إقفال كشف حساب' : 'Statement Period End'}
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-[10px] font-bold text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-300 inline-block" />
                  <span>{isAr ? 'مغطى بكشف' : 'Covered'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-indigo-100 border border-indigo-300 inline-block" />
                  <span>{isAr ? 'أكثر من كشف (تداخل)' : 'Overlapping (2+)'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
                  <span>{isAr ? 'نهاية فترة / رصيد إقفال' : 'Period End Pin'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-slate-50 border border-dashed border-slate-300 inline-block" />
                  <span>{isAr ? 'يوم غير مغطى' : 'Uncovered Gap'}</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right/End Panel: Selected Date Inspection */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-3xl p-4 shadow-2xs space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <CalendarIcon className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-black text-slate-900">
                {isAr ? `تفاصيل يوم ${selectedDateStr}` : `Statements Covering ${selectedDateStr}`}
              </h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-slate-100 text-slate-700">
              {statementsForSelectedDay.length} {isAr ? 'كشف' : 'statement(s)'}
            </span>
          </div>

          {statementsForSelectedDay.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-3">
              <FileText className="h-8 w-8 text-slate-300 mx-auto" />
              <div className="space-y-1">
                <div className="text-xs font-extrabold text-slate-700">
                  {isAr
                    ? `لا يوجد كشف حساب PDF يغطي تاريخ ${selectedDateStr}`
                    : `No PDF bank statement covers ${selectedDateStr}`}
                </div>
                <p className="text-[11px] text-slate-500">
                  {isAr
                    ? 'يمكنك رفع كشف حساب يبدأ من هذا التاريخ أو يغطي هذا الشهر.'
                    : 'Upload a bank statement PDF starting on or covering this date.'}
                </p>
              </div>
              {canEditBankTx && (
                <button
                  type="button"
                  onClick={() => {
                    const [yy, mm] = selectedDateStr.split('-').map(Number);
                    const monthEnd =
                      yy && mm
                        ? new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10)
                        : selectedDateStr;
                    setUploadModalState({
                      isOpen: true,
                      editingStatement: null,
                      seedDates: { periodStart: selectedDateStr, periodEnd: monthEnd },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {isAr
                      ? `رفع كشف حساب يبدأ من ${selectedDateStr}`
                      : `Upload Statement from ${selectedDateStr}`}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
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
                    className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3"
                  >
                    {/* Period & File Title */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white font-mono text-[11px] font-bold">
                            {stmt.periodStart} → {stmt.periodEnd}
                          </span>
                          {stmt.periodEnd === selectedDateStr && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-extrabold">
                              {isAr ? 'تاريخ الإقفال' : 'Period End'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-700 mt-1.5 flex items-center gap-1.5 truncate">
                          <FileText className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                          <span className="truncate">{stmt.fileName || 'statement.pdf'}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            ({formatFileSize(stmt.fileSizeBytes)})
                          </span>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black border shrink-0 ${
                          isMatched
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : 'bg-amber-100 text-amber-900 border-amber-200'
                        }`}
                      >
                        {isMatched ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        )}
                        <span>
                          {isMatched
                            ? isAr
                              ? 'مطابق'
                              : 'Matched'
                            : isAr
                              ? `فرق ${variance > 0 ? `+${formatMoney(variance)}` : formatMoney(variance)}`
                              : `Diff ${variance > 0 ? `+${formatMoney(variance)}` : formatMoney(variance)}`}
                        </span>
                      </span>
                    </div>

                    {/* Balances Grid */}
                    <div className="grid grid-cols-2 gap-2 bg-white border border-slate-200 rounded-xl p-2.5">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block">
                          {isAr ? 'ختامي كشف البنك' : 'Statement Closing'}
                        </span>
                        <span className="text-sm font-black font-mono text-slate-900">
                          {formatMoney(stmt.statementClosingBalance)} {stmt.currency || 'EGP'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block">
                          {isAr
                            ? `رصيد النظام حتى ${stmt.periodEnd}`
                            : `ERP Book (as of ${stmt.periodEnd})`}
                        </span>
                        <span className="text-sm font-black font-mono text-indigo-700">
                          {formatMoney(asOf.erpAsOfBalance)} {stmt.currency || 'EGP'}
                        </span>
                      </div>
                    </div>

                    {stmt.notes && (
                      <div className="text-xs text-slate-700 bg-white border border-slate-200/80 rounded-xl px-3 py-2">
                        <span className="font-bold text-slate-500 me-1">
                          {isAr ? 'ملاحظات:' : 'Notes:'}
                        </span>
                        <span>{stmt.notes}</span>
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenPdf(stmt, false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer transition"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{isBusy ? (isAr ? 'جاري الفتح...' : 'Loading...') : isAr ? 'عرض PDF' : 'View PDF'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenPdf(stmt, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer transition"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{isAr ? 'تنزيل' : 'Download'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onInspectJournalAsOf({
                              accountId: activeAccount.id,
                              endDate: stmt.periodEnd,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] font-bold cursor-pointer transition"
                        >
                          <Scale className="h-3.5 w-3.5" />
                          <span>{isAr ? 'فحص السجل حتى الإقفال' : 'Journal ≤ Period End'}</span>
                          <ArrowRight className={`h-3 w-3 ${isAr ? 'rotate-180' : ''}`} />
                        </button>
                      </div>

                      {canEditBankTx && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setUploadModalState({
                                isOpen: true,
                                editingStatement: stmt,
                                seedDates: null,
                              })
                            }
                            aria-label={isAr ? 'تعديل' : 'Edit'}
                            className="p-1.5 rounded-lg bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-200 cursor-pointer transition"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>

                          {confirmDeleteId === stmt.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => handleConfirmDelete(stmt)}
                                className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-extrabold cursor-pointer"
                              >
                                {isDeleting ? '...' : isAr ? 'تأكيد الحذف' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId('')}
                                className="px-2 py-1 rounded-lg bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                              >
                                {isAr ? 'إلغاء' : 'Cancel'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(stmt.id)}
                              aria-label={isAr ? 'حذف' : 'Delete'}
                              className="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-200 cursor-pointer transition"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* All Uploaded Statements Index for Active Account */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-slate-600" />
            <h3 className="text-xs font-black text-slate-800">
              {isAr
                ? `جميع كشوف الحساب المحفوظة (${accountStatements.length})`
                : `All Archived Statements for Account (${accountStatements.length})`}
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            {isAr
              ? 'اضغط على أي صف للانتقال إليه في التقويم'
              : 'Click any row to focus its end date on the calendar'}
          </span>
        </div>

        {accountStatements.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            {isAr
              ? 'لم يتم رفع أي كشوف حساب لهذا الحساب بعد.'
              : 'No PDF statements uploaded for this account yet.'}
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
                  return (
                    <tr
                      key={stmt.id}
                      onClick={() => {
                        if (/^\d{4}-\d{2}-\d{2}$/.test(stmt.periodEnd)) {
                          const [yy, mm] = stmt.periodEnd.split('-').map(Number);
                          setViewYear(yy);
                          setViewMonth0(mm - 1);
                          setSelectedDateStr(stmt.periodEnd);
                        }
                      }}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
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
                      </td>
                      <td className="px-3.5 py-2.5 max-w-[200px] truncate text-slate-600">
                        {stmt.fileName || 'statement.pdf'}{' '}
                        <span className="text-[10px] text-slate-400">
                          ({formatFileSize(stmt.fileSizeBytes)})
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 max-w-[200px] truncate text-slate-500">
                        {stmt.notes || '—'}
                      </td>
                      <td
                        className="px-3.5 py-2.5 text-end whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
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
