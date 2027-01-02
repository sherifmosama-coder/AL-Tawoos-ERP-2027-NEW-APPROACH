import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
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
  Percent,
  Users,
  Clock,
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
  LogOut,
  Gauge,
  Wallet,
  GitBranch,
  Rows2,
  Rows3,
  Repeat
} from 'lucide-react';
import AuthLoginGate from './components/AuthLoginGate';
import LandingPage from './components/LandingPage';
import TopNavbar from './components/TopNavbar';
import QrScannerModal from './components/QrScannerModal';
import MobileBottomNavBar from './components/MobileBottomNavBar';
import { initMobileTableCardsObserver } from './utils/mobileTableEnhancer';
import OpeningBalancesHub from './components/openingBalances/OpeningBalancesHub';
import {
  canAccessOpeningBalancesModule,
  getAssignedOpeningTabs,
  fromOpeningRouteTabId,
  toOpeningRouteTabId,
  isOpeningRouteTab,
  OPENING_CONFIG_DOC_PATH,
} from './utils/openingBalancesSchema';
import TabPageHeaderBanner from './components/TabPageHeaderBanner';
import {
  getStoredTabConfigs,
  getStoredModuleAppearance,
  initTabAppearanceLiveSync,
  getIconComponent,
  hexToRgb
} from './utils/tabAppearanceConfig';
import ItemMaster from './components/ItemMaster';
import SupplierTollingMaster from './components/SupplierTollingMaster';
import SupplierMaster from './components/SupplierMaster';
import ClientMaster from './components/ClientMaster';
import ClientContractsMaster from './components/ClientContractsMaster';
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
import HrOrgAndUsersMaster from './components/hr/HrOrgAndUsersMaster';
import HrConfigMaster from './components/hr/HrConfigMaster';
import HrInsuranceMaster from './components/hr/HrInsuranceMaster';
import HrAttendanceAndLeavesMaster from './components/hr/HrAttendanceAndLeavesMaster';
import HrPayrollMaster from './components/hr/HrPayrollMaster';
import HrCommissionsMaster from './components/hr/HrCommissionsMaster';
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
import BanksMaster from './components/BanksMaster';
import FinancialStatementsMaster from './components/FinancialStatementsMaster';
import PartnerStatementsMaster from './components/PartnerStatementsMaster';
import DuesTrackingMaster from './components/DuesTrackingMaster';
import GlRoutingHub from './components/finance/GlRoutingHub';
import FinanceUpcomingView from './components/FinanceUpcomingView';
import AdminControlPanel from './components/AdminControlPanel';
import ScopedPermissionMatrixModal from './components/ScopedPermissionMatrixModal';
import MobileUploadCaptureScreen from './components/MobileUploadCaptureScreen';
import FirebaseQuotaModal from './components/FirebaseQuotaModal';
import { clearFirebaseQuotaCache, CLIENT_QUOTA_TTL_MS, fetchFirebaseQuotaSnapshot, getCachedFirebaseQuotaSnapshot } from './utils/firebaseQuotaClient';
import { setActiveQuotaModuleContext } from './utils/firebaseQuotaTelemetry';
import { clearFirestoreSubscriptionPool } from './utils/firestoreSubscriptionPool';
import { useHeaderAlerts } from './hooks/useHeaderAlerts';
import { useUserPresence } from './hooks/useUserPresence';
import InAppAlertToast from './components/InAppAlertToast';
import { highlightTargetRow, resolveModuleAndTab } from './utils/notificationEngine';
import { parseHashLocation, buildCanonicalHash, buildRecordDeepUrl } from './utils/urlRouting';
import {
  buildRecentTabEntry,
  resolveRecentTabDeepLabels,
} from './utils/hrDeepLinkHelpers';
import { syncFcmUserDevice, unlinkCurrentFcmDevice } from './utils/fcmPushEngine';
import PeacockLoader, { ErpWorkspaceContentSkeleton } from './components/PeacockLoader';
import AuthActionPage from './components/AuthActionPage';
import { DEFAULT_ROLE_PERMISSIONS, resolveEffectivePermissions, isTabReadOnly } from './config/appArchitecture';
import { getRecordDepartmentIds } from './utils/personnelDirectory';
import { collection, doc, onSnapshot, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './firebase';
import { CommentProvider } from './context/CommentContext';
import { useNotification } from './context/NotificationContext';
import { isUserAuthorizedForTab } from './utils/commentEngine';
import CommentContextMenu from './components/comments/CommentContextMenu';
import CommentThreadPopover from './components/comments/CommentThreadPopover';
import GlobalCommentsDrawer from './components/comments/GlobalCommentsDrawer';

// Helper to initialize active route synchronously on startup / reload
const getInitialRoute = () => {
  if (typeof window === 'undefined') return { module: 'landing', tab: 'landing' };
  const rawHash = window.location.hash || '';
  const rawSearch = window.location.search || '';
  const searchParams = new URLSearchParams(rawSearch);
  const parsedHash = parseHashLocation(rawHash);

  const urlTab = parsedHash.tab || parsedHash.params.get('tab') || searchParams.get('tab') || '';
  const urlModule = parsedHash.params.get('module') || searchParams.get('module') || '';

  if (urlTab) {
    if (urlTab === 'landing') {
      return { module: 'landing', tab: 'landing' };
    }
    if (urlTab === 'admin_panel') {
      return { module: urlModule && urlModule !== 'landing' ? urlModule : 'landing', tab: 'admin_panel' };
    }
    const resolved = resolveModuleAndTab(urlModule, urlTab);
    if (resolved && resolved.module && resolved.tab) {
      return { module: resolved.module, tab: resolved.tab };
    }
  }

  const savedTab = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tawoos_last_active_tab') : null;
  const savedModule = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('tawoos_last_active_module') : null;

  if (savedTab && savedTab !== 'landing') {
    if (savedTab === 'admin_panel') {
      return { module: savedModule && savedModule !== 'landing' ? savedModule : 'landing', tab: 'admin_panel' };
    }
    const resolved = resolveModuleAndTab(savedModule || '', savedTab);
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
  const [quotaSnapshot, setQuotaSnapshot] = useState(() => getCachedFirebaseQuotaSnapshot());
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState('');
  const [showQuotaModal, setShowQuotaModal] = useState(false);
  const [quotaHoverCard, setQuotaHoverCard] = useState(null); // { top, rectLeft, rectRight }
  const [usersList, setUsersList] = useState([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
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
    return '';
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
    clearFirestoreSubscriptionPool();
    try {
      await markOfflineRef.current();
    } catch {
      // non-blocking
    }
    try {
      // Unlink this device's FCM token from the authenticated user BEFORE signOut
      await unlinkCurrentFcmDevice();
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
  const { showToast } = useNotification();
  const [cloudDeptPermissions, setCloudDeptPermissions] = useState({});
  const [departmentsList, setDepartmentsList] = useState([]);
  const [openingBalancesConfig, setOpeningBalancesConfig] = useState(null);
  const [openingConfigLoaded, setOpeningConfigLoaded] = useState(false);
  const [openingSessionsStatusMap, setOpeningSessionsStatusMap] = useState({});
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
      const detail = e?.detail;
      const rawTab = typeof detail === 'string' ? detail : detail?.tab;
      const rawMod = typeof detail === 'string' ? '' : detail?.module;
      if (!rawTab) return;
      const resolved = resolveModuleAndTab(rawMod, rawTab);
      if (resolved?.module) setActiveModule(resolved.module);
      if (resolved?.tab) setActiveTab(resolved.tab);
    };
    const handleHashRouting = () => {
      if (typeof window === 'undefined') return;
      const rawHash = window.location.hash || '';
      const rawSearch = window.location.search || '';

      const searchParams = new URLSearchParams(rawSearch);
      const parsedHash = parseHashLocation(rawHash);
      const hashParams = parsedHash.params;
      const hasHash = Boolean(rawHash && rawHash !== '#');

      // Prefer hash query params over window.location.search so old search params never override hash navigation
      const getParam = (key) =>
        (hasHash ? hashParams.get(key) || searchParams.get(key) : searchParams.get(key) || hashParams.get(key)) || '';

      const targetTab = parsedHash.tab || hashParams.get('tab') || searchParams.get('tab') || '';
      const targetModule = getParam('module');
      const voucherId = getParam('voucherId');
      const recordId = getParam('recordId') || getParam('id');
      const safeId = getParam('safeId') || getParam('safe');
      const subTab = getParam('subTab') || getParam('subtab');

      if (targetTab === 'landing') {
        setActiveModule('landing');
        setActiveTab('landing');
        return;
      }

      if (targetTab === 'admin_panel') {
        if (subTab) setAdminPanelSubTab(subTab);
        setActiveTab('admin_panel');
        return;
      }

      if (targetTab === 'fg_inward' || targetTab === 'fg_inwards' || targetTab === 'finished_goods_inward' || targetTab === 'finished_goods_inwards') {
        setActiveModule('production');
        setActiveTab('fg_inward');
        const targetPalletId = getParam('palletId');
        const mobileGate = getParam('mobileGate') || getParam('mobile');
        if (targetPalletId || mobileGate) {
          if (typeof window !== 'undefined') {
            window.__appFocusFgInward = { palletId: targetPalletId, mobileGate };
          }
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('app_focus_fg_inward', {
                detail: { palletId: targetPalletId, mobileGate },
              })
            );
          }, 300);
        }
      } else if (targetTab === 'fg_balances' || targetTab === 'fg_stock' || targetTab === 'finished_goods_stock') {
        setActiveModule('production');
        setActiveTab('fg_balances');
        const stocktakeDate = getParam('stocktakeDate') || getParam('date');
        const mobileStocktake = getParam('mobileStocktake') || getParam('mobile');
        const resolvedSubTab = subTab || (stocktakeDate || mobileStocktake ? 'stocktake' : '');
        if (resolvedSubTab || stocktakeDate || mobileStocktake) {
          if (typeof window !== 'undefined') {
            window.__appFocusFgBalances = {
              subTab: resolvedSubTab,
              stocktakeDate,
              mobileStocktake,
            };
          }
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('app_focus_fg_balances', {
                detail: {
                  subTab: resolvedSubTab,
                  stocktakeDate,
                  mobileStocktake,
                },
              })
            );
          }, 350);
        }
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
        const orderId = getParam('orderId');
        const focusOrder = getParam('focusOrder');
        const openAdjust = getParam('openAdjust');
        const openRetailSettle = getParam('openRetailSettle');
        const createForTrip = getParam('createForTrip');
        const orderType = getParam('orderType');
        const fromTripExtras = getParam('fromTripExtras');
        const settlementTripId = getParam('settlementTripId') || recordId;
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
        const tripId = getParam('tripId') || recordId;
        const docVersion = getParam('docVersion');
        const docNumber = getParam('docNumber');
        const openLatestDoc = getParam('openLatestDoc');
        const openReturn = getParam('openReturn');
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
      } else if (targetTab === 'banks' && targetModule !== 'master_data') {
        setActiveModule('finance');
        setActiveTab('banks');
        const subSubTab = getParam('subSubTab') || getParam('view');
        const printVoucher = getParam('printVoucher');
        const isPrintVoucher = printVoucher === '1' || printVoucher === 'true';
        const mobileUpload = getParam('mobileUpload');
        const isMobileUpload = mobileUpload === '1' || mobileUpload === 'true';
        if (typeof window !== 'undefined' && (subTab || subSubTab || isMobileUpload)) {
          window.__appFocusBanks = {
            subTab: isMobileUpload ? 'cheques' : subTab,
            subSubTab: isMobileUpload ? (subSubTab || 'register') : subSubTab,
          };
        }
        if (recordId) {
          if (isMobileUpload && typeof window !== 'undefined') {
            window.__appMobileUploadChequeTxId = recordId;
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent('app_mobile_upload_cheque', {
                  detail: { txId: recordId },
                })
              );
            }, 350);
          } else {
            if (isPrintVoucher && typeof window !== 'undefined') {
              window.__appPrintBankTxId = recordId;
            }
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent('app_focus_bank_tx', {
                  detail: { txId: recordId, subTab: subTab || 'journal', printVoucher: isPrintVoucher },
                })
              );
            }, 350);
          }
        }
      } else if (targetTab === 'dues_tracking' || targetTab === 'dues') {
        setActiveModule('finance');
        setActiveTab('dues_tracking');
        const subSubTab = getParam('subSubTab') || getParam('view');
        const clientId = getParam('clientId');
        const printVoucher = getParam('printVoucher');
        const printSrc = getParam('printSrc');
        const printConsolidatedGrn = getParam('printConsolidatedGrn');
        const printConsolidatedDate = getParam('printConsolidatedDate');
        if (subTab || subSubTab || clientId || recordId || printVoucher || printConsolidatedGrn) {
          const resolvedSubTab = subTab || (printVoucher || printConsolidatedGrn ? 'suppliers' : '');
          if (typeof window !== 'undefined') {
            window.__appFocusDuesTracking = {
              subTab: resolvedSubTab,
              subSubTab,
              clientId,
              recordId,
              printVoucher,
              printSrc,
              printConsolidatedGrn,
              printConsolidatedDate,
            };
          }
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('app_focus_dues_tracking', {
                detail: {
                  subTab: resolvedSubTab,
                  subSubTab,
                  clientId,
                  recordId,
                  printVoucher,
                  printSrc,
                  printConsolidatedGrn,
                  printConsolidatedDate,
                },
              })
            );
          }, 350);
        }
      } else if (
        targetTab === 'cash_safes' ||
        targetTab === 'cash_safes_hub' ||
        targetTab === 'custodies_advances' ||
        (!targetTab && (voucherId || recordId))
      ) {
        setActiveModule('finance');
        setActiveTab('cash_safes');
        const printVoucher = getParam('printVoucher');
        const isPrintVoucher = printVoucher === '1' || printVoucher === 'true';
        const effectiveSafeId = safeId || (!['safes', 'custodies', 'custodies_advances', 'safes_hub'].includes(subTab) ? subTab : '');
        const effectiveVoucherId = isPrintVoucher && !voucherId && typeof printVoucher === 'string' && printVoucher !== '1' && printVoucher !== 'true'
          ? printVoucher
          : voucherId;
        if (isPrintVoucher && effectiveVoucherId && typeof window !== 'undefined') {
          window.__appPrintCashVoucherId = effectiveVoucherId;
        }
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('app_focus_transaction', {
            detail: {
              voucherId: effectiveVoucherId,
              recordId,
              safeId: effectiveSafeId,
              subTab: targetTab === 'custodies_advances' ? 'custodies' : subTab,
              printVoucher: isPrintVoucher,
            }
          }));
        }, 350);
      } else if (targetTab) {
        const resolved = resolveModuleAndTab(targetModule, targetTab);
        if (resolved && resolved.module && resolved.tab) {
          setActiveModule(resolved.module);
          setActiveTab(resolved.tab);
        }
      }

      // Universal push/deep-link row highlight & comment thread opener (deferred until RBAC guard passes in auth effect)
      const highlightParam = getParam('recordId') || getParam('highlight');
      const commentThreadParam = getParam('commentThread');
      if (highlightParam || commentThreadParam) {
        if (typeof window !== 'undefined') {
          window.__pendingDeepLinkCheck = true;
        }
      }
    };

    handleHashRouting();
    window.addEventListener('hashchange', handleHashRouting);
    window.addEventListener('popstate', handleHashRouting);
    window.addEventListener('app_tab_config_updated', handleTabConfigUpdated);
    window.addEventListener('app_navigate_tab', handleAppNavigate);
    window.addEventListener('navigate_to_tab', handleAppNavigate);
    return () => {
      window.removeEventListener('hashchange', handleHashRouting);
      window.removeEventListener('popstate', handleHashRouting);
      window.removeEventListener('app_tab_config_updated', handleTabConfigUpdated);
      window.removeEventListener('app_navigate_tab', handleAppNavigate);
      window.removeEventListener('navigate_to_tab', handleAppNavigate);
    };
  }, []);

  // Synchronize browser URL hash synchronously (useLayoutEffect) BEFORE child sub-tab effects run
  useLayoutEffect(() => {
    if (typeof window === 'undefined' || !activeTab) return;
    const rawHash = window.location.hash || '';
    const parsed = parseHashLocation(rawHash);
    const currTab = parsed.tab;
    const currParams = parsed.params;

    let nextHash = '#landing';
    if (activeTab === 'landing') {
      nextHash = '#landing';
    } else if (activeTab === 'admin_panel') {
      nextHash = buildCanonicalHash('admin_panel', activeModule, currTab === 'admin_panel' ? currParams : null);
    } else {
      const currResolved = currTab ? resolveModuleAndTab(currParams.get('module') || '', currTab) : null;
      const isSameLogicalTab =
        currTab === activeTab ||
        Boolean(currResolved && currResolved.tab === activeTab && currResolved.module === activeModule);
      nextHash = buildCanonicalHash(activeTab, activeModule, isSameLogicalTab ? currParams : null);
    }

    if (window.location.hash !== nextHash) {
      if (!rawHash || rawHash === '#') {
        window.history.replaceState(null, '', nextHash);
      } else {
        window.location.hash = nextHash.slice(1);
      }
    }

    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('tawoos_last_active_tab', activeTab);
        if (activeModule) {
          sessionStorage.setItem('tawoos_last_active_module', activeModule);
        }
      }
    } catch (_) {}
  }, [activeTab, activeModule]);

  // 1. Subscribe to Live Cloud Users, Permissions & Departments ONLY after Firebase Auth + Claims verification
  useEffect(() => {
    if (authState.status !== 'authenticated') {
      clearFirestoreSubscriptionPool();
      setUsersList([]);
      setUsersLoaded(false);
      setOpeningConfigLoaded(false);
      return undefined;
    }

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        setUsersList(list);
        setUsersLoaded(true);
      },
      (error) => {
        console.warn('Firestore users snapshot listener failed (check rules):', error.message);
        setUsersLoaded(true);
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
    const unsubDepts = onSnapshot(
      collection(db, 'departments'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
        setDepartmentsList(list);
      },
      (err) => console.error('[Firestore listener error] departments:', err)
    );

    // 3. Subscribe to Global Tab Appearance (Colors, Icons & Names) in Cloud Firestore
    const unsubTabAppearance = initTabAppearanceLiveSync((syncedConfigs) => {
      setTabAppearanceMap(syncedConfigs);
    });

    // 4. Subscribe to Opening Balances Access & Delegation Config (fail-closed if unreadable)
    const [obConfigCol, obConfigDoc] = OPENING_CONFIG_DOC_PATH;
    const unsubOpeningConfig = onSnapshot(
      doc(db, obConfigCol, obConfigDoc),
      (snap) => {
        setOpeningBalancesConfig(snap.exists() ? snap.data() : null);
        setOpeningConfigLoaded(true);
      },
      () => {
        setOpeningBalancesConfig(null);
        setOpeningConfigLoaded(true);
      }
    );

    return () => {
      unsubUsers();
      unsubPerms();
      unsubDepts();
      unsubOpeningConfig();
      if (typeof unsubTabAppearance === 'function') unsubTabAppearance();
    };
  }, [authState.status]);

  // Compute Authenticated Identity + Admin-Only Dev Persona Switcher
  const authenticatedErpUser = useMemo(() => {
    if (!authState.erpUserId) return null;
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

  // Sync device token STRICTLY to the real authenticated user (NEVER dev persona-switched `currentUser` — P1!)
  useEffect(() => {
    if (authState.status === 'authenticated' && authenticatedErpUser?.id) {
      syncFcmUserDevice(authenticatedErpUser).catch(() => {});
    }
  }, [authState.status, authenticatedErpUser?.id]);

  // Listen for Service Worker `NOTIFICATION_CLICK` messages so SPA deep-links cleanly without full reloads (P3)
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return undefined;
    const onSwMessage = (event) => {
      const msg = event?.data;
      if (!msg || msg.type !== 'NOTIFICATION_CLICK') return;
      const d = msg.data || {};
      const targetTab = d.targetTab || '';
      const targetModule = d.targetModule || '';
      const hlId = d.highlightId || '';
      const threadId = d.commentThreadId || '';
      if (targetTab) {
        const resolved = resolveModuleAndTab(targetModule, targetTab);
        const permitted = isTabPermittedForUserRef.current
          ? isTabPermittedForUserRef.current(resolved.tab, resolved.module)
          : true;
        if (!permitted) {
          showToast?.(
            i18n.language === 'ar'
              ? 'ليس لديك صلاحية للوصول إلى هذا السجل'
              : 'You do not have permission to access this record',
            'warning'
          );
          return;
        }
        const deepHash = buildRecordDeepUrl({
          tab: resolved.tab,
          module: resolved.module,
          recordId: hlId,
          commentThreadId: threadId,
          subTab: d.subTab || '',
        });
        window.location.hash = deepHash.slice(1);
        if (hlId || threadId) {
          setTimeout(() => {
            highlightTargetRow(hlId || threadId, {
              commentThreadId: threadId,
              subTab: d.subTab || '',
              targetTab: resolved.tab,
            });
          }, 250);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  // Keep zero-cost session attribution tagged with active ERP tab
  useEffect(() => {
    setActiveQuotaModuleContext(activeTab);
  }, [activeTab]);

  const loadFirebaseQuota = async (forceRefresh = false) => {
    setQuotaLoading(true);
    setQuotaError('');
    try {
      const data = await fetchFirebaseQuotaSnapshot({ forceRefresh });
      setQuotaSnapshot(data);
    } catch (err) {
      setQuotaError(err?.message || 'Failed to load Firebase quota telemetry');
    } finally {
      setQuotaLoading(false);
    }
  };

  // Cached 30-minute background Firebase Quota sync (General Admin only)
  useEffect(() => {
    if (
      authState.status !== 'authenticated' ||
      !(authState.claims?.isGeneralAdmin || authenticatedErpUser?.isGeneralAdmin)
    ) {
      clearFirebaseQuotaCache();
      setQuotaSnapshot(null);
      return undefined;
    }
    loadFirebaseQuota(false);
    const timer = setInterval(() => loadFirebaseQuota(false), CLIENT_QUOTA_TTL_MS);
    return () => clearInterval(timer);
  }, [authState.status, authState.claims?.isGeneralAdmin, authenticatedErpUser?.isGeneralAdmin]);

  // Live Real-Time Actions Required & Notifications Hub (only subscribe once authenticated)
  const headerAlerts = useHeaderAlerts(
    authState.status === 'authenticated' ? currentUser : null,
    departmentsList
  );

  // Manual Authenticated User Presence & Teammates Check (triggered via Presence Chip Chevron-down)
  const { onlineTeammates, presenceLoading, refreshPresenceNow, markOfflineNow } = useUserPresence({
    isAuthenticated: authState.status === 'authenticated',
    firebaseUser: authState.firebaseUser,
    authenticatedErpUser,
    usersList,
    usersLoaded,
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

  const assignedOpeningDomainIds = useMemo(
    () => getAssignedOpeningTabs(openingBalancesConfig, currentUser),
    [openingBalancesConfig, currentUser]
  );
  const assignedOpeningRouteTabIds = useMemo(
    () => assignedOpeningDomainIds.map(toOpeningRouteTabId).filter(Boolean),
    [assignedOpeningDomainIds]
  );
  const canSeeOpeningBalances = useMemo(
    () => canAccessOpeningBalancesModule(openingBalancesConfig, currentUser),
    [openingBalancesConfig, currentUser]
  );

  const isTabPermittedForUser = useCallback(
    (tabId, moduleId = '') => {
      if (!tabId) return false;
      if (tabId === 'landing') return true;
      if (!currentUser?.id) return false;
      return isUserAuthorizedForTab({
        user: currentUser,
        targetModule: moduleId,
        targetTab: tabId,
        cloudPermissions,
        departmentOverrides: cloudDeptPermissions,
        departments: departmentsList,
        openingBalancesConfig,
      });
    },
    [currentUser, cloudPermissions, cloudDeptPermissions, departmentsList, openingBalancesConfig]
  );

  const isTabPermittedForUserRef = useRef(isTabPermittedForUser);
  useEffect(() => {
    isTabPermittedForUserRef.current = isTabPermittedForUser;
  }, [isTabPermittedForUser]);

  // Subscribe to opening_balance_sessions status map only while inside Opening Balances module
  useEffect(() => {
    if (activeModule !== 'opening_balances') return undefined;
    const isAdminUser = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
    if (isAdminUser) {
      return onSnapshot(
        collection(db, 'opening_balance_sessions'),
        (snap) => {
          const map = {};
          snap.docs.forEach((d) => {
            map[d.id] = d.data()?.status || 'draft';
          });
          setOpeningSessionsStatusMap(map);
        },
        () => {}
      );
    }
    if (!assignedOpeningDomainIds.length) return undefined;
    const unsubs = assignedOpeningDomainIds.map((domId) =>
      onSnapshot(
        doc(db, 'opening_balance_sessions', domId),
        (snap) => {
          setOpeningSessionsStatusMap((prev) => ({
            ...prev,
            [domId]: snap.exists() ? snap.data()?.status || 'draft' : 'draft',
          }));
        },
        () => {}
      )
    );
    return () => unsubs.forEach((u) => u && u());
  }, [activeModule, currentUser?.isGeneralAdmin, currentUser?.role, assignedOpeningDomainIds.join(',')]);

  // Auto-redirect if active tab is restricted for the current user
  // Guarded so cold-boot deep links (`#ob_*?module=opening_balances&recordId=...`) never bounce to #landing!
  useEffect(() => {
    if (activeTab === 'landing') return;
    if (authState.status !== 'authenticated' || isBooting || !usersLoaded) return;

    if (activeTab === 'admin_panel') {
      if (!currentUser?.isGeneralAdmin && currentUser?.role !== 'general_admin') {
        if (typeof window !== 'undefined' && window.location.hash.includes('admin_panel')) {
          window.history.replaceState(null, '', '#landing');
        }
        setActiveModule('landing');
        setActiveTab('landing');
        showToast?.(
          i18n.language === 'ar'
            ? 'ليس لديك صلاحية للوصول إلى لوحة الإدارة'
            : 'You do not have permission to access Admin Panel',
          'warning'
        );
      }
      return;
    }

    if (isOpeningRouteTab(activeTab) || activeModule === 'opening_balances') {
      if (!openingConfigLoaded) return;
      if (!canSeeOpeningBalances || assignedOpeningRouteTabIds.length === 0) {
        if (typeof window !== 'undefined') window.history.replaceState(null, '', '#landing');
        setActiveModule('landing');
        setActiveTab('landing');
        showToast?.(
          i18n.language === 'ar'
            ? 'ليس لديك صلاحية للوصول إلى الأرصدة الافتتاحية'
            : 'You do not have permission to access Opening Balances',
          'warning'
        );
        return;
      }
      if (activeTab === 'opening_balances') {
        const parsed = parseHashLocation();
        const subDomain = fromOpeningRouteTabId(parsed.params.get('subTab'));
        const targetRouteTab =
          subDomain && assignedOpeningDomainIds.includes(subDomain)
            ? toOpeningRouteTabId(subDomain)
            : assignedOpeningRouteTabIds[0];
        setActiveModule('opening_balances');
        setActiveTab(targetRouteTab);
        return;
      }
      if (!assignedOpeningRouteTabIds.includes(activeTab)) {
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', `#${assignedOpeningRouteTabIds[0]}?module=opening_balances`);
        }
        setActiveModule('opening_balances');
        setActiveTab(assignedOpeningRouteTabIds[0]);
        showToast?.(
          i18n.language === 'ar'
            ? 'ليس لديك صلاحية للوصول إلى هذا التبويب'
            : 'You do not have permission to access that tab',
          'warning'
        );
        return;
      }
    } else {
      // Verify if activeTab is in current user's permitted tabs (blocks unauthorized cold-boot deep links!)
      const currentModuleNav = MODULE_NAV_DEFINITIONS[activeModule] || MODULE_NAV_DEFINITIONS.purchases;
      const isTabPermitted =
        isTabPermittedForUser(activeTab, activeModule) &&
        (currentUser?.isGeneralAdmin ||
          currentUser?.role === 'general_admin' ||
          currentModuleNav.some((item) => item.id === activeTab && effectivePermissions.modules[item.moduleKey] !== false));

      if (!isTabPermitted) {
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '#landing');
        }
        setActiveModule('landing');
        setActiveTab('landing');
        showToast?.(
          i18n.language === 'ar'
            ? 'ليس لديك صلاحية للوصول إلى هذا السجل أو التبويب'
            : 'You do not have permission to access this record or tab',
          'warning'
        );
        return;
      }
    }

    // Safe to dispatch pending cold-boot deep-link highlight ONLY after RBAC verification succeeded
    if (typeof window !== 'undefined' && window.__pendingDeepLinkCheck) {
      window.__pendingDeepLinkCheck = false;
      const parsed = parseHashLocation();
      const hl = parsed.params.get('recordId') || parsed.params.get('highlight') || '';
      const ct = parsed.params.get('commentThread') || '';
      const st = parsed.params.get('subTab') || '';
      if (hl || ct) {
        highlightTargetRow(hl || ct, {
          commentThreadId: ct,
          subTab: st,
          targetTab: activeTab,
        });
      }
    }
  }, [currentUser, effectivePermissions, activeTab, activeModule, canSeeOpeningBalances, authState.status, isBooting, usersLoaded, openingConfigLoaded, isTabPermittedForUser]);

  const isAr = i18n.language === 'ar';

  const toggleLanguage = () => {
    const nextLang = isAr ? 'en' : 'ar';
    i18n.changeLanguage(nextLang);
  };

  // Module-Bound Sidebar Navigation Schema
  const MODULE_NAV_DEFINITIONS = {
    master_data: [
      { id: 'items', labelAr: 'الأصناف والخامات', labelEn: 'Item Master', icon: Package, moduleKey: 'items' },
      { id: 'suppliers', labelAr: 'الموردون', labelEn: 'Suppliers', icon: Building2, moduleKey: 'suppliers' },
      { id: 'clients', labelAr: 'العملاء', labelEn: 'Clients', icon: UserCheck, moduleKey: 'clients' },
      { id: 'client_segments', labelAr: 'قطاعات العملاء', labelEn: 'Client Segments', icon: Layers, moduleKey: 'client_segments' },
      { id: 'categories', labelAr: 'تصنيفات الخامات', labelEn: 'Material Categories', icon: FolderKanban, moduleKey: 'categories' },
      { id: 'finished_products', labelAr: 'المنتجات التامة', labelEn: 'Finished Goods', icon: PackageCheck, moduleKey: 'finished_products' },
      { id: 'finished_product_categories', labelAr: 'تصنيفات التام', labelEn: 'FG Categories', icon: Boxes, moduleKey: 'finished_product_categories' },
      { id: 'bom', labelAr: 'تعبئة التام', labelEn: 'Packing BOM', icon: Layers, moduleKey: 'bom' },
      { id: 'intermediate_bom', labelAr: 'تركيبات الوسيط', labelEn: 'Intermediate BOM', icon: FlaskConical, moduleKey: 'intermediate_bom' },
      { id: 'production_processes', labelAr: 'مسارات التشغيل', labelEn: 'Processes & SOPs', icon: Workflow, moduleKey: 'production_processes' },
      { id: 'warehouses', labelAr: 'المستودعات', labelEn: 'Warehouses', icon: Warehouse, moduleKey: 'warehouses' },
      { id: 'safes', labelAr: 'الخزائن', labelEn: 'Safes', icon: Vault, moduleKey: 'safes' },
      { id: 'bank_accounts', labelAr: 'الحسابات البنكية', labelEn: 'Bank Accounts', icon: Landmark, moduleKey: 'bank_accounts' },
      { id: 'vehicles', labelAr: 'الأسطول', labelEn: 'Fleet', icon: Truck, moduleKey: 'vehicles' },
      { id: 'departments', labelAr: 'الأقسام', labelEn: 'Departments', icon: Building2, moduleKey: 'departments' },
      { id: 'system_config', labelAr: 'إعدادات النظام', labelEn: 'System Config', icon: Settings, moduleKey: 'system_config' },
    ],
    purchases: [
      { id: 'orders', labelAr: 'أوامر الشراء', labelEn: 'Purchase Orders', icon: ShoppingCart, moduleKey: 'purchase_orders' },
      { id: 'receipts', labelAr: 'استلام الخامات', labelEn: 'Goods Receipt', icon: ArrowDownLeft, moduleKey: 'goods_receipts' },
      { id: 'transfers', labelAr: 'تحويلات المخازن', labelEn: 'Stock Transfers', icon: ArrowLeftRight, moduleKey: 'transfers' },
      { id: 'stock', labelAr: 'أرصدة المخازن', labelEn: 'Stock Balances', icon: Boxes, moduleKey: 'stock' },
      { id: 'stock_count', labelAr: 'الجرد', labelEn: 'Stock Count', icon: ClipboardCheck, moduleKey: 'stock_count' },
      { id: 'spare_parts', labelAr: 'صرف قطع الغيار', labelEn: 'Spare Parts Issue', icon: Wrench, moduleKey: 'spare_parts_issue' },
      { id: 'tolling', labelAr: 'التصنيع لدى الغير', labelEn: 'Strategic & Tolling', icon: Repeat, moduleKey: 'tolling' },
    ],
    production: [
      { id: 'work_orders', labelAr: 'أوامر التشغيل', labelEn: 'Work Orders', icon: Factory, moduleKey: 'work_orders' },
      { id: 'liquid_tanks', labelAr: 'تانكات الخامات', labelEn: 'Liquid Tanks', icon: Cog, moduleKey: 'liquid_tanks' },
      { id: 'liquid_storage', labelAr: 'خزانات السوائل', labelEn: 'Liquid Storage', icon: Activity, moduleKey: 'liquid_storage' },
      { id: 'faulty_fg', labelAr: 'المرتجعات والمعيب', labelEn: 'Faulty & Returns', icon: AlertOctagon, moduleKey: 'faulty_fg' },
      { id: 'fg_inward', labelAr: 'استلام التام', labelEn: 'FG Inward', icon: CheckCircle2, moduleKey: 'fg_inward' },
      { id: 'fg_balances', labelAr: 'أرصدة التام', labelEn: 'FG Balances', icon: Boxes, moduleKey: 'fg_balances' },
      { id: 'production_reports', labelAr: 'تقارير الإنتاج', labelEn: 'Production Reports', icon: BarChart3, moduleKey: 'production_reports' },
    ],
    finance: [
      { id: 'cash_safes', labelAr: 'الخزائن والعهد', labelEn: 'Cash Safes', icon: Coins, moduleKey: 'cash_safes' },
      { id: 'banks', labelAr: 'البنوك والشيكات', labelEn: 'Banks & Cheques', icon: Landmark, moduleKey: 'banks' },
      { id: 'dues_tracking', labelAr: 'الاستحقاقات', labelEn: 'Dues Tracking', icon: Receipt, moduleKey: 'dues_tracking' },
      { id: 'party_statements', labelAr: 'كشوف الحسابات', labelEn: 'Partner Statements', icon: FileText, moduleKey: 'party_statements' },
      { id: 'accounts', labelAr: 'الأستاذ العام', labelEn: 'Chart of Accounts', icon: BadgeDollarSign, moduleKey: 'accounts' },
      { id: 'financial_statements', labelAr: 'القوائم المالية', labelEn: 'Financial Statements', icon: BarChart3, moduleKey: 'financial_statements' },
      { id: 'gl_routing', labelAr: 'التوجيه المحاسبي', labelEn: 'GL Routing', icon: GitBranch, moduleKey: 'gl_routing' },
    ],
    sales: [
      { id: 'sales_orders', labelAr: 'أوامر البيع', labelEn: 'Sales Orders', icon: ShoppingCart, moduleKey: 'sales_orders' },
      { id: 'loading_plan', labelAr: 'خطة التحميل', labelEn: 'Loading Plan', icon: Truck, moduleKey: 'loading_plan' },
      { id: 'truck_dispatch', labelAr: 'الشاحنات', labelEn: 'Truck Dispatch', icon: PackageCheck, moduleKey: 'truck_dispatch' },
      { id: 'sales_invoicing', labelAr: 'الفواتير والتسليم', labelEn: 'Sales Invoicing', icon: Receipt, moduleKey: 'sales_invoicing' },
      { id: 'price_lists', labelAr: 'قوائم الأسعار', labelEn: 'Price Lists', icon: BadgeDollarSign, moduleKey: 'price_lists' },
      { id: 'client_contracts', labelAr: 'عقود العملاء', labelEn: 'Client Contracts', icon: Handshake, moduleKey: 'client_contracts' },
    ],
    hr: [
      { id: 'employees', labelAr: 'الموظفون', labelEn: 'Employees', icon: Users, moduleKey: 'employees' },
      { id: 'hr_org', labelAr: 'الهيكل والمستخدمون', labelEn: 'Org & Users', icon: Building2, moduleKey: 'hr_org' },
      { id: 'hr_insurance', labelAr: 'التأمينات', labelEn: 'Insurance', icon: ShieldCheck, moduleKey: 'hr_insurance' },
      { id: 'hr_attendance', labelAr: 'الحضور والإجازات', labelEn: 'Attendance & Leaves', icon: Clock, moduleKey: 'hr_attendance' },
      { id: 'hr_payroll', labelAr: 'الرواتب', labelEn: 'Payroll', icon: BadgeDollarSign, moduleKey: 'hr_payroll' },
      { id: 'hr_commissions', labelAr: 'العمولات', labelEn: 'Commissions', icon: Percent, moduleKey: 'hr_commissions' },
      { id: 'hr_config', labelAr: 'الإعدادات', labelEn: 'HR Config', icon: Settings, moduleKey: 'hr_config' },
    ],
    opening_balances: [
      { id: 'ob_safes', labelAr: 'الخزائن', labelEn: 'Safes', icon: Coins, moduleKey: 'ob_safes' },
      { id: 'ob_banks', labelAr: 'البنوك والقروض', labelEn: 'Banks & Loans', icon: Landmark, moduleKey: 'ob_banks' },
      { id: 'ob_cheques', labelAr: 'الشيكات', labelEn: 'Cheques', icon: Receipt, moduleKey: 'ob_cheques' },
      { id: 'ob_raw_materials', labelAr: 'الخامات', labelEn: 'Raw Materials', icon: Boxes, moduleKey: 'ob_raw_materials' },
      { id: 'ob_wip_liquids', labelAr: 'السوائل (WIP)', labelEn: 'WIP & Liquids', icon: FlaskConical, moduleKey: 'ob_wip_liquids' },
      { id: 'ob_finished_goods', labelAr: 'المنتج التام', labelEn: 'Finished Goods', icon: PackageCheck, moduleKey: 'ob_finished_goods' },
      { id: 'ob_clients', labelAr: 'العملاء', labelEn: 'Clients', icon: Users, moduleKey: 'ob_clients' },
      { id: 'ob_suppliers', labelAr: 'الموردون', labelEn: 'Suppliers', icon: Building2, moduleKey: 'ob_suppliers' },
      { id: 'ob_staff_custodies', labelAr: 'العهد والسلف', labelEn: 'Custodies', icon: Wallet, moduleKey: 'ob_staff_custodies' },
      { id: 'ob_staff_leaves', labelAr: 'الإجازات المرحّلة', labelEn: 'Leave Carryover', icon: Clock, moduleKey: 'ob_staff_leaves' },
      { id: 'ob_balance_sheet', labelAr: 'الإقفال النهائي', labelEn: 'Final Closing', icon: Scale, moduleKey: 'ob_balance_sheet' },
    ],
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
    .sort((a, b) => {
      if (a.id === 'ob_balance_sheet') return 1;
      if (b.id === 'ob_balance_sheet') return -1;
      return (Number(a.order) || 99) - (Number(b.order) || 99);
    });

  const navItems = currentModuleNavItems
    .filter((item) => {
      if (isOpeningRouteTab(item.id)) {
        return canSeeOpeningBalances && assignedOpeningRouteTabIds.includes(item.id);
      }
      if (currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') return true;
      return effectivePermissions.modules[item.moduleKey] !== false;
    })
    .map((item) => ({
      ...item,
      label: isAr ? item.labelAr : item.labelEn,
    }));

  const handleSelectModule = (moduleId, targetTab, deepHash = '') => {
    const resolved = targetTab ? resolveModuleAndTab(moduleId, targetTab) : { module: moduleId, tab: '' };
    const resolvedModule = resolved.module || moduleId;
    const resolvedTargetTab = resolved.tab || targetTab || '';

    // Strict RBAC guard BEFORE touching URL hash or activeTab when jumping to an explicit target tab
    if (
      resolvedTargetTab &&
      resolvedTargetTab !== 'landing' &&
      !isTabPermittedForUser(resolvedTargetTab, resolvedModule)
    ) {
      showToast?.(
        isAr
          ? 'ليس لديك صلاحية للوصول إلى هذا التبويب أو السجل'
          : 'You do not have permission to access that tab or record',
        'warning'
      );
      return;
    }

    if (deepHash && typeof window !== 'undefined') {
      const nextRaw = String(deepHash).startsWith('#') ? String(deepHash) : `#${deepHash}`;
      if (window.location.hash !== nextRaw) {
        window.location.hash = nextRaw.slice(1);
      }
    }

    setActiveModule(resolvedModule);
    if (resolvedModule === 'landing') {
      setActiveTab('landing');
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('tawoos_last_active_tab', 'landing');
          sessionStorage.setItem('tawoos_last_active_module', 'landing');
        }
      } catch (_) {}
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
        if (isOpeningRouteTab(item.id)) {
          return canSeeOpeningBalances && assignedOpeningRouteTabIds.includes(item.id);
        }
        if (currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') return true;
        return effectivePermissions.modules[item.moduleKey] !== false;
      })
      .sort((a, b) => {
      if (a.id === 'ob_balance_sheet') return 1;
      if (b.id === 'ob_balance_sheet') return -1;
      return (Number(a.order) || 99) - (Number(b.order) || 99);
    });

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
        : resolvedModule === 'opening_balances'
        ? (assignedOpeningRouteTabIds[0] || 'ob_safes')
        : 'dashboard';
    const isFallbackPermitted = permittedNav.some((t) => t.id === defaultFallback);

    // If the user has zero permitted tabs in this module, redirect cleanly to the landing hub
    if (permittedNav.length === 0 && !(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin')) {
      setActiveModule('landing');
      setActiveTab('landing');
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('tawoos_last_active_tab', 'landing');
          sessionStorage.setItem('tawoos_last_active_module', 'landing');
        }
      } catch (_) {}
      return;
    }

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
    if (!currentUser?.id) return;
    try {
      const currentDefaults = currentUser?.defaultModuleTabs || {};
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
  const [mobileUploadSessionId, setMobileUploadSessionId] = useState(() => {
    if (typeof window === 'undefined') return '';
    const parsed = parseHashLocation(window.location.hash || '');
    if (parsed.tab === 'mobile_upload') {
      return parsed.params.get('sessionId') || '';
    }
    return '';
  });

  useEffect(() => {
    const syncMobUpload = () => {
      const parsed = parseHashLocation(window.location.hash || '');
      if (parsed.tab === 'mobile_upload') {
        setMobileUploadSessionId(parsed.params.get('sessionId') || '');
      } else {
        setMobileUploadSessionId('');
      }
    };
    window.addEventListener('hashchange', syncMobUpload);
    return () => window.removeEventListener('hashchange', syncMobUpload);
  }, []);

  const [scopedMatrixModal, setScopedMatrixModal] = useState({
    isOpen: false,
    scopeType: 'module',
    targetKey: ''
  });
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const mainContentRef = useRef(null);
  const [uiDensity, setUiDensity] = useState(() => {
    try {
      const saved = localStorage.getItem('tawoos_ui_density');
      return saved === 'compact' ? 'compact' : 'comfortable';
    } catch {
      return 'comfortable';
    }
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-ui-density', uiDensity);
    }
    try {
      localStorage.setItem('tawoos_ui_density', uiDensity);
    } catch {
      // ignore storage quota errors
    }
  }, [uiDensity]);

  // App-wide Mobile Table -> Card enhancer (#5)
  useEffect(() => {
    const el = mainContentRef.current;
    if (!el) return undefined;
    return initMobileTableCardsObserver(el);
  }, [authState.status, activeTab]);
  const [recentTabIds, setRecentTabIds] = useState(() => {
    try {
      const raw = localStorage.getItem('tawoos_recent_tabs_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  // Track last 8 visited tabs/deep links (excluding landing & admin_panel)
  useEffect(() => {
    if (!activeTab || activeTab === 'landing' || activeTab === 'admin_panel') return;
    const recordCurrent = () => {
      if (typeof window === 'undefined') return;
      const entry = buildRecentTabEntry({
        tabId: activeTab,
        moduleId: activeModule,
        hash: window.location.hash || '',
      });
      if (!entry) return;
      setRecentTabIds((prev) => {
        const entryKey = entry.key || entry.id;
        const next = [
          entry,
          ...prev.filter((item) => (item?.key || item?.id) !== entryKey),
        ].slice(0, 8);
        try {
          localStorage.setItem('tawoos_recent_tabs_v1', JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    };

    recordCurrent();
    const onHashUpdate = () => recordCurrent();
    window.addEventListener('app_hash_params_updated', onHashUpdate);
    window.addEventListener('hashchange', onHashUpdate);
    return () => {
      window.removeEventListener('app_hash_params_updated', onHashUpdate);
      window.removeEventListener('hashchange', onHashUpdate);
    };
  }, [activeTab, activeModule]);

  const moduleAppearanceMap = useMemo(() => getStoredModuleAppearance(), [tabAppearanceMap]);
  const permittedCommandItems = useMemo(() => {
    const isAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
    const items = [];
    Object.entries(MODULE_NAV_DEFINITIONS || {}).forEach(([modKey, navList]) => {
      if (!Array.isArray(navList)) return;
      if (modKey === 'opening_balances' && !isAdmin && !canSeeOpeningBalances) return;
      const modApp = moduleAppearanceMap?.[modKey];
      navList.forEach((nav) => {
        if (
          !isAdmin &&
          modKey !== 'opening_balances' &&
          effectivePermissions?.modules?.[nav.moduleKey] === false
        ) {
          return;
        }
        const custom = tabAppearanceMap?.[nav.id];
        items.push({
          id: nav.id,
          module: modKey,
          labelAr: custom?.labelAr || nav.labelAr,
          labelEn: custom?.labelEn || nav.labelEn,
          moduleLabelAr: modApp?.labelAr || modKey,
          moduleLabelEn: modApp?.labelEn || modKey,
          color: custom?.color || '#014EA8',
          iconName: custom?.iconName || '',
        });
      });
    });
    return items;
  }, [currentUser, effectivePermissions, canSeeOpeningBalances, tabAppearanceMap, moduleAppearanceMap]);

  const enrichedRecentTabs = useMemo(() => {
    const byId = new Map(permittedCommandItems.map((it) => [it.id, it]));
    const isAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
    return recentTabIds
      .map((entry) => {
        const meta = byId.get(entry?.id);
        if (!meta) return null;
        if (entry?.id === 'hr_payroll' && entry?.subTab === 'bank_prep' && !isAdmin) return null;
        const deepLabels = resolveRecentTabDeepLabels(entry);
        return {
          key: entry?.key || meta.id,
          id: meta.id,
          module: meta.module,
          subTab: entry?.subTab || '',
          view: entry?.view || '',
          hash: entry?.hash || '',
          subLabelAr: deepLabels.subLabelAr,
          subLabelEn: deepLabels.subLabelEn,
          labelAr: meta.labelAr,
          labelEn: meta.labelEn,
          moduleLabelAr: meta.moduleLabelAr,
          moduleLabelEn: meta.moduleLabelEn,
          color: meta.color,
        };
      })
      .filter(Boolean);
  }, [permittedCommandItems, recentTabIds, currentUser]);

  const workspaceBgColor = useMemo(() => {
    const resolvedHex =
      activeTab === 'landing' || activeTab === 'admin_panel'
        ? '#64748b'
        : tabAppearanceMap?.[activeTab]?.color ||
          moduleAppearanceMap?.[activeModule]?.color ||
          '#014EA8';
    const { r, g, b } = hexToRgb(resolvedHex || '#014EA8');
    const mix = (base, accent) => Math.round(base * 0.87 + accent * 0.13);
    return `rgb(${mix(227, r)}, ${mix(231, g)}, ${mix(234, b)})`;
  }, [activeTab, activeModule, tabAppearanceMap, moduleAppearanceMap]);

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
        bootSkeleton
        isAr={isAr}
        variant="royal"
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
      openingBalancesConfig={openingBalancesConfig}
      onSelectModule={handleSelectModule}
      onIncomingCommentAlert={headerAlerts.pushLocalAlert}
    >
      <div 
        style={{ fontFamily: "'Cairo', sans-serif" }} 
        className="min-h-screen bg-slate-100 text-slate-800 flex flex-col font-sans"
      >
        {/* 1. Global Navigation Bar */}
        <TopNavbar
        activeModule={activeModule}
        activeTab={activeTab}
        onSelectModule={handleSelectModule}
        currentUser={currentUser}
        testUsers={usersList}
        onlineTeammates={onlineTeammates}
        presenceLoading={presenceLoading}
        onRefreshPresence={refreshPresenceNow}
        onSelectUser={canUsePersonaSwitcher ? handleSwitchUser : null}
        onSignOut={handleSignOut}
        effectivePermissions={effectivePermissions}
        onToggleLanguage={toggleLanguage}
        headerAlerts={headerAlerts}
        canSeeOpeningBalances={canSeeOpeningBalances}
        assignedOpeningDomainIds={assignedOpeningDomainIds}
        canJumpToTab={isTabPermittedForUser}
        recentTabs={enrichedRecentTabs}
      />

      {canUsePersonaSwitcher && currentUser?.id !== authenticatedErpUser?.id && (
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-xs font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {isAr
              ? `معاينة بصلاحيات: ${currentUser?.nameAr || currentUser?.name} (${currentUser?.role || 'standard'})`
              : `Developer Persona Preview: ${currentUser?.name || currentUser?.nameAr} (${currentUser?.role || 'standard'})`}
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
          // Clicking a notification toast immediately marks it read in the bell (N1 + Q5)
          if (alertItem.kind === 'notification' && alertItem.id) {
            headerAlerts.markAsRead(alertItem.id);
          }
          const hlId = alertItem.highlightId || alertItem.docId || alertItem.metadata?.targetDocId || '';
          const threadId = alertItem.commentThreadId || alertItem.metadata?.threadId || '';
          const subTab = alertItem.subTab || alertItem.metadata?.subTab || '';
          if (alertItem.targetTab) {
            const resolved = resolveModuleAndTab(alertItem.targetModule || activeModule, alertItem.targetTab);
            if (!isTabPermittedForUser(resolved.tab, resolved.module)) {
              showToast?.(
                isAr ? 'ليس لديك صلاحية للوصول إلى هذا السجل' : 'You do not have permission to access this record',
                'warning'
              );
              return;
            }
            const deepHash = buildRecordDeepUrl({
              tab: resolved.tab,
              module: resolved.module,
              recordId: hlId,
              commentThreadId: threadId,
              subTab,
            });
            handleSelectModule(resolved.module, resolved.tab, deepHash);
            if (hlId || threadId) {
              highlightTargetRow(hlId || threadId, {
                commentThreadId: threadId,
                subTab,
                targetTab: resolved.tab,
              });
            }
          } else if (threadId) {
            window.dispatchEvent(
              new CustomEvent('app_open_comment_thread', {
                detail: { threadId, docId: hlId, rect: null },
              })
            );
          }
          // Fallback: if this is a comment toast and the row isn't mounted in the DOM, still open the popover
          if (alertItem.kind === 'comment' && threadId) {
            setTimeout(() => {
              const escaped = String(hlId || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
              const exists = hlId ? document.querySelector(`[data-comment-doc="${escaped}"]`) : null;
              if (!exists) {
                window.dispatchEvent(
                  new CustomEvent('app_open_comment_thread', {
                    detail: { threadId, docId: hlId, rect: null },
                  })
                );
              }
            }, 650);
          }
        }}
      />

      {/* Main Body */}
      <div className="flex flex-1 relative overflow-visible">
        {/* Mobile Backdrop for Off-Canvas Sidebar */}
        {isSidebarVisible && activeTab !== 'landing' && activeTab !== 'admin_panel' && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-40 md:hidden animate-in fade-in duration-200"
            onClick={() => setIsSidebarVisible(false)}
          />
        )}

        {/* Adaptive Sticky (Desktop) / Off-Canvas (Mobile) Sidebar */}
        {activeTab !== 'landing' && activeTab !== 'admin_panel' && (
          <aside 
            className={`
              fixed inset-y-0 start-0 z-50 md:sticky md:top-[var(--erp-header-height,96px)] md:z-30
              h-full md:h-[calc(100dvh-var(--erp-header-height,96px))] md:max-h-[calc(100dvh-var(--erp-header-height,96px))]
              bg-white border-e border-slate-200 transition-all duration-300 ease-in-out flex flex-col py-2.5 shadow-xl md:shadow-xs shrink-0
              ${isSidebarExpanded ? 'w-72 md:w-72 px-3' : 'w-72 md:w-18 px-3 md:px-2'}
              ${isSidebarVisible ? 'translate-x-0' : '-translate-x-full md:translate-x-0 rtl:translate-x-full rtl:md:translate-x-0 hidden md:flex'}
            `}
          >
            {/* Top Internal Collapse/Expand Button & Mobile Close */}
            <div className="flex items-center justify-between md:justify-end mb-1.5 px-1 shrink-0">
              <div className="md:hidden font-bold text-xs text-slate-800 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-brand-600" />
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
                const tabColor = item.color || '#014EA8';
                const { r, g, b } = hexToRgb(tabColor);
                const isGeneralAdmin = Boolean(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin');
                const isObClosing = item.id === 'ob_balance_sheet';
                const obDomainId = isOpeningRouteTab(item.id) ? item.id.replace(/^ob_/, '') : '';
                const isObPosted = Boolean(obDomainId && openingSessionsStatusMap[obDomainId] === 'posted_locked');

                return (
                  <React.Fragment key={item.id}>
                    {isObClosing && (
                      <div className="my-2 px-2">
                        <div className="border-t border-slate-200/90" />
                      </div>
                    )}
                    <div
                      className="relative group flex items-center w-full"
                      onMouseEnter={(e) => {
                        if (!isSidebarExpanded && window.innerWidth >= 768) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setCollapsedTooltip({
                            label: item.label,
                            color: isObClosing ? '#059669' : tabColor,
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
                        style={
                          isActive && !isObClosing
                            ? {
                                background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.15) 0%, rgba(${r}, ${g}, ${b}, 0.05) 100%)`,
                                borderInlineStart: `3.5px solid ${tabColor}`,
                                color: tabColor,
                                boxShadow: `0 2px 8px -2px rgba(${r}, ${g}, ${b}, 0.25)`,
                              }
                            : undefined
                        }
                        className={`w-full flex items-center rounded-xl text-[13px] font-medium transition-all duration-150 cursor-pointer ${
                          isSidebarExpanded
                            ? 'gap-2.5 px-3 py-2 justify-start'
                            : 'justify-start md:justify-center px-3 py-2.5 md:p-3 gap-2.5 md:gap-0'
                        } ${
                          isObClosing
                            ? isActive
                              ? 'bg-emerald-950 text-emerald-200 border border-emerald-500/60 ring-2 ring-emerald-500/30 font-black shadow-sm'
                              : 'bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-slate-700 font-bold'
                            : isActive
                            ? 'font-bold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon
                          className={`h-5 w-5 shrink-0 transition-colors ${
                            isObClosing
                              ? 'text-emerald-400'
                              : !isActive
                              ? 'text-slate-400 group-hover:text-slate-600'
                              : ''
                          }`}
                          style={!isObClosing && isActive ? { color: tabColor } : undefined}
                        />
                        <span className={`min-w-0 flex-1 text-start leading-snug line-clamp-2 whitespace-normal break-words ${!isSidebarExpanded ? 'md:hidden' : ''}`}>
                          {item.label}
                        </span>
                        {isObPosted && (
                          <span
                            title={isAr ? 'مُرحّل ومقفل' : 'Posted & Locked'}
                            className={`inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-black shrink-0 ${
                              !isSidebarExpanded ? 'md:absolute md:top-1 md:end-1 md:w-2.5 md:h-2.5' : ''
                            }`}
                          >
                            <span className={!isSidebarExpanded ? 'md:hidden' : ''}>✓</span>
                          </span>
                        )}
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
                          className="p-1 text-slate-400 hover:text-brand-700 hover:bg-brand-50 rounded-md transition cursor-pointer"
                          title={isAr ? `ضبط صلاحيات تبويب: ${item.label}` : `Configure permissions for ${item.label}`}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    </div>
                  </React.Fragment>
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
                  style={{ backgroundColor: collapsedTooltip.color || '#014EA8' }}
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
                {(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab(activeTab === 'admin_panel' ? 'landing' : 'admin_panel');
                        setIsSidebarVisible(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer border min-h-[42px] ${
                        activeTab === 'admin_panel'
                          ? 'bg-brand-600 text-white border-brand-500 shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                      }`}
                    >
                      <ShieldAlert className={`h-4 w-4 shrink-0 ${activeTab === 'admin_panel' ? 'text-white' : 'text-brand-600'}`} />
                      <span>{isAr ? 'لوحة التحكم العامة' : 'Admin Panel'}</span>
                    </button>

                    {/* Mobile Firebase Quota & Usage Trigger */}
                    {(() => {
                      const peakPct = Number(quotaSnapshot?.summary?.peakUtilizationPct || 0);
                      const hasOk = Boolean(quotaSnapshot?.ok);
                      const statusLevel = quotaSnapshot?.summary?.statusLevel || 'healthy';
                      const dotClass = !hasOk
                        ? 'bg-slate-400'
                        : statusLevel === 'critical'
                          ? 'bg-rose-500'
                          : statusLevel === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';
                      const pillClass = !hasOk
                        ? 'bg-slate-200 text-slate-700'
                        : statusLevel === 'critical'
                          ? 'bg-rose-100 text-rose-800'
                          : statusLevel === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800';
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setShowQuotaModal(true);
                            setIsSidebarVisible(false);
                            if (!quotaSnapshot) loadFirebaseQuota(false);
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer border bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200 min-h-[42px]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="relative inline-flex shrink-0">
                              <Gauge className="h-4 w-4 text-slate-700" />
                              <span className={`absolute -top-0.5 -end-0.5 w-2 h-2 rounded-full ring-2 ring-slate-100 ${dotClass}`} />
                            </span>
                            <span className="truncate">{isAr ? 'حصة واستهلاك Firebase' : 'Firebase Quota'}</span>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-black tabular-nums shrink-0 ${pillClass}`}>
                            {hasOk ? `${peakPct.toFixed(0)}%` : quotaLoading ? '...' : 'IAM'}
                          </span>
                        </button>
                      );
                    })()}
                  </>
                )}

                {/* 2. User Persona Selector (Admin Only) or Authenticated Identity */}
                {canUsePersonaSwitcher ? (
                  <div className="flex items-center gap-2.5 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200 min-h-[44px]">
                    <ShieldCheck className="h-4 w-4 text-brand-600 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <span className="text-[10px] text-slate-400 block font-medium leading-none mb-1">
                        {isAr ? 'المستخدم النشط (تبديل المطور):' : 'Active Persona (Dev Preview):'}
                      </span>
                      <select
                        value={currentUser?.id || ''}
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
                      <ShieldCheck className="h-4 w-4 text-brand-600 shrink-0" />
                      <span className="text-xs font-extrabold text-slate-900 truncate">
                        {isAr ? (currentUser?.nameAr || currentUser?.name) : (currentUser?.name || currentUser?.nameAr)}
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

                {/* 3. Mobile Density Toggle (Visible on Phone Screens) */}
                <button
                  type="button"
                  onClick={() => setUiDensity((prev) => (prev === 'compact' ? 'comfortable' : 'compact'))}
                  aria-pressed={uiDensity === 'compact'}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer border min-h-[42px] ${
                    uiDensity === 'compact'
                      ? 'bg-brand-50 text-brand-800 border-brand-300 shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {uiDensity === 'compact' ? (
                      <Rows3 className="h-4 w-4 text-brand-600 shrink-0" />
                    ) : (
                      <Rows2 className="h-4 w-4 text-slate-600 shrink-0" />
                    )}
                    <span className="truncate">{isAr ? 'كثافة الجداول' : 'Table Density'}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                      uiDensity === 'compact'
                        ? 'bg-brand-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    {uiDensity === 'compact'
                      ? (isAr ? 'مضغوط' : 'Compact')
                      : (isAr ? 'مريح' : 'Comfortable')}
                  </span>
                </button>
              </div>

              {/* --- DESKTOP SIDEBAR CONTROLS (hidden on mobile drawer) --- */}
              <div className="hidden md:block space-y-1.5">
                {/* 1. General Admin Control Panel Button + Firebase Quota Monitor */}
                {(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') && (
                  <>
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
                            ? 'bg-brand-600 text-white border-brand-500 shadow-xs'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                        }`}
                        title={isSidebarExpanded ? undefined : (isAr ? 'لوحة التحكم العامة' : 'Admin Control Panel')}
                      >
                        <ShieldAlert className={`h-4 w-4 shrink-0 ${activeTab === 'admin_panel' ? 'text-white' : 'text-brand-600'}`} />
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

                    {/* Desktop Firebase Quota & Usage Trigger + Hover Progress Bar Card */}
                    {(() => {
                      const peakPct = Number(quotaSnapshot?.summary?.peakUtilizationPct || 0);
                      const hasOk = Boolean(quotaSnapshot?.ok);
                      const statusLevel = quotaSnapshot?.summary?.statusLevel || 'healthy';
                      const dotClass = !hasOk
                        ? 'bg-slate-400'
                        : statusLevel === 'critical'
                          ? 'bg-rose-500'
                          : statusLevel === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';
                      const pillClass = !hasOk
                        ? 'bg-slate-200 text-slate-700'
                        : statusLevel === 'critical'
                          ? 'bg-rose-100 text-rose-800'
                          : statusLevel === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800';
                      const barClass = !hasOk
                        ? 'bg-slate-400'
                        : statusLevel === 'critical'
                          ? 'bg-rose-500'
                          : statusLevel === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';
                      const updateAnchor = (e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setQuotaHoverCard({
                          bottom: window.innerHeight - rect.bottom,
                          rectLeft: rect.left,
                          rectRight: rect.right,
                        });
                      };
                      return (
                        <div
                          className="relative"
                          onMouseEnter={updateAnchor}
                          onMouseLeave={() => setQuotaHoverCard(null)}
                        >
                          <button
                            type="button"
                            onFocus={updateAnchor}
                            onBlur={() => setQuotaHoverCard(null)}
                            onClick={() => {
                              setQuotaHoverCard(null);
                              setShowCollapsedUserMenu(false);
                              setShowQuotaModal(true);
                              if (!quotaSnapshot) loadFirebaseQuota(false);
                            }}
                            aria-label={isAr ? 'مراقب حصة واستهلاك Firebase' : 'Firebase Quota & Usage'}
                            className={`w-full flex items-center rounded-xl text-xs font-bold transition cursor-pointer border bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200 ${
                              isSidebarExpanded ? 'justify-between gap-2 px-3 py-2' : 'justify-center p-2.5'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="relative inline-flex shrink-0">
                                <Gauge className="h-4 w-4 text-slate-700" />
                                <span className={`absolute -top-0.5 -end-0.5 w-2 h-2 rounded-full ring-2 ring-slate-100 ${dotClass}`} />
                              </span>
                              {isSidebarExpanded && (
                                <span className="truncate">{isAr ? 'حصة Firebase' : 'Firebase Quota'}</span>
                              )}
                            </div>
                            {isSidebarExpanded && (
                              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums shrink-0 ${pillClass}`}>
                                {hasOk ? `${peakPct.toFixed(0)}%` : quotaLoading ? '...' : 'IAM'}
                              </span>
                            )}
                          </button>

                          {quotaHoverCard && !showQuotaModal && (
                            <div
                              style={{
                                bottom: `${Math.max(12, quotaHoverCard.bottom)}px`,
                                ...(isAr
                                  ? { right: `${window.innerWidth - quotaHoverCard.rectLeft + 10}px` }
                                  : { left: `${quotaHoverCard.rectRight + 10}px` }),
                              }}
                              className="hidden md:block fixed z-[130] w-64 pointer-events-none rounded-2xl bg-slate-900/95 text-white p-3.5 shadow-2xl border border-slate-700/80 backdrop-blur-xs space-y-2 text-start"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-white">
                                  {isAr ? 'ذروة استهلاك Firebase' : 'Firebase Peak Quota'}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums ${pillClass}`}>
                                  {hasOk ? `${peakPct.toFixed(1)}%` : quotaLoading ? '...' : (isAr ? 'إعداد مطلوب' : 'Setup')}
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-slate-700 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${barClass}`}
                                  style={{ width: `${Math.min(100, Math.max(0, hasOk ? peakPct : 0))}%` }}
                                />
                              </div>
                              {hasOk ? (
                                <div className="space-y-0.5 text-[11px] text-slate-300">
                                  <div className="truncate">
                                    {isAr ? 'الأعلى:' : 'Top driver:'}{' '}
                                    <span className="text-white font-bold">
                                      {isAr
                                        ? quotaSnapshot.summary.bottleneckLabelAr
                                        : quotaSnapshot.summary.bottleneckLabelEn}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {isAr ? 'تجاوز الشهر المقدر:' : 'Est. MTD overage:'}{' '}
                                    <span className="text-emerald-300 font-bold">
                                      ${Number(quotaSnapshot.summary.mtdEstimatedOverageUsd || 0).toFixed(2)}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <div className="text-[11px] text-amber-300 leading-snug">
                                  {quotaLoading
                                    ? isAr
                                      ? 'جاري مزامنة بيانات Google Cloud Monitoring...'
                                      : 'Syncing Google Cloud Monitoring...'
                                    : isAr
                                      ? 'اضغط لعرض حالة الربط والتفاصيل'
                                      : 'Click to inspect status & details'}
                                </div>
                              )}
                              <div className="pt-1 border-t border-slate-700/80 text-[10px] text-slate-400">
                                {isAr
                                  ? 'اضغط لفتح التفاصيل وتحليل استهلاك المهام'
                                  : 'Click for full details & ERP task insights'}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                )}

                {/* 2. User Persona Switcher (Admin Only) */}
                {canUsePersonaSwitcher && (
                <div className="relative" ref={collapsedUserMenuRef}>
                  {isSidebarExpanded ? (
                    <div className="flex items-center gap-2 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200">
                      <ShieldCheck className="h-4 w-4 text-brand-600 shrink-0" />
                      <select
                        value={currentUser?.id || ''}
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
                            ? 'bg-brand-50 text-brand-700 border-brand-300 shadow-xs'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                        }`}
                        title={isAr ? `المستخدم الحالي: ${currentUser?.nameAr || currentUser?.name}` : `Current User: ${currentUser?.name}`}
                      >
                        <ShieldCheck className="h-4 w-4 text-brand-600" />
                      </button>

                      {/* Collapsed Persona Flyout Popover Menu */}
                      {showCollapsedUserMenu && (
                        <div className="absolute start-full bottom-0 ms-2.5 z-60 w-60 bg-white border border-slate-200 rounded-2xl shadow-2xl p-2 animate-in fade-in zoom-in-95 duration-150 text-start space-y-1">
                          <div className="px-2.5 py-1 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100 mb-1 flex items-center justify-between">
                            <span>{isAr ? 'تبديل المستخدم' : 'Switch User Persona'}</span>
                            <span className="text-[10px] font-mono text-brand-600 font-bold">{usersList.length}</span>
                          </div>
                          <div className="space-y-0.5 max-h-56 overflow-y-auto">
                            {usersList.map((u) => {
                              const isSelected = u.id === currentUser?.id;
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
                                      ? 'bg-brand-50 text-brand-800 border border-brand-200 shadow-xs'
                                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                                  }`}
                                >
                                  <div className="truncate">
                                    <div className="truncate text-slate-900 font-bold">{isAr ? (u.nameAr || u.name) : (u.name || u.nameAr)}</div>
                                    <div className="text-[10px] text-slate-400 font-normal truncate">{u.role}</div>
                                  </div>
                                  {isSelected && <ShieldCheck className="h-3.5 w-3.5 text-brand-600 shrink-0" />}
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

                {/* 3. Desktop Sidebar Density Toggle (Expanded & Collapsed) */}
                <div className="relative group">
                  <button
                    type="button"
                    onClick={() => setUiDensity((prev) => (prev === 'compact' ? 'comfortable' : 'compact'))}
                    aria-pressed={uiDensity === 'compact'}
                    className={`w-full flex items-center rounded-xl text-xs font-bold transition cursor-pointer border ${
                      isSidebarExpanded ? 'justify-between gap-2 px-3 py-2' : 'justify-center p-2.5'
                    } ${
                      uiDensity === 'compact'
                        ? 'bg-brand-50 text-brand-800 border-brand-300 shadow-xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-200'
                    }`}
                    title={
                      isSidebarExpanded
                        ? undefined
                        : uiDensity === 'compact'
                          ? (isAr ? 'كثافة الجداول: مضغوط' : 'Table Density: Compact')
                          : (isAr ? 'كثافة الجداول: مريح' : 'Table Density: Comfortable')
                    }
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {uiDensity === 'compact' ? (
                        <Rows3 className="h-4 w-4 text-brand-600 shrink-0" />
                      ) : (
                        <Rows2 className="h-4 w-4 text-slate-600 shrink-0" />
                      )}
                      {isSidebarExpanded && (
                        <span className="truncate">{isAr ? 'كثافة الجداول' : 'Table Density'}</span>
                      )}
                    </div>
                    {isSidebarExpanded && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                          uiDensity === 'compact'
                            ? 'bg-brand-600 text-white'
                            : 'bg-white text-slate-600 border border-slate-200'
                        }`}
                      >
                        {uiDensity === 'compact'
                          ? (isAr ? 'مضغوط' : 'Compact')
                          : (isAr ? 'مريح' : 'Comfortable')}
                      </span>
                    )}
                  </button>
                  {!isSidebarExpanded && (
                    <div className="absolute start-full top-1/2 -translate-y-1/2 ms-2.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg shadow-xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-all duration-150 z-50">
                      {uiDensity === 'compact'
                        ? (isAr ? 'كثافة الجداول: مضغوط' : 'Density: Compact')
                        : (isAr ? 'كثافة الجداول: مريح' : 'Density: Comfortable')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* Viewport */}
        <main ref={mainContentRef} className="flex-1 p-0 pb-20 md:pb-0 overflow-x-clip min-w-0">
          <div
            className="rounded-none border-0 p-2 sm:p-3 md:p-3.5 min-h-[calc(100vh-4rem)] flex flex-col justify-start relative overflow-x-clip transition-colors duration-300"
            style={{ backgroundColor: workspaceBgColor }}
          >
            {isBooting ? (
              <div className="relative flex-1 min-h-[460px] flex flex-col">
                <ErpWorkspaceContentSkeleton />
                <div className="absolute inset-0 bg-white/55 backdrop-blur-[2px] flex items-center justify-center p-4 z-10 rounded-xl">
                  <div className="bg-white/92 backdrop-blur-xl border border-brand-200/75 px-9 py-7 sm:px-12 sm:py-8 rounded-3xl shadow-[0_24px_64px_-16px_rgba(1,78,168,0.16)] flex flex-col items-center gap-3 max-w-sm w-full">
                    <PeacockLoader
                      variant="royal"
                      size="xl"
                      text={isAr ? 'جاري تحميل بيئة العمل السحابية...' : 'Connecting to Cloud ERP...'}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                {activeTab !== 'landing' && activeTab !== 'admin_panel' && (
                  <>
                    <TabPageHeaderBanner
                    activeTab={activeTab}
                    currentUser={currentUser}
                    isReadOnly={isTabReadOnly(
                      effectivePermissions,
                      currentModuleNavItems.find((n) => n.id === activeTab)?.moduleKey || activeTab,
                      currentUser
                    )}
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
                        ...(MODULE_NAV_DEFINITIONS.sales || []),
                        ...(MODULE_NAV_DEFINITIONS.hr || []),
                        ...(MODULE_NAV_DEFINITIONS.opening_balances || []),
                      ];
                      const item = allNavItems.find((n) => n.id === tabId);
                      handleOpenScopedMatrix('tab', item?.moduleKey || tabId);
                    }}
                  />
                  </>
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
                    onOpenQrScanner={() => setIsQrScannerOpen(true)}
                    canSeeOpeningBalances={canSeeOpeningBalances}
                    assignedOpeningDomainIds={assignedOpeningDomainIds}
                    openingBalancesConfig={openingBalancesConfig}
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
            {activeTab === 'hr_org' && (
              <HrOrgAndUsersMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'hr_insurance' && (
              <HrInsuranceMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'hr_attendance' && (
              <HrAttendanceAndLeavesMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'hr_config' && (
              <HrConfigMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'hr_payroll' && (
              <HrPayrollMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
            )}
            {activeTab === 'hr_commissions' && (
              <HrCommissionsMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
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
            {activeTab === 'tolling' && (
              <SupplierTollingMaster 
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
              <ClientContractsMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
              />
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
              (activeModule === 'finance' && !['banks', 'accounts', 'financial_statements', 'party_statements', 'dues_tracking', 'gl_routing'].includes(activeTab))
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

            {/* GL Routing & Re-Classification Hub (#gl_routing) */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'gl_routing' && (
              <GlRoutingHub
                currentUser={currentUser}
                effectivePermissions={effectivePermissions}
                onNavigateToAccounts={() => handleSelectModule('finance', 'accounts')}
              />
            )}

            {/* Bank Accounts & Cheques (#banks) in Finance */}
            {activeTab !== 'admin_panel' && activeTab !== 'landing' && activeTab === 'banks' && activeModule === 'finance' && (
              <BanksMaster
                currentUser={currentUser}
                permissions={effectivePermissions}
                onNavigateToBankMaster={() => handleSelectModule('master_data', 'bank_accounts')}
                isAr={isAr}
              />
            )}

            {/* Go-Live Opening Balances Hub (#ob_* sidebar tabs — Admin / Delegated Only) */}
            {canSeeOpeningBalances && isOpeningRouteTab(activeTab) && fromOpeningRouteTabId(activeTab) && (
              <OpeningBalancesHub
                activeDomainId={fromOpeningRouteTabId(activeTab)}
                currentUser={currentUser}
                openingConfig={openingBalancesConfig}
              />
            )}

            {/* Admin Panel (General Admin Only) */}
            {activeTab === 'admin_panel' && (currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') && (
              <AdminControlPanel 
                currentUser={currentUser}
                initialSubTab={adminPanelSubTab || 'users'}
                initialTabFocus={adminPanelTabFocus}
                departmentsList={departmentsList}
                departmentOverrides={cloudDeptPermissions}
                userOverrides={cloudPermissions}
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

      {/* Universal Mobile Camera Relay Overlay (#mobile_upload?sessionId=...) */}
      {mobileUploadSessionId && (
        <MobileUploadCaptureScreen
          sessionId={mobileUploadSessionId}
          isAr={isAr}
          onClose={() => {
            setMobileUploadSessionId('');
            if (typeof window !== 'undefined' && window.location.hash.includes('mobile_upload')) {
              window.location.hash = '#landing';
            }
          }}
        />
      )}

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

      {/* General Admin Only: Firebase Quota & Consumption Details Modal */}
      {(currentUser?.isGeneralAdmin || currentUser?.role === 'general_admin') && (
        <FirebaseQuotaModal
          isOpen={showQuotaModal}
          onClose={() => setShowQuotaModal(false)}
          snapshot={quotaSnapshot}
          loading={quotaLoading}
          errorText={quotaError}
          onRefresh={(force) => loadFirebaseQuota(Boolean(force))}
          isAr={isAr}
        />
      )}

      {/* Global Real-Time Collaborative Comment Overlays (Google Sheets Engine) */}
      <CommentContextMenu />
      <CommentThreadPopover />
      <GlobalCommentsDrawer />
      <MobileBottomNavBar
        activeTab={activeTab}
        onGoHome={() => handleSelectModule('landing', 'landing')}
        onOpenTabs={() => {
          if (activeTab === 'landing' || activeTab === 'admin_panel') {
            handleSelectModule('landing', 'landing');
          } else {
            setIsSidebarVisible((prev) => !prev);
          }
        }}
        onOpenQrScanner={() => setIsQrScannerOpen(true)}
        alertsCount={(headerAlerts?.actionsBadgeCount || 0) + (headerAlerts?.notificationsBadgeCount || 0)}
        onOpenAlerts={() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          window.dispatchEvent(new CustomEvent('app_open_alerts_popover'));
        }}
        isAr={isAr}
      />
      <QrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        isAr={isAr}
      />
    </div>
  </CommentProvider>
  );
}