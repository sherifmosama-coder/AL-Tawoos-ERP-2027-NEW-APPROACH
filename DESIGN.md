---
name: Al Tawoos ERP
description: Bilingual Arabic/English manufacturing, distribution, and treasury ERP built on a crisp royal-blue operational canvas.
colors:
  tawoos-royal: "#014EA8"
  tawoos-royal-hover: "#013f8a"
  tawoos-royal-deep: "#023471"
  tawoos-navy: "#082c5c"
  tawoos-navy-ink: "#051c3d"
  tawoos-brand: "#0D6CBA"
  tawoos-sky: "#38BDF8"
  tawoos-ice: "#eef5fd"
  tawoos-tint: "#d9e8fa"
  tawoos-border: "#b8d4f5"
  canvas: "#f8fafc"
  surface: "#ffffff"
  surface-subtle: "#f1f5f9"
  border-default: "#e2e8f0"
  text-primary: "#0f172a"
  text-body: "#1e293b"
  text-muted: "#64748b"
  status-success: "#059669"
  status-warning: "#d97706"
  status-danger: "#e11d48"
  status-draft: "#7c3aed"
typography:
  headline:
    fontFamily: "Cairo, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 900
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Cairo, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 800
    lineHeight: 1.35
  body:
    fontFamily: "Cairo, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.45
  label:
    fontFamily: "Cairo, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 700
    lineHeight: 1.3
  chip:
    fontFamily: "Cairo, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 800
    lineHeight: 1.25
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.35
rounded:
  md: "8px"
  lg: "12px"
  xl: "16px"
  2xl: "24px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.tawoos-royal}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.tawoos-royal-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.text-body}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
  module-chip-active:
    backgroundColor: "{colors.tawoos-royal}"
    textColor: "{colors.surface}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  folder-tab-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.tawoos-royal}"
    rounded: "{rounded.xl}"
    padding: "12px 20px"
  card-workspace:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: "24px"
---

# Design System: Al Tawoos ERP

## Overview
**Creative North Star: "The Royal Ledger"**

Al Tawoos ERP is an operational workspace designed for calm precision, high scanability, and instant bilingual clarity across Arabic (`RTL`) and English (`LTR`). Every screen anchors on a bright, airy slate canvas (`#f8fafc`) framed by crisp white working surfaces (`#ffffff`) and unified by Al Tawoos Royal Blue (`#014EA8`).

Visual restraint matters more than decoration: chrome stays light and structural, color carries operational meaning (status chips, direction arrows, active folder tabs, primary actions), and dense data stays organized inside compact single-line chips, collapsible filter bars, and layered folder tabs rather than nested boxes or narrative clutter.

**Key Characteristics:**
- Royal Tawoos Blue (`#014EA8` / `#0D6CBA`) as the sole primary brand accent across navigation, active tabs, and primary actions.
- Uniform `Cairo` typography across Arabic and English UI for harmonious bilingual alignment.
- Seamless **Folder Tab** hierarchy (`FolderTabs`) where active tabs merge physically into the white workspace panel below.
- Logical CSS properties (`start`/`end`, `ps`/`pe`, `ms`/`me`) for zero-effort RTL/LTR mirroring.
- Semantic pastel status pills and tinted faded gradients for financial/order states instead of heavy filled blocks.

## Colors
Cool slate neutrals anchor the operational workspace while Al Tawoos Royal Blue leads navigation and semantic hues strictly encode business status.

### Primary
- **Tawoos Royal Blue** (`#014EA8`, `--color-brand-600`): Active module chips, primary CTAs, brand loader (`variant="royal"`), active sidebar states.
- **Tawoos Royal Hover** (`#013f8a`, `--color-brand-700`): Hover/pressed state for primary buttons.
- **Tawoos Brand Blue** (`#0D6CBA`): Secondary brand fill in `PeacockLoader` (`variant="brand"`) and graphic accents.
- **Tawoos Sky Highlight** (`#38BDF8`): Specular sheen gradient stop in `PeacockLoader` and boot progress glide bar.
- **Tawoos Ice / Tint** (`#eef5fd` / `#d9e8fa` / `#b8d4f5`): Active chip washes, focus surfaces, subtle brand borders.

### Neutral
- **Workspace Canvas** (`#f8fafc`): Main app background beneath workspace cards and static boot skeleton.
- **Pure Surface** (`#ffffff`): Cards, modals, TopNavbar, sidebar, active folder tabs.
- **Subtle Surface** (`#f1f5f9`): Secondary buttons, inactive nested tabs, table header bars, utility icon pills.
- **Default Border** (`#e2e8f0`): Structural card, table, and header hairline dividers.
- **Ink Primary / Body / Muted** (`#0f172a` / `#1e293b` / `#64748b`): Headings, body/table data, secondary metadata.

### Status Accents (Semantic Only)
- **Emerald Success** (`#059669`): Completed/Done/Delivered/Confirmed states and incoming arrows.
- **Amber Warning** (`#d97706`): Pending, Not Yet, Inactive Branch indicators, and review alerts.
- **Rose Danger** (`#e11d48`): Rejected, Canceled, errors, overdue/shortfall alerts, and sign-out hover.
- **Purple Draft** (`#7c3aed`): Draft / unfinalized treasury records awaiting review.

### Named Rules
**The Brand Blue Rule.** Never revert primary navigation tabs, module pills, or main action buttons back to emerald green — emerald is reserved strictly for positive financial/fulfillment statuses.

**The Quiet Surface Rule.** Status colors live in soft pastel pills (`-50` bg, `-200/-300` border, `-700/-900` ink) or subtle row gradients — never loud saturated card fills.

## Typography
**Display / Body / UI Font:** `Cairo, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` (enforced globally via `src/index.css` for crisp Arabic & Latin rendering).
**Numeric / Serial / Code Font:** `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` for record IDs, dates, invoice serials, booking refs, and aligned currency amounts.

### Hierarchy
- **Headline** (`900`, `1.125rem–1.25rem`, `line-height: 1.25`): Page titles and modal headers.
- **Title** (`800`, `0.875rem`, `line-height: 1.35`): Section headings, table primary entity names, and active tab labels.
- **Body** (`600–700`, `0.75rem–0.875rem`, `line-height: 1.45`): Table rows, form fields, and operational descriptions.
- **Label** (`700–800`, `0.6875rem` / `11px`, `line-height: 1.3`): Column headers (uppercase in LTR), form labels, and secondary metadata tags.
- **Chip** (`800`, `0.625rem` / `10px`, `line-height: 1.25`): Compact status badges, workflow pills, count tags, and dense ERP table metadata chips.

## Layout
- **2-Row Sticky Top Header (`TopNavbar.jsx`)**:
  - Row 1: Brand logo (`getCompanyLogoSrc(isAr)` / `/favicon.svg` on mobile) + right-side utility icons (Actions Required, Notifications, Comments, Presence Pill, Language toggle, Sign Out).
  - Row 2: Compact scrollable/wrapping horizontal module chip strip (`Sales`, `Production`, `Finance`, `Purchases`, `HR`, `Master Data`).
- **Adaptive Sidebar (`App.jsx`)**: Sticky desktop rail (`md:w-18` collapsed / `md:w-72` expanded) and off-canvas mobile drawer.
- **Main Workspace**: `flex-1 p-2.5 sm:p-4 md:p-8` containing a primary `bg-white rounded-2xl border border-slate-200 p-3 sm:p-5 md:p-6` surface card.
- **Breakpoints**: Standard Tailwind (`sm: 640px`, `md: 768px`, `lg: 1024px`, `xl: 1280px`).
- **Filter Pattern**: Collapsible filter bars toggled by a single consistent `FilterToggleButton` icon, keeping tables high above the fold by default.

## Elevation & Depth
Flat tonal layering with crisp 1px borders (`#e2e8f0`) and restrained ambient shadows for floating layers only.

**Shadow Vocabulary:**
- **Surface Rest (`shadow-xs`)**: `0 1px 2px rgba(15, 23, 42, 0.05)` — TopNavbar, workspace cards, sidebar.
- **Active Tab Lip**: `0 -2px 10px rgba(15, 23, 42, 0.04)` — active `FolderTabs` lip rising above inactive recessed tabs.
- **Frosted Boot Stage**: `0 24px 64px -16px rgba(1, 78, 168, 0.18)` — centered `PeacockLoader` glass card over the static Option C shell skeleton.
- **Modal / Popover (`shadow-2xl`)**: High-elevation menus, tooltips, and dialogs.

## Shapes
- **Workspace Cards & Modals**: `rounded-2xl` (`16px`) / `rounded-3xl` (`24px` for prominent auth & splash cards).
- **Controls, Inputs & Utility Icon Buttons**: `rounded-xl` (`12px`) / `rounded-lg` (`8px` for compact table badges/buttons).
- **Module Chips & Status Badges**: `rounded-full` (`9999px`).
- **Folder Tabs**: Top-rounded (`rounded-t-2xl` for `md`, `rounded-t-xl` for `sm`) with `border-b-0` and a white seam mask (`after:bg-white`) merging directly into the panel below.

## Components
- **Folder Tabs (`src/components/FolderTabs.jsx`)**: Standardized workspace subtab (`size="md"`) and sub-subtab (`size="sm"`) bar. Active tab sits forward (`z-20`, `-mb-px`, white bg, royal-blue text); inactive tabs sit recessed (`z-0`, `translate-y-[1px]`, slate-100/200 bg).
- **Peacock Loader (`src/components/PeacockLoader.jsx`)**: Signature 5-piece assembling peacock fan animation supporting `xxs`–`xl` sizes, `inline`, `variant="royal" | "brand" | "emerald" | "white"`, and `fullScreen bootSkeleton` (Option C static app-shell skeleton) for startup refresh.
- **Module Chips (`TopNavbar.jsx`)**: Pill buttons (`min-h-[32px]`, `min-h-[38px]` on coarse pointers) showing icon + concise label; active uses `bg-brand-600 text-white`.
- **Workflow & Status Chips (`OrderWorkflowChips.jsx`, Bank/Order tables)**: Compact `rounded-full` pills pairing a `lucide-react` icon (`Globe`, `CalendarCheck`, `Clock`, etc.) with monospace short values (`not yet`, `Booking # 4829`, `2:30 PM`), optional dashed border for pending states.
- **Filter Toggle (`FilterToggleButton.jsx`)**: Consistent single icon button with active filter count badge expanding/collapsing inline filter drawers.
- **Dialogs & Notifications (`NotificationContext.jsx`)**: Custom themed modals for alerts, confirms, and prompts — zero native browser dialogs.
- **Numeric Inputs**: Empty initial/zero state (`value=""`) paired with a muted virtual `placeholder="0"` (never pre-filling a literal editable `0` that blocks fast data entry), coercing empty input safely to `0` in calculations and payloads.

## Do's and Don'ts

### Do:
- **Do** use `brand-600` (`#014EA8`) for primary actions, active module pills, and primary focus rings.
- **Do** use logical spacing/positioning (`start`/`end`, `ps-`/`pe-`, `ms-`/`me-`) so Arabic RTL and English LTR mirror cleanly.
- **Do** use `PeacockLoader` for all loading spinners and `NotificationContext` for all alerts/confirms/prompts.
- **Do** use `FolderTabs` for multi-level subtabs and pair them with deep URL hash parameters (`subTab` / `subSubTab`).
- **Do** wrap table cell content cleanly (`break-words whitespace-normal min-w-0`) on resizable/fixed-layout tables so pills never bleed into adjacent columns.
- **Do** use `placeholder="0"` (with empty `value=""` for unset/zero) on numeric input fields instead of pre-filling a literal `0`, coercing empty values to `0` during calculations/submission.
- **Do** switch printout company logos dynamically with `getCompanyLogoSrc(isAr)`.

### Don't:
- **Don't** use emerald green for navigation bars, tabs, or primary action buttons.
- **Don't** use `window.alert`, `window.confirm`, or `window.prompt`.
- **Don't** use `<Loader2>` or plain text-only loading placeholders instead of `<PeacockLoader />`.
- **Don't** close input-heavy modals on accidental `Escape` presses.
- **Don't** pre-fill numeric input fields with a literal editable `0` value that forces users to delete or overwrite it before entering a number.
- **Don't** surround initial app refresh with a flat dark grey dimmed modal overlay — keep the Option C static app-shell skeleton + frosted `PeacockLoader` stage.
