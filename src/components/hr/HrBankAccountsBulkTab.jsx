import React, { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { httpsCallable } from 'firebase/functions';
import {
  ClipboardPaste,
  Save,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Search,
  Landmark,
  Users,
  Banknote,
  Sparkles,
} from 'lucide-react';
import { functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import CopyableCode from '../CopyableCode';
import HairlineEmptyState from '../HairlineEmptyState';
import SearchableSelect from '../SearchableSelect';
import {
  parsePastedBankRows,
  matchEmployeeByName,
  validateEmployeeBankEntry,
} from '../../utils/hrBankPrepHelpers';

export default function HrBankAccountsBulkTab({
  employees = [],
  canViewBankDetails = false,
  canEditBankDetails = false,
  currentUser = null,
}) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const { toast } = useNotification();

  // Paste importer state
  const [pasteText, setPasteText] = useState('');
  const [defaultBankName, setDefaultBankName] = useState('QNB');
  const [setPaymentMethodToBank, setSetPaymentMethodToBank] = useState(true);
  const [parsedRows, setParsedRows] = useState([]); // [{ id, accountHolderName, accountNumber, customerId, branch, linkedEmployeeIds: [], matchInfo }]
  const [savingImport, setSavingImport] = useState(false);

  // Directory table state
  const [dirSearch, setDirSearch] = useState('');
  const [dirFilter, setDirFilter] = useState('all'); // 'all' | 'configured' | 'missing'
  const [dirDrafts, setDirDrafts] = useState({}); // { [empId]: { bankName, branch, accountNumber, customerId, accountHolderName, paymentMethod } }
  const [savingDir, setSavingDir] = useState(false);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e && e.id && e.status !== 'inactive' && e.isActive !== false),
    [employees]
  );

  const employeeById = useMemo(() => {
    const m = new Map();
    employees.forEach((e) => {
      if (e?.id) m.set(String(e.id), e);
    });
    return m;
  }, [employees]);

  const employeeOptions = useMemo(
    () =>
      activeEmployees.map((e) => ({
        value: String(e.id),
        label: isAr ? (e.nameAr || e.nameEn || e.id) : (e.nameEn || e.nameAr || e.id),
        sublabel: e.employeeCode || e.id,
      })),
    [activeEmployees, isAr]
  );

  if (!canViewBankDetails) {
    return (
      <div className="p-6 text-center rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
        <ShieldAlert className="w-6 h-6 mx-auto text-amber-700" />
        <div className="text-xs font-black">
          {isAr ? 'بيانات الحسابات البنكية محمية' : 'Bank Account Details Protected'}
        </div>
        <div className="text-[11px]">
          {isAr
            ? 'يتطلب عرض هذه القائمة صلاحية employees.canViewBankDetails.'
            : 'Viewing this tab requires employees.canViewBankDetails permission.'}
        </div>
      </div>
    );
  }

  // ---- PASTE & PARSE ----
  const handleParseText = (rawInput = pasteText) => {
    const rows = parsePastedBankRows(rawInput);
    if (rows.length === 0) {
      toast.info(isAr ? 'لم يتم العثور على صفوف صالحة للصق.' : 'No rows detected to parse.');
      return;
    }
    const enriched = rows.map((r) => {
      const match = matchEmployeeByName(r.accountHolderName, activeEmployees);
      return {
        ...r,
        linkedEmployeeIds: match ? [match.employeeId] : [],
        matchInfo: match,
      };
    });
    setParsedRows(enriched);
    const matchedCount = enriched.filter((r) => r.linkedEmployeeIds.length > 0).length;
    toast.success(
      isAr
        ? `تم تحليل ${enriched.length} صف — مطابقة تلقائية لـ ${matchedCount}.`
        : `Parsed ${enriched.length} row(s) — auto-matched ${matchedCount}.`
    );
  };

  const handlePasteEvent = (e) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    if (text && text.includes('\t')) {
      setPasteText(text);
      setTimeout(() => handleParseText(text), 0);
    }
  };

  const updateParsedRow = (rowId, patch) => {
    setParsedRows((prev) =>
      prev.map((r) => (r.id === rowId ? { ...r, ...patch } : r))
    );
  };

  const addEmployeeToParsedRow = (rowId, empId) => {
    const id = String(empId || '').trim();
    if (!id) return;
    setParsedRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        if (r.linkedEmployeeIds.includes(id)) return r;
        return { ...r, linkedEmployeeIds: [...r.linkedEmployeeIds, id] };
      })
    );
  };

  const removeEmployeeFromParsedRow = (rowId, empId) => {
    setParsedRows((prev) =>
      prev.map((r) =>
        r.id === rowId
          ? { ...r, linkedEmployeeIds: r.linkedEmployeeIds.filter((id) => id !== empId) }
          : r
      )
    );
  };

  const removeParsedRow = (rowId) => {
    setParsedRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  // Validate parsed rows with at least one linked employee
  const importStats = useMemo(() => {
    const linkedRows = parsedRows.filter((r) => r.linkedEmployeeIds.length > 0);
    let invalidLinkedCount = 0;
    let totalEmployeesToUpdate = 0;

    linkedRows.forEach((r) => {
      const v = validateEmployeeBankEntry(r);
      if (!v.isValid) invalidLinkedCount += 1;
      totalEmployeesToUpdate += r.linkedEmployeeIds.length;
    });

    return {
      linkedRowCount: linkedRows.length,
      unlinkedRowCount: parsedRows.length - linkedRows.length,
      invalidLinkedCount,
      totalEmployeesToUpdate,
      canSave:
        canEditBankDetails &&
        linkedRows.length > 0 &&
        invalidLinkedCount === 0,
    };
  }, [parsedRows, canEditBankDetails]);

  const handleSaveImported = async () => {
    if (!importStats.canSave) return;
    const bankNameClean = String(defaultBankName || '').trim() || 'QNB';
    const updates = [];

    parsedRows.forEach((row) => {
      if (row.linkedEmployeeIds.length === 0) return;
      row.linkedEmployeeIds.forEach((empId) => {
        updates.push({
          employeeId: empId,
          bankName: bankNameClean,
          branch: String(row.branch || '').trim(),
          accountNumber: String(row.accountNumber || '').trim(),
          accountHolderName: String(row.accountHolderName || '').trim(),
          customerId: String(row.customerId || '').trim(),
          ...(setPaymentMethodToBank ? { paymentMethod: 'bank_transfer' } : {}),
        });
      });
    });

    setSavingImport(true);
    try {
      const fn = httpsCallable(functions, 'hrBatchUpdateEmployeeBankInfo');
      const res = await fn({
        updates,
        setPaymentMethodToBank,
        currentUser,
      });
      toast.success(
        isAr
          ? `تم تحديث الحسابات البنكية لـ ${res?.data?.count || updates.length} موظف.`
          : `Updated bank info for ${res?.data?.count || updates.length} employee(s).`
      );
      setParsedRows([]);
      setPasteText('');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ الحسابات البنكية.' : 'Failed to save bank info.'));
    } finally {
      setSavingImport(false);
    }
  };

  // ---- DIRECTORY TABLE (inline editable) ----
  const getEmpBankState = (emp) => {
    const bank = emp?.hrProfile?.bankAccount || {};
    const draft = dirDrafts[emp.id];
    if (draft) return draft;
    return {
      bankName: String(bank.bankName || ''),
      branch: String(bank.branch || ''),
      accountNumber: String(bank.accountNumber || ''),
      customerId: String(bank.customerId || ''),
      accountHolderName: String(bank.accountHolderName || ''),
      paymentMethod: emp?.hrProfile?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash',
    };
  };

  const patchDirDraft = (emp, patch) => {
    const current = getEmpBankState(emp);
    setDirDrafts((prev) => ({
      ...prev,
      [emp.id]: { ...current, ...patch },
    }));
  };

  const dirCounts = useMemo(() => {
    let configured = 0;
    let missing = 0;
    activeEmployees.forEach((emp) => {
      const b = emp?.hrProfile?.bankAccount || {};
      const ok = validateEmployeeBankEntry({
        accountHolderName: b.accountHolderName,
        accountNumber: b.accountNumber,
        customerId: b.customerId,
      }).isValid;
      if (ok) configured += 1;
      else missing += 1;
    });
    return { all: activeEmployees.length, configured, missing };
  }, [activeEmployees]);

  const filteredDirectory = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return activeEmployees.filter((emp) => {
      const b = emp?.hrProfile?.bankAccount || {};
      const isConfigured = validateEmployeeBankEntry({
        accountHolderName: b.accountHolderName,
        accountNumber: b.accountNumber,
        customerId: b.customerId,
      }).isValid;
      if (dirFilter === 'configured' && !isConfigured) return false;
      if (dirFilter === 'missing' && isConfigured) return false;
      if (!q) return true;
      return [
        emp.nameAr,
        emp.nameEn,
        emp.employeeCode,
        emp.id,
        b.accountNumber,
        b.customerId,
        b.accountHolderName,
        b.branch,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [activeEmployees, dirFilter, dirSearch]);

  const dirDirtyIds = Object.keys(dirDrafts);
  const dirInvalidIds = dirDirtyIds.filter((empId) => !validateEmployeeBankEntry(dirDrafts[empId]).isValid);
  const canSaveDir = canEditBankDetails && dirDirtyIds.length > 0 && dirInvalidIds.length === 0;

  const handleSaveDirectory = async () => {
    if (!canSaveDir) return;
    const updates = dirDirtyIds.map((empId) => {
      const d = dirDrafts[empId];
      return {
        employeeId: empId,
        bankName: String(d.bankName || '').trim() || defaultBankName || 'QNB',
        branch: String(d.branch || '').trim(),
        accountNumber: String(d.accountNumber || '').trim(),
        accountHolderName: String(d.accountHolderName || '').trim(),
        customerId: String(d.customerId || '').trim(),
        paymentMethod: d.paymentMethod,
      };
    });

    setSavingDir(true);
    try {
      const fn = httpsCallable(functions, 'hrBatchUpdateEmployeeBankInfo');
      const res = await fn({ updates, currentUser });
      toast.success(
        isAr
          ? `تم حفظ تعديلات ${res?.data?.count || updates.length} موظف.`
          : `Saved changes for ${res?.data?.count || updates.length} employee(s).`
      );
      setDirDrafts({});
    } catch (err) {
      toast.error(err?.message || (isAr ? 'فشل حفظ التعديلات.' : 'Failed to save changes.'));
    } finally {
      setSavingDir(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* SECTION 1: PASTE FROM SPREADSHEET */}
      <section className="space-y-3 border border-slate-200 rounded-2xl p-4 bg-white">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <ClipboardPaste className="w-4 h-4 text-slate-700" />
              <span>
                {isAr
                  ? '١. لصق جدول الحسابات البنكية من Excel / Sheets'
                  : '1. Paste Bank Accounts Table from Spreadsheet'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? 'ترتيب الأعمدة: Customer Name | Account # | Customer ID | Br Code — يمكنك ربط الصف الواحد بأكثر من موظف (للموظفين الخارجيين).'
                : 'Expected columns: Customer Name | Account # | Customer ID | Br Code — link a row to one or multiple employees (for shared accounts).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-bold text-slate-600">
                {isAr ? 'اسم البنك:' : 'Bank Name:'}
              </label>
              <input
                type="text"
                value={defaultBankName}
                onChange={(e) => setDefaultBankName(e.target.value)}
                placeholder="QNB"
                className="w-24 px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-700"
              />
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={setPaymentMethodToBank}
                onChange={(e) => setSetPaymentMethodToBank(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                {isAr
                  ? 'تحويل طريقة الصرف إلى "تحويل بنكي"'
                  : 'Also set Payment Method to Bank Transfer'}
              </span>
            </label>
          </div>
        </div>

        <textarea
          rows={4}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          onPaste={handlePasteEvent}
          disabled={!canEditBankDetails}
          placeholder={
            isAr
              ? 'الصق الصفوف هنا مباشرة من Excel أو Google Sheets...\nCustomer Name\tAccount #\tCustomer ID\tBr Code'
              : 'Paste rows directly from Excel or Google Sheets here...\nCustomer Name\tAccount #\tCustomer ID\tBr Code'
          }
          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-mono text-[11px] text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canEditBankDetails || !pasteText.trim()}
              onClick={() => handleParseText(pasteText)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isAr ? 'تحليل ومطابقة الصفوف' : 'Parse & Auto-Match'}</span>
            </button>
            {(pasteText || parsedRows.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setPasteText('');
                  setParsedRows([]);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 text-xs font-bold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isAr ? 'مسح' : 'Clear'}</span>
              </button>
            )}
          </div>

          {parsedRows.length > 0 && (
            <button
              type="button"
              disabled={!importStats.canSave || savingImport}
              onClick={handleSaveImported}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {savingImport
                  ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                  : isAr
                  ? `حفظ (${importStats.totalEmployeesToUpdate} موظف)`
                  : `Save (${importStats.totalEmployeesToUpdate} employee${importStats.totalEmployeesToUpdate === 1 ? '' : 's'})`}
              </span>
            </button>
          )}
        </div>

        {/* Parsed Preview & Link Table */}
        {parsedRows.length > 0 && (
          <div className="space-y-2">
            {importStats.invalidLinkedCount > 0 && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? `يوجد ${importStats.invalidLinkedCount} صف مرتبط به بيانات غير صالحة (Account # يجب أن يكون 11 أو 13 رقم، Customer ID يجب أن يكون 10 أرقام).`
                    : `${importStats.invalidLinkedCount} linked row(s) have invalid fields (Account # must be 11 or 13 digits, Customer ID must be 10 digits).`}
                </span>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-[11px]">
                <thead className="bg-[#1b3a6b] text-white font-bold">
                  <tr>
                    <th className="py-2 px-2.5 text-start min-w-[160px]">Customer Name</th>
                    <th className="py-2 px-2 text-start min-w-[125px]">Account #</th>
                    <th className="py-2 px-2 text-start min-w-[115px]">Customer ID</th>
                    <th className="py-2 px-2 text-start min-w-[80px]">Br Code</th>
                    <th className="py-2 px-2.5 text-start min-w-[260px]">
                      {isAr ? 'الموظفون المرتبطون' : 'Linked Employee(s)'}
                    </th>
                    <th className="py-2 px-2 text-start min-w-[110px]">
                      {isAr ? 'الحالة' : 'Status'}
                    </th>
                    <th className="py-2 px-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsedRows.map((row) => {
                    const validation = validateEmployeeBankEntry(row);
                    const hasLinked = row.linkedEmployeeIds.length > 0;
                    const availableOpts = employeeOptions.filter(
                      (o) => !row.linkedEmployeeIds.includes(o.value)
                    );
                    return (
                      <tr
                        key={row.id}
                        className={
                          hasLinked && !validation.isValid
                            ? 'bg-rose-50/70'
                            : hasLinked
                            ? 'hover:bg-slate-50/70'
                            : 'bg-amber-50/40'
                        }
                      >
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.accountHolderName}
                            onChange={(e) =>
                              updateParsedRow(row.id, { accountHolderName: e.target.value })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px]"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.accountNumber}
                            onChange={(e) =>
                              updateParsedRow(row.id, {
                                accountNumber: e.target.value.replace(/\s+/g, ''),
                              })
                            }
                            className={`w-full px-1.5 py-1 rounded border font-mono text-[11px] ${
                              validation.isValidAccountNo
                                ? 'border-slate-200 bg-white'
                                : 'border-rose-400 bg-rose-50 text-rose-900'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.customerId}
                            onChange={(e) =>
                              updateParsedRow(row.id, {
                                customerId: e.target.value.replace(/\s+/g, ''),
                              })
                            }
                            className={`w-full px-1.5 py-1 rounded border font-mono text-[11px] ${
                              validation.isValidEmployeeId
                                ? 'border-slate-200 bg-white'
                                : 'border-rose-400 bg-rose-50 text-rose-900'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.branch}
                            onChange={(e) => updateParsedRow(row.id, { branch: e.target.value })}
                            className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white font-mono text-[11px]"
                          />
                        </td>
                        <td className="py-1.5 px-2 space-y-1">
                          {row.linkedEmployeeIds.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {row.linkedEmployeeIds.map((empId) => {
                                const emp = employeeById.get(empId) || { id: empId };
                                return (
                                  <span
                                    key={empId}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold"
                                  >
                                    <span>
                                      {isAr
                                        ? emp.nameAr || emp.nameEn || empId
                                        : emp.nameEn || emp.nameAr || empId}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeEmployeeFromParsedRow(row.id, empId)}
                                      className="hover:text-rose-700 cursor-pointer"
                                    >
                                      <X className="w-2.5 h-2.5" />
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          <SearchableSelect
                            options={availableOpts}
                            value=""
                            onChange={(val) => addEmployeeToParsedRow(row.id, val)}
                            placeholder={
                              row.linkedEmployeeIds.length > 0
                                ? isAr ? '+ ربط موظف إضافي...' : '+ Link another employee...'
                                : isAr ? 'اختر الموظف...' : 'Link employee...'
                            }
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <div className="flex flex-col gap-0.5">
                            {!hasLinked ? (
                              <span className="text-amber-700 font-bold text-[10px]">
                                {isAr ? 'غير مرتبط' : 'Unlinked'}
                              </span>
                            ) : !validation.isValid ? (
                              <>
                                {!validation.isValidAccountNo && (
                                  <span className="text-rose-700 font-bold text-[10px]">
                                    {isAr ? 'حساب ≠ 11/13' : 'Acct ≠ 11/13'}
                                  </span>
                                )}
                                {!validation.isValidEmployeeId && (
                                  <span className="text-rose-700 font-bold text-[10px]">
                                    {isAr ? 'عميل ≠ 10' : 'ID ≠ 10'}
                                  </span>
                                )}
                                {!validation.isValidName && (
                                  <span className="text-rose-700 font-bold text-[10px]">
                                    {isAr ? 'الاسم مفقود' : 'No name'}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 font-bold text-[10px]">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>
                                  {row.matchInfo?.matchType === 'exact'
                                    ? isAr ? 'مطابق تماماً' : 'Exact'
                                    : isAr ? 'جاهز' : 'Ready'}
                                </span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => removeParsedRow(row.id)}
                            className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title={isAr ? 'حذف الصف' : 'Remove row'}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2: CURRENT EMPLOYEE BANK ACCOUNTS DIRECTORY */}
      <section className="space-y-3 border border-slate-200 rounded-2xl p-4 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-700" />
              <span>{isAr ? '٢. دليل الحسابات البنكية للموظفين' : '2. Employee Bank Accounts Directory'}</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? `إجمالي: ${dirCounts.all} · مكتمل: ${dirCounts.configured} · ناقص: ${dirCounts.missing}`
                : `Total: ${dirCounts.all} · Configured: ${dirCounts.configured} · Missing: ${dirCounts.missing}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={dirSearch}
                onChange={(e) => setDirSearch(e.target.value)}
                placeholder={isAr ? 'بحث بالاسم أو الحساب...' : 'Search name or account...'}
                className="ps-8 pe-3 py-1.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-1 focus:ring-slate-700 w-48"
              />
            </div>

            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
              {[
                { id: 'all', label: isAr ? `الكل (${dirCounts.all})` : `All (${dirCounts.all})` },
                { id: 'missing', label: isAr ? `ناقص (${dirCounts.missing})` : `Missing (${dirCounts.missing})` },
                { id: 'configured', label: isAr ? `مكتمل (${dirCounts.configured})` : `Configured (${dirCounts.configured})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDirFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    dirFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {dirDirtyIds.length > 0 && (
              <button
                type="button"
                disabled={!canSaveDir || savingDir}
                onClick={handleSaveDirectory}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingDir
                    ? isAr ? 'جارٍ الحفظ...' : 'Saving...'
                    : isAr ? `حفظ التعديلات (${dirDirtyIds.length})` : `Save Changes (${dirDirtyIds.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {dirInvalidIds.length > 0 && (
          <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isAr
                ? `يوجد ${dirInvalidIds.length} موظف به بيانات معدلة غير صالحة (Account # 11/13 رقم، Customer ID 10 أرقام، الاسم مطلوب).`
                : `${dirInvalidIds.length} edited row(s) fail validation (Account # 11/13 digits, Customer ID 10 digits, Name required).`}
            </span>
          </div>
        )}

        {filteredDirectory.length === 0 ? (
          <HairlineEmptyState
            isAr={isAr}
            title={isAr ? 'لا يوجد موظفون مطابقون للبحث' : 'No employees match the current filter'}
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2.5 text-start min-w-[160px] sticky start-0 bg-slate-50 border-e border-slate-200">
                    {isAr ? 'الموظف' : 'Employee'}
                  </th>
                  <th className="py-2 px-2 text-start min-w-[85px]">{isAr ? 'البنك' : 'Bank'}</th>
                  <th className="py-2 px-2 text-start min-w-[80px]">Br Code</th>
                  <th className="py-2 px-2 text-start min-w-[130px]">Account #</th>
                  <th className="py-2 px-2 text-start min-w-[115px]">Customer ID</th>
                  <th className="py-2 px-2 text-start min-w-[155px]">Customer Name</th>
                  <th className="py-2 px-2 text-center min-w-[115px]">{isAr ? 'الصرف' : 'Method'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDirectory.map((emp) => {
                  const st = getEmpBankState(emp);
                  const isDirty = Object.prototype.hasOwnProperty.call(dirDrafts, emp.id);
                  const v = validateEmployeeBankEntry(st);
                  return (
                    <tr
                      key={emp.id}
                      className={`group ${
                        isDirty && !v.isValid
                          ? 'bg-rose-50/70'
                          : isDirty
                          ? 'bg-amber-50/40'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-1.5 px-2.5 sticky start-0 bg-white group-hover:bg-slate-50 border-e border-slate-200">
                        <div className="font-bold text-slate-900 truncate max-w-[145px]">
                          {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                        </div>
                        <CopyableCode code={emp.employeeCode || emp.id} />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          disabled={!canEditBankDetails}
                          value={st.bankName}
                          onChange={(e) => patchDirDraft(emp, { bankName: e.target.value })}
                          placeholder="QNB"
                          className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white text-[11px] disabled:opacity-60"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          disabled={!canEditBankDetails}
                          value={st.branch}
                          onChange={(e) => patchDirDraft(emp, { branch: e.target.value })}
                          className="w-full px-1.5 py-1 rounded border border-slate-200 bg-white font-mono text-[11px] disabled:opacity-60"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          disabled={!canEditBankDetails}
                          value={st.accountNumber}
                          onChange={(e) =>
                            patchDirDraft(emp, {
                              accountNumber: e.target.value.replace(/\s+/g, ''),
                            })
                          }
                          className={`w-full px-1.5 py-1 rounded border font-mono text-[11px] disabled:opacity-60 ${
                            isDirty && !v.isValidAccountNo
                              ? 'border-rose-400 bg-rose-50'
                              : 'border-slate-200 bg-white'
                          }`}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          disabled={!canEditBankDetails}
                          value={st.customerId}
                          onChange={(e) =>
                            patchDirDraft(emp, {
                              customerId: e.target.value.replace(/\s+/g, ''),
                            })
                          }
                          className={`w-full px-1.5 py-1 rounded border font-mono text-[11px] disabled:opacity-60 ${
                            isDirty && !v.isValidEmployeeId
                              ? 'border-rose-400 bg-rose-50'
                              : 'border-slate-200 bg-white'
                          }`}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          disabled={!canEditBankDetails}
                          value={st.accountHolderName}
                          onChange={(e) =>
                            patchDirDraft(emp, { accountHolderName: e.target.value })
                          }
                          className={`w-full px-1.5 py-1 rounded border text-[11px] disabled:opacity-60 ${
                            isDirty && !v.isValidName
                              ? 'border-rose-400 bg-rose-50'
                              : 'border-slate-200 bg-white'
                          }`}
                        />
                      </td>
                      <td className="py-1 px-1.5 text-center">
                        <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-[10px] font-bold">
                          <button
                            type="button"
                            disabled={!canEditBankDetails}
                            onClick={() => patchDirDraft(emp, { paymentMethod: 'cash' })}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 cursor-pointer disabled:opacity-60 ${
                              st.paymentMethod === 'cash'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-white text-slate-500'
                            }`}
                          >
                            <Banknote className="w-2.5 h-2.5" />
                            <span>{isAr ? 'نقدي' : 'Cash'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!canEditBankDetails}
                            onClick={() => patchDirDraft(emp, { paymentMethod: 'bank_transfer' })}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 cursor-pointer disabled:opacity-60 ${
                              st.paymentMethod === 'bank_transfer'
                                ? 'bg-indigo-600 text-white'
                                : 'bg-white text-slate-500'
                            }`}
                          >
                            <Landmark className="w-2.5 h-2.5" />
                            <span>{isAr ? 'بنك' : 'Bank'}</span>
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
      </section>
    </div>
  );
}
