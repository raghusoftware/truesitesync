/**
 * mobileShell.js — Native-app shell for the Android (Capacitor) build and the
 * mobile web/PWA experience. Adds:
 *   1. Hardware/back-gesture handling (Capacitor App plugin + browser popstate)
 *   2. A bottom navigation bar (mobile only)
 *   3. Safe-area (notch / status bar / gesture bar) handling
 *   4. Back-aware modal & drawer dismissal
 *
 * Desktop/web ≥769px is unaffected — the bottom bar hides via CSS and the back
 * handler is a no-op there (no hardware back button).
 */

const MOBILE_BP = 768;

function isMobileViewport() {
  return window.innerWidth <= MOBILE_BP || isNativeApp();
}
function isNativeApp() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

/* ─────────────────── Back HIERARCHY (not flat history) ───────────────────
 * Back should walk the menu tree — a leaf view goes up to its hub/section, a
 * hub goes to Home — instead of replaying whatever screens were opened recently.
 * Every view maps to its parent; anything unlisted falls back to Home.
 */
const HOME_VIEW = 'projectsHome';

const _childrenOf = {
  // Home's direct children (hubs + top-level views)
  [HOME_VIEW]: ['projectDashboard', 'workspaceView', 'masterView'],
  // Workspace tab
  workspaceView: [
    'analyticsView', 'reportsView', 'paymentsHubView', 'salesHubView', 'purchaseHubView', 'financeHubView',
    'creditBookView', 'calcView',
  ],
  // Master tab
  masterView: ['profileView', 'systemHubView', 'superAdminView'],
  // Inside an open project
  projectDashboard: [
    'planningView', 'microPlanView', 'execEngineView', 'scheduleBuilderView', 'executionView',
    'issuesView', 'chatView', 'labourView', 'equipmentView', 'assetsView', 'inventoryView',
    'recipeView', 'measurementListView', 'abstractsView', 'pettyCashView', 'documentsView',
    'clientDashboardView', 'savedSheets', 'billingView',
  ],
  measurementListView: ['entrySheet'],
  // Sales
  salesHubView: [
    'salesLedgerView', 'saleOrderView', 'proformaInvoiceView', 'deliveryChallanView',
    'estimatesView', 'estimationView', 'paymentInView', 'saleReturnView', 'otherIncomeView',
    'saleFixedAssetsView',
  ],
  // Purchase
  purchaseHubView: [
    'purchaseBillsView', 'purchaseOrderView', 'paymentOutView', 'purchaseReturnView',
    'expensesView', 'purchaseAssetsView', 'vendorView',
  ],
  // Finance
  financeHubView: ['partiesLedgerView', 'accountsManagerView', 'cashFlowView', 'costProfitView', 'acctDeskView'],
  // (Workspace / Master tiles that open a leaf directly come back to their tab — see parentOf)
  // System / masters
  systemHubView: ['itemsMasterView', 'masterData', 'planBillingView', 'settingsView', 'recycleBinView'],
};

// Invert the children map into a view → parent lookup (built once).
const VIEW_PARENT = (() => {
  const m = {};
  for (const parent in _childrenOf) for (const child of _childrenOf[parent]) m[child] = parent;
  return m;
})();

/** The logical parent of a view for Back, or null at the root. */
// Leaves opened straight from a Workspace / Master tile (not via a hub) go back
// to that tab instead of the hub they nominally sit under.
let _tabOrigin = null; // { view, tab }
// Screens reachable from several menus remember which menu opened them, so Back
// returns there (e.g. Finance → Payments → Back = Finance, not the Business tab).
// Only menu-like screens are remembered as origins, so Back can never ping-pong.
const MULTI_ENTRY = new Set(['paymentsHubView', 'analyticsView', 'staffAttView', 'procurementView', 'receivingView', 'reportsView', 'subcontractorsView', 'guaranteesView', 'wpsView', 'calcView', 'invDeskView', 'machDeskView', 'inventoryView', 'equipmentView', 'complianceView', 'payrollView']);   // Staff Attendance: Business tab, project home or End of Day   // Dashboard: Business tab or a project's money strip
const MENU_ORIGINS = new Set(['workspaceView', 'financeHubView', 'salesHubView', 'purchaseHubView', 'projectDashboard',
  'partiesLedgerView', 'pettyCashView', 'accountsManagerView', 'bizHomeView', 'projectsHome', 'cashFlowView', 'executionView', 'labourView', 'inventoryView', 'equipmentView', 'masterView']);
const _origin = {};      // view → the menu it was opened from
function parentOf(viewId) {
  if (!viewId || viewId === HOME_VIEW || viewId === 'bizHomeView') return null;
  if (viewId === 'workspaceView' || viewId === 'masterView') return HOME_VIEW;
  if (_origin[viewId] && document.getElementById(_origin[viewId])) return _origin[viewId];
  if (_tabOrigin && _tabOrigin.view === viewId) return _tabOrigin.tab;
  // A measurement sheet always goes back to the Measurement List (not the project home).
  if (viewId === 'entrySheet') return 'measurementListView';
  // Project modules return to the project's home while a project is open
  if (PROJECT_VIEWS.has(viewId) && viewId !== 'projectDashboard' && window.state?.currentProjectId) return 'projectDashboard';
  return VIEW_PARENT[viewId] || HOME_VIEW;
}
// switchView reports every navigation; remember when a leaf was opened from a tab.
if (typeof window !== 'undefined') {
  window.__noteNav = function (from, to) {
    // Remember the menu a multi-entry screen was opened from (not when arriving via Back).
    if (MULTI_ENTRY.has(to) && from && from !== to && !window.__navBack) _origin[to] = MENU_ORIGINS.has(from) ? from : null;
    if (from === 'workspaceView' || from === 'masterView') {
      if (to !== from && VIEW_PARENT[to] !== from) _tabOrigin = { view: to, tab: from };
    } else if (_tabOrigin && _tabOrigin.view !== to && !window.__navBack) {
      // moving deeper keeps the origin only for the leaf itself
      if (from !== _tabOrigin.view) _tabOrigin = null;
    }
  };
}

/* ───────────────────────── Back navigation ───────────────────────── */

/** Return the top-most visible modal/overlay element, or null. */
function topVisibleModal() {
  const nodes = document.querySelectorAll('[id$="Modal"], [id$="Overlay"], .modal-backdrop');
  let best = null, bestZ = -1;
  nodes.forEach(el => {
    if (el.id === 'mobileOverlay') return;            // handled as the drawer scrim
    // Judge visibility from computed style, not class names: a modal shown with an
    // inline style can still carry a stale .hidden class and be fully on screen.
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
    // Zero-size element = not actually on screen (a hidden panel that lost its
    // .hidden class), so it must not swallow the Back press.
    if (el.offsetWidth === 0 && el.offsetHeight === 0 && el.getClientRects().length === 0) return;
    const z = parseInt(cs.zIndex) || 0;
    if (z >= bestZ) { bestZ = z; best = el; }
  });
  return best;
}

function sidebarOpen() {
  const sb = document.getElementById('appSidebar');
  return sb && sb.classList.contains('mobile-open');
}
function closeSidebar() {
  document.getElementById('appSidebar')?.classList.remove('mobile-open');
  document.getElementById('mobileOverlay')?.classList.remove('active');
}

/**
 * Close a modal on Back. A modal can register its own closer as `el.__onBack`
 * (so it can clean up state or ask before discarding edits); otherwise hide it,
 * forcing display:none when an inline style keeps it visible despite .hidden.
 */
function closeModal(el) {
  if (typeof el.__onBack === 'function') { el.__onBack(); return; }
  el.classList.add('hidden');
  if (getComputedStyle(el).display !== 'none') el.style.display = 'none';
}

/* Full-screen forms (Sale / Purchase invoice, payments, orders, returns …) are
 * fixed panels over the current view, not views of their own. Back must close
 * the panel itself — walking the view tree underneath left the form on screen
 * ("Back does nothing") until the root's press-again-to-exit closed the app. */
const FORM_PANELS = '[id$="FormPanel"]';
function topFormPanel() {
  let best = null, bestZ = -1;
  document.querySelectorAll(FORM_PANELS).forEach(el => {
    if (el.classList.contains('hidden')) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position !== 'fixed') return;
    const z = parseInt(cs.zIndex) || 0;
    if (z >= bestZ) { bestZ = z; best = el; }
  });
  return best;
}
/** Close a form panel the same way its own Cancel / ✕ does; ask first if the user typed into it. */
function closeFormPanel(el) {
  if (el.dataset.dirty && !window.confirm('Discard this unsaved entry?')) return;
  if (typeof el.__onBack === 'function') el.__onBack();
  else if (el.id === 'purchaseFormPanel' && typeof window.closePurchaseFormPanel === 'function') window.closePurchaseFormPanel();
  else if (typeof window.closeFullScreenForm === 'function') window.closeFullScreenForm(el.id);
  else el.classList.add('hidden');
  if (!el.classList.contains('hidden')) el.classList.add('hidden');      // whatever the closer did, it's gone
  document.body.style.overflow = '';
}
/** Mark a form "dirty" on real typing; forget it whenever the panel is hidden (saved / cancelled). */
function trackFormEdits() {
  const mark = (e) => { if (!e.isTrusted) return; const p = e.target.closest?.(FORM_PANELS); if (p) p.dataset.dirty = '1'; };
  document.addEventListener('input', mark, true);
  document.addEventListener('change', mark, true);
  const mo = new MutationObserver(recs => recs.forEach(r => { if (r.target.classList.contains('hidden')) delete r.target.dataset.dirty; }));
  document.querySelectorAll(FORM_PANELS).forEach(el => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
}

let _lastBack = 0;

/**
 * Unified back handler. Priority:
 *   modal → full-screen form → drawer → fullscreen sheet → view tree → exit (double-press).
 * Returns true if it handled the event (caller should preventDefault).
 */
export function handleBack() {
  // 1. Close the top-most open modal
  const modal = topVisibleModal();
  if (modal) { closeModal(modal); return true; }
  // 1b. Close an open full-screen form (back to the list / submenu it was opened from)
  const form = topFormPanel();
  if (form) { closeFormPanel(form); return true; }
  // 1c. Overlay sheets opened over a screen (party statement, worker profile)
  try { if (window._pstClose?.()) return true; } catch {}
  try { if (window._wpClose?.()) return true; } catch {}
  // 2. Close the slide-in sidebar drawer
  if (sidebarOpen()) { closeSidebar(); return true; }

  // 3. Leave a full-screen sheet (e.g. measurement entry)
  const sheet = document.querySelector('.fullscreen-sheet');
  if (sheet) { _leaveCurrent(); return true; }

  // 3a. Chat: thread panel → conversation → channel list
  try { if (window.chatHandleBack?.()) return true; } catch {}

  // 3a-2. Home showing the client list / a client's projects → up one level
  try { if (window._homeBack?.()) return true; } catch {}

  // 3b. Close an open module section (e.g. Material Received → Manage Materials)
  try { if (window.shellCloseSection?.()) return true; } catch {}

  // 4. Walk UP the menu tree: leaf → its hub/section → Home.
  if (parentOf(window.__currentViewId)) { goBackView(); return true; }

  // 5. At the root (Home) → press-back-again-to-exit
  const now = Date.now();
  if (now - _lastBack < 2000) {
    if (isNativeApp()) { try { window.Capacitor.Plugins.App.exitApp(); } catch {} }
    return true;
  }
  _lastBack = now;
  if (typeof window.showToast === 'function') window.showToast('Press back again to exit', 'info');
  return true;
}

/** Leave the current screen the way its own close button does (measurement sheet: save prompt + BBS flush). */
function _leaveCurrent() {
  if (window.__currentViewId === 'entrySheet' && typeof window._leaveSheet === 'function') { window._leaveSheet(); return; }
  goBackView();
}

/** Go UP one level in the menu tree (leaf → hub → Home), not back through history. */
export function goBackView() {
  const cur = window.__currentViewId || '';
  let target = parentOf(cur);
  if (!target) return;                                   // already at Home
  // If a mapped parent section doesn't exist in the DOM, fall back to Home.
  if (target !== HOME_VIEW && !document.getElementById(target)) target = HOME_VIEW;
  window.__navBack = true;
  if (typeof window.switchView === 'function') window.switchView(target);
}

/* ───────────────────────── Bottom navigation ───────────────────────── */

// Three tabs — Sites · Business · Setup — the same on every screen.
// Icons are inline SVG (app.html never loads an icon font; the APK runs offline).
const ICON = {
  // Sites: a building with a crane · Business: a wallet · Setup: a gear
  projects: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V10h7v11"/><path d="M11 21V6h6v15"/><path d="M3 21h18"/><path d="M7 13h1M7 16h1M14 9h1M14 12h1M14 15h1"/><path d="M17 6V3h4"/></svg>',
  workspace: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1z"/><path d="M4 7l11-3v3"/><path d="M15.5 13.5h4.5"/><circle cx="16" cy="13.5" r=".6" fill="currentColor"/></svg>',
  master: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg>',
};
// Three tabs, same as the desktop sidebar (appShell.js renders the tab pages).
const TABS = [
  { id: 'projects',  label: 'Sites',    icon: ICON.projects,  action: () => navTo('projectsHome') },
  { id: 'workspace', label: 'Business', icon: ICON.workspace, action: () => navTo('workspaceView') },
  { id: 'master',    label: 'Setup',    icon: ICON.master,    action: () => navTo('masterView') },
];
// Views that live INSIDE a project → show the project bar.
const PROJECT_VIEWS = new Set([
  'projectDashboard','planningView','microPlanView','execEngineView','scheduleBuilderView','issuesView','executionView',
  'labourView','equipmentView','inventoryView','recipeView','assetsView',
  'measurementListView','abstractsView','pettyCashView','documentsView','entrySheet',
  // project modules added later — Back returns to the project's menu, not All Projects
  'qsView','inspectView','siteActionsView','photosView','docControlView','costCtrlView','variationsView','chatView',
]);
function currentNav() { return TABS; }

function navTo(viewId) {
  if (typeof window.switchView === 'function') window.switchView(viewId);
}

let _navMode = null; // 'construction' | 'shop' — first tab reads Projects / Home
function buildBottomNav() {
  const items = currentNav();
  const shop = typeof window.activeBusinessMode === 'function' && window.activeBusinessMode() !== 'construction';
  const mode = shop ? 'shop' : 'construction';
  const existing = document.getElementById('mobileBottomNav');
  if (existing && _navMode === mode) return; // right bar already up
  _navMode = mode;
  const nav = existing || document.createElement('nav');
  nav.id = 'mobileBottomNav';
  nav.className = 'mobile-bottom-nav no-print';
  const ic = (it, size) => (window.tssIcon ? window.tssIcon(it.iconName, { size }) : it.icon);
  nav.innerHTML = items.map(item =>
    item.fab
      ? `<button type="button" class="mbn-item mbn-fab" data-nav="${item.id}" aria-label="${item.label}">
           <span class="mbn-fab-circle">${ic(item, 26)}</span>
         </button>`
      : `<button type="button" class="mbn-item" data-nav="${item.id}" aria-label="${item.label}">
           <span class="mbn-ico">${item.icon}</span><span>${item.id === 'projects' && shop ? 'Home' : item.label}</span>
         </button>`).join('');
  if (!existing) document.body.appendChild(nav);
  nav.querySelectorAll('.mbn-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = items.find(i => i.id === btn.dataset.nav);
      item?.action();
      highlightBottomNav();
    });
  });
}

/** Swap the bar to the right context, then mark the active item. */
function highlightBottomNav() {
  buildBottomNav(); // rebuilds if the project↔global context changed
  const v = window.__currentViewId || '';
  const tab = typeof window.shellTabOf === 'function' ? window.shellTabOf(v) : 'projects';
  document.querySelectorAll('#mobileBottomNav .mbn-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.nav === tab);
  });
}

/* ───────────────────────── Safe areas / status bar ───────────────────────── */

async function setupStatusBar() {
  const SB = window.Capacitor?.Plugins?.StatusBar;
  if (!SB) return;
  // The app bar is a red→orange gradient; make the system status bar the SAME
  // red so the two read as one solid band (no navy strip, no content bleeding
  // into the status area). overlay:false keeps the WebView below the status bar
  // so a scrolled card can never paint over the clock. Style 'DARK' = white
  // icons (Capacitor's naming is inverted: Dark = light content for dark bars).
  const apply = async () => {
    try {
      await SB.setOverlaysWebView({ overlay: false });
      await SB.setBackgroundColor({ color: '#c2321f' });
      if (SB.setStyle) await SB.setStyle({ style: 'DARK' });
    } catch {}
  };
  await apply();
  // Re-assert shortly after boot (the plugin can be set before the native bar is
  // ready) and whenever the app returns to the foreground.
  setTimeout(apply, 600);
  try { window.Capacitor?.Plugins?.App?.addListener?.('resume', apply); } catch {}
}

/* ───────────────────────── Init ───────────────────────── */

let _inited = false;
export function initMobileShell() {
  if (_inited) return;
  _inited = true;

  trackFormEdits();
  // Bottom nav (CSS keeps it hidden on ≥769px)
  buildBottomNav();
  highlightBottomNav();

  // Hardware back button (Capacitor)
  const App = window.Capacitor?.Plugins?.App;
  if (App && App.addListener) {
    App.addListener('backButton', () => { handleBack(); });
  }

  // Browser / PWA back: keep one extra history entry to intercept
  if (!isNativeApp()) {
    try {
      // Android WebView/Chrome fire a spurious `popstate` when a native <select>
      // dropdown is opened & dismissed. Without this guard the app treats that as
      // a Back press and jumps to the previous screen. Record the last <select>
      // interaction and ignore any popstate that lands right after one.
      let _selectGuardTs = 0;
      ['focusin', 'change', 'mousedown', 'touchstart'].forEach(ev =>
        document.addEventListener(ev, (e) => {
          if (e.target && e.target.tagName === 'SELECT') _selectGuardTs = Date.now();
        }, true));
      history.pushState({ mShell: true }, '');
      window.addEventListener('popstate', () => {
        if (Date.now() - _selectGuardTs < 1200) {
          // Spurious popstate from a dropdown dismiss — stay on the page, re-arm.
          history.pushState({ mShell: true }, '');
          return;
        }
        const handled = handleBack();
        // Re-arm so the next back press is also caught
        if (handled) history.pushState({ mShell: true }, '');
      });
    } catch {}
  }

  setupStatusBar();

  window.addEventListener('resize', () => highlightBottomNav());
}

// Expose for inline handlers / app.js boot
if (typeof window !== 'undefined') {
  window.initMobileShell = initMobileShell;
  window.handleAppBack = handleBack;
  window.goBackView = goBackView;
  window.highlightBottomNav = highlightBottomNav;
  // Generic "back" for in-view back buttons: go UP one level in the menu tree
  // (leaf → hub → Home), matching the hardware back button.
  window._navBack = function () {
    if (window.__currentViewId === 'entrySheet') { _leaveCurrent(); return; }
    try { if (window.shellCloseSection?.()) return; } catch {}
    if (parentOf(window.__currentViewId)) goBackView();
    else if (typeof window.switchView === 'function') window.switchView(HOME_VIEW);
  };
}

// Auto-init once the DOM is ready (app.js also calls initMobileShell after boot).
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(initMobileShell, 0));
  } else {
    setTimeout(initMobileShell, 0);
  }
}
