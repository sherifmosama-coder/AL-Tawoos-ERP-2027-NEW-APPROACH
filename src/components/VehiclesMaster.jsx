import React, { useState, useEffect, useMemo } from 'react';
import RowActionMenu from './RowActionMenu';
import HairlineEmptyState from './HairlineEmptyState';
import { useTranslation } from 'react-i18next';
import { getNextSequentialId, assertDocDoesNotExist } from '../utils/sequentialId';
import {
  Truck,
  Plus,
  Search,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Car,
  Fuel,
  Calendar,
  Users,
  Gauge,
  ShieldCheck,
  Save,
  X,
  Clock,
  Wrench,
  Activity,
  Weight
} from 'lucide-react';
import CopyableCode from './CopyableCode';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase.js';
import FilterToggleButton from './FilterToggleButton.jsx';
import {
  buildUnifiedPersonnelPool,
  formatOperationalTagsSubtitle,
} from '../utils/personnelDirectory.js';
import { useNotification } from '../context/NotificationContext';

const VEHICLE_TYPES = [
  { id: 'van', labelAr: 'فان توزيع', labelEn: 'Van', icon: Car },
  { id: 'pickup', labelAr: 'نصف نقل', labelEn: 'Pickup', icon: Truck },
  { id: 'truck', labelAr: 'نقل ثقيل', labelEn: 'Heavy Truck', icon: Truck },
  { id: 'forklift', labelAr: 'رافعة شوكية', labelEn: 'Forklift', icon: Wrench },
  { id: 'car', labelAr: 'سيارة إدارية', labelEn: 'Admin Car', icon: Car }
];

const FUEL_TYPES = [
  { id: 'gasoline_92', labelAr: 'بنزين ٩٢', labelEn: 'Gas 92' },
  { id: 'gasoline_95', labelAr: 'بنزين ٩٥', labelEn: 'Gas 95' },
  { id: 'diesel', labelAr: 'سولار', labelEn: 'Diesel' },
  { id: 'natural_gas', labelAr: 'غاز طبيعي', labelEn: 'Natural Gas' }
];

export default function VehiclesMaster({ currentUser = {}, permissions = {} }) {
  const { toast, showConfirm } = useNotification();
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');

  const [vehiclesList, setVehiclesList] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [workersList, setWorkersList] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Vehicle Modal State
  const [vehicleModal, setVehicleModal] = useState({
    isOpen: false,
    isEdit: false,
    id: '',
    code: '',
    plateNumber: '',
    vehicleModel: '',
    vehicleType: 'van',
    driverUserId: '',
    driverName: '',
    fuelType: 'gasoline_92',
    licenseExpiryDate: '',
    chassisNumber: '',
    motorNumber: '',
    currentOdometerKm: 0,
    status: 'active', // 'active' | 'maintenance' | 'inactive'
    minCapacityKg: 0,
    optimumCapacityKg: 0,
    maxCapacityKg: 0,
    minMarginPct: 5,
    maxMarginPct: 5,
    notes: ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 1. Live Subscriptions
  useEffect(() => {
    const unsubVehicles = onSnapshot(collection(db, 'vehicles'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => (a.code || a.id).localeCompare(b.code || b.id));
      setVehiclesList(list);
    });

    const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
      setUsersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubWorkers = onSnapshot(collection(db, 'employees'), (snap) => {
      setWorkersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    return () => {
      unsubVehicles();
      unsubUsers();
      unsubWorkers();
    };
  }, []);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  // Unified Drivers List (deduplicated employees + unlinked users, preserving actual operational tags)
  const availableDrivers = useMemo(() => {
    const pool = buildUnifiedPersonnelPool({
      employees: workersList,
      users: usersList,
      isAr,
    });
    return pool.map((person) => ({
      ...person,
      subtitle: formatOperationalTagsSubtitle(person, isAr),
      isDriver: Array.isArray(person.operationalTags) && person.operationalTags.includes('driver'),
    }));
  }, [usersList, workersList, isAr]);

  const { taggedDrivers, otherPersonnel } = useMemo(() => {
    const drivers = [];
    const others = [];
    availableDrivers.forEach((d) => {
      if (d.isDriver) drivers.push(d);
      else others.push(d);
    });
    return { taggedDrivers: drivers, otherPersonnel: others };
  }, [availableDrivers]);

  const resolveAssignedDriver = (driverUserId) => {
    if (!driverUserId) return null;
    return (
      availableDrivers.find((d) => d.id === driverUserId || d.linkedUserId === driverUserId) || null
    );
  };

  // Open Create Modal
  const handleOpenCreate = () => {
    const nextCode = getNextSequentialId(vehiclesList, { prefix: 'VEH-', field: ['code', 'id'], pad: 2 });
    setVehicleModal({
      isOpen: true,
      isEdit: false,
      id: nextCode,
      code: nextCode,
      plateNumber: '',
      vehicleModel: '',
      vehicleType: 'van',
      driverUserId: '',
      driverName: '',
      fuelType: 'gasoline_92',
      licenseExpiryDate: '',
      chassisNumber: '',
      motorNumber: '',
      currentOdometerKm: 0,
      status: 'active',
      minCapacityKg: 0,
      optimumCapacityKg: 0,
      maxCapacityKg: 0,
      minMarginPct: 5,
      maxMarginPct: 5,
      notes: ''
    });
  };

  // Open Edit Modal
  const handleOpenEdit = (v) => {
    const matchedDriver = resolveAssignedDriver(v.driverUserId);
    setVehicleModal({
      isOpen: true,
      isEdit: true,
      id: v.id,
      code: v.code || v.id,
      plateNumber: v.plateNumber || '',
      vehicleModel: v.vehicleModel || '',
      vehicleType: v.vehicleType || 'van',
      driverUserId: matchedDriver ? matchedDriver.id : (v.driverUserId || ''),
      driverName: matchedDriver ? matchedDriver.name : (v.driverName || ''),
      fuelType: v.fuelType || 'gasoline_92',
      licenseExpiryDate: v.licenseExpiryDate || '',
      chassisNumber: v.chassisNumber || '',
      motorNumber: v.motorNumber || '',
      currentOdometerKm: Number(v.currentOdometerKm) || 0,
      status: v.status || 'active',
      minCapacityKg: Number(v.minCapacityKg) || 0,
      optimumCapacityKg: Number(v.optimumCapacityKg) || 0,
      maxCapacityKg: Number(v.maxCapacityKg) || 0,
      minMarginPct: Number(v.minMarginPct) || 5,
      maxMarginPct: Number(v.maxMarginPct) || 5,
      notes: v.notes || ''
    });
  };

  // Save Vehicle
  const handleSaveVehicle = async (e) => {
    e.preventDefault();
    if (!vehicleModal.plateNumber.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال رقم اللوحة المعدنية' : 'Please provide license plate number');
      return;
    }
    if (!vehicleModal.vehicleModel.trim()) {
      setErrorMsg(isAr ? 'يرجى إدخال ماركة وموديل السيارة' : 'Please provide vehicle make and model');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      if (!vehicleModal.isEdit) {
        await assertDocDoesNotExist(db, 'vehicles', vehicleModal.id, {
          isAr,
          labelAr: 'مركبة',
          labelEn: 'vehicle',
        });
      }
      const nowIso = new Date().toISOString();
      const vehicleRef = doc(db, 'vehicles', vehicleModal.id);

      const resolvedDriver = resolveAssignedDriver(vehicleModal.driverUserId);
      const driverUserId = resolvedDriver ? resolvedDriver.id : (vehicleModal.driverUserId || '');
      const driverName = !driverUserId
        ? ''
        : resolvedDriver
        ? resolvedDriver.name
        : vehicleModal.driverName;

      const payload = {
        id: vehicleModal.id,
        code: vehicleModal.code || vehicleModal.id,
        plateNumber: vehicleModal.plateNumber.trim(),
        vehicleModel: vehicleModal.vehicleModel.trim(),
        vehicleType: vehicleModal.vehicleType,
        driverUserId,
        driverName,
        fuelType: vehicleModal.fuelType,
        licenseExpiryDate: vehicleModal.licenseExpiryDate,
        chassisNumber: vehicleModal.chassisNumber.trim(),
        motorNumber: vehicleModal.motorNumber.trim(),
        currentOdometerKm: Number(vehicleModal.currentOdometerKm) || 0,
        status: vehicleModal.status,
        minCapacityKg: Number(vehicleModal.minCapacityKg) || 0,
        optimumCapacityKg: Number(vehicleModal.optimumCapacityKg) || 0,
        maxCapacityKg: Number(vehicleModal.maxCapacityKg) || 0,
        minMarginPct: Number(vehicleModal.minMarginPct) || 5,
        maxMarginPct: Number(vehicleModal.maxMarginPct) || 5,
        notes: vehicleModal.notes.trim(),
        updatedAt: nowIso
      };

      if (!vehicleModal.isEdit) {
        payload.createdAt = nowIso;
      }

      await setDoc(vehicleRef, payload, { merge: true });
      showToast(
        vehicleModal.isEdit
          ? (isAr ? 'تم تحديث المركبة' : 'Vehicle updated')
          : (isAr ? 'تم إضافة المركبة' : 'Vehicle added')
      );
      setVehicleModal((prev) => ({ ...prev, isOpen: false }));
    } catch (err) {
      console.error('Error saving vehicle:', err);
      setErrorMsg(err.message || 'Error saving vehicle');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Vehicle
  const handleDeleteVehicle = async (vehId) => {
    if (!isGeneralAdmin) return;
    if (!(await showConfirm({ message: isAr ? `هل تريد حذف المركبة (${vehId}) نهائياً؟` : `Delete vehicle (${vehId})?`, variant: 'danger' }))) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'vehicles', vehId));
      showToast(isAr ? 'تم حذف المركبة' : 'Vehicle deleted');
    } catch (err) {
      console.error('Error deleting vehicle:', err);
      setErrorMsg(err.message || 'Error deleting vehicle');
    }
  };

  // Filtered Vehicles
  const filteredVehicles = useMemo(() => {
    return vehiclesList.filter((v) => {
      const q = searchTerm.toLowerCase().trim();
      const matchesSearch =
        !q ||
        v.id.toLowerCase().includes(q) ||
        (v.plateNumber || '').toLowerCase().includes(q) ||
        (v.vehicleModel || '').toLowerCase().includes(q) ||
        (v.driverName || '').toLowerCase().includes(q);

      const matchesType = typeFilter === 'all' || v.vehicleType === typeFilter;
      return matchesSearch && matchesType;
    });
  }, [vehiclesList, searchTerm, typeFilter]);

  // Check License Expiry Status (Expired, Expiring Soon within 30 days, Valid)
  const getLicenseStatus = (dateStr) => {
    if (!dateStr) return null;
    const expiry = new Date(dateStr);
    const now = new Date();
    const diffDays = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return { status: 'expired', labelAr: 'منتهية', labelEn: 'Expired', tipAr: 'الرخصة منتهية الصلاحية', tipEn: 'License expired' };
    if (diffDays <= 30) return { status: 'warning', labelAr: `${diffDays} يوم`, labelEn: `${diffDays}d left`, tipAr: `تجديد خلال ${diffDays} يوم`, tipEn: `Renewal due in ${diffDays} days` };
    return { status: 'valid', labelAr: 'سارية', labelEn: 'Valid', tipAr: 'الرخصة سارية', tipEn: 'License valid' };
  };

  return (
    <div className={`space-y-6 ${isAr ? 'text-right' : 'text-left'}`}>
      {/* Toast Feedback */}
      {toastMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-2xl text-emerald-900 text-xs font-bold flex items-center gap-2 shadow-xs animate-fadeIn">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-300 rounded-2xl text-rose-900 text-xs font-bold flex items-center gap-2 shadow-xs animate-fadeIn">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div
          className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs"
          title={isAr ? 'إجمالي عدد مركبات أسطول الشركة' : 'Total company fleet vehicles'}
        >
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'إجمالي الأسطول' : 'Total Fleet'}</span>
          <div className="text-2xl font-black text-slate-900 font-mono mt-1">{vehiclesList.length}</div>
        </div>
        <div
          className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs"
          title={isAr ? 'مركبات نشطة وفي الخدمة' : 'Vehicles active in service'}
        >
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'بالخدمة' : 'Active'}</span>
          <div className="text-2xl font-black text-emerald-600 font-mono mt-1">
            {vehiclesList.filter((v) => v.status === 'active').length}
          </div>
        </div>
        <div
          className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs"
          title={isAr ? 'المركبات المرتبطة بسائق مكلف' : 'Vehicles with an assigned driver'}
        >
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'سائقون مكلفون' : 'Assigned Drivers'}</span>
          <div className="text-2xl font-black text-indigo-600 font-mono mt-1">
            {vehiclesList.filter((v) => Boolean(v.driverUserId || v.driverName)).length}
          </div>
        </div>
        <div
          className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs"
          title={isAr ? 'مركبات تحت الصيانة حالياً' : 'Vehicles currently under maintenance'}
        >
          <span className="text-[11px] font-bold text-slate-500 block">{isAr ? 'بالصيانة' : 'Maintenance'}</span>
          <div className="text-2xl font-black text-amber-600 font-mono mt-1">
            {vehiclesList.filter((v) => v.status === 'maintenance').length}
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-3">
          <FilterToggleButton
            isOpen={isFiltersOpen}
            onClick={() => setIsFiltersOpen((prev) => !prev)}
            activeCount={(searchTerm.trim() ? 1 : 0) + (typeFilter !== 'all' ? 1 : 0)}
            isAr={isAr}
            size="sm"
          />

          <span className="text-xs font-bold text-slate-500">
            {filteredVehicles.length} {isAr ? 'مركبة' : 'vehicles'}
          </span>

          {isGeneralAdmin && !vehiclesList.some((v) => v.id === 'RENTAL-VEHICLE-DEFAULT' || v.isRentalPlaceholder) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const fn = httpsCallable(functions, 'hrSeedRentalPlaceholderAssets');
                  await fn({ currentUser });
                  toast?.success?.(isAr ? 'تم إضافة سيارة وسائق الإيجار.' : 'Rental vehicle & driver seeded.');
                } catch (err) {
                  toast?.error?.(err?.message || (isAr ? 'تعذر الإضافة.' : 'Failed to seed.'));
                }
              }}
              title={isAr ? 'إضافة سيارة وسائق إيجار (مستبعدة من العمولات)' : 'Seed Rental Vehicle & Driver placeholders (excluded from commissions)'}
              className="flex items-center gap-1.5 px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-dashed border-amber-400 text-amber-900 font-bold text-xs rounded-xl transition cursor-pointer"
            >
              <Truck className="h-3.5 w-3.5" />
              <span>{isAr ? '+ سيارة إيجار' : '+ Rental Vehicle'}</span>
            </button>
          )}

          {isGeneralAdmin && (
            <button
              type="button"
              onClick={handleOpenCreate}
              title={isAr ? 'إضافة مركبة جديدة للأسطول' : 'Add a new vehicle to the fleet'}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{isAr ? 'إضافة مركبة' : 'Add Vehicle'}</span>
            </button>
          )}
        </div>

        {isFiltersOpen && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={isAr ? 'بحث باللوحة، الموديل، السائق...' : 'Search plate, model, driver...'}
                className="w-full ps-9 pe-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              title={isAr ? 'تصفية حسب فئة المركبة' : 'Filter by vehicle category'}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 cursor-pointer"
            >
              <option value="all">{isAr ? 'كل الفئات' : 'All Types'}</option>
              {VEHICLE_TYPES.map((t) => (
                <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Vehicle Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredVehicles.length === 0 ? (
          <HairlineEmptyState
            className="col-span-full"
            isAr={isAr}
            title={isAr ? 'لا توجد مركبات' : 'No vehicles found'}
            subtitle={isAr ? 'لا توجد مركبات مسجلة مطابقة لبحثك' : 'No vehicles found matching current search'}
          />
        ) : (
          filteredVehicles.map((veh) => {
            const typeConfig = VEHICLE_TYPES.find((t) => t.id === veh.vehicleType) || VEHICLE_TYPES[0];
            const fuelConfig = FUEL_TYPES.find((f) => f.id === veh.fuelType) || FUEL_TYPES[0];
            const licStatus = getLicenseStatus(veh.licenseExpiryDate);
            const isPrivateCar = veh.vehicleType === 'car';

            return (
              <div
                key={veh.id}
                className={`rounded-3xl shadow-2xs hover:shadow-md transition p-5 flex flex-col justify-between space-y-4 ${
                  veh.isRentalPlaceholder
                    ? 'bg-amber-50/70 border-2 border-dashed border-amber-400'
                    : 'bg-white border border-slate-200'
                }`}
              >
                <div className="space-y-3">
                  {/* Vehicle Hierarchy & Status Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-extrabold text-sm text-slate-900 leading-tight truncate">
                          {veh.vehicleModel || veh.nameAr || veh.name}
                        </span>
                        {veh.isRentalPlaceholder && (
                          <span className="px-1.5 py-0.5 rounded-full border border-dashed border-amber-500 bg-amber-100 text-amber-900 text-[9px] font-black">
                            {isAr ? 'إيجار · مستبعد' : 'Rental · Excluded'}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <CopyableCode
                          code={veh.id}
                          title={isAr ? 'نسخ كود المركبة' : 'Copy Vehicle Code'}
                        />
                      </div>
                      {/* Realistic 2-row Egyptian License Plate Badge (blue for private cars, red for trucks/commercial) */}
                      <div className="mt-2 inline-flex flex-col border-[1.5px] border-slate-800 rounded-md overflow-hidden shadow-2xs bg-white min-w-[96px]">
                        <div
                          dir="ltr"
                          className={`${isPrivateCar ? 'bg-sky-600' : 'bg-red-600'} px-2 py-[1px] text-[10px] font-medium text-white tracking-wider flex items-center justify-between gap-2 border-b border-slate-800`}
                        >
                          <span>EGYPT</span>
                          <span className="opacity-70">|</span>
                          <span>مصر</span>
                        </div>
                        <div className="px-2 py-0.5 text-xs font-medium font-sans tracking-wide text-slate-900 flex items-center justify-center">
                          <CopyableCode
                            code={veh.plateNumber}
                            className="!text-xs !font-sans !font-medium !text-slate-900"
                            title={isAr ? 'نسخ رقم اللوحة' : 'Copy Plate #'}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          veh.status === 'active'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : veh.status === 'maintenance'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {veh.status === 'active' ? (isAr ? 'بالخدمة' : 'Active') : veh.status === 'maintenance' ? (isAr ? 'صيانة' : 'Maintenance') : (isAr ? 'متوقفة' : 'Inactive')}
                      </span>

                      <span className="text-[10px] bg-slate-100 text-slate-700 font-bold px-2 py-0.5 rounded-lg">
                        {isAr ? typeConfig.labelAr : typeConfig.labelEn}
                      </span>
                    </div>
                  </div>

                  {/* Specifications & Driver Details */}
                  <div className="p-3 bg-slate-50 border border-slate-100 rounded-2xl space-y-2 text-xs">
                    <div
                      className="flex items-center justify-between"
                      title={isAr ? 'السائق المكلف بالمركبة' : 'Assigned driver'}
                    >
                      <span className="text-slate-500 text-[11px] flex items-center gap-1.5 font-bold">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        <span>{isAr ? 'السائق:' : 'Driver:'}</span>
                      </span>
                      <span className="font-bold text-slate-900">
                        {resolveAssignedDriver(veh.driverUserId)?.name || veh.driverName || (isAr ? 'غير محدد' : 'Unassigned')}
                      </span>
                    </div>

                    <div
                      className="flex items-center justify-between pt-1 border-t border-slate-200/60"
                      title={isAr ? 'نوع الوقود المستخدم' : 'Vehicle fuel type'}
                    >
                      <span className="text-slate-500 text-[11px] flex items-center gap-1.5 font-bold">
                        <Fuel className="h-3.5 w-3.5 text-amber-500" />
                        <span>{isAr ? 'الوقود:' : 'Fuel:'}</span>
                      </span>
                      <span className="font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded-md">
                        {isAr ? fuelConfig.labelAr : fuelConfig.labelEn}
                      </span>
                    </div>

                    {veh.licenseExpiryDate && (
                      <div
                        className="flex items-center justify-between pt-1 border-t border-slate-200/60"
                        title={isAr ? 'تاريخ انتهاء رخصة التسيير' : 'Registration license expiry date'}
                      >
                        <span className="text-slate-500 text-[11px] flex items-center gap-1.5 font-bold">
                          <Calendar className="h-3.5 w-3.5 text-slate-400" />
                          <span>{isAr ? 'الرخصة:' : 'License:'}</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-slate-700">{veh.licenseExpiryDate}</span>
                          {licStatus && (
                            <span
                              title={isAr ? licStatus.tipAr : licStatus.tipEn}
                              className={`text-[10px] font-black px-1.5 py-0.2 rounded ${
                                licStatus.status === 'expired'
                                  ? 'bg-rose-100 text-rose-800'
                                  : licStatus.status === 'warning'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isAr ? licStatus.labelAr : licStatus.labelEn}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {Number(veh.currentOdometerKm) > 0 && (
                      <div
                        className="flex items-center justify-between pt-1 border-t border-slate-200/60"
                        title={isAr ? 'قراءة العداد الحالية بالكيلومتر' : 'Current odometer reading in km'}
                      >
                        <span className="text-slate-500 text-[11px] flex items-center gap-1.5 font-bold">
                          <Gauge className="h-3.5 w-3.5 text-slate-400" />
                          <span>{isAr ? 'العداد:' : 'Odometer:'}</span>
                        </span>
                        <span className="font-mono font-bold text-slate-800">
                          {Number(veh.currentOdometerKm).toLocaleString()} {isAr ? 'كم' : 'km'}
                        </span>
                      </div>
                    )}

                    {(Number(veh.optimumCapacityKg) > 0 || Number(veh.maxCapacityKg) > 0) && (
                      <div
                        className="flex items-center justify-between pt-1 border-t border-slate-200/60"
                        title={isAr ? 'سعة الحمولة القصوى والمثالية' : 'Optimum and maximum load capacity'}
                      >
                        <span className="text-slate-500 text-[11px] flex items-center gap-1.5 font-bold">
                          <Weight className="h-3.5 w-3.5 text-amber-600" />
                          <span>{isAr ? 'الحمولة:' : 'Capacity:'}</span>
                        </span>
                        <span className="font-mono text-[11px] font-bold text-amber-900 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                          {veh.optimumCapacityKg ? `${(veh.optimumCapacityKg / 1000).toFixed(1)} ${isAr ? 'طن' : 'Ton'}` : ''}
                          {veh.maxCapacityKg ? ` (${isAr ? 'أقصى' : 'max'} ${(veh.maxCapacityKg / 1000).toFixed(1)} ${isAr ? 'طن' : 'Ton'})` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                {isGeneralAdmin && !vehiclesList.some((v) => v.id === 'RENTAL-VEHICLE-DEFAULT' || v.isRentalPlaceholder) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const fn = httpsCallable(functions, 'hrSeedRentalPlaceholderAssets');
                  await fn({ currentUser });
                  toast?.success?.(isAr ? 'تم إضافة سيارة وسائق الإيجار.' : 'Rental vehicle & driver seeded.');
                } catch (err) {
                  toast?.error?.(err?.message || (isAr ? 'تعذر الإضافة.' : 'Failed to seed.'));
                }
              }}
              title={isAr ? 'إضافة سيارة وسائق إيجار (مستبعدة من العمولات)' : 'Seed Rental Vehicle & Driver placeholders (excluded from commissions)'}
              className="flex items-center gap-1.5 px-3 py-2 bg-amber-50 hover:bg-amber-100 border border-dashed border-amber-400 text-amber-900 font-bold text-xs rounded-xl transition cursor-pointer"
            >
              <Truck className="h-3.5 w-3.5" />
              <span>{isAr ? '+ سيارة إيجار' : '+ Rental Vehicle'}</span>
            </button>
          )}

          {isGeneralAdmin && (
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                    <RowActionMenu
                      isAr={isAr}
                      items={[
                        {
                          key: 'edit',
                          label: isAr ? 'تعديل' : 'Edit',
                          icon: Edit2,
                          tone: 'info',
                          onClick: () => handleOpenEdit(veh),
                        },
                        {
                          key: 'delete',
                          label: isAr ? 'حذف' : 'Delete',
                          icon: Trash2,
                          tone: 'danger',
                          dividerBefore: true,
                          onClick: () => handleDeleteVehicle(veh.id),
                        },
                      ]}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* CREATE / EDIT VEHICLE MODAL */}
      {vehicleModal.isOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden my-8 max-h-[90vh] flex flex-col text-start">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-slate-900 text-white shadow-xs">
                  <Truck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">
                    {vehicleModal.isEdit ? (isAr ? 'تعديل مركبة' : 'Edit Vehicle') : (isAr ? 'إضافة مركبة' : 'Add Vehicle')}
                  </h3>
                  <CopyableCode code={vehicleModal.id} title={isAr ? 'كود المركبة' : 'Vehicle Code'} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVehicleModal((prev) => ({ ...prev, isOpen: false }))}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveVehicle} className="p-6 space-y-4 overflow-y-auto flex-1 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'رقم اللوحة المعدنية للمركبة' : 'Vehicle license plate number'}
                  >
                    {isAr ? 'رقم اللوحة:' : 'Plate #:'} *
                  </label>
                  <input
                    type="text"
                    required
                    value={vehicleModal.plateNumber}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, plateNumber: e.target.value }))}
                    placeholder={isAr ? 'مثال: أ ب ج ١٢٣٤' : 'e.g. ABC 1234'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'ماركة وموديل المركبة' : 'Vehicle make and model'}
                  >
                    {isAr ? 'الموديل:' : 'Model:'} *
                  </label>
                  <input
                    type="text"
                    required
                    value={vehicleModal.vehicleModel}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, vehicleModel: e.target.value }))}
                    placeholder={isAr ? 'مثال: سوزوكي فان' : 'e.g., Suzuki Van'}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'فئة وتصنيف المركبة' : 'Vehicle category classification'}
                  >
                    {isAr ? 'الفئة:' : 'Category:'}
                  </label>
                  <select
                    value={vehicleModal.vehicleType}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, vehicleType: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  >
                    {VEHICLE_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>{isAr ? t.labelAr : t.labelEn}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'نوع الوقود المستخدم' : 'Fuel type'}
                  >
                    {isAr ? 'الوقود:' : 'Fuel:'}
                  </label>
                  <select
                    value={vehicleModal.fuelType}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, fuelType: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  >
                    {FUEL_TYPES.map((f) => (
                      <option key={f.id} value={f.id}>{isAr ? f.labelAr : f.labelEn}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Driver Assignment */}
              <div>
                <label
                  className="block text-[11px] font-bold text-slate-700 mb-1"
                  title={isAr ? 'السائق المكلف بالمركبة' : 'Assigned driver for this vehicle'}
                >
                  {isAr ? 'السائق:' : 'Driver:'}
                </label>
                <select
                  value={resolveAssignedDriver(vehicleModal.driverUserId)?.id || vehicleModal.driverUserId}
                  onChange={(e) => setVehicleModal((prev) => ({ ...prev, driverUserId: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">{isAr ? 'غير محدد' : 'Unassigned'}</option>
                  {taggedDrivers.length > 0 && otherPersonnel.length > 0 ? (
                    <>
                      <optgroup label={isAr ? 'سائقون' : 'Drivers'}>
                        {taggedDrivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.subtitle})
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={isAr ? 'موظفون آخرون' : 'Other Staff'}>
                        {otherPersonnel.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.subtitle})
                          </option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    availableDrivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.subtitle})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'تاريخ انتهاء رخصة التسيير' : 'Registration expiry date'}
                  >
                    {isAr ? 'انتهاء الرخصة:' : 'License Expiry:'}
                  </label>
                  <input
                    type="date"
                    value={vehicleModal.licenseExpiryDate}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, licenseExpiryDate: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'قراءة العداد الحالية بالكيلومتر' : 'Current odometer reading in km'}
                  >
                    {isAr ? 'العداد (كم):' : 'Odometer (km):'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="0"
                    value={vehicleModal.currentOdometerKm}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, currentOdometerKm: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {isAr ? 'رقم الشاسيه:' : 'Chassis #:'}
                  </label>
                  <input
                    type="text"
                    value={vehicleModal.chassisNumber}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, chassisNumber: e.target.value }))}
                    placeholder="CH-XXXXXXX"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 uppercase"
                  />
                </div>

                <div>
                  <label
                    className="block text-[11px] font-bold text-slate-700 mb-1"
                    title={isAr ? 'حالة المركبة التشغيلية' : 'Operational status of the vehicle'}
                  >
                    {isAr ? 'الحالة:' : 'Status:'}
                  </label>
                  <select
                    value={vehicleModal.status}
                    onChange={(e) => setVehicleModal((prev) => ({ ...prev, status: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="active">{isAr ? 'بالخدمة' : 'Active'}</option>
                    <option value="maintenance">{isAr ? 'صيانة' : 'Maintenance'}</option>
                    <option value="inactive">{isAr ? 'متوقفة' : 'Inactive'}</option>
                  </select>
                </div>
              </div>

              {/* Load Capacity Parameters for Loading Plan Weight Gauge */}
              <div className="p-3 bg-amber-50/60 rounded-2xl border border-amber-200/80 space-y-2">
                <div
                  className="flex items-center gap-1.5 text-amber-900 font-bold text-xs"
                  title={isAr ? 'محددات سعة الحمولة لمؤشر خطة التحميل بالكيلوجرام' : 'Load capacity limits for loading plan weight gauge (kg)'}
                >
                  <Weight className="w-3.5 h-3.5 text-amber-600" />
                  <span>{isAr ? 'سعة الحمولة (كجم)' : 'Capacity (kg)'}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'الأدنى (كجم):' : 'Min (kg):'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={vehicleModal.minCapacityKg}
                      onChange={(e) => setVehicleModal((prev) => ({ ...prev, minCapacityKg: e.target.value }))}
                      placeholder="e.g. 500"
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'المثالية (كجم):' : 'Optimum (kg):'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={vehicleModal.optimumCapacityKg}
                      onChange={(e) => setVehicleModal((prev) => ({ ...prev, optimumCapacityKg: e.target.value }))}
                      placeholder="e.g. 1500"
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                      {isAr ? 'الأقصى (كجم):' : 'Max (kg):'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={vehicleModal.maxCapacityKg}
                      onChange={(e) => setVehicleModal((prev) => ({ ...prev, maxCapacityKg: e.target.value }))}
                      placeholder="e.g. 2500"
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {isAr ? 'ملاحظات:' : 'Notes:'}
                </label>
                <textarea
                  rows={2}
                  value={vehicleModal.notes}
                  onChange={(e) => setVehicleModal((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder={isAr ? 'ملاحظات فنية أو إدارية...' : 'Technical or admin notes...'}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-emerald-500 resize-none font-medium"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setVehicleModal((prev) => ({ ...prev, isOpen: false }))}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs shadow-md transition cursor-pointer disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  <span>{isSubmitting ? (isAr ? 'جاري الحفظ...' : 'Saving...') : (isAr ? 'حفظ المركبة' : 'Save Vehicle')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
