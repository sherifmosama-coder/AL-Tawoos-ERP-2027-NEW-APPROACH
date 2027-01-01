import React from 'react';
import { db, auth } from '../firebase';
import { doc, setDoc, updateDoc, deleteField, onSnapshot, serverTimestamp } from 'firebase/firestore';
import {
  Package,
  PackageCheck,
  PackageOpen,
  PackageSearch,
  PackagePlus,
  PackageMinus,
  PackageX,
  Boxes,
  Layers,
  Layers3,
  Box,
  Archive,
  FolderKanban,
  Building2,
  Factory,
  Warehouse,
  Store,
  ShoppingBag,
  ShoppingCart,
  FileText,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileCheck,
  Wrench,
  Cog,
  Settings,
  Sliders,
  SlidersHorizontal,
  Cpu,
  Gauge,
  FlaskConical,
  FlaskRound,
  TestTube,
  Atom,
  Pipette,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRightLeft,
  ArrowUpRight,
  Shuffle,
  Repeat,
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Scale,
  BadgeCheck,
  Award,
  TrendingUp,
  TrendingDown,
  BarChart3,
  PieChart,
  LineChart,
  Activity,
  Zap,
  Sparkles,
  Truck,
  Container,
  Tag,
  Barcode,
  QrCode,
  Printer,
  Search,
  LayoutDashboard,
  Home,
  Users,
  UserCheck,
  BadgeDollarSign,
  Coins,
  Receipt,
  Palette,
  Forklift,
  ScanBarcode,
  ScanLine,
  ScanQrCode,
  Scan,
  Weight,
  Ship,
  Plane,
  Milestone,
  Route,
  MapPin,
  Compass,
  Navigation,
  Hammer,
  Drill,
  HardHat,
  Microscope,
  Beaker,
  GlassWater,
  Droplet,
  Droplets,
  Cylinder,
  Nut,
  Disc,
  CircuitBoard,
  Radiation,
  Biohazard,
  Thermometer,
  Flame,
  Timer,
  Clock,
  Hourglass,
  Watch,
  Power,
  Plug,
  CreditCard,
  DollarSign,
  Percent,
  Banknote,
  Briefcase,
  Landmark,
  Wallet,
  PiggyBank,
  Calculator,
  HandCoins,
  CircleDollarSign,
  Handshake,
  Files,
  Folder,
  FolderPlus,
  FolderOpen,
  FilePlus,
  FileDiff,
  FileClock,
  FileStack,
  ListChecks,
  ListOrdered,
  ListTodo,
  Calendar,
  CalendarDays,
  CalendarCheck,
  CalendarRange,
  History,
  Bookmark,
  BookOpen,
  GraduationCap,
  Check,
  CheckCheck,
  AlertOctagon,
  HelpCircle,
  Info,
  AlertCircle,
  Target,
  Crosshair,
  Flag,
  Bell,
  BellRing,
  Star,
  Trophy,
  Crown,
  Medal,
  Kanban,
  Workflow,
  Network,
  GitBranch,
  GitCommit,
  Share2,
  Filter,
  ChevronUp,
  ChevronDown,
  Database,
  // --- Vault, Safes & Security ---
  Vault,
  Lock,
  Unlock,
  Key,
  KeyRound,
  Shield,
  ShieldEllipsis,
  // --- Finance, Treasury & Invoicing ---
  ReceiptText,
  ReceiptCent,
  WalletCards,
  WalletMinimal,
  BadgePercent,
  BadgeAlert,
  BadgeInfo,
  Ticket,
  CandlestickChart,
  // --- Commerce & Business ---
  ShoppingBasket,
  Building,
  BriefcaseBusiness,
  Contact,
  // --- Documents, Contracts & Authorizations ---
  Signature,
  Stamp,
  ScrollText,
  Scroll,
  FileBadge,
  FileBadge2,
  FileKey,
  FileLock,
  FileLock2,
  FilePen,
  FilePenLine,
  FileSearch,
  FolderArchive,
  FolderLock,
  FolderSync,
  FolderSearch,
  BookCheck,
  BookMarked,
  // --- Logistics & Geo ---
  Map,
  MapPinned,
  Locate,
  LocateFixed,
  // --- Production & Tools ---
  Construction,
  Anvil,
  SlidersVertical,
  // --- Personnel & Team ---
  UserCog,
  UserPlus,
  UserMinus,
  UserX,
  UserSearch,
  UsersRound,
  // --- Schedules & Deadlines ---
  CalendarClock,
  CalendarPlus,
  CalendarMinus,
  CalendarSync,
  ClockAlert,
  AlarmClock,
  AlarmClockCheck,
  TimerReset,
  // --- Analytics & Communications ---
  ChartPie,
  ChartSpline,
  Mail,
  MailOpen,
  MailCheck,
  Send,
  Megaphone,
  Phone,
  // --- Systems & Infrastructure ---
  Server,
  HardDrive,
  Laptop,
  Monitor
} from 'lucide-react';

export const ICON_REGISTRY = {
  Database,
  Package,
  PackageCheck,
  PackageOpen,
  PackageSearch,
  PackagePlus,
  PackageMinus,
  PackageX,
  Boxes,
  Layers,
  Layers3,
  Box,
  Archive,
  FolderKanban,
  Building2,
  Factory,
  Warehouse,
  Store,
  ShoppingBag,
  ShoppingCart,
  FileText,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileCheck,
  Wrench,
  Cog,
  Settings,
  Sliders,
  SlidersHorizontal,
  Cpu,
  Gauge,
  FlaskConical,
  FlaskRound,
  TestTube,
  Atom,
  Pipette,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRightLeft,
  ArrowUpRight,
  Shuffle,
  Repeat,
  CheckCircle2,
  ShieldCheck,
  ShieldAlert,
  Scale,
  BadgeCheck,
  Award,
  TrendingUp,
  TrendingDown,
  BarChart3,
  PieChart,
  LineChart,
  Activity,
  Zap,
  Sparkles,
  Truck,
  Container,
  Tag,
  Barcode,
  QrCode,
  Printer,
  Search,
  LayoutDashboard,
  Home,
  Users,
  UserCheck,
  BadgeDollarSign,
  Coins,
  Receipt,
  Palette,
  Forklift,
  ScanBarcode,
  ScanLine,
  ScanQrCode,
  Scan,
  Weight,
  Ship,
  Plane,
  Milestone,
  Route,
  MapPin,
  Compass,
  Navigation,
  Hammer,
  Drill,
  HardHat,
  Microscope,
  Beaker,
  GlassWater,
  Droplet,
  Droplets,
  Cylinder,
  Nut,
  Disc,
  CircuitBoard,
  Radiation,
  Biohazard,
  Thermometer,
  Flame,
  Timer,
  Clock,
  Hourglass,
  Watch,
  Power,
  Plug,
  CreditCard,
  DollarSign,
  Percent,
  Banknote,
  Briefcase,
  Landmark,
  Wallet,
  PiggyBank,
  Calculator,
  HandCoins,
  CircleDollarSign,
  Handshake,
  Files,
  Folder,
  FolderPlus,
  FolderOpen,
  FilePlus,
  FileDiff,
  FileClock,
  FileStack,
  ListChecks,
  ListOrdered,
  ListTodo,
  Calendar,
  CalendarDays,
  CalendarCheck,
  CalendarRange,
  History,
  Bookmark,
  BookOpen,
  GraduationCap,
  Check,
  CheckCheck,
  AlertOctagon,
  HelpCircle,
  Info,
  AlertCircle,
  Target,
  Crosshair,
  Flag,
  Bell,
  BellRing,
  Star,
  Trophy,
  Crown,
  Medal,
  Kanban,
  Workflow,
  Network,
  GitBranch,
  GitCommit,
  Share2,
  Filter,
  ChevronUp,
  ChevronDown,
  // --- Vault, Safes & Security ---
  Vault,
  Lock,
  Unlock,
  Key,
  KeyRound,
  Shield,
  ShieldEllipsis,
  // --- Finance, Treasury & Invoicing ---
  ReceiptText,
  ReceiptCent,
  WalletCards,
  WalletMinimal,
  BadgePercent,
  BadgeAlert,
  BadgeInfo,
  Ticket,
  CandlestickChart,
  // --- Commerce & Business ---
  ShoppingBasket,
  Building,
  BriefcaseBusiness,
  Contact,
  // --- Documents, Contracts & Authorizations ---
  Signature,
  Stamp,
  ScrollText,
  Scroll,
  FileBadge,
  FileBadge2,
  FileKey,
  FileLock,
  FileLock2,
  FilePen,
  FilePenLine,
  FileSearch,
  FolderArchive,
  FolderLock,
  FolderSync,
  FolderSearch,
  BookCheck,
  BookMarked,
  // --- Logistics & Geo ---
  Map,
  MapPinned,
  Locate,
  LocateFixed,
  // --- Production & Tools ---
  Construction,
  Anvil,
  SlidersVertical,
  // --- Personnel & Team ---
  UserCog,
  UserPlus,
  UserMinus,
  UserX,
  UserSearch,
  UsersRound,
  // --- Schedules & Deadlines ---
  CalendarClock,
  CalendarPlus,
  CalendarMinus,
  CalendarSync,
  ClockAlert,
  AlarmClock,
  AlarmClockCheck,
  TimerReset,
  // --- Analytics & Communications ---
  ChartPie,
  ChartSpline,
  Mail,
  MailOpen,
  MailCheck,
  Send,
  Megaphone,
  Phone,
  // --- Systems & Infrastructure ---
  Server,
  HardDrive,
  Laptop,
  Monitor
};

export const ICON_SEARCH_ALIASES = {
  Vault: ['safe', 'safes', 'خزينة', 'خزنة', 'قاصة', 'صندوق', 'امانات', 'secure', 'treasury'],
  Lock: ['قفل', 'حماية', 'مغلق', 'أمان', 'security'],
  Unlock: ['فتح', 'فك', 'صلاحية', 'إتاحة'],
  Key: ['مفتاح', 'دخول', 'access'],
  KeyRound: ['مفتاح', 'رمز', 'passcode'],
  Landmark: ['bank', 'banks', 'بنك', 'بنوك', 'مصرف'],
  Banknote: ['cash', 'money', 'نقدية', 'فلوس', 'كاش', 'سيولة'],
  Coins: ['change', 'فكة', 'متبقي', 'فئات', 'عملات', 'قروش'],
  Receipt: ['فاتورة', 'إيصال', 'سند', 'قبض', 'صرف'],
  ReceiptText: ['فاتورة', 'سند', 'مطالبة', 'voucher', 'invoice'],
  ReceiptCent: ['ضريبة', 'إيصال', 'فاتورة', 'vat', 'tax'],
  Wallet: ['محفظة', 'نقدية', 'خزينة'],
  WalletCards: ['بطاقات', 'فيزا', 'حسابات'],
  WalletMinimal: ['محفظة', 'كاش'],
  Building2: ['شركة', 'منشأة', 'مصنع'],
  Building: ['مؤسسة', 'مبنى', 'إدارة'],
  Store: ['متجر', 'معرض', 'محل'],
  Warehouse: ['مستودع', 'مخزن', 'عنبر'],
  Factory: ['مصنع', 'خط إنتاج', 'ورشة'],
  Package: ['صنف', 'كرتونة', 'طرد', 'بضاعة'],
  Boxes: ['أصناف', 'خامات', 'كراتين'],
  FileText: ['مستند', 'تقرير', 'ملف', 'بيان'],
  FileSpreadsheet: ['شيت', 'اكسيل', 'جدول', 'excel'],
  Signature: ['توقيع', 'إمضاء', 'اعتماد', 'sign'],
  Stamp: ['ختم', 'تأشيرة', 'اعتماد'],
  ShieldCheck: ['أمان', 'تدقيق', 'فحص', 'جودة']
};

export const POPULAR_ICON_GROUPS = [
  {
    categoryAr: 'المخازن والخامات والتغليف والتوزيع',
    categoryEn: 'Warehouse, Materials & Logistics',
    icons: [
      'Package',
      'PackageCheck',
      'PackageOpen',
      'PackageSearch',
      'PackagePlus',
      'PackageMinus',
      'PackageX',
      'Boxes',
      'Layers',
      'Layers3',
      'Box',
      'Archive',
      'FolderKanban',
      'Warehouse',
      'Forklift',
      'Truck',
      'Container',
      'Ship',
      'Plane',
      'Barcode',
      'QrCode',
      'ScanBarcode',
      'ScanLine',
      'ScanQrCode',
      'Scan',
      'Tag',
      'Weight',
      'Scale',
      'Route',
      'Milestone',
      'MapPin',
      'Map',
      'MapPinned',
      'Locate',
      'LocateFixed',
      'Navigation',
      'Compass'
    ]
  },
  {
    categoryAr: 'التصنيع والتشغيل والتركيبات والمعمل',
    categoryEn: 'Production, Recipes & Lab',
    icons: [
      'Factory',
      'Construction',
      'Anvil',
      'FlaskConical',
      'FlaskRound',
      'TestTube',
      'Beaker',
      'GlassWater',
      'Droplet',
      'Droplets',
      'Atom',
      'Pipette',
      'Microscope',
      'Thermometer',
      'Flame',
      'Cog',
      'Wrench',
      'Hammer',
      'Drill',
      'HardHat',
      'Nut',
      'Disc',
      'Cylinder',
      'Cpu',
      'CircuitBoard',
      'Radiation',
      'Biohazard',
      'Gauge',
      'SlidersVertical',
      'Timer',
      'Clock',
      'Hourglass',
      'Watch',
      'Activity',
      'Zap',
      'Sparkles',
      'Power',
      'Plug'
    ]
  },
  {
    categoryAr: 'الخزائن والنقدية والمالية والمبيعات',
    categoryEn: 'Treasury, Safes, Finance & Sales',
    icons: [
      'Vault',
      'Lock',
      'Unlock',
      'Key',
      'KeyRound',
      'Shield',
      'ShieldEllipsis',
      'Banknote',
      'Coins',
      'HandCoins',
      'Wallet',
      'WalletCards',
      'WalletMinimal',
      'Landmark',
      'Receipt',
      'ReceiptText',
      'ReceiptCent',
      'CreditCard',
      'DollarSign',
      'CircleDollarSign',
      'BadgeDollarSign',
      'BadgePercent',
      'BadgeAlert',
      'BadgeInfo',
      'Ticket',
      'Calculator',
      'PiggyBank',
      'Percent',
      'CandlestickChart',
      'ShoppingCart',
      'ShoppingBag',
      'ShoppingBasket',
      'Store',
      'Building2',
      'Building',
      'Briefcase',
      'BriefcaseBusiness',
      'ArrowDownLeft',
      'ArrowLeftRight',
      'ArrowRightLeft',
      'ArrowUpRight',
      'Repeat',
      'Shuffle',
      'Handshake',
      'TrendingUp',
      'TrendingDown'
    ]
  },
  {
    categoryAr: 'المستندات والعقود والاعتمادات والأرشيف',
    categoryEn: 'Documents, Contracts, Quality & Records',
    icons: [
      'Signature',
      'Stamp',
      'ScrollText',
      'Scroll',
      'FileBadge',
      'FileBadge2',
      'FileKey',
      'FileLock',
      'FileLock2',
      'FilePen',
      'FilePenLine',
      'FileSearch',
      'ClipboardCheck',
      'ClipboardList',
      'ListChecks',
      'ListOrdered',
      'ListTodo',
      'FileText',
      'Files',
      'FileSpreadsheet',
      'FileCheck',
      'FilePlus',
      'FileDiff',
      'FileClock',
      'FileStack',
      'Folder',
      'FolderPlus',
      'FolderOpen',
      'FolderArchive',
      'FolderLock',
      'FolderSync',
      'FolderSearch',
      'BookCheck',
      'BookMarked',
      'Calendar',
      'CalendarDays',
      'CalendarCheck',
      'CalendarRange',
      'CheckCircle2',
      'Check',
      'CheckCheck',
      'ShieldCheck',
      'ShieldAlert',
      'AlertOctagon',
      'AlertCircle',
      'BadgeCheck',
      'Award',
      'Medal',
      'Trophy',
      'Crown',
      'Star',
      'Target',
      'Crosshair',
      'Flag',
      'Bell',
      'BellRing',
      'LayoutDashboard',
      'Home',
      'Settings',
      'Sliders',
      'SlidersHorizontal',
      'Palette',
      'Kanban',
      'Workflow',
      'Network',
      'GitBranch',
      'GitCommit',
      'Share2',
      'BarChart3',
      'PieChart',
      'LineChart',
      'Printer',
      'Search',
      'History',
      'Bookmark',
      'BookOpen',
      'GraduationCap',
      'Filter'
    ]
  },
  {
    categoryAr: 'فريق العمل والمهام والمواعيد والأنظمة',
    categoryEn: 'Team, Schedules, Communications & Tech',
    icons: [
      'Users',
      'UsersRound',
      'UserCheck',
      'UserCog',
      'UserPlus',
      'UserMinus',
      'UserX',
      'UserSearch',
      'Contact',
      'CalendarClock',
      'CalendarPlus',
      'CalendarMinus',
      'CalendarSync',
      'ClockAlert',
      'AlarmClock',
      'AlarmClockCheck',
      'TimerReset',
      'ChartPie',
      'ChartSpline',
      'Mail',
      'MailOpen',
      'MailCheck',
      'Send',
      'Megaphone',
      'Phone',
      'Server',
      'HardDrive',
      'Laptop',
      'Monitor'
    ]
  }
];

export const PRESET_COLOR_PALETTES = [
  { name: 'Emerald', hex: '#059669', labelAr: 'زمردي أخضر', labelEn: 'Emerald Green' },
  { name: 'Teal', hex: '#0d9488', labelAr: 'تركواز بحري', labelEn: 'Deep Teal' },
  { name: 'Cyan', hex: '#0891b2', labelAr: 'سماوي تانكات', labelEn: 'Vibrant Cyan' },
  { name: 'Blue', hex: '#2563eb', labelAr: 'أزرق ملكي', labelEn: 'Royal Blue' },
  { name: 'Indigo', hex: '#4f46e5', labelAr: 'نيلي تشغيل', labelEn: 'Deep Indigo' },
  { name: 'Violet', hex: '#7c3aed', labelAr: 'بنفسجي ملكي', labelEn: 'Royal Violet' },
  { name: 'Purple', hex: '#9333ea', labelAr: 'أرجواني تدقيق', labelEn: 'Purple' },
  { name: 'Amber', hex: '#d97706', labelAr: 'كهرماني وسيط', labelEn: 'Amber Gold' },
  { name: 'Orange', hex: '#ea580c', labelAr: 'برتقالي صيانة', labelEn: 'Flame Orange' },
  { name: 'Rose', hex: '#e11d48', labelAr: 'وردي تشغيل', labelEn: 'Ruby Rose' },
  { name: 'Red', hex: '#dc2626', labelAr: 'أحمر هالك وصرف', labelEn: 'Crimson Red' },
  { name: 'Slate', hex: '#475569', labelAr: 'رمادي صناعي', labelEn: 'Industrial Slate' }
];

export const DEFAULT_TABS_CONFIG = {
  // ==========================================
  // MASTER DATABASE MODULE (12 TABS)
  // ==========================================
  items: {
    id: 'items',
    moduleKey: 'master_data',
    order: 1,
    labelAr: 'كارت الأصناف والخامات',
    labelEn: 'Item Master',
    iconName: 'Package',
    color: '#059669',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  suppliers: {
    id: 'suppliers',
    moduleKey: 'master_data',
    order: 2,
    labelAr: 'سجل الموردين المعتمدين',
    labelEn: 'Supplier Master',
    iconName: 'Building2',
    color: '#0d9488',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  clients: {
    id: 'clients',
    moduleKey: 'master_data',
    order: 2.1,
    labelAr: 'سجل العملاء المعتمدين',
    labelEn: 'Client Master',
    iconName: 'UserCheck',
    color: '#2563eb',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  client_segments: {
    id: 'client_segments',
    moduleKey: 'master_data',
    order: 2.2,
    labelAr: 'تصنيفات وقطاعات العملاء',
    labelEn: 'Client Segments',
    iconName: 'Layers',
    color: '#7c3aed',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  categories: {
    id: 'categories',
    moduleKey: 'master_data',
    order: 3,
    labelAr: 'مجموعات وتصنيفات التكويد',
    labelEn: 'Raw Material Categories',
    iconName: 'FolderKanban',
    color: '#0284c7',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  finished_products: {
    id: 'finished_products',
    moduleKey: 'master_data',
    order: 4,
    labelAr: 'سجل المنتجات التامة',
    labelEn: 'Finished Goods Master',
    iconName: 'PackageCheck',
    color: '#2563eb',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  finished_product_categories: {
    id: 'finished_product_categories',
    moduleKey: 'master_data',
    order: 5,
    labelAr: 'تصنيفات ومجموعات المنتج التام',
    labelEn: 'FG Categories & Lines',
    iconName: 'Boxes',
    color: '#6366f1',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  bom: {
    id: 'bom',
    moduleKey: 'master_data',
    order: 6,
    labelAr: 'تعبئة وتغليف المنتج التام (BOM)',
    labelEn: 'Packing & Filling BOM',
    iconName: 'Layers',
    color: '#4f46e5',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  intermediate_bom: {
    id: 'intermediate_bom',
    moduleKey: 'master_data',
    order: 7,
    labelAr: 'تصنيع الخامات الوسيطة (M)',
    labelEn: 'Intermediate Recipes (M)',
    iconName: 'FlaskConical',
    color: '#d97706',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  production_processes: {
    id: 'production_processes',
    moduleKey: 'master_data',
    order: 8,
    labelAr: 'مسارات ومراحل التشغيل (SOP)',
    labelEn: 'Production Processes & SOPs',
    iconName: 'Workflow',
    color: '#0891b2',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  warehouses: {
    id: 'warehouses',
    moduleKey: 'master_data',
    order: 9,
    labelAr: 'سجل المستودعات والصالات',
    labelEn: 'Warehouses Master',
    iconName: 'Warehouse',
    color: '#059669',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  safes: {
    id: 'safes',
    moduleKey: 'safes',
    order: 10,
    labelAr: 'سجل الخزائن والخزن النقدية',
    labelEn: 'Safes & Cash Vaults Master',
    iconName: 'Vault',
    color: '#059669',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  bank_accounts: {
    id: 'bank_accounts',
    moduleKey: 'bank_accounts',
    order: 11,
    labelAr: 'سجل الحسابات والودائع البنكية',
    labelEn: 'Bank Accounts Master',
    iconName: 'Landmark',
    color: '#0284c7',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  vehicles: {
    id: 'vehicles',
    moduleKey: 'vehicles',
    order: 12,
    labelAr: 'سجل أسطول الشاحنات والسيارات',
    labelEn: 'Vehicles & Fleet Master',
    iconName: 'Truck',
    color: '#ea580c',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  departments: {
    id: 'departments',
    moduleKey: 'master_data',
    order: 13,
    labelAr: 'الأقسام وصلاحياتها',
    labelEn: 'Departments & Permissions',
    iconName: 'Building2',
    color: '#4f46e5',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  employees: {
    id: 'employees',
    moduleKey: 'hr',
    order: 1,
    labelAr: 'الموظفون والملفات الوظيفية',
    labelEn: 'Employees & Profiles',
    iconName: 'Users',
    color: '#0d9488',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_org: {
    id: 'hr_org',
    moduleKey: 'hr',
    order: 2,
    labelAr: 'الهيكل الإداري والمستخدمون',
    labelEn: 'Org & Users',
    iconName: 'Building2',
    color: '#4f46e5',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_insurance: {
    id: 'hr_insurance',
    moduleKey: 'hr',
    order: 3,
    labelAr: 'التأمينات الاجتماعية والطبية',
    labelEn: 'Insurance',
    iconName: 'ShieldCheck',
    color: '#0284c7',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_attendance: {
    id: 'hr_attendance',
    moduleKey: 'hr',
    order: 4,
    labelAr: 'الحضور والإجازات والأداء',
    labelEn: 'Attendance & Leaves',
    iconName: 'Clock',
    color: '#d97706',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_payroll: {
    id: 'hr_payroll',
    moduleKey: 'hr',
    order: 5,
    labelAr: 'الرواتب والأجور',
    labelEn: 'Salaries & Payroll',
    iconName: 'BadgeDollarSign',
    color: '#059669',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_commissions: {
    id: 'hr_commissions',
    moduleKey: 'hr',
    order: 6,
    labelAr: 'العمولات',
    labelEn: 'Commissions',
    iconName: 'Percent',
    color: '#0d9488',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  hr_config: {
    id: 'hr_config',
    moduleKey: 'hr',
    order: 7,
    labelAr: 'سياسات وإعدادات الموارد البشرية',
    labelEn: 'HR Policies & Config',
    iconName: 'Settings',
    color: '#475569',
    categoryAr: 'الموارد البشرية',
    categoryEn: 'Human Resources'
  },
  production_workers: {
    id: 'production_workers',
    moduleKey: 'master_data',
    order: 13,
    labelAr: 'سجل عمالة وفنيي الإنتاج',
    labelEn: 'Production Workers',
    iconName: 'Users',
    color: '#8b5cf6',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  users: {
    id: 'users',
    moduleKey: 'master_data',
    order: 14,
    labelAr: 'المستخدمين والصلاحيات',
    labelEn: 'Users & Roles',
    iconName: 'ShieldCheck',
    color: '#10b981',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },
  system_config: {
    id: 'system_config',
    moduleKey: 'master_data',
    order: 15,
    labelAr: 'إعدادات وتهيئة النظام',
    labelEn: 'System Configuration',
    iconName: 'Settings',
    color: '#475569',
    categoryAr: 'البيانات الأساسية',
    categoryEn: 'Master Data'
  },

  // ==========================================
  // OPERATIONAL: PURCHASES & INVENTORY MODULE
  // ==========================================
  orders: {
    id: 'orders',
    moduleKey: 'purchases',
    order: 1,
    labelAr: 'أوامر الشراء (PO)',
    labelEn: 'Purchase Orders',
    iconName: 'ShoppingCart',
    color: '#2563eb',
    categoryAr: 'الخامات والمشتريات',
    categoryEn: 'Materials & Procurement'
  },
  receipts: {
    id: 'receipts',
    moduleKey: 'purchases',
    order: 2,
    labelAr: 'إذن استلام خامات (GRN)',
    labelEn: 'Goods Receipt',
    iconName: 'ArrowDownLeft',
    color: '#0891b2',
    categoryAr: 'الخامات والمشتريات',
    categoryEn: 'Materials & Procurement'
  },
  transfers: {
    id: 'transfers',
    moduleKey: 'purchases',
    order: 3,
    labelAr: 'تحويلات المخازن (TRN)',
    labelEn: 'Stock Transfers',
    iconName: 'ArrowLeftRight',
    color: '#4f46e5',
    categoryAr: 'المستودعات والحركات',
    categoryEn: 'Warehouses & Movement'
  },
  stock: {
    id: 'stock',
    moduleKey: 'purchases',
    order: 4,
    labelAr: 'أرصدة المخازن وكارت الصنف',
    labelEn: 'Stock Balances',
    iconName: 'Boxes',
    color: '#0284c7',
    categoryAr: 'المستودعات والحركات',
    categoryEn: 'Warehouses & Movement'
  },
  stock_count: {
    id: 'stock_count',
    moduleKey: 'purchases',
    order: 5,
    labelAr: 'الجرد والتسوية المخزنية',
    labelEn: 'Stock Count',
    iconName: 'ClipboardCheck',
    color: '#6366f1',
    categoryAr: 'المستودعات والحركات',
    categoryEn: 'Warehouses & Movement'
  },
  spare_parts: {
    id: 'spare_parts',
    moduleKey: 'purchases',
    order: 6,
    labelAr: 'صرف قطع الغيار والمستهلكات (X)',
    labelEn: 'Spare Parts Issue',
    iconName: 'Wrench',
    color: '#ea580c',
    categoryAr: 'الصيانة والتشغيل',
    categoryEn: 'Maintenance & Spares'
  },
  tolling: {
    id: 'tolling',
    moduleKey: 'purchases',
    order: 7,
    labelAr: 'التصنيع لدى الغير والمخزون الاستراتيجي (S)',
    labelEn: 'Strategic Stock & Tolling',
    iconName: 'Repeat',
    color: '#4f46e5',
    categoryAr: 'المشتريات والمخازن',
    categoryEn: 'Purchases & Inventory'
  },

  // ==========================================
  // OPERATIONAL: PRODUCTION & SHOP FLOOR MODULE
  // ==========================================
  work_orders: {
    id: 'work_orders',
    moduleKey: 'production',
    order: 1,
    labelAr: 'أوامر التشغيل والإنتاج',
    labelEn: 'Work Orders',
    iconName: 'Factory',
    color: '#b45309',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  liquid_tanks: {
    id: 'liquid_tanks',
    moduleKey: 'production',
    order: 2,
    labelAr: 'تشغيل وتانكات الخامات (M)',
    labelEn: 'Bulk Liquid Tanks (M)',
    iconName: 'Cog',
    color: '#0891b2',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  liquid_storage: {
    id: 'liquid_storage',
    moduleKey: 'production',
    order: 3,
    labelAr: 'خزانات وتدفق السوائل بالصالة',
    labelEn: 'Floor Liquid Storage & Bulk Flow',
    iconName: 'Activity',
    color: '#0284c7',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  faulty_fg: {
    id: 'faulty_fg',
    moduleKey: 'production',
    order: 4,
    labelAr: 'مرتجعات ومعيب المنتج التام',
    labelEn: 'Faulty FG & Returns',
    iconName: 'AlertOctagon',
    color: '#e11d48',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  fg_inward: {
    id: 'fg_inward',
    moduleKey: 'production',
    order: 5,
    labelAr: 'استلام المنتج التام',
    labelEn: 'Finished Goods Inward',
    iconName: 'CheckCircle2',
    color: '#16a34a',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  fg_balances: {
    id: 'fg_balances',
    moduleKey: 'production',
    order: 6,
    labelAr: 'أرصدة مخزون المنتج التام',
    labelEn: 'FG Stock Balances',
    iconName: 'Boxes',
    color: '#0f766e',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  production_reports: {
    id: 'production_reports',
    moduleKey: 'production',
    order: 7,
    labelAr: 'تقارير الإنتاجية والأداء التنفيذي',
    labelEn: 'Production & Performance Reports',
    iconName: 'BarChart3',
    color: '#4f46e5',
    categoryAr: 'الإنتاج والتشغيل',
    categoryEn: 'Production & Manufacturing'
  },
  // ==========================================
  // OPERATIONAL: FINANCE & TREASURY MODULE
  // ==========================================
  cash_safes: {
    id: 'cash_safes',
    moduleKey: 'finance',
    order: 1,
    labelAr: 'الخزائن النقدية والعهد',
    labelEn: 'Cash Safes & Vaults',
    iconName: 'Coins',
    color: '#059669',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  banks: {
    id: 'banks',
    moduleKey: 'finance',
    order: 2,
    labelAr: 'الحسابات البنكية والشيكات',
    labelEn: 'Bank Accounts & Cheques',
    iconName: 'Landmark',
    color: '#0d9488',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  dues_tracking: {
    id: 'dues_tracking',
    moduleKey: 'finance',
    order: 3,
    labelAr: 'متابعة الاستحقاقات والدفعات',
    labelEn: 'Dues & Installments Tracking',
    iconName: 'Receipt',
    color: '#0d9488',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  party_statements: {
    id: 'party_statements',
    moduleKey: 'finance',
    order: 4,
    labelAr: 'كشوف حسابات الموردين والعملاء',
    labelEn: 'Partner Statements',
    iconName: 'FileText',
    color: '#6366f1',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  accounts: {
    id: 'accounts',
    moduleKey: 'finance',
    order: 5,
    labelAr: 'دليل الحسابات والأستاذ العام',
    labelEn: 'Chart of Accounts & GL',
    iconName: 'BadgeDollarSign',
    color: '#2563eb',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  financial_statements: {
    id: 'financial_statements',
    moduleKey: 'finance',
    order: 6,
    labelAr: 'القوائم المالية والتقارير',
    labelEn: 'Financial Statements',
    iconName: 'BarChart3',
    color: '#4f46e5',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  gl_routing: {
    id: 'gl_routing',
    moduleKey: 'finance',
    order: 7,
    labelAr: 'التوجيه والترحيل المحاسبي',
    labelEn: 'GL Routing & Classification',
    iconName: 'GitBranch',
    color: '#d97706',
    categoryAr: 'المالية والحسابات والسيولة',
    categoryEn: 'Finance & Treasury'
  },
  // ==========================================
  // SALES & COMMERCIAL MODULE (4 TABS)
  // ==========================================
  sales_orders: {
    id: 'sales_orders',
    moduleKey: 'sales',
    order: 1,
    labelAr: 'أوامر البيع والتوريد',
    labelEn: 'Sales Orders',
    iconName: 'ShoppingCart',
    color: '#059669',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  loading_plan: {
    id: 'loading_plan',
    moduleKey: 'sales',
    order: 2,
    labelAr: 'خطة التحميل',
    labelEn: 'Loading Plan',
    iconName: 'Truck',
    color: '#2563eb',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  truck_dispatch: {
    id: 'truck_dispatch',
    moduleKey: 'sales',
    order: 3,
    labelAr: 'تسليم واستلام الشاحنات',
    labelEn: 'Truck Dispatch & Receiving',
    iconName: 'PackageCheck',
    color: '#0d9488',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  sales_invoicing: {
    id: 'sales_invoicing',
    moduleKey: 'sales',
    order: 4,
    labelAr: 'الفواتير وإذون التسليم',
    labelEn: 'Sales Invoicing',
    iconName: 'Receipt',
    color: '#4f46e5',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  price_lists: {
    id: 'price_lists',
    moduleKey: 'sales',
    order: 4,
    labelAr: 'قوائم الأسعار',
    labelEn: 'Price Lists',
    iconName: 'BadgeDollarSign',
    color: '#d97706',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  client_contracts: {
    id: 'client_contracts',
    moduleKey: 'sales',
    order: 5,
    labelAr: 'عقود وخصومات العملاء',
    labelEn: 'Client Contracts',
    iconName: 'Handshake',
    color: '#0284c7',
    categoryAr: 'المبيعات والتوزيع',
    categoryEn: 'Sales & Distribution'
  },
  // ==========================================
  // GO-LIVE: OPENING BALANCES HUB (ADMIN / DELEGATED)
  // ==========================================
  opening_balances: {
    id: 'opening_balances',
    moduleKey: 'opening_balances',
    order: 0,
    labelAr: 'مركز الأرصدة الافتتاحية',
    labelEn: 'Opening Balances Hub',
    iconName: 'Scale',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_safes: {
    id: 'ob_safes',
    moduleKey: 'opening_balances',
    order: 1,
    labelAr: 'الخزائن النقدية وفئات العملة',
    labelEn: 'Cash Safes & Banknotes',
    iconName: 'Coins',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_banks: {
    id: 'ob_banks',
    moduleKey: 'opening_balances',
    order: 2,
    labelAr: 'البنوك والصناديق والتسهيلات والقروض',
    labelEn: 'Banks, Funds, Overdrafts & Loans',
    iconName: 'Landmark',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_cheques: {
    id: 'ob_cheques',
    moduleKey: 'opening_balances',
    order: 3,
    labelAr: 'الشيكات تحت التحصيل / الدفع (PDCs)',
    labelEn: 'Cheques in Transit (PDCs)',
    iconName: 'Receipt',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_raw_materials: {
    id: 'ob_raw_materials',
    moduleKey: 'opening_balances',
    order: 4,
    labelAr: 'المواد الخام والتعبئة والتشغيلات',
    labelEn: 'Raw Materials & Lots',
    iconName: 'Boxes',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_wip_liquids: {
    id: 'ob_wip_liquids',
    moduleKey: 'opening_balances',
    order: 5,
    labelAr: 'تحت التشغيل والسوائل بالتانكات',
    labelEn: 'WIP & Bulk Liquids',
    iconName: 'FlaskConical',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_finished_goods: {
    id: 'ob_finished_goods',
    moduleKey: 'opening_balances',
    order: 6,
    labelAr: 'المنتج التام وكافة خيارات التعبئة',
    labelEn: 'Finished Goods & All Packs',
    iconName: 'PackageCheck',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_clients: {
    id: 'ob_clients',
    moduleKey: 'opening_balances',
    order: 7,
    labelAr: 'العملاء والفواتير المفتوحة',
    labelEn: 'Clients & Open Invoices',
    iconName: 'Users',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_suppliers: {
    id: 'ob_suppliers',
    moduleKey: 'opening_balances',
    order: 8,
    labelAr: 'الموردون والفواتير المستحقة',
    labelEn: 'Suppliers & Open Bills',
    iconName: 'Building2',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_staff_custodies: {
    id: 'ob_staff_custodies',
    moduleKey: 'opening_balances',
    order: 9,
    labelAr: 'عهد وسلف الموظفين',
    labelEn: 'Staff Custodies & Loans',
    iconName: 'Wallet',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_staff_leaves: {
    id: 'ob_staff_leaves',
    moduleKey: 'opening_balances',
    order: 10,
    labelAr: 'رصيد الإجازات السنوية المرحّل',
    labelEn: 'Leave Carryover',
    iconName: 'Clock',
    color: '#014EA8',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  ob_balance_sheet: {
    id: 'ob_balance_sheet',
    moduleKey: 'opening_balances',
    order: 11,
    labelAr: 'الإقفال النهائي',
    labelEn: 'Final Closing',
    iconName: 'Scale',
    color: '#059669',
    categoryAr: 'الأرصدة الافتتاحية',
    categoryEn: 'Opening Balances'
  },
  admin_panel: {
    id: 'admin_panel',
    moduleKey: 'settings',
    order: 1,
    labelAr: 'لوحة التحكم المركزية للمسؤول العام',
    labelEn: 'Central Admin Control Panel',
    iconName: 'ShieldAlert',
    color: '#059669',
    categoryAr: 'الإدارة المركزية',
    categoryEn: 'System Administration'
  }
};

const STORAGE_KEY = 'APP_TAB_APPEARANCE_CONFIG_V1';
const MODULE_ORDER_STORAGE_KEY = 'APP_MODULE_ORDER_CONFIG_V1';
const MODULE_APPEARANCE_STORAGE_KEY = 'APP_MODULE_APPEARANCE_CONFIG_V1';
const TAB_APPEARANCE_DOC_REF = doc(db, 'system_config', 'tab_appearance');

export const DEFAULT_MODULE_ORDER = [
  'master_data',
  'purchases',
  'production',
  'finance',
  'sales',
  'hr',
];

export const DEFAULT_MODULE_APPEARANCE = {
  master_data: { color: '#4f46e5', iconName: 'Database', labelAr: 'قاعدة البيانات الأساسية', labelEn: 'Master Database' },
  purchases: { color: '#059669', iconName: 'ShoppingCart', labelAr: 'الخامات والمشتريات', labelEn: 'Materials & Procurement' },
  production: { color: '#2563eb', iconName: 'Factory', labelAr: 'الإنتاج والتشغيل', labelEn: 'Production & Manufacturing' },
  finance: { color: '#0d9488', iconName: 'BadgeDollarSign', labelAr: 'المالية والحسابات والسيولة', labelEn: 'Finance, Accounts & Treasury' },
  sales: { color: '#d97706', iconName: 'TrendingUp', labelAr: 'المبيعات والتوزيع', labelEn: 'Sales & Distribution' },
  hr: { color: '#e11d48', iconName: 'Users', labelAr: 'الموارد البشرية', labelEn: 'Human Resources (HR)' },
  opening_balances: { color: '#d97706', iconName: 'Scale', labelAr: 'الأرصدة الافتتاحية', labelEn: 'Opening Balances' },
};

let inMemoryTabConfigs = null;
let inMemoryModuleOrder = null;
let inMemoryModuleAppearance = null;
let inFlightModuleAppearanceWrites = 0;
let lastLocalModuleAppearanceEditAt = 0;
let activeTabSyncUnsubscribe = null;
const tabSyncCallbacks = new Set();
let syncTimeoutId = null;
let lastModuleOrderSyncPromise = Promise.resolve({ ok: true });
let lastModuleAppearanceSyncPromise = Promise.resolve({ ok: true });

function normalizeModuleIdForOrder(moduleId) {
  if (moduleId === 'materials') return 'purchases';
  return moduleId;
}

export function mergeModuleOrderWithDefaults(incomingOrder) {
  const seen = new Set();
  const merged = [];
  if (Array.isArray(incomingOrder)) {
    incomingOrder.forEach((rawId) => {
      const id = normalizeModuleIdForOrder(rawId);
      if (DEFAULT_MODULE_ORDER.includes(id) && !seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    });
  }
  DEFAULT_MODULE_ORDER.forEach((id) => {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  });
  return merged;
}

const DEPRECATED_TAB_IDS = ['material_issue', 'yield_recon'];

/**
 * Deeply merges stored or incoming configs with DEFAULT_TABS_CONFIG
 * so every tab retains its default properties (order, moduleKey, icon, labels)
 * even if Firestore stores partial overrides.
 */
export function mergeWithDefaults(incomingConfigs) {
  const merged = {};
  Object.keys(DEFAULT_TABS_CONFIG).forEach((id) => {
    if (DEPRECATED_TAB_IDS.includes(id)) return;
    const fallback = DEFAULT_TABS_CONFIG[id];
    const override = incomingConfigs ? incomingConfigs[id] : null;
    const moduleMoved = Boolean(override && override.moduleKey && override.moduleKey !== fallback.moduleKey);
    merged[id] = {
      ...fallback,
      ...(override || {}),
      // Structural fields must always come from DEFAULT — never from stored overrides.
      // This prevents stale Firestore/localStorage data from misclassifying tabs.
      id: fallback.id,
      moduleKey: fallback.moduleKey,
      categoryAr: fallback.categoryAr,
      categoryEn: fallback.categoryEn,
    };
    if (moduleMoved || typeof merged[id].order !== 'number') {
      merged[id].order = fallback.order || 99;
    }
  });

  if (incomingConfigs) {
    Object.keys(incomingConfigs).forEach((id) => {
      if (DEPRECATED_TAB_IDS.includes(id)) return;
      if (!merged[id]) {
        merged[id] = incomingConfigs[id];
      }
    });
  }

  DEPRECATED_TAB_IDS.forEach((id) => {
    delete merged[id];
  });
  return merged;
}

/**
 * Initializes real-time bi-directional sync with Cloud Firestore after authentication.
 * Listeners receive updates whenever an admin modifies tab appearance or moduleOrder from any device.
 */
export function initTabAppearanceLiveSync(onSyncCallback = null) {
  if (typeof window === 'undefined') return () => {};

  if (typeof onSyncCallback === 'function') {
    tabSyncCallbacks.add(onSyncCallback);
    // Emit immediately if cloud data is already hydrated in memory
    if (inMemoryTabConfigs) {
      try {
        onSyncCallback(mergeWithDefaults(inMemoryTabConfigs));
      } catch (_) {}
    }
  }

  // Defer subscribing until Firebase Auth has an active signed-in user; otherwise Firestore
  // rules (`allow read: if isSignedIn()`) would immediately reject and terminate the listener.
  if (!auth?.currentUser) {
    return () => {
      if (typeof onSyncCallback === 'function') tabSyncCallbacks.delete(onSyncCallback);
    };
  }

  if (!activeTabSyncUnsubscribe) {
    try {
      activeTabSyncUnsubscribe = onSnapshot(
        TAB_APPEARANCE_DOC_REF,
        (snap) => {
          if (snap.exists()) {
            const cloudData = snap.data();
            const cloudConfigs = cloudData?.configs || {};

            // Purge deprecated tab keys from Firestore if they still exist
            if (cloudConfigs?.yield_recon || cloudConfigs?.material_issue) {
              updateDoc(TAB_APPEARANCE_DOC_REF, {
                'configs.yield_recon': deleteField(),
                'configs.material_issue': deleteField()
              }).catch((err) => console.warn('Purged deprecated tab config from Firestore:', err));
            }

            const merged = mergeWithDefaults(cloudConfigs);
            inMemoryTabConfigs = merged;
            if (Array.isArray(cloudData?.moduleOrder)) {
              const mergedOrder = mergeModuleOrderWithDefaults(cloudData.moduleOrder);
              inMemoryModuleOrder = mergedOrder;
              try {
                localStorage.setItem(MODULE_ORDER_STORAGE_KEY, JSON.stringify(mergedOrder));
              } catch (_) {}
            }
            if (cloudData?.moduleAppearance && typeof cloudData.moduleAppearance === 'object') {
              // Ignore stale server snapshots while a local moduleAppearance write is in flight
              // or just completed, so edits to color/icon/name never flicker or revert.
              const isRecentLocalEdit = Date.now() - lastLocalModuleAppearanceEditAt < 2500;
              const isPendingOrInFlight =
                inFlightModuleAppearanceWrites > 0 || (isRecentLocalEdit && snap.metadata?.fromCache);
              if (!isPendingOrInFlight) {
                const mergedAppearance = mergeModuleAppearanceWithDefaults(cloudData.moduleAppearance);
                inMemoryModuleAppearance = mergedAppearance;
                try {
                  localStorage.setItem(MODULE_APPEARANCE_STORAGE_KEY, JSON.stringify(mergedAppearance));
                } catch (_) {}
              }
            }
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
            } catch (e) {
              console.warn('LocalStorage tab config write error:', e);
            }
            dispatchTabConfigUpdatedEvent();
            tabSyncCallbacks.forEach((cb) => {
              try { cb(merged); } catch (_) {}
            });
          } else {
            // Document does not exist yet in Firestore: seed with current local or default configs
            const currentLocal = getStoredTabConfigs();
            const currentOrder = getStoredModuleOrder();
            setDoc(
              TAB_APPEARANCE_DOC_REF,
              {
                configs: currentLocal,
                moduleOrder: currentOrder,
                updatedAt: serverTimestamp(),
                initializedBy: 'system_auto_seed'
              },
              { merge: true }
            ).catch((err) => {
              console.warn('Initial seeding of tab appearance to Firestore failed:', err.message);
            });
          }
        },
        (error) => {
          console.warn('Firestore tab appearance live sync listener error:', error.message);
          // Reset so a future authenticated mount can cleanly re-attach the listener
          if (typeof activeTabSyncUnsubscribe === 'function') {
            try { activeTabSyncUnsubscribe(); } catch (_) {}
          }
          activeTabSyncUnsubscribe = null;
        }
      );
    } catch (err) {
      console.warn('Failed to initialize Firestore tab appearance sync:', err);
      activeTabSyncUnsubscribe = null;
    }
  }

  return () => {
    if (typeof onSyncCallback === 'function') {
      tabSyncCallbacks.delete(onSyncCallback);
    }
    if (tabSyncCallbacks.size === 0 && typeof activeTabSyncUnsubscribe === 'function') {
      try { activeTabSyncUnsubscribe(); } catch (_) {}
      activeTabSyncUnsubscribe = null;
    }
  };
}

// Clean cached localStorage at boot without firing an unauthenticated Firestore read listener.
if (typeof window !== 'undefined') {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      delete parsed.yield_recon;
      delete parsed.material_issue;
      const remerged = mergeWithDefaults(parsed);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(remerged));
    }
  } catch (e) {}
}

export function getStoredTabConfigs() {
  if (inMemoryTabConfigs) {
    return mergeWithDefaults(inMemoryTabConfigs);
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TABS_CONFIG };
    const parsed = JSON.parse(raw);
    inMemoryTabConfigs = mergeWithDefaults(parsed);
    return inMemoryTabConfigs;
  } catch (err) {
    console.error('Failed to load tab appearance config from storage:', err);
    return { ...DEFAULT_TABS_CONFIG };
  }
}

export function getTabConfig(tabId) {
  const all = getStoredTabConfigs();
  if (all[tabId]) return all[tabId];
  return (
    DEFAULT_TABS_CONFIG[tabId] || {
      id: tabId,
      labelAr: tabId,
      labelEn: tabId,
      iconName: 'FileText',
      color: '#059669',
      categoryAr: 'عام',
      categoryEn: 'General',
      order: 99
    }
  );
}

function flushToFirestore(configsMap) {
  if (syncTimeoutId) {
    clearTimeout(syncTimeoutId);
    syncTimeoutId = null;
  }
  const cleanConfigs = { ...configsMap };
  delete cleanConfigs.yield_recon;
  delete cleanConfigs.material_issue;
  return setDoc(
    TAB_APPEARANCE_DOC_REF,
    {
      configs: cleanConfigs,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  ).catch((err) => {
    console.error('Error syncing tab appearance to Firestore:', err);
  });
}

function queueFirestoreSync(configsMap, isImmediate = false) {
  if (syncTimeoutId) {
    clearTimeout(syncTimeoutId);
    syncTimeoutId = null;
  }

  if (isImmediate) {
    return flushToFirestore(configsMap);
  }

  syncTimeoutId = setTimeout(() => {
    flushToFirestore(configsMap);
  }, 600);
}

export function saveTabConfig(tabId, partialConfig, isImmediate = false) {
  try {
    const current = getStoredTabConfigs();
    const updated = {
      ...current,
      [tabId]: {
        ...(current[tabId] || DEFAULT_TABS_CONFIG[tabId] || {}),
        ...partialConfig
      }
    };
    inMemoryTabConfigs = updated;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    dispatchTabConfigUpdatedEvent();
    queueFirestoreSync(updated, isImmediate);
    return updated;
  } catch (err) {
    console.error('Failed to save tab config:', err);
    return null;
  }
}

export function saveAllTabConfigs(configsMap) {
  try {
    inMemoryTabConfigs = configsMap;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configsMap));
    dispatchTabConfigUpdatedEvent();
    flushToFirestore(configsMap);
    return true;
  } catch (err) {
    console.error('Failed to save all tab configs:', err);
    return false;
  }
}

/**
 * Reorders a tab within its module by moving it 'up' (earlier) or 'down' (later).
 * Normalizes order numbers (1, 2, 3...) and immediately persists to Firestore.
 */
export function reorderTabInModule(moduleKey, tabId, direction) {
  try {
    const current = getStoredTabConfigs();
    const moduleTabs = Object.values(current)
      .filter((t) => t.moduleKey === moduleKey)
      .sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));

    const currentIndex = moduleTabs.findIndex((t) => t.id === tabId);
    if (currentIndex === -1) return current;

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= moduleTabs.length) {
      return current; // already at extreme edge
    }

    // Swap adjacent tabs
    const temp = moduleTabs[currentIndex];
    moduleTabs[currentIndex] = moduleTabs[targetIndex];
    moduleTabs[targetIndex] = temp;

    // Normalize order 1, 2, 3...
    const updated = { ...current };
    moduleTabs.forEach((tab, index) => {
      updated[tab.id] = {
        ...tab,
        order: index + 1
      };
    });

    saveAllTabConfigs(updated);
    return updated;
  } catch (err) {
    console.error('Failed to reorder tab in module:', err);
    return null;
  }
}

export function resetTabConfig(tabId) {
  try {
    const current = getStoredTabConfigs();
    if (DEFAULT_TABS_CONFIG[tabId]) {
      current[tabId] = { ...DEFAULT_TABS_CONFIG[tabId] };
      inMemoryTabConfigs = current;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
      dispatchTabConfigUpdatedEvent();
      flushToFirestore(current);
    }
    return current;
  } catch (err) {
    console.error('Failed to reset tab config:', err);
    return null;
  }
}

export function resetAllTabConfigs() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    inMemoryTabConfigs = { ...DEFAULT_TABS_CONFIG };
    dispatchTabConfigUpdatedEvent();
    flushToFirestore(DEFAULT_TABS_CONFIG);
    return { ...DEFAULT_TABS_CONFIG };
  } catch (err) {
    console.error('Failed to reset all tab configs:', err);
    return { ...DEFAULT_TABS_CONFIG };
  }
}

export function mergeModuleAppearanceWithDefaults(incomingMap) {
  const merged = {};
  Object.keys(DEFAULT_MODULE_APPEARANCE).forEach((id) => {
    const def = DEFAULT_MODULE_APPEARANCE[id];
    const inc = incomingMap && typeof incomingMap === 'object' ? incomingMap[id] : null;
    merged[id] = {
      color:
        inc && typeof inc.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(inc.color.trim())
          ? inc.color.trim()
          : def.color,
      iconName:
        inc && typeof inc.iconName === 'string' && inc.iconName.trim()
          ? inc.iconName.trim()
          : def.iconName,
      labelAr:
        inc && typeof inc.labelAr === 'string' && inc.labelAr.trim()
          ? inc.labelAr.trim()
          : def.labelAr,
      labelEn:
        inc && typeof inc.labelEn === 'string' && inc.labelEn.trim()
          ? inc.labelEn.trim()
          : def.labelEn,
    };
  });
  return merged;
}

export function getStoredModuleAppearance() {
  if (inMemoryModuleAppearance) {
    return mergeModuleAppearanceWithDefaults(inMemoryModuleAppearance);
  }
  if (typeof window === 'undefined') {
    return mergeModuleAppearanceWithDefaults(DEFAULT_MODULE_APPEARANCE);
  }
  try {
    const raw = localStorage.getItem(MODULE_APPEARANCE_STORAGE_KEY);
    if (!raw) return mergeModuleAppearanceWithDefaults(DEFAULT_MODULE_APPEARANCE);
    const parsed = JSON.parse(raw);
    const merged = mergeModuleAppearanceWithDefaults(parsed);
    inMemoryModuleAppearance = merged;
    return merged;
  } catch (err) {
    console.warn('Failed to load module appearance from storage:', err);
    return mergeModuleAppearanceWithDefaults(DEFAULT_MODULE_APPEARANCE);
  }
}

export function saveModuleAppearance(nextMap) {
  const normalized = mergeModuleAppearanceWithDefaults(nextMap);
  inMemoryModuleAppearance = normalized;
  lastLocalModuleAppearanceEditAt = Date.now();
  inFlightModuleAppearanceWrites += 1;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MODULE_APPEARANCE_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {}
  }
  dispatchTabConfigUpdatedEvent();
  lastModuleAppearanceSyncPromise = setDoc(
    TAB_APPEARANCE_DOC_REF,
    {
      moduleAppearance: normalized,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  )
    .then(() => ({ ok: true, appearance: normalized }))
    .catch((err) => {
      console.error('Error syncing module appearance to Firestore:', err);
      return { ok: false, appearance: normalized, error: err?.message || 'Firestore write failed' };
    })
    .finally(() => {
      inFlightModuleAppearanceWrites = Math.max(0, inFlightModuleAppearanceWrites - 1);
    });
  return normalized;
}

export function updateModuleAppearance(moduleId, patch = {}) {
  const current = getStoredModuleAppearance();
  const id = normalizeModuleIdForOrder(moduleId);
  const base = current[id] || DEFAULT_MODULE_APPEARANCE[id] || { color: '#014EA8', iconName: 'Package', labelAr: '', labelEn: '' };
  const next = {
    ...current,
    [id]: {
      color:
        typeof patch.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.color.trim())
          ? patch.color.trim()
          : base.color,
      iconName:
        typeof patch.iconName === 'string' && patch.iconName.trim()
          ? patch.iconName.trim()
          : base.iconName,
      labelAr:
        typeof patch.labelAr === 'string' && patch.labelAr.trim()
          ? patch.labelAr.trim()
          : base.labelAr,
      labelEn:
        typeof patch.labelEn === 'string' && patch.labelEn.trim()
          ? patch.labelEn.trim()
          : base.labelEn,
    },
  };
  return saveModuleAppearance(next);
}

export function resetModuleAppearance(moduleId = null) {
  if (!moduleId) {
    return saveModuleAppearance(DEFAULT_MODULE_APPEARANCE);
  }
  const id = normalizeModuleIdForOrder(moduleId);
  const def = DEFAULT_MODULE_APPEARANCE[id];
  if (!def) return getStoredModuleAppearance();
  return updateModuleAppearance(id, def);
}

export async function flushModuleAppearanceToFirestore(appearance = null) {
  const normalized = mergeModuleAppearanceWithDefaults(appearance || getStoredModuleAppearance());
  inMemoryModuleAppearance = normalized;
  lastLocalModuleAppearanceEditAt = Date.now();
  inFlightModuleAppearanceWrites += 1;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MODULE_APPEARANCE_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {}
  }
  dispatchTabConfigUpdatedEvent();
  try {
    await lastModuleAppearanceSyncPromise.catch(() => {});
    await setDoc(
      TAB_APPEARANCE_DOC_REF,
      {
        moduleAppearance: normalized,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return { ok: true, appearance: normalized };
  } catch (err) {
    console.error('Error syncing module appearance to Firestore:', err);
    return { ok: false, appearance: normalized, error: err?.message || 'Firestore write failed' };
  } finally {
    inFlightModuleAppearanceWrites = Math.max(0, inFlightModuleAppearanceWrites - 1);
  }
}

export function getStoredModuleOrder() {
  if (inMemoryModuleOrder) {
    return mergeModuleOrderWithDefaults(inMemoryModuleOrder);
  }
  if (typeof window === 'undefined') {
    return [...DEFAULT_MODULE_ORDER];
  }
  try {
    const raw = localStorage.getItem(MODULE_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_MODULE_ORDER];
    const parsed = JSON.parse(raw);
    const merged = mergeModuleOrderWithDefaults(parsed);
    inMemoryModuleOrder = merged;
    return merged;
  } catch (err) {
    console.warn('Failed to load module order from storage:', err);
    return [...DEFAULT_MODULE_ORDER];
  }
}

export async function flushModuleOrderToFirestore(order = null) {
  const normalized = mergeModuleOrderWithDefaults(order || getStoredModuleOrder());
  inMemoryModuleOrder = normalized;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(MODULE_ORDER_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {}
  }
  dispatchTabConfigUpdatedEvent();
  try {
    await lastModuleOrderSyncPromise.catch(() => {});
    await setDoc(
      TAB_APPEARANCE_DOC_REF,
      {
        moduleOrder: normalized,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return { ok: true, order: normalized };
  } catch (err) {
    console.error('Error syncing module order to Firestore:', err);
    return { ok: false, order: normalized, error: err?.message || 'Firestore write failed' };
  }
}

export function saveModuleOrder(nextOrder) {
  try {
    const normalized = mergeModuleOrderWithDefaults(nextOrder);
    inMemoryModuleOrder = normalized;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(MODULE_ORDER_STORAGE_KEY, JSON.stringify(normalized));
      } catch (_) {}
    }
    dispatchTabConfigUpdatedEvent();
    lastModuleOrderSyncPromise = setDoc(
      TAB_APPEARANCE_DOC_REF,
      {
        moduleOrder: normalized,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    )
      .then(() => ({ ok: true, order: normalized }))
      .catch((err) => {
        console.error('Error syncing module order to Firestore:', err);
        return { ok: false, order: normalized, error: err?.message || 'Firestore write failed' };
      });
    return normalized;
  } catch (err) {
    console.error('Failed to save module order:', err);
    return getStoredModuleOrder();
  }
}

export function moveModuleInOrder(moduleId, direction) {
  const current = [...getStoredModuleOrder()];
  const normalizedId = normalizeModuleIdForOrder(moduleId);
  const idx = current.indexOf(normalizedId);
  if (idx === -1) return current;
  const targetIdx = direction === 'prev' || direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= current.length) return current;
  const swapped = [...current];
  [swapped[idx], swapped[targetIdx]] = [swapped[targetIdx], swapped[idx]];
  return saveModuleOrder(swapped);
}

export function reorderModuleByDrag(sourceModuleId, targetModuleId) {
  const srcId = normalizeModuleIdForOrder(sourceModuleId);
  const dstId = normalizeModuleIdForOrder(targetModuleId);
  if (!srcId || !dstId || srcId === dstId) return getStoredModuleOrder();
  const current = [...getStoredModuleOrder()];
  const fromIdx = current.indexOf(srcId);
  const toIdx = current.indexOf(dstId);
  if (fromIdx === -1 || toIdx === -1) return current;
  const next = [...current];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return saveModuleOrder(next);
}

export function resetModuleOrder() {
  return saveModuleOrder([...DEFAULT_MODULE_ORDER]);
}

export function getModuleRank(moduleId, orderList = null) {
  const normalizedId = normalizeModuleIdForOrder(moduleId);
  if (normalizedId === 'settings') return 999;
  const order = orderList || getStoredModuleOrder();
  const idx = order.indexOf(normalizedId);
  return idx === -1 ? 99 : idx;
}

export function sortModulesByOrder(list, getId = (m) => m?.id || m?.key || m, orderList = null) {
  if (!Array.isArray(list)) return [];
  const order = orderList || getStoredModuleOrder();
  return [...list].sort((a, b) => getModuleRank(getId(a), order) - getModuleRank(getId(b), order));
}

export function dispatchTabConfigUpdatedEvent() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('app_tab_config_updated'));
  }
}

export function getIconComponent(iconName) {
  return ICON_REGISTRY[iconName] || FileText;
}

/**
 * Creative background and watercolor styling helpers
 */
export function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return { r: 5, g: 150, b: 105 };
  let clean = hex.replace('#', '');
  if (clean.length === 3) {
    clean = clean.split('').map((c) => c + c).join('');
  }
  const num = parseInt(clean, 16);
  if (isNaN(num)) return { r: 5, g: 150, b: 105 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

export function hexToRgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates an organic, subtle watercolor atmospheric glow / gradient style
 * for page header banners, cards, and modal backdrops.
 */
export function getAtmosphericWatercolorBannerStyle(hexColor) {
  const color = hexColor || '#059669';
  const { r, g, b } = hexToRgb(color);
  const darkR = Math.round(r * 0.72);
  const darkG = Math.round(g * 0.72);
  const darkB = Math.round(b * 0.72);
  const lightR = Math.min(255, Math.round(r + (255 - r) * 0.2));
  const lightG = Math.min(255, Math.round(g + (255 - g) * 0.2));
  const lightB = Math.min(255, Math.round(b + (255 - b) * 0.2));

  return {
    background: `linear-gradient(100deg, rgb(${darkR}, ${darkG}, ${darkB}) 0%, ${color} 52%, rgb(${lightR}, ${lightG}, ${lightB}) 100%)`,
    borderColor: `rgba(${darkR}, ${darkG}, ${darkB}, 0.28)`,
    boxShadow: `0 10px 24px -10px rgba(15, 23, 42, 0.30), 0 3px 8px -3px rgba(${darkR}, ${darkG}, ${darkB}, 0.24)`
  };
}

/**
 * Creative tab active button styling
 */
export function getTabActiveBackgroundStyle(hexColor, isActive = false) {
  const color = hexColor || '#059669';
  const { r, g, b } = hexToRgb(color);

  if (!isActive) {
    return {
      color: '#475569',
      '--hover-bg': `rgba(${r}, ${g}, ${b}, 0.07)`
    };
  }

  return {
    background: `linear-gradient(135deg, rgba(${r}, ${g}, ${b}, 0.14) 0%, rgba(${r}, ${g}, ${b}, 0.05) 100%)`,
    color: color,
    borderInlineStart: `3.5px solid ${color}`,
    boxShadow: `0 2px 8px -1px rgba(${r}, ${g}, ${b}, 0.12)`
  };
}
