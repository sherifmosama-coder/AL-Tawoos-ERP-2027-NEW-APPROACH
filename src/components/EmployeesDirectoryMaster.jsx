import RowActionMenu from './RowActionMenu';
import { RowCommentButton } from './comments';
import { useRecordDeepLinkTarget } from '../hooks/useRecordDeepLinkTarget';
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
  User,
  FileSpreadsheet,
} from 'lucide-react';
import EmployeeProfileModal from './hr/EmployeeProfileModal';
import EmployeeBulkImportPage from './hr/EmployeeBulkImportPage.jsx';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import { canAccessAction } from '../config/appArchitecture.js';
import { getScopedHashParams, syncTabHashParams } from '../utils/urlRouting';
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
import HairlineEmptyState from './HairlineEmptyState';
import ScopedPermissionMatrixModal from './ScopedPermissionMatrixModal.jsx';
import FilterToggleButton from './FilterToggleButton.jsx';
import EmployeeFullEditor from './hr/EmployeeFullEditor.jsx';
import { formatTenure } from './hr/EmployeeProfileView.jsx';
import CreateEmployeeWizard from './hr/CreateEmployeeWizard.jsx';
import OnboardingFormPrintSlip from './hr/OnboardingFormPrintSlip.jsx';
import {
  getEmployeeCategoryMeta,
  formatEmployeeCodeWithCollar,
  normalizeHrProfile,
  evaluateAllEmployeesExpiringDocuments,
  getEmployeeManagerIds,
  deriveEmploymentStatus,
} from '../utils/hrHelpers.js';
import { createActionRequired } from '../utils/notificationEngine.js';
import { getNextSequentialId } from '../utils/sequentialId.js';
import { useNotification } from '../context/NotificationContext';
import CopyableCode from './CopyableCode';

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
  const [viewProfileEmp, setViewProfileEmp] = useState(null);
  const [users, setUsers] = useState([]);

  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [accessFilter, setAccessFilter] = useState(initialAccessFilter || 'all'); // 'all' | 'system' | 'worker'
  const [tagFilter, setTagFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active'); // 'active' | 'inactive' | 'all'
  const [categoryFilter, setCategoryFilter] = useState('all'); // 'all' | 'basic' | 'pro'

  useRecordDeepLinkTarget({
    routeTabId: 'employees',
    extraIdParams: ['empId'],
    loading: employees.length === 0,
    hasRecord: (id) => employees.some((e) => e.id === id),
    onRevealRecord: () => {
      const hadFilters = Boolean(
        searchTerm.trim() ||
          deptFilter !== 'all' ||
          accessFilter !== 'all' ||
          tagFilter !== 'all' ||
          statusFilter !== 'all' ||
          categoryFilter !== 'all'
      );
      setSearchTerm('');
      setDeptFilter('all');
      setAccessFilter('all');
      setTagFilter('all');
      setStatusFilter('all');
      setCategoryFilter('all');
      if (hadFilters) {
        showToast?.(isAr ? 'تم مسح الفلاتر لإظهار الموظف' : 'Filters cleared to show the target employee', 'info');
      }
    },
  });
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);

  useEffect(() => {
    setAccessFilter(initialAccessFilter || 'all');
  }, [initialAccessFilter]);

  // Deep-link support for employee profile modal (`#employees?module=hr&empId=<id>`)
  useEffect(() => {
    const syncFromHash = () => {
      const sp = getScopedHashParams(['employees', 'users', 'production_workers']);
      const empId = sp.get('empId') || '';
      if (!empId) return;
      const found = employees.find((e) => e.id === empId);
      if (found) setViewProfileEmp(found);
    };
    if (employees.length > 0) syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [employees]);

  const setProfileEmpWithHash = (emp) => {
    setViewProfileEmp(emp);
    syncTabHashParams(['employees', 'users', 'production_workers'], 'hr', (params) => {
      if (emp?.id) params.set('empId', emp.id);
      else params.delete('empId');
    });
  };

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(() => {
    const sp = getScopedHashParams(['employees', 'users', 'production_workers']);
    return sp.get('subTab') === 'bulk_import' || sp.get('subtab') === 'bulk_import';
  });
  const [bulkImportInitialFile, setBulkImportInitialFile] = useState(null);
  const bulkAttachInputRef = React.useRef(null);

  useEffect(() => {
    const onHash = () => {
      const sp = getScopedHashParams(['employees', 'users', 'production_workers']);
      const want = sp.get('subTab') === 'bulk_import' || sp.get('subtab') === 'bulk_import';
      setIsBulkImportOpen(want);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const openBulkImport = (file = null) => {
    setBulkImportInitialFile(file);
    setIsBulkImportOpen(true);
    syncTabHashParams(['employees', 'users', 'production_workers'], 'hr', (params) => {
      params.set('subTab', 'bulk_import');
    });
  };

  const closeBulkImport = () => {
    setBulkImportInitialFile(null);
    setIsBulkImportOpen(false);
    syncTabHashParams(['employees', 'users', 'production_workers'], 'hr', (params) => {
      params.delete('subTab');
      params.delete('subtab');
    });
  };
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

      const todayStr = new Date().toISOString().slice(0, 10);
      const flaggedSlice = [...res.expired, ...res.expiringSoon].slice(0, 8);
      const previewLinesAr = flaggedSlice
        .map((d) =>
          `• ${d.employeeNameAr} — ${d.docLabelAr}: ${d.status === 'expired' ? `منتهي منذ ${Math.abs(d.daysRemaining)} يوم` : `ينتهي خلال ${d.daysRemaining} يوم`}`
        )
        .join('\n');
      const previewLinesEn = flaggedSlice
        .map((d) =>
          `• ${d.employeeNameEn} — ${d.docLabelEn}: ${d.status === 'expired' ? `expired ${Math.abs(d.daysRemaining)}d ago` : `expires in ${d.daysRemaining}d`}`
        )
        .join('\n');
      const previewLines = isAr ? previewLinesAr : previewLinesEn;
      const docId = `hr_doc_expiry_${todayStr}`;
      const highlightId = flaggedSlice[0]?.employeeId || docId;

      await createActionRequired({
        actionType: 'hr_document_expiring',
        docId,
        docNumber: `HR-DOCS-${todayStr}`,
        title: `مستندات موظفين تحتاج تجديد (${res.expired.length} منتهي | ${res.expiringSoon.length} قريب الانتهاء)`,
        titleEn: `Employee Documents Need Renewal (${res.expired.length} expired | ${res.expiringSoon.length} expiring)`,
        message: previewLinesAr,
        messageEn: previewLinesEn,
        targetModule: 'hr',
        targetTab: 'employees',
        highlightId,
        targetRoles: ['general_admin'],
        includeGeneralAdmins: true,
        createdBy: currentUser?.id || 'system',
        createdByName: currentUser?.nameAr || currentUser?.name || 'System',
        metadata: {
          priority: res.expired.length > 0 ? 'high' : 'normal',
          expiredCount: res.expired.length,
          expiringSoonCount: res.expiringSoon.length,
          totalFlagged: res.totalFlagged,
        },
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
      const empCat = emp.hrProfile?.employeeCategory === 'pro' || emp.employeeCategory === 'pro' ? 'pro' : 'basic';
      if (categoryFilter !== 'all' && empCat !== categoryFilter) return false;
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
  }, [employees, searchTerm, deptFilter, accessFilter, tagFilter, statusFilter, categoryFilter]);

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
    const nextCode = getNextSequentialId(employees, {
      prefix: 'EMP-',
      regex: /^(?:EMP|WOR)-(\d+)$/i,
      field: ['employeeCode', 'id'],
      pad: 3,
    });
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
      };

      const userPayload = isSys && linkedUid ? {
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
      } : null;

      const upsertEmpFn = httpsCallable(functions, 'hrUpsertEmployeeAndUser');
      await upsertEmpFn({
        empId,
        isNew: !editingEmpId,
        empPayload,
        userPayload,
        deactivateLinkedUserId: !isSys && linkedUid ? linkedUid : null,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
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
      const delEmpFn = httpsCallable(functions, 'hrDeleteEmployee');
      await delEmpFn({
        empId: emp.id,
        currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr } : null,
      });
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

  if (isGeneralAdmin && isBulkImportOpen) {
    return (
      <EmployeeBulkImportPage
        employees={employees}
        departments={departments}
        currentUser={currentUser}
        isAr={isAr}
        initialFile={bulkImportInitialFile}
        onBack={closeBulkImport}
      />
    );
  }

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

  if (selectedProfileEmp) {
    return (
      <EmployeeFullEditor
        employee={selectedProfileEmp}
        allEmployees={employees}
        departments={departments}
        users={users}
        currentUser={currentUser}
        permissions={permissions}
        isAr={isAr}
        canEdit={canEdit}
        onBack={() => setSelectedProfileEmpId('')}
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
        <div
          className="bg-white rounded-2xl border border-slate-200 p-3 shadow-2xs"
          title={isAr ? 'إجمالي الموظفين والعمالة النشطين' : 'Total active employees and workers'}
        >
          <div className="text-[11px] font-bold text-slate-500">{isAr ? 'النشطون' : 'Active Staff'}</div>
          <div className="font-mono text-2xl font-black text-slate-900 mt-0.5">{kpis.total}</div>
        </div>
        <div
          className="bg-emerald-50/60 rounded-2xl border border-emerald-200 p-3 shadow-2xs"
          title={isAr ? 'موظفون لديهم حساب دخول للنظام' : 'Staff with system login accounts'}
        >
          <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
            <UserCheck className="w-3.5 h-3.5" />
            <span>{isAr ? 'مستخدمو النظام' : 'System Users'}</span>
          </div>
          <div className="font-mono text-2xl font-black text-emerald-900 mt-0.5">{kpis.systemUsers}</div>
        </div>
        <div
          className="bg-amber-50/60 rounded-2xl border border-amber-200 p-3 shadow-2xs"
          title={isAr ? 'عمالة غير مستخدمة للنظام (بدون حساب دخول)' : 'Non-system workers without login accounts'}
        >
          <div className="text-[11px] font-bold text-amber-800 flex items-center gap-1">
            <HardHat className="w-3.5 h-3.5" />
            <span>{isAr ? 'بدون حساب' : 'No Account'}</span>
          </div>
          <div className="font-mono text-2xl font-black text-amber-900 mt-0.5">{kpis.nonSystemWorkers}</div>
        </div>
        <div
          className="bg-slate-50 rounded-2xl border border-slate-200 p-3 shadow-2xs"
          title={isAr ? 'موظفون بدون قسم محدد' : 'Staff without an assigned department'}
        >
          <div className="text-[11px] font-bold text-slate-600">{isAr ? 'بدون قسم' : 'Unassigned'}</div>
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
              (statusFilter !== 'active' ? 1 : 0) +
              (categoryFilter !== 'all' ? 1 : 0)
            }
            isAr={isAr}
            size="sm"
          />

          {isGeneralAdmin && (
            <>
              <input
                ref={bulkAttachInputRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) openBulkImport(f);
                }}
              />
              <button
                type="button"
                onClick={() => openBulkImport(null)}
                className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer"
                title={isAr ? 'استيراد الموظفين عبر Excel (قالب / تصدير / تحقق)' : 'Bulk import employees via Excel (template / export / validate)'}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{isAr ? 'استيراد Excel' : 'Bulk Excel Import'}</span>
              </button>
              <button
                type="button"
                onClick={() => bulkAttachInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-black inline-flex items-center gap-1 transition cursor-pointer"
                title={isAr ? 'إرفاق ملف Excel والانتقال مباشرة لصفحة التحقق' : 'Attach Excel file and jump straight to validation page'}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAr ? 'رفع ملف' : 'Attach .xlsx'}</span>
              </button>
            </>
          )}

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
              title={isAr ? 'فحص صلاحية المستندات وإرسال تنبيه التجديد' : 'Check renewable document expiries and send renewal alert'}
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

          {canCreate && !employees.some((e) => e.id === 'RENTAL-DRIVER-DEFAULT' || e.isRentalPlaceholder) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const fn = httpsCallable(functions, 'hrSeedRentalPlaceholderAssets');
                  await fn({ currentUser });
                  toast?.success?.(isAr ? 'تم إضافة سائق وسيارة الإيجار.' : 'Rental driver & vehicle seeded.');
                } catch (err) {
                  toast?.error?.(err?.message || (isAr ? 'تعذر الإضافة.' : 'Failed to seed.'));
                }
              }}
              title={isAr ? 'إضافة سائق وسيارة إيجار مستبعدين من الرواتب والعمولات' : 'Seed Rental Driver & Vehicle placeholders (excluded from payroll & commissions)'}
              className="px-3 py-1.5 rounded-xl border border-dashed border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <span>{isAr ? '+ سائق إيجار' : '+ Rental Driver'}</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={() => setIsCreatingWizard(true)}
              title={isAr ? 'إضافة موظف أو عامل جديد' : 'Add new staff member or worker'}
              className="px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'إضافة موظف' : 'Add Staff'}</span>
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
                placeholder={isAr ? 'بحث...' : 'Search...'}
                title={isAr ? 'بحث بالاسم، الكود، الهاتف أو المسمى الوظيفي' : 'Search by name, code, phone, or job title'}
                className="w-full ps-9 pe-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl outline-none focus:border-teal-500"
              />
            </div>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              title={isAr ? 'تصفية حسب القسم' : 'Filter by department'}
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
              title={isAr ? 'تصفية حسب صلاحية الدخول للنظام' : 'Filter by system login access'}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'الكل' : 'All Staff'}</option>
              <option value="system">{isAr ? 'مستخدمو النظام' : 'System Users'}</option>
              <option value="worker">{isAr ? 'بدون حساب' : 'No Account'}</option>
            </select>

            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              title={isAr ? 'تصفية حسب التصنيف التشغيلي' : 'Filter by operational tag'}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'كل التصنيفات' : 'All Tags'}</option>
              {OPERATIONAL_TAGS.map((t) => (
                <option key={t.id} value={t.id}>
                  {isAr ? t.labelAr : t.labelEn}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              title={isAr ? 'تصفية حسب حالة التوظيف' : 'Filter by employment status'}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="active">{isAr ? 'نشط' : 'Active'}</option>
              <option value="inactive">{isAr ? 'موقوف' : 'Inactive'}</option>
              <option value="all">{isAr ? 'الكل' : 'All'}</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              title={isAr ? 'تصفية حسب الفئة (EMP + WOR)' : 'Filter by collar type (EMP + WOR)'}
              className="px-3 py-1.5 text-xs font-bold border border-slate-200 rounded-xl bg-white"
            >
              <option value="all">{isAr ? 'كل الفئات' : 'All Categories'}</option>
              <option value="basic">{isAr ? 'عمال (WOR)' : 'Workers (WOR)'}</option>
              <option value="pro">{isAr ? 'موظفون (EMP)' : 'Staff (EMP)'}</option>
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
              <th className="py-3 px-3 text-start" title={isAr ? 'القسم والمسمى الوظيفي' : 'Department and job title'}>{isAr ? 'القسم / المسمى' : 'Dept / Title'}</th>
              <th className="py-3 px-3 text-start">{isAr ? 'المدير المباشر' : 'Direct Manager'}</th>
              <th className="py-3 px-3 text-start" title={isAr ? 'تاريخ الالتحاق ومدة الخدمة' : 'Join date and tenure'}>{isAr ? 'الالتحاق / المدة' : 'Join / Tenure'}</th>
              <th className="py-3 px-3 text-start" title={isAr ? 'نوع التعاقد والوردية' : 'Contract type and shift'}>{isAr ? 'التعاقد / الوردية' : 'Contract / Shift'}</th>
              <th className="py-3 px-3 text-center" title={isAr ? 'حالة التوظيف وتنبيهات المستندات' : 'Employment status and document expiry alerts'}>{isAr ? 'الحالة' : 'Status'}</th>
              <th className="py-3 px-4 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-4">
                  <HairlineEmptyState
                    compact
                    isAr={isAr}
                    title={isAr ? 'لا توجد سجلات' : 'No Records'}
                    subtitle={
                      isAr
                        ? 'لا توجد سجلات مطابقة لمعايير البحث'
                        : 'No matching personnel records'
                    }
                  />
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
                    id={`row-${emp.id}`}
                    data-comment-doc={emp.id}
                    data-highlight-id={emp.id}
                    data-comment-tab="employees"
                    data-comment-module="hr"
                    onClick={() => setSelectedProfileEmpId(emp.id)}
                    className={`cursor-pointer transition ${
                      emp.isRentalPlaceholder
                        ? 'bg-amber-50/70 hover:bg-amber-100/70'
                        : 'hover:bg-brand-50/40'
                    } ${isInactive ? 'opacity-60' : ''}`}
                  >
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-black text-slate-900 text-[13px]">
                          {isAr ? emp.nameAr || emp.nameEn : emp.nameEn || emp.nameAr}
                        </span>
                        {emp.isRentalPlaceholder && (
                          <span className="px-1.5 py-0.5 rounded-full border border-dashed border-amber-500 bg-amber-100 text-amber-900 text-[9px] font-black">
                            {isAr ? 'سائق إيجار · مستبعد' : 'Rental · Excluded'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap" dir="ltr">
                        {(() => {
                          const cat = getEmployeeCategoryMeta(empHr.employeeCategory);
                          const displayCode = formatEmployeeCodeWithCollar(emp.employeeCode || emp.id, empHr.employeeCategory);
                          return (
                            <CopyableCode
                              code={displayCode}
                              className={`px-1.5 py-0.5 rounded-md border ${cat.codeClass}`}
                            />
                          );
                        })()}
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
                          {emp.departmentNameAr || (isAr ? 'بدون قسم' : 'Unassigned')}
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
                        <RowCommentButton
                          docId={emp.id}
                          docNumber={emp.employeeCode || emp.id}
                          tab="employees"
                          module="hr"
                        />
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
                              key: 'profile',
                              label: isAr ? 'عرض الملف (قراءة فقط)' : 'View Profile',
                              icon: User,
                              tone: 'primary',
                              onClick: () => setProfileEmpWithHash(emp),
                            },
                            {
                              key: 'edit',
                              label: isAr ? 'تعديل' : 'Edit',
                              icon: Edit2,
                              tone: 'info',
                              hidden: !canEdit,
                              onClick: () => setSelectedProfileEmpId(emp.id),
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
              <div className="flex items-center gap-2 font-black text-sm" title={isAr ? 'تعيين كلمة مرور للدخول بالبريد الإلكتروني' : 'Provision email and password login'}>
                <KeyRound className="w-4 h-4 text-amber-300" />
                <span>{isAr ? 'كلمة مرور الدخول' : 'Login Password'}</span>
              </div>
              <button type="button" onClick={() => setAuthModalEmp(null)} className="text-slate-300 hover:text-white cursor-pointer" title={isAr ? 'إغلاق' : 'Close'} aria-label={isAr ? 'إغلاق' : 'Close'}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="font-bold text-slate-800">
                {authModalEmp.nameAr || authModalEmp.name}
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1" title={isAr ? 'اختر البريد الإلكتروني المرتبط بالحساب' : 'Select the linked login email'}>
                  {isAr ? 'البريد المرتبط' : 'Linked Email'}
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
                <label className="block font-bold text-slate-600 mb-1" title={isAr ? 'كلمة المرور (6 أحرف فأكثر)' : 'Password (minimum 6 characters)'}>
                  {isAr ? 'كلمة المرور' : 'Password'}
                </label>
                <input
                  type="password"
                  dir="ltr"
                  required
                  minLength={6}
                  title={isAr ? '6 أحرف فأكثر' : 'Minimum 6 characters'}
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
                {isProvisioningAuth ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ كلمة المرور' : 'Save Password')}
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

      {viewProfileEmp && (
        <EmployeeProfileModal
          isOpen={Boolean(viewProfileEmp)}
          onClose={() => setProfileEmpWithHash(null)}
          employee={viewProfileEmp}
          currentUser={currentUser}
          permissions={permissions}
          employeesList={employees}
          departmentsMap={Object.fromEntries(departments.map((d) => [d.id, d]))}
          onEdit={canEdit ? (emp) => setSelectedProfileEmpId(emp.id) : undefined}
        />
      )}
    </div>
  );
}
