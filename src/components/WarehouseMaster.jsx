import React, { useState, useEffect, useMemo } from 'react';
import RowActionMenu from './RowActionMenu';
import HairlineEmptyState from './HairlineEmptyState';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import { getNextSequentialId, assertDocDoesNotExist } from '../utils/sequentialId';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';
import {
  Warehouse,
  Search,
  Plus,
  Edit2,
  Trash2,
  Factory,
  Package,
  AlertOctagon,
  Wrench,
  CheckCircle2,
  X,
  UserCheck
} from 'lucide-react';
import FilterToggleButton from './FilterToggleButton';
import CopyableCode from './CopyableCode';
import { useNotification } from '../context/NotificationContext';

const CLASSIFICATION_OPTIONS = [
  { value: 'raw_materials', labelAr: 'خامات إنتاج', labelEn: 'Raw Materials', titleAr: 'مستودع خامات ومستلزمات إنتاج', titleEn: 'Raw Materials & Production Supplies Storage', defaultColor: '#059669' },
  { value: 'factory_floor', labelAr: 'صالة إنتاج', labelEn: 'Factory Floor', titleAr: 'صالة الإنتاج والتشغيل (WIP)', titleEn: 'Factory Floor & Work-In-Progress (WIP)', defaultColor: '#d97706' },
  { value: 'finished_goods', labelAr: 'منتج تام', labelEn: 'Finished Goods', titleAr: 'مستودع المنتج التام والتوزيع', titleEn: 'Finished Goods & Distribution Storage', defaultColor: '#2563eb' },
  { value: 'quarantine_scrap', labelAr: 'حجر وهالك', labelEn: 'Quarantine & Scrap', titleAr: 'مستودع حجر ومعيب وهالك', titleEn: 'Quarantine, Defective & Scrap Storage', defaultColor: '#dc2626' },
  { value: 'spare_parts', labelAr: 'قطع غيار', labelEn: 'Spare Parts', titleAr: 'مستودع قطع الغيار والمهمات', titleEn: 'Spare Parts & Maintenance Supplies', defaultColor: '#ea580c' },
];

const PRESET_COLORS = [
  '#059669', // Emerald
  '#0d9488', // Teal
  '#0284c7', // Sky Blue
  '#2563eb', // Royal Blue
  '#4f46e5', // Indigo
  '#7c3aed', // Purple
  '#d97706', // Amber
  '#ea580c', // Orange
  '#dc2626', // Red
  '#475569', // Slate
];

export default function WarehouseMaster({ currentUser = {}, permissions = {} }) {
  const { showAlert, showConfirm } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin';

  const [warehouses, setWarehouses] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [classificationFilter, setClassificationFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingWhId, setEditingWhId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const [formData, setFormData] = useState({
    id: '',
    code: '',
    nameAr: '',
    nameEn: '',
    classification: 'raw_materials',
    responsibleUserId: '',
    color: '#059669',
    isActive: true,
    excludeFromCompanyBalance: false,
  });

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // 1. Live subscribe to warehouses & users
  useEffect(() => {
    const unsubWh = onSnapshot(collection(db, 'warehouses'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (a.code || '').localeCompare(b.code || ''));
      setWarehouses(list);
    });

    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      setUsersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    return () => {
      unsubWh();
      unsubUsers();
    };
  }, []);

  // Helper to generate next warehouse code (strictly sequential max + 1)
  const generateWarehouseCode = () => {
    return getNextSequentialId(warehouses, { prefix: 'WH-', field: ['code', 'id'], pad: 2 });
  };

  // Filtered warehouses
  const filteredWarehouses = useMemo(() => {
    return warehouses.filter((wh) => {
      const term = searchTerm.toLowerCase();
      const matchCode = (wh.code || '').toLowerCase().includes(term);
      const matchNameAr = (wh.nameAr || '').toLowerCase().includes(term);
      const matchNameEn = (wh.nameEn || '').toLowerCase().includes(term);
      const matchClass = classificationFilter === 'all' || wh.classification === classificationFilter;
      return (matchCode || matchNameAr || matchNameEn) && matchClass;
    });
  }, [warehouses, searchTerm, classificationFilter]);

  // Counts by classification
  const counts = useMemo(() => {
    return {
      total: warehouses.length,
      raw: warehouses.filter((w) => w.classification === 'raw_materials').length,
      floor: warehouses.filter((w) => w.classification === 'factory_floor' || w.isFactoryLinked).length,
      fg: warehouses.filter((w) => w.classification === 'finished_goods').length,
      quarantine: warehouses.filter((w) => w.classification === 'quarantine_scrap').length,
    };
  }, [warehouses]);

  // Open modal for add
  const handleOpenAdd = () => {
    const nextCode = generateWarehouseCode();
    setEditingWhId(null);
    setFormData({
      id: nextCode,
      code: nextCode,
      nameAr: '',
      nameEn: '',
      classification: 'raw_materials',
      responsibleUserId: usersList[0]?.id || '',
      color: '#059669',
      isActive: true,
    });
    setIsModalOpen(true);
  };

  // Open modal for edit
  const handleOpenEdit = (wh) => {
    setEditingWhId(wh.id);
    setFormData({
      id: wh.id || wh.code,
      code: wh.code || wh.id,
      nameAr: wh.nameAr || '',
      nameEn: wh.nameEn || '',
      classification: wh.classification || (wh.isFactoryLinked ? 'factory_floor' : 'raw_materials'),
      responsibleUserId: wh.responsibleUserId || '',
      color: wh.color || '#059669',
      isActive: wh.isActive !== false,
      excludeFromCompanyBalance: wh.excludeFromCompanyBalance === true || wh.classification === 'quarantine_scrap',
    });
    setIsModalOpen(true);
  };

  // Save warehouse
  const handleSave = async (e) => {
    e.preventDefault();
    if (!formData.nameAr.trim()) {
      showAlert({ message: isAr ? 'يرجى إدخال اسم المستودع بالعربية.' : 'Please enter warehouse name in Arabic.', variant: 'warning' });
      return;
    }

    const whId = formData.id || formData.code;
    const isFloor = formData.classification === 'factory_floor';

    setIsSaving(true);
    try {
      const batch = writeBatch(db);

      // Exclusive Single Factory Floor rule: If setting this as factory_floor, remove it from all others
      if (isFloor) {
        warehouses.forEach((w) => {
          if (w.id !== whId && (w.classification === 'factory_floor' || w.isFactoryLinked)) {
            batch.set(
              doc(db, 'warehouses', w.id),
              {
                classification: 'raw_materials',
                isFactoryLinked: false,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
        });
      }

      if (!editingWhId) {
        await assertDocDoesNotExist(db, 'warehouses', whId, {
          isAr,
          labelAr: 'مستودع',
          labelEn: 'warehouse',
        });
      }

      batch.set(
        doc(db, 'warehouses', whId),
        {
          code: formData.code.trim().toUpperCase(),
          nameAr: formData.nameAr.trim(),
          nameEn: formData.nameEn.trim(),
          classification: formData.classification,
          isFactoryLinked: isFloor,
          responsibleUserId: formData.responsibleUserId || '',
          color: formData.color || '#059669',
          isActive: Boolean(formData.isActive),
          excludeFromCompanyBalance:
            Boolean(formData.excludeFromCompanyBalance) || formData.classification === 'quarantine_scrap',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await batch.commit();
      setIsModalOpen(false);
      showToast(isAr ? 'تم حفظ بيانات المستودع بنجاح' : 'Warehouse saved successfully');
    } catch (err) {
      console.error('Error saving warehouse:', err);
      showAlert({ message: isAr ? 'حدث خطأ أثناء حفظ المستودع.' : 'Failed to save warehouse.', variant: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Delete warehouse
  const handleDelete = async (wh) => {
    if (!isGeneralAdmin) {
      showAlert({ message: isAr ? 'حذف المستودعات مقتصر على المسؤول العام فقط.' : 'Only General Admin can delete warehouses.', variant: 'warning' });
      return;
    }

    if (wh.classification === 'factory_floor' || wh.isFactoryLinked) {
      showAlert({ message: isAr
          ? 'لا يمكن حذف صالة الإنتاج الرئيسية (Factory Floor). يرجى تعيين مستودع آخر كصالة أولاً.'
          : 'Cannot delete active Factory Floor. Designate another warehouse as floor first.', variant: 'error' });
      return;
    }

    if (await showConfirm({ message: isAr ? `هل أنت متأكد من حذف المستودع (${wh.nameAr || wh.code})؟` : `Delete warehouse (${wh.code})?`, variant: 'danger' })) {
      try {
        await deleteDoc(doc(db, 'warehouses', wh.id));
        showToast(isAr ? 'تم حذف المستودع بنجاح' : 'Warehouse deleted successfully');
      } catch (err) {
        console.error('Error deleting warehouse:', err);
        showAlert({ message: isAr ? 'حدث خطأ أثناء حذف المستودع.' : 'Failed to delete warehouse.', variant: 'error' });
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 start-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 text-xs font-bold border border-slate-700 animate-in fade-in slide-in-from-bottom-3">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* KPI Ribbon */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs">
          <div className="text-[11px] text-slate-500 font-bold mb-1">
            {isAr ? 'إجمالي المستودعات' : 'Total Warehouses'}
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono">
            {counts.total}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs">
          <div className="text-[11px] text-slate-500 font-bold mb-1">
            {isAr ? 'مستودعات الخامات' : 'Raw Storage'}
          </div>
          <div className="text-2xl font-black text-emerald-700 font-mono">
            {counts.raw}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs" title={isAr ? 'صالة الإنتاج والتشغيل (Factory Floor / WIP)' : 'Factory Floor (WIP)'}>
          <div className="text-[11px] text-slate-500 font-bold mb-1">
            {isAr ? 'صالة الإنتاج' : 'Factory Floor'}
          </div>
          <div className="text-2xl font-black text-amber-700 font-mono">
            {counts.floor}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs">
          <div className="text-[11px] text-slate-500 font-bold mb-1">
            {isAr ? 'مستودعات التام' : 'Finished Goods'}
          </div>
          <div className="text-2xl font-black text-blue-700 font-mono">
            {counts.fg}
          </div>
        </div>

        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs col-span-2 sm:col-span-1">
          <div className="text-[11px] text-slate-500 font-bold mb-1">
            {isAr ? 'الحجر والهالك' : 'Quarantine / Scrap'}
          </div>
          <div className="text-2xl font-black text-rose-700 font-mono">
            {counts.quarantine}
          </div>
        </div>
      </div>

      {/* Filter and Action Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <FilterToggleButton
            isOpen={isFiltersOpen}
            onClick={() => setIsFiltersOpen((prev) => !prev)}
            activeCount={(searchTerm.trim() ? 1 : 0) + (classificationFilter !== 'all' ? 1 : 0)}
            isAr={isAr}
            size="sm"
          />

          {isGeneralAdmin && (
            <button
              onClick={handleOpenAdd}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'إضافة مستودع' : 'Add Warehouse'}</span>
            </button>
          )}
        </div>

        {isFiltersOpen && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 h-4 w-4" />
              <input
                type="text"
                placeholder={isAr ? 'بحث بالكود أو الاسم...' : 'Search code or name...'}
                title={isAr ? 'بحث بالكود، اسم المستودع، أو أمين العهدة' : 'Search by code, warehouse name, or custodian'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full ps-10 pe-4 py-2 border border-slate-300 rounded-xl text-xs bg-slate-50/60 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <select
              value={classificationFilter}
              onChange={(e) => setClassificationFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-xl text-xs bg-slate-50/60 font-semibold focus:outline-none cursor-pointer"
            >
              <option value="all">{isAr ? 'كل التصنيفات' : 'All Types'}</option>
              {CLASSIFICATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} title={isAr ? opt.titleAr : opt.titleEn}>
                  {isAr ? opt.labelAr : opt.labelEn}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Warehouses Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-2xl shadow-xs bg-white">
        <table className="w-full text-start border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <th className="p-3 text-start">{isAr ? 'المستودع' : 'Warehouse'}</th>
              <th className="p-3 text-start">{isAr ? 'التصنيف' : 'Classification'}</th>
              <th className="p-3 text-start">{isAr ? 'أمين العهدة' : 'Custodian'}</th>
              <th className="p-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
              {isGeneralAdmin && <th className="p-3 text-center">{isAr ? 'إجراءات' : 'Actions'}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredWarehouses.length === 0 ? (
              <tr>
                <td colSpan={isGeneralAdmin ? 5 : 4} className="p-4">
                  <HairlineEmptyState
                    compact
                    isAr={isAr}
                    title={isAr ? 'لا توجد مستودعات مطابقة' : 'No matching warehouses'}
                  />
                </td>
              </tr>
            ) : (
              filteredWarehouses.map((wh) => {
                const assignedUser = usersList.find((u) => u.id === wh.responsibleUserId);
                const classMeta = CLASSIFICATION_OPTIONS.find((c) => c.value === wh.classification) || CLASSIFICATION_OPTIONS[0];
                const primaryName = isAr ? (wh.nameAr || wh.nameEn || wh.code) : (wh.nameEn || wh.nameAr || wh.code);
                const secondaryName = isAr ? wh.nameEn : wh.nameAr;
                return (
                  <tr key={wh.id} className="hover:bg-slate-50/70 transition">
                    <td className="p-3">
                      <div className="flex items-start gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white shadow-2xs mt-1"
                          style={{ backgroundColor: wh.color || classMeta.defaultColor }}
                        />
                        <div className="min-w-0">
                          <div
                            className="font-bold text-slate-900 leading-tight"
                            title={secondaryName && secondaryName !== primaryName ? secondaryName : undefined}
                          >
                            {primaryName}
                          </div>
                          <CopyableCode code={wh.code || wh.id} className="mt-0.5" />
                        </div>
                      </div>
                    </td>
                    <td className="p-3">
                      <span
                        title={isAr ? classMeta.titleAr : classMeta.titleEn}
                        className="inline-block px-2.5 py-0.5 rounded-full font-bold text-[11px]"
                        style={{
                          backgroundColor: `${wh.color || classMeta.defaultColor}15`,
                          color: wh.color || classMeta.defaultColor,
                          border: `1px solid ${wh.color || classMeta.defaultColor}30`
                        }}
                      >
                        {isAr ? classMeta.labelAr : classMeta.labelEn}
                      </span>
                    </td>
                    <td className="p-3">
                      {assignedUser ? (
                        <div className="font-semibold text-slate-800">
                          {isAr ? assignedUser.nameAr || assignedUser.name : assignedUser.name || assignedUser.nameAr}
                        </div>
                      ) : (
                        <span className="text-slate-400 font-medium">{isAr ? 'غير محدد' : 'Unassigned'}</span>
                      )}
                    </td>
                    <td className="p-3 text-center">
                      <span className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-[10px] ${
                        wh.isActive !== false
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-rose-50 text-rose-800 border border-rose-200'
                      }`}>
                        {wh.isActive !== false ? (isAr ? 'نشط' : 'Active') : (isAr ? 'معطل' : 'Inactive')}
                      </span>
                    </td>
                    {isGeneralAdmin && (
                      <td className="p-3 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <RowActionMenu
                            isAr={isAr}
                            items={[
                              {
                                key: 'edit',
                                label: isAr ? 'تعديل' : 'Edit',
                                icon: Edit2,
                                tone: 'success',
                                onClick: () => handleOpenEdit(wh),
                              },
                              {
                                key: 'delete',
                                label: isAr ? 'حذف' : 'Delete',
                                icon: Trash2,
                                tone: 'danger',
                                dividerBefore: true,
                                onClick: () => handleDelete(wh),
                              },
                            ]}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-slate-900">
                {editingWhId ? (isAr ? 'تعديل مستودع' : 'Edit Warehouse') : (isAr ? 'مستودع جديد' : 'New Warehouse')}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'الكود' : 'Code'} *
                  </label>
                  <input
                    type="text"
                    value={formData.code}
                    disabled={Boolean(editingWhId)}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                    placeholder="e.g. WH-01"
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-slate-50 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isAr ? 'التصنيف' : 'Classification'} *
                  </label>
                  <select
                    value={formData.classification}
                    onChange={(e) => {
                      const val = e.target.value;
                      const matched = CLASSIFICATION_OPTIONS.find((c) => c.value === val);
                      setFormData({
                        ...formData,
                        classification: val,
                        color: matched?.defaultColor || formData.color,
                        excludeFromCompanyBalance:
                          val === 'quarantine_scrap' ? true : formData.excludeFromCompanyBalance,
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold cursor-pointer"
                  >
                    {CLASSIFICATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {isAr ? opt.labelAr : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الاسم (عربي)' : 'Name (AR)'} *
                </label>
                <input
                  type="text"
                  value={formData.nameAr}
                  onChange={(e) => setFormData({ ...formData, nameAr: e.target.value })}
                  placeholder={isAr ? 'مثال: مستودع الخامات الرئيسي' : 'e.g. Main Raw Warehouse'}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'الاسم (إنجليزي)' : 'Name (EN)'}
                </label>
                <input
                  type="text"
                  value={formData.nameEn}
                  onChange={(e) => setFormData({ ...formData, nameEn: e.target.value })}
                  placeholder="e.g. Main Raw Warehouse"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isAr ? 'أمين العهدة' : 'Custodian'}
                </label>
                <select
                  value={formData.responsibleUserId}
                  onChange={(e) => setFormData({ ...formData, responsibleUserId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-medium cursor-pointer"
                >
                  <option value="">{isAr ? 'غير محدد' : 'Unassigned'}</option>
                  {usersList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {isAr ? u.nameAr || u.name : u.name || u.nameAr} ({u.email || u.id})
                    </option>
                  ))}
                </select>
              </div>

              {/* Exclude from balance */}
              <label
                className="flex items-center gap-2.5 p-3 rounded-xl border border-amber-200 bg-amber-50/70 cursor-pointer"
                title={isAr
                  ? 'استبعاد من الرصيد الكلي للشركة وتنبيهات حد الطلب — للمخازن التي تحتوي على خامات تالفة أو مرتجعة للمورد أو غير صالحة للاستخدام.'
                  : 'Exclude from company-wide usable balance & low-stock alerts — use for warehouses holding unusable, abandoned, or pending-return-to-supplier stock.'}
              >
                <input
                  type="checkbox"
                  checked={Boolean(formData.excludeFromCompanyBalance) || formData.classification === 'quarantine_scrap'}
                  disabled={formData.classification === 'quarantine_scrap'}
                  onChange={(e) => setFormData({ ...formData, excludeFromCompanyBalance: e.target.checked })}
                  className="rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="font-extrabold text-amber-950">
                  {isAr ? 'استبعاد من الرصيد' : 'Exclude from Balance'}
                </span>
              </label>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  {isAr ? 'لون المستودع' : 'Color'}
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {PRESET_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setFormData({ ...formData, color: hex })}
                      className={`w-7 h-7 rounded-full border-2 transition ${
                        formData.color === hex ? 'border-slate-900 scale-110 shadow-sm' : 'border-transparent hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              {/* Active Toggle */}
              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="whIsActive"
                  checked={formData.isActive}
                  onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })}
                  className="accent-emerald-600 rounded h-4 w-4"
                />
                <label
                  htmlFor="whIsActive"
                  className="font-bold text-slate-700 cursor-pointer"
                  title={isAr ? 'المستودع متاح ونشط للتشغيل والحركات المخزنية' : 'Warehouse is active for stock movements'}
                >
                  {isAr ? 'نشط للتشغيل' : 'Active'}
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 transition"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold transition shadow-xs disabled:opacity-50"
                >
                  {isSaving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ' : 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
