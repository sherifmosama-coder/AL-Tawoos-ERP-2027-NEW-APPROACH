import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { 
  LayoutDashboard, 
  Package, 
  Building2,
  ArrowDownLeft, 
  ArrowLeftRight, 
  Boxes, 
  Globe,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  ShoppingCart,
  ShieldAlert,
  ClipboardCheck,
  Factory,
  FlaskConical,
  Layers,
  Scale,
  CheckCircle2,
  TrendingUp,
  BadgeDollarSign,
  Users,
  Wrench,
  Cog,
  Sparkles,
  Home,
  Menu,
  Palette,
  Workflow,
  AlertOctagon,
  Activity,
  BarChart3,
  Database,
  FolderKanban,
  PackageCheck,
  Warehouse,
  Settings,
  Coins,
  Vault,
  UserCheck,
  Landmark,
  FileText,
  Receipt,
  Truck,
  Handshake,
  LogOut
} from 'lucide-react';
import AuthLoginGate from './components/AuthLoginGate';
import LandingPage from './components/LandingPage';
import TopNavbar from './components/TopNavbar';
import TabPageHeaderBanner from './components/TabPageHeaderBanner';
import {
  getStoredTabConfigs,
  initTabAppearanceLiveSync,
  getIconComponent,
  hexToRgb
} from './utils/tabAppearanceConfig';
import ItemMaster from './components/ItemMaster';
import SupplierMaster from './components/SupplierMaster';
import ClientMaster from './components/ClientMaster';
import ClientSegmentsMaster from './components/ClientSegmentsMaster';
import SalesOrdersMaster from './components/SalesOrdersMaster';
import SalesLoadingPlanMaster from './components/SalesLoadingPlanMaster';
import TruckDispatchMaster from './components/TruckDispatchMaster';
import SalesInvoicingMaster from './components/SalesInvoicingMaster';
import PriceListsMaster from './components/PriceListsMaster';
import CategoriesMaster from './components/CategoriesMaster';
import FinishedProductsMaster from './components/FinishedProductsMaster';
import FGCategoriesMaster from './components/FGCategoriesMaster';
import BOMRecipesMaster from './components/BOMRecipesMaster';
import IntermediateBOMMaster from './components/IntermediateBOMMaster';
import ProductionProcessesMaster from './components/ProductionProcessesMaster';
import WarehouseMaster from './components/WarehouseMaster';
import SafesMaster from './components/SafesMaster';
import BankAccountsMaster from './components/BankAccountsMaster';
import VehiclesMaster from './components/VehiclesMaster';
import DepartmentsMaster from './components/DepartmentsMaster';
import EmployeesDirectoryMaster from './components/EmployeesDirectoryMaster';
import SystemConfigMaster from './components/SystemConfigMaster';
import LiquidTanksMaster from './components/LiquidTanksMaster';
import FloorLiquidStorage from './components/FloorLiquidStorage';
import WorkOrdersMaster from './components/WorkOrdersMaster';
import FaultyFGReturnMaster from './components/FaultyFGReturnMaster';
import FinishedGoodsInward from './components/FinishedGoodsInward';
import FgBalancesMaster from './components/FgBalancesMaster';
import ProductionPerformanceReports from './components/ProductionPerformanceReports';
import POCreation from './components/POCreation';
import GoodsReceipt from './components/GoodsReceipt';
import StockTransfers from './components/StockTransfers';
import StockBalances from './components/StockBalances';
import StockCount from './components/StockCount';
import SparePartsConsumption from './components/SparePartsConsumption';
import CashSafesMaster from './components/CashSafesMaster';
import ChartOfAccountsMaster from './components/ChartOfAccountsMaster';
import FinancialStatementsMaster from './components/FinancialStatementsMaster';
import PartnerStatementsMaster from './components/PartnerStatementsMaster';
import DuesTrackingMaster from './components/DuesTrackingMaster';
import FinanceUpcomingView from './components/FinanceUpcomingView';
import AdminControlPanel from './components/AdminControlPanel';
import ScopedPermissionMatrixModal from './components/ScopedPermissionMatrixModal';
import { useHeaderAlerts } from './hooks/useHeaderAlerts';
import { useUserPresence } from './hooks/useUserPresence';
import InAppAlertToast from './components/InAppAlertToast';
import { highlightTargetRow, resolveModuleAndTab } from './utils/notificationEngine';
import { syncOneSignalUser } from './utils/oneSignalEngine';
import { startAutoRestoreScheduler } from './utils/systemRestoreEngine';
import PeacockLoader from './components/PeacockLoader';
import AuthActionPage from './components/AuthActionPage';
import { DEFAULT_ROLE_PERMISSIONS, resolveEffectivePermissions } from './config/appArchitecture';
import { getRecordDepartmentIds } from './utils/personnelDirectory';
import { collection, doc, onSnapshot, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './firebase';
import { CommentProvider } from './context/CommentContext';
import CommentContextMenu from './components/comments/CommentContextMenu';
import CommentThreadPopover from './components/comments/CommentThreadPopover';
import GlobalCommentsDrawer from './components/comments/GlobalCommentsDrawer';

// Initial Seeds (with Login Email Addresses & 2-Tier Roles)
const INITIAL_SEED_USERS = [
  {
    id: 'usr_general_admin',
    email: 'admin@altawoos.com',
    name: 'Sherif (General Admin)',
    nameAr: 'شريف (المسؤول العام)',
    role: 'general_admin',
    department: 'الإدارة العليا',
    isGeneralAdmin: true,
    allowedModules: ['master_data', 'purchases', 'production', 'finance', 'sales', 'hr'],
    status: 'active',
  },
  {
    id: 'usr_tarek_purchasing',
    email: 'tarek@altawoos.com',
    name: 'Eng. Tarek (Purchasing Manager)',
    nameAr: 'م. طارق (مدير المشتريات)',
    role: 'standard',
    department: 'المشتريات',
    isGeneralAdmin: false,
    allowedModules: ['purchases'],
    status: 'active',
  },
  {
    id: 'usr_mostafa_purchasing',
    email: 'mostafa@altawoos.com',
    name: 'Eng. Mostafa (Production & Materials)',
    nameAr: 'م. مصطفى (مدير الإنتاج والخامات)',
    role: 'standard',
    department: 'الإنتاج والتشغيل',
    isGeneralAdmin: false,
    allowedModules: ['purchases', 'production'],
    status: 'active',
  },
  {
    id: 'usr_ahmed_procurement',
    email: 'ahmed@altawoos.com',
    name: 'Ahmed Samir (Procurement Specialist)',
    nameAr: 'أحمد سمير (أخصائي مشتريات)',
    role: 'standard',
    department: 'المشتريات',
    isGeneralAdmin: false,
    allowedModules: ['purchases'],
    status: 'active',
  },
  {
    id: 'usr_mahmoud_storekeeper',
    email: 'mahmoud@altawoos.com',
    name: 'Mahmoud Ali (Storekeeper)',
    nameAr: 'محمود علي (أمين مخزن)',
    role: 'standard',
    department: 'المخازن والتشغيل',
    isGeneralAdmin: false,
    allowedModules: ['purchases', 'production'],
    status: 'active',
  },
];

// Helper to initialize active route synchronously on startup / reload
const getInitialRoute = () => {
  if (typeof window === 'undefined') return { module: 'landing', tab: 'landing' };
  const rawHash = window.location.hash || '';
  const rawSearch = window.location.search || '';
  const searchParams = new URLSearchParams(rawSearch);
  let hashParams = new URLSearchParams();
  let tabName = '';

  if (rawHash) {
    const cleanHash = rawHash.replace(/^#/, '');
    const [hName, hQuery] = cleanHash.split('?');
    tabName = hName;
    if (hQuery) hashParams = new URLSearchParams(hQuery);
  }

  const savedTab = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tawoos_last_active_tab') : null;
  const savedModule = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tawoos_last_active_module') : null;

  const targetTab = tabName || searchParams.get('tab') || hashParams.get('tab') || savedTab || '';
  const targetModule = searchParams.get('module') || hashParams.get('module') || savedModule || '';

  if (targetTab && targetTab !== 'landing') {
    const resolved = resolveModuleAndTab(targetModule, targetTab);
    if (resolved && resolved.module && resolved.tab) {
      return { module: resolved.module, tab: resolved.tab };
    }
  }
  return { module: 'landing', tab: 'landing' };
};

export default function App() {
  const { t, i18n } = useTranslation();
  const initialRoute = useMemo(() => getInitialRoute(), []);
  const [activeModule, setActiveModule] = useState(() => initialRoute.module);
  const [activeTab, setActiveTab] = useState(() => initialRoute.tab);
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(false);
  const [isSidebarVisible, setIsSidebarVisible] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false
  );

  // Auto-hide sidebar on initial mobile load and window resizing
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) {
        setIsSidebarVisible(false);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [showCollapsedUserMenu, setShowCollapsedUserMenu] = useState(false);
  const [collapsedTooltip, setCollapsedTooltip] = useState(null); // { label, color, top, rectLeft, rectRight }
  const [usersList, setUsersList] = useState(INITIAL_SEED_USERS);
  const collapsedUserMenuRef = useRef(null);

  // Close collapsed persona popover on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (collapsedUserMenuRef.current && !collapsedUserMenuRef.current.contains(e.target)) {
        setShowCollapsedUserMenu(false);
      }
    };
    if (showCollapsedUserMenu) document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showCollapsedUserMenu]);

  const [currentUserId, setCurrentUserId] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('tawoos_current_user_id');
      if (saved) return saved;
    }
    return INITIAL_SEED_USERS[0].id;
  });

  const handleSwitchUser = (userId) => {
    setCurrentUserId(userId);
    if (typeof window !== 'undefined') {
      localStorage.setItem('tawoos_current_user_id', userId);
    }
  };

  const [authActionParams, setAuthActionParams] = useState(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search || '');
    const mode = params.get('mode') || '';
    const oobCode = params.get('oobCode') || '';
    if (oobCode && (mode === 'resetPassword' || mode === 'verifyEmail')) {
      return {
        mode,
        oobCode,
        continueUrl: params.get('continueUrl') || '',
      };
    }
    return null;
  });

  const [authState, setAuthState] = useState({
    status: 'checking', // 'checking' | 'unauthenticated' | 'unauthorized' | 'authenticated'
    firebaseUser: null,
    claims: null,
    erpUserId: '',
    fallbackUser: null,
    unauthorizedEmail: '',
    error: '',
  });

  useEffect(() => {
    let cancelled = false;
    const claimLoginFn = httpsCallable(functions, 'claimUserClaimsOnLogin');

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (cancelled) return;
      if (!fbUser) {
        setAuthState({
          status: 'unauthenticated',
          firebaseUser: null,
          claims: null,
          erpUserId: '',
          fallbackUser: null,
          unauthorizedEmail: '',
          error: '',
        });
        setIsBooting(false);
        return;
      }

      setAuthState((prev) => ({
        ...prev,
        status: 'checking',
        firebaseUser: fbUser,
        unauthorizedEmail: '',
        error: '',
      }));

      try {
        const res = await claimLoginFn();
        if (cancelled) return;
        const payload = res?.data || {};
        const tokenResult = await fbUser.getIdTokenResult(true);
        if (cancelled) return;

        const resolvedClaims = tokenResult?.claims || payload.claims || {};
        const resolvedErpUserId = payload.erpUserId || resolvedClaims.erpUserId || '';

        if (!resolvedClaims.erpActive || !resolvedErpUserId) {
          setAuthState({
            status: 'unauthorized',
            firebaseUser: fbUser,
            claims: null,
            erpUserId: '',
            fallbackUser: null,
            unauthorizedEmail: fbUser.email || '',
            error: 'Account is not authorized for ERP access.',
          });
          setIsBooting(false);
          return;
        }

        const allowSwitch = Boolean(resolvedClaims.allowDevPersonaSwitch);
        if (!allowSwitch) {
          setCurrentUserId(resolvedErpUserId);
        } else if (typeof window !== 'undefined' && !localStorage.getItem('tawoos_current_user_id')) {
          setCurrentUserId(resolvedErpUserId);
        }

        setAuthState({
          status: 'authenticated',
          firebaseUser: fbUser,
          claims: resolvedClaims,
          erpUserId: resolvedErpUserId,
          fallbackUser: payload.userSummary ? { id: resolvedErpUserId, ...payload.userSummary } : null,
          unauthorizedEmail: '',
          error: '',
        });
      } catch (err) {
        if (cancelled) return;
        const msg = String(err?.message || '');
        const code = String(err?.code || '');
        const isDenied = code.includes('permission-denied') || msg.toLowerCase().includes('not linked');
        setAuthState({
          status: 'unauthorized',
          firebaseUser: fbUser,
          claims: null,
          erpUserId: '',
          fallbackUser: null,
          unauthorizedEmail: isDenied ? (fbUser.email || '') : '',
          error: isDenied ? '' : (msg || 'Failed verifying ERP permissions.'),
        });
        setIsBooting(false);
      }
    });

    return () => {
      cancelled = true;
      unsubAuth();
    };
  }, []);

  const markOfflineRef = useRef(async () => {});

  const handleSignOut = async () => {
    try {
      await markOfflineRef.current();
    } catch {
      // non-blocking
    }
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };
  const [cloudPermissions, setCloudPermissions] = useState({});
  const [cloudDeptPermissions, setCloudDeptPermissions] = useState({});
  const [departmentsList, setDepartmentsList] = useState([]);
  const [isBooting, setIsBooting] = useState(true);

  // Tab Customization (Icons, Labels Ar/En, Watercolor Glows) State & Sync
  const [tabAppearanceMap, setTabAppearanceMap] = useState(() => getStoredTabConfigs());
  const [adminPanelSubTab, setAdminPanelSubTab] = useState(null);
  const [adminPanelTabFocus, setAdminPanelTabFocus] = useState(null);

  useEffect(() => {
    const handleTabConfigUpdated = () => {
      setTabAppearanceMap(getStoredTabConfigs());
    };
    const handleAppNavigate = (e) => {
      const { tab, module: modId } = e.detail || {};
      if (modId) setActiveModule(modId);
      if (tab) setActiveTab(tab);
    };
    const handleHashRouting = () => {
      if (typeof window === 'undefined') return;
      const rawHash = window.location.hash || '';
      const rawSearch = window.location.search || '';

      const searchParams = new URLSearchParams(rawSearch);
      let hashParams = new URLSearchParams();
      let tabName = '';

      if (rawHash) {
        const cleanHash = rawHash.replace(/^#/, '');
        const [hName, hQuery] = cleanHash.split('?');
        tabName = hName;
        if (hQuery) {
          hashParams = new URLSearchParams(hQuery);
        }
      }

      const targetTab = tabName || searchParams.get('tab') || hashParams.get('tab') || '';
      const targetModule = searchParams.get('module') || hashParams.get('module') || '';
      const voucherId = searchParams.get('voucherId') || hashParams.get('voucherId') || '';
      const recordId = searchParams.get('recordId') || hashParams.get('recordId') || searchParams.get('id') || hashParams.get('id') || '';
      const safeId = searchParams.get('safeId') || hashParams.get('safeId') || searchParams.get('safe') || hashParams.get('safe') || '';
      const subTab = searchParams.get('subTab') || hashParams.get('subTab') || searchParams.get('subtab') || hashParams.get('subtab') || '';

      if (targetTab === 'fg_inward' || targetTab === 'fg_inwards' || targetTab === 'finished_goods_inward' || targetTab === 'finished_goods_inwards') {
        setActiveModule('production');
        setActiveTab('fg_inward');
      } else if (targetTab === 'fg_balances' || targetTab === 'fg_stock' || targetTab === 'finished_goods_stock') {
        setActiveModule('production');
        setActiveTab('fg_balances');
      } else if (targetTab === 'work_orders') {
        setActiveModule('production');
        setActiveTab('work_orders');
      } else if (targetTab === 'safes') {
        setActiveModule('master_data');
        setActiveTab('safes');
      } else if (targetTab === 'bank_accounts') {
        setActiveModule('master_data');
        setActiveTab('bank_accounts');
      } else if (targetTab === 'vehicles') {
        setActiveModule('master_data');
        setActiveTab('vehicles');
      } else if (targetTab === 'sales_orders') {
        setActiveModule('sales');
        setActiveTab('sales_orders');
        const orderId = searchParams.get('orderId') || hashParams.get('orderId') || '';
        const focusOrder = searchParams.get('focusOrder') || hashParams.get('focusOrder') || '';
        const openAdjust = searchParams.get('openAdjust') || hashParams.get('openAdjust') || '';
        const openRetailSettle = searchParams.get('openRetailSettle') || hashParams.get('openRetailSettle') || '';
        const createForTrip = searchParams.get('createForTrip') || hashParams.get('createForTrip') || '';
        const orderType = searchParams.get('orderType') || hashParams.get('orderType') || '';
        const fromTripExtras = searchParams.get('fromTripExtras') || hashParams.get('fromTripExtras') || '';
        const settlementTripId =
          searchParams.get('settlementTripId') || hashParams.get('settlementTripId') || recordId || '';
        if (orderId || focusOrder || openAdjust || openRetailSettle || createForTrip || settlementTripId) {
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('app_focus_sales_orders_settlement', {
                detail: {
                  orderId,
                  focusOrder,
                  openAdjust,
                  openRetailSettle,
                  createForTrip,
                  orderType,
                  fromTripExtras,
                  settlementTripId,
                },
              })
            );
          }, 380);
        }
      } else if (targetTab === 'truck_dispatch') {
        setActiveModule('sales');
        setActiveTab('truck_dispatch');
        const tripId = searchParams.get('tripId') || hashParams.get('tripId') || recordId;
        const docVersion = searchParams.get('docVersion') || hashParams.get('docVersion') || '';
        const docNumber = searchParams.get('docNumber') || hashParams.get('docNumber') || '';
        const openLatestDoc = searchParams.get('openLatestDoc') || hashParams.get('openLatestDoc') || '';
        const openReturn = searchParams.get('openReturn') || hashParams.get('openReturn') || '';
        if (tripId || docNumber) {
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('app_focus_trip_dispatch', {
                detail: { tripId, docVersion, docNumber, openLatestDoc, openReturn },
              })
            );
            if (tripId) highlightTargetRow(tripId);
          }, 450);
        }
      } else if (targetTab === 'sales_invoicing') {
        setActiveModule('sales');
        setActiveTab('sales_invoicing');
      } else if (targetTab === 'cash_safes' || targetTab === 'cash_safes_hub' || targetTab === 'custodies_advances' || voucherId || recordId) {
        setActiveModule('finance');
        setActiveTab('cash_safes');
        setTimeout(() => {
          const effectiveSafeId = safeId || (!['safes', 'custodies', 'custodies_advances', 'safes_hub'].includes(subTab) ? subTab : '');
          window.dispatchEvent(new CustomEvent('app_focus_transaction', {
            detail: { voucherId, recordId, safeId: effectiveSafeId, subTab: targetTab === 'custodies_advances' ? 'custodies' : subTab }
          }));
        }, 350);
      } else if (targetTab) {
        const resolved = resolveModuleAndTab(targetModule, targetTab);
        if (resolved && resolved.module && resolved.tab) {
          setActiveModule(resolved.module);
          setActiveTab(resolved.tab);
        }
      }
    };

    handleHashRouting();
    window.addEventListener('hashchange', handleHashRouting);
    window.addEventListener('popstate', handleHashRouting);
    window.addEventListener('app_tab_config_updated', handleTabConfigUpdated);
    window.addEventListener('app_navigate_tab', handleAppNavigate);
    return () => {
      window.removeEventListener('hashchange', handleHashRouting);
      window.removeEventListener('popstate', handleHashRouting);
      window.removeEventListener('app_tab_config_updated', handleTabConfigUpdated);
      window.removeEventListener('app_navigate_tab', handleAppNavigate);
    };
  }, []);

  // Synchronize browser URL hash with activeTab and activeModule to guarantee return to same screen
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (activeTab && activeTab !== 'landing' && activeTab !== 'admin_panel') {
      const rawHash = window.location.hash || '';
      const [currTab, currQuery] = rawHash.replace(/^#/, '').split('?');
      const hashParams = new URLSearchParams(currQuery || '');
      const hashModule = hashParams.get('module');

      if (currTab !== activeTab) {
        // Main tab changed: Fresh parameter scoping — discard stale parameters unless targeted for new tab
        const freshParams = new URLSearchParams();
        if (activeModule) freshParams.set('module', activeModule);
        const currSubTab = hashParams.get('subTab') || hashParams.get('subtab');
        const currSafeId = hashParams.get('safeId') || hashParams.get('safe');
        if (currSubTab) freshParams.set('subTab', currSubTab);
        if (currSafeId) freshParams.set('safeId', currSafeId);
        if (activeTab === 'sales_orders') {
          ['orderId', 'focusOrder', 'openAdjust', 'openRetailSettle', 'createForTrip', 'orderType', 'fromTripExtras', 'settlementTripId'].forEach((k) => {
            const v = hashParams.get(k);
            if (v) freshParams.set(k, v);
          });
        }
        const queryStr = freshParams.toString();
        window.location.hash = queryStr ? `${activeTab}?${queryStr}` : activeTab;

        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('tawoos_last_active_tab', activeTab);
          if (activeModule) sessionStorage.setItem('tawoos_last_active_module', activeModule);
        }
      } else if (activeModule && hashModule !== activeModule) {
        // Same tab, but module changed: update module while preserving current tab's own subTab
        hashParams.set('module', activeModule);
        const queryStr = hashParams.toString();
        window.location.hash = queryStr ? `${activeTab}?${queryStr}` : activeTab;

        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('tawoos_last_active_module', activeModule);
        }
      }
    }
  }, [activeTab, activeModule]);

  // 1. Subscribe to Live Cloud Users, Permissions & Departments ONLY after Firebase Auth + Claims verification
  useEffect(() => {
    if (authState.status !== 'authenticated') return undefined;

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      async (snap) => {
        if (snap.empty) {
          // Auto-seed initial users into Firestore
          for (const u of INITIAL_SEED_USERS) {
            await setDoc(doc(db, 'users', u.id), { ...u, createdAt: serverTimestamp() });
          }
        } else {
          const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          setUsersList(list);
        }
      },
      (error) => {
        console.warn('Firestore users snapshot listener failed (check rules):', error.message);
        setUsersList(INITIAL_SEED_USERS);
      }
    );

    // 2. Subscribe to Permissions
    const unsubPerms = onSnapshot(
      doc(db, 'system_config', 'permissions'),
      (snap) => {
        if (snap.exists()) {
          setCloudPermissions(snap.data().userOverrides || {});
          setCloudDeptPermissions(snap.data().departmentOverrides || {});
        }
        setIsBooting(false);
      },
      (error) => {
        console.warn('Firestore permissions snapshot listener failed (check rules):', error.message);
        setIsBooting(false);
      }
    );

    // 2.5 Subscribe to Departments for 3-layer permission resolution
    const unsubDepts = onSnapshot(collection(db, 'departments'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
      setDepartmentsList(list);
    });

    // 3. Subscribe to Global Tab Appearance (Colors, Icons & Names) in Cloud Firestore
    const unsubTabAppearance = initTabAppearanceLiveSync((syncedConfigs) => {
      setTabAppearanceMap(syncedConfigs);
    });

    return () => {
      unsubUsers();
      unsubPerms();
      unsubDepts();
      if (typeof unsubTabAppearance === 'function') unsubTabAppearance();
    };
  }, [authState.status]);

  // Compute Authenticated Identity + Admin-Only Dev Persona Switcher
  const authenticatedErpUser = useMemo(() => {
    if (!authState.erpUserId) return INITIAL_SEED_USERS[0];
    return (
      usersList.find((u) => u.id === authState.erpUserId) ||
      authState.fallbackUser || {
        id: authState.erpUserId,
        name: authState.firebaseUser?.displayName || authState.firebaseUser?.email || authState.erpUserId,
        nameAr: authState.firebaseUser?.displayName || authState.firebaseUser?.email || authState.erpUserId,
        role: authState.claims?.role || 'standard',
        isGeneralAdmin: Boolean(authState.claims?.isGeneralAdmin),
      }
    );
  }, [usersList, authState]);

  const canUsePersonaSwitcher = Boolean(
    authState.status === 'authenticated' &&
      authState.claims?.allowDevPersonaSwitch &&
      (authenticatedErpUser?.isGeneralAdmin || authenticatedErpUser?.role === 'general_admin')
  );

  const currentUser = useMemo(() => {
    if (!canUsePersonaSwitcher) return authenticatedErpUser;
    return usersList.find((u) => u.id === currentUserId) || authenticatedErpUser;
  }, [canUsePersonaSwitcher, authenticatedErpUser, usersList, currentUserId]);

  // Sync active user persona with OneSignal for targeted mobile web push
  useEffect(() => {
    if (authState.status === 'authenticated' && currentUser?.id) {
      syncOneSignalUser(currentUser);
    }
  }, [authState.status, currentUser?.id]);

  // Silent Hybrid In-App Automated System Restore Scheduler (General Admin sessions + 24/7 Cloud Function)
  useEffect(() => {
    if (
      authState.status !== 'authenticated' ||
      !(authState.claims?.isGeneralAdmin || authenticatedErpUser?.isGeneralAdmin)
    ) {
      return undefined;
    }
    return startAutoRestoreScheduler({ currentUser: authenticatedErpUser });
  }, [authState.status, authState.claims?.isGeneralAdmin, authenticatedErpUser]);

  // Live Real-Time Actions Required & Notifications Hub (only subscribe once authenticated)
  const headerAlerts = useHeaderAlerts(
    authState.status === 'authenticated' ? currentUser : null,
    departmentsList
  );

  // Live Real-Time Authenticated User Presence & Teammates Tracking
  const { onlineTeammates, markOfflineNow } = useUserPresence({
    isAuthenticated: authState.status === 'authenticated',
    firebaseUser: authState.firebaseUser,
    authenticatedErpUser,
    activeTab,
    activeModule,
    isAr: i18n.language === 'ar',
  });

  useEffect(() => {
    markOfflineRef.current = markOfflineNow;
  }, [markOfflineNow]);

  // Compute Effective Permissions Dynamically (3-Layer Cascade: Role Defaults -> Multi-Dept Union -> User Overrides)
  const effectivePermissions = useMemo(() => {
    const resolvedDeptIds = getRecordDepartmentIds(currentUser, departmentsList);
    return resolveEffectivePermissions({
      user: currentUser,
      departmentIds: resolvedDeptIds,
      departmentOverrides: cloudDeptPermissions,
      userOverrides: cloudPermissions,
      defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS,
    });
  }, [currentUser, departmentsList, cloudDeptPermissions, cloudPermissions]);

  // Auto-redirect if active tab is restricted for the current user
  useEffect(() => {
    if (activeTab === 'landing') return;

    if (activeTab === 'admin_panel') {
      if (!currentUser.isGeneralAdmin && currentUser.role !== 'general_admin') {
        handleSelectModule(activeModule === 'landing' ? 'purchases' : activeModule);
      }
      return;
    }

    // Verify if activeTab is in current user's permitted tabs
    const currentModuleNav = MODULE_NAV_DEFINITIONS[activeModule] || MODULE_NAV_DEFINITIONS.purchases;
    const isTabPermitted =
      currentUser.isGeneralAdmin ||
      currentUser.role === 'general_admin' ||
      currentModuleNav.some((item) => item.id === activeTab && effectivePermissions.modules[item.moduleKey] !== false);

    if (!isTabPermitted) {
      handleSelectModule(activeModule);
    }
  }, [currentUser, effectivePermissions, activeTab, activeModule]);

  const isAr = i18n.language === 'ar';

  const toggleLanguage = () => {
    const nextLang = isAr ? 'en' : 'ar';
    i18n.changeLanguage(nextLang);
  };

  // Module-Bound Sidebar Navigation Schema
  const MODULE_NAV_DEFINITIONS = {
    master_data: [
      { id: 'items', labelAr: 'كارت الأصناف والخامات', labelEn: 'Item Master', icon: Package, moduleKey: 'items' },
      { id: 'suppliers', labelAr: 'سجل الموردين المعتمدين', labelEn: 'Supplier Master', icon: Building2, moduleKey: 'suppliers' },
      { id: 'clients', labelAr: 'سجل العملاء المعتمدين', labelEn: 'Client Master', icon: UserCheck, moduleKey: 'clients' },
      { id: 'client_segments', labelAr: 'تصنيفات وقطاعات العملاء', labelEn: 'Client Segments', icon: Layers, moduleKey: 'client_segments' },
      { id: 'categories', labelAr: 'مجموعات وتصنيفات التكويد', labelEn: 'Raw Material Categories', icon: FolderKanban, moduleKey: 'categories' },
      { id: 'finished_products', labelAr: 'سجل المنتجات التامة', labelEn: 'Finished Goods Master', icon: PackageCheck, moduleKey: 'finished_products' },
      { id: 'finished_product_categories', labelAr: 'تصنيفات ومجموعات المنتج التام', labelEn: 'FG Categories', icon: Boxes, moduleKey: 'finished_product_categories' },
      { id: 'bom', labelAr: 'تعبئة وتغليف المنتج التام (BOM)', labelEn: 'Packing & Filling BOM', icon: Layers, moduleKey: 'bom' },
      { id: 'intermediate_bom', labelAr: 'تصنيع الخامات الوسيطة (M)', labelEn: 'Intermediate Recipes (M)', icon: FlaskConical, moduleKey: 'intermediate_bom' },
      { id: 'production_processes', labelAr: 'مسارات ومراحل التشغيل (SOP)', labelEn: 'Production Processes & SOPs', icon: Workflow, moduleKey: 'production_processes' },
      { id: 'warehouses', labelAr: 'سجل المستودعات والصالات', labelEn: 'Warehouses Master', icon: Warehouse, moduleKey: 'warehouses' },
      { id: 'safes', labelAr: 'سجل الخزائن والخزن النقدية', labelEn: 'Safes & Cash Vaults', icon: Vault, moduleKey: 'safes' },
      { id: 'bank_accounts', labelAr: 'سجل الحسابات والودائع البنكية', labelEn: 'Bank Accounts Master', icon: Landmark, moduleKey: 'bank_accounts' },
      { id: 'vehicles', labelAr: 'سجل أسطول الشاحنات والسيارات', labelEn: 'Vehicles & Fleet Master', icon: Truck, moduleKey: 'vehicles' },
      { id: 'departments', labelAr: 'الأقسام وصلاحياتها', labelEn: 'Departments & Permissions', icon: Building2, moduleKey: 'departments' },
      { id: 'employees', labelAr: 'الموظفون والعمالة والمستخدمون', labelEn: 'Staff, Workers & Users', icon: Users, moduleKey: 'employees' },
      { id: 'system_config', labelAr: 'إعدادات وتهيئة النظام', labelEn: 'System Configuration', icon: Settings, moduleKey: 'system_config' },
    ],
    purchases: [
      { id: 'orders', labelAr: 'أوامر الشراء (PO)', labelEn: 'Purchase Orders', icon: ShoppingCart, moduleKey: 'purchase_orders' },
      { id: 'receipts', labelAr: 'إذن استلام خامات (GRN)', labelEn: 'Goods Receipt', icon: ArrowDownLeft, moduleKey: 'goods_receipts' },
      { id: 'transfers', labelAr: 'تحويلات المخازن (TRN)', labelEn: 'Stock Transfers', icon: ArrowLeftRight, moduleKey: 'transfers' },
      { id: 'stock', labelAr: 'أرصدة المخازن', labelEn: 'Stock Balances', icon: Boxes, moduleKey: 'stock' },
      { id: 'stock_count', labelAr: 'الجرد والتسوية', labelEn: 'Stock Count', icon: ClipboardCheck, moduleKey: 'stock_count' },
      { id: 'spare_parts', labelAr: 'صرف قطع الغيار والمستهلكات (X)', labelEn: 'Spare Parts Issue', icon: Wrench, moduleKey: 'spare_parts_issue' },
    ],
    production: [
      { id: 'work_orders', labelAr: 'أوامر التشغيل والإنتاج', labelEn: 'Work Orders', icon: Factory, moduleKey: 'work_orders' },
      { id: 'liquid_tanks', labelAr: 'تشغيل وتانكات الخامات (M)', labelEn: 'Bulk Liquid Tanks (M)', icon: Cog, moduleKey: 'liquid_tanks' },
      { id: 'liquid_storage', labelAr: 'خزانات وتدفق السوائل (M)', labelEn: 'Floor Liquid Storage (M)', icon: Activity, moduleKey: 'liquid_storage' },
      { id: 'faulty_fg', labelAr: 'مرتجعات ومعيب المنتج التام', labelEn: 'Faulty FG & Returns', icon: AlertOctagon, moduleKey: 'faulty_fg' },
      { id: 'fg_inward', labelAr: 'استلام المنتج التام', labelEn: 'Finished Goods Inward', icon: CheckCircle2, moduleKey: 'fg_inward' },
      { id: 'fg_balances', labelAr: 'أرصدة مخزون المنتج التام', labelEn: 'FG Stock Balances', icon: Boxes, moduleKey: 'fg_balances' },
      { id: 'production_reports', labelAr: 'تقارير الإنتاجية والأداء التنفيذي', labelEn: 'Production & Performance Reports', icon: BarChart3, moduleKey: 'production_reports' },
    ],
    finance: [
      { id: 'cash_safes', labelAr: 'الخزائن النقدية والعهد', labelEn: 'Cash Safes & Vaults', icon: Coins, moduleKey: 'cash_safes' },
      { id: 'banks', labelAr: 'الحسابات البنكية والشيكات', labelEn: 'Bank Accounts & Cheques', icon: Landmark, moduleKey: 'banks' },
      { id: 'dues_tracking', labelAr: 'متابعة الاستحقاقات والدفعات', labelEn: 'Dues & Installments Tracking', icon: Receipt, moduleKey: 'dues_tracking' },
      { id: 'party_statements', labelAr: 'كشوف حسابات الموردين والعملاء', labelEn: 'Partner Statements', icon: FileText, moduleKey: 'party_statements' },
      { id: 'accounts', labelAr: 'دليل الحسابات والأستاذ العام', labelEn: 'Chart of Accounts & GL', icon: BadgeDollarSign, moduleKey: 'accounts' },
      { id: 'financial_statements', labelAr: 'القوائم المالية والتقارير', labelEn: 'Financial Statements', icon: BarChart3, moduleKey: 'financial_statements' },
    ],
    sales: [
      { id: 'sales_orders', labelAr: 'أوامر البيع والتوريد', labelEn: 'Sales Orders', icon: ShoppingCart, moduleKey: 'sales_orders' },
      { id: 'loading_plan', labelAr: 'خطة التحميل', labelEn: 'Loading Plan', icon: Truck, moduleKey: 'loading_plan' },
      { id: 'truck_dispatch', labelAr: 'تسليم واستلام الشاحنات', labelEn: 'Truck Dispatch & Receiving', icon: PackageCheck, moduleKey: 'truck_dispatch' },
      { id: 'sales_invoicing', labelAr: 'الفواتير وإذون التسليم', labelEn: 'Sales Invoicing', icon: Receipt, moduleKey: 'sales_invoicing' },
      { id: 'price_lists', labelAr: 'قوائم الأسعار', labelEn: 'Price Lists', icon: BadgeDollarSign, moduleKey: 'price_lists' },
      { id: 'client_contracts', labelAr: 'عقود وخصومات العملاء', labelEn: 'Client Contracts', icon: Handshake, moduleKey: 'client_contracts' },
    ],
    hr: [
      { id: 'employees', labelAr: 'سجل العاملين', labelEn: 'Employees Directory', icon: Users, moduleKey: 'employees' },
    ]
  };

  // Derive nav items dynamically for the active module with dynamic tab appearance & custom order sequence
  const rawCurrentModuleNavItems = MODULE_NAV_DEFINITIONS[activeModule] || MODULE_NAV_DEFINITIONS.master_data || MODULE_NAV_DEFINITIONS.purchases;
  const currentModuleNavItems = rawCurrentModuleNavItems
    .map((item) => {
      const customConfig = tabAppearanceMap[item.id];
      if (customConfig) {
        return {
          ...item,
          labelAr: customConfig.labelAr || item.labelAr,
          labelEn: customConfig.labelEn || item.labelEn,
          icon: customConfig.iconName ? getIconComponent(customConfig.iconName) : item.icon,
          color: customConfig.color || '#059669',
          order: typeof customConfig.order === 'number' ? customConfig.order : 99,
        };
      }
      return { ...item, color: '#059669', order: 99 };
    })
    .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));

  const navItems = currentModuleNavItems
    .filter((item) => {
      if (currentUser.isGeneralAdmin || currentUser.role === 'general_admin') return true;
      return effectivePermissions.modules[item.moduleKey] !== false;
    })
    .map((item) => ({
      ...item,
      label: isAr ? item.labelAr : item.labelEn,
    }));

  const handleSelectModule = (moduleId, targetTab) => {
    const resolved = resolveModuleAndTab(moduleId, targetTab);
    const resolvedModule = resolved.module || moduleId;
    const resolvedTargetTab = resolved.tab || targetTab;

    setActiveModule(resolvedModule);
    if (resolvedModule === 'landing') {
      setActiveTab('landing');
      return;
    }

    const moduleNav = MODULE_NAV_DEFINITIONS[resolvedModule] || [];
    const permittedNav = moduleNav
      .map((item) => {
        const customConfig = tabAppearanceMap[item.id];
        return {
          ...item,
          order: typeof customConfig?.order === 'number' ? customConfig.order : 99,
        };
      })
      .filter((item) => {
        if (currentUser.isGeneralAdmin || currentUser.role === 'general_admin') return true;
        return effectivePermissions.modules[item.moduleKey] !== false;
      })
      .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));

    const userDefault = currentUser?.defaultModuleTabs?.[resolvedModule];
    const isTargetPermitted = resolvedTargetTab && permittedNav.some((t) => t.id === resolvedTargetTab);
    const isUserDefaultPermitted = userDefault && permittedNav.some((t) => t.id === userDefault);
    const defaultFallback =
      resolvedModule === 'master_data'
        ? 'items'
        : resolvedModule === 'production'
        ? 'work_orders'
        : resolvedModule === 'purchases'
        ? 'orders'
        : resolvedModule === 'finance'
        ? 'cash_safes'
        : 'dashboard';
    const isFallbackPermitted = permittedNav.some((t) => t.id === defaultFallback);

    // Pick strictly from visible tabs
    const resolvedTab =
      (isTargetPermitted ? resolvedTargetTab : null) ||
      (isUserDefaultPermitted ? userDefault : null) ||
      (isFallbackPermitted ? defaultFallback : null) ||
      permittedNav[0]?.id ||
      defaultFallback;

    setActiveTab(resolvedTab);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('tawoos_last_active_tab', resolvedTab);
        sessionStorage.setItem('tawoos_last_active_module', resolvedModule);
      }
    } catch (_) {}
  };

  // Persist user preferred default tab per module to Firestore
  const handleUpdateUserDefaultTab = async (moduleId, tabId) => {
    try {
      const currentDefaults = currentUser.defaultModuleTabs || {};
      const updated = { ...currentDefaults, [moduleId]: tabId };
      await setDoc(
        doc(db, 'users', currentUser.id),
        {
          defaultModuleTabs: updated,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      console.error('Error saving user default tab preference:', err);
    }
  };

  // Scoped Permissions Matrix Modal State
  const [scopedMatrixModal, setScopedMatrixModal] = useState({
    isOpen: false,
    scopeType: 'module',
    targetKey: ''
  });

  const handleOpenScopedMatrix = (scopeType, targetKey) => {
    setScopedMatrixModal({
      isOpen: true,
      scopeType,
      targetKey
    });
  };

  if (authActionParams) {
    return (
      <AuthActionPage
        mode={authActionParams.mode}
        oobCode={authActionParams.oobCode}
        continueUrl={authActionParams.continueUrl}
        isAr={isAr}
        onToggleLanguage={toggleLanguage}
        onReturnToLogin={() => setAuthActionParams(null)}
      />
    );
  }

  if (authState.status === 'checking') {
    return (
      <PeacockLoader
        fullScreen
        size="xl"
        text={isAr ? 'جاري التحقق من جلسة الدخول...' : 'Checking authentication session...'}
      />
    );
  }

  if (authState.status !== 'authenticated') {
    return (
      <AuthLoginGate
        isAr={isAr}
        onToggleLanguage={toggleLanguage}
        authError={authState.error}
        isVerifying={authState.status === 'checking' && Boolean(authState.firebaseUser)}
        unauthorizedEmail={authState.unauthorizedEmail}
        onSignOutUnauthorized={handleSignOut}
        useEmulators={Boolean(import.meta?.env?.VITE_USE_EMULATORS === 'true')}
      />
    );
  }

  return (
    <CommentProvider
      currentUser={currentUser}
      usersList={usersList}
      cloudPermissions={cloudPermissions}
      cloudDeptPermissions={cloudDeptPermissions}
      departmentsList={departmentsList}
      onSelectModule={handleSelectModule}
    >
      <div 
        style={{ fontFamily: "'Cairo', sans-serif" }} 
        className="min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans"
      >
        {/* 1. Global Navigation Bar */}
        <TopNavbar
        activeModule={activeModule}
        activeTab={activeTab}
        onSelectModule={handleSelectModule}
        currentUser={currentUser}
        testUsers={usersList}
        onlineTeammates={onlineTeammates}
        onSelectUser={canUsePersonaSwitcher ? handleSwitchUser : null}
        onSignOut={handleSignOut}
        effectivePermissions={effectivePermissions}
        isSidebarVisible={isSidebarVisible}
        onToggleSidebarVisibility={() => setIsSidebarVisible(!isSidebarVisible)}
        headerAlerts={headerAlerts}
      />

      {canUsePersonaSwitcher && currentUser.id !== authenticatedErpUser.id && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {isAr
              ? `معاينة بصلاحيات: ${currentUser.nameAr || currentUser.name} (${currentUser.role || 'standard'})`
              : `Developer Persona Preview: ${currentUser.name || currentUser.nameAr} (${currentUser.role || 'standard'})`}
          </span>
          <button
            type="button"
            onClick={() => handleSwitchUser(authenticatedErpUser.id)}
            className="px-2.5 py-0.5 rounded-lg bg-amber-900 hover:bg-amber-800 text-white text-[11px] font-black cursor-pointer"
          >
            {isAr ? 'العودة لحساب المدير العام' : 'Return to General Admin'}
          </button>
        </div>
      )}

      {/* 15-Second Auto-Dismissing In-App Alert Popup */}
      <InAppAlertToast
        alerts={headerAlerts.activeToasts}
        onDismiss={headerAlerts.dismissToast}
        onNavigate={(alertItem) => {
          if (alertItem.targetTab) {
            handleSelectModule(alertItem.targetModule || activeModule, alertItem.targetTab);
            highlightTargetRow(alertItem.highlightId || alertItem.docId);
          }
        }}
      />

      {/* Main Body */}
      <div className="flex flex-1 relative overflow-visible">
        {/* Mobile Backdrop for Off-Canvas Sidebar */}
        {isSidebarVisible && activeTab !== 'landing' && activeTab !== 'admin_panel' && (
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-40 md:hidden animate-in fade-in duration-200"
            onClick={() => setIsSidebarVisible(false)}
          />
        )}

        {/* Adaptive Sticky (Desktop) / Off-Canvas (Mobile) Sidebar */}
        {activeTab !== 'landing' && activeTab !== 'admin_panel' && (
          <aside 
            className={`
              fixed inset-y-0 start-0 z-50 md:sticky md:top-[53px] md:z-30
              h-full md:h-[calc(100vh-53px)] md:h-[calc(100dvh-53px)] md:max-h-[calc(100dvh-53px)]
              bg-white border-e border-slate-200 transition-all duration-300 ease-in-out flex flex-col py-2.5 shadow-xl md:shadow-xs shrink-0
              ${isSidebarExpanded ? 'w-72 md:w-72 px-3' : 'w-72 md:w-18 px-3 md:px-2'}
              ${isSidebarVisible ? 'translate-x-0' : '-translate-x-full md:translate-x-0 rtl:translate-x-full rtl:md:translate-x-0 hidden md:flex'}
            `}
          >
            {/* Top Internal Collapse/Expand Button & Mobile Close */}
            <div className="flex items-center justify-between md:justify-end mb-1.5 px-1 shrink-0">
              <div className="md:hidden font-bold text-xs text-slate-800 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                <span>{isAr ? 'قائمة التنقل' : 'Navigation Menu'}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsSidebarExpanded(!isSidebarExpanded);
                    setShowCollapsedUserMenu(false);
                    setCollapsedTooltip(null);
                  }}
                  className="hidden md:flex p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title={isSidebarExpanded ? (isAr ? 'تصغير القائمة' : 'Collapse Sidebar') : (isAr ? 'توسيع القائمة' : 'Expand Sidebar')}
                >
                  {isSidebarExpanded ? <PanelLeftClose className="h-4 w-4 rtl:rotate-180" /> : <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsSidebarVisible(false)}
                  className="md:hidden p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title={isAr ? 'إغلاق القائمة' : 'Close Menu'}
                >
                  <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
                </button>
              </div>
            </div>

            {/* Navigation Links List */}
            <nav
              onScroll={() => collapsedTooltip && setCollapsedTooltip(null)}
              className="space-y-1 flex-1 min-h-0 overflow-y-auto overflow-x-hidden pe-0.5"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const tabColor = item.color || '#059669';
                const { r, g, b } = hexToRgb(tabColor);
                const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');

                return (
                  <div
                    key={item.id}
                    className="relative group flex items-center w-full"
                    onMouseEnter={(e) => {
                      if (!isSidebarExpanded && window.innerWidth >= 768) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setCollapsedTooltip({
                          label: item.label,
                          color: tabColor,
                          top: rect.top + rect.height / 2,
                          rectLeft: rect.left,
                          rectRight: rect.right,
                        });
                      }
                    }}
                    onMouseLeave={() => {
                      if (!isSidebarExpanded) setCollapsedTooltip(null);
                    }}
                  >
                    <button
                      onClick={() => {
                        setActiveTab(item.id);
                        setShowCollapsedUserMenu(false);
                        setCollapsedTooltip(null);
                        if (window.innerWidth < 768) {
                          setIsSidebarVisible(false);
                        }
                      }}
                      style={isActive ? {
                        background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.15) 0%, rgba(${r}, ${g}, ${b}, 0.05) 100%)`,
                        borderInlineStart: `3.5px solid ${tabColor}`,
                        color: tabColor,
                        boxShadow: `0 2px 8px -2px rgba(${r}, ${g}, ${b}, 0.25)`
                      } : undefined}
                      className={`w-full flex items-center rounded-xl text-[13px] font-medium transition-all duration-150 cursor-pointer ${
                        isSidebarExpanded
                          ? 'gap-2.5 px-3 py-2 justify-start'
                          : 'justify-start md:justify-center px-3 py-2.5 md:p-3 gap-2.5 md:gap-0'
                      } ${
                        isActive
                          ? 'font-bold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-5 w-5 shrink-0 transition-colors ${!isActive ? 'text-slate-400 group-hover:text-slate-600' : ''}`}
                        style={isActive ? { color: tabColor } : undefined}
                      />
                      <span className={`min-w-0 flex-1 text-start leading-snug line-clamp-2 whitespace-normal break-words ${!isSidebarExpanded ? 'md:hidden' : ''}`}>
                        {item.label}
                      </span>
                    </button>

                    {/* General Admin Quick Tab Actions: Customize Tab Appearance + Permission Shield */}
                    {isSidebarExpanded && isGeneralAdmin && (
                      <div className="absolute end-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 z-10 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity bg-white/95 backdrop-blur-xs px-1 py-0.5 rounded-lg border border-slate-200/80 shadow-xs">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAdminPanelSubTab('tab_appearance');
                            setAdminPanelTabFocus(item.id);
                            setActiveTab('admin_panel');
                          }}
                          className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition cursor-pointer"
                          title={isAr ? `تخصيص مظهر ولون وأيقونة: ${item.label}` : `Customize icon & color for ${item.label}`}
                        >
                          <Palette className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenScopedMatrix('tab', item.moduleKey || item.id);
                          }}
                          className="p-1 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition cursor-pointer"
                          title={isAr ? `ضبط صلاحيات تبويب: ${item.label}` : `Configure permissions for ${item.label}`}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            {/* Elegant Fixed-Position Hover Tooltip for Collapsed Sidebar (Never Clipped by Overflow) */}
            {!isSidebarExpanded && collapsedTooltip && (
              <div
                style={{
                  top: `${collapsedTooltip.top}px`,
                  ...(isAr
                    ? { right: `${window.innerWidth - collapsedTooltip.rectLeft + 10}px` }
                    : { left: `${collapsedTooltip.rectRight + 10}px` }),
                }}
                className="hidden md:flex fixed -translate-y-1/2 z-[120] pointer-events-none items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/95 text-white text-xs font-bold shadow-2xl border border-slate-700/80 backdrop-blur-xs whitespace-nowrap animate-in fade-in zoom-in-95 duration-100"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: collapsedTooltip.color || '#10b981' }}
                />
                <span>{collapsedTooltip.label}</span>
              </div>
            )}

            {/* Pinned Bottom Footer Section: Admin Panel, Persona Switcher & Language Toggle */}
            {/* Footer Controls Container */}
            <div className="mt-auto pt-2 border-t border-slate-200 space-y-1.5 shrink-0 bg-white pb-1">
              {/* --- MOBILE DRAWER ADAPTIVE CONTROLS (md:hidden) --- */}
              <div className="md:hidden space-y-2 p-1">
                {/* 1. Admin Panel Link */}
                {(currentUser.isGeneralAdmin || currentUser.role === 'general_admin') && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab(activeTab === 'admin_panel' ? 'landing' : 'admin_panel');
                      setIsSidebarVisible(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer border min-h-[42px] ${
                      activeTab === 'admin_panel'
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                    }`}
                  >
                    <ShieldAlert className={`h-4 w-4 shrink-0 ${activeTab === 'admin_panel' ? 'text-white' : 'text-emerald-600'}`} />
                    <span>{isAr ? 'لوحة التحكم العامة' : 'Admin Panel'}</span>
                  </button>
                )}

                {/* 2. User Persona Selector (Admin Only) or Authenticated Identity */}
                {canUsePersonaSwitcher ? (
                  <div className="flex items-center gap-2.5 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200 min-h-[44px]">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <span className="text-[10px] text-slate-400 block font-medium leading-none mb-1">
                        {isAr ? 'المستخدم النشط (تبديل المطور):' : 'Active Persona (Dev Preview):'}
                      </span>
                      <select
                        value={currentUser.id}
                        onChange={(e) => handleSwitchUser(e.target.value)}
                        className="w-full bg-transparent text-xs text-slate-900 font-extrabold focus:outline-none cursor-pointer truncate"
                        title={isAr ? 'تبديل المستخدم' : 'Switch live user persona'}
                      >
                        {usersList.map((u) => {
                          const displayName = isAr
                            ? (u.nameAr || u.name || u.id)
                            : (u.name || u.nameAr || u.id);
                          const roleBadge = u.isGeneralAdmin || u.role === 'general_admin'
                            ? (isAr ? 'مسؤول عام' : 'Admin')
                            : (isAr ? 'مستخدم' : 'User');
                          return (
                            <option key={u.id} value={u.id}>
                              {displayName} ({roleBadge})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200 min-h-[44px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span className="text-xs font-extrabold text-slate-900 truncate">
                        {isAr ? (currentUser.nameAr || currentUser.name) : (currentUser.name || currentUser.nameAr)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 cursor-pointer"
                      title={isAr ? 'تسجيل الخروج' : 'Sign Out'}
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* 3. Language Toggle */}
                <button
                  type="button"
                  onClick={toggleLanguage}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer border bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 min-h-[44px]"
                >
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>{isAr ? 'لغة الواجهة:' : 'Language:'}</span>
                  </div>
                  <span className="text-emerald-700 font-extrabold bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 text-xs">
                    {isAr ? 'English' : 'العربية'}
                  </span>
                </button>
              </div>

              {/* --- DESKTOP SIDEBAR CONTROLS (hidden on mobile drawer) --- */}
              <div className="hidden md:block space-y-1.5">
                {/* 1. General Admin Control Panel Button */}
                {(currentUser.isGeneralAdmin || currentUser.role === 'general_admin') && (
                  <div className="relative group">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab(activeTab === 'admin_panel' ? 'landing' : 'admin_panel');
                        setShowCollapsedUserMenu(false);
                      }}
                      className={`w-full flex items-center rounded-xl text-xs font-bold transition cursor-pointer border ${
                        isSidebarExpanded ? 'gap-2.5 px-3 py-2 justify-start' : 'justify-center p-2.5'
                      } ${
                        activeTab === 'admin_panel'
                          ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                      }`}
                      title={isSidebarExpanded ? undefined : (isAr ? 'لوحة التحكم العامة' : 'Admin Control Panel')}
                    >
                      <ShieldAlert className={`h-4 w-4 shrink-0 ${activeTab === 'admin_panel' ? 'text-white' : 'text-emerald-600'}`} />
                      {isSidebarExpanded && (
                        <span className="truncate">{isAr ? 'لوحة التحكم العامة' : 'Admin Panel'}</span>
                      )}
                    </button>
                    {!isSidebarExpanded && (
                      <div className="absolute start-full top-1/2 -translate-y-1/2 ms-2.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg shadow-xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-all duration-150 z-50">
                        {isAr ? 'لوحة التحكم العامة' : 'Admin Control Panel'}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. User Persona Switcher (Admin Only) */}
                {canUsePersonaSwitcher && (
                <div className="relative" ref={collapsedUserMenuRef}>
                  {isSidebarExpanded ? (
                    <div className="flex items-center gap-2 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                      <select
                        value={currentUser.id}
                        onChange={(e) => handleSwitchUser(e.target.value)}
                        className="w-full bg-transparent text-xs text-slate-800 font-bold focus:outline-none cursor-pointer truncate"
                        title={isAr ? 'تبديل المستخدم' : 'Switch live user persona'}
                      >
                        {usersList.map((u) => {
                          const displayName = isAr
                            ? (u.nameAr || u.name || u.id)
                            : (u.name || u.nameAr || u.id);
                          const roleBadge = u.isGeneralAdmin || u.role === 'general_admin'
                            ? (isAr ? 'مسؤول عام' : 'Admin')
                            : (isAr ? 'مستخدم' : 'User');
                          return (
                            <option key={u.id} value={u.id}>
                              {displayName} ({roleBadge})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowCollapsedUserMenu(!showCollapsedUserMenu)}
                        className={`w-full flex items-center justify-center p-2.5 rounded-xl border cursor-pointer transition ${
                          showCollapsedUserMenu
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300 shadow-xs'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                        }`}
                        title={isAr ? `المستخدم الحالي: ${currentUser.nameAr || currentUser.name}` : `Current User: ${currentUser.name}`}
                      >
                        <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      </button>

                      {/* Collapsed Persona Flyout Popover Menu */}
                      {showCollapsedUserMenu && (
                        <div className="absolute start-full bottom-0 ms-2.5 z-60 w-60 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2 animate-in fade-in zoom-in-95 duration-150 text-start space-y-1">
                          <div className="px-2.5 py-1 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1 flex items-center justify-between">
                            <span>{isAr ? 'تبديل المستخدم' : 'Switch User Persona'}</span>
                            <span className="text-[9px] font-mono text-emerald-600 font-bold">{usersList.length}</span>
                          </div>
                          <div className="space-y-0.5 max-h-56 overflow-y-auto">
                            {usersList.map((u) => {
                              const isSelected = u.id === currentUser.id;
                              return (
                                <button
                                  key={u.id}
                                  type="button"
                                  onClick={() => {
                                    handleSwitchUser(u.id);
                                    setShowCollapsedUserMenu(false);
                                  }}
                                  className={`w-full flex items-center justify-between p-2 rounded-xl text-xs font-bold transition cursor-pointer text-start ${
                                    isSelected
                                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 shadow-xs'
                                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                                  }`}
                                >
                                  <div className="truncate">
                                    <div className="truncate text-slate-900 font-bold">{isAr ? (u.nameAr || u.name) : (u.name || u.nameAr)}</div>
                                    <div className="text-[10px] text-slate-400 font-normal truncate">{u.role}</div>
                                  </div>
                                  {isSelected && <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
                )}

                {/* 3. Language Toggle Button */}
                <div className="relative group">
                  <button
                    type="button"
                    onClick={toggleLanguage}
                    className={`w-full flex items-center rounded-xl text-xs font-bold transition cursor-pointer border bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 ${
                      isSidebarExpanded ? 'gap-2.5 px-3 py-2 justify-start' : 'justify-center p-2.5'
                    }`}
                    title={isSidebarExpanded ? undefined : (isAr ? 'تبديل اللغة' : 'Toggle Language')}
                  >
                    <Globe className="h-4 w-4 text-emerald-600 shrink-0" />
                    {isSidebarExpanded && (
                      <span className="truncate">{isAr ? 'English' : 'العربية'}</span>
                    )}
                  </button>
                  {!isSidebarExpanded && (
                    <div className="absolute start-full top-1/2 -translate-y-1/2 ms-2.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg shadow-xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-all duration-150 z-50">
                      {isAr ? 'English' : 'العربية'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* Viewport */}
        <main className="flex-1 p-2.5 sm:p-4 md:p-8 pb-22 md:pb-8 overflow-x-hidden min-w-0">
          <div className="bg-white rounded-2xl shadow-xs border border-slate-200 p-3 sm:p-5 md:p-6 min-h-[500px] flex flex-col justify-start">
            {isBooting ? (
              <div className="flex-1 min-h-[400px] flex items-center justify-center">
                <PeacockLoader size="xl" text={isAr ? 'جاري تحميل بيئة العمل السحابية...' : 'Connecting to Cloud ERP...'} />
              </div>
            ) : (
              <>
                {activeTab !== 'landing' && activeTab !== 'admin_panel' && (
                  <TabPageHeaderBanner
                    activeTab={activeTab}
                    currentUser={currentUser}
                    onOpenTabCustomizer={(tabId) => {
                      setAdminPanelSubTab('tab_appearance');
                      setAdminPanelTabFocus(tabId);
                      setActiveTab('admin_panel');
                    }}
                    onOpenTabPermissions={(tabId) => {
                      const allNavItems = [
                        ...(MODULE_NAV_DEFINITIONS.master_data || []),
                        ...(MODULE_NAV_DEFINITIONS.purchases || []),
                        ...(MODULE_NAV_DEFINITIONS.production || []),
                        ...(MODULE_NAV_DEFINITIONS.finance || []),
                        ...(MODULE_NAV_DEFINITIONS.sales || [])
                      ];
                      const item = allNavItems.find((n) => n.id === tabId);
                      handleOpenScopedMatrix('tab', item?.moduleKey || tabId);
                    }}
                  />
                )}

                {/* 1. Landing Hub View */}
                {activeTab === 'landing' && (
                  <LandingPage
                    currentUser={currentUser}
                    effectivePermissions={effectivePermissions}
                    onSelectModule={handleSelectModule}
                    onOpenAdminPermissions={handleOpenScopedMatrix}
                    usersList={usersList}
                    onSelectUser={canUsePersonaSwitcher ? handleSwitchUser : null}
                    onSignOut={handleSignOut}
                    onToggleLanguage={toggleLanguage}
                    onOpenAdminPanel={() => {
                      setAdminPanelSubTab('users');
                      setActiveTab('admin_panel');
                    }}
                    onUpdateDefaultTab={handleUpdateUserDefaultTab}
                  />
                )}

                {activeTab === 'dashboard' && <p className="text-slate-500 text-sm">Dashboard metrics view coming next...</p>}
            
            {/* ========================================================================= */}
            {/* 12 MASTER COLLECTIONS (MASTER DATABASE MODULE)                            */}
            {/* ========================================================================= */}
            {activeTab === 'items' && (
              <ItemMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'suppliers' && (
              <SupplierMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'clients' && (
              <ClientMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'client_segments' && (
              <ClientSegmentsMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'categories' && (
              <CategoriesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'finished_products' && (
              <FinishedProductsMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'finished_product_categories' && (
              <FGCategoriesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'bom' && (
              <BOMRecipesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'intermediate_bom' && (
              <IntermediateBOMMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'production_processes' && (
              <ProductionProcessesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'warehouses' && (
              <WarehouseMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'safes' && (
              <SafesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {(activeTab === 'bank_accounts' || (activeTab === 'banks' && activeModule === 'master_data')) && (
              <BankAccountsMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'vehicles' && (
              <VehiclesMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'departments' && (
              <DepartmentsMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {(activeTab === 'employees' || activeTab === 'users' || activeTab === 'production_workers') && (
              <EmployeesDirectoryMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
                initialAccessFilter={
                  activeTab === 'users'
                    ? 'system'
                    : activeTab === 'production_workers'
                    ? 'worker'
                    : 'all'
                }
              />
            )}
            {activeTab === 'system_config' && (
              <SystemConfigMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
                onOpenTabAppearance={() => {
                  setAdminPanelSubTab('tab_appearance');
                  setActiveTab('admin_panel');
                }}
                onOpenPermissionsMatrix={() => {
                  setAdminPanelSubTab('permissions');
                  setActiveTab('admin_panel');
                }}
              />
            )}

            {/* ========================================================================= */}
            {/* OPERATIONAL PURCHASES & INVENTORY VIEWS                                  */}
            {/* ========================================================================= */}
            {activeTab === 'orders' && (
              <POCreation 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'receipts' && (
              <GoodsReceipt 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'transfers' && (
              <StockTransfers 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'stock' && (
              <StockBalances 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'stock_count' && (
              <StockCount 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'spare_parts' && (
              <SparePartsConsumption 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}

            {/* ========================================================================= */}
            {/* OPERATIONAL PRODUCTION & FLOOR EXECUTION VIEWS                            */}
            {/* ========================================================================= */}
            {activeTab === 'work_orders' && (
              <WorkOrdersMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'liquid_tanks' && (
              <LiquidTanksMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'liquid_storage' && (
              <FloorLiquidStorage 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'faulty_fg' && (
              <FaultyFGReturnMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'fg_inward' && (
              <FinishedGoodsInward 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'fg_balances' && (
              <FgBalancesMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'production_reports' && (
              <ProductionPerformanceReports 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}

            {/* ========================================================================= */}
            {/* SALES & COMMERCIAL MODULE                                                 */}
            {/* ========================================================================= */}
            {activeTab === 'sales_orders' && (
              <SalesOrdersMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'loading_plan' && (
              <SalesLoadingPlanMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'truck_dispatch' && (
              <TruckDispatchMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions}
                departmentsList={departmentsList}
                departmentOverrides={cloudDeptPermissions}
                userOverrides={cloudPermissions}
                usersList={usersList}
              />
            )}
            {activeTab === 'sales_invoicing' && (
              <SalesInvoicingMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'price_lists' && (
              <PriceListsMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}
            {activeTab === 'client_contracts' && (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center max-w-2xl mx-auto my-8 shadow-xs space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto shadow-inner">
                  <Handshake className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-lg font-black text-slate-900">
                    {isAr ? 'عقود وخصومات العملاء' : 'Client Contracts & Rebates'}
                  </h3>
                  <p className="text-sm text-slate-500 font-medium">
                    {isAr
                      ? 'المرحلة القادمة: سيتم ربط اتفاقيات العملاء السنوية، والخصومات الممنوحة، والعمولات الشرائحية في هذا التبويب.'
                      : 'Upcoming milestone: Annual customer volume agreements, progressive discount tiers, and contractual rebates will be managed here.'}
                  </p>
                </div>
                <div className="pt-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isAr ? 'قيد التطوير والتجهيز' : 'In Progress'}</span>
                  </span>
                </div>
              </div>
            )}
            {activeTab === 'customers' && (
              <ClientMaster 
                currentUser={currentUser} 
                permissions={effectivePermissions} 
              />
            )}

            {/* ========================================================================= */}
            {/* FINANCE, ACCOUNTS & TREASURY MODULE                                       */}
            {/* ========================================================================= */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && (
              activeTab === 'cash_safes' || 
              activeTab === 'cash_safes_hub' || 
              activeTab === 'custodies_advances' || 
              (activeModule === 'finance' && !['banks', 'accounts', 'financial_statements', 'party_statements', 'dues_tracking'].includes(activeTab))
            ) && (
              <CashSafesMaster
                currentUser={currentUser}
                usersList={usersList}
                effectivePermissions={effectivePermissions}
                activeTab={activeTab}
                onSelectTab={(tabId) => handleSelectModule('finance', tabId)}
              />
            )}

            {/* Dues & Installments Tracking (#dues_tracking) */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'dues_tracking' && (
              <DuesTrackingMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}

            {/* Chart of Accounts & General Ledger (#accounts) */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'accounts' && (
              <ChartOfAccountsMaster
                currentUser={currentUser}
                onNavigateToStatements={() => handleSelectModule('finance', 'financial_statements')}
                onNavigateToCash={() => handleSelectModule('finance', 'cash_safes')}
              />
            )}

            {/* Partner Statements of Account (#party_statements) */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'party_statements' && (
              <PartnerStatementsMaster currentUser={currentUser} />
            )}

            {/* Financial Statements Suite (#financial_statements) */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'financial_statements' && (
              <FinancialStatementsMaster
                currentUser={currentUser}
                onNavigateToAccounts={() => handleSelectModule('finance', 'accounts')}
                onNavigateToCash={() => handleSelectModule('finance', 'cash_safes')}
              />
            )}

            {/* Bank Accounts & Cheques (#banks) in Finance */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'banks' && activeModule === 'finance' && (
              <FinanceUpcomingView
                tabId="banks"
                onNavigateToCash={() => handleSelectModule('finance', 'cash_safes')}
                onNavigateToBankMaster={() => handleSelectModule('master_data', 'banks')}
                isAr={isAr}
              />
            )}

            {/* Admin Panel (General Admin Only) */}
            {activeTab === 'admin_panel' && (currentUser.isGeneralAdmin || currentUser.role === 'general_admin') && (
              <AdminControlPanel 
                currentUser={currentUser}
                initialSubTab={adminPanelSubTab || 'users'}
                initialTabFocus={adminPanelTabFocus}
                onClose={() => {
                  if (activeModule === 'finance') {
                    handleSelectModule('finance', adminPanelTabFocus || 'cash_safes');
                  } else {
                    handleSelectModule(activeModule, adminPanelTabFocus);
                  }
                }}
              />
            )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Adaptive Mobile Bottom Navigation Dock (md:hidden) */}
      <nav 
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-slate-200 z-40 px-2 py-1.5 flex items-center justify-around shadow-lg"
      >
        {/* 1. Home Gateway */}
        <button
          type="button"
          onClick={() => {
            handleSelectModule('landing', 'landing');
            setIsSidebarVisible(false);
          }}
          className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
            activeTab === 'landing'
              ? 'text-emerald-700 font-bold bg-emerald-50/80'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Home className={`h-4.5 w-4.5 ${activeTab === 'landing' ? 'text-emerald-600' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-none">{isAr ? 'الرئيسية' : 'Home'}</span>
        </button>

        {/* 2. Materials & Purchases Hub */}
        <button
          type="button"
          onClick={() => {
            handleSelectModule('purchases', 'orders');
            setIsSidebarVisible(false);
          }}
          className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
            activeModule === 'purchases' && activeTab !== 'stock'
              ? 'text-emerald-700 font-bold bg-emerald-50/80'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <ShoppingCart className={`h-4.5 w-4.5 ${activeModule === 'purchases' && activeTab !== 'stock' ? 'text-emerald-600' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-none">{isAr ? 'الخامات' : 'Materials'}</span>
        </button>

        {/* 3. Production & Floor Hub */}
        <button
          type="button"
          onClick={() => {
            handleSelectModule('production', 'work_orders');
            setIsSidebarVisible(false);
          }}
          className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
            activeModule === 'production'
              ? 'text-emerald-700 font-bold bg-emerald-50/80'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Factory className={`h-4.5 w-4.5 ${activeModule === 'production' ? 'text-emerald-600' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-none">{isAr ? 'الإنتاج' : 'Production'}</span>
        </button>

        {/* 4. Stock Balances SSOT */}
        <button
          type="button"
          onClick={() => {
            handleSelectModule('purchases', 'stock');
            setIsSidebarVisible(false);
          }}
          className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
            activeTab === 'stock'
              ? 'text-emerald-700 font-bold bg-emerald-50/80'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Boxes className={`h-4.5 w-4.5 ${activeTab === 'stock' ? 'text-emerald-600' : 'text-slate-400'}`} />
          <span className="text-[10px] leading-none">{isAr ? 'المخازن' : 'Stock'}</span>
        </button>

        {/* 5. Menu Drawer Trigger */}
        <button
          type="button"
          onClick={() => setIsSidebarVisible(!isSidebarVisible)}
          className={`flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition cursor-pointer ${
            isSidebarVisible
              ? 'text-emerald-700 font-bold bg-emerald-100/70'
              : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Menu className={`h-4.5 w-4.5 ${isSidebarVisible ? 'text-emerald-600' : 'text-slate-500'}`} />
          <span className="text-[10px] leading-none">{isAr ? 'القائمة' : 'Menu'}</span>
        </button>
      </nav>

      {/* Global Scoped Permissions Matrix Modal */}
      <ScopedPermissionMatrixModal
        isOpen={scopedMatrixModal.isOpen}
        onClose={() => setScopedMatrixModal({ isOpen: false, scopeType: 'module', targetKey: '' })}
        scopeType={scopedMatrixModal.scopeType}
        targetKey={scopedMatrixModal.targetKey}
        currentUser={currentUser}
        usersList={usersList}
        departmentsList={departmentsList}
      />

      {/* Global Real-Time Collaborative Comment Overlays (Google Sheets Engine) */}
      <CommentContextMenu />
      <CommentThreadPopover />
      <GlobalCommentsDrawer />
    </div>
  </CommentProvider>
  );
}