import React, { useEffect, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { collection, doc, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  X,
  ShieldCheck,
  Lock,
  Unlock,
  Calendar,
  Save,
  Users,
  Search,
  Check,
  EyeOff,
  Eye,
} from 'lucide-react';
import PeacockLoader from '../PeacockLoader';
import { useNotification } from '../../context/NotificationContext';
import { OPENING_BALANCE_TABS, OPENING_CONFIG_DOC_PATH } from '../../utils/openingBalancesSchema';

/**
 * General Admin Access & Delegation Modal for the Go-Live Opening Balances Hub.
 * Controls:
 *  - Global Cutover Date
 *  - Master Cutover Access Switch (`delegatedAccessEnabled`)
 *  - Per-tab explicit user assignment matrix (`tabAssignments[tabId]`)
 *  - Global Cutover Lock toggle (`isGloballyLocked`)
 *
 * Modals never close on Escape.
 */
export default function OpeningAccessControlModal({
  isOpen,
  onClose,
  config,
  currentUser,
  isAr = true,
}) {
  const { showAlert, showToast } = useNotification();
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [usersList, setUsersList] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');

  const [cutoverDate, setCutoverDate] = useState('2026-01-01');
  const [delegatedAccessEnabled, setDelegatedAccessEnabled] = useState(false);
  const [isGloballyLocked, setIsGloballyLocked] = useState(false);
  const [tabAssignments, setTabAssignments] = useState({});

  useEffect(() => {
    if (!isOpen) return;
    setCutoverDate(config?.cutoverDate || '2026-01-01');
    setDelegatedAccessEnabled(Boolean(config?.delegatedAccessEnabled));
    setIsGloballyLocked(Boolean(config?.isGloballyLocked));
    setTabAssignments(
      config?.tabAssignments && typeof config.tabAssignments === 'object'
        ? JSON.parse(JSON.stringify(config.tabAssignments))
        : {}
    );

    const loadUsers = async () => {
      setLoadingUsers(true);
      try {
        const [usersSnap, empSnap] = await Promise.all([
          getDocs(collection(db, 'users')),
          getDocs(collection(db, 'employees')).catch(() => ({ docs: [] })),
        ]);
        const empByUid = {};
        empSnap.docs.forEach((d) => {
          const e = d.data() || {};
          if (e.authUid) empByUid[e.authUid] = { id: d.id, ...e };
          if (e.uid) empByUid[e.uid] = { id: d.id, ...e };
          empByUid[d.id] = { id: d.id, ...e };
        });

        const merged = [];
        usersSnap.docs.forEach((d) => {
          const u = d.data() || {};
          if (u.isGeneralAdmin || u.role === 'general_admin') return;
          if (u.active === false || u.isActive === false) return;
          const emp = empByUid[d.id] || empByUid[u.uid] || {};
          merged.push({
            uid: String(u.authUid || u.uid || d.id).trim(),
            docId: String(d.id).trim(),
            nameAr: u.nameAr || emp.nameAr || u.name || emp.name || u.email || d.id,
            nameEn: u.name || emp.name || u.nameAr || emp.nameAr || u.email || d.id,
            email: u.email || emp.email || '',
            role: u.role || emp.role || '',
          });
        });
        merged.sort((a, b) => (a.nameEn || '').localeCompare(b.nameEn || ''));
        setUsersList(merged);
      } catch (err) {
        console.error('Failed to load users for delegation matrix:', err);
        showAlert({
          title: isAr ? 'تعذر تحميل المستخدمين' : 'Failed to Load Users',
          message: err?.message || 'Unable to load ERP users.',
          variant: 'error',
        });
      } finally {
        setLoadingUsers(false);
      }
    };

    loadUsers();
  }, [isOpen, config, isAr, showAlert]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return usersList;
    return usersList.filter((u) =>
      `${u.nameAr} ${u.nameEn} ${u.email} ${u.role}`.toLowerCase().includes(q)
    );
  }, [usersList, searchTerm]);

  const isUserAssigned = (tabId, user) => {
    const list = Array.isArray(tabAssignments[tabId]) ? tabAssignments[tabId] : [];
    return list.includes(user.uid) || list.includes(user.docId);
  };

  const toggleAssignment = (tabId, user) => {
    setTabAssignments((prev) => {
      const current = new Set(Array.isArray(prev[tabId]) ? prev[tabId] : []);
      const assigned = current.has(user.uid) || current.has(user.docId);
      if (assigned) {
        current.delete(user.uid);
        current.delete(user.docId);
      } else {
        // Store Firebase Auth UID (required by Firestore rules) + user doc ID when distinct
        if (user.uid) current.add(user.uid);
        if (user.docId && user.docId !== user.uid) current.add(user.docId);
      }
      return {
        ...prev,
        [tabId]: Array.from(current),
      };
    });
  };

  const toggleAllTabsForUser = (user) => {
    const allAssigned = OPENING_BALANCE_TABS.every((t) => isUserAssigned(t.id, user));
    setTabAssignments((prev) => {
      const next = { ...prev };
      OPENING_BALANCE_TABS.forEach((t) => {
        const current = new Set(Array.isArray(next[t.id]) ? next[t.id] : []);
        if (allAssigned) {
          current.delete(user.uid);
          current.delete(user.docId);
        } else {
          if (user.uid) current.add(user.uid);
          if (user.docId && user.docId !== user.uid) current.add(user.docId);
        }
        next[t.id] = Array.from(current);
      });
      return next;
    });
  };

  const handleSave = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoverDate)) {
      showAlert({
        title: isAr ? 'تاريخ القطع غير صالح' : 'Invalid Cutover Date',
        message: isAr ? 'يرجى اختيار تاريخ قطع بصيغة YYYY-MM-DD.' : 'Please select a valid cutover date (YYYY-MM-DD).',
        variant: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      const [colName, docId] = OPENING_CONFIG_DOC_PATH;
      await setDoc(
        doc(db, colName, docId),
        {
          cutoverDate,
          delegatedAccessEnabled,
          isGloballyLocked,
          tabAssignments,
          updatedBy: currentUser?.uid || currentUser?.id || 'admin',
          updatedByName: isAr
            ? currentUser?.nameAr || currentUser?.name || 'Admin'
            : currentUser?.name || currentUser?.nameAr || 'Admin',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(
        isAr ? 'تم حفظ إعدادات صلاحيات وتواريخ القطع بنجاح' : 'Opening balance access settings saved'
      );
      onClose?.();
    } catch (err) {
      console.error('Failed to save opening_balances_config:', err);
      showAlert({
        title: isAr ? 'خطأ في الحفظ' : 'Save Error',
        message: err?.message || 'Failed to save access control settings.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'إدارة صلاحيات الأرصدة الافتتاحية وتاريخ القطع' : 'Opening Balances Access & Cutover Settings'}
      dir={isAr ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-[110] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black truncate">
                {isAr
                  ? 'صلاحيات الوصول وتفويض التبويبات وتاريخ القطع'
                  : 'Cutover Access Switch, Tab Delegation & Date'}
              </h3>
              <p className="text-[11px] text-slate-300 font-medium truncate">
                {isAr
                  ? 'إعدادات سرية مقتصرة على المدير العام فقط'
                  : 'Confidential configuration — General Admin only'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-5">
          {/* Top Controls Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Cutover Date */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="flex items-center gap-1.5 text-[11px] font-black text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-brand-600" />
                <span>{isAr ? 'تاريخ القطع الموحد (Cutover Date)' : 'Global Cutover Date'}</span>
              </label>
              <input
                type="date"
                value={cutoverDate}
                onChange={(e) => setCutoverDate(e.target.value)}
                dir="ltr"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-slate-900 focus:border-brand-600 outline-none"
              />
              <p className="text-[10px] text-slate-500 font-medium">
                {isAr
                  ? 'تُرحّل كافة القيود الافتتاحية بهذا التاريخ، مع احتفاظ الفواتير والشيكات بتواريخها الأصلية.'
                  : 'All JE-OB-* entries post on this date; pre-ERP invoices & PDCs retain original dates.'}
              </p>
            </div>

            {/* Master Visibility Switch */}
            <button
              type="button"
              onClick={() => setDelegatedAccessEnabled((v) => !v)}
              className={`p-3.5 rounded-xl border text-start transition cursor-pointer flex flex-col justify-between gap-2 ${
                delegatedAccessEnabled
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-slate-50 border-slate-300 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-black">
                  {delegatedAccessEnabled ? (
                    <Eye className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  {isAr ? 'مفتاح إتاحة التفويض' : 'Cutover Access Switch'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                    delegatedAccessEnabled
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-200 text-slate-600 border-slate-300'
                  }`}
                >
                  {delegatedAccessEnabled ? (isAr ? 'مُفعّل' : 'ON') : isAr ? 'مخفي' : 'OFF'}
                </span>
              </div>
              <p className="text-[10px] font-medium leading-relaxed opacity-85">
                {delegatedAccessEnabled
                  ? isAr
                    ? 'الوحدة مرئية فقط للمستخدمين المحددين في الجدول أدناه.'
                    : 'Module is visible ONLY to users explicitly assigned below.'
                  : isAr
                  ? 'الوحدة مخفية تماماً عن جميع المستخدمين (المدير العام فقط).'
                  : 'Module is 100% invisible to all non-General-Admin users.'}
              </p>
            </button>

            {/* Global Lock */}
            <button
              type="button"
              onClick={() => setIsGloballyLocked((v) => !v)}
              className={`p-3.5 rounded-xl border text-start transition cursor-pointer flex flex-col justify-between gap-2 ${
                isGloballyLocked
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-black">
                  {isGloballyLocked ? (
                    <Lock className="w-3.5 h-3.5 text-rose-700" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  {isAr ? 'قفل نافذة التعديل' : 'Global Cutover Lock'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                    isGloballyLocked
                      ? 'bg-rose-600 text-white border-rose-700'
                      : 'bg-slate-200 text-slate-600 border-slate-300'
                  }`}
                >
                  {isGloballyLocked ? (isAr ? 'مقفل' : 'LOCKED') : isAr ? 'مفتوح' : 'OPEN'}
                </span>
              </div>
              <p className="text-[10px] font-medium leading-relaxed opacity-85">
                {isGloballyLocked
                  ? isAr
                    ? 'تم إغلاق فترة القطع. المدير العام فقط يمكنه إعادة الفتح والتعديل.'
                    : 'Cutover is locked. Only General Admin can re-open and adjust.'
                  : isAr
                  ? 'يمكن للمفوّضين إدخال البيانات كمسودات على تبويباتهم المخصصة.'
                  : 'Assigned users can enter drafts on their delegated tabs.'}
              </p>
            </button>
          </div>

          {/* Delegation Matrix */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-brand-600" />
                <span className="text-xs font-black text-slate-800">
                  {isAr
                    ? 'مصفوفة تفويض التبويبات للمستخدمين'
                    : 'Per-Tab User Delegation Matrix'}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                  {usersList.length}
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={isAr ? 'بحث باسم المستخدم...' : 'Search user...'}
                  className="h-8 ps-8 pe-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:border-brand-600 outline-none w-52"
                />
              </div>
            </div>

            {loadingUsers ? (
              <div className="py-10 flex items-center justify-center">
                <PeacockLoader size="sm" variant="royal" text={isAr ? 'جاري تحميل المستخدمين...' : 'Loading users...'} />
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="py-8 text-center text-xs font-bold text-slate-400">
                {isAr
                  ? 'لا يوجد مستخدمون غير مديرين عامين مطابقون للبحث.'
                  : 'No matching non-admin users found.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="bg-slate-100/80 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 text-start font-black sticky start-0 bg-slate-100/95 z-10 min-w-[180px]">
                        {isAr ? 'المستخدم' : 'User'}
                      </th>
                      <th className="py-2 px-2 text-center font-black whitespace-nowrap">
                        {isAr ? 'الكل' : 'All'}
                      </th>
                      {OPENING_BALANCE_TABS.map((tab) => (
                        <th
                          key={tab.id}
                          title={isAr ? tab.labelAr : tab.labelEn}
                          className="py-2 px-2 text-center font-extrabold whitespace-nowrap"
                        >
                          {isAr ? tab.shortLabelAr : tab.shortLabelEn}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((u) => {
                      const allSelected = OPENING_BALANCE_TABS.every((t) => isUserAssigned(t.id, u));
                      return (
                        <tr key={u.docId} className="hover:bg-slate-50/80 transition">
                          <td className="py-2 px-3 sticky start-0 bg-white z-10 border-e border-slate-100">
                            <div className="font-black text-slate-900 truncate max-w-[190px]">
                              {isAr ? u.nameAr : u.nameEn}
                            </div>
                            {u.email && (
                              <div className="text-[10px] text-slate-400 font-mono truncate max-w-[190px]">
                                {u.email}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => toggleAllTabsForUser(u)}
                              aria-label={isAr ? 'تحديد كل التبويبات' : 'Toggle all tabs'}
                              className={`w-6 h-6 rounded-md border inline-flex items-center justify-center transition cursor-pointer ${
                                allSelected
                                  ? 'bg-brand-600 border-brand-700 text-white'
                                  : 'bg-white border-slate-300 text-transparent hover:border-brand-400'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </td>
                          {OPENING_BALANCE_TABS.map((tab) => {
                            const active = isUserAssigned(tab.id, u);
                            return (
                              <td key={tab.id} className="py-2 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => toggleAssignment(tab.id, u)}
                                  aria-label={`${isAr ? tab.labelAr : tab.labelEn} — ${isAr ? u.nameAr : u.nameEn}`}
                                  className={`w-6 h-6 rounded-md border inline-flex items-center justify-center transition cursor-pointer ${
                                    active
                                      ? 'bg-brand-600 border-brand-700 text-white shadow-2xs'
                                      : 'bg-white border-slate-300 text-transparent hover:border-brand-400'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-black shadow-xs transition cursor-pointer"
          >
            {saving ? (
              <PeacockLoader size="xxs" inline variant="white" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{isAr ? 'حفظ الإعدادات والصلاحيات' : 'Save Access Settings'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
