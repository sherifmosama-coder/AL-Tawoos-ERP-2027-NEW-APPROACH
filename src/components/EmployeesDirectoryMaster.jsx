import RowActionMenu from './RowActionMenu';
import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Users,
  UserCheck,
  HardHat,
  Plus,
  Edit2,
  Trash2,
  Search,
  ShieldCheck,
  CheckCircle2,
  X,
  Building2,
  Phone,
  Mail,
  ChevronDown,
  ChevronUp,
  Briefcase,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import { canAccessAction } from '../config/appArchitecture.js';
import {
  OPERATIONAL_TAGS,
  DEPARTMENT_COLOR_MAP,
  getRecordDepartmentIds,
  normalizeUserEmails,
  findEmailConflictUser,
} from '../utils/personnelDirectory.js';
import {
  isGoogleEmailAddress,
  detectNonGoogleEmails,
  getDefaultPasswordProvisionEmail,
} from '../schemas/personnelSchema.js';
import PeacockLoader from './PeacockLoader.jsx';
import ScopedPermissionMatrixModal from './ScopedPermissionMatrixModal.jsx';
import FilterToggleButton from './FilterToggleButton.jsx';
import EmployeeProfileView, { formatTenure } from './hr/EmployeeProfileView.jsx';
import CreateEmployeeWizard from './hr/CreateEmployeeWizard.jsx';
import EmployeeProfileSections from './hr/EmployeeProfileSections.jsx';
import MultiLoginEmailsEditor from './hr/MultiLoginEmailsEditor.jsx';
import OnboardingFormPrintSlip from './hr/OnboardingFormPrintSlip.jsx';
import {
  normalizeHrProfile,
  evaluateAllEmployeesExpiringDocuments,
  getEmployeeManagerIds,
  deriveEmploymentStatus,
} from '../utils/hrHelpers.js';
import { createActionRequired } from '../utils/notificationEngine.js';
import { useNotification } from '../context/NotificationContext';

const TAG_META_BY_ID = Object.fromEntries(OPERATIONAL_TAGS.map((t) => [t.id, t]));

export default function EmployeesDirectoryMaster({
  currentUser = {},
  permissions = null,
  initialAccessFilter = 'all',
}) {
  const { showAlert, showConfirm } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin =
    currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin' || currentUser?.role === 'admin';

  const canCreate = canAccessAction(permissions, 'employees', 'canCreate', currentUser) || isGeneralAdmin;
  const canEdit = canAccessAction(permissions, 'employees', 'canEdit', currentUser) || isGeneralAdmin;
  const canDelete = canAccessAction(permissions, 'employees', 'canDelete', currentUser) || isGeneralAdmin;
  const canManageSystemAccess =
    canAccessAction(permissions, 'employees', 'canManageSystemAccess', currentUser) || isGeneralAdmin;

  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);

  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [accessFilter, setAccessFilter] = useState(initialAccessFilter || 'all'); // 'all' | 'system' | 'worker'
  const [tagFilter, setTagFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active'); // 'active' | 'inactive' | 'all'
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);

  useEffect(() => {
    setAccessFilter(initialAccessFilter || 'all');
  }, [initialAccessFilter]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmpId, setEditingEmpId] = useState(null);
  const [showHrSection, setShowHrSection] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const [permModalUserId, setPermModalUserId] = useState(null);
  const [isFullMatrixOpen, setIsFullMatrixOpen] = useState(false);
  const [authModalEmp, setAuthModalEmp] = useState(null);
  const [authProvisionForm, setAuthProvisionForm] = useState({ email: '', password: '' });
  const [isProvisioningAuth, setIsProvisioningAuth] = useState(false);
  const [showInitialPassword, setShowInitialPassword] = useState(false);

  const [formData, setFormData] = useState({
    employeeCode: '',
    nameAr: '',
    nameEn: '',
    phone: '',
    email: '',
    secondaryEmail: '',
    loginEmails: [],
    departmentIds: [],
    jobTitle: '',
    operationalTags: [],
    isSystemUser: false,
    linkedUserId: '',
    role: 'standard',
    status: 'active',
    initialPassword: '',
    passwordTargetEmail: '',
    hrProfile: normalizeHrProfile({}),
  });
  const [isCheckingDocs, setIsCheckingDocs] = useState(false);
  const [selectedProfileEmpId, setSelectedProfileEmpId] = useState('');
  const [isCreatingWizard, setIsCreatingWizard] = useState(false);
  const [onboardingPrintEmp, setOnboardingPrintEmp] = useState(null);

  const empById = useMemo(
    () => Object.fromEntries(employees.map((e) => [e.id, e])),
    [employees]
  );

  const selectedProfileEmp = selectedProfileEmpId ? empById[selectedProfileEmpId] || null : null;

  const canCheckDocExpiry =
    isGeneralAdmin ||
    (permissions?.actions?.['employees.canCheckDocExpiry'] !== undefined
      ? permissions.actions['employees.canCheckDocExpiry'] === true
      : true);

  const docExpirySummary = useMemo(
    () => evaluateAllEmployeesExpiringDocuments(employees),
    [employees]
  );

  const handleCheckExpiringDocs = async () => {
    setIsCheckingDocs(true);
    try {
      const res = evaluateAllEmployeesExpiringDocuments(employees);
      if (res.totalFlagged === 0) {
        showAlert({
          variant: 'success',
          title: isAr ? 'جميع المستندات سارية' : 'All Documents Valid',
          message: isAr
            ? 'لا توجد مستندات منتهية أو قريبة الانتهاء حالياً.'
            : 'No expired or expiring renewable documents found.',
        });
        return;
      }

      const previewLines = [...res.expired, ...res.expiringSoon]
        .slice(0, 8)
        .map((d) =>
          isAr
            ? `• ${d.employeeNameAr} — ${d.docLabelAr}: ${d.status === 'expired' ? `منتهي منذ ${Math.abs(d.daysRemaining)} يوم` : `ينتهي خلال ${d.daysRemaining} يوم`}`
            : `• ${d.employeeNameEn} — ${d.docLabelEn}: ${d.status === 'expired' ? `expired ${Math.abs(d.daysRemaining)}d ago` : `expires in ${d.daysRemaining}d`}`
        )
        .join('\n');

      await createActionRequired({
        id: `hr_doc_expiry_${new Date().toISOString().slice(0, 10)}`,
        eventKey: 'hr_document_expiring',
        type: 'hr_document_expiring',
        targetModule: 'hr',
        targetTab: 'employees',
        referenceId: 'hr_doc_expiry',
        titleAr: `مستندات موظفين تحتاج تجديد (${res.expired.length} منتهي | ${res.expiringSoon.length} قريب الانتهاء)`,
        titleEn: `Employee Documents Need Renewal (${res.expired.length} expired | ${res.expiringSoon.length} expiring)`,
        descriptionAr: previewLines,
        descriptionEn: previewLines,
        priority: res.expired.length > 0 ? 'high' : 'normal',
        createdBy: currentUser?.id || 'system',
      });

      showAlert({
        variant: res.expired.length > 0 ? 'warning' : 'info',
        title: isAr
          ? `تم إرسال تنبيه تجديد المستندات (${res.totalFlagged})`
          : `Renewal Alert Sent (${res.totalFlagged})`,
        message: previewLines,
      });
    } catch (err) {
      console.error('HR doc expiry check failed:', err);
      showAlert({
        variant: 'error',
        message: isAr ? 'تعذر فحص صلاحية المستندات.' : 'Failed to check document expiries.',
      });
    } finally {
      setIsCheckingDocs(false);
    }
  };

  const showToast = (message, type = 'success') => {
    setToastMsg({ message, type });
    setTimeout(() => setToastMsg(null), 3800);
  };

  useEffect(() => {
    const u1 = onSnapshot(collection(db, 'employees'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.employeeCode || a.id).localeCompare(String(b.employeeCode || b.id)));
      setEmployees(list);
    });
    const u2 = onSnapshot(collection(db, 'departments'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
      setDepartments(list);
    });
    const u3 = onSnapshot(collection(db, 'users'), (snap) => {
      setUsers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const deptById = useMemo(() => {
    const m = {};
    departments.forEach((d) => {
      m[d.id] = d;
    });
    return m;
  }, [departments]);

  const filteredEmployees = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return employees.filter((emp) => {
      if (statusFilter === 'active' && (emp.status === 'inactive' || emp.isActive === false)) return false;
      if (statusFilter === 'inactive' && emp.status !== 'inactive' && emp.isActive !== false) return false;
      if (deptFilter !== 'all') {
        const empDeptIds = getRecordDepartmentIds(emp, departments);
        if (deptFilter === 'unassigned' && empDeptIds.length > 0) return false;
        if (deptFilter !== 'unassigned' && !empDeptIds.includes(deptFilter)) return false;
      }
      if (accessFilter === 'system' && !emp.isSystemUser) return false;
      if (accessFilter === 'worker' && emp.isSystemUser) return false;
      if (tagFilter !== 'all' && !(Array.isArray(emp.operationalTags) && emp.operationalTags.includes(tagFilter))) {
        return false;
      }
      if (q) {
        const hay = [
          emp.employeeCode,
          emp.nameAr,
          emp.nameEn,
          emp.phone,
          emp.email,
          emp.secondaryEmail,
          emp.jobTitle,
          emp.departmentNameAr,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, searchTerm, deptFilter, accessFilter, tagFilter, statusFilter]);

  const kpis = useMemo(() => {
    const active = employees.filter((e) => e.status !== 'inactive' && e.isActive !== false);
    return {
      total: active.length,
      systemUsers: active.filter((e) => e.isSystemUser).length,
      nonSystemWorkers: active.filter((e) => !e.isSystemUser).length,
      unassignedDept: active.filter((e) => getRecordDepartmentIds(e, departments).length === 0).length,
    };
  }, [employees, departments]);

  const openCreateModal = () => {
    const nextCode = `EMP-${String(employees.length + 1).padStart(3, '0')}`;
    setEditingEmpId(null);
    setShowHrSection(false);
    setShowInitialPassword(false);
    setFormData({
      employeeCode: nextCode,
      nameAr: '',
      nameEn: '',
      phone: '',
      email: '',
      secondaryEmail: '',
      departmentIds: departments[0]?.id ? [departments[0].id] : [],
      jobTitle: '',
      operationalTags: [],
      isSystemUser: false,
      linkedUserId: '',
      role: 'standard',
      status: 'active',
      initialPassword: '',
      passwordTargetEmail: '',
      hrProfile: {
        nationalId: '',
        hireDate: '',
        contractType: 'full_time',
        shiftType: '',
        notes: '',
      },
    });
    setIsModalOpen(true);
  };

  const openEditModal = (emp) => {
    setEditingEmpId(emp.id);
    setShowHrSection(Boolean(emp.hrProfile?.nationalId || emp.hrProfile?.hireDate || emp.hrProfile?.notes));
    setShowInitialPassword(false);
    const email1 = emp.email || (Array.isArray(emp.loginEmails) ? emp.loginEmails[0] : '') || '';
    const email2 = emp.secondaryEmail || (Array.isArray(emp.loginEmails) ? emp.loginEmails[1] : '') || '';
    const mergedEmails = Array.from(
      new Set([
        email1,
        email2,
        ...(Array.isArray(emp.loginEmails) ? emp.loginEmails : []),
      ].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))
    );
    setFormData({
      employeeCode: emp.employeeCode || '',
      nameAr: emp.nameAr || '',
      nameEn: emp.nameEn || '',
      phone: emp.phone || '',
      email: email1,
      secondaryEmail: email2,
      loginEmails: mergedEmails,
      departmentIds: getRecordDepartmentIds(emp, departments),
      jobTitle: emp.jobTitle || '',
      operationalTags: Array.isArray(emp.operationalTags) ? emp.operationalTags : [],
      isSystemUser: Boolean(emp.isSystemUser),
      linkedUserId: emp.linkedUserId || '',
      role: emp.isGeneralAdmin || emp.role === 'general_admin' ? 'general_admin' : 'standard',
      status: emp.status === 'inactive' ? 'inactive' : 'active',
      initialPassword: '',
      passwordTargetEmail: getDefaultPasswordProvisionEmail({ email: email1, secondaryEmail: email2 }),
      hrProfile: normalizeHrProfile(emp),
    });
    setIsModalOpen(true);
  };

  const detectedNonGoogleEmails = useMemo(
    () =>
      detectNonGoogleEmails({
        email: formData.email,
        secondaryEmail: formData.secondaryEmail,
        loginEmails: formData.loginEmails,
      }),
    [formData.email, formData.secondaryEmail, formData.loginEmails]
  );

  const toggleTag = (tagId) => {
    setFormData((prev) => {
      const exists = prev.operationalTags.includes(tagId);
      return {
        ...prev,
        operationalTags: exists
          ? prev.operationalTags.filter((t) => t !== tagId)
          : [...prev.operationalTags, tagId],
      };
    });
  };

  const toggleDepartment = (deptId) => {
    setFormData((prev) => {
      const curr = Array.isArray(prev.departmentIds) ? prev.departmentIds : [];
      const exists = curr.includes(deptId);
      return {
        ...prev,
        departmentIds: exists ? curr.filter((id) => id !== deptId) : [...curr, deptId],
      };
    });
  };

  const handleSaveEmployee = async (e) => {
    e.preventDefault();
    if (!formData.nameAr.trim()) return;

    let normalizedEmails;
    try {
      normalizedEmails = normalizeUserEmails({
        email: formData.email,
        secondaryEmail: formData.secondaryEmail,
        loginEmails: formData.loginEmails,
      });
    } catch (emailErr) {
      showToast(emailErr.message, 'error');
      return;
    }

    const isSys = Boolean(formData.isSystemUser);
    if (isSys && normalizedEmails.loginEmails.length === 0) {
      showToast(
        isAr
          ? 'يرجى إدخال بريد إلكتروني واحد على الأقل لتفعيل دخول مستخدم النظام.'
          : 'Please enter at least one email address for a System User.',
        'error'
      );
      return;
    }

    const trimmedInitPwd = String(formData.initialPassword || '').trim();
    if (isSys && trimmedInitPwd.length > 0 && trimmedInitPwd.length < 6) {
      showToast(
        isAr
          ? 'كلمة المرور الأولية يجب أن لا تقل عن 6 أحرف.'
          : 'Initial password must be at least 6 characters.',
        'error'
      );
      return;
    }

    const empId = editingEmpId || `EMP-${Date.now()}`;
    const linkedUid = isSys ? (formData.linkedUserId || `USR-${Date.now()}`) : (formData.linkedUserId || null);

    const conflictUser = findEmailConflictUser(
      users,
      normalizedEmails.loginEmails,
      linkedUid || '',
      empId
    );
    if (conflictUser) {
      showToast(
        isAr
          ? `البريد الإلكتروني مسجل بالفعل لحساب آخر (${conflictUser.nameAr || conflictUser.name || conflictUser.id}).`
          : `Email is already linked to another user (${conflictUser.name || conflictUser.nameAr || conflictUser.id}).`,
        'error'
      );
      return;
    }

    setIsSaving(true);
    try {
      const selectedDeptIds = Array.isArray(formData.departmentIds) ? formData.departmentIds.filter(Boolean) : [];
      const selectedDepts = selectedDeptIds.map((id) => deptById[id]).filter(Boolean);
      const primaryDept = selectedDepts[0] || null;
      const joinedDeptNamesAr = selectedDepts.map((d) => d.nameAr).filter(Boolean).join(' + ');
      const isAdminRole = formData.role === 'general_admin';

      const batch = writeBatch(db);

      const empPayload = {
        id: empId,
        employeeCode: formData.employeeCode.trim() || empId,
        nameAr: formData.nameAr.trim(),
        nameEn: formData.nameEn.trim() || formData.nameAr.trim(),
        phone: formData.phone.trim(),
        email: normalizedEmails.primaryEmail,
        secondaryEmail: normalizedEmails.secondaryEmail,
        loginEmails: normalizedEmails.loginEmails,
        departmentId: primaryDept?.id || '',
        departmentIds: selectedDeptIds,
        departmentNameAr: joinedDeptNamesAr,
        jobTitle: formData.hrProfile?.jobTitle?.trim() || formData.jobTitle.trim(),
        operationalTags: formData.operationalTags,
        isSystemUser: isSys,
        linkedUserId: linkedUid,
        role: isAdminRole ? 'general_admin' : 'standard',
        isGeneralAdmin: isSys && isAdminRole,
        status: deriveEmploymentStatus({
          joinDate: formData.hrProfile?.joinDate || formData.hrProfile?.hireDate,
          terminationDate: formData.hrProfile?.terminationDate,
          statusOverride: formData.hrProfile?.statusOverride || 'auto',
          legacyStatus: formData.status,
        }).status,
        hrProfile: {
          ...normalizeHrProfile({ hrProfile: formData.hrProfile }),
          jobTitle: formData.hrProfile?.jobTitle?.trim() || formData.jobTitle.trim(),
        },
        updatedAt: serverTimestamp(),
        ...(editingEmpId ? {} : { createdAt: serverTimestamp() }),
      };

      batch.set(doc(db, 'employees', empId), empPayload, { merge: true });

      // Sync with `users` collection automatically for active/revoked system accounts
      if (isSys && linkedUid) {
        batch.set(
          doc(db, 'users', linkedUid),
          {
            id: linkedUid,
            employeeId: empId,
            nameAr: empPayload.nameAr,
            name: empPayload.nameEn,
            email: normalizedEmails.primaryEmail,
            secondaryEmail: normalizedEmails.secondaryEmail,
            loginEmails: normalizedEmails.loginEmails,
            phone: empPayload.phone,
            departmentId: empPayload.departmentId,
            departmentIds: selectedDeptIds,
            department: empPayload.departmentNameAr,
            jobTitle: empPayload.jobTitle,
            role: isAdminRole ? 'general_admin' : 'standard',
            isGeneralAdmin: isAdminRole,
            status: formData.status,
            isActive: formData.status === 'active',
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } else if (!isSys && linkedUid) {
        // Deactivate linked login account without deleting historical references
        batch.set(
          doc(db, 'users', linkedUid),
          {
            status: 'inactive',
            isActive: false,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      await batch.commit();
      if (linkedUid) {
        if (isSys && trimmedInitPwd.length >= 6 && isGeneralAdmin) {
          const resolvedPwdEmail =
            (formData.passwordTargetEmail && detectedNonGoogleEmails.includes(formData.passwordTargetEmail.trim().toLowerCase()))
              ? formData.passwordTargetEmail.trim().toLowerCase()
              : (detectedNonGoogleEmails[0] || normalizedEmails.primaryEmail);
          if (resolvedPwdEmail) {
            try {
              const provisionFn = httpsCallable(functions, 'createEmployeeAuthAccount');
              await provisionFn({
                email: resolvedPwdEmail,
                password: trimmedInitPwd,
                userId: linkedUid,
              });
            } catch (pwdErr) {
              console.warn('Password provisioning notice:', pwdErr?.message);
              showToast(
                pwdErr?.message || (isAr ? 'تم حفظ الموظف ولكن تعذر ربط كلمة المرور' : 'Saved user, but password link failed'),
                'error'
              );
            }
          }
        }
        try {
          const syncClaimsFn = httpsCallable(functions, 'syncErpUserClaims');
          await syncClaimsFn({ userId: linkedUid, extraEmails: normalizedEmails.loginEmails });
        } catch (syncErr) {
          console.warn('Non-blocking Auth claims sync notice:', syncErr?.message);
        }
      }
      setIsModalOpen(false);
      showToast(
        editingEmpId
          ? (isAr ? 'تم تحديث بيانات الموظف بنجاح ✓' : 'Staff member updated ✓')
          : (isAr ? 'تم إضافة الموظف للسجل الموحد بنجاح ✓' : 'Staff member added ✓')
      );
    } catch (err) {
      console.error('Error saving employee:', err);
      showToast(isAr ? 'حدث خطأ أثناء الحفظ' : 'Failed saving employee', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteEmployee = async (emp) => {
    if (!canDelete) return;
    if (emp.isGeneralAdmin) {
      showAlert({ message: isAr ? 'لا يمكن حذف حساب المدير العام.' : 'Cannot delete a General Admin record.', variant: 'error' });
      return;
    }
    if (!(await showConfirm({ message: isAr ? `تأكيد حذف "${emp.nameAr}" من السجل الموحد؟` : `Delete "${emp.nameEn || emp.nameAr}"?`, variant: 'danger' }))) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'employees', emp.id));
      showToast(isAr ? 'تم حذف السجل' : 'Record deleted');
    } catch (err) {
      console.error('Failed deleting employee:', err);
    }
  };

  const openProvisionAuthModal = (emp) => {
    const firstEmail = emp.secondaryEmail || emp.email || (Array.isArray(emp.loginEmails) ? emp.loginEmails[0] : '') || '';
    setAuthModalEmp(emp);
    setAuthProvisionForm({ email: firstEmail, password: '' });
  };

  const handleProvisionAuthPassword = async (e) => {
    e.preventDefault();
    if (!authModalEmp) return;
    if (authProvisionForm.password.length < 6) {
      showToast(isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' : 'Password must be at least 6 characters', 'error');
      return;
    }
    setIsProvisioningAuth(true);
    try {
      const fn = httpsCallable(functions, 'createEmployeeAuthAccount');
      await fn({
        email: authProvisionForm.email,
        password: authProvisionForm.password,
        userId: authModalEmp.linkedUserId || '',
      });
      setAuthModalEmp(null);
      showToast(
        isAr
          ? `تم تفعيل الدخول بكلمة المرور للبريد ${authProvisionForm.email} ✓`
          : `Password login provisioned for ${authProvisionForm.email} ✓`
      );
    } catch (err) {
      console.error('Provision auth failed:', err);
      showToast(err?.message || (isAr ? 'تعذر تفعيل كلمة المرور' : 'Failed provisioning login'), 'error');
    } finally {
      setIsProvisioningAuth(false);
    }
  };

  if (isCreatingWizard) {
    return (
      <CreateEmployeeWizard
        allEmployees={employees}
        departments={departments}
        users={users}
        currentUser={currentUser}
        permissions={permissions}
        isAr={isAr}
        onCancel={() => setIsCreatingWizard(false)}
        onCreated={(newEmpId) => {
          setIsCreatingWizard(false);
          if (newEmpId) setSelectedProfileEmpId(newEmpId);
        }}
      />
    );
  }

  if (selectedProfileEmp && !isModalOpen) {
    return (
      <EmployeeProfileView
        employee={selectedProfileEmp}
        allEmployees={employees}
        departments={departments}
        deptById={deptById}
        onBack={() => setSelectedProfileEmpId('')}
        onEditBasic={(emp) => openEditModal(emp)}
        currentUser={currentUser}
        permissions={permissions}
        isAr={isAr}
        canEdit={canEdit}
      />
    );
  }

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
      {toastMsg && (
        <div
          className={`fixed bottom-5 end-5 z-50 px-4 py-2.5 rounded-2xl shadow-xl text-xs font-black flex items-center gap-2 border ${
            toastMsg.type === 'error'
              ? 'bg-rose-900 text-white border-rose-700'
              : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg.message}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-500">{isAr ? 'إجمالي النشطين' : 'Total Active Staff'}</div>
          <div className="font-mono text-2xl font-black text-slate-900 mt-0.5">{kpis.total}</div>
        </div>
        <div className="bg-emerald-50/60 rounded-2xl border border-emerald-200 p-3 shadow-2xs">
          <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
            <UserCheck className="w-3.5 h-3.5" />
            <span>{isAr ? 'مستخدمو النظام' : 'System Users'}</span>
          </div>
          <div className="font-mono text-2xl font-black text-emerald-900 mt-0.5">{kpis.systemUsers}</div>
        </div>
        <div className="bg-amber-50/60 rounded-2xl border border-amber-200 p-3 shadow-2xs">
          <div className="text-[11px] font-bold text-amber-800 flex items-center gap-1">
            <HardHat className="w-3.5 h-3.5" />
            <span>{isAr ? 'عمالة غير مستخدمة للنظام' : 'Non-System Workers'}</span>
          </div>
          <div className="font-mono text-2xl font-black text-amber-900 mt-0.5">{kpis.nonSystemWorkers}</div>
        </div>
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-3 shadow-2xs">
          <div className="text-[11px] font-bold text-slate-600">{isAr ? 'بدون قسم محدد' : 'Unassigned Dept'}</div>
          <div className="font-mono text-2xl font-black text-slate-800 mt-0.5">{kpis.unassignedDept}</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <FilterToggleButton
            isOpen={isFiltersOpen}
            onClick={() => setIsFiltersOpen((prev) => !prev)}
            activeCount={
              (searchTerm.trim() ? 1 : 0) +
              (deptFilter !== 'all' ? 1 : 0) +
              (accessFilter !== 'all' ? 1 : 0) +
              (tagFilter !== 'all' ? 1 : 0) +
              (statusFilter !== 'active' ? 1 : 0)
            }
            isAr={isAr}
            size="sm"
          />

          <button
            type="button"
            onClick={() => setOnboardingPrintEmp({})}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
            title={isAr ? 'طباعة استمارة تعيين فارغة' : 'Print blank onboarding form'}
          >
            <Briefcase className="w-3.5 h-3.5 text-brand-600" />
            <span>{isAr ? 'استمارة التعيين' : 'Onboarding Form'}</span>
          </button>

          {canCheckDocExpiry && (
            <button
              type="button"
              disabled={isCheckingDocs}
              onClick={handleCheckExpiringDocs}
              className={`px-3 py-1.5 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                docExpirySummary.expired.length > 0
                  ? 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-800'
                  : docExpirySummary.expiringSoon.length > 0
                    ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {isCheckingDocs ? <PeacockLoader size="xxs" inline /> : <Briefcase className="w-3.5 h-3.5" />}
              <span>
                {isAr
                  ? `فحص المستندات${docExpirySummary.totalFlagged > 0 ? ` (${docExpirySummary.totalFlagged})` : ''}`
                  : `Check Docs${docExpirySummary.totalFlagged > 0 ? ` (${docExpirySummary.totalFlagged})` : ''}`}
              </span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={() => setIsCreatingWizard(true)}
              className="px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إضافة موظف / عامل' : 'Add Staff / Worker'}</span>
            </button>
          )}
        </div>

        {isFiltersOpen && (
          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث بالاسم، الكود، الهاتف، المسمى...' : 'Search name, code, phone, title...'}
                className="w-full ps-9 pe-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl outline-none focus:border-teal-500"
              />
            </div>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'كل الأقسام' : 'All Departments'}</option>
              <option value="unassigned">{isAr ? 'بدون قسم' : 'Unassigned'}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {isAr ? d.nameAr : d.nameEn || d.nameAr}
                </option>
              ))}
            </select>

            <select
              value={accessFilter}
              onChange={(e) => setAccessFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'الكل (مستخدمين + عمالة)' : 'All Personnel'}</option>
              <option value="system">{isAr ? 'مستخدمو النظام فقط' : 'System Users Only'}</option>
              <option value="worker">{isAr ? 'العمالة فقط (بدون حساب)' : 'Non-System Workers Only'}</option>
            </select>

            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'كل التصنيفات التشغيلية' : 'All Operational Tags'}</option>
              {OPERATIONAL_TAGS.map((t) => (
                <option key={t.id} value={t.id}>
                  {isAr ? t.labelAr : t.labelEn}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="active">{isAr ? 'النشطين فقط' : 'Active Only'}</option>
              <option value="inactive">{isAr ? 'الموقوفين' : 'Inactive'}</option>
              <option value="all">{isAr ? 'الكل' : 'All Statuses'}</option>
            </select>
          </div>
        )}
      </div>

      {/* Staff Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xs overflow-x-auto">
        <table className="w-full text-xs text-start border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
              <th className="py-3 px-4 text-start">{isAr ? 'الموظف' : 'Employee'}</th>
              <th className="py-3 px-3 text-start">{isAr ? 'القسم والمسمى' : 'Department & Title'}</th>
              <th className="py-3 px-3 text-start">{isAr ? 'المدير المباشر' : 'Direct Manager'}</th>
              <th className="py-3 px-3 text-start">{isAr ? 'تاريخ الالتحاق والمدة' : 'Join Date & Tenure'}</th>
              <th className="py-3 px-3 text-start">{isAr ? 'التعاقد والوردية' : 'Contract & Shift'}</th>
              <th className="py-3 px-3 text-center">{isAr ? 'الحالة والتنبيهات' : 'Status & Alerts'}</th>
              <th className="py-3 px-4 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400 font-bold">
                  {isAr ? 'لا توجد سجلات مطابقة لمعايير البحث.' : 'No matching personnel records.'}
                </td>
              </tr>
            ) : (
              filteredEmployees.map((emp) => {
                const empDeptIds = getRecordDepartmentIds(emp, departments);
                const empDepts = empDeptIds.map((id) => deptById[id]).filter(Boolean);
                const isInactive = emp.status === 'inactive' || emp.isActive === false;
                const empHr = normalizeHrProfile(emp);
                const managerObjs = getEmployeeManagerIds(emp)
                  .map((mid) => empById[mid])
                  .filter(Boolean);
                const contractLabels = {
                  full_time: isAr ? 'دوام كامل' : 'Full Time',
                  part_time: isAr ? 'دوام جزئي' : 'Part Time',
                  contract: isAr ? 'عقد محدد' : 'Contract',
                  daily: isAr ? 'يومية' : 'Daily',
                  contractor: isAr ? 'متعاقد' : 'Contractor',
                };
                const joinDate = empHr.joinDate || empHr.hireDate || '';
                const docAlert = docExpirySummary.byEmployeeId[emp.id];

                return (
                  <tr
                    key={emp.id}
                    onClick={() => setSelectedProfileEmpId(emp.id)}
                    className={`hover:bg-brand-50/40 cursor-pointer transition ${isInactive ? 'opacity-60' : ''}`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-black text-slate-900 text-[13px]">
                        {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                      </div>
                      <div className="font-mono text-[10px] font-semibold text-slate-400 mt-0.5">
                        {emp.employeeCode || emp.id}
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      {empDepts.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {empDepts.map((dept) => {
                            const dTheme = DEPARTMENT_COLOR_MAP[dept.color] || DEPARTMENT_COLOR_MAP.slate;
                            return (
                              <span
                                key={dept.id}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-black ${dTheme.badge}`}
                              >
                                <Building2 className="w-3 h-3" />
                                <span>{isAr ? dept.nameAr : dept.nameEn || dept.nameAr}</span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-400">
                          {emp.departmentNameAr || (isAr ? '— بدون قسم —' : '— Unassigned —')}
                        </span>
                      )}
                      {empHr.jobTitle && <div className="text-[11px] text-slate-600 font-semibold mt-0.5">{empHr.jobTitle}</div>}
                    </td>

                    <td className="py-3 px-3 text-[11px] font-semibold text-slate-700">
                      {managerObjs.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {managerObjs.map((m) => (
                            <span
                              key={m.id}
                              className="px-1.5 py-0.2 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold"
                            >
                              {isAr ? m.nameAr || m.nameEn : m.nameEn || m.nameAr}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {joinDate ? (
                        <>
                          <div className="font-mono text-[11px] font-bold text-slate-800">{joinDate}</div>
                          <div className="text-[10px] font-semibold text-slate-500">{formatTenure(joinDate, isAr)}</div>
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-[11px]">
                      <div className="font-bold text-slate-700">
                        {contractLabels[empHr.contractType] || (isAr ? 'دوام كامل' : 'Full Time')}
                      </div>
                      {empHr.shiftType && <div className="text-[10px] text-slate-500 font-medium">{empHr.shiftType}</div>}
                    </td>

                    <td className="py-3 px-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                            isInactive
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {isInactive ? (isAr ? 'موقوف' : 'Inactive') : (isAr ? 'نشط' : 'Active')}
                        </span>
                        {docAlert?.expiredCount > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-extrabold whitespace-nowrap">
                            {isAr ? `${docAlert.expiredCount} منتهي` : `${docAlert.expiredCount} expired`}
                          </span>
                        )}
                        {docAlert?.expiringCount > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-extrabold whitespace-nowrap">
                            {isAr ? `${docAlert.expiringCount} للتجديد` : `${docAlert.expiringCount} expiring`}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <RowActionMenu
                          isAr={isAr}
                          items={[
                            {
                              key: 'password',
                              label: isAr ? 'تعيين كلمة المرور' : 'Set Password',
                              icon: KeyRound,
                              tone: 'warning',
                              hidden: !(emp.isSystemUser && emp.linkedUserId && (emp.email || emp.secondaryEmail) && isGeneralAdmin),
                              onClick: () => openProvisionAuthModal(emp),
                            },
                            {
                              key: 'perms',
                              label: isAr ? 'تخصيص الصلاحيات' : 'Customize Permissions',
                              icon: ShieldCheck,
                              tone: 'primary',
                              hidden: !(emp.isSystemUser && emp.linkedUserId && !emp.isGeneralAdmin && isGeneralAdmin),
                              onClick: () => setPermModalUserId(emp.linkedUserId),
                            },
                            {
                              key: 'edit',
                              label: isAr ? 'تعديل' : 'Edit',
                              icon: Edit2,
                              tone: 'info',
                              hidden: !canEdit,
                              onClick: () => openEditModal(emp),
                            },
                            {
                              key: 'delete',
                              label: isAr ? 'حذف' : 'Delete',
                              icon: Trash2,
                              tone: 'danger',
                              dividerBefore: true,
                              hidden: !(canDelete && !emp.isGeneralAdmin),
                              onClick: () => handleDeleteEmployee(emp),
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Employee Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isSaving && setIsModalOpen(false)}
        >
          <form
            onSubmit={handleSaveEmployee}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-400" />
                <h3 className="text-sm font-black">
                  {editingEmpId
                    ? (isAr ? 'تعديل ملف موظف / عامل' : 'Edit Staff / Worker Profile')
                    : (isAr ? 'إضافة موظف / عامل جديد' : 'Add New Staff / Worker')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
              {/* Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الكود الوظيفي' : 'Employee Code'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={formData.employeeCode}
                    onChange={(e) => setFormData({ ...formData, employeeCode: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم (عربي) *' : 'Name (Ar) *'}</label>
                  <input
                    type="text"
                    required
                    value={formData.nameAr}
                    onChange={(e) => setFormData({ ...formData, nameAr: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'الاسم (إنجليزي)' : 'Name (En)'}</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={formData.nameEn}
                    onChange={(e) => setFormData({ ...formData, nameEn: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                  />
                </div>
              </div>

              {/* Multi-Department Selector */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-bold text-slate-700">
                    {isAr ? 'الأقسام / الإدارات (يمكن اختيار أكثر من قسم):' : 'Departments (multi-select supported):'}
                  </label>
                  <span className="text-[10px] font-bold text-indigo-700">
                    {(formData.departmentIds || []).length} {isAr ? 'مختار' : 'selected'}
                  </span>
                </div>
                {departments.length === 0 ? (
                  <div className="text-[11px] text-slate-400 font-bold">
                    {isAr ? 'لا توجد أقسام مسجلة بعد — أنشئ الأقسام من تبويب الأقسام.' : 'No departments configured yet.'}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {departments.map((d) => {
                      const active = (formData.departmentIds || []).includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleDepartment(d.id)}
                          className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          <Building2 className="w-3 h-3 shrink-0" />
                          <span>{isAr ? d.nameAr : d.nameEn || d.nameAr}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Title & Contact */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'المسمى الوظيفي' : 'Job Title'}</label>
                  <input
                    type="text"
                    value={formData.jobTitle}
                    onChange={(e) => setFormData({ ...formData, jobTitle: e.target.value })}
                    placeholder={isAr ? 'مثال: سائق / أمين مخزن تام' : 'e.g., Driver / FG Keeper'}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isAr ? 'رقم الهاتف' : 'Phone'}</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="font-bold text-slate-700">
                      {isAr ? 'البريد الإلكتروني الأساسي (دخول 1)' : 'Primary Login Email (1)'}
                      {formData.isSystemUser && !formData.secondaryEmail.trim() && (
                        <span className="text-rose-600 ms-1">*</span>
                      )}
                    </label>
                    {formData.email.trim().includes('@') && (
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          isGoogleEmailAddress(formData.email)
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {isGoogleEmailAddress(formData.email)
                          ? (isAr ? 'Google' : 'Google')
                          : (isAr ? 'نطاق غير Google' : 'Non-Google')}
                      </span>
                    )}
                  </div>
                  <input
                    type="email"
                    dir="ltr"
                    required={formData.isSystemUser && !formData.secondaryEmail.trim()}
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="user@gmail.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="font-bold text-slate-700">
                      {isAr ? 'البريد البديل للشركة (دخول 2 — اختياري)' : 'Secondary Email (2 — Optional)'}
                    </label>
                    {formData.secondaryEmail.trim().includes('@') && (
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          isGoogleEmailAddress(formData.secondaryEmail)
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {isGoogleEmailAddress(formData.secondaryEmail)
                          ? (isAr ? 'Google' : 'Google')
                          : (isAr ? 'نطاق غير Google' : 'Non-Google')}
                      </span>
                    )}
                  </div>
                  <input
                    type="email"
                    dir="ltr"
                    required={formData.isSystemUser && !formData.email.trim()}
                    value={formData.secondaryEmail}
                    onChange={(e) => setFormData({ ...formData, secondaryEmail: e.target.value })}
                    placeholder="user@altawoos.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              {formData.isSystemUser && !formData.email.trim() && !formData.secondaryEmail.trim() && (
                <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                  {isAr
                    ? 'يلزم إدخال بريد إلكتروني واحد على الأقل (الأساسي أو البديل) لإنشاء مستخدم نظام.'
                    : 'At least 1 valid email address (Primary or Secondary) is required to create a system user.'}
                </div>
              )}

              {/* Operational Tags */}
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  {isAr ? 'التصنيفات التشغيلية (تستخدم في الشاحنات، التحميل، الإنتاج):' : 'Operational Tags (used across Fleet, Dispatch & Production):'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {OPERATIONAL_TAGS.map((tag) => {
                    const active = formData.operationalTags.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => toggleTag(tag.id)}
                        className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {isAr ? tag.labelAr : tag.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* System Access Toggle */}
              <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canManageSystemAccess}
                      checked={formData.isSystemUser}
                      onChange={(e) => setFormData({ ...formData, isSystemUser: e.target.checked })}
                      className="w-4 h-4 rounded border-emerald-400 text-emerald-600"
                    />
                    <span className="font-black text-emerald-950">
                      {isAr ? 'مستخدم للنظام (يمتلك حساب دخول وصلاحيات)' : 'System User (Has ERP Login & Permissions)'}
                    </span>
                  </label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                  >
                    <option value="active">{isAr ? 'نشط' : 'Active'}</option>
                    <option value="inactive">{isAr ? 'موقوف' : 'Inactive'}</option>
                  </select>
                </div>

                {formData.isSystemUser && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block font-bold text-emerald-900 mb-1">
                        {isAr ? 'مستوى الحساب' : 'Account Role'}
                      </label>
                      <select
                        disabled={!isGeneralAdmin}
                        value={formData.role}
                        onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                        className="w-full px-3 py-1.5 border border-emerald-300 rounded-xl bg-white font-bold"
                      >
                        <option value="standard">{isAr ? 'مستخدم قياسي (يرث صلاحيات القسم)' : 'Standard (Inherits Dept Permissions)'}</option>
                        <option value="general_admin">{isAr ? 'مدير عام للنظام (كامل الصلاحيات)' : 'General Admin (Full Access)'}</option>
                      </select>
                    </div>
                    <div className="flex items-end text-[11px] text-emerald-800 font-medium">
                      {isAr
                        ? 'يرث المستخدم صلاحيات قسمه تلقائياً، ويمكن تخصيص أي صلاحية فردية له من مصفوفة الصلاحيات.'
                        : 'Automatically inherits Department permissions; individual overrides can be customized anytime.'}
                    </div>
                  </div>
                )}

                {isGeneralAdmin && formData.isSystemUser && detectedNonGoogleEmails.length > 0 && (
                  <div className="mt-2 p-3 rounded-xl bg-amber-50/90 border border-amber-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-amber-950">
                        <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                        <span>
                          {isAr
                            ? 'تم اكتشاف بريد شركة (غير Google) — ربط كلمة مرور الدخول'
                            : 'Non-Google Company Email Detected — Link Initial Password'}
                        </span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-amber-900 mb-1">
                          {isAr ? 'البريد المستهدف لكلمة المرور' : 'Password Login Email'}
                        </label>
                        {detectedNonGoogleEmails.length > 1 ? (
                          <select
                            value={
                              detectedNonGoogleEmails.includes(formData.passwordTargetEmail)
                                ? formData.passwordTargetEmail
                                : detectedNonGoogleEmails[0]
                            }
                            onChange={(e) => setFormData({ ...formData, passwordTargetEmail: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded-xl border border-amber-300 bg-white font-mono text-[11px] font-bold"
                          >
                            {detectedNonGoogleEmails.map((em) => (
                              <option key={em} value={em}>
                                {em}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="px-2.5 py-1.5 rounded-xl border border-amber-200 bg-white/80 font-mono text-[11px] font-bold text-slate-800 truncate" dir="ltr">
                            {detectedNonGoogleEmails[0]}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-amber-900 mb-1">
                          {isAr
                            ? (editingEmpId ? 'كلمة مرور جديدة (اختياري، ≥6 أحرف)' : 'كلمة المرور الأولية (≥6 أحرف)')
                            : (editingEmpId ? 'Reset Password (optional, min 6)' : 'Initial Password (min 6 chars)')}
                        </label>
                        <div className="relative">
                          <input
                            type={showInitialPassword ? 'text' : 'password'}
                            dir="ltr"
                            minLength={6}
                            value={formData.initialPassword}
                            onChange={(e) => setFormData({ ...formData, initialPassword: e.target.value })}
                            placeholder={editingEmpId ? '••••••••' : 'Min 6 chars'}
                            className="w-full pe-8 ps-2.5 py-1.5 rounded-xl border border-amber-300 bg-white font-mono text-[11px]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowInitialPassword((v) => !v)}
                            className="p-1 text-slate-400 hover:text-slate-700 absolute end-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                            aria-label="Toggle password visibility"
                          >
                            {showInitialPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Dynamic Multi-Gmail Editor inside Edit Modal */}
              <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70">
                <MultiLoginEmailsEditor
                  emails={formData.loginEmails || []}
                  onChange={(nextList) =>
                    setFormData((prev) => ({
                      ...prev,
                      loginEmails: nextList,
                      email: nextList[0] || '',
                      secondaryEmail: nextList[1] || '',
                    }))
                  }
                  isAr={isAr}
                />
              </div>

              {/* All HR Profile Sections Accessible Directly in Edit Modal */}
              <EmployeeProfileSections
                hrProfile={normalizeHrProfile({ hrProfile: formData.hrProfile })}
                onChangeHrProfile={(nextHr) =>
                  setFormData((prev) => ({
                    ...prev,
                    jobTitle: nextHr.jobTitle || prev.jobTitle,
                    hrProfile: nextHr,
                  }))
                }
                isAr={isAr}
                currentUser={currentUser}
                permissions={permissions}
                employeeId={editingEmpId || formData.employeeCode || ''}
                showPromotionEntry={true}
              />
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-black shadow-sm inline-flex items-center gap-2 cursor-pointer"
              >
                {isSaving && <PeacockLoader size="xxs" inline variant="white" />}
                <span>{isSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ البيانات' : 'Save Staff Profile')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Individual User Permission Overrides Modal */}
      {permModalUserId && (
        <ScopedPermissionMatrixModal
          isOpen={Boolean(permModalUserId)}
          onClose={() => setPermModalUserId(null)}
          scopeType="all"
          targetKey="all"
          initialMode="users"
          initialUserId={permModalUserId}
          currentUser={currentUser}
          usersList={users}
          departmentsList={departments}
        />
      )}

      {/* Full 3-Layer Permissions Matrix (Departments + User Overrides) */}
      {isFullMatrixOpen && (
        <ScopedPermissionMatrixModal
          isOpen={isFullMatrixOpen}
          onClose={() => setIsFullMatrixOpen(false)}
          scopeType="all"
          targetKey="all"
          initialMode="departments"
          currentUser={currentUser}
          usersList={users}
          departmentsList={departments}
        />
      )}

      {/* Email/Password Provisioning Modal (Custom Domain & Gmail Password Setup) */}
      {authModalEmp && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setAuthModalEmp(null)}>
          <form
            dir={isAr ? 'rtl' : 'ltr'}
            onSubmit={handleProvisionAuthPassword}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-black text-sm">
                <KeyRound className="w-4 h-4 text-amber-300" />
                <span>{isAr ? 'تعيين كلمة مرور الدخول' : 'Provision Email/Password Login'}</span>
              </div>
              <button type="button" onClick={() => setAuthModalEmp(null)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="font-bold text-slate-800">
                {authModalEmp.nameAr || authModalEmp.name}
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">
                  {isAr ? 'اختر البريد المرتبط:' : 'Select Linked Email:'}
                </label>
                <select
                  value={authProvisionForm.email}
                  onChange={(e) => setAuthProvisionForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono bg-white font-bold"
                >
                  {[authModalEmp.email, authModalEmp.secondaryEmail]
                    .filter(Boolean)
                    .map((em) => (
                      <option key={em} value={em}>
                        {em}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">
                  {isAr ? 'كلمة المرور (6 أحرف فأكثر):' : 'Password (min 6 characters):'}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  required
                  minLength={6}
                  value={authProvisionForm.password}
                  onChange={(e) => setAuthProvisionForm((p) => ({ ...p, password: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAuthModalEmp(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 text-slate-800 font-bold cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isProvisioningAuth}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black cursor-pointer disabled:opacity-50"
              >
                {isProvisioningAuth ? (isAr ? 'جاري التفعيل...' : 'Saving...') : (isAr ? 'تفعيل كلمة المرور' : 'Save Password')}
              </button>
            </div>
          </form>
        </div>
      )}

      <OnboardingFormPrintSlip
        isOpen={Boolean(onboardingPrintEmp)}
        onClose={() => setOnboardingPrintEmp(null)}
        employee={onboardingPrintEmp && onboardingPrintEmp.id ? onboardingPrintEmp : null}
        initialIsAr={isAr}
      />
    </div>
  );
}
