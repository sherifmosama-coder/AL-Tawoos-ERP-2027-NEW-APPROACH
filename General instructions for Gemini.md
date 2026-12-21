# General Instructions for Gemini — Al-Tawoos ERP

## 1. Communication & Handover
- **Language**: Strictly communicate and answer in English only across all turns, responses, explanations, code comments, and handover messages (regardless of whether the user prompts in Arabic or UI labels are in Arabic). Never answer in Arabic.
- **Delivery Summary**: Always provide a clear summary of what was built/updated, files touched, and explicit step-by-step testing instructions (including test data and expected outcomes).
- **Proactive Clarification**: When receiving complex, ambiguous, or multi-step requirements, use `/grill-me` to align on edge cases, permissions, and database schemas before writing code.

---

## 2. Global Architectural Alignment
Every new module, tab, or feature must align with the global system architecture:
- **Master Lists Allocation & Dynamic MDM Registration**: 
  - Consistently reference master data (`items`, `warehouses`, `suppliers`, `clients`, `safes`, `bank_accounts`, `vehicles`, `cost_centers`, `chart_of_accounts`).
  - **Dynamic Master Collections & Purge Immunity**:
    - Any new tab added to the Master Database module (`master_data`) must be registered in `src/config/appArchitecture.js` under `modules.master_data.tabs` with its target Firestore `collection`.
    - Master collections are auto-derived dynamically via `getMasterCollectionsRegistry(APP_ARCHITECTURE)`. Never hardcode static counts or static lists of master collections.
    - The Database Purge engine ("Wipe Operational Data Only") must **strictly and dynamically exclude** all collections registered under `master_data.tabs` (as well as core masters: `users`, `system_config`, and `chart_of_accounts`), ensuring newly added master tabs are automatically and permanently immune from operational data resets.
    - Master Data telemetry (MDM in System Configuration) and Backup/Restore must dynamically reflect the auto-updated registry without requiring manual UI text or counter modifications.
- **Financial & Dual-Ledger Integrity**: 
  - All movements affecting valuation or cash must sync with the General Ledger (`journal_entries`) and Cash Ledger (`cash_transactions`).
  - Strict validation: No transaction posted without valid GL account codes and sub-ledgers.
  - Tax logic: Non-taxable purchase orders must enforce 0% VAT and 0% WHT.
  - **Bank Accounts SSOT & Rules Configuration (`corporate_banks` & `system_config/bank_configuration`)**:
    - **`Master Data → Bank Accounts Master` (`corporate_banks`)** is the strict SSOT for creating/editing/deleting corporate bank accounts, supporting **5 Account Natures** (`current` with optional `isCps` tag, `saving`, `overdraft`, `investment`, `loan`), custom **Bank Group** short codes, and nature-specific terms. Authorized Signatories UI is excluded.
    - **`Finance → Bank Accounts & Cheques` (`BanksMaster.jsx`)** links to Master Data via a permission-gated shortcut (`bank_accounts` access) and stores operational configuration in `system_config/bank_configuration` (`openingBalance` maintenance, per-bank/account fee rules with `Fixed` / `% (Min/Max)` + counterparty-bank overrides, 3-date tracking `postingDate` / `expectedValueDate` / `valueDate` over Egypt Sun–Thu working days, cheque book serial ranges with overlap validation, counterparty banks, and per-group logos & color schemes).
  - **Dues & Installments Tracking (`dues_tracking`)**:
    - Every approved `GRN` (+) and `RTN` (-) inherits and snapshots the supplier's `paymentTerms` (`delivery_date`, `end_of_month`, or `advance_payment`) and allocates its `netPayable` independently into scheduled tranches.
    - **Strict Overpayment Prevention & Chronological Batch Settlement**: Overpayment is strictly forbidden ($0 < \text{Released} \le \text{Remaining}$). Multi-record batch payments sort selected records chronologically by due date ascending and allow partial release on any row (`partially_closed`).
    - **PO Advance Anti-Repayment**: Advance payments recorded against a `PO` (`PO-YYYYMMDDXX-ADV`) automatically deduct from incoming `GRN` tranches linked via `poId` (`prePaidViaPoAdvanceAmount`) and absorb unpaid PO advances upon delivery so the same amount is never paid twice.
    - **A4 Dual-Half 1% WHT Certificate (`WhtNotePrintSlip.jsx`)**: Taxable documents subject to 1% WHT generate a sequential `WHT-YYYY-XXXX` certificate printed on a single A4 page split into **2 identical horizontal halves** separated by a dashed cut line (`✂`) — Top Half handed to the supplier (stamped original) and Bottom Half signed/stamped by the supplier to confirm receipt and archived.
  - **100% Setup-Driven Financial Statements & Multi-Level COA Hierarchy (`financial_statements` & `accounts`)**:
    - **Zero Hardcoded Routing**: Financial Statements (`FinancialStatementsMaster.jsx` & `FinancialStatementPrintSlip.jsx`) must route accounts **exclusively** by their configured `statement`, `reportCategory`, `statementEffect`, `nature`, `cashFlowCategory`, `parentCode`, `level`, and `displayOrder`. Never use hardcoded account code prefix checks (`code.startsWith(...)`), hardcoded safe/bank overrides, or `Math.max(0, bal)` clamping.
    - **16-Column COA CSV/Excel Standard**: Maintain the 16-column COA schema (`code, nameAr, nameEn, level, type, parentCode, statement, reportCategory, statementEffect, nature, cashFlowCategory, subType, requiresCostCenter, displayOrder, descriptionAr, descriptionEn`).
    - **Contra-Accounts (`statementEffect: 'deduct'`)**: Contra-accounts (such as Accumulated Depreciation `10102`/`1010202`–`1010211` or Sales Returns/Discounts) deduct from their section total and render in accounting parentheses `(amount)`.
    - **Vertical Balance Sheet & Display Level Roll-Up**: The Balance Sheet must always use the **Vertical Structure** (Assets stacked above Liabilities & Shareholders' Equity, cumulative up to `endDate`, with Prior Retained Net Income + Current Period Net Income rolled into Equity). Both Income Statement and Balance Sheet must support the `displayLevel` roll-up selector (`summary`, `2`, `3`, `4`, `all`) and `showZeroBalances` toggle.
- **Maker-Checker & Approvals**: Inter-safe transfers and sensitive fund reallocations require initiator creation and recipient confirmation.
- **RBAC, Scoped Permissions & Cascade Deselection**:
  - Guard new buttons, actions, and tabs using defined role permissions (`effectivePermissions`).
  - **Hierarchical Cascade Rule**: In both the Admin Control Panel (`AdminControlPanel.jsx`) and the Scoped Permission Matrix Modal (`ScopedPermissionMatrixModal.jsx`) as well as runtime `effectivePermissions` (`App.jsx`), if a user has **"Show Tab in Navigation"** (`modules[tabId]`) deselected (`false`), all subordinate selections below it (**Operational Actions** `actions[tabId.*]` and **Sensitive Field Masking** `fields[tabId.*]`) must be **automatically deselected (`false`)**, visually dimmed, and disabled (`cursor-not-allowed`).
- **Notifications & Actions Required**: Generate actionable alerts via `createActionRequired` / `createNotification` for pending workflows.
- **Cloud Functions Security & Auditability (`me-central1` / `functions/index.js`)**: Sensitive atomic multi-collection commits, counter minting, soft-deletes, balance rollups, and server-owned audit logs run via callable Cloud Functions in `me-central1`. Destructive Sales Order deletion must always be blocked on dispatched or document-linked orders (`truck_dispatches`, `dispatch_documents`).
- **Standardized Sales & Dispatch Terminology**:
  - Fulfillment statuses are strictly unified across `SalesOrdersMaster`, `SalesLoadingPlanMaster`, `TruckDispatchMaster`, and `ClientProfileModal` as **`Pending / قيد الانتظار`**, **`Preparing / جاري التجهيز`**, **`Out for Delivery / جاري التوصيل`**, **`Delivered / تم التسليم`**, and **`Paid / مدفوع`**. Trip stage filters and card badges must mirror these exact status names.
  - Warehouse dispatch document status badges and KPIs must use **`Dispatch Doc ✓` / `إذن الصرف ✓`** (never `"WH Loaded"`).
  - Arabic load/trip numbers across all UI & printed dispatch/return documents must use **`تحميل #`** paired with English **`Trip #`** (never `"رحلة #"`).
- **Sales Rep Personnel Sourcing**: Sales Rep selectors (`SalesOrderEditorModal`) pull from unified active `employees` prioritized by Sales tag/department via `resolveSalesRepOptions`, storing both `salesRep` and `salesRepId` and preserving any legacy custom string.
- **Sales Invoicing, Egypt ETA & Timezone Discipline (`#sales_invoicing`)**:
  - `sales_invoices` and `eta_pdf_archives` are strictly server-owned via regional `me-central1` callables (`salesCommitInvoiceDocument`, `salesVoidInvoiceDocument`, ETA sync/archive callables). Never mix Tax (`Tawoos`/`PL`) and `DeliveryNote` serial sequences.
  - Enforce `Africa/Cairo` timezone (`dateUtils.js`) across all invoice dates, ETA timestamps, and `dateTimeIssued` fields; use System Configuration's **ETA Product Unit Mapping** modal (`EtaUnitMappingModal`) to map product/packing units to official ETA codes (`CT`, `PK`, `SH`, `IVL`, `RUN`), strip banned default packing labels, enforce ETA Cash Sales Cap (`etaCashSalesCapEgp`, default `25,000 EGP`), and sign via the Windows USB e-Token bridge (`digestedData` OID `1.2.840.113549.1.7.5` + full `ESSCertIDv2` `IssuerSerial` matching company certificate).
- **Client Contracts, Invoice Discounts & Commercial Deductions (`#client_contracts`)**:
  - Rebate contract rules (`M$/M%/M%-CS/Q$/Q%/A$/A%`) calculate strictly VAT-excluded (`clientContractsEngine.js`), standalone period invoice discounts live on tab 2, and deduction claims sync with `dues_tracking` Client Receivables (`ClientReceivablesSubTab`) and multi-invoice cash receipts, with scoped 3-dots Audit Trail access (`ContractAuditModal`).
- **Sales Financial Integrity, Customer Advances (`2020205`) & Partner Scopes**:
  - Maintain strict Dual-Ledger classification (`isTaxOfficial: true` for Tax Invoices, `false` for Delivery Notes), suppress/reverse Delivery Note GL automatically upon Internal Tax Transformation, keep `paymentStatus` / `paidAmount` independent from `fulfillmentStatus`, and route unallocated customer prepayments through Customer Advances Liability (`2020205`).
  - Client pickers in Cash/Bank Vouchers and Partner Statements must list Main Client Trade Names cleanly with optional Branch invoice filtering.
- **Pre-Transit Dispatch + Invoice Fulfillment Gate**:
  - Outbound `supply` orders cannot advance past `prepare` without **both** a confirmed `truck_dispatches` document and all required committed `sales_invoices` (`evaluateOrderAdvanceGate`). General Admin bypass requires an explicit written audit reason logged to `order.auditTrail`.
- **Pallet-Tracked Perpetual Inventory (`1020201 → 1020202 → 1020203`) & Dispatch Exceptions (`3010101`)**:
  - Warehouse Dispatch (`TruckDispatchModal`) defaults strictly to **manual** pallet picking matching 100% of dispatched cartons unless a General Admin explicitly approves **(a) Pallet-Picking Bypass** (costed via all-stock weighted average `computeAllExistingStockWeightedCost` and flagged `needsPalletizing` for later pallet assignment) or **(b) Temporary Save on Insufficient Stock** (flagged `pendingStockDeduction` for automatic FIFO deduction upon inward stock). Approval prompts must clearly distinguish which exception is being approved.
  - Warehouse Returns allocate back to an existing pallet or create `RET-PAL-*` (`status: 'return_accepted'`, excluded from `producedIn` in `fgStockEngine.js` to avoid double-counting).
  - Sales invoice `totalQty` (`qty + bonus`) is already in **cartons (large units)** — never divide by `packagingRatio` during COGS computation. All `db.runTransaction` Cloud Functions must execute every `tx.get(...)` strictly in the READ PHASE before any `tx.set` / `tx.update`.
- **Real-Time Authenticated Presence (`user_presence/{uid}`)**:
  - User online/away status (`TopNavbar.jsx`) must reflect live Firebase Auth presence only; never seed fake or static teammate status arrays.
- **Cross-App Collaborative Comments & Task Assignment (Reusable Row-Level Architecture v3)**:
  - **Reusable Component Integration**: Any new or existing module/tab must integrate commenting exclusively via the reusable `<RecordCommentAction>` component and `useRecordComments` hook (`src/components/comments/RecordCommentAction.jsx`), never via manual inline comment buttons.
  - **Row/Record-Level Scope**: Comments operate strictly at the record/row level (`fieldKey: null`, `targetType: 'row'`). Modals are strictly excluded from the comment system.
  - **Conditional 3-Dots Grouping & Unread-Only Counter**:
    - If a record/row has **no comments** (`totalCount === 0`), the comment action must be grouped inside the 3-vertical-dots (`⋮`) overflow menu alongside secondary row actions.
    - Once a record has comments (`totalCount > 0`), the comment button renders inline on the row. Its counter badge displays **strictly the count of unread messages** (`unreadCount`) for the current user and disappears immediately once all messages are read.
    - The right-click context menu (`CommentContextMenu.jsx`) comment action dynamically inherits the icon and color state of that target record/row.
  - **Read Detection & Smart Auto-Scroll**: Accessing a comment thread accurately detects unread messages, marks them as read (`readBy` per message) for the current user, and automatically scrolls down to the **first unread message** (or to the **last message** if all messages are already read).
  - **Inline `@FullName` Chips & Per-Message Task Resolution (`تم إنجاز المهمة`)**:
    - Assigning a task to a user via the `User+` button or typing `@` inserts a `@FullName` chip (full user name, not just first name) directly into the message text so multiple tasks within one thread clearly show which message each user is assigned to.
    - Tasks are resolved at the **individual message level** (not whole-thread level) via the **"تم إنجاز المهمة"** button on the specific message card, bidirectionally synced with `user_actions_queue` in the Header Alert Center.
  - **Strict Target Audience & Sidebar Privacy Isolation**:
    - Default target audience on thread open includes all users who have access to the target record/tab (`isUserAuthorizedForTab`).
    - Users who do not have access to the target tab or who are unselected from `targetAudienceIds` must **never** receive alerts/notifications and must **not** see those comments in the **"مركز المحادثات والمهام"** (`GlobalCommentsDrawer`) sidebar.
  - **Audit Immutability**: Individual comments are strictly immutable once posted (no edit/delete of individual messages). Entire thread deletion is restricted to the thread author or General Admin only.
  - **Bilingual Interface**: Full Arabic and English localization with automatic text direction (`dir="auto"`).
- **Strict Sequential ID Generation & Create Collision Guards (`src/utils/sequentialId.js`)**:
  - **Zero Random or Length-Based IDs**: Never generate Firestore document IDs or business codes using `Date.now()`, `Math.random()`, `slice(-4)`, or `array.length + 1`. Always derive sequential IDs from the highest existing numeric suffix (`getNextSequentialNumber` / `getNextSequentialId`).
  - **Item Master Code Suffix Truth**: `ItemMaster.jsx` `getNextNumber(catId)` must inspect **both** `item.serialNum` and the numeric suffix of `item.code`/doc ID (bounded by category `base`), never falling back to a hardcoded constant such as `101`.
  - **Mandatory Create Collision Guard**: Whenever creating a new record (or renaming on category change) with `setDoc(..., { merge: true })` or `batch.set(..., { merge: true })`, always call `assertDocDoesNotExist(db, collectionName, targetId)` first so silent overwrites of existing documents are impossible.
- **Global Input & Media UX Standards**:
  - **Arabic-Indic Numeral Normalization (`src/utils/numeralNormalizer.js`)**: Globally auto-converts Arabic-Indic (`٠-٩`) and Persian (`۰-۹`) numerals to Western digits (`0-9`), `٫` → `.`, and strips `٬` across text/number inputs.
  - **Unified 3-Dots Row Action Menu (`RowActionMenu.jsx`)**: Table row actions collapse inside a viewport-aware portal `⋮` menu (`text-[13px] font-semibold`, tinted icons, neutral dark labels), with only active comment badges (`RowCommentButton`) rendered outside.
  - **Split Upload + Mobile QR Pill (`SplitUploadQrButton.jsx` & `MobileUploadCaptureScreen.jsx`)**: Attachment upload buttons use the 2/3 direct upload (with `<PeacockLoader size="xxs" inline />`) | 1/3 QR deep-link popover (`#mobile_upload?sessionId=<id>` backed by `mobile_upload_sessions`).
  - **Silent Image & PDF Compression (`fileToDataUrl` in `src/firebase.js`)**: All uploaded images and oversized PDFs (>800 KB) are silently compressed client-side with clear `try/catch` + `showAlert` error surfacing on callers.

---

## 3. UI/UX Global Standards
- **Responsive Navigation Shell & Global Module Ordering (`TopNavbar.jsx`, `LandingPage.jsx`, `tabAppearanceConfig.js`)**:
  - Header consists of Row 1 (Logo / compact icon mark on mobile, desktop sidebar toggle, Actions, Notifications, Comments/Tasks, Active Teammates, desktop-only Persona Switcher, and Logout at the outer edge) + Row 2 (compact concise Module Chips bar without Home chip, tab counters, or chevrons) + conditional Row 3 (expandable tabs strip for the clicked module), dynamically publishing `--erp-header-height` via `ResizeObserver` so `<aside>` and mobile popovers clear `<header>`. Keep `<main>` `overflow-x-clip` and Home utility header in normal flow.
  - General Admins reorder modules on the Home page (synced globally to `system_config/tab_appearance.moduleOrder` across Home, Top Module Bar, and Admin Control Panel).
- **Zero Component Header Duplication (Page Header Banner SSOT)**:
  `App.jsx` automatically and globally renders `<TabPageHeaderBanner />` at the top of every tab view (displaying the tab's icon, module badge, `#tabId`, tab title, scoped permissions trigger, and appearance customizer). Individual tab components (`src/components/*Master.jsx`, etc.) must **NEVER** render an internal top title banner or container displaying the tab's name, icon, or description. All tab-level action buttons (such as "Add New", "Export", "Import CSV", filters, or switches) must reside cleanly in the search/filter action ribbon below the global header banner. Never stack a second header container inside a tab.
- **Dropdowns**: Any selector for GL accounts, cost centers, or partners must use `SearchableSelect`.
- **Truck Identity Display Standard (`TruckNameBadge.jsx` & `resolveVehicleDisplayName`)**: Across all operational UI cards, tables, dropdowns, and modals (outside Fleet Master `VehiclesMaster.jsx` and printable gate documents), always display trucks strictly by their resolved name (`vehicleModel || name || code`), keeping `plateNumber` limited to hover metadata (`title` / tooltip) and an adjacent icon-only `<CopyButton />`.
- **App-Wide Client & Branch Profile & Scoped Order Duplication (`ClientProfileModal.jsx`)**: Clicking any client or branch chip opens the standardized `<ClientProfileModal />` pre-focused on that branch's contact/schedule, commercial overview, and past SKU/packing/VAT history (respecting `canViewCreditLimit`, `canViewTaxCard`, `canViewPricing`). Duplicating a past order inside `SalesOrderEditorModal` must copy strictly products (with packaging options), `qty`, `bonus`, and `vatMode` while dynamically recalculating current catalog pricing and promotional discounts for the active Invoice Date.
- **Popovers & Stacked Modals**: Action menus (`⋮`) inside scrollable tables must render viewport-aware (`position: fixed` top-layer portal) so options never clip at container edges. Nested modals over editors (e.g., `ClientProfileModal` inside `SalesOrderEditorModal`) must pass explicit higher `zIndexClass` (`z-[80]` / `z-[90]`).
- **Text Accommodation**: Description and notes fields must allow long text without clipping or truncation.
- **Native Routing & Refresh Standard**: The browser URL hash must always dynamically reflect the active tab, module, and sub-tab (`#tab?subTab=...&module=...`). On tab changes, previous parameters must be cleanly discarded. Native browser reload (F5 / Cmd+R) and mobile pull-to-refresh reliably restore the exact active screen and sub-route. Redundant in-app refresh buttons in the navbar or page header banners are deprecated to keep the UI clean.
- **Print Optimization & Concise Generated Documents Standard (Mandatory Across All Printable/Generated Documents)**:
  - All modal/tab print actions must use dedicated print slips optimized for A4 (or thermal label specifications), completely isolating print content from navigation sidebars and page backgrounds.
  - **Zero Verbose Prose**: Never include explanatory sentences, helper instructions, or parenthetical descriptions (e.g., `"امسح للانتقال..."`, `"يُملأ يدوياً..."`, `"مرتبة حسب..."`).
  - **1-Word Labels & 1-Word QR Captions**: Use crisp 1-word Arabic labels (`تاريخ:`, `شاحنة:`, `سائق:`, `منطقة:`, `هاتف:`, `عنوان:`, `مسؤول:`, `عمل:`, `إجازة:`, `ملاحظة:`) and 1-word QR captions (`للنظام`, `المسار`, `الموقع`, `الأحدث`).
  - **Smart Conditional Pruning**: Omit empty sections, empty metadata fields, and placeholder `"لا يوجد"` / `"غير مسجل"` boxes completely. Keep core financial/operational summary rows consistent and 1-word labeled.
  - **1-Line Status / Legacy Strips**: Status, Draft, Cancelled, or Legacy notices must fit on a single compact strip with no duplicated sentences.
  - **Readable Typography & `0.78` Floor**: Provide generous whitespace and `10.5px–11px` readable typography; auto-fit scaling must stop at `0.78` and allow clean multi-page flow (`break-inside: avoid`, repeating `thead`) rather than crushing fonts or clipping overflow.
  - **Light-Fill / Dark-Ink Print Palette**: Never fill printed fields, cells, badges, pills, or total rows with dark backgrounds and white text. Always use light/white/soft-tint backgrounds (`#ffffff`, `#f8fafc`, `#f1f5f9`, `#e2e8f0`) with dark high-contrast text (`#0f172a`) and crisp borders for emphasis.

---

## 4. Code Quality, Verification & Deployment
- **Static Diagnostic Scan**: Audit imports and identifiers across modified files to guarantee zero `ReferenceError` or missing icon/function imports.
- **Build Verification**: Run `npm run build` to verify clean bundling.
- **Live Deployment & Git Sync**: Always deploy validated updates to Firebase Hosting (`firebase deploy --only hosting`) and commit/push changes cleanly, reporting the live URL and commit hash.

---

## 5. Blueprint & Architecture Maintenance
- Whenever new modules, tabs, permissions, or ledger mechanics are added:
  1. Register them in `src/config/appArchitecture.js`.
  2. Document the logic and data flows in `docs/ProjectBlueprint.md`.