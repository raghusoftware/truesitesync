/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — RBAC Module with Supabase Auth
 * ═══════════════════════════════════════════════════════════
 * Authentication: Supabase Auth (email/password)
 * Authorization: Local RBAC roles & permissions
 * ═══════════════════════════════════════════════════════════
 */

import { state, saveAllData, loadFromCloud, pushAllToCloud, clearLocalAppData, claimLocalData } from './state.js';
import { showToast } from './utils.js';
import { getSupabase, isKeepSignedIn, setKeepSignedIn } from '../database/supabase.js';

// ── Module definitions for access control ──
export const ACCESS_MODULES = [
  { id: 'projectDashboard', label: 'Dashboard', group: 'Project' },
  { id: 'execEngineView', label: 'Planning', group: 'Project' },
  { id: 'scheduleBuilderView', label: 'Scheduling', group: 'Project' },
  { id: 'issuesView', label: 'Issues', group: 'Project' },
  { id: 'chatView', label: 'Chat', group: 'Project' },
  { id: 'pettyCashView', label: 'Petty Cash', group: 'Finance' },
  { id: 'labourView', label: 'Labour', group: 'Project' },
  { id: 'equipmentView', label: 'Equipment', group: 'Project' },
  { id: 'inventoryView', label: 'Inventory', group: 'Project' },
  { id: 'recipeView', label: 'Recipes', group: 'Project' },
  { id: 'assetsView', label: 'Tools & Assets', group: 'Project' },
  { id: 'stockTransferAction', label: 'Stock Transfer', group: 'Project' },
  { id: 'staffAttendanceAction', label: 'Staff & Attendance', group: 'Project' },
  { id: 'measurementListView', label: 'Measurement', group: 'Project' },
  { id: 'abstractsView', label: 'Abstracts', group: 'Project' },
  { id: 'documentsView', label: 'Documents', group: 'Project' },
  { id: 'reportsView', label: 'Reports', group: 'General' },
  { id: 'salesLedgerView', label: 'Sale Invoices', group: 'Sale' },
  { id: 'saleOrderView', label: 'Sale Orders', group: 'Sale' },
  { id: 'proformaInvoiceView', label: 'Proforma Invoices', group: 'Sale' },
  { id: 'deliveryChallanView', label: 'Delivery Challans', group: 'Sale' },
  { id: 'estimatesView', label: 'Estimates', group: 'Sale' },
  { id: 'crmView', label: 'Leads & Tenders (leads, follow-ups, tenders, quote revisions, contracts)', group: 'Sale' },
  { id: 'qsView', label: 'Quality & Safety (tests, CAPA, permits, toolbox talks, PPE, JSA, audits)', group: 'Project' },
  { id: 'complianceView', label: 'Compliance register (licences, policies, certificates expiry)', group: 'Business' },
  { id: 'ownerView', label: 'Owner Cockpit (all-project health, alerts, approvals, people, targets)', group: 'Business' },
  { id: 'saleReturnView', label: 'Sale Returns', group: 'Sale' },
  { id: 'otherIncomeView', label: 'Other Income', group: 'Sale' },
  { id: 'saleFixedAssetsView', label: 'Sale Fixed Assets', group: 'Sale' },
  { id: 'purchaseBillsView', label: 'Purchase Bills', group: 'Purchase' },
  { id: 'purchaseOrderView', label: 'Purchase Orders', group: 'Purchase' },
  // Purchasing (procurement.js): raise material requests; RFQs / quotes need Purchase Orders too.
  { id: 'procurementView', label: 'Material Requests & RFQs', group: 'Purchase' },
  { id: 'procurementApproveAction', label: 'Approve Purchases', group: 'Purchase' },
  { id: 'receivingView', label: 'Receiving & Returns (inspection, returns to vendor)', group: 'Purchase' },
  { id: 'vendorInsightView', label: 'Rates & Suppliers (bill matching, rate history, scores)', group: 'Purchase' },
  { id: 'purchaseReturnView', label: 'Purchase Returns', group: 'Purchase' },
  { id: 'inspectView', label: 'Inspections & Checklists (quality, safety, hold points)', group: 'Project' },
  { id: 'inspectApproveAction', label: 'Approve / Reject Inspections', group: 'Project' },
  { id: 'siteActionsView', label: 'Instructions & Actions (site instructions, minutes, action tracker)', group: 'Project' },
  { id: 'photosView', label: 'Site Photos & QR (gallery, markup, QR stickers, scan)', group: 'Project' },
  { id: 'docControlView', label: 'Document Control (drawing register, revisions, RFIs, submittals, transmittals, handover)', group: 'Project' },
  { id: 'costCtrlView', label: 'Budget & Cost (project budget, cost codes, budget vs actual vs committed, cost to complete)', group: 'Project' },
  { id: 'budgetApproveAction', label: 'Approve Project Budgets', group: 'Project' },
  { id: 'variationsView', label: 'Variations & Claims (VO, change orders, extra items, claims, escalation, deposits)', group: 'Project' },
  { id: 'acctDeskView', label: 'Accounts Desk (projects P&L, payables ageing, bank reconciliation, GSTR-2B match, Tally export)', group: 'Finance' },
  { id: 'payrollView', label: 'Payroll & HR (payroll runs, payslips, leave, statutory registers)', group: 'Finance' },
  { id: 'payrollApproveAction', label: 'Approve Payroll & Leave', group: 'Finance' },
  { id: 'machDeskView', label: 'Maintenance & Fleet (service plans, operators, hire-out, vehicle logbook, cost per hour)', group: 'Project' },
  { id: 'invDeskView', label: 'Stock Control (reorder, reservations, batches, ageing, valuation, reconciliation, gate passes)', group: 'Project' },
  { id: 'expensesView', label: 'Expenses', group: 'Purchase' },
  { id: 'purchaseAssetsView', label: 'Fixed Assets', group: 'Purchase' },
  { id: 'paymentsHubView', label: 'Payments', group: 'Finance' },
  { id: 'partiesLedgerView', label: 'Parties Ledger', group: 'Finance' },
  { id: 'accountsManagerView', label: 'Bank & Cash', group: 'Finance' },
  { id: 'accountingView', label: 'P&L Report', group: 'Finance' },
  { id: 'itemsMasterView', label: 'Items', group: 'System' },
  { id: 'masterData', label: 'Master Data', group: 'System' },
  { id: 'settingsView', label: 'Backup', group: 'System' },
  { id: 'companyProfileView', label: 'Company', group: 'System' },
];

const ALL_MODULE_IDS = ACCESS_MODULES.map(m => m.id);

// Roles that always have full, unrestricted access to every module and every
// project. The org creator is typically "Owner"/"CEO", not literally "Admin" —
// treating only "Admin" as full-access silently hid EVERYTHING from an Owner
// (and made project-scoping filter them down to nothing). Check membership here
// everywhere a hard admin gate is needed.
const FULL_ACCESS_ROLES = ['Admin', 'CEO', 'Owner'];
export function isFullAccessRole(role) { return FULL_ACCESS_ROLES.includes(role); }
if (typeof window !== 'undefined') window.isFullAccessRole = isFullAccessRole;

/** Group name for a sidebar button, from the nearest preceding section <p> label. */
function _sectionGroupFor(btn) {
  const MAP = { 'project modules': 'Project', 'sale': 'Sale', 'purchase': 'Purchase', 'finance': 'Finance', 'system': 'System', 'super admin': 'System' };
  let cur = btn;
  while (cur && cur.id !== 'appSidebar' && cur.tagName !== 'BODY') {
    let sib = cur.previousElementSibling;
    while (sib) {
      if (sib.tagName === 'P') { const t = (sib.textContent || '').trim(); return MAP[t.toLowerCase()] || t || 'Other'; }
      sib = sib.previousElementSibling;
    }
    cur = cur.parentElement;
  }
  return 'Other';
}

/**
 * Live module registry for RBAC. Starts from the known ACCESS_MODULES (stable
 * labels/groups/order), then auto-registers every sidebar nav button
 * ([data-target]) that isn't already listed — so ANY new module shows up in the
 * role-permissions UI automatically, with no hardcoding or redeploy.
 */
export function getAccessModules() {
  const out = ACCESS_MODULES.map(m => ({ ...m }));
  const seen = new Set(out.map(m => m.id));
  try {
    document.querySelectorAll('[data-target]').forEach(btn => {
      const id = btn.getAttribute('data-target');
      if (!id || seen.has(id) || id === 'projectsHome') return;
      const label = (btn.textContent || id).replace(/\s+/g, ' ').trim() || id;
      out.push({ id, label, group: _sectionGroupFor(btn) });
      seen.add(id);
    });
  } catch {}
  return out;
}
window.getAccessModules = getAccessModules;
window.hideRestrictedSidebar = () => hideRestrictedSidebar();

const DEFAULT_ROLES = {
  Admin: { permissions: [...ALL_MODULE_IDS], isSystem: true },
  CEO: { permissions: [...ALL_MODULE_IDS] },
  Owner: { permissions: [...ALL_MODULE_IDS] },
  Accountant: { permissions: [
    'projectDashboard', 'reportsView',
    'salesLedgerView', 'saleOrderView', 'proformaInvoiceView', 'estimatesView', 'paymentInView', 'saleReturnView', 'otherIncomeView', 'saleFixedAssetsView',
    'purchaseBillsView', 'purchaseOrderView', 'paymentOutView', 'purchaseReturnView', 'expensesView', 'purchaseAssetsView',
    'partiesLedgerView', 'accountsManagerView', 'accountingView', 'paymentsHubView', 'procurementView', 'receivingView', 'vendorInsightView',
  ]},
  'Project Manager': { permissions: [
    'projectDashboard', 'execEngineView', 'scheduleBuilderView', 'issuesView', 'chatView', 'pettyCashView', 'labourView', 'equipmentView', 'inventoryView', 'stockTransferAction', 'staffAttendanceAction', 'recipeView', 'assetsView', 'measurementListView', 'abstractsView', 'billingView', 'estimatesView', 'salesLedgerView', 'reportsView', 'paymentsHubView', 'procurementView', 'procurementApproveAction', 'receivingView', 'vendorInsightView',
  ]},
  'Site Supervisor': { permissions: [
    'projectDashboard', 'execEngineView', 'scheduleBuilderView', 'issuesView', 'chatView', 'pettyCashView', 'labourView', 'equipmentView', 'inventoryView', 'stockTransferAction', 'staffAttendanceAction', 'recipeView', 'assetsView', 'measurementListView', 'reportsView', 'procurementView', 'receivingView',
  ]},
  Engineer: { permissions: [
    'projectDashboard', 'execEngineView', 'scheduleBuilderView', 'issuesView', 'chatView', 'inventoryView', 'recipeView', 'measurementListView', 'reportsView', 'procurementView', 'receivingView',
  ]},
};

// Roles allowed to convert a measurement sheet into an Abstract ("Bill to
// Abstract"). Supervisors and Engineers are intentionally excluded — only a
// Project Manager (or a full-access Admin/CEO/Owner) may bill.
const _BILL_ROLES = ['Project Manager', 'Admin', 'CEO', 'Owner'];
export function canBillToAbstract() {
  const u = getCurrentUser();
  return !!u && _BILL_ROLES.includes(u.role);
}
export function isProjectManager() {
  const u = getCurrentUser();
  return !!u && u.role === 'Project Manager';
}
/** May the current user transfer stock between stores/sites? Configurable per
 *  role via the 'stockTransferAction' permission (Admin/CEO/Owner always). */
export function canTransferStock() {
  return hasAccess('stockTransferAction');
}
/** May the current user add/edit staff and punch attendance? Configurable per
 *  role via 'staffAttendanceAction' (Admin/CEO/Owner always). */
export function canManageStaff() {
  return hasAccess('staffAttendanceAction');
}
/**
 * Granular capability check. `action` ∈ 'view' | 'edit' | 'delete'.
 *  - view   → the module is in the role's permissions (access).
 *  - edit/delete → the role must have View AND the capability isn't turned off.
 * Default is permissive: granting View implies Edit + Delete unless an admin
 * explicitly un-checks them in the matrix (role.caps[moduleId].edit/delete=false).
 * Admin/CEO/Owner (full-access roles) always pass.
 */
export function can(action, moduleId) {
  const user = getCurrentUser();
  if (!user) return false;
  if (isFullAccessRole(user.role)) return true;
  if (action === 'view') return hasAccess(moduleId);
  if (!hasAccess(moduleId)) return false; // can't edit/delete what you can't view
  const role = (state.rbacRoles || {})[user.role];
  const caps = (role && role.caps && role.caps[moduleId]) || {};
  return caps[action] !== false;
}
export function canEdit(moduleId) { return can('edit', moduleId); }
export function canDelete(moduleId) { return can('delete', moduleId); }
if (typeof window !== 'undefined') {
  window.canBillToAbstract = canBillToAbstract;
  window.isProjectManager = isProjectManager;
  window.canTransferStock = canTransferStock;
  window.canManageStaff = canManageStaff;
  window.rbacCan = can;
  window.canEdit = canEdit;
  window.canDelete = canDelete;
}

// ── Cached auth user ──
let _cachedUser = null;

// ═══════════════════════════════════════════════
//  INIT & AUTH
// ═══════════════════════════════════════════════

export function initRBAC() {
  // Seed default roles if none exist
  if (!state.rbacRoles || !Object.keys(state.rbacRoles).length) {
    state.rbacRoles = JSON.parse(JSON.stringify(DEFAULT_ROLES));
    saveAllData();
  }
  // Migration: full-access roles (Admin/CEO/Owner) always include every module,
  // so newly-added modules (e.g. Issues, Petty Cash, Micro Planning) are granted
  // automatically on existing workspaces instead of silently missing.
  let _rolesChanged = false;
  ['Admin', 'CEO', 'Owner'].forEach(r => {
    const role = state.rbacRoles[r];
    if (!role) return;
    role.permissions = role.permissions || [];
    ALL_MODULE_IDS.forEach(id => { if (!role.permissions.includes(id)) { role.permissions.push(id); _rolesChanged = true; } });
  });
  // Migration: Planning + Micro-Planning were merged into the Execution engine
  // (execEngineView). Any role that could see either old view should see the new
  // hub too, so existing supervisors/engineers keep their access after the reform.
  Object.values(state.rbacRoles).forEach(role => {
    if (!role || !Array.isArray(role.permissions)) return;
    if ((role.permissions.includes('planningView') || role.permissions.includes('microPlanView')) && !role.permissions.includes('execEngineView')) {
      role.permissions.push('execEngineView'); _rolesChanged = true;
    }
  });
  // Migration: make newly-introduced default roles (e.g. Project Manager)
  // available on existing workspaces so admins can assign them.
  Object.entries(DEFAULT_ROLES).forEach(([name, def]) => {
    if (!state.rbacRoles[name]) { state.rbacRoles[name] = JSON.parse(JSON.stringify(def)); _rolesChanged = true; }
  });
  // One-time: Abstract is a billing module — hide it from the default site roles
  // (Site Supervisor / Engineer) so only managers (Project Manager+) see & bill it.
  // Guarded so it runs once; an admin can re-grant it later via the matrix without
  // it being stripped again.
  if (!state.rbacFlags) state.rbacFlags = {};
  if (!state.rbacFlags.hideAbstractFromSiteRolesV1) {
    ['Site Supervisor', 'Engineer'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions)) {
        const before = r.permissions.length;
        r.permissions = r.permissions.filter(p => p !== 'abstractsView');
        if (r.permissions.length !== before) _rolesChanged = true;
      }
    });
    state.rbacFlags.hideAbstractFromSiteRolesV1 = true;
    _rolesChanged = true;
  }
  // One-time: grant the new 'stockTransferAction' permission to the default
  // operational roles on existing workspaces (Admin/CEO/Owner already covered by
  // the ALL_MODULE_IDS migration above). Admins can revoke it later via the matrix.
  if (!state.rbacFlags.stockTransferGrantV1) {
    ['Project Manager', 'Site Supervisor'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('stockTransferAction')) {
        r.permissions.push('stockTransferAction'); _rolesChanged = true;
      }
    });
    state.rbacFlags.stockTransferGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: grant the new 'staffAttendanceAction' permission to the default
  // operational roles on existing workspaces.
  if (!state.rbacFlags.staffAttendanceGrantV1) {
    ['Project Manager', 'Site Supervisor'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('staffAttendanceAction')) {
        r.permissions.push('staffAttendanceAction'); _rolesChanged = true;
      }
    });
    state.rbacFlags.staffAttendanceGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: the unified Payments hub now lives under Finance — grant it to the
  // roles that record payments on existing workspaces (Admin/CEO/Owner already
  // covered by the ALL_MODULE_IDS migration above).
  if (!state.rbacFlags.paymentsHubGrantV1) {
    ['Accountant', 'Project Manager'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('paymentsHubView')) {
        r.permissions.push('paymentsHubView'); _rolesChanged = true;
      }
    });
    state.rbacFlags.paymentsHubGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Payment In / Payment Out left Sales & Purchase and now open the
  // Payments hub — a role that could use either keeps that ability there.
  if (!state.rbacFlags.paymentsMoveGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => {
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('paymentsHubView') &&
          (r.permissions.includes('paymentInView') || r.permissions.includes('paymentOutView'))) {
        r.permissions.push('paymentsHubView');
      }
    });
    state.rbacFlags.paymentsMoveGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Purchasing (Material Requests & RFQs) — every default site / office role can raise
  // material requests; Project Managers may also approve purchases. Admins can change it later.
  if (!state.rbacFlags.procurementGrantV1) {
    const grant = { 'Project Manager': ['procurementView', 'procurementApproveAction'], 'Site Supervisor': ['procurementView'], Engineer: ['procurementView'], Accountant: ['procurementView'] };
    Object.entries(grant).forEach(([rn, ids]) => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions)) ids.forEach(id => { if (!r.permissions.includes(id)) r.permissions.push(id); });
    });
    state.rbacFlags.procurementGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Receiving & Returns for the roles that already handle purchases or site stores.
  if (!state.rbacFlags.receivingGrantV1) {
    ['Project Manager', 'Site Supervisor', 'Engineer', 'Accountant', 'Storekeeper', 'Store Keeper'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('receivingView')) r.permissions.push('receivingView');
    });
    state.rbacFlags.receivingGrantV1 = true;
    _rolesChanged = true;
  }
  if (!state.rbacFlags.vendorInsightGrantV1) {
    ['Project Manager', 'Accountant'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('vendorInsightView')) r.permissions.push('vendorInsightView');
    });
    state.rbacFlags.vendorInsightGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Inspections & Checklists for site roles; PMs may also approve inspections.
  if (!state.rbacFlags.inspectGrantV1) {
    const grant = { 'Project Manager': ['inspectView', 'inspectApproveAction'], 'Site Supervisor': ['inspectView'], Engineer: ['inspectView'], 'QA/QC Engineer': ['inspectView', 'inspectApproveAction'], 'Safety Officer': ['inspectView'] };
    Object.entries(grant).forEach(([rn, ids]) => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions)) ids.forEach(id => { if (!r.permissions.includes(id)) r.permissions.push(id); });
    });
    state.rbacFlags.inspectGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Instructions & Actions — every site / office role receives and acknowledges instructions.
  if (!state.rbacFlags.siteActionsGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('projectDashboard') && !r.permissions.includes('siteActionsView')) r.permissions.push('siteActionsView'); });
    state.rbacFlags.siteActionsGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Site Photos & QR — every role that opens projects can see photos and scan stickers.
  if (!state.rbacFlags.photosGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('projectDashboard') && !r.permissions.includes('photosView')) r.permissions.push('photosView'); });
    state.rbacFlags.photosGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Document Control — site and office roles see current drawings and acknowledge revisions.
  if (!state.rbacFlags.docControlGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('projectDashboard') && !r.permissions.includes('docControlView')) r.permissions.push('docControlView'); });
    state.rbacFlags.docControlGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Budget & Cost — project managers and accountants see cost control; PMs may approve budgets.
  if (!state.rbacFlags.costCtrlGrantV1) {
    const grant = { 'Project Manager': ['costCtrlView', 'budgetApproveAction'], Accountant: ['costCtrlView'] };
    Object.entries(grant).forEach(([rn, ids]) => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions)) ids.forEach(id => { if (!r.permissions.includes(id)) r.permissions.push(id); });
    });
    state.rbacFlags.costCtrlGrantV1 = true;
    _rolesChanged = true;
  }
  if (!state.rbacFlags.variationsGrantV1) {
    ['Project Manager', 'Accountant', 'Quantity Surveyor', 'Billing Engineer'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('variationsView')) r.permissions.push('variationsView');
    });
    state.rbacFlags.variationsGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Accounts Desk for every role that already sees Bank & Cash.
  if (!state.rbacFlags.acctDeskGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('accountsManagerView') && !r.permissions.includes('acctDeskView')) r.permissions.push('acctDeskView'); });
    state.rbacFlags.acctDeskGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Payroll & HR — accountants and project managers prepare payroll; approval stays with admins.
  if (!state.rbacFlags.payrollGrantV1) {
    ['Accountant', 'Project Manager'].forEach(rn => {
      const r = state.rbacRoles[rn];
      if (r && Array.isArray(r.permissions) && !r.permissions.includes('payrollView')) r.permissions.push('payrollView');
    });
    state.rbacFlags.payrollGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Maintenance & Fleet for every role that already sees Equipment.
  if (!state.rbacFlags.machDeskGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('equipmentView') && !r.permissions.includes('machDeskView')) r.permissions.push('machDeskView'); });
    state.rbacFlags.machDeskGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Stock Control for every role that already sees Inventory.
  if (!state.rbacFlags.invDeskGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('inventoryView') && !r.permissions.includes('invDeskView')) r.permissions.push('invDeskView'); });
    state.rbacFlags.invDeskGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Leads & Tenders for every role that already sees Estimates.
  if (!state.rbacFlags.crmGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('estimatesView') && !r.permissions.includes('crmView')) r.permissions.push('crmView'); });
    state.rbacFlags.crmGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Quality & Safety for roles with Inspections; Compliance for roles with Payroll & HR or Maintenance.
  if (!state.rbacFlags.qsGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => {
      if (!r || !Array.isArray(r.permissions)) return;
      if (r.permissions.includes('inspectView') && !r.permissions.includes('qsView')) r.permissions.push('qsView');
      if ((r.permissions.includes('payrollView') || r.permissions.includes('machDeskView')) && !r.permissions.includes('complianceView')) r.permissions.push('complianceView');
    });
    state.rbacFlags.qsGrantV1 = true;
    _rolesChanged = true;
  }
  // One-time: Owner Cockpit for roles that already manage accounts (management).
  if (!state.rbacFlags.ownerGrantV1) {
    Object.values(state.rbacRoles || {}).forEach(r => { if (r && Array.isArray(r.permissions) && r.permissions.includes('accountsManagerView') && !r.permissions.includes('ownerView')) r.permissions.push('ownerView'); });
    state.rbacFlags.ownerGrantV1 = true;
    _rolesChanged = true;
  }
  // Repair: consolidate duplicate rbacUsers entries for the same email. A
  // teammate who self-signed-up (default-Admin `usr_supa_*` entry) AND was also
  // added by an admin with an explicit role (`usr_<ts>` entry) ended up with two
  // rows — and the default-Admin one could win, giving e.g. an Accountant full
  // access. Align every duplicate's role to the admin-assigned one so the
  // shared workspace is consistent no matter which entry a code path picks.
  if (!state.rbacFlags.dedupeUserRolesV1 && Array.isArray(state.rbacUsers)) {
    const byEmail = {};
    state.rbacUsers.forEach(u => {
      const em = (u.email || u.username || '').trim().toLowerCase();
      if (em) (byEmail[em] = byEmail[em] || []).push(u);
    });
    Object.entries(byEmail).forEach(([em, list]) => {
      if (list.length < 2) return;
      if (SUPER_ADMINS.includes(em)) return; // never touch protected accounts
      const assigned = list.find(_isAdminAssigned);
      if (!assigned) return;
      list.forEach(u => {
        if (u !== assigned && u.role !== assigned.role) { u.role = assigned.role; _rolesChanged = true; }
      });
    });
    state.rbacFlags.dedupeUserRolesV1 = true;
    _rolesChanged = true;
  }
  if (_rolesChanged) { _cachedUser = null; saveAllData(); }
  // No default/seed user — the first person who logs in (via Supabase) becomes
  // the Admin of their own workspace (see _ensureRbacUser).
  if (!state.rbacUsers) { state.rbacUsers = []; saveAllData(); }
}

/**
 * Get the current Supabase Auth user
 */
export function getCurrentUser() {
  if (_cachedUser) return _cachedUser;
  const sb = getSupabase();
  if (!sb) return _getFallbackUser();
  // Synchronous check from cached session
  try {
    const storageKey = Object.keys(localStorage).find(k => k.startsWith('sb-') && k.endsWith('-auth-token'));
    if (storageKey) {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        const user = parsed?.user || parsed?.currentSession?.user;
        if (user) {
          _cachedUser = _mapSupabaseUser(user);
          return _cachedUser;
        }
      }
    }
  } catch {}
  return _getFallbackUser();
}

function _getFallbackUser() {
  // Fallback: check old session storage for backward compat
  try {
    const raw = sessionStorage.getItem('mes_current_user');
    if (!raw) return null;
    const session = JSON.parse(raw);
    return (state.rbacUsers || []).find(u => u.id === session.userId && u.active) || null;
  } catch { return null; }
}

// Accounts that must always keep full access (they can't be locked out by a
// restricted rbac role — otherwise the owner picking "Supervisor" hides
// everything from themselves with no way back).
const SUPER_ADMINS = ['raghupadhiyar9@gmail.com', 'pjchauhan0704@gmail.com'];

/** An rbacUsers entry whose id is an admin-created id (`usr_<timestamp>`), i.e.
 *  a role an admin explicitly chose via "Add User" — as opposed to a
 *  self-signup entry (`usr_supa_<uid>`) which always defaults to Admin. */
function _isAdminAssigned(u) {
  return !!(u && u.id && u.id.startsWith('usr_') && !u.id.startsWith('usr_supa_'));
}

/** Resolve THE rbacUsers entry to trust for a login. A user can end up with two
 *  entries for the same email — a self-signup default-Admin entry (usr_supa_*)
 *  and the admin-created entry that carries the real assigned role. The admin's
 *  explicit choice must win, so an admin-assigned match is preferred over a
 *  supabaseId (self-signup) match. */
function _resolveRbacEntry(supaId, email) {
  const users = state.rbacUsers || [];
  const em = (email || '').trim().toLowerCase();
  const matches = users.filter(u =>
    (supaId && u.supabaseId === supaId) ||
    (em && ((u.email || u.username || '').trim().toLowerCase() === em))
  );
  if (!matches.length) return null;
  return matches.find(_isAdminAssigned) || matches.find(u => u.supabaseId === supaId) || matches[0];
}

function _mapSupabaseUser(supaUser) {
  const meta = supaUser.user_metadata || {};
  // Map to our internal user format. IMPORTANT: match the RBAC entry by
  // supabaseId OR email — an admin-created teammate (Add User) has the role set
  // but no supabaseId until they log in, so a supabaseId-only match would miss it
  // and fall back to 'Admin', silently bypassing all role permissions.
  const em = (supaUser.email || '').trim().toLowerCase();
  const rbacUser = _resolveRbacEntry(supaUser.id, em);
  let role = rbacUser?.role || meta.role || 'Admin';
  // Safeguard: super-admins always keep full access (dev/support accounts).
  // The org OWNER also gets full access — BUT only when no admin has explicitly
  // assigned them a restricted role. Without that guard, a teammate who once
  // self-signed-up (owns a personal org) but was later invited as, say, an
  // Accountant would be silently force-promoted to Admin by this override and
  // see everything. Respect an explicit non-Admin assignment.
  try {
    if (SUPER_ADMINS.includes(em)) role = 'Admin';
    else if (
      (!rbacUser || isFullAccessRole(rbacUser.role)) &&
      typeof window !== 'undefined' && typeof window.getCurrentOrg === 'function' &&
      window.getCurrentOrg()?._userRole === 'owner'
    ) role = 'Admin';
  } catch {}
  return {
    id: rbacUser?.id || 'usr_supa_' + supaUser.id.substring(0, 8),
    supabaseId: supaUser.id,
    name: rbacUser?.name || meta.display_name || meta.name || supaUser.email?.split('@')[0] || 'User',
    username: supaUser.email,
    email: supaUser.email,
    phone: rbacUser?.phone || meta.phone || supaUser.phone || '',
    role,
    active: true,
  };
}

export function isLoggedIn() {
  return !!getCurrentUser();
}

// ═══════════════════════════════════════════════
//  PROJECT-SCOPED ACCESS (team members see only their assigned projects)
// ═══════════════════════════════════════════════

/** The current user's rbacUsers entry (stable id source for project.teamMembers). */
/**
 * Update the signed-in user's own name / mobile (My Profile → inline edit).
 * Writes the team-list entry (what every screen reads) and, when online, the
 * login's metadata so the name follows the account to new devices.
 * @returns {Promise<{ok:boolean, cloud:boolean, error?:string}>}
 */
export async function updateMyProfile({ name, phone }) {
  const u = getCurrentUser();
  if (!u) return { ok: false, cloud: false, error: 'Not signed in' };
  name = String(name || '').trim(); phone = String(phone || '').trim();
  if (!name) return { ok: false, cloud: false, error: 'Name cannot be empty' };
  const me = getMyRbacUser();
  if (me) { me.name = name; me.phone = phone; me.updatedAt = new Date().toISOString(); saveAllData(); }
  let cloud = false;
  const sb = getSupabase();
  if (sb && u.supabaseId && navigator.onLine !== false) {
    const { error } = await sb.auth.updateUser({ data: { display_name: name, name, phone } });
    if (error && !me) return { ok: false, cloud: false, error: error.message || 'Could not save' };
    cloud = !error;
  } else if (!me) return { ok: false, cloud: false, error: 'You are offline — try again when connected' };
  _cachedUser = null;
  return { ok: true, cloud };
}
window.updateMyProfile = updateMyProfile;

export function getMyRbacUser() {
  const u = getCurrentUser();
  if (!u) return null;
  const users = state.rbacUsers || [];
  // Prefer the admin-assigned entry (same rule as _resolveRbacEntry) so an
  // explicit role wins over a shadowing self-signup default-Admin duplicate.
  const resolved = _resolveRbacEntry(u.supabaseId, u.email);
  return resolved
      || users.find(r => r.id === u.id)
      || null;
}

/** True if the current user is an Admin (sees ALL projects/data). Reads the live
 *  rbacUsers role (not the possibly-stale cached session role). Defaults to true
 *  when we can't resolve a user, so single-user/local mode is never locked out. */
export function isCurrentUserAdmin() {
  const me = getMyRbacUser();
  if (!me) { const u = getCurrentUser(); return !u || isFullAccessRole(u.role); }
  return isFullAccessRole(me.role);
}

/** Projects the current user may access: all for admins, else only those whose
 *  teamMembers include this user's rbac id. */
export function getVisibleProjects() {
  const all = state.projects || [];
  if (isCurrentUserAdmin()) return all;
  const me = getMyRbacUser();
  const myId = me?.id;
  if (!myId) return all; // can't resolve identity → don't hide everything
  return all.filter(p => Array.isArray(p.teamMembers) && p.teamMembers.includes(myId));
}

/** True if the current user may open/see the given project. */
export function userCanAccessProject(projId) {
  if (isCurrentUserAdmin()) return true;
  return getVisibleProjects().some(p => p.id === projId);
}

if (typeof window !== 'undefined') {
  window.getMyRbacUser = getMyRbacUser;
  window.isCurrentUserAdmin = isCurrentUserAdmin;
  window.getVisibleProjects = getVisibleProjects;
  window.userCanAccessProject = userCanAccessProject;
}

/**
 * Supabase email/password sign in
 */
export async function loginUserSupabase(email, password) {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase not initialized' };

  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.message.toLowerCase().includes('email not confirmed')) {
      return { error: 'Your email is not confirmed yet. Please check your inbox and click the confirmation link.' };
    }
    return { error: error.message };
  }

  _cachedUser = _mapSupabaseUser(data.user);

  // Ensure this user has an RBAC record
  _ensureRbacUser(data.user);

  return { user: _cachedUser };
}

/**
 * Supabase email/password sign up
 */
export async function signupUserSupabase(email, password, displayName, phone) {
  const sb = getSupabase();
  if (!sb) return { error: 'Supabase not initialized' };

  const redirectUrl = window.location.origin + window.location.pathname;

  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: displayName || email.split('@')[0], role: 'Admin', phone: phone || '' },
      emailRedirectTo: redirectUrl
    }
  });
  if (error) return { error: error.message };

  // Duplicate email — Supabase returns user with empty identities
  if (data.user && data.user.identities?.length === 0) {
    return { error: 'This email is already registered. Please sign in instead.' };
  }

  // If session exists, email confirmation is disabled — auto-login
  if (data.session) {
    _cachedUser = _mapSupabaseUser(data.user);
    _ensureRbacUser(data.user);
    // NOTE: do NOT bulk-push here. If this account was invited into an existing
    // organization, _resolveOrg() joins that org and a blind pushAllToCloud would
    // overwrite the whole company's shared data with this new user's empty state.
    // handleLogin() seeds the cloud ONLY when the org is brand-new (see below).
    return { user: _cachedUser };
  }

  // Email confirmation required
  return {
    needsConfirmation: true,
    email: email,
    message: `We've sent a confirmation link to ${email}. Please check your inbox and click the link to activate your account.`
  };
}

/** Cross-account guard for the login/signup/reset flows: wipe another user's
 *  cached data before any cloud sync; returns true when the page is reloading. */
async function _claimOrReload(uid) {
  try {
    if (!uid) { const sb = getSupabase(); const { data } = sb ? await sb.auth.getSession() : { data: {} }; uid = data?.session?.user?.id; }
    if (uid && await claimLocalData(uid) === 'wiped') { window.location.reload(); return true; }
  } catch (e) { console.warn('[auth] user-switch guard:', e); }
  return false;
}

export function _ensureRbacUser(supaUser) {
  if (!state.rbacUsers) state.rbacUsers = [];
  // Drop the legacy seeded local "admin" placeholder (pre-Supabase) if present
  const before = state.rbacUsers.length;
  state.rbacUsers = state.rbacUsers.filter(u => !(u.id === 'usr_admin' || (u.username === 'admin' && !u.supabaseId)));
  let changed = state.rbacUsers.length !== before;

  const email = (supaUser.email || '').trim().toLowerCase();
  const existing = state.rbacUsers.find(u => u.supabaseId === supaUser.id);
  // Any admin-created entry for this email (explicit role via "Add User").
  const assigned = email ? state.rbacUsers.find(u =>
    _isAdminAssigned(u) && ((u.email || '').trim().toLowerCase() === email || (u.username || '').trim().toLowerCase() === email)
  ) : null;

  if (existing) {
    // Login already linked. If an admin also created an explicit-role entry for
    // this same email (e.g. self-signed-up as Admin, then admin set Accountant),
    // consolidate: keep the admin-assigned entry (its id is referenced by
    // project.teamMembers), move the login onto it, and drop the duplicate — so
    // the admin's chosen role and project access take effect.
    if (assigned && assigned !== existing) {
      assigned.supabaseId = supaUser.id;
      if (!assigned.name) assigned.name = existing.name || supaUser.user_metadata?.display_name || supaUser.email?.split('@')[0];
      assigned.email = supaUser.email;
      assigned.username = supaUser.email;
      if (!assigned.phone) assigned.phone = existing.phone || supaUser.user_metadata?.phone || supaUser.phone || '';
      assigned.active = assigned.active !== false;
      state.rbacUsers = state.rbacUsers.filter(u => u !== existing);
      changed = true;
    }
  } else {
    // RECONCILE BY EMAIL: if an admin pre-created this teammate via "Add User"
    // (no supabaseId yet), link THIS login to that same entry — keeping the
    // admin-assigned role + project assignments. Its id is stable, so any
    // project.teamMembers references to it stay valid. Only when there's no
    // matching entry at all is this a genuinely new self-signup (the org
    // owner / first user) → create a fresh Admin entry.
    const byEmail = assigned || (email ? state.rbacUsers.find(u =>
      !u.supabaseId && ((u.email || '').trim().toLowerCase() === email || (u.username || '').trim().toLowerCase() === email)
    ) : null);
    if (byEmail) {
      byEmail.supabaseId = supaUser.id;
      if (!byEmail.name) byEmail.name = supaUser.user_metadata?.display_name || supaUser.email?.split('@')[0];
      byEmail.email = supaUser.email;
      byEmail.username = supaUser.email;
      if (!byEmail.phone) byEmail.phone = supaUser.user_metadata?.phone || supaUser.phone || '';
      byEmail.active = byEmail.active !== false;
      // role + assignments intentionally preserved (admin assigned them)
      changed = true;
    } else {
      state.rbacUsers.push({
        id: 'usr_supa_' + supaUser.id.substring(0, 8),
        supabaseId: supaUser.id,
        name: supaUser.user_metadata?.display_name || supaUser.email?.split('@')[0],
        username: supaUser.email,
        email: supaUser.email,
        phone: supaUser.user_metadata?.phone || supaUser.phone || '',
        role: 'Admin',
        active: true,
        createdAt: new Date().toISOString(),
      });
      changed = true;
    }
  }
  if (changed) { _cachedUser = null; saveAllData(); } // re-derive role after linking the entry
}

/**
 * Logout — clears Supabase session and old session
 */
export async function logoutUser() {
  const sb = getSupabase();
  if (sb) {
    try { await sb.auth.signOut(); } catch {}
  }
  _cachedUser = null;
  _isSignupMode = false;
  sessionStorage.removeItem('mes_current_user');
  // Wipe this device's cached workspace data so the NEXT person to sign in on
  // this browser starts clean and can never seed their org with the previous
  // user's data (cross-account data-bleed bug). A hard reload guarantees the
  // in-memory state is rebuilt empty too.
  try { await clearLocalAppData(); } catch {}
  try { localStorage.removeItem('tss_last_uid'); } catch {}
  try { window.location.reload(); return; } catch {}
  // Reset login form so it can be re-upgraded
  const loginEl = document.getElementById('loginPage');
  if (loginEl) delete loginEl.dataset.upgraded;
  showLoginPage();
}

/**
 * Google OAuth sign in
 */
// Log a Google-sign-in diagnostic to client_errors so it can be read remotely.
async function _reportGoogle(m) {
  try {
    const sb = getSupabase();
    if (!sb) return;
    await sb.from('client_errors').insert({
      message: ('[google-signin v1.5.84] ' + m).slice(0, 1000),
      source: 'google-signin',
      app_version: '1.5.84',
      user_agent: (navigator.userAgent || '').slice(0, 500),
      url: (location.href || '').slice(0, 500)
    });
  } catch (_) {}
}

export async function loginWithGoogle() {
  const sb = getSupabase();
  if (!sb) { showToast('Supabase not initialized', 'error'); return; }

  // NATIVE ANDROID: show the OS "Choose an account" picker (the phone's saved
  // Google accounts) → hand the id-token to Supabase. No browser, one tap.
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const GoogleAuth = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GoogleAuth;
  if (isNative && GoogleAuth) {
    try {
      try { await GoogleAuth.initialize(); } catch (_) {}
      const res = await GoogleAuth.signIn();
      const idToken = (res && (res.authentication?.idToken || res.idToken)) || null;
      if (!idToken) {
        _reportGoogle('signIn ok but no idToken; keys=' + Object.keys(res || {}).join(','));
        showToast('Google: no token returned (server client ID?)', 'error');
        return;
      }
      const { error } = await sb.auth.signInWithIdToken({ provider: 'google', token: idToken });
      if (error) {
        _reportGoogle('signInWithIdToken rejected: ' + error.message);
        showToast('Login rejected: ' + error.message, 'error');
        return;
      }
      return; // onAuthStateChange(SIGNED_IN) loads data + boots the app
    } catch (e) {
      const msg = String((e && (e.message || e.code || e.error)) || JSON.stringify(e || {}) || '');
      _reportGoogle('native signIn threw: ' + msg);
      // Surface the real error (12501/10/etc.) instead of dumping into a browser
      // flow that can't return to the app.
      showToast('Google sign-in error: ' + (msg || 'unknown'), 'error');
      return;
    }
  }

  const isDesktop = window.location.protocol === 'file:';
  const isCapacitor = navigator.userAgent.includes('TrueSiteSync-Android');

  const opts = { provider: 'google' };
  if (isCapacitor) {
    // Capacitor: redirect back to the app's https://localhost URL
    opts.options = { redirectTo: window.location.origin + '/' };
  } else if (!isDesktop) {
    opts.options = { redirectTo: window.location.origin + window.location.pathname };
  }

  const { error } = await sb.auth.signInWithOAuth(opts);
  if (error) {
    showToast('Google sign-in failed: ' + error.message, 'error');
  }
}

// Legacy wrapper for backward compat (used by old onclick handlers)
export function loginUser(username, password) {
  // This is now async — but kept for onclick wiring
  // Real auth goes through handleLogin
  const user = (state.rbacUsers || []).find(u =>
    u.username === username && u.password === password && u.active
  );
  if (!user) return false;
  sessionStorage.setItem('mes_current_user', JSON.stringify({ userId: user.id, loginAt: new Date().toISOString() }));
  return user;
}

// ═══════════════════════════════════════════════
//  ACCESS CHECK
// ═══════════════════════════════════════════════

/** Country gate (countryRules.js) — some modules exist only in some countries.
 *  Read via window so a stale cached module can never break app start-up. */
function _countryAllows(viewId) { return typeof window.countryAllows !== 'function' || window.countryAllows(viewId); }
/** Business-type gate (businessMode.js): Shop / Manufacturing hide construction modules. */
function _modeAllows(viewId) { return typeof window.businessModeAllows !== 'function' || window.businessModeAllows(viewId); }

export function hasAccess(viewId) {
  const user = getCurrentUser();
  if (!user) return false;
  if (!_countryAllows(viewId)) return false;
  if (!_modeAllows(viewId)) return false;
  if (isFullAccessRole(user.role)) return true;
  // Hub launchers are always viewable; the real modules behind each tile stay gated.
  if (['projectsHome','salesHubView','purchaseHubView','financeHubView','systemHubView','calcView'].includes(viewId)) return true;
  // Staff Attendance: everyone checks themselves in; the team board / approvals are gated inside.
  if (viewId === 'staffAttView') return true;
  const role = (state.rbacRoles || {})[user.role];
  if (!role) return false;
  return (role.permissions || []).includes(viewId);
}

export function enforceAccess(viewId) {
  if (!isLoggedIn()) { showLoginPage(); return false; }
  if (viewId === 'projectsHome') return true;
  if (!_countryAllows(viewId)) {
    showToast('This module is not used in your country — change the country in Settings to enable it', 'info');
    return false;
  }
  if (!_modeAllows(viewId)) {
    showToast('This module is not part of your business type — change it in Settings → Business Type', 'info');
    return false;
  }
  if (!hasAccess(viewId)) {
    showToast('Access denied — you do not have permission for this module', 'error');
    return false;
  }
  return true;
}

export function hideRestrictedSidebar() {
  const user = getCurrentUser();
  if (!user) { try { window.applyBusinessModeUI?.(); } catch {} return; }
  document.querySelectorAll('[data-target]').forEach(btn => {
    const viewId = btn.dataset.target;
    if (viewId === 'projectsHome') return;
    if (!_countryAllows(viewId) || !_modeAllows(viewId)) { btn.style.display = 'none'; return; }
    if (isFullAccessRole(user.role)) { btn.style.display = ''; return; }
    const role = (state.rbacRoles || {})[user.role];
    const allowed = role && role.permissions && role.permissions.includes(viewId);
    btn.style.display = allowed ? '' : 'none';
  });
  document.querySelectorAll('aside nav p').forEach(header => {
    const next = header.nextElementSibling;
    if (!next) return;
    if (next.classList && next.classList.contains('sidebar-dropdown')) {
      const visibleBtns = next.querySelectorAll('[data-target]');
      const anyVisible = Array.from(visibleBtns).some(b => b.style.display !== 'none');
      header.style.display = anyVisible ? '' : 'none';
    }
  });
  try { window.applyBusinessModeUI?.(); } catch {}
}

// ═══════════════════════════════════════════════
//  LOGIN PAGE
// ═══════════════════════════════════════════════

export function showLoginPage() {
  const appEl = document.getElementById('appContainer');
  const loginEl = document.getElementById('loginPage');
  if (appEl) appEl.style.display = 'none';
  if (loginEl) {
    loginEl.style.display = 'flex';
    // Update login form for Supabase auth
    _upgradeLoginForm();
    setTimeout(() => { const el = document.getElementById('loginEmail'); if (el) el.focus(); }, 100);
  }
}

function _upgradeLoginForm() {
  const loginEl = document.getElementById('loginPage');
  if (!loginEl || loginEl.dataset.upgraded) return;
  loginEl.dataset.upgraded = 'true';

  loginEl.innerHTML = `
    <div style="width:420px;background:#fff;border-radius:24px;padding:44px 40px;box-shadow:0 25px 60px rgba(0,0,0,.4);">
      <div style="text-align:center;margin-bottom:28px;">
        <img src="assets/logo.png" alt="True Site Sync" style="display:block;width:84px;height:84px;object-fit:contain;border-radius:16px;margin:0 auto 12px;">
        <h2 style="font-size:22px;font-weight:800;color:#0f172a;margin:0 0 4px;">Welcome to True Site Sync</h2>
        <p style="font-size:13px;color:#64748b;margin:0;" id="loginSubtitle">Sign in to your account</p>
      </div>

      <div id="loginError" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#dc2626;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;margin-bottom:16px;text-align:center;"></div>
      <div id="loginSuccess" style="display:none;background:#fff3ea;border:1px solid #fdd9be;color:#c2401c;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;margin-bottom:16px;text-align:center;"></div>

      <!-- Email/Password Form -->
      <form id="signInForm" onsubmit="return window._rbacSubmitLogin(event)">
        <div id="signupNameField" style="display:none;margin-bottom:14px;">
          <label style="display:block;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Full Name</label>
          <input type="text" id="signupName" style="width:100%;padding:12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;transition:border .15s;" placeholder="Your full name" onfocus="this.style.borderColor='#3b82f6'" onblur="this.style.borderColor='#e2e8f0'">
        </div>
        <div id="signupPhoneField" style="display:none;margin-bottom:14px;">
          <label style="display:block;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Phone Number</label>
          <div style="display:flex;align-items:stretch;">
            <span style="display:flex;align-items:center;padding:0 12px;border:2px solid #e2e8f0;border-right:none;border-radius:12px 0 0 12px;background:#f8fafc;font-size:14px;font-weight:700;color:#475569;">+91</span>
            <input type="tel" id="signupPhone" maxlength="10" inputmode="numeric" style="width:100%;padding:12px 14px;border:2px solid #e2e8f0;border-radius:0 12px 12px 0;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;transition:border .15s;" placeholder="10-digit mobile" oninput="this.value=this.value.replace(/[^0-9]/g,'')" onfocus="this.style.borderColor='#3b82f6'" onblur="this.style.borderColor='#e2e8f0'">
          </div>
        </div>
        <div style="margin-bottom:14px;">
          <label style="display:block;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Email</label>
          <input type="email" id="loginEmail" name="email" autocomplete="email" inputmode="email" style="width:100%;padding:12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;transition:border .15s;" placeholder="your@email.com" onfocus="this.style.borderColor='#3b82f6'" onblur="this.style.borderColor='#e2e8f0'">
        </div>
        <div style="margin-bottom:22px;">
          <label style="display:block;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Password</label>
          <div style="position:relative;">
            <input type="password" id="loginPassword" name="password" autocomplete="current-password" style="width:100%;padding:12px 46px 12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;transition:border .15s;" placeholder="Min. 6 characters" onfocus="this.style.borderColor='#3b82f6'" onblur="this.style.borderColor='#e2e8f0'">
            ${_pwEyeBtn('loginPwToggle')}
          </div>
        </div>
        <div id="forgotPwRow" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:-12px;margin-bottom:16px;">
          <label style="display:inline-flex;align-items:center;gap:7px;font-size:11px;color:#475569;font-weight:600;cursor:pointer;user-select:none;">
            <input type="checkbox" id="keepSignedIn" ${isKeepSignedIn() ? 'checked' : ''} onchange="window._rbacSetKeepSignedIn(this.checked)" style="width:15px;height:15px;accent-color:#DD3B1B;cursor:pointer;">
            Keep me signed in
          </label>
          <a href="#" onclick="window._rbacForgotPassword();return false;" style="font-size:11px;color:#3b82f6;font-weight:600;text-decoration:none;">Forgot password?</a>
        </div>
        <button id="loginBtn" type="submit" style="width:100%;padding:14px;background:linear-gradient(135deg,#F0542B,#DD3B1B);color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;box-shadow:0 4px 14px rgba(59,130,246,.35);transition:opacity .15s;" onmouseover="this.style.opacity='0.92'" onmouseout="this.style.opacity='1'">Sign In</button>
        <p style="text-align:center;margin-top:18px;font-size:12px;color:#64748b;">
          <span id="authToggleText">Don't have an account?</span>
          <a href="#" onclick="window._rbacToggleAuth();return false;" style="color:#3b82f6;font-weight:700;text-decoration:none;margin-left:4px;" id="authToggleLink">Create Account</a>
        </p>
      </form>

      <!-- Sync indicator -->
      <div id="loginSyncStatus" style="display:none;text-align:center;margin-top:14px;">
        <div style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#3b82f6;font-weight:600;">
          <svg style="width:14px;height:14px;animation:spin 1s linear infinite;" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="30 60"/></svg>
          <span id="syncStatusText">Syncing your data...</span>
        </div>
      </div>
    </div>
    <style>@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
    /* Hide Edge/IE native reveal & clear glyphs so the custom eye toggle isn't doubled on Windows (.exe wrapper uses Edge WebView2). */
    #loginPassword::-ms-reveal,#loginPassword::-ms-clear{display:none;}</style>
  `;
  _applyInviteContext();
}

/**
 * Submit handler for the login <form>. Keeps native "Save password?" / autofill
 * (real form + submit button) while routing through the existing handleLogin()
 * — no validation, error or loading logic changes. Always returns false so the
 * page never navigates, even if handleLogin throws synchronously.
 */
function _rbacSubmitLogin(e) {
  if (e && e.preventDefault) e.preventDefault();
  try { if (typeof window._rbacHandleLogin === 'function') window._rbacHandleLogin(); }
  catch (err) { console.error('[auth] login submit', err); }
  return false;
}
window._rbacSubmitLogin = _rbacSubmitLogin;

/** Reusable Show/Hide eye toggle button markup. Placed as the last child of a
 *  position:relative wrapper whose first <input> is the password field. Used by
 *  the login form and the reset-password forms so behaviour is identical. */
function _pwEyeBtn(id) {
  const idAttr = id ? ` id="${id}"` : '';
  return `<button type="button"${idAttr} onclick="window._rbacTogglePw(this)" aria-label="Show password" aria-pressed="false" title="Show password" style="position:absolute;top:50%;right:6px;transform:translateY(-50%);width:40px;height:40px;display:flex;align-items:center;justify-content:center;background:transparent;border:none;border-radius:8px;color:#64748b;cursor:pointer;padding:0;" onmouseover="this.style.color='#3b82f6'" onmouseout="this.style.color='#64748b'" onfocus="this.style.outline='2px solid #3b82f6';this.style.outlineOffset='1px'" onblur="this.style.outline='none'"><span data-pw-eye aria-hidden="true" style="display:flex;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg></span><span data-pw-eyeoff aria-hidden="true" style="display:none;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg></span></button>`;
}
window._pwEyeBtn = _pwEyeBtn;

/** Persist the "Keep me signed in" preference (non-sensitive boolean). Chosen
 *  before sign-in, it routes the Supabase token to localStorage (keep) vs
 *  sessionStorage (clear on browser close) — see database/supabase.js. */
function _rbacSetKeepSignedIn(checked) { setKeepSignedIn(!!checked); }
window._rbacSetKeepSignedIn = _rbacSetKeepSignedIn;

/** Show/Hide password eye toggle. Reusable across the login, signup and reset
 *  password fields: finds the <input> inside the button's relative wrapper.
 *  Flips type between password/text, swaps Eye↔Eye-Off, updates ARIA, keeps the
 *  caret & focus. type="button" means it never submits the form. */
function _rbacTogglePw(btn) {
  if (!btn) return;
  const inp = btn.parentElement && btn.parentElement.querySelector('input');
  if (!inp) return;
  const reveal = inp.type === 'password';
  inp.type = reveal ? 'text' : 'password';
  btn.setAttribute('aria-pressed', reveal ? 'true' : 'false');
  btn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
  btn.setAttribute('title', reveal ? 'Hide password' : 'Show password');
  const eye = btn.querySelector('[data-pw-eye]'), off = btn.querySelector('[data-pw-eyeoff]');
  if (eye) eye.style.display = reveal ? 'none' : 'flex';
  if (off) off.style.display = reveal ? 'flex' : 'none';
  const pos = inp.value.length;
  inp.focus();
  try { inp.setSelectionRange(pos, pos); } catch {}
}
window._rbacTogglePw = _rbacTogglePw;

/** Force the login password back to masked state (on successful login) so it is
 *  never left revealed if the user signs out and returns to this cached form. */
function _rbacResetPwReveal() {
  const inp = document.getElementById('loginPassword');
  if (inp) inp.type = 'password';
  const btn = document.getElementById('loginPwToggle');
  if (!btn) return;
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('aria-label', 'Show password');
  btn.setAttribute('title', 'Show password');
  const eye = btn.querySelector('[data-pw-eye]'), off = btn.querySelector('[data-pw-eyeoff]');
  if (eye) eye.style.display = 'flex';
  if (off) off.style.display = 'none';
}
window._rbacResetPwReveal = _rbacResetPwReveal;

/**
 * If the page was opened from a shared invite link
 * (…/app.html?invite=<org>&e=<email>&n=<orgName>), show a welcome banner and
 * pre-fill the email so the teammate signs in with the invited address — which
 * is what accept_pending_invites() matches on to join them to the org.
 */
function _applyInviteContext() {
  let p;
  try { p = new URLSearchParams(window.location.search); } catch { return; }
  if (!p.get('invite')) return;
  const email = (p.get('e') || '').trim();
  const orgName = (p.get('n') || '').trim();
  const emailEl = document.getElementById('loginEmail');
  if (email && emailEl) emailEl.value = email;
  const sub = document.getElementById('loginSubtitle');
  if (sub) sub.innerHTML = `You've been invited to join <b>${_escLogin(orgName || 'a team')}</b>`;
  const ok = document.getElementById('loginSuccess');
  if (ok) {
    ok.style.display = 'block';
    ok.innerHTML = `🎉 Sign in${email ? ' with <b>' + _escLogin(email) + '</b>' : ''} to join ${_escLogin(orgName || 'the team')} and share their live data.`;
  }
}
function _escLogin(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

let _isSignupMode = false;

export function toggleAuthMode() {
  _isSignupMode = !_isSignupMode;
  const nameField = document.getElementById('signupNameField');
  const phoneField = document.getElementById('signupPhoneField');
  const subtitle = document.getElementById('loginSubtitle');
  const btn = document.getElementById('loginBtn');
  const toggleText = document.getElementById('authToggleText');
  const toggleLink = document.getElementById('authToggleLink');
  const errEl = document.getElementById('loginError');
  const successEl = document.getElementById('loginSuccess');

  if (errEl) errEl.style.display = 'none';
  if (successEl) successEl.style.display = 'none';
  const forgotRow = document.getElementById('forgotPwRow');

  if (_isSignupMode) {
    if (nameField) nameField.style.display = '';
    if (phoneField) phoneField.style.display = '';
    if (forgotRow) forgotRow.style.display = 'none';
    if (subtitle) subtitle.textContent = 'Create a new account';
    if (btn) btn.textContent = 'Create Account';
    if (toggleText) toggleText.textContent = 'Already have an account?';
    if (toggleLink) toggleLink.textContent = 'Sign In';
  } else {
    if (forgotRow) forgotRow.style.display = '';
    if (nameField) nameField.style.display = 'none';
    if (phoneField) phoneField.style.display = 'none';
    if (subtitle) subtitle.textContent = 'Sign in to your account';
    if (btn) btn.textContent = 'Sign In';
    if (toggleText) toggleText.textContent = "Don't have an account?";
    if (toggleLink) toggleLink.textContent = 'Create Account';
  }
}

function _showConfirmationScreen(email) {
  const loginEl = document.getElementById('loginPage');
  if (!loginEl) return;

  loginEl.innerHTML = `
    <div style="width:420px;background:#fff;border-radius:24px;padding:44px 40px;box-shadow:0 25px 60px rgba(0,0,0,.4);text-align:center;">
      <div style="width:64px;height:64px;background:linear-gradient(135deg,#f2802a,#c2401c);border-radius:50%;display:inline-flex;align-items:center;justify-content:center;margin-bottom:20px;">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
      </div>
      <h2 style="font-size:20px;font-weight:800;color:#0f172a;margin:0 0 8px;">Check Your Email</h2>
      <p style="font-size:14px;color:#64748b;margin:0 0 6px;line-height:1.5;">We've sent a confirmation link to</p>
      <p style="font-size:15px;font-weight:700;color:#1e3a8a;margin:0 0 24px;word-break:break-all;">${email}</p>
      <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:16px;margin-bottom:18px;text-align:left;">
        <p style="font-size:12px;color:#1e3a8a;font-weight:700;margin:0 0 8px;">Enter the 6-digit code from the email</p>
        <input id="signupOtp" type="text" inputmode="numeric" maxlength="8" placeholder="Enter code" style="width:100%;padding:12px 14px;border:2px solid #e2e8f0;border-radius:10px;font-size:18px;font-weight:700;letter-spacing:4px;text-align:center;outline:none;box-sizing:border-box;margin-bottom:10px;" onkeydown="if(event.key==='Enter')window._rbacVerifySignupOtp('${email}')">
        <button onclick="window._rbacVerifySignupOtp('${email}')" id="otpVerifyBtn" style="width:100%;padding:12px;background:linear-gradient(135deg,#F0542B,#DD3B1B);color:#fff;border:none;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;">Verify &amp; Continue</button>
        <p style="font-size:10px;color:#94a3b8;margin:8px 0 0;text-align:center;">…or just click the confirmation link in the email.</p>
      </div>
      <p style="font-size:11px;color:#94a3b8;margin:0 0 16px;">Didn't receive it? Check spam or</p>
      <button onclick="window._rbacResendConfirmation('${email}')" id="resendBtn" style="background:none;border:2px solid #e2e8f0;border-radius:10px;padding:10px 20px;font-size:13px;font-weight:600;color:#3b82f6;cursor:pointer;transition:all .15s;" onmouseover="this.style.borderColor='#3b82f6';this.style.background='#eff6ff'" onmouseout="this.style.borderColor='#e2e8f0';this.style.background='none'">Resend Confirmation Email</button>
      <div style="margin-top:20px;border-top:1px solid #e2e8f0;padding-top:16px;">
        <a href="#" onclick="window._rbacBackToLogin();return false;" style="font-size:12px;color:#64748b;text-decoration:none;font-weight:600;">&#8592; Back to Sign In</a>
      </div>
    </div>
  `;
}

export async function resendConfirmation(email) {
  const sb = getSupabase();
  if (!sb) return;
  const btn = document.getElementById('resendBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; btn.style.opacity = '0.6'; }

  try {
    const { error } = await sb.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname }
    });
    if (error) {
      showToast('Failed to resend: ' + error.message, 'error');
    } else {
      showToast('Confirmation email resent!', 'success');
    }
  } catch {
    showToast('Could not resend email. Try again later.', 'error');
  }
  if (btn) { btn.disabled = false; btn.textContent = 'Resend Confirmation Email'; btn.style.opacity = '1'; }
}

export function backToLogin() {
  const loginEl = document.getElementById('loginPage');
  if (loginEl) {
    loginEl.dataset.upgraded = '';
    _isSignupMode = false;
    _upgradeLoginForm();
    setTimeout(() => { const el = document.getElementById('loginEmail'); if (el) el.focus(); }, 100);
  }
}

/** Verify the 6-digit signup email OTP and log the user in. */
export async function verifySignupOtp(email) {
  const sb = getSupabase();
  if (!sb) return;
  const token = (document.getElementById('signupOtp')?.value || '').trim();
  if (token.length < 6) { showToast('Enter the 6-digit code', 'error'); return; }
  const btn = document.getElementById('otpVerifyBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; btn.style.opacity = '0.7'; }
  try {
    let { error } = await sb.auth.verifyOtp({ email, token, type: 'signup' });
    if (error) { const r = await sb.auth.verifyOtp({ email, token, type: 'email' }); if (r.error) throw error; }
    const { data: { user } } = await sb.auth.getUser();
    if (user) { _cachedUser = _mapSupabaseUser(user); _ensureRbacUser(user); }
    if (await _claimOrReload(user?.id)) return;
    try { await pushAllToCloud(); } catch {}
    if (typeof window._bootApp === 'function') window._bootApp();
    showToast('Email verified — welcome!', 'success');
  } catch (e) {
    showToast(e.message || 'Invalid or expired code. Try again.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Verify & Continue'; btn.style.opacity = '1'; }
  }
}

/** Send a password-reset email to the address in the login form. */
// Email of the account currently going through a code-based password reset.
let _recoveryEmail = '';

export function forgotPassword() {
  // Open the self-contained reset screen (prefill the email if already typed).
  const prefill = (document.getElementById('loginEmail')?.value || '').trim();
  showPasswordResetCodeScreen(prefill);
}

/** Self-contained reset screen: enter email → send code → enter code + new password. */
export function showPasswordResetCodeScreen(prefillEmail) {
  const loginEl = document.getElementById('loginPage');
  const app = document.getElementById('appContainer');
  if (app) app.style.display = 'none';
  if (!loginEl) return;
  loginEl.dataset.upgraded = '';
  loginEl.style.display = 'flex';
  const inp = 'width:100%;padding:12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;margin-bottom:12px;';
  loginEl.innerHTML = `
    <div style="width:420px;background:#fff;border-radius:24px;padding:44px 40px;box-shadow:0 25px 60px rgba(0,0,0,.4);">
      <div style="text-align:center;margin-bottom:20px;">
        <img src="assets/logo.png" alt="True Site Sync" style="display:block;width:72px;height:72px;object-fit:contain;border-radius:14px;margin:0 auto 12px;">
        <h2 style="font-size:20px;font-weight:800;color:#0f172a;margin:0 0 6px;">Reset Your Password</h2>
        <p style="font-size:13px;color:#64748b;margin:0;">Enter your email to get a 6-digit reset code.</p>
      </div>
      <div id="prError" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#dc2626;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;margin-bottom:14px;text-align:center;"></div>
      <div id="prHint" style="display:none;background:#fff3ea;border:1px solid #fdd9be;color:#c2401c;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;margin-bottom:14px;text-align:center;"></div>
      <input id="prEmail" type="email" placeholder="your@email.com" value="${(prefillEmail || '').replace(/"/g, '&quot;')}" style="${inp}" onkeydown="if(event.key==='Enter')window._rbacSendResetCode()">
      <button id="prSendBtn" onclick="window._rbacSendResetCode()" style="width:100%;padding:13px;background:linear-gradient(135deg,#d6402c,#ef8420);color:#fff;border:none;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:18px;">Send Reset Code</button>
      <div style="border-top:1px solid #f1f5f9;padding-top:16px;">
        <input id="prCode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="6-digit code from email" style="${inp}text-align:center;letter-spacing:4px;font-size:18px;font-weight:700;">
        <div style="position:relative;"><input id="prPass" type="password" autocomplete="new-password" placeholder="New password (min 6)" style="${inp}padding-right:46px;">${_pwEyeBtn()}</div>
        <div style="position:relative;"><input id="prPass2" type="password" autocomplete="new-password" placeholder="Confirm new password" style="${inp}margin-bottom:18px;padding-right:46px;" onkeydown="if(event.key==='Enter')window._rbacResetWithCode()">${_pwEyeBtn()}</div>
        <button id="prBtn" onclick="window._rbacResetWithCode()" style="width:100%;padding:14px;background:linear-gradient(135deg,#F0542B,#DD3B1B);color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;">Update Password</button>
      </div>
      <p style="text-align:center;margin:16px 0 0;"><a href="#" onclick="window._rbacShowLogin&&window._rbacShowLogin();return false;" style="font-size:12px;color:#64748b;font-weight:600;text-decoration:none;">Back to sign in</a></p>
    </div>`;
  setTimeout(() => document.getElementById('prEmail')?.focus(), 50);
}

/** Send the recovery code email to the address in the reset screen. */
export async function sendResetCode() {
  const sb = getSupabase();
  if (!sb) return;
  const email = (document.getElementById('prEmail')?.value || '').trim();
  const err = document.getElementById('prError');
  const hint = document.getElementById('prHint');
  const showErr = m => { if (err) { err.textContent = m; err.style.display = 'block'; } if (hint) hint.style.display = 'none'; };
  if (err) err.style.display = 'none';
  if (!/^.+@.+\..+$/.test(email)) return showErr('Enter a valid email address');
  const btn = document.getElementById('prSendBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; btn.style.opacity = '0.7'; }
  try {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
    if (error) throw error;
    _recoveryEmail = email;
    if (hint) { hint.textContent = '✅ Code sent to ' + email + '. Enter it below with your new password.'; hint.style.display = 'block'; }
    if (btn) { btn.textContent = 'Resend Code'; btn.disabled = false; btn.style.opacity = '1'; }
    document.getElementById('prCode')?.focus();
  } catch (e) {
    showErr(e.message || 'Could not send reset email. Please try again.');
    if (btn) { btn.disabled = false; btn.textContent = 'Send Reset Code'; btn.style.opacity = '1'; }
  }
}

/** Verify the emailed recovery code, then set the new password and sign in. */
export async function resetWithCode() {
  const sb = getSupabase();
  if (!sb) return;
  const email = (document.getElementById('prEmail')?.value || '').trim() || _recoveryEmail;
  const code = (document.getElementById('prCode')?.value || '').trim();
  const p1 = document.getElementById('prPass')?.value || '';
  const p2 = document.getElementById('prPass2')?.value || '';
  const err = document.getElementById('prError');
  const showErr = m => { if (err) { err.textContent = m; err.style.display = 'block'; } };
  if (err) err.style.display = 'none';
  if (!email) return showErr('Enter your email and tap "Send Reset Code" first');
  if (code.length < 6) return showErr('Enter the 6-digit code from your email');
  if (p1.length < 6) return showErr('Password must be at least 6 characters');
  if (p1 !== p2) return showErr('Passwords do not match');
  const btn = document.getElementById('prBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; btn.style.opacity = '0.7'; }
  try {
    const { error: vErr } = await sb.auth.verifyOtp({ email, token: code, type: 'recovery' });
    if (vErr) throw vErr;
    const { error } = await sb.auth.updateUser({ password: p1 });
    if (error) throw error;
    const { data: { user } } = await sb.auth.getUser();
    if (user) { _cachedUser = _mapSupabaseUser(user); _ensureRbacUser(user); }
    if (await _claimOrReload(user?.id)) return;
    showToast('Password updated — signed in!', 'success');
    try { await loadFromCloud(); } catch {}
    if (typeof window._bootApp === 'function') window._bootApp();
  } catch (e) {
    showErr(e.message || 'Invalid or expired code. Request a new one.');
    if (btn) { btn.disabled = false; btn.textContent = 'Update Password'; btn.style.opacity = '1'; }
  }
}

/** Shown when the user returns from a password-reset email (PASSWORD_RECOVERY). */
export function showPasswordResetScreen() {
  const loginEl = document.getElementById('loginPage');
  const app = document.getElementById('appContainer');
  if (app) app.style.display = 'none';
  if (!loginEl) return;
  loginEl.dataset.upgraded = '';
  loginEl.style.display = 'flex';
  loginEl.innerHTML = `
    <div style="width:420px;background:#fff;border-radius:24px;padding:44px 40px;box-shadow:0 25px 60px rgba(0,0,0,.4);">
      <h2 style="font-size:20px;font-weight:800;color:#0f172a;margin:0 0 6px;text-align:center;">Set a New Password</h2>
      <p style="font-size:13px;color:#64748b;margin:0 0 22px;text-align:center;">Enter a new password for your account.</p>
      <div id="prError" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#dc2626;padding:10px 14px;border-radius:10px;font-size:12px;font-weight:600;margin-bottom:16px;text-align:center;"></div>
      <div style="position:relative;"><input id="prPass" type="password" autocomplete="new-password" placeholder="New password (min 6)" style="width:100%;padding:12px 46px 12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;margin-bottom:12px;">${_pwEyeBtn()}</div>
      <div style="position:relative;"><input id="prPass2" type="password" autocomplete="new-password" placeholder="Confirm new password" style="width:100%;padding:12px 46px 12px 14px;border:2px solid #e2e8f0;border-radius:12px;font-size:14px;font-weight:600;outline:none;box-sizing:border-box;margin-bottom:18px;" onkeydown="if(event.key==='Enter')window._rbacSubmitNewPassword()">${_pwEyeBtn()}</div>
      <button id="prBtn" onclick="window._rbacSubmitNewPassword()" style="width:100%;padding:14px;background:linear-gradient(135deg,#F0542B,#DD3B1B);color:#fff;border:none;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;">Update Password</button>
    </div>`;
}

/** Apply the new password (during a recovery session) and enter the app. */
export async function submitNewPassword() {
  const sb = getSupabase();
  if (!sb) return;
  const p1 = document.getElementById('prPass')?.value || '';
  const p2 = document.getElementById('prPass2')?.value || '';
  const err = document.getElementById('prError');
  const showErr = m => { if (err) { err.textContent = m; err.style.display = 'block'; } };
  if (p1.length < 6) return showErr('Password must be at least 6 characters');
  if (p1 !== p2) return showErr('Passwords do not match');
  const btn = document.getElementById('prBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; btn.style.opacity = '0.7'; }
  try {
    const { error } = await sb.auth.updateUser({ password: p1 });
    if (error) throw error;
    const { data: { user } } = await sb.auth.getUser();
    if (user) { _cachedUser = _mapSupabaseUser(user); _ensureRbacUser(user); }
    // Strip the recovery token from the URL before a possible reload below.
    try { history.replaceState(null, '', window.location.pathname); } catch {}
    if (await _claimOrReload(user?.id)) return;
    showToast('Password updated — signed in!', 'success');
    // Strip the recovery token from the URL so a refresh doesn't re-enter recovery mode.
    try { history.replaceState(null, '', window.location.pathname); } catch {}
    try { await loadFromCloud(); } catch {}
    if (typeof window._bootApp === 'function') window._bootApp();
  } catch (e) {
    showErr(e.message || 'Could not update password.');
    if (btn) { btn.disabled = false; btn.textContent = 'Update Password'; btn.style.opacity = '1'; }
  }
}

// Self-register (cache-safe — avoids new named imports in app.js).
if (typeof window !== 'undefined') {
  window._rbacVerifySignupOtp = verifySignupOtp;
  window._rbacForgotPassword = forgotPassword;
  window._rbacShowPasswordReset = showPasswordResetScreen;
  window._rbacSubmitNewPassword = submitNewPassword;
  window._rbacResetWithCode = resetWithCode;
  window._rbacSendResetCode = sendResetCode;
  window._rbacShowPasswordResetCode = showPasswordResetCodeScreen;
  window._rbacShowLogin = showLoginPage;
}

export async function handleLogin() {
  const email = (document.getElementById('loginEmail')?.value || '').trim();
  const password = document.getElementById('loginPassword')?.value || '';
  const errEl = document.getElementById('loginError');
  const successEl = document.getElementById('loginSuccess');
  const syncEl = document.getElementById('loginSyncStatus');
  const btn = document.getElementById('loginBtn');

  if (errEl) errEl.style.display = 'none';
  if (successEl) successEl.style.display = 'none';

  if (!email || !password) {
    if (errEl) { errEl.textContent = 'Enter email and password'; errEl.style.display = 'block'; }
    return;
  }
  if (password.length < 6) {
    if (errEl) { errEl.textContent = 'Password must be at least 6 characters'; errEl.style.display = 'block'; }
    return;
  }
  // Phone is mandatory when creating a new account
  const signupPhone = (document.getElementById('signupPhone')?.value || '').replace(/[^0-9]/g, '');
  if (_isSignupMode && signupPhone.length !== 10) {
    if (errEl) { errEl.textContent = 'Enter a valid 10-digit phone number'; errEl.style.display = 'block'; }
    return;
  }

  // Disable button during auth
  if (btn) { btn.disabled = true; btn.textContent = _isSignupMode ? 'Creating...' : 'Signing in...'; btn.style.opacity = '0.7'; }

  try {
    if (_isSignupMode) {
      const displayName = document.getElementById('signupName')?.value?.trim() || '';
      const result = await signupUserSupabase(email, password, displayName, '+91' + signupPhone);

      if (result.error) {
        if (errEl) { errEl.textContent = result.error; errEl.style.display = 'block'; }
        return;
      }
      if (result.needsConfirmation) {
        // Show email confirmation UI
        _showConfirmationScreen(result.email);
        return;
      }
      // Auto-logged in after signup
      if (syncEl) syncEl.style.display = '';
      const syncText = document.getElementById('syncStatusText');
      if (syncText) syncText.textContent = 'Setting up your workspace...';

      // A brand-new account must never inherit what another account left on
      // this device — otherwise the push below would seed the new workspace
      // with the other account's clients/projects.
      if (await _claimOrReload()) return;

      // CRITICAL — pull the company's data FIRST. If this account was invited into
      // an existing organization, that org already has data we must ADOPT, never
      // overwrite with this new user's empty local state. Only seed the cloud
      // (bulk push) when nothing came back, i.e. this is a brand-new org.
      let joinedExisting = false;
      try {
        joinedExisting = await Promise.race([loadFromCloud(), new Promise(r => setTimeout(() => r(false), 10000))]);
      } catch (e) { console.warn('[auth] cloud load failed:', e); }
      if (!joinedExisting) {
        if (syncText) syncText.textContent = 'Creating your workspace...';
        try { await Promise.race([pushAllToCloud(), new Promise(r => setTimeout(r, 6000))]); } catch (e) { console.warn('[auth] initial push failed:', e); }
      } else if (syncText) {
        syncText.textContent = 'Joined your team — loading company data...';
      }

      _rbacResetPwReveal();
      if (typeof window._bootApp === 'function') window._bootApp();
      showToast(`Welcome, ${result.user.name}! Your account is ready.`, 'success');
    } else {
      const result = await loginUserSupabase(email, password);

      if (result.error) {
        if (errEl) { errEl.textContent = result.error; errEl.style.display = 'block'; }
        return;
      }

      // Show sync status
      if (syncEl) syncEl.style.display = '';

      // Different account than the data cached on this device? Wipe it first.
      if (await _claimOrReload()) return;

      // Pull cloud data — but never hang the login if org resolution stalls.
      let hadCloud = false;
      try { hadCloud = await Promise.race([loadFromCloud(), new Promise(r => setTimeout(() => r(false), 10000))]); } catch (e) { console.warn('[auth] cloud load failed:', e); }
      if (hadCloud) {
        const syncText = document.getElementById('syncStatusText');
        if (syncText) syncText.textContent = 'Data loaded from cloud!';
      }

      _rbacResetPwReveal();
      if (typeof window._bootApp === 'function') window._bootApp();
      showToast(`Welcome back, ${result.user.name}!`, 'success');
    }
  } catch (e) {
    console.error('[auth]', e);
    if (errEl) { errEl.textContent = 'Connection error. Please try again.'; errEl.style.display = 'block'; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = _isSignupMode ? 'Create Account' : 'Sign In'; btn.style.opacity = '1'; }
  }
}

function _updateUserBadge() {
  const user = getCurrentUser();
  const el = document.getElementById('userBadge');
  if (el && user) {
    el.innerHTML = `<span class="text-[10px] font-bold text-slate-500">${user.name}</span><span class="text-[9px] px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-600 font-bold border border-blue-100">${user.role}</span>`;
    el.classList.remove('hidden');
  }
}

// ═══════════════════════════════════════════════
//  USER & ROLE MANAGEMENT (Master Data)
// ═══════════════════════════════════════════════

// ── Shared directory / matrix primitives (avatar, escape, iOS switch, kebab) ──
function _tsInitials(name) {
  const p = String(name || '').trim().split(/\s+/);
  return (((p[0] || '')[0] || '') + ((p[1] || '')[0] || (p[0] || '')[1] || '')).toUpperCase() || '?';
}
function _esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
/** iOS-style toggle markup. */
function _sw(checked, disabled, onchange) {
  return `<label class="tsw"><input type="checkbox" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="${onchange}"><span class="tsw-track"><span class="tsw-thumb"></span></span></label>`;
}
// Kebab (⋮) action menus — one open at a time, closes on outside click.
function _tsKebabDoc(e) { if (!e.target.closest('.tsd-menu') && !e.target.closest('.tsd-kebab')) window._tsKebabClose(); }
window._tsKebab = function (btn) {
  const menu = btn.nextElementSibling; const open = menu.classList.contains('open');
  document.querySelectorAll('.tsd-menu.open').forEach(m => m.classList.remove('open'));
  if (!open) { menu.classList.add('open'); setTimeout(() => document.addEventListener('mousedown', _tsKebabDoc, true), 0); }
};
window._tsKebabClose = function () {
  document.querySelectorAll('.tsd-menu.open').forEach(m => m.classList.remove('open'));
  document.removeEventListener('mousedown', _tsKebabDoc, true);
};

export function renderUsersRolesPanel() {
  const container = document.getElementById('usersRolesContent');
  if (!container) return;

  const users = state.rbacUsers || [];
  const roles = state.rbacRoles || {};
  const currentUser = getCurrentUser();

  const _allMods = getAccessModules(); const _total = _allMods.length; const _allIds = new Set(_allMods.map(m => m.id));
  const _rolesAcc = Object.keys(roles).filter(r => r !== 'Admin').map(roleName => {
    const role = roles[roleName];
    const viewN = (role.permissions || []).filter(p => _allIds.has(p)).length;
    const sid = roleName.replace(/[^a-zA-Z0-9]/g, '_');
    const summary = viewN === 0 ? 'No access' : (viewN === _total ? 'Full access' : `${viewN} of ${_total} modules`);
    return `<div class="border border-slate-200 rounded-xl overflow-hidden">
      <div class="rbac-role-tab" style="border-radius:0;" onclick="this.parentElement.querySelector('.rbac-body').classList.toggle('hidden');this.querySelector('.role-chev').classList.toggle('rotate-90')">
        <span class="role-chev text-slate-300 text-[11px] transition-transform">&#9654;</span>
        <span class="tsd-avatar sm">${roleName.slice(0, 2).toUpperCase()}</span>
        <div style="flex:1;min-width:0;">
          <div class="font-bold text-sm text-slate-800 truncate">${_esc(roleName)}</div>
          <div id="chipSum_${sid}" class="text-[11px] font-semibold text-slate-400 mt-0.5">${summary}</div>
        </div>
      </div>
      <div class="rbac-body hidden" id="matrix_${sid}">${_renderPermissionMatrix(roleName, role)}</div>
    </div>`;
  }).join('');

  container.innerHTML = `
    <!-- Team directory -->
    <div class="bg-white rounded-2xl shadow-sm border border-slate-200 mb-6 overflow-hidden">
      <div class="flex justify-between items-center px-5 py-4">
        <div>
          <h3 class="font-extrabold text-lg text-slate-800">Team Members</h3>
          <p class="text-[11px] text-slate-400 font-medium">${users.length} ${users.length === 1 ? 'person' : 'people'} with access</p>
        </div>
        <button onclick="window._rbacOpenUserForm()" class="px-3.5 py-2 rounded-xl font-bold text-xs text-white shadow-sm" style="background:var(--brand,#DD3B1B);">+ Add User</button>
      </div>
      <div class="tsd-list border-t border-slate-100">
        ${users.map(u => { const canDel = u.id !== (currentUser ? currentUser.id : null) && u.id !== 'usr_admin'; const isAdmin = u.role === 'Admin'; return `
          <div class="tsd-urow">
            <div class="tsd-avatar">${_tsInitials(u.name)}</div>
            <div style="flex:1 1 150px;min-width:0;">
              <div class="tsd-uname">${_esc(u.name)}</div>
              <div class="tsd-umail">${_esc(u.email || u.username || '')}</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
              <span class="tsd-badge ${isAdmin ? 'admin' : 'role'}">${_esc(u.role)}</span>
              <span class="tsd-badge ${u.supabaseId ? 'cloud' : 'local'}">${u.supabaseId ? 'Cloud' : 'Local'}</span>
              <span class="tsd-badge ${u.active ? 'ok' : 'off'}"><span class="dot"></span>${u.active ? 'Active' : 'Inactive'}</span>
            </div>
            <div style="position:relative;">
              <button class="tsd-kebab" onclick="_tsKebab(this)" aria-label="Actions">&#8942;</button>
              <div class="tsd-menu">
                <button class="tsd-menu-item" onclick="_tsKebabClose();window._rbacOpenUserForm('${u.id}')">&#9998; Edit</button>
                ${canDel ? `<button class="tsd-menu-item danger" onclick="_tsKebabClose();window._rbacDeleteUser('${u.id}')">&#128465; Delete</button>` : ''}
              </div>
            </div>
          </div>`; }).join('') || `<div class="p-6 text-center text-slate-400 text-sm">No team members yet.</div>`}
      </div>
    </div>

    <!-- Role & Access Control -->
    <div class="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-100">
        <div>
          <h3 class="font-extrabold text-lg text-slate-800">Role &amp; Access Control</h3>
          <p class="text-[11px] text-slate-400 font-medium">Exact <b>View</b> / <b>Create</b> / <b>Edit</b> / <b>Delete</b> per module. Admin always has full access.</p>
        </div>
        <div class="flex items-center gap-3">
          <span id="rbacDirtyNote" style="display:none;color:var(--brand,#DD3B1B);" class="text-[11px] font-bold">&#9679; Unsaved changes</span>
          <button id="rbacSaveBtn" onclick="window._rbacSavePermissions()" disabled class="px-4 py-2 rounded-xl font-bold text-xs text-white" style="background:var(--brand,#DD3B1B);opacity:.5;cursor:default;">&#10003; Saved</button>
        </div>
      </div>
      <div class="p-4 space-y-2.5">${_rolesAcc}</div>
    </div>
  `;
}

/** Premium per-role permission matrix: rows = modules (grouped), columns =
 *  View / Edit / Delete with column + group master toggles. */
function _renderPermissionMatrix(roleName, role) {
  const perms = new Set(role.permissions || []);
  const caps = role.caps || {};
  const groups = {};
  getAccessModules().forEach(m => { (groups[m.group] = groups[m.group] || []).push(m); });
  const allIds = getAccessModules().map(m => m.id);
  const rn = roleName.replace(/'/g, "\\'");
  const colAll = fn => allIds.length && allIds.every(fn);
  const cView = colAll(id => perms.has(id));
  const cCreate = colAll(id => perms.has(id) && caps[id]?.create !== false);
  const cEdit = colAll(id => perms.has(id) && caps[id]?.edit !== false);
  const cDel = colAll(id => perms.has(id) && caps[id]?.delete !== false);
  let body = '';
  Object.entries(groups).forEach(([group, modules]) => {
    const gAll = modules.every(m => perms.has(m.id));
    const gEsc = group.replace(/'/g, "\\'");
    body += `<div class="rbac-grp-head"><span>${_esc(group)}</span>${_sw(gAll, false, `window._rbacToggleGroup('${rn}','${gEsc}',this.checked)`)}</div>`;
    modules.forEach(m => {
      const v = perms.has(m.id);
      const cr = v && caps[m.id]?.create !== false;
      const e = v && caps[m.id]?.edit !== false;
      const d = v && caps[m.id]?.delete !== false;
      body += `<div class="rbac-mrow">
        <span class="mlabel">${_esc(m.label)}</span>
        <span class="rbac-cell">${_sw(v, false, `window._rbacTogglePerm('${rn}','${m.id}',this.checked)`)}</span>
        <span class="rbac-cell">${_sw(cr, !v, `window._rbacToggleCap('${rn}','${m.id}','create',this.checked)`)}</span>
        <span class="rbac-cell">${_sw(e, !v, `window._rbacToggleCap('${rn}','${m.id}','edit',this.checked)`)}</span>
        <span class="rbac-cell">${_sw(d, !v, `window._rbacToggleCap('${rn}','${m.id}','delete',this.checked)`)}</span>
      </div>`;
    });
  });
  const colNames = ['View', 'Create', 'Edit', 'Delete'];
  const colKeys = ['view', 'create', 'edit', 'delete'];
  const colState = [cView, cCreate, cEdit, cDel];
  return `<div style="max-height:440px;overflow-y:auto;">
    <div class="rbac-mhead">
      <span class="text-[10px] font-extrabold text-slate-400 uppercase tracking-wide" style="align-self:center;">Module</span>
      ${colKeys.map((k, i) => `<div class="ch"><div>${colNames[i]}</div><div style="margin-top:5px;display:flex;justify-content:center;">${_sw(colState[i], false, `window._rbacToggleColumn('${rn}','${k}',this.checked)`)}</div></div>`).join('')}
    </div>
    ${body}
  </div>`;
}

// ── User CRUD ──

export function openUserForm(userId) {
  const existing = userId ? (state.rbacUsers || []).find(u => u.id === userId) : null;
  const roles = Object.keys(state.rbacRoles || {});

  { const _el = document.getElementById('rbacUserFormModal'); if (_el) _el.remove(); };
  const html = `
    <div id="rbacUserFormModal" class="ef-overlay" onclick="if(event.target===this)window._rbacCloseUserForm()">
      <div class="ef-modal" style="max-width:440px;">
        <div class="ef-header">
          <h3 class="ef-title">${existing ? 'Edit User' : 'Add New User'}</h3>
          <button onclick="window._rbacCloseUserForm()" class="ef-close">&times;</button>
        </div>
        <div class="ef-body">
          <div class="ef-grid">
            <div class="ef-field ef-field-full">
              <label class="ef-label">Full Name *</label>
              <input type="text" id="rbacUserName" class="ef-input" value="${(existing ? existing.name : '') || ''}" placeholder="">
            </div>
            <div class="ef-field">
              <label class="ef-label">Email / Username *</label>
              <input type="text" id="rbacUserUsername" class="ef-input" value="${(existing ? (existing.email || existing.username) : '') || ''}" placeholder="" ${(existing && existing.id === 'usr_admin') ? 'disabled' : ''}>
            </div>
            <div class="ef-field">
              <label class="ef-label">Role *</label>
              <select id="rbacUserRole" class="ef-input">
                ${roles.map(r => `<option value="${r}" ${((existing ? existing.role : '') || '') === r ? 'selected' : ''}>${r}</option>`).join('')}
              </select>
            </div>
            <div class="ef-field">
              <label class="ef-label">Status</label>
              <select id="rbacUserActive" class="ef-input">
                <option value="1" ${(existing ? existing.active !== false : true) ? 'selected' : ''}>Active</option>
                <option value="0" ${(existing && existing.active === false) ? 'selected' : ''}>Inactive</option>
              </select>
            </div>
            <div class="ef-field ef-field-full">
              <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer;">
                <input type="checkbox" id="rbacUserPettyAll" ${existing && existing.can_view_others_petty_cash ? 'checked' : ''} style="accent-color:#2563eb;width:16px;height:16px;margin-top:2px;">
                <span><b style="font-size:13px;color:#0f172a;">View Others' Petty Cash</b>
                  <span style="display:block;font-size:11.5px;color:#64748b;">Off: this user sees only their own petty cash (entries, balances, totals, reports and exports). Owners and admins always see every wallet; supervisors see the people on their sites.</span></span>
              </label>
            </div>
            <div class="ef-field ef-field-full">
              <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer;">
                <input type="checkbox" id="rbacUserTeamAtt" ${existing && existing.can_view_team_attendance ? 'checked' : ''} style="accent-color:#2563eb;width:16px;height:16px;margin-top:2px;">
                <span><b style="font-size:13px;color:#0f172a;">View &amp; Approve Team Staff Attendance</b>
                  <span style="display:block;font-size:11.5px;color:#64748b;">Off: this user sees only their own check-ins. Owners and admins always see the whole team; supervisors see and approve the staff on their sites.</span></span>
              </label>
            </div>
            <div class="ef-field ef-field-full">
              <label class="ef-label">Projects this user can access</label>
              <p style="font-size:11px;color:#94a3b8;margin:-2px 0 6px;">Non-admin users see only the projects checked here. Admins always see every project.</p>
              <div id="rbacUserProjects" style="max-height:160px;overflow:auto;border:1px solid #e2e8f0;border-radius:8px;padding:8px;">
                ${(state.projects || []).length
                  ? (state.projects || []).map(p => {
                      const checked = existing && Array.isArray(p.teamMembers) && p.teamMembers.includes(existing.id);
                      return `<label style="display:flex;align-items:center;gap:8px;padding:5px 4px;font-size:13px;color:#475569;cursor:pointer;">
                        <input type="checkbox" class="rbac-proj-chk" value="${p.id}" ${checked ? 'checked' : ''} style="accent-color:#2563eb;width:15px;height:15px;">
                        <span style="font-weight:600;">${(p.name || p.code || p.id)}</span>
                        ${p.code ? `<span style="color:#94a3b8;font-size:11px;">${p.code}</span>` : ''}
                      </label>`;
                    }).join('')
                  : '<p style="font-size:12px;color:#94a3b8;padding:6px;">No projects yet — create a project first, then assign it here.</p>'}
              </div>
            </div>
          </div>
        </div>
        <div class="ef-footer">
          <button onclick="window._rbacCloseUserForm()" class="ef-btn-cancel">Cancel</button>
          <button onclick="window._rbacSaveUser('${userId || ''}')" class="ef-btn-save">${existing ? 'Update' : 'Add User'}</button>
        </div>
      </div>
    </div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  setTimeout(() => { const _el = document.getElementById('rbacUserName'); if (_el) _el.focus(); }, 100);
}

export function saveUser(userId) {
  const name = document.getElementById('rbacUserName')?.value?.trim() || '';
  let username = document.getElementById('rbacUserUsername')?.value?.trim() || '';
  const role = document.getElementById('rbacUserRole')?.value;
  const active = document.getElementById('rbacUserActive')?.value === '1';
  const pettyAll = !!document.getElementById('rbacUserPettyAll')?.checked;   // "Can view others' petty cash"
  const teamAtt = !!document.getElementById('rbacUserTeamAtt')?.checked;     // "View & approve team staff attendance"

  if (!name || !username) { showToast('Name and email/username are required', 'error'); return; }

  // Email hygiene: a typo like "name@gmailcom" (missing dot) silently orphans the
  // user — they can never be matched or invited to the company. Normalise and block.
  let cleanUsername = username.trim();
  if (cleanUsername.includes('@')) {
    cleanUsername = cleanUsername.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanUsername)) {
      showToast('That email looks invalid (e.g. missing the dot — "gmailcom" should be "gmail.com"). Please fix it.', 'error');
      return;
    }
  }
  username = cleanUsername;

  const dup = (state.rbacUsers || []).find(u => (u.username === username || u.email === username) && u.id !== userId);
  if (dup) { showToast('Email/username already taken', 'error'); return; }

  if (!state.rbacUsers) state.rbacUsers = [];

  let isNew = false;
  let savedId = userId;
  if (userId) {
    const idx = state.rbacUsers.findIndex(u => u.id === userId);
    if (idx >= 0) {
      state.rbacUsers[idx].name = name;
      state.rbacUsers[idx].username = username;
      state.rbacUsers[idx].email = username;
      state.rbacUsers[idx].role = role;
      state.rbacUsers[idx].active = active;
      state.rbacUsers[idx].can_view_others_petty_cash = pettyAll;
      state.rbacUsers[idx].can_view_team_attendance = teamAtt;
    }
  } else {
    isNew = true;
    savedId = 'usr_' + Date.now();
    state.rbacUsers.push({
      id: savedId,
      name, username, email: username, role, active, can_view_others_petty_cash: pettyAll, can_view_team_attendance: teamAtt,
      createdAt: new Date().toISOString(),
    });
  }

  // ── Reconcile this user's project access (project.teamMembers is canonical) ──
  const checkedProjectIds = Array.from(document.querySelectorAll('#rbacUserProjects .rbac-proj-chk:checked')).map(el => el.value);
  (state.projects || []).forEach(p => {
    if (!Array.isArray(p.teamMembers)) p.teamMembers = [];
    const has = p.teamMembers.includes(savedId);
    const want = checkedProjectIds.includes(p.id);
    if (want && !has) p.teamMembers.push(savedId);
    else if (!want && has) p.teamMembers = p.teamMembers.filter(id => id !== savedId);
  });

  saveAllData();
  closeUserForm();
  // Cloud invite: when adding a NEW teammate by email, create a pending org invite so
  // they JOIN this company on first login (otherwise the app makes them a brand-new,
  // separate org and their data never syncs with yours).
  if (isNew && /^\S+@\S+\.\S+$/.test(username) && typeof window.createOrgInvite === 'function') {
    window.createOrgInvite(username, 'member').then(ok => {
      if (ok) showToast('☁️ Cloud invite created — they will join your company when they log in with ' + username, 'success');
      else showToast('User added locally, but the cloud invite could not be created. Ask them to log in and re-check.', 'warning');
    }).catch(() => {});
  }
  showToast(userId ? 'User updated' : 'User added', 'success');
  renderUsersRolesPanel();
  if (typeof window.renderProjectsHome === 'function') { try { window.renderProjectsHome(); } catch {} }

  // ── Give a brand-new teammate real cloud access: create an org invite so that
  //    when they sign in with this email they auto-join this org (accept_pending_invites). ──
  if (isNew && /^.+@.+\..+$/.test(username)) {
    _inviteUserToOrg(username.trim().toLowerCase(), isFullAccessRole(role) ? 'admin' : 'member');
  }
}

/** Create/refresh an org_invites row so an added email auto-joins this org on
 *  sign-in. Mirrors orgTeam.js window._orgInvite. Best-effort + non-blocking. */
async function _inviteUserToOrg(email, role) {
  try {
    const sb = getSupabase();
    const orgId = (typeof window.getSyncOrgId === 'function') ? window.getSyncOrgId() : null;
    if (!sb || !orgId) return;
    let me = null; try { me = (await sb.auth.getUser()).data?.user?.id; } catch {}
    const { error } = await sb.from('org_invites')
      .upsert({ org_id: orgId, email, role, invited_by: me, status: 'pending', accepted_at: null }, { onConflict: 'org_id,email' });
    if (error) { showToast('Saved locally, but cloud invite failed: ' + error.message, 'warning'); return; }
    showToast('Cloud invite sent to ' + email + ' — they join when they sign in with this email', 'success');
  } catch (e) { console.warn('[rbac] org invite failed:', e); }
}

export function deleteUser(userId) {
  if (!confirm('Delete this user?')) return;
  window.recycleDelete && window.recycleDelete('rbacUsers', userId, 'User');
  saveAllData();
  showToast('User deleted', 'warning');
  renderUsersRolesPanel();
}

export function closeUserForm() {
  { const _el = document.getElementById('rbacUserFormModal'); if (_el) _el.remove(); };
}

// ── Permission toggles ──

// Permission edits are held in memory and re-painted in place (no accordion
// collapse / scroll jump); the user presses Save to persist + re-enforce.
let _rbacDirty = false;
function _rbacMarkDirty() {
  _rbacDirty = true;
  const b = document.getElementById('rbacSaveBtn');
  if (b) { b.disabled = false; b.textContent = '💾 Save Changes'; b.style.opacity = '1'; b.style.cursor = 'pointer'; }
  const n = document.getElementById('rbacDirtyNote'); if (n) n.style.display = '';
}
/** Re-paint ONLY one role's matrix + header chips, keeping it expanded/in place. */
function _rbacRerenderRole(roleName) {
  const role = (state.rbacRoles || {})[roleName]; if (!role) return;
  const sid = roleName.replace(/[^a-zA-Z0-9]/g, '_');
  const mx = document.getElementById('matrix_' + sid);
  if (mx) mx.innerHTML = _renderPermissionMatrix(roleName, role);
  const allIds = new Set(getAccessModules().map(m => m.id));
  const viewN = (role.permissions || []).filter(p => allIds.has(p)).length;
  const total = allIds.size;
  const summary = viewN === 0 ? 'No access' : (viewN === total ? 'Full access' : `${viewN} of ${total} modules`);
  const el = document.getElementById('chipSum_' + sid); if (el) el.textContent = summary;
}
window._rbacSavePermissions = function () {
  saveAllData();
  hideRestrictedSidebar();
  _rbacDirty = false;
  const b = document.getElementById('rbacSaveBtn');
  if (b) { b.disabled = true; b.textContent = '✓ Saved'; b.style.opacity = '.55'; b.style.cursor = 'default'; }
  const n = document.getElementById('rbacDirtyNote'); if (n) n.style.display = 'none';
  showToast('Permissions saved', 'success');
};

export function togglePermission(roleName, moduleId, checked) {
  const role = (state.rbacRoles || {})[roleName];
  if (!role) return;
  if (!role.permissions) role.permissions = [];
  if (checked && !role.permissions.includes(moduleId)) role.permissions.push(moduleId);
  else if (!checked) role.permissions = role.permissions.filter(p => p !== moduleId);
  _rbacRerenderRole(roleName);
  _rbacMarkDirty();
}

export function toggleGroupPermissions(roleName, group, checked) {
  const role = (state.rbacRoles || {})[roleName];
  if (!role) return;
  if (!role.permissions) role.permissions = [];
  const groupModuleIds = getAccessModules().filter(m => m.group === group).map(m => m.id);
  if (checked) groupModuleIds.forEach(id => { if (!role.permissions.includes(id)) role.permissions.push(id); });
  else role.permissions = role.permissions.filter(p => !groupModuleIds.includes(p));
  _rbacRerenderRole(roleName);
  _rbacMarkDirty();
}

/** Toggle a single Edit/Delete capability for a module on a role. */
window._rbacToggleCap = function (roleName, moduleId, cap, checked) {
  const role = (state.rbacRoles || {})[roleName];
  if (!role) return;
  if (!role.caps) role.caps = {};
  if (!role.caps[moduleId]) role.caps[moduleId] = {};
  role.caps[moduleId][cap] = !!checked;
  _rbacRerenderRole(roleName);
  _rbacMarkDirty();
};

/** Master column toggle for a role: apply View / Edit / Delete to every module. */
window._rbacToggleColumn = function (roleName, col, checked) {
  const role = (state.rbacRoles || {})[roleName];
  if (!role) return;
  const ids = getAccessModules().map(m => m.id);
  if (col === 'view') {
    if (!role.permissions) role.permissions = [];
    if (checked) { ids.forEach(id => { if (!role.permissions.includes(id)) role.permissions.push(id); }); }
    else { role.permissions = role.permissions.filter(p => !ids.includes(p)); }
  } else {
    if (!role.caps) role.caps = {};
    ids.forEach(id => { if (!role.caps[id]) role.caps[id] = {}; role.caps[id][col] = !!checked; });
  }
  _rbacRerenderRole(roleName);
  _rbacMarkDirty();
};
