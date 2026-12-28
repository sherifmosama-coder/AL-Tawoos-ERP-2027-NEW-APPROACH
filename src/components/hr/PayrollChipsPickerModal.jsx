import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Banknote,
  Landmark,
  Search,
  AlertTriangle,
  Check,
  Layers,
  Link2,
  Users,
  FileStack,
  ReceiptText,
} from 'lucide-react';
import { db, functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import ResponsiveModal from '../ResponsiveModal';
import { HR_EXPENSE_BUCKETS_MAP } from '../../utils/hrPayrollHelpers';
import { getTodayIsoDate } from '../../utils/hrHelpers';
import { getAccountDisplayName } from '../../utils/bankEngine';

const EMPTY_LIST = [];

function fmtMoney(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function PayrollChipsPickerModal({
  isOpen,
  onClose,
  mode = 'disburse', // 'disburse' | 'link_existing'
  initialChannel = 'cash', // 'cash' | 'bank'
  initialSafeId = '',
  initialBankAccountId = '',
  initialRunId = '',
  initialMonthKey = '',
  lockChannel = false,
  lockSource = false,
  cashSafes = EMPTY_LIST,
  bankAccounts = EMPTY_LIST,
  onSuccess,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast } = useNotification();

  const hasPropSafes = Array.isArray(cashSafes) && cashSafes.length > 0;
  const hasPropBanks = Array.isArray(bankAccounts) && bankAccounts.length > 0;

  const [chips, setChips] = useState([]);
  const [fetchedSafes, setFetchedSafes] = useState([]);
  const [fetchedBanks, setFetchedBanks] = useState([]);
  const safesList = hasPropSafes ? cashSafes : fetchedSafes;
  const banksList = hasPropBanks ? bankAccounts : fetchedBanks;
  const [standaloneVouchers, setStandaloneVouchers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [channel, setChannel] = useState(initialChannel === 'bank' ? 'bank' : 'cash');
  const [safeId, setSafeId] = useState(initialSafeId || '');
  const [bankAccountId, setBankAccountId] = useState(initialBankAccountId || '');
  const [selectedVoucherId, setSelectedVoucherId] = useState('');
  const [voucherMode, setVoucherMode] = useState('combined'); // 'combined' | 'per_employee'
  const [paymentDate, setPaymentDate] = useState(() => getTodayIsoDate());
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');

  const [groupBy, setGroupBy] = useState('department'); // 'none' | 'department' | 'expenseBucket' | 'collar' | 'defaultChannel'
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState(initialMonthKey || 'all');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [overrideConfirmed, setOverrideConfirmed] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setChannel(initialChannel === 'bank' ? 'bank' : 'cash');
    setSafeId(initialSafeId || '');
    setBankAccountId(initialBankAccountId || '');
    setMonthFilter(initialMonthKey || 'all');
    setSelectedIds(new Set());
    setSelectedVoucherId('');
    setOverrideConfirmed(false);
    setVoucherMode('combined');
    setReferenceNumber('');
    setNotes('');
    setPaymentDate(getTodayIsoDate());
  }, [isOpen, initialChannel, initialSafeId, initialBankAccountId, initialMonthKey]);

  useEffect(() => {
    if (!isOpen) return undefined;
    setLoading(true);
    const unsubChips = onSnapshot(
      query(collection(db, 'hr_payroll_chips'), where('status', '==', 'open')),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((c) => (!initialRunId ? true : c.runId === initialRunId));
        setChips(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsubChips();
  }, [isOpen, initialRunId]);

  useEffect(() => {
    if (!isOpen || hasPropSafes) return undefined;
    const u = onSnapshot(collection(db, 'cash_safes'), (s) => {
      setFetchedSafes(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    return () => u();
  }, [isOpen, hasPropSafes]);

  useEffect(() => {
    if (!isOpen || hasPropBanks) return undefined;
    const u = onSnapshot(collection(db, 'corporate_banks'), (s) => {
      setFetchedBanks(s.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })));
    }, () => {});
    return () => u();
  }, [isOpen, hasPropBanks]);

  // Load unlinked standalone Accrued Wages (2020301) vouchers for late linking
  useEffect(() => {
    if (!isOpen || mode !== 'link_existing') return undefined;
    const colName = channel === 'cash' ? 'cash_transactions' : 'bank_transactions';
    const u = onSnapshot(
      query(collection(db, colName), where('glAccountCode', '==', '2020301')),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((v) => !v.payrollRunId && (!Array.isArray(v.linkedPayrollChipIds) || v.linkedPayrollChipIds.length === 0))
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        setStandaloneVouchers(list);
      },
      () => setStandaloneVouchers([])
    );
    return () => u();
  }, [isOpen, mode, channel]);

  useEffect(() => {
    if (channel === 'cash' && !safeId && safesList.length > 0) {
      setSafeId(safesList[0].id);
    }
    if (channel === 'bank' && !bankAccountId && banksList.length > 0) {
      setBankAccountId(banksList[0].id);
    }
  }, [channel, safeId, bankAccountId, safesList, banksList]);

  const monthOptions = useMemo(() => {
    const s = new Set(chips.map((c) => c.monthKey).filter(Boolean));
    return Array.from(s).sort().reverse();
  }, [chips]);

  const filteredChips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chips.filter((c) => {
      if (monthFilter !== 'all' && c.monthKey !== monthFilter) return false;
      if (!q) return true;
      return [
        c.employeeNameAr,
        c.employeeNameEn,
        c.employeeCode,
        c.departmentNameAr,
        c.departmentNameEn,
        c.runId,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [chips, monthFilter, search]);

  const groupedChips = useMemo(() => {
    if (groupBy === 'none') {
      return [
        {
          key: 'all',
          label: isAr ? 'جميع شرائح الرواتب المفتوحة' : 'All Open Payroll Chips',
          items: filteredChips,
        },
      ];
    }
    const map = new Map();
    filteredChips.forEach((c) => {
      let key = 'other';
      let label = isAr ? 'أخرى' : 'Other';
      if (groupBy === 'department') {
        key = c.departmentId || 'unassigned';
        label = isAr ? (c.departmentNameAr || 'غير محدد') : (c.departmentNameEn || 'Unassigned');
      } else if (groupBy === 'expenseBucket') {
        key = c.expenseBucket || 'cogs_labor';
        const b = HR_EXPENSE_BUCKETS_MAP[key];
        label = b
          ? `${isAr ? b.labelAr : b.labelEn} (${b.defaultGlCode || ''})`
          : key;
      } else if (groupBy === 'collar') {
        key = c.collar === 'basic' ? 'basic' : 'pro';
        label =
          key === 'basic'
            ? (isAr ? 'عمال إنتاج (Basic / WOR)' : 'Blue Collar (Basic / WOR)')
            : (isAr ? 'موظفون إداريون (Pro / EMP)' : 'White Collar (Pro / EMP)');
      } else if (groupBy === 'defaultChannel') {
        key = c.defaultChannel === 'bank' ? 'bank' : 'cash';
        label =
          key === 'bank'
            ? (isAr ? 'قناة افتراضية: بنك' : 'Default Channel: Bank')
            : (isAr ? 'قناة افتراضية: خزينة نقدية' : 'Default Channel: Cash Safe');
      }
      if (!map.has(key)) map.set(key, { key, label, items: [] });
      map.get(key).items.push(c);
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [filteredChips, groupBy, isAr]);

  const selectedChips = useMemo(
    () => chips.filter((c) => selectedIds.has(c.id)),
    [chips, selectedIds]
  );

  const selectedTotal = useMemo(
    () => selectedChips.reduce((s, c) => s + Number(c.netPay || 0), 0),
    [selectedChips]
  );

  const mismatchedChips = useMemo(
    () => selectedChips.filter((c) => String(c.defaultChannel || 'cash') !== channel),
    [selectedChips, channel]
  );

  const selectedVoucher = useMemo(
    () => standaloneVouchers.find((v) => v.id === selectedVoucherId) || null,
    [standaloneVouchers, selectedVoucherId]
  );

  const linkAmountDiff = selectedVoucher
    ? Math.abs(Number(selectedVoucher.amount || 0) - selectedTotal)
    : 0;

  const toggleChip = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroup = (items) => {
    const ids = items.map((i) => i.id);
    const allSelected = ids.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => {
        if (allSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    const ids = filteredChips.map((c) => c.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => {
        if (allSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  };

  const handleSubmit = async () => {
    if (selectedChips.length === 0) {
      toast.error(isAr ? 'اختر شريحة موظف واحدة على الأقل.' : 'Select at least one employee chip.');
      return;
    }

    if (mode === 'link_existing') {
      if (!selectedVoucher) {
        toast.error(isAr ? 'اختر سند الصرف المراد ربطه.' : 'Select a voucher to link.');
        return;
      }
      if (linkAmountDiff > 0.05) {
        toast.error(
          isAr
            ? 'إجمالي الشرائح المختارة لا يطابق قيمة السند.'
            : 'Selected chips total does not match the voucher amount.'
        );
        return;
      }
      setBusy(true);
      try {
        const fn = httpsCallable(functions, 'hrLinkVoucherToPayrollChips');
        const res = await fn({
          channel,
          voucherId: selectedVoucher.id,
          chipIds: selectedChips.map((c) => c.id),
        });
        toast.success(
          isAr
            ? `تم ربط السند ${selectedVoucher.id} بعدد ${selectedChips.length} شريحة بنجاح.`
            : `Linked ${selectedVoucher.id} to ${selectedChips.length} payroll chip(s).`
        );
        if (onSuccess) onSuccess(res.data);
        onClose();
      } catch (err) {
        toast.error(err?.message || (isAr ? 'فشل الربط.' : 'Link failed.'));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (channel === 'cash' && !safeId) {
      toast.error(isAr ? 'اختر الخزينة.' : 'Select a cash safe.');
      return;
    }
    if (channel === 'bank' && !bankAccountId) {
      toast.error(isAr ? 'اختر الحساب البنكي.' : 'Select a bank account.');
      return;
    }
    if (mismatchedChips.length > 0 && !overrideConfirmed) {
      toast.error(
        isAr
          ? 'يرجى تأكيد الموافقة على تغيير قناة الصرف الافتراضية.'
          : 'Please confirm overriding the default payment channel.'
      );
      return;
    }

    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrDisbursePayrollChips');
      const res = await fn({
        channel,
        safeId: channel === 'cash' ? safeId : '',
        bankAccountId: channel === 'bank' ? bankAccountId : '',
        chipIds: selectedChips.map((c) => c.id),
        mode: voucherMode,
        paymentDate,
        referenceNumber,
        notes,
        overrideConfirmed: mismatchedChips.length > 0 ? overrideConfirmed : false,
      });
      toast.success(
        isAr
          ? `تم صرف ${selectedChips.length} شريحة بإجمالي ${fmtMoney(selectedTotal)} ج.م (حساب 2020301).`
          : `Disbursed ${selectedChips.length} chip(s) totaling ${fmtMoney(selectedTotal)} EGP (GL 2020301).`
      );
      if (onSuccess) onSuccess(res.data);
      onClose();
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذّر صرف الشرائح.' : 'Failed to disburse payroll chips.'));
    } finally {
      setBusy(false);
    }
  };

  const handleBackfillChips = async () => {
    setBusy(true);
    try {
      const fn = httpsCallable(functions, 'hrBackfillPayrollChips');
      const res = await fn({ runId: initialRunId || '' });
      const created = Number(res?.data?.createdCount || 0);
      if (created > 0) {
        toast.success(
          isAr
            ? `تم إنشاء ${created} شريحة من مسيرات الرواتب المعتمدة.`
            : `Generated ${created} chip(s) from approved payroll runs.`
        );
      } else {
        toast.info(
          isAr
            ? 'لا توجد شرائح مفقودة في المسيرات المعتمدة.'
            : 'No missing chips found in approved payroll runs.'
        );
      }
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذّر مزامنة الشرائح.' : 'Failed to sync chips.'));
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ResponsiveModal
      isOpen={isOpen}
      onClose={onClose}
      title={
        mode === 'link_existing'
          ? (isAr ? 'ربط سند أجور مستحقة (2020301) بشرائح الرواتب' : 'Link Existing 2020301 Voucher to Payroll Chips')
          : (isAr ? 'صرف شرائح الرواتب المعتمدة (GL 2020301)' : 'Disburse Approved Payroll Chips (GL 2020301)')
      }
      maxWidthClass="sm:max-w-4xl"
      isAr={isAr}
    >
      <div className="space-y-4">
        {/* Channel & Source Header */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3">
          <div>
            <div className="text-[11px] font-bold text-slate-600 mb-1.5">
              {isAr ? 'قناة الصرف' : 'Disbursement Channel'}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={lockChannel}
                onClick={() => {
                  setChannel('cash');
                  setOverrideConfirmed(false);
                  setSelectedVoucherId('');
                }}
                className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition ${
                  channel === 'cash'
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                } ${lockChannel ? 'opacity-70 cursor-not-allowed' : ''}`}
              >
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                    channel === 'cash' ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'
                  }`}
                >
                  {channel === 'cash' && <Check className="w-2.5 h-2.5" />}
                </span>
                <Banknote className="w-3.5 h-3.5" />
                {isAr ? 'خزينة نقدية' : 'Cash Safe'}
              </button>
              <button
                type="button"
                disabled={lockChannel}
                onClick={() => {
                  setChannel('bank');
                  setOverrideConfirmed(false);
                  setSelectedVoucherId('');
                }}
                className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition ${
                  channel === 'bank'
                    ? 'bg-indigo-50 border-indigo-500 text-indigo-800 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                } ${lockChannel ? 'opacity-70 cursor-not-allowed' : ''}`}
              >
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                    channel === 'bank' ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300'
                  }`}
                >
                  {channel === 'bank' && <Check className="w-2.5 h-2.5" />}
                </span>
                <Landmark className="w-3.5 h-3.5" />
                {isAr ? 'حساب بنكي' : 'Bank Account'}
              </button>
            </div>
          </div>

          {mode === 'disburse' ? (
            <div>
              <div className="text-[11px] font-bold text-slate-600 mb-1.5">
                {channel === 'cash'
                  ? (isAr ? 'الخزينة' : 'Cash Safe')
                  : (isAr ? 'الحساب البنكي' : 'Bank Account')}
              </div>
              {channel === 'cash' ? (
                <select
                  value={safeId}
                  disabled={lockSource}
                  onChange={(e) => setSafeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800"
                >
                  <option value="">{isAr ? '— اختر الخزينة —' : '— Select Safe —'}</option>
                  {safesList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {isAr ? (s.nameAr || s.name || s.id) : (s.nameEn || s.name || s.id)} ({fmtMoney(s.currentBalance ?? s.balance ?? 0)})
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={bankAccountId}
                  disabled={lockSource}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800"
                >
                  <option value="">{isAr ? '— اختر الحساب البنكي —' : '— Select Bank Account —'}</option>
                  {banksList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {getAccountDisplayName(b, isAr)} ({fmtMoney(b.currentBalance ?? b.balance ?? 0)})
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <div>
              <div className="text-[11px] font-bold text-slate-600 mb-1.5">
                {isAr ? 'السند غير المربوط (حساب 2020301)' : 'Unlinked 2020301 Voucher'}
              </div>
              <select
                value={selectedVoucherId}
                onChange={(e) => setSelectedVoucherId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800"
              >
                <option value="">
                  {standaloneVouchers.length === 0
                    ? (isAr ? 'لا توجد سندات غير مربوطة' : 'No unlinked vouchers found')
                    : (isAr ? '— اختر السند —' : '— Select Voucher —')}
                </option>
                {standaloneVouchers.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} — {v.date} — {fmtMoney(v.amount)} EGP
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Disbursement Metadata & Mode Toggle */}
        {mode === 'disburse' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ الصرف' : 'Payment Date'}
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'رقم المرجع (اختياري)' : 'Reference (optional)'}
              </label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder={isAr ? 'مرجع التحويل / الإيصال' : 'Transfer / receipt ref'}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'طريقة إنشاء السندات' : 'Voucher Creation Mode'}
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setVoucherMode('combined')}
                  className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl border text-[11px] font-bold transition ${
                    voucherMode === 'combined'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <ReceiptText className="w-3.5 h-3.5" />
                  {isAr ? 'سند مجمّع' : 'Combined'}
                </button>
                <button
                  type="button"
                  onClick={() => setVoucherMode('per_employee')}
                  className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl border text-[11px] font-bold transition ${
                    voucherMode === 'per_employee'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <FileStack className="w-3.5 h-3.5" />
                  {isAr ? 'سند لكل موظف' : 'Per Employee'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Group By & Search Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isAr ? 'بحث بالاسم أو الكود أو القسم...' : 'Search name, code, department...'}
              className="w-full ps-8 pe-3 py-1.5 rounded-xl border border-slate-200 text-xs"
            />
          </div>
          {!initialRunId && monthOptions.length > 0 && (
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 bg-white"
            >
              <option value="all">{isAr ? 'كل الشهور' : 'All Months'}</option>
              {monthOptions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-0.5">
            <Layers className="w-3.5 h-3.5 text-slate-500 ms-1.5" />
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value)}
              className="px-2 py-1 rounded-lg bg-transparent text-xs font-bold text-slate-700 focus:outline-none"
            >
              <option value="department">{isAr ? 'تجميع: القسم' : 'Group: Department'}</option>
              <option value="expenseBucket">{isAr ? 'تجميع: الحساب / التكلفة' : 'Group: GL Bucket'}</option>
              <option value="collar">{isAr ? 'تجميع: الفئة' : 'Group: Category'}</option>
              <option value="defaultChannel">{isAr ? 'تجميع: قناة الصرف' : 'Group: Channel'}</option>
              <option value="none">{isAr ? 'بدون تجميع' : 'No Grouping'}</option>
            </select>
          </div>
          <button
            type="button"
            onClick={handleSelectAllFiltered}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
          >
            {isAr ? 'تحديد الكل' : 'Toggle All'}
          </button>
        </div>

        {/* Grouped Chips List */}
        <div className="border border-slate-200 rounded-2xl max-h-[340px] overflow-y-auto divide-y divide-slate-100 bg-white">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {isAr ? 'جارٍ تحميل الشرائح المفتوحة...' : 'Loading open payroll chips...'}
            </div>
          ) : filteredChips.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2.5">
              <div>
                {isAr ? 'لا توجد شرائح رواتب مفتوحة متاحة للصرف.' : 'No open payroll chips available.'}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleBackfillChips}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                {isAr ? 'مزامنة الشرائح من المسيرات المعتمدة' : 'Sync Chips from Approved Runs'}
              </button>
            </div>
          ) : (
            groupedChips.map((grp) => {
              const groupTotal = grp.items.reduce((s, c) => s + Number(c.netPay || 0), 0);
              const allChecked = grp.items.length > 0 && grp.items.every((c) => selectedIds.has(c.id));
              return (
                <div key={grp.key}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(grp.items)}
                    className="w-full flex items-center justify-between px-3 py-2 bg-slate-50 hover:bg-slate-100 text-start transition"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                          allChecked ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300'
                        }`}
                      >
                        {allChecked && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span className="text-xs font-bold text-slate-800">{grp.label}</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold">
                        {grp.items.length}
                      </span>
                    </div>
                    <span className="text-xs font-bold text-slate-700 tabular-nums">
                      {fmtMoney(groupTotal)} EGP
                    </span>
                  </button>
                  <div className="p-2 flex flex-wrap gap-2">
                    {grp.items.map((chip) => {
                      const active = selectedIds.has(chip.id);
                      const isChipBank = chip.defaultChannel === 'bank';
                      const mismatch = chip.defaultChannel !== channel;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => toggleChip(chip.id)}
                          className={`flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs transition ${
                            active
                              ? 'bg-blue-50 border-blue-500 text-blue-900 shadow-sm'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-full flex items-center justify-center border shrink-0 ${
                              active ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {active && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span className="font-bold whitespace-nowrap">
                            {isAr ? chip.employeeNameAr : chip.employeeNameEn}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {chip.employeeCode}
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                              isChipBank
                                ? 'bg-indigo-100 text-indigo-700'
                                : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {isChipBank ? <Landmark className="w-2.5 h-2.5" /> : <Banknote className="w-2.5 h-2.5" />}
                            {isChipBank ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'نقدي' : 'Cash')}
                          </span>
                          {mismatch && (
                            <AlertTriangle
                              className="w-3 h-3 text-amber-500 shrink-0"
                              title={isAr ? 'تختلف عن قناة الصرف الحالية' : 'Differs from selected channel'}
                            />
                          )}
                          <span className="font-bold tabular-nums text-slate-900">
                            {fmtMoney(chip.netPay)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Channel Override Warning */}
        {mode === 'disburse' && mismatchedChips.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1 text-xs text-amber-900 space-y-1.5">
              <div className="font-bold">
                {isAr
                  ? `تنبيه: ${mismatchedChips.length} شريحة مختارة لها قناة صرف افتراضية مختلفة عن (${channel === 'cash' ? 'الخزينة النقدية' : 'البنك'}).`
                  : `Warning: ${mismatchedChips.length} selected chip(s) have a different default channel than ${channel}.`}
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={overrideConfirmed}
                  onChange={(e) => setOverrideConfirmed(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                {isAr
                  ? 'أؤكد الصرف عبر هذه القناة كاستثناء.'
                  : 'I confirm overriding the default payment channel for these chips.'}
              </label>
            </div>
          </div>
        )}

        {/* Late Link Amount Match Indicator */}
        {mode === 'link_existing' && selectedVoucher && (
          <div
            className={`rounded-2xl p-3 border text-xs flex items-center justify-between ${
              linkAmountDiff <= 0.05
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span className="font-bold">
              {isAr ? 'قيمة السند:' : 'Voucher Amount:'} {fmtMoney(selectedVoucher.amount)} EGP
            </span>
            <span className="font-bold">
              {linkAmountDiff <= 0.05
                ? (isAr ? 'مطابق ✓' : 'Matched ✓')
                : `${isAr ? 'فرق:' : 'Diff:'} ${fmtMoney(linkAmountDiff)} EGP`}
            </span>
          </div>
        )}

        {/* Notes */}
        {mode === 'disburse' && (
          <div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isAr ? 'ملاحظات القيد والسند (اختياري)...' : 'Voucher / JE notes (optional)...'}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
        )}

        {/* Summary & Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
              <Users className="w-3.5 h-3.5 text-blue-600" />
              {selectedChips.length} {isAr ? 'شريحة محددة' : 'selected'}
            </span>
            <span className="text-sm font-black text-slate-900 tabular-nums">
              {fmtMoney(selectedTotal)} EGP
            </span>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-mono">
              Dr 2020301
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={
                busy ||
                selectedChips.length === 0 ||
                (mode === 'disburse' && mismatchedChips.length > 0 && !overrideConfirmed) ||
                (mode === 'link_existing' && (!selectedVoucher || linkAmountDiff > 0.05))
              }
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
            >
              {mode === 'link_existing' ? <Link2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
              {busy
                ? (isAr ? 'جارٍ التنفيذ...' : 'Processing...')
                : mode === 'link_existing'
                ? (isAr ? 'ربط الشرائح بالسند' : 'Link Chips to Voucher')
                : (isAr
                    ? (voucherMode === 'per_employee' ? `صرف (${selectedChips.length} سندات)` : 'صرف (سند مجمّع)')
                    : (voucherMode === 'per_employee' ? `Disburse (${selectedChips.length} vouchers)` : 'Disburse (Combined)'))}
            </button>
          </div>
        </div>
      </div>
    </ResponsiveModal>
  );
}
