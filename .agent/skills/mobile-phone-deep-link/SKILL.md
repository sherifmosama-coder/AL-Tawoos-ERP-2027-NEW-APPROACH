---
name: mobile-phone-deep-link
description: >-
  Reusable Al Tawoos ERP architecture pattern for generating scannable QR deep-links
  on desktop workflows so a user's mobile phone opens the exact target document/modal
  immediately for live camera capture or field verification, syncing changes back to
  the desktop screen automatically via Firestore onSnapshot.
---

# Mobile-Phone Deep-Link Pattern (`mobile-phone-deep-link`)

Use this pattern whenever a desktop ERP screen (receipt printouts, GRN receiving, QC/faulty stock photos, delivery PODs, HR documents) benefits from seamlessly handing off camera capture or inspection to the user's phone browser without manual navigation.

## 1. Core Architecture Components

1. **URL Hash Routing Whitelist ([urlRouting.js](file:///Users/sherif/.gemini/antigravity/worktrees/tawoos-erp/fresh_start_remaining_tasks/src/utils/urlRouting.js))**
   - Register the feature's hash parameters in `TAB_ALLOWED_PARAMS[tabId]` (for example `recordId`, `printVoucher`, `printSrc`, `subTab`).
   - Any canonical URL update in `syncTabHashParams` preserves whitelisted params for that tab while keeping hashes clean across unrelated tabs.

2. **Root Router Dispatch + Pre-Mount Fallback ([App.jsx](file:///Users/sherif/.gemini/antigravity/worktrees/tawoos-erp/fresh_start_remaining_tasks/src/App.jsx))**
   - In `handleHashRouting`, parse target params via `getParam(...)`, switch `activeModule` and `activeTab`, set a `window.__appFocus*` handoff variable synchronously, and dispatch a delayed `CustomEvent` (`app_focus_*`) for already-mounted views.

3. **Cold-Boot + Live Listener Mount Consumption (Target Workspace Component)**
   - **Critical React Rule:** Always declare deep-link `useState(...)` hooks **above** all `useEffect` hooks that reference them (avoids Temporal Dead Zone errors in minified production builds).
   - Initialize state lazily from BOTH `window.__appFocus*` (consuming and deleting the flag immediately) AND `getScopedHashParams([tabId])` so cold mobile loads after Firebase Auth resolves still capture the target ID even if the `CustomEvent` fired before the tab mounted.
   - Strip transient action parameters (like `printVoucher`, `printSrc`) via `syncTabHashParams(..., params => params.delete(...))` when closing the modal so browser refreshes do not re-open old dialogs unexpectedly.

4. **Reusable QR Trigger UI ([MobileDeepLinkQrButton.jsx](file:///Users/sherif/.gemini/antigravity/worktrees/tawoos-erp/fresh_start_remaining_tasks/src/components/MobileDeepLinkQrButton.jsx))**
   - Render `<MobileDeepLinkQrButton targetUrl={...} isAr={...} />` in the desktop toolbar/configurator to show a scannable QR code + bilingual instruction + copy-link button.

5. **Live Desktop Sync via Firestore `onSnapshot` + Server Persistence**
   - Subscribe to the target Firestore document(s) inside the open desktop modal via `onSnapshot(doc(db, collectionName, docId), ...)` instead of one-shot `getDoc`.
   - When the mobile phone submits via an authenticated `httpsCallable` Cloud Function (e.g., `financeAttachChequeCopy` accepting `targetCollection`, `targetDocId`, `mediaKind`), desktop previews update in real time without page refresh.
