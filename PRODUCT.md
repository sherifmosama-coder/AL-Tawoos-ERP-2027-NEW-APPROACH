# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Internal Al Tawoos ERP operations & management staff** working across desktop workstations and mobile phones on the shop floor / in the field:
  - **General Administrators & Executives**: oversee KPIs, financial statements, approvals, RBAC tab/action permissions, and system configuration.
  - **Finance & Treasury Staff**: manage Bank Accounts & Cheques, Cash Safes & Vaults, Dues & Installments Tracking, Partner Statements, Chart of Accounts & GL, and Financial Statements.
  - **Sales & Dispatch Teams**: manage Clients & Branches, Price Lists, Client Contracts, Sales Orders (including online booking portals & delivery slot confirmations), Loading Plans, Truck Dispatch & Receiving, and Sales Invoicing / ETA alignment.
  - **Production, Inventory & Purchasing Teams**: handle Raw Materials, POs, GRNs, Stock Transfers, Stock Balances/Counts, BOMs/Formulas, Work Orders, and Finished Goods Inward/Outward.

## Product Purpose

Al Tawoos ERP centralizes manufacturing, inventory, sales/distribution, treasury, and double-entry accounting into a single real-time cloud web application. Success means every operational event (raw receipt, production pallet, truck dispatch, invoice, cheque, cash voucher, or dues allocation) flows accurately through one shared Single Source of Truth (SSOT) with full bilingual usability, audit trails, and role-based access control.

## Positioning

Purpose-built around Al Tawoos's real operating workflows rather than generic off-the-shelf ERP forms:
- Tight bilingual **Arabic (RTL) / English (LTR)** parity across UI, forms, tables, and printable vouchers/cheques (with Arabic and English company logos).
- **Transaction Ledger as SSOT** across treasury & accounting (bank transactions, cheques, loans, overdrafts, funds, and dues tracking tied directly to GL entries and partner sub-ledgers).
- **Desktop-to-mobile QR deep-linking** (`mobile-phone-deep-link`) so staff can jump straight from a desktop voucher/stocktake modal to live phone camera capture or field verification with real-time Firestore sync.

## Operating Context

- **Languages**: Arabic (`ar`, default RTL) and English (`en`, LTR) using `i18next` and Cairo typography.
- **Environments**: Desktop offices (multi-column tables, printable A4 2-up slips, physical cheque printing), warehouse/factory floor (tablets & phones via QR deep-links), and remote browser sessions.
- **Core Tech Context**: React 19 + Vite + Tailwind CSS v4 + Firebase (Auth, Firestore real-time `onSnapshot`, Cloud Functions, Hosting) + `lucide-react` icons.
- **Print & Field Artifacts**: Cheque printouts (RTL Bank templates), 2-up supplier payment & cash-out voucher slips with optional cheque/ID photos, Goods Receipts, Stock Transfers, Invoices, and Trial Balance / Financial Statements.

## Capabilities and Constraints

- **Granular 3-layer RBAC**: Tab and feature-level permissions configured in `src/config/appArchitecture.js` with department/user overrides.
- **No native browser dialogs**: All alerts, confirmations, and prompts must use `NotificationContext` (`showAlert`, `showConfirm`, `showPrompt`).
- **Unified loading language**: All loading states use `PeacockLoader` (5-piece assembling fan animation); initial app refresh uses the Option C static app-shell skeleton beneath a frosted royal-blue `PeacockLoader` card (`index.html`, `App.jsx`, `PeacockLoader.jsx`).
- **Standardized navigation chrome**: Folder-style tabs (`FolderTabs`) with deep URL hash routing (`subTab` / `subSubTab`) across core modules, and collapsible filter bars controlled by a consistent `FilterToggleButton` icon.
- **Data-safety & modal constraints**: Input modals must not accidentally close on Escape key; irreversible operations require explicit confirmation.
- **Numeric input UX standard**: Numeric inputs must never pre-fill a literal editable `0` value that forces users to delete or select-and-replace before typing; use an empty value (`''`) with a virtual `placeholder="0"` (and default/coerce empty to `0` on submit/calculation where needed).
- **Undecided / evolving** `[inferred]`: HR module (`status: 'upcoming'`) is stubbed and not yet implemented.

## Brand Commitments

- **Brand Name**: Al Tawoos ERP | الطاووس
- **Primary Identity Color**: Royal Tawoos Blue (`#014EA8` / `#0D6CBA`), replacing legacy emerald primary chrome across navigation, tabs, and main CTAs.
- **Logos**:
  - Arabic logo: `/logo.svg` (and `/logo-inverted.svg` fallback)
  - English logo: `/logo-en.png` (switched automatically via `getCompanyLogoSrc(isAr)`)
  - Compact mark / favicon: `/favicon.svg`
- **Signature Mark**: The geometric peacock fan emblem used in `PeacockLoader` and subtle `AuthPortalBackdrop` architectural linework.
- **Typography**: `Cairo` across Arabic and English UI for uniform bilingual metrics and readability.

## Evidence on Hand

- Source architecture & brand tokens: `src/index.css`, `src/config/appArchitecture.js`, `src/App.jsx`, `src/components/TopNavbar.jsx`, `src/components/FolderTabs.jsx`, `src/components/PeacockLoader.jsx`, `src/components/AuthPortalBackdrop.jsx`, `src/utils/brandLogos.js`.
- Product & technical blueprint: `docs/ProjectBlueprint.md`.
- Brand assets: `public/logo.svg`, `public/logo-en.png`, `public/logo-inverted.svg`, `public/favicon.svg`.
- Automated checks: `npm test` (`tests/*.test.mjs`, 108 unit/wiring tests), `npm run lint` (`tsc --noEmit`), and `npx vite build`.

## Product Principles

1. **Single Source of Truth first**: Operational forms feed the central ledger and balances directly — never maintain shadow spreadsheets or disconnected totals.
2. **Operate with clarity and speed**: Favor scannable tables, compact status chips, collapsible filters, and progressive disclosure over dense narration.
3. **Bilingual by construction**: Every label, direction (`rtl`/`ltr`), logo, number/time format, and printout must feel native in both Arabic and English.
4. **Prevent mistakes before they post**: Surface live validation, explicit status gates (`Draft` → `Not Yet` / `Expected` → `Done`), audit trails, and non-destructive confirmations.
5. **Continuous, calm experience**: Seamless shell transitions (static boot skeleton → live workspace), custom branded dialogs, and consistent `PeacockLoader` feedback.

## Accessibility & Inclusion

- High-contrast text on light surfaces (`slate-800` / `slate-900` on `white` / `slate-50`).
- Clear `role="tablist"`, `aria-selected`, `aria-label`, and `prefers-reduced-motion` handling (supported in `PeacockLoader`).
- Full RTL/LTR mirroring via logical Tailwind utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`, `rtl:rotate-180`).
- Touch-friendly minimum hit targets (`min-h-[38px]` on mobile/coarse pointers in `TopNavbar`).
