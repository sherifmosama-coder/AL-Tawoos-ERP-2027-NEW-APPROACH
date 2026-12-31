import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  UserPlus,
  GitMerge,
  SkipForward,
  Search,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../firebase';
import { useNotification } from '../../context/NotificationContext';
import { exportSheetsToXlsx, readXlsxBufferToRows } from '../../utils/excelWorkbook';
import HairlineEmptyState from '../HairlineEmptyState';
import PeacockLoader from '../PeacockLoader';
import CopyableCode from '../CopyableCode';
import {
  EMPLOYEE_BULK_COLUMNS,
  FIELD_GROUP_LABELS,
  buildBlankEmployeeTemplateSheets,
  buildExportEmployeesSheets,
  analyzeEmployeeImportRows,
  buildRowFieldDiff,
  buildCommitPayloadForRow,
} from '../../utils/hrEmployeeBulkImportHelpers';

const MATCH_BADGE_META = {
  new: {
    ar: 'موظف جديد',
    en: 'New Employee',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  exact_national_id: {
    ar: 'تطابق رقم قومي',
    en: 'Exact National ID',
    cls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  exact_name: {
    ar: 'تطابق اسم',
    en: 'Exact Name Match',
    cls: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  fuzzy_name: {
    ar: 'تشابه محتمل',
    en: 'Possible Duplicate',
    cls: 'bg-amber-50 text-amber-900 border-amber-300',
  },
};

export default function EmployeeBulkImportPage({
  employees = [],
  departments = [],
  currentUser = {},
  isAr = true,
  onBack,
  initialFile = null,
}) {
  const { toast, showAlert, showConfirm } = useNotification();
  const fileInputRef = useRef(null);

  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [rows, setRows] = useState([]);
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'conflicts' | 'fuzzy' | 'new' | 'errors'
  const [searchTerm, setSearchTerm] = useState('');
  const [lastResult, setLastResult] = useState(null);

  const deptById = useMemo(
    () => Object.fromEntries((departments || []).map((d) => [String(d.id), d])),
    [departments]
  );

  const formatCellDisplay = (key, val) => {
    const str = String(val ?? '').trim();
    if (!str) return isAr ? '(فارغ)' : '(empty)';
    if (key === 'departments') {
      return str
        .split(',')
        .map((id) => {
          const d = deptById[id.trim()];
          return d ? (isAr ? d.nameAr || d.nameEn : d.nameEn || d.nameAr) : id.trim();
        })
        .join('، ');
    }
    if (key === 'employeeCategory') {
      return str === 'pro'
        ? (isAr ? 'ياقة بيضاء (EMP)' : 'White Collar (EMP)')
        : (isAr ? 'ياقة زرقاء (WOR)' : 'Blue Collar (WOR)');
    }
    if (key === 'paymentMethod') {
      return str === 'bank_transfer'
        ? (isAr ? 'تحويل بنكي' : 'Bank Transfer')
        : (isAr ? 'نقدي' : 'Cash');
    }
    return str;
  };

  const handleDownloadBlankTemplate = async () => {
    try {
      await exportSheetsToXlsx({
        fileName: 'AlTawoos_Employees_Template.xlsx',
        sheets: buildBlankEmployeeTemplateSheets(departments),
      });
      toast.success(
        isAr ? 'تم تنزيل القالب الفارغ + ورقة المرجع والصيغ.' : 'Blank template + Reference sheet downloaded.'
      );
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر إنشاء ملف الإكسل.' : 'Failed to generate Excel template.'),
      });
    }
  };

  const handleExportCurrentEmployees = async () => {
    try {
      const activeList = (employees || []).filter((e) => !e.isRentalPlaceholder);
      await exportSheetsToXlsx({
        fileName: `AlTawoos_Employees_Export_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheets: buildExportEmployeesSheets({ employees: activeList, departments }),
      });
      toast.success(
        isAr
          ? `تم تصدير ${activeList.length} موظف + ورقة المرجع والصيغ.`
          : `Exported ${activeList.length} employee(s) + Reference sheet.`
      );
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر تصدير بيانات الموظفين.' : 'Failed to export employees.'),
      });
    }
  };

  const parseFile = async (file) => {
    if (!file) return;
    setParsing(true);
    setLastResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const rawRows = await readXlsxBufferToRows(buffer);
      const analyzed = analyzeEmployeeImportRows({
        rawRows,
        existingEmployees: employees,
        departments,
      });
      if (analyzed.length === 0) {
        showAlert({
          variant: 'warning',
          message: isAr
            ? 'لم يتم العثور على صفوف موظفين صالحة داخل الملف. تأكد من استخدام القالب الصحيح.'
            : 'No valid employee rows found in this file. Please use the provided template.',
        });
        setRows([]);
        setFileName('');
        return;
      }
      setFileName(file.name);
      setRows(analyzed);
      setFilterMode(
        analyzed.some((r) => r.matchType === 'fuzzy_name' || r.candidates.length > 0)
          ? 'all'
          : 'all'
      );
      toast.info(
        isAr
          ? `تم تحليل ${analyzed.length} صف — راجع التشابهات والتعارضات قبل الاعتماد.`
          : `Analyzed ${analyzed.length} row(s) — review matches & conflicts before importing.`
      );
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'تعذر قراءة ملف Excel.' : 'Failed to parse Excel file.'),
      });
    } finally {
      setParsing(false);
    }
  };

  React.useEffect(() => {
    if (initialFile) {
      parseFile(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  const setRowAction = (rowId, nextAction) => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, rowAction: nextAction } : r))
    );
  };

  const setRowCandidate = (rowId, nextEmpId) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowId !== rowId) return r;
        const cand = r.candidates.find((c) => c.employeeId === nextEmpId);
        if (!cand) return r;
        const diffs = buildRowFieldDiff(r.values, cand.existingFlat);
        const fieldChoices = {};
        for (const d of diffs) {
          fieldChoices[d.key] = d.isEmptyExisting ? 'uploaded' : 'existing';
        }
        return {
          ...r,
          selectedEmpId: nextEmpId,
          rowAction: 'merge',
          fieldChoices,
        };
      })
    );
  };

  const setFieldChoice = (rowId, fieldKey, choice) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? { ...r, fieldChoices: { ...r.fieldChoices, [fieldKey]: choice } }
          : r
      )
    );
  };

  const applyBulkFieldChoice = (mode) => {
    // mode: 'keep_existing' | 'use_uploaded' | 'fill_empty_only'
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowAction !== 'merge' || !r.selectedEmpId) return r;
        const cand = r.candidates.find((c) => c.employeeId === r.selectedEmpId);
        if (!cand) return r;
        const diffs = buildRowFieldDiff(r.values, cand.existingFlat);
        const nextChoices = {};
        for (const d of diffs) {
          if (mode === 'use_uploaded') nextChoices[d.key] = 'uploaded';
          else if (mode === 'keep_existing') nextChoices[d.key] = 'existing';
          else nextChoices[d.key] = d.isEmptyExisting ? 'uploaded' : 'existing';
        }
        return { ...r, fieldChoices: nextChoices };
      })
    );
    toast.info(
      mode === 'use_uploaded'
        ? (isAr ? 'تم اختيار القيم المرفوعة لجميع الحقول المتعارضة.' : 'Selected uploaded values for all conflicts.')
        : mode === 'keep_existing'
        ? (isAr ? 'تم الإبقاء على القيم الحالية لجميع الحقول المتعارضة.' : 'Kept existing values for all conflicts.')
        : (isAr ? 'سيتم ملء الحقول الفارغة فقط مع الإبقاء على البيانات الحالية.' : 'Will fill empty fields only and keep existing data.')
    );
  };

  // Live KPI stats
  const stats = useMemo(() => {
    let exactCount = 0;
    let fuzzyCount = 0;
    let newCount = 0;
    let errorCount = 0;
    let intraDupCount = 0;
    let conflictRowsCount = 0;
    let readyCount = 0;

    for (const r of rows) {
      if (r.matchType === 'exact_national_id' || r.matchType === 'exact_name') exactCount += 1;
      else if (r.matchType === 'fuzzy_name') fuzzyCount += 1;
      else newCount += 1;
      if (r.errors.length > 0) errorCount += 1;
      if (r.intraFileDupOf.length > 0) intraDupCount += 1;

      if (r.rowAction === 'merge' && r.selectedEmpId) {
        const cand = r.candidates.find((c) => c.employeeId === r.selectedEmpId);
        if (cand) {
          const diffs = buildRowFieldDiff(r.values, cand.existingFlat);
          if (diffs.some((d) => d.isConflict)) conflictRowsCount += 1;
        }
      }
      if (buildCommitPayloadForRow(r)) readyCount += 1;
    }
    return {
      total: rows.length,
      exactCount,
      fuzzyCount,
      newCount,
      errorCount,
      intraDupCount,
      conflictRowsCount,
      readyCount,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterMode === 'fuzzy' && r.matchType !== 'fuzzy_name') return false;
      if (filterMode === 'new' && r.matchType !== 'new') return false;
      if (filterMode === 'errors' && r.errors.length === 0 && r.intraFileDupOf.length === 0) return false;
      if (filterMode === 'conflicts') {
        const cand = r.candidates.find((c) => c.employeeId === r.selectedEmpId);
        const hasConf =
          cand && buildRowFieldDiff(r.values, cand.existingFlat).some((d) => d.isConflict);
        if (!hasConf) return false;
      }
      if (q) {
        const hay = `${r.values.nameAr} ${r.values.nameEn} ${r.values.nationalId} ${r.values.phone} ${r.values.jobTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, filterMode, searchTerm]);

  const handleCommit = async () => {
    const payloads = rows.map(buildCommitPayloadForRow).filter(Boolean);
    if (payloads.length === 0) {
      toast.warning(isAr ? 'لا توجد تغييرات أو صفوف جديدة للاعتماد.' : 'No changes or new rows to import.');
      return;
    }
    const createCount = payloads.filter((p) => p.action === 'create').length;
    const mergeCount = payloads.filter((p) => p.action === 'merge').length;

    const ok = await showConfirm({
      message: isAr
        ? `تأكيد استيراد ${payloads.length} صف؟ (${createCount} موظف جديد بأكواد تلقائية · ${mergeCount} تحديث مدمج)`
        : `Commit ${payloads.length} row(s)? (${createCount} new with auto codes · ${mergeCount} merged updates)`,
      variant: 'primary',
    });
    if (!ok) return;

    setCommitting(true);
    try {
      const fn = httpsCallable(functions, 'hrBulkImportEmployees');
      let totalCreated = 0;
      let totalUpdated = 0;
      for (let i = 0; i < payloads.length; i += 200) {
        const chunk = payloads.slice(i, i + 200);
        const res = await fn({ rows: chunk, currentUser });
        totalCreated += Number(res?.data?.createdCount || 0);
        totalUpdated += Number(res?.data?.updatedCount || 0);
      }
      setLastResult({ created: totalCreated, updated: totalUpdated, skipped: rows.length - payloads.length });
      toast.success(
        isAr
          ? `تم الاستيراد بنجاح: ${totalCreated} جديد · ${totalUpdated} محدّث.`
          : `Import complete: ${totalCreated} created · ${totalUpdated} updated.`
      );
      setRows([]);
      setFileName('');
    } catch (err) {
      showAlert({
        variant: 'error',
        message: err?.message || (isAr ? 'فشل تنفيذ الاستيراد الجماعي.' : 'Bulk import failed.'),
      });
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Sticky Top Action Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs sticky top-2 z-20">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-extrabold text-slate-700 cursor-pointer"
          >
            {isAr ? <ArrowRight className="w-3.5 h-3.5" /> : <ArrowLeft className="w-3.5 h-3.5" />}
            <span>{isAr ? 'رجوع للدليل' : 'Back'}</span>
          </button>
          <div>
            <h1 className="text-base font-black text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4.5 h-4.5 text-emerald-700" />
              <span>{isAr ? 'استيراد الموظفين عبر Excel (التحقق وحل التعارضات)' : 'Bulk Employee Excel Import & Validation'}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold">
                <ShieldCheck className="w-3 h-3" />
                {isAr ? 'مدير عام فقط' : 'General Admin'}
              </span>
            </h1>
            <p className="text-[11px] text-slate-500">
              {isAr
                ? 'أكواد الموظفين تُولَّد تلقائياً (EMP/WOR). الخلايا الفارغة لا تمسح البيانات الحالية أبداً.'
                : 'Employee codes are auto-generated (EMP/WOR). Blank Excel cells never erase existing data.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadBlankTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>{isAr ? 'قالب فارغ + المرجع' : 'Blank Template'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCurrentEmployees}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isAr ? 'تصدير الموظفين الحاليين' : 'Export Current'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) parseFile(f);
            }}
          />
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-extrabold text-indigo-800 cursor-pointer disabled:opacity-45"
          >
            {parsing ? <PeacockLoader size="xxs" inline /> : <Upload className="w-3.5 h-3.5" />}
            <span>{fileName ? (isAr ? 'رفع ملف آخر' : 'Replace File') : (isAr ? 'رفع ملف Excel' : 'Upload Excel')}</span>
          </button>

          {rows.length > 0 && (
            <button
              type="button"
              disabled={committing || stats.readyCount === 0}
              onClick={handleCommit}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-black cursor-pointer disabled:opacity-45"
            >
              {committing ? <PeacockLoader size="xxs" inline /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>
                {isAr ? `اعتماد واستيراد (${stats.readyCount})` : `Commit Import (${stats.readyCount})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Completion Banner */}
      {lastResult && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-emerald-900 font-black text-sm">
            <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            <span>
              {isAr
                ? `تم تنفيذ الاستيراد بنجاح: ${lastResult.created} موظف جديد · ${lastResult.updated} تم تحديثهم · ${lastResult.skipped} تم تجاهلهم.`
                : `Import finished: ${lastResult.created} created · ${lastResult.updated} updated · ${lastResult.skipped} skipped.`}
            </span>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
          >
            {isAr ? 'عرض دليل الموظفين' : 'View Directory'}
          </button>
        </div>
      )}

      {/* Upload Dropzone when no file loaded */}
      {rows.length === 0 && !parsing && (
        <div
          onClick={() => fileInputRef.current?.click()}
          className="bg-white border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-3xl p-12 text-center cursor-pointer transition space-y-3"
        >
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 mx-auto flex items-center justify-center">
            <Upload className="w-7 h-7 text-indigo-600" />
          </div>
          <div className="text-sm font-black text-slate-800">
            {isAr
              ? 'اضغط هنا لرفع ملف Excel (.xlsx) للموظفين'
              : 'Click to upload an Employees Excel (.xlsx) file'}
          </div>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            {isAr
              ? 'استخدم "قالب فارغ + المرجع" لإضافة موظفين جدد، أو "تصدير الموظفين الحاليين" للتعديل وإعادة الرفع. يتضمن الملف ورقة Reference & Syntax لجميع القيم والأقسام المقبولة.'
              : 'Use "Blank Template" for new records or "Export Current" to edit & re-upload existing employees. Both workbooks include a live Reference & Syntax sheet.'}
          </p>
        </div>
      )}

      {/* Validation & Conflict Workspace */}
      {rows.length > 0 && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-slate-500">{isAr ? 'إجمالي الصفوف' : 'Total Rows'}</div>
              <div className="font-mono text-xl font-black text-slate-900">{stats.total}</div>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-emerald-700">{isAr ? 'موظفون جدد' : 'New'}</div>
              <div className="font-mono text-xl font-black text-emerald-900">{stats.newCount}</div>
            </div>
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-blue-700">{isAr ? 'تطابق تام' : 'Exact Match'}</div>
              <div className="font-mono text-xl font-black text-blue-900">{stats.exactCount}</div>
            </div>
            <div className="bg-amber-50/70 border border-amber-300 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-amber-800">{isAr ? 'تشابه محتمل' : 'Possible Dup'}</div>
              <div className="font-mono text-xl font-black text-amber-900">{stats.fuzzyCount}</div>
            </div>
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-indigo-700">{isAr ? 'صفوف بها تعارض' : 'With Conflicts'}</div>
              <div className="font-mono text-xl font-black text-indigo-900">{stats.conflictRowsCount}</div>
            </div>
            <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-3">
              <div className="text-[10px] font-bold text-rose-700">{isAr ? 'أخطاء / تكرار ملف' : 'Errors / Dup'}</div>
              <div className="font-mono text-xl font-black text-rose-900">{stats.errorCount + stats.intraDupCount}</div>
            </div>
          </div>

          {/* Filter & Bulk Resolution Toolbar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: isAr ? `الكل (${stats.total})` : `All (${stats.total})` },
                { id: 'conflicts', label: isAr ? `تعارضات (${stats.conflictRowsCount})` : `Conflicts (${stats.conflictRowsCount})` },
                { id: 'fuzzy', label: isAr ? `تشابه (${stats.fuzzyCount})` : `Fuzzy (${stats.fuzzyCount})` },
                { id: 'new', label: isAr ? `جديد (${stats.newCount})` : `New (${stats.newCount})` },
                { id: 'errors', label: isAr ? `أخطاء (${stats.errorCount + stats.intraDupCount})` : `Errors (${stats.errorCount + stats.intraDupCount})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`px-3 py-1 rounded-xl font-bold border cursor-pointer ${
                    filterMode === f.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={isAr ? 'بحث في الملف...' : 'Search rows...'}
                  className="ps-8 pe-3 py-1 rounded-xl border border-slate-200 text-xs w-44"
                />
              </div>
              <button
                type="button"
                onClick={() => applyBulkFieldChoice('keep_existing')}
                className="px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-bold text-slate-700 cursor-pointer"
              >
                {isAr ? 'إبقاء الحالي للكل' : 'Keep Existing All'}
              </button>
              <button
                type="button"
                onClick={() => applyBulkFieldChoice('fill_empty_only')}
                className="px-2.5 py-1 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 font-bold text-indigo-800 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 inline me-1" />
                {isAr ? 'ملء الفارغ فقط' : 'Fill Empty Only'}
              </button>
              <button
                type="button"
                onClick={() => applyBulkFieldChoice('use_uploaded')}
                className="px-2.5 py-1 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 font-bold text-amber-900 cursor-pointer"
              >
                {isAr ? 'اعتماد المرفوع للكل' : 'Use Uploaded All'}
              </button>
            </div>
          </div>

          {/* Row Validation Cards */}
          <div className="space-y-3">
            {filteredRows.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-6">
                <HairlineEmptyState
                  compact
                  isAr={isAr}
                  title={isAr ? 'لا توجد صفوف مطابقة' : 'No matching rows'}
                  subtitle={isAr ? 'غيّر التصفية لعرض باقي الصفوف.' : 'Adjust filters to view other rows.'}
                />
              </div>
            ) : (
              filteredRows.map((row) => {
                const badge = MATCH_BADGE_META[row.matchType] || MATCH_BADGE_META.new;
                const selectedCand = row.candidates.find((c) => c.employeeId === row.selectedEmpId) || null;
                const diffs = selectedCand ? buildRowFieldDiff(row.values, selectedCand.existingFlat) : [];
                const conflictCount = diffs.filter((d) => d.isConflict).length;
                const nonEmptyNewFields = EMPLOYEE_BULK_COLUMNS.filter(
                  (c) => String(row.values[c.key] ?? '').trim() !== ''
                );

                return (
                  <div
                    key={row.rowId}
                    className={`bg-white border rounded-2xl p-4 space-y-3 transition ${
                      row.rowAction === 'skip'
                        ? 'border-slate-200 opacity-60'
                        : row.errors.length > 0
                        ? 'border-rose-300 bg-rose-50/20'
                        : row.matchType === 'fuzzy_name'
                        ? 'border-amber-300'
                        : 'border-slate-200'
                    }`}
                  >
                    {/* Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-black px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                          #{row.rowNum}
                        </span>
                        <span className="font-black text-sm text-slate-900">
                          {row.values.nameAr || row.values.nameEn || (isAr ? '(بدون اسم)' : '(No Name)')}
                        </span>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${badge.cls}`}>
                          {isAr ? badge.ar : badge.en}
                          {selectedCand && row.matchType === 'fuzzy_name' && (
                            <span className="font-mono">({Math.round(selectedCand.score * 100)}%)</span>
                          )}
                        </span>
                        {conflictCount > 0 && row.rowAction === 'merge' && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[10px] font-extrabold">
                            {isAr ? `${conflictCount} تعارض حقول` : `${conflictCount} conflict(s)`}
                          </span>
                        )}
                        {row.intraFileDupOf.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200 text-[10px] font-extrabold">
                            <AlertTriangle className="w-3 h-3" />
                            {isAr
                              ? `مكرر مع صف ${row.intraFileDupOf.join(', ')}`
                              : `Dup of row ${row.intraFileDupOf.join(', ')}`}
                          </span>
                        )}
                      </div>

                      {/* Row Action Segmented Control */}
                      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-extrabold">
                        {row.candidates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRowAction(row.rowId, 'merge')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer ${
                              row.rowAction === 'merge' ? 'bg-indigo-600 text-white' : 'text-slate-600'
                            }`}
                          >
                            <GitMerge className="w-3 h-3" />
                            <span>{isAr ? 'دمج / تحديث' : 'Merge'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setRowAction(row.rowId, 'create')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer ${
                            row.rowAction === 'create' ? 'bg-emerald-600 text-white' : 'text-slate-600'
                          }`}
                        >
                          <UserPlus className="w-3 h-3" />
                          <span>{isAr ? 'إنشاء جديد' : 'Create New'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRowAction(row.rowId, 'skip')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer ${
                            row.rowAction === 'skip' ? 'bg-slate-800 text-white' : 'text-slate-600'
                          }`}
                        >
                          <SkipForward className="w-3 h-3" />
                          <span>{isAr ? 'تخطي' : 'Skip'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Errors & Warnings */}
                    {(row.errors.length > 0 || row.warnings.length > 0) && (
                      <div className="space-y-1 text-[11px]">
                        {row.errors.map((err, i) => (
                          <div key={`e_${i}`} className="flex items-center gap-1.5 text-rose-700 font-bold">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{err}</span>
                          </div>
                        ))}
                        {row.warnings.map((w, i) => (
                          <div key={`w_${i}`} className="flex items-center gap-1.5 text-amber-800 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Merge Side-by-Side Diff */}
                    {row.rowAction === 'merge' && row.candidates.length > 0 && (
                      <div className="space-y-2">
                        {row.candidates.length > 1 ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-600">
                              {isAr ? 'مطابقة مع الموظف الحالي:' : 'Match with existing:'}
                            </span>
                            <select
                              value={row.selectedEmpId}
                              onChange={(e) => setRowCandidate(row.rowId, e.target.value)}
                              className="px-2.5 py-1 rounded-xl border border-slate-300 bg-white font-bold text-xs"
                            >
                              {row.candidates.map((c) => (
                                <option key={c.employeeId} value={c.employeeId}>
                                  {c.nameAr || c.nameEn} ({c.employeeCode}) — {Math.round(c.score * 100)}%
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          selectedCand && (
                            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                              <span className="font-bold">{isAr ? 'الموظف الحالي المطابق:' : 'Matched existing:'}</span>
                              <span className="font-black text-slate-900">{selectedCand.nameAr || selectedCand.nameEn}</span>
                              <CopyableCode code={selectedCand.employeeCode} />
                            </div>
                          )
                        )}

                        {diffs.length === 0 ? (
                          <div className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                            {isAr
                              ? 'لا توجد فروقات — جميع الحقول المرفوعة مطابقة للبيانات الحالية.'
                              : 'No differences — all uploaded fields already match existing data.'}
                          </div>
                        ) : (
                          <div className="overflow-x-auto border border-slate-200 rounded-xl">
                            <table className="w-full text-[11px]">
                              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                                <tr>
                                  <th className="py-1.5 px-3 text-start">{isAr ? 'الحقل' : 'Field'}</th>
                                  <th className="py-1.5 px-3 text-start">{isAr ? 'المجموعة' : 'Group'}</th>
                                  <th className="py-1.5 px-3 text-start">{isAr ? 'القيمة الحالية' : 'Existing Value'}</th>
                                  <th className="py-1.5 px-3 text-start">{isAr ? 'القيمة المرفوعة' : 'Uploaded Value'}</th>
                                  <th className="py-1.5 px-3 text-center">{isAr ? 'الاختيار' : 'Resolution'}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {diffs.map((d) => {
                                  const choice = row.fieldChoices?.[d.key] || (d.isEmptyExisting ? 'uploaded' : 'existing');
                                  const grp = FIELD_GROUP_LABELS[d.group] || { ar: d.group, en: d.group };
                                  return (
                                    <tr key={d.key} className={d.isConflict ? 'bg-amber-50/40' : 'bg-emerald-50/20'}>
                                      <td className="py-1.5 px-3 font-bold text-slate-800">
                                        {isAr ? d.labelAr : d.labelEn}
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-500">
                                        {isAr ? grp.ar : grp.en}
                                      </td>
                                      <td className="py-1.5 px-3 font-mono text-slate-600">
                                        {formatCellDisplay(d.key, d.existingVal)}
                                      </td>
                                      <td className="py-1.5 px-3 font-mono font-bold text-indigo-800">
                                        {formatCellDisplay(d.key, d.uploadedVal)}
                                      </td>
                                      <td className="py-1.5 px-3">
                                        <div className="inline-flex items-center gap-3 justify-center w-full">
                                          <label className="inline-flex items-center gap-1 cursor-pointer font-bold text-slate-700">
                                            <input
                                              type="radio"
                                              name={`${row.rowId}_${d.key}`}
                                              checked={choice === 'existing'}
                                              onChange={() => setFieldChoice(row.rowId, d.key, 'existing')}
                                              className="accent-slate-700"
                                            />
                                            <span>{isAr ? 'الحالي' : 'Existing'}</span>
                                          </label>
                                          <label className="inline-flex items-center gap-1 cursor-pointer font-bold text-indigo-700">
                                            <input
                                              type="radio"
                                              name={`${row.rowId}_${d.key}`}
                                              checked={choice === 'uploaded'}
                                              onChange={() => setFieldChoice(row.rowId, d.key, 'uploaded')}
                                              className="accent-indigo-600"
                                            />
                                            <span>{isAr ? 'المرفوع' : 'Uploaded'}</span>
                                          </label>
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

                    {/* Create Preview */}
                    {row.rowAction === 'create' && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {nonEmptyNewFields.map((col) => (
                          <span
                            key={col.key}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200"
                          >
                            <span className="text-slate-500 font-semibold">{isAr ? col.labelAr : col.labelEn}:</span>
                            <span className="font-mono font-bold text-slate-800">{formatCellDisplay(col.key, row.values[col.key])}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
