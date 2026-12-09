/**
 * Zero-Cost In-Memory Firebase Session Attribution Store
 * - Tracks Firestore onSnapshot / getDocs / getDoc / getCountFromServer deliveries in the current browser session
 * - Maps active ERP screen (`activeTab`) and Firestore collections to bilingual ERP terminology
 * - Emits zero Firestore reads or writes of its own
 */

const SESSION_STARTED_AT_MS = Date.now();

const ERP_TAB_LABELS = {
  landing: { en: 'System Shell & Home Landing', ar: 'النظام الرئيسي والواجهة الافتتاحية' },
  sales_orders: { en: 'Sales Orders', ar: 'أوامر البيع والتوريد' },
  loading_plan: { en: 'Loading Plan & Staging', ar: 'خطة التحميل والشحن' },
  truck_dispatch: { en: 'Truck Dispatch & Manifests', ar: 'صرف الشاحنات والأذون' },
  sales_invoicing: { en: 'Sales Invoicing & ETA', ar: 'فواتير المبيعات والضرائب' },
  price_lists: { en: 'Price Lists & Pricing', ar: 'قوائم الأسعار والتسعير' },
  client_contracts: { en: 'Client Contracts', ar: 'عقود العملاء' },
  clients: { en: 'Clients Master', ar: 'بيانات العملاء' },
  client_segments: { en: 'Client Segments', ar: 'شرائح العملاء' },
  vehicles: { en: 'Vehicles & Fleet Master', ar: 'أسطول السيارات والنقل' },
  fg_balances: { en: 'FG Stocktake & Balances', ar: 'أرصدة وجرد المنتج التام' },
  fg_inward: { en: 'Finished Goods Inward', ar: 'استلام المنتج التام' },
  faulty_fg: { en: 'Faulty FG Returns', ar: 'مرتجعات المنتج التام التالف' },
  work_orders: { en: 'Production Work Orders', ar: 'أوامر التشغيل والإنتاج' },
  production_reports: { en: 'Production Reports', ar: 'تقارير كفاءة الإنتاج' },
  items: { en: 'Raw Materials & Items', ar: 'الأصناف والخامات' },
  suppliers: { en: 'Suppliers Master', ar: 'بيانات الموردين' },
  orders: { en: 'Purchase Orders', ar: 'أوامر الشراء' },
  receipts: { en: 'Goods Receipts (GRN)', ar: 'أذون الاستلام' },
  transfers: { en: 'Stock Transfers', ar: 'التحويلات المخزنية' },
  stock: { en: 'Inventory Stock Ledger', ar: 'أرصدة وحركة المخازن' },
  stock_count: { en: 'Physical Stock Count', ar: 'الجرد المخزني' },
  spare_parts: { en: 'Spare Parts Consumption', ar: 'صرف قطع الغيار' },
  cash_safes: { en: 'Cash Safes & Vouchers', ar: 'الخزائن النقدية والأذون' },
  banks: { en: 'Corporate Banks & Transfers', ar: 'البنوك والحركات البنكية' },
  dues_tracking: { en: 'Supplier Dues & Settlements', ar: 'مستحقات وسداد الموردين' },
  party_statements: { en: 'Party Statements', ar: 'كشوف حساب الأطراف' },
  accounts: { en: 'Chart of Accounts & GL', ar: 'شجرة الحسابات والقيود' },
  financial_statements: { en: 'Financial Statements', ar: 'القوائم المالية' },
  admin_panel: { en: 'General Admin Control Panel', ar: 'لوحة تحكم المسؤول العام' },
};

const COLLECTION_ERP_LABELS = {
  sales_orders: { en: 'Sales Orders', ar: 'أوامر البيع' },
  truck_dispatches: { en: 'Truck Dispatches', ar: 'رحلات وصرف الشاحنات' },
  dispatch_documents: { en: 'Printed Dispatch Docs', ar: 'مستندات الصرف المطبوعة' },
  sales_invoices: { en: 'Sales Invoices', ar: 'فواتير المبيعات' },
  eta_portal_documents: { en: 'ETA E-Invoices Cache', ar: 'مستندات الضرائب (ETA)' },
  fg_pallets: { en: 'FG Pallets Inventory', ar: 'باليتات المنتج التام' },
  fg_daily_stocktakes: { en: 'FG Daily Stocktakes', ar: 'جرد المنتج التام اليومي' },
  fg_receipts: { en: 'FG Inward Receipts', ar: 'إيصالات استلام المنتج التام' },
  finished_products: { en: 'Finished Products Catalog', ar: 'دليل المنتجات التامة' },
  journal_entries: { en: 'General Ledger Entries', ar: 'قيود اليومية العامة' },
  cash_transactions: { en: 'Cash Safe Vouchers', ar: 'حركات الخزينة النقدية' },
  bank_transactions: { en: 'Bank Transactions', ar: 'الحركات البنكية' },
  bank_statements: { en: 'Bank Statements Archive', ar: 'أرشيف كشوف الحساب' },
  bank_statement_blobs: { en: 'Bank Statement PDF Blobs', ar: 'ملفات PDF لكشوف الحساب' },
  dues_settlements: { en: 'Dues Settlements', ar: 'تسويات المستحقات' },
  dues_batches: { en: 'Supplier Payment Batches', ar: 'دفعات سداد الموردين' },
  client_advances: { en: 'Client Advances', ar: 'الدفعات المقدمة للعملاء' },
  client_settlements: { en: 'Client Settlements', ar: 'تسويات العملاء' },
  stock_ledger: { en: 'Raw Stock Ledger', ar: 'سجل حركة الخامات' },
  goods_receipts: { en: 'Goods Receipts (GRN)', ar: 'أذون الاستلام' },
  purchase_orders: { en: 'Purchase Orders', ar: 'أوامر الشراء' },
  stock_transfers: { en: 'Warehouse Transfers', ar: 'التحويلات المخزنية' },
  work_orders: { en: 'Production Work Orders', ar: 'أوامر التشغيل' },
  clients: { en: 'Clients Directory', ar: 'سجل العملاء' },
  suppliers: { en: 'Suppliers Directory', ar: 'سجل الموردين' },
  items: { en: 'Items & Materials', ar: 'دليل الأصناف' },
  employees: { en: 'Employees Directory', ar: 'دليل الموظفين' },
  vehicles: { en: 'Fleet Vehicles', ar: 'بيانات المركبات' },
  users: { en: 'ERP User Accounts', ar: 'حسابات مستخدمي النظام' },
  user_presence: { en: 'Live User Presence', ar: 'حالة تواجد المستخدمين' },
  user_actions_queue: { en: 'Action Alerts Queue', ar: 'طابور تنبيهات الإجراءات' },
  record_comments: { en: 'Record Discussion Notes', ar: 'ملاحظات وتعليقات السجلات' },
  audit_logs: { en: 'System Audit Logs', ar: 'سجلات مراجعة النظام' },
  aggregates: { en: 'KPI & Balance Aggregates', ar: 'ملخصات وتجميعات الأرصدة' },
};

const BACKGROUND_SHELL_COLLECTIONS = new Set([
  'users',
  'departments',
  'user_presence',
  'user_actions_queue',
  'system_notifications',
  'record_comments',
  'tab_appearance_config',
  'system_config',
  'erp_permissions',
]);

let activeModuleContext = {
  tabId: 'landing',
  labelEn: ERP_TAB_LABELS.landing.en,
  labelAr: ERP_TAB_LABELS.landing.ar,
};

let nextListenerSeq = 1;
const moduleStats = new Map();
const collectionStats = new Map();
const activeListeners = new Map();
const subscribers = new Set();
let notifyScheduled = false;

function scheduleNotify() {
  if (notifyScheduled || subscribers.size === 0) return;
  notifyScheduled = true;
  setTimeout(() => {
    notifyScheduled = false;
    const snapshot = getSessionQuotaAttribution();
    subscribers.forEach((cb) => {
      try {
        cb(snapshot);
      } catch {
        // Ignore subscriber errors
      }
    });
  }, 250);
}

export function setActiveQuotaModuleContext(tabId, labelEn = '', labelAr = '') {
  const id = String(tabId || 'landing');
  const fallback = ERP_TAB_LABELS[id] || { en: id, ar: id };
  activeModuleContext = {
    tabId: id,
    labelEn: labelEn || fallback.en,
    labelAr: labelAr || fallback.ar,
  };
}

export function extractCollectionFromRef(target, snap = null) {
  try {
    const directPath =
      target?.path ||
      snap?.ref?.path ||
      snap?.docs?.[0]?.ref?.path ||
      target?._query?.path?.segments?.join('/') ||
      snap?.query?._query?.path?.segments?.join('/') ||
      '';
    if (directPath) {
      const firstSeg = String(directPath).split('/').filter(Boolean)[0];
      if (firstSeg) return firstSeg;
    }
  } catch {
    // Ignore internal property inspection errors
  }
  return 'query';
}

function getOrCreateModuleEntry(moduleId, labelEn, labelAr) {
  let entry = moduleStats.get(moduleId);
  if (!entry) {
    entry = {
      moduleId,
      labelEn,
      labelAr,
      serverDocsRead: 0,
      cacheDocsRead: 0,
      oneTimeQueries: 0,
      listenerUpdates: 0,
    };
    moduleStats.set(moduleId, entry);
  }
  return entry;
}

function getOrCreateCollectionEntry(collectionName) {
  let entry = collectionStats.get(collectionName);
  if (!entry) {
    const meta = COLLECTION_ERP_LABELS[collectionName] || {
      en: collectionName,
      ar: collectionName,
    };
    entry = {
      collectionName,
      labelEn: meta.en,
      labelAr: meta.ar,
      serverDocsRead: 0,
      cacheDocsRead: 0,
      operationsCount: 0,
    };
    collectionStats.set(collectionName, entry);
  }
  return entry;
}

export function createSessionListenerTracker(target) {
  const listenerId = `lsn_${nextListenerSeq++}`;
  const originModule = { ...activeModuleContext };
  let seenServer = false;
  let seenCache = false;

  const initialCol = extractCollectionFromRef(target, null);
  const resolvedModule =
    BACKGROUND_SHELL_COLLECTIONS.has(initialCol)
      ? { tabId: 'background_shell', labelEn: 'Background Sync & Alerts', labelAr: 'المزامنة الخلفية والتنبيهات' }
      : originModule;

  activeListeners.set(listenerId, {
    listenerId,
    moduleId: resolvedModule.tabId,
    moduleLabelEn: resolvedModule.labelEn,
    moduleLabelAr: resolvedModule.labelAr,
    collectionName: initialCol,
    heldDocsCount: 0,
    openedAtMs: Date.now(),
  });
  scheduleNotify();

  return {
    onSnapshotEvent(snap) {
      try {
        const colName = extractCollectionFromRef(target, snap);
        const mod =
          BACKGROUND_SHELL_COLLECTIONS.has(colName)
            ? { tabId: 'background_shell', labelEn: 'Background Sync & Alerts', labelAr: 'المزامنة الخلفية والتنبيهات' }
            : resolvedModule;

        const isFromCache = Boolean(snap?.metadata?.fromCache);
        const docSize =
          typeof snap?.size === 'number'
            ? snap.size
            : typeof snap?.exists === 'function'
              ? snap.exists()
                ? 1
                : 0
              : 0;
        const deltaCount =
          typeof snap?.docChanges === 'function' ? snap.docChanges().length : docSize;

        let billedDocsDelta = 0;
        let cacheDocsDelta = 0;

        if (isFromCache) {
          if (!seenCache) {
            seenCache = true;
            cacheDocsDelta = Math.max(1, docSize);
          }
        } else {
          if (!seenServer) {
            seenServer = true;
            billedDocsDelta = Math.max(1, docSize);
          } else {
            billedDocsDelta = Math.max(0, deltaCount);
          }
        }

        const modEntry = getOrCreateModuleEntry(mod.tabId, mod.labelEn, mod.labelAr);
        modEntry.serverDocsRead += billedDocsDelta;
        modEntry.cacheDocsRead += cacheDocsDelta;
        modEntry.listenerUpdates += 1;

        const colEntry = getOrCreateCollectionEntry(colName);
        colEntry.serverDocsRead += billedDocsDelta;
        colEntry.cacheDocsRead += cacheDocsDelta;
        colEntry.operationsCount += 1;

        const existing = activeListeners.get(listenerId);
        if (existing) {
          existing.collectionName = colName;
          existing.moduleId = mod.tabId;
          existing.moduleLabelEn = mod.labelEn;
          existing.moduleLabelAr = mod.labelAr;
          existing.heldDocsCount = docSize;
        }
        scheduleNotify();
      } catch {
        // Telemetry must never break listeners
      }
    },
    close() {
      activeListeners.delete(listenerId);
      scheduleNotify();
    },
  };
}

export function recordOneTimeRead(target, snap, kind = 'getDocs') {
  try {
    const colName = extractCollectionFromRef(target, snap);
    const mod = BACKGROUND_SHELL_COLLECTIONS.has(colName)
      ? { tabId: 'background_shell', labelEn: 'Background Sync & Alerts', labelAr: 'المزامنة الخلفية والتنبيهات' }
      : activeModuleContext;

    const isFromCache = Boolean(snap?.metadata?.fromCache);
    let docSize = 0;
    if (kind === 'getCountFromServer') {
      docSize = 1;
    } else if (typeof snap?.size === 'number') {
      docSize = Math.max(1, snap.size);
    } else if (typeof snap?.exists === 'function') {
      docSize = 1;
    }

    const modEntry = getOrCreateModuleEntry(mod.tabId, mod.labelEn, mod.labelAr);
    const colEntry = getOrCreateCollectionEntry(colName);

    if (isFromCache) {
      modEntry.cacheDocsRead += docSize;
      colEntry.cacheDocsRead += docSize;
    } else {
      modEntry.serverDocsRead += docSize;
      colEntry.serverDocsRead += docSize;
    }
    modEntry.oneTimeQueries += 1;
    colEntry.operationsCount += 1;
    scheduleNotify();
  } catch {
    // Telemetry must never break queries
  }
}

export function getSessionQuotaAttribution() {
  const listenerCountByModule = new Map();
  const heldDocsByModule = new Map();
  let totalHeldDocs = 0;

  for (const l of activeListeners.values()) {
    listenerCountByModule.set(l.moduleId, (listenerCountByModule.get(l.moduleId) || 0) + 1);
    heldDocsByModule.set(l.moduleId, (heldDocsByModule.get(l.moduleId) || 0) + l.heldDocsCount);
    totalHeldDocs += l.heldDocsCount;
  }

  let totalServerDocs = 0;
  let totalCacheDocs = 0;
  for (const m of moduleStats.values()) {
    totalServerDocs += m.serverDocsRead;
    totalCacheDocs += m.cacheDocsRead;
  }

  const byModule = Array.from(moduleStats.values())
    .map((m) => ({
      ...m,
      activeListenerCount: listenerCountByModule.get(m.moduleId) || 0,
      heldDocsCount: heldDocsByModule.get(m.moduleId) || 0,
      sharePct:
        totalServerDocs > 0 ? Number(((m.serverDocsRead / totalServerDocs) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.serverDocsRead - a.serverDocsRead || b.heldDocsCount - a.heldDocsCount);

  const byCollection = Array.from(collectionStats.values())
    .map((c) => ({
      ...c,
      sharePct:
        totalServerDocs > 0 ? Number(((c.serverDocsRead / totalServerDocs) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.serverDocsRead - a.serverDocsRead || b.operationsCount - a.operationsCount);

  return {
    sessionStartedAtMs: SESSION_STARTED_AT_MS,
    totalServerDocsRead: totalServerDocs,
    totalCacheDocsRead: totalCacheDocs,
    activeListenersCount: activeListeners.size,
    totalHeldDocs,
    byModule: byModule.slice(0, 12),
    byCollection: byCollection.slice(0, 12),
  };
}

export function subscribeSessionQuotaAttribution(callback) {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}
