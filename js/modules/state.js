import * as syncMod from '../database/sync.js';
import { syncPush, syncReplace, syncRecordDeletions, syncPullAll, syncPushAll, registerStorageKeys, getLocalKeyTs, setLocalKeyTs, markSyncReady, seedSyncBaseline, hasPendingPush } from '../database/sync.js';
import { idbSet, idbGet, idbClear, idbKeys } from '../database/idbCache.js';
import { guardSheetsBbs, mergeBbsData } from './bbsDraft.js?v=1.0.0';

const STORAGE_KEYS = {
  clients: 'mes_clients',
  items: 'mes_items',
  accounts: 'mes_accounts',
  estimates: 'mes_estimates',
  estimations: 'mes_estimations',
  sheets: 'mes_sheets',
  abstracts: 'mes_abstracts',
  raBills: 'mes_ra_bills',
  changeOrders: 'mes_change_orders',
  wpsSettings: 'mes_wps_settings',
  wpsRuns: 'mes_wps_runs',
  contractTerms: 'mes_contract_terms',
  retentionReleases: 'mes_retention_releases',
  retentionBills: 'mes_retention_bills',
  guarantees: 'mes_guarantees',
  subcontracts: 'mes_subcontracts',
  subPayments: 'mes_sub_payments',
  recycleBin: 'mes_recycle_bin',
  invoices: 'mes_invoices',
  paymentsIn: 'mes_pay_in',
  expenses: 'mes_exp',
  vendors: 'mes_vendors',
  vendorMaterials: 'mes_ven_mat',
  vendorPayments: 'mes_ven_pay',
  rawMaterials: 'mes_raw_materials',
  units: 'mes_units',
  recipes: 'mes_recipes',
  inventoryTx: 'mes_inv_tx',
  locations: 'mes_locations',
  itemTransfers: 'mes_item_transfers',
  maintenanceLogs: 'mes_maintenance',
  labourMaster: 'mes_labourMaster',
  attendanceLogs: 'mes_attendance',
  staffMaster: 'mes_staff_master',
  staffAttendance: 'mes_staff_attendance',
  companyProfile: 'mes_companyProfile',
  equipmentList: 'mes_equipment',
  equipmentLogs: 'mes_equipmentLogs',
  labourSalaries: 'mes_labour_salaries',
  labourPayments: 'mes_labour_payments',
  purchaseOrders: 'mes_purchase_orders',
  purchaseReturns: 'mes_purchase_returns',
  fixedAssets: 'mes_fixed_assets',
  saleInvoices: 'mes_sale_invoices',
  proformaInvoices: 'mes_proforma_invoices',
  saleOrders: 'mes_sale_orders',
  deliveryChallans: 'mes_delivery_challans',
  saleReturns: 'mes_sale_returns',
  saleFixedAssets: 'mes_sale_fixed_assets',
  otherIncome: 'mes_other_income',
  itemsMaster: 'mes_items_master',
  itemCategories: 'mes_item_categories',
  savedPOs: 'mes_saved_pos',
  projects: 'mes_projects',
  bbsData: 'mes_bbs_data',
  sheetAttachments: 'mes_sheet_attachments',
  projectDocs: 'mes_project_docs',
  leads: 'mes_leads',
  tenders: 'mes_tenders',
  cubeTests: 'mes_cube_tests',
  ncrReports: 'mes_ncr_reports',
  incidents: 'mes_incidents',
  ppeChecks: 'mes_ppe_checks',
  equipUtilization: 'mes_equip_utilization',
  dailyProgress: 'mes_daily_progress',
  milestones: 'mes_milestones',
  qualityChecks: 'mes_quality_checks',
  concretePours: 'mes_concrete_pours',
  planningTasks: 'mes_planning_tasks',
  taskMaterials: 'mes_task_materials',
  taskEquipment: 'mes_task_equipment',
  rbacUsers: 'mes_rbac_users',
  rbacRoles: 'mes_rbac_roles',
  rbacFlags: 'mes_rbac_flags',
  printSettings: 'mes_print_settings',
  pdfThemePrefs: 'mes_pdf_theme_prefs',
  currencySettings: 'mes_currency_settings',
  autoNumbering: 'mes_auto_numbering',
  microPlanAllocations: 'mes_micro_alloc',
  microPlanProgress: 'mes_micro_progress',
  productivityMatrix: 'mes_prod_matrix',
  microTasks: 'mes_micro_tasks',
  headerSettings: 'mes_header_settings',
  accountTransfers: 'mes_account_transfers',
  labourAdvances: 'mes_labour_advances',
  labourDeductions: 'mes_labour_deductions',
  labourContractors: 'mes_labour_contractors',
  labourPPE: 'mes_labour_ppe',
  workItemRates: 'mes_work_item_rates',
  workMeasurements: 'mes_work_measurements',
  labourBills: 'mes_labour_bills',
  workOrders: 'mes_work_orders',
  fuelStorages: 'mes_fuel_storages',
  fuelTxns: 'mes_fuel_txns',
  grnRecords: 'mes_grn_records',
  materialIssues: 'mes_material_issues',
  toolIssues: 'mes_tool_issues',
  toolRegister: 'mes_tool_register',
  termsPresets: 'mes_terms_presets',   // saved Terms & Conditions sets for estimates   // Tools register: one record per tool (status, holder, history)
  stockAudits: 'mes_stock_audits',
  savedPlans: 'mes_saved_plans',
  pettyCashCustodians: 'mes_petty_cash_custodians',
  pettyCashTxns: 'mes_petty_cash_txns',
  issues: 'mes_issues',
  notifications: 'mes_notifications',
  pushSubscriptions: 'mes_push_subscriptions',
  cashFlowSettings: 'mes_cashflow_settings',
  // ── Execution Intelligence Platform (Baseline → Execution Plan → Actuals) ──
  execActivities: 'mes_exec_activities',   // Stage-1 baseline activity definitions
  execBaselines: 'mes_exec_baselines',     // immutable snapshots written on approval
  execPlans: 'mes_exec_plans',             // Stage-2 versioned execution plans (V1,V2…)
  execChanges: 'mes_exec_changes',         // append-only change/audit log (with reasons)
  execActuals: 'mes_exec_actuals',         // Stage-3 daily actual-execution records
  execAssignments: 'mes_exec_assignments', // daily worker → activity labour assignments
  scheduleLocations: 'mes_schedule_locations', // drag-drop location-wise task schedule
  // Location-based planning (sitePlan.js): locations with a date window, their activities
  // (plan + schedule), and daily actuals logged from the Daily Report.
  planLocations: 'mes_plan_locations',
  planActivities: 'mes_plan_activities',
  planActuals: 'mes_plan_actuals',
  planBaselines: 'mes_plan_baselines',
  planMilestones: 'mes_plan_milestones',
  inspections: 'mes_inspections',
  checklistRuns: 'mes_checklist_runs',
  checklistTemplates: 'mes_checklist_templates',
  siteInstructions: 'mes_site_instructions',
  meetingMinutes: 'mes_meeting_minutes',
  sitePhotos: 'mes_site_photos',
  docRegister: 'mes_doc_register',
  docRfis: 'mes_doc_rfis',
  docSubmittals: 'mes_doc_submittals',
  docTransmittals: 'mes_doc_transmittals',
  docHandover: 'mes_doc_handover',
  costCodes: 'mes_cost_codes',
  projectBudgets: 'mes_project_budgets',
  costEntries: 'mes_cost_entries',
  contractChanges: 'mes_contract_changes',
  contractDeposits: 'mes_contract_deposits',
  pvSetup: 'mes_pv_setup',
  bankRecons: 'mes_bank_recons',
  tallyLedgers: 'mes_tally_ledgers',
  payrollRuns: 'mes_payroll_runs',
  labourLeaves: 'mes_labour_leaves',
  hrSettings: 'mes_hr_settings',
  machinePlans: 'mes_machine_plans',
  machineServices: 'mes_machine_services',
  machineAllocs: 'mes_machine_allocs',
  machineHires: 'mes_machine_hires',
  vehicleTrips: 'mes_vehicle_trips',
  machinePings: 'mes_machine_pings',
  stockReservations: 'mes_stock_reservations',
  gatePasses: 'mes_gate_passes',
  contracts: 'mes_contracts',
  labTests: 'mes_lab_tests',
  capas: 'mes_capas',
  permits: 'mes_permits',
  toolboxTalks: 'mes_toolbox_talks',
  ppeInspections: 'mes_ppe_inspections',
  jsas: 'mes_jsas',
  safetyAudits: 'mes_safety_audits',
  complianceItems: 'mes_compliance_items',
  ownerTargets: 'mes_owner_targets',
  ownerPrefs: 'mes_owner_prefs',
  staffPunches: 'mes_staff_punches',
  staffFaces: 'mes_staff_faces',
  staffLeaves: 'mes_staff_leaves',
  staffAttSettings: 'mes_staff_att_settings',
  workerTasks: 'mes_worker_tasks',
  // Issue, Change & Delay register + meetings (delayLog.js)
  delayItems: 'mes_delay_items',
  meetings: 'mes_meetings',
  // Purchasing: Material Request → RFQ → quotes → approval → PO (procurement.js)
  materialRequests: 'mes_material_requests',
  rfqs: 'mes_rfqs',
  // Who gets which notification (notifRules.js)
  notifSettings: 'mes_notif_settings'
};

// Register keys so sync engine can map state key → localStorage key
registerStorageKeys(STORAGE_KEYS);

/**
 * Wipe ALL locally-cached app data on this device — every module's data, its
 * sync timestamps/baselines, and the org cache. Auth (sb-* tokens) is left
 * untouched. Called on logout and when a DIFFERENT user signs in on the same
 * browser, so one user's leftover localStorage can never seed another user's
 * (brand-new, empty) workspace — the cause of cross-account data bleed.
 */
// Set once this device's workspace data has been wiped (logout / account switch).
// The page reloads right after; until then NOTHING may be saved — the
// beforeunload saveAllData() used to write the old account's in-memory data
// straight back into localStorage, which then leaked into the next account.
let _localWiped = false;

export function clearLocalAppData() {
  _localWiped = true;
  try {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      // App data + sync metadata all use the 'mes_' prefix; never touch 'sb-'
      // (Supabase auth) or our 'tss_' bookkeeping keys.
      if (k && k.startsWith('mes_')) toRemove.push(k);
    }
    toRemove.forEach(k => { try { localStorage.removeItem(k); } catch {} });
  } catch {}
  try { sessionStorage.removeItem('mes_current_user'); } catch {}
  // Chat keeps its local copy / unsent outbox under 'tss_chat_*' — never carry
  // one user's messages into another user's workspace.
  try {
    const chatKeys = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('tss_chat_')) chatKeys.push(k); }
    chatKeys.forEach(k => { try { localStorage.removeItem(k); } catch {} });
  } catch {}
  try { localStorage.removeItem(DATA_OWNER_KEY); } catch {}
  // Big keys that overflowed localStorage live in IndexedDB — wipe those too
  // (returned so callers that reload right after can await it).
  return idbClear();
}
if (typeof window !== 'undefined') window.clearLocalAppData = clearLocalAppData;

/**
 * Whose workspace data is cached on this device. Stamped when a signed-in user's
 * data is loaded; falls back to the last signed-in uid for older installs.
 */
const DATA_OWNER_KEY = 'tss_data_uid';
export function localDataOwner() {
  try { return localStorage.getItem(DATA_OWNER_KEY) || localStorage.getItem('tss_last_uid') || null; } catch { return null; }
}

/**
 * MUST run before any cloud pull/push for a signed-in user. If this device holds
 * workspace data that belongs to someone else (or to nobody we can identify),
 * wipe it all — localStorage, IndexedDB overflow cache, chat copies — so it can
 * never be merged or pushed into this user's workspace. Cloud stays the source
 * of truth, so nothing of the real owner's is lost.
 * Returns 'wiped' when data was removed (caller must reload to drop in-memory
 * state), otherwise 'ok'.
 */
export async function claimLocalData(uid) {
  if (!uid) return 'ok';
  const owner = localDataOwner();
  if (owner === uid) { try { localStorage.setItem(DATA_OWNER_KEY, uid); localStorage.setItem('tss_last_uid', uid); } catch {} return 'ok'; }
  let had = false;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('mes_') && k !== 'mes_current_user') { had = true; break; } } } catch {}
  if (!had) { try { had = (await idbKeys()).length > 0; } catch {} }
  if (!had) had = ['clients', 'projects', 'sheets', 'vendors', 'saleInvoices'].some(k => Array.isArray(state[k]) && state[k].length > 0);
  if (had) { try { await clearLocalAppData(); } catch {} }
  try { localStorage.setItem(DATA_OWNER_KEY, uid); localStorage.setItem('tss_last_uid', uid); } catch {}
  if (had) console.warn('[auth] cleared another account\'s cached data from this device');
  return had ? 'wiped' : 'ok';
}
if (typeof window !== 'undefined') window.claimLocalData = claimLocalData;

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export const state = {
  cashFlowSettings: load(STORAGE_KEYS.cashFlowSettings, {}),
  clients: load(STORAGE_KEYS.clients, []),
  items: load(STORAGE_KEYS.items, {}),
  accounts: load(STORAGE_KEYS.accounts, [{ id: 'acc_cash', name: 'Main Cash Book', type: 'Cash' }]),
  estimates: load(STORAGE_KEYS.estimates, []),
  estimations: load(STORAGE_KEYS.estimations, []),
  sheets: load(STORAGE_KEYS.sheets, []),
  abstracts: load(STORAGE_KEYS.abstracts, []),
  raBills: load(STORAGE_KEYS.raBills, []),
  changeOrders: load(STORAGE_KEYS.changeOrders, []),
  wpsSettings: load(STORAGE_KEYS.wpsSettings, {}),
  wpsRuns: load(STORAGE_KEYS.wpsRuns, []),
  contractTerms: load(STORAGE_KEYS.contractTerms, {}),
  retentionReleases: load(STORAGE_KEYS.retentionReleases, []),
  retentionBills: load(STORAGE_KEYS.retentionBills, []),
  guarantees: load(STORAGE_KEYS.guarantees, []),
  subcontracts: load(STORAGE_KEYS.subcontracts, []),
  subPayments: load(STORAGE_KEYS.subPayments, []),
  recycleBin: load(STORAGE_KEYS.recycleBin, []),
  invoices: load(STORAGE_KEYS.invoices, []),
  paymentsIn: load(STORAGE_KEYS.paymentsIn, []),
  expenses: load(STORAGE_KEYS.expenses, []),
  vendors: load(STORAGE_KEYS.vendors, []),
  vendorMaterials: load(STORAGE_KEYS.vendorMaterials, []),
  vendorPayments: load(STORAGE_KEYS.vendorPayments, []),
  rawMaterials: load(STORAGE_KEYS.rawMaterials, []),
  units: load(STORAGE_KEYS.units, ['Nos', 'Kg', 'Tonne', 'Bag', 'Ltr', 'M3', 'M2', 'RMT', 'MT', 'Cft', 'Sqft', 'Sqm', 'Quintal', 'Piece', 'Set', 'Roll', 'Box', 'Drum', 'Coil', 'Meter', 'Inch', 'Foot']),
  recipes: load(STORAGE_KEYS.recipes, {}),
  inventoryTx: load(STORAGE_KEYS.inventoryTx, []),
  locations: load(STORAGE_KEYS.locations, []),
  itemTransfers: load(STORAGE_KEYS.itemTransfers, []),
  maintenanceLogs: load(STORAGE_KEYS.maintenanceLogs, []),
  labourMaster: load(STORAGE_KEYS.labourMaster, []),
  attendanceLogs: load(STORAGE_KEYS.attendanceLogs, []),
  staffMaster: load(STORAGE_KEYS.staffMaster, []),
  staffAttendance: load(STORAGE_KEYS.staffAttendance, []),
  companyProfile: load(STORAGE_KEYS.companyProfile, {}),
  equipmentList: load(STORAGE_KEYS.equipmentList, []),
  equipmentLogs: load(STORAGE_KEYS.equipmentLogs, []),
  labourSalaries: load(STORAGE_KEYS.labourSalaries, []),
  labourPayments: load(STORAGE_KEYS.labourPayments, []),
  purchaseOrders: load(STORAGE_KEYS.purchaseOrders, []),
  purchaseReturns: load(STORAGE_KEYS.purchaseReturns, []),
  fixedAssets: load(STORAGE_KEYS.fixedAssets, []),
  saleInvoices: load(STORAGE_KEYS.saleInvoices, []),
  proformaInvoices: load(STORAGE_KEYS.proformaInvoices, []),
  saleOrders: load(STORAGE_KEYS.saleOrders, []),
  deliveryChallans: load(STORAGE_KEYS.deliveryChallans, []),
  saleReturns: load(STORAGE_KEYS.saleReturns, []),
  saleFixedAssets: load(STORAGE_KEYS.saleFixedAssets, []),
  otherIncome: load(STORAGE_KEYS.otherIncome, []),
  itemsMaster: load(STORAGE_KEYS.itemsMaster, []),
  itemCategories: load(STORAGE_KEYS.itemCategories, ['Purchase Materials', 'Sales Items', 'Tools & Equipment', 'Services']),
  savedPOs: load(STORAGE_KEYS.savedPOs, []),
  projects: load(STORAGE_KEYS.projects, []),
  bbsData: load(STORAGE_KEYS.bbsData, {}),
  sheetAttachments: load(STORAGE_KEYS.sheetAttachments, {}),
  projectDocs: load(STORAGE_KEYS.projectDocs, {}),
  leads: load(STORAGE_KEYS.leads, []),
  tenders: load(STORAGE_KEYS.tenders, []),
  cubeTests: load(STORAGE_KEYS.cubeTests, []),
  ncrReports: load(STORAGE_KEYS.ncrReports, []),
  incidents: load(STORAGE_KEYS.incidents, []),
  ppeChecks: load(STORAGE_KEYS.ppeChecks, []),
  equipUtilization: load(STORAGE_KEYS.equipUtilization, []),
  dailyProgress: load(STORAGE_KEYS.dailyProgress, []),
  milestones: load(STORAGE_KEYS.milestones, []),
  qualityChecks: load(STORAGE_KEYS.qualityChecks, []),
  concretePours: load(STORAGE_KEYS.concretePours, []),
  planningTasks: load(STORAGE_KEYS.planningTasks, []),
  taskMaterials: load(STORAGE_KEYS.taskMaterials, []),
  taskEquipment: load(STORAGE_KEYS.taskEquipment, []),
  rbacUsers: load(STORAGE_KEYS.rbacUsers, []),
  rbacRoles: load(STORAGE_KEYS.rbacRoles, {}),
  rbacFlags: load(STORAGE_KEYS.rbacFlags, {}),
  printSettings: load(STORAGE_KEYS.printSettings, {}),
  pdfThemePrefs: load(STORAGE_KEYS.pdfThemePrefs, {}),
  currencySettings: load(STORAGE_KEYS.currencySettings, {}),
  autoNumbering: load(STORAGE_KEYS.autoNumbering, {}),
  microPlanAllocations: load(STORAGE_KEYS.microPlanAllocations, {}),
  microPlanProgress: load(STORAGE_KEYS.microPlanProgress, {}),
  productivityMatrix: load(STORAGE_KEYS.productivityMatrix, {}),
  microTasks: load(STORAGE_KEYS.microTasks, []),
  headerSettings: load(STORAGE_KEYS.headerSettings, {}),
  accountTransfers: load(STORAGE_KEYS.accountTransfers, []),
  labourAdvances: load(STORAGE_KEYS.labourAdvances, []),
  labourDeductions: load(STORAGE_KEYS.labourDeductions, []),
  labourContractors: load(STORAGE_KEYS.labourContractors, []),
  labourPPE: load(STORAGE_KEYS.labourPPE, []),
  workItemRates: load(STORAGE_KEYS.workItemRates, []),
  workMeasurements: load(STORAGE_KEYS.workMeasurements, []),
  labourBills: load(STORAGE_KEYS.labourBills, []),
  workOrders: load(STORAGE_KEYS.workOrders, []),
  fuelStorages: load(STORAGE_KEYS.fuelStorages, []),
  fuelTxns: load(STORAGE_KEYS.fuelTxns, []),
  grnRecords: load(STORAGE_KEYS.grnRecords, []),
  materialIssues: load(STORAGE_KEYS.materialIssues, []),
  toolIssues: load(STORAGE_KEYS.toolIssues, []),
  toolRegister: load(STORAGE_KEYS.toolRegister, []),
  termsPresets: load(STORAGE_KEYS.termsPresets, []),
  stockAudits: load(STORAGE_KEYS.stockAudits, []),
  savedPlans: load(STORAGE_KEYS.savedPlans, []),
  pettyCashCustodians: load(STORAGE_KEYS.pettyCashCustodians, []),
  pettyCashTxns: load(STORAGE_KEYS.pettyCashTxns, []),
  issues: load(STORAGE_KEYS.issues, []),
  notifications: load(STORAGE_KEYS.notifications, []),
  pushSubscriptions: load(STORAGE_KEYS.pushSubscriptions, []),
  // ── Execution Intelligence Platform ──
  execActivities: load(STORAGE_KEYS.execActivities, []),
  execBaselines: load(STORAGE_KEYS.execBaselines, []),
  execPlans: load(STORAGE_KEYS.execPlans, []),
  execChanges: load(STORAGE_KEYS.execChanges, []),
  execActuals: load(STORAGE_KEYS.execActuals, []),
  execAssignments: load(STORAGE_KEYS.execAssignments, []),
  scheduleLocations: load(STORAGE_KEYS.scheduleLocations, []),
  planLocations: load(STORAGE_KEYS.planLocations, []),
  planActivities: load(STORAGE_KEYS.planActivities, []),
  planActuals: load(STORAGE_KEYS.planActuals, []),
  planBaselines: load(STORAGE_KEYS.planBaselines, []),
  planMilestones: load(STORAGE_KEYS.planMilestones, []),
  inspections: load(STORAGE_KEYS.inspections, []),
  checklistRuns: load(STORAGE_KEYS.checklistRuns, []),
  checklistTemplates: load(STORAGE_KEYS.checklistTemplates, []),
  siteInstructions: load(STORAGE_KEYS.siteInstructions, []),
  meetingMinutes: load(STORAGE_KEYS.meetingMinutes, []),
  sitePhotos: load(STORAGE_KEYS.sitePhotos, []),
  docRegister: load(STORAGE_KEYS.docRegister, []),
  docRfis: load(STORAGE_KEYS.docRfis, []),
  docSubmittals: load(STORAGE_KEYS.docSubmittals, []),
  docTransmittals: load(STORAGE_KEYS.docTransmittals, []),
  docHandover: load(STORAGE_KEYS.docHandover, []),
  costCodes: load(STORAGE_KEYS.costCodes, []),
  projectBudgets: load(STORAGE_KEYS.projectBudgets, []),
  costEntries: load(STORAGE_KEYS.costEntries, []),
  contractChanges: load(STORAGE_KEYS.contractChanges, []),
  contractDeposits: load(STORAGE_KEYS.contractDeposits, []),
  pvSetup: load(STORAGE_KEYS.pvSetup, {}),
  bankRecons: load(STORAGE_KEYS.bankRecons, []),
  tallyLedgers: load(STORAGE_KEYS.tallyLedgers, {}),
  payrollRuns: load(STORAGE_KEYS.payrollRuns, []),
  labourLeaves: load(STORAGE_KEYS.labourLeaves, []),
  hrSettings: load(STORAGE_KEYS.hrSettings, {}),
  machinePlans: load(STORAGE_KEYS.machinePlans, []),
  machineServices: load(STORAGE_KEYS.machineServices, []),
  machineAllocs: load(STORAGE_KEYS.machineAllocs, []),
  machineHires: load(STORAGE_KEYS.machineHires, []),
  vehicleTrips: load(STORAGE_KEYS.vehicleTrips, []),
  machinePings: load(STORAGE_KEYS.machinePings, []),
  stockReservations: load(STORAGE_KEYS.stockReservations, []),
  gatePasses: load(STORAGE_KEYS.gatePasses, []),
  contracts: load(STORAGE_KEYS.contracts, []),
  labTests: load(STORAGE_KEYS.labTests, []),
  capas: load(STORAGE_KEYS.capas, []),
  permits: load(STORAGE_KEYS.permits, []),
  toolboxTalks: load(STORAGE_KEYS.toolboxTalks, []),
  ppeInspections: load(STORAGE_KEYS.ppeInspections, []),
  jsas: load(STORAGE_KEYS.jsas, []),
  safetyAudits: load(STORAGE_KEYS.safetyAudits, []),
  complianceItems: load(STORAGE_KEYS.complianceItems, []),
  ownerTargets: load(STORAGE_KEYS.ownerTargets, []),
  ownerPrefs: load(STORAGE_KEYS.ownerPrefs, []),
  staffPunches: load(STORAGE_KEYS.staffPunches, []),
  staffFaces: load(STORAGE_KEYS.staffFaces, []),
  staffLeaves: load(STORAGE_KEYS.staffLeaves, []),
  staffAttSettings: load(STORAGE_KEYS.staffAttSettings, {}),
  workerTasks: load(STORAGE_KEYS.workerTasks, []),
  delayItems: load(STORAGE_KEYS.delayItems, []),
  meetings: load(STORAGE_KEYS.meetings, []),
  materialRequests: load(STORAGE_KEYS.materialRequests, []),
  rfqs: load(STORAGE_KEYS.rfqs, []),
  notifSettings: load(STORAGE_KEYS.notifSettings, {}),

  currentProjectId: null,
  currentSheetId: null,
  pendingAbstractData: null,
  currentEstimateId: null,
  currentSelectedParty: null,
  activeAutocompleteInput: null
};

/**
 * Recycle Bin is the source of truth for "what's deleted". Deleting moves an item
 * into state.recycleBin (see recycleBin.js) and removes it from its source array.
 * This reconciler re-applies those deletes after any load/sync, so a stale device
 * that re-pushed a deleted item can never resurrect it — the item is stripped from
 * its source array again as long as its bin entry still exists.
 * Returns the number of stray items removed.
 */
/* ───────── Hard deletes (records removed without the recycle bin) ─────────
 * The cloud merge only ever ADDS records a device lacks, so a record removed
 * with a plain array filter came straight back from the cloud copy. keepOnly()
 * removes AND tombstones: tombstones are queued locally (and stripped from any
 * cloud data until the server has them), then sent to record_deletions, which
 * also purges them from the stored rows. Ids are always fresh on re-create in
 * this codebase, so a tombstoned id never blocks a new record. */
const PENDING_TOMBS_KEY = 'mes_pending_tombstones';
function _pendingTombs() { try { return JSON.parse(localStorage.getItem(PENDING_TOMBS_KEY) || '[]') || []; } catch { return []; } }
function _setPendingTombs(list) { try { if (list.length) localStorage.setItem(PENDING_TOMBS_KEY, JSON.stringify(list)); else localStorage.removeItem(PENDING_TOMBS_KEY); } catch {} }
let _flushingTombs = false;
/** Send queued tombstones to the server (no-op offline; retried on reconnect / sync). */
export async function flushPendingTombstones() {
  if (_flushingTombs) return false;
  const list = _pendingTombs();
  if (!list.length) return true;
  _flushingTombs = true;
  try {
    const ok = await syncRecordDeletions(list);
    if (ok) {
      const sent = new Set(list.map(t => t.key + '|' + t.id));
      _setPendingTombs(_pendingTombs().filter(t => !sent.has(t.key + '|' + t.id)));
    }
    return ok;
  } catch { return false; } finally { _flushingTombs = false; }
}
/**
 * Remove from state[key] every record `keep` rejects, and tombstone them so the
 * cloud can never bring them back. Returns the removed records.
 */
export function keepOnly(key, keep) {
  if (!Array.isArray(state[key])) { state[key] = []; return []; }
  const arr = state[key];
  const removed = arr.filter(x => !keep(x));
  if (!removed.length) return [];
  state[key] = arr.filter(x => keep(x));
  const tombs = removed.filter(x => x && x.id != null).map(x => ({ key, id: String(x.id) }));
  if (tombs.length) {
    _setPendingTombs([..._pendingTombs(), ...tombs]);
    flushPendingTombstones();
  }
  return removed;
}
if (typeof window !== 'undefined') {
  window.keepOnly = keepOnly;
  window.flushPendingTombstones = flushPendingTombstones;
  window.addEventListener('online', () => { setTimeout(() => flushPendingTombstones(), 500); });
}

export function reconcileRecycleBin() {
  // Hard-deleted records whose tombstones haven't reached the server yet.
  const pend = _pendingTombs();
  if (pend.length) {
    const byKey = {};
    pend.forEach(t => { (byKey[t.key] = byKey[t.key] || new Set()).add(String(t.id)); });
    for (const k in byKey) {
      if (!Array.isArray(state[k])) continue;
      const before = state[k].length;
      state[k] = state[k].filter(x => !(x && x.id != null && byKey[k].has(String(x.id))));
      if (state[k].length !== before) { try { const sk = STORAGE_KEYS[k]; if (sk) localStorage.setItem(sk, JSON.stringify(state[k])); } catch {} }
    }
  }
  const bin = state.recycleBin;
  if (!Array.isArray(bin) || !bin.length) return 0;
  let removed = 0;
  for (const e of bin) {
    if (!e || !e.key || e.id == null) continue;
    const arr = state[e.key];
    if (!Array.isArray(arr)) continue;
    const before = arr.length;
    state[e.key] = arr.filter(x => x && x.id !== e.id);
    if (state[e.key].length !== before) {
      removed++;
      try { const sk = STORAGE_KEYS[e.key]; if (sk) localStorage.setItem(sk, JSON.stringify(state[e.key])); } catch {}
    }
  }
  return removed;
}
if (typeof window !== 'undefined') window.reconcileRecycleBin = reconcileRecycleBin;

/**
 * An EMPTY cloud recycle bin is legitimate (someone emptied it) — unlike other
 * modules, it must not trigger the anti-clobber re-push, which used to upload a
 * stale device's old bin straight back ("emptied bin still has data").
 * Keep only entries deleted AFTER the cloud bin last changed (a genuine offline
 * delete not yet synced); drop the rest. Returns true when handled.
 */
function _adoptEmptyBin(key, data, cloudTs) {
  if (key !== 'recycleBin' || !_isEmptyVal(data) || !Array.isArray(state.recycleBin)) return false;
  const since = Number(cloudTs) || 0;
  const keep = since ? state.recycleBin.filter(e => (Date.parse(e && e.deletedAt) || 0) > since) : [];
  state.recycleBin = keep;
  try { localStorage.setItem(STORAGE_KEYS.recycleBin, JSON.stringify(keep)); } catch {}
  if (keep.length) { try { syncPush('recycleBin', keep); } catch {} }
  else { try { seedSyncBaseline('recycleBin', []); } catch {} }
  return true;
}

/** True for "no data" values: null/undefined, [], or {}. Used by the anti-clobber
 *  guard so an EMPTY cloud value can never silently wipe populated local data
 *  (the root cause of the invite-join data-loss bug). Primitives count as data. */
function _isEmptyVal(v) {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

/** Persist all data to localStorage + async push to Supabase.
 *  Each key is isolated so one oversized key (e.g. KYC photos hitting the
 *  ~5MB localStorage quota) cannot abort the whole save or block cloud sync. */
export function saveAllData() {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  // Recycle bin FIRST: its entries are the tombstones the server uses to keep a
  // just-deleted record out of the module pushed right after it.
  const _keys = Object.entries(STORAGE_KEYS).sort((x, y) => (y[0] === 'recycleBin') - (x[0] === 'recycleBin'));
  for (const [key, storageKey] of _keys) {
    if (state[key] === undefined) continue;
    const json = JSON.stringify(state[key]);
    try {
      localStorage.setItem(storageKey, json);
    } catch (e) {
      // localStorage is capped at ~5 MB. When a big key (e.g. embedded photos)
      // won't fit, remove its stale copy to free space and cache it in IndexedDB
      // instead (hundreds of MB). Cloud stays the source of truth either way — so
      // no data is lost and no alarming popup is needed.
      try { localStorage.removeItem(storageKey); } catch {}
      idbSet(storageKey, json);
      console.warn(`[state] "${key}" too big for localStorage — cached in IndexedDB instead`);
    }
    // Always push to cloud regardless of local success.
    syncPush(key, state[key]);
  }
  notifySaved();
  try { window.__tssLocalSaved?.(); } catch {}
}

/** Tell live views (e.g. the cash forecast) that the books changed. One event per task. */
let _savedQueued = false;
export function notifySaved() {
  if (_savedQueued || typeof window === 'undefined') return;
  _savedQueued = true;
  queueMicrotask(() => { _savedQueued = false; try { window.dispatchEvent(new CustomEvent('tss:data-saved')); } catch {} });
}

/** Persist ONE key locally + normal (union-merge) cloud push. */
export function saveKey(key) {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  if (state[key] === undefined) return;
  const json = JSON.stringify(state[key]);
  try { localStorage.setItem(STORAGE_KEYS[key], json); } catch { try { localStorage.removeItem(STORAGE_KEYS[key]); } catch {} idbSet(STORAGE_KEYS[key], json); }
  setLocalKeyTs(key, Date.now());
  syncPush(key, state[key]);
  notifySaved();
  try { window.__tssLocalSaved?.(key); } catch {}
}

/** Record permanent deletions ({key,id}[]) as lasting server-side tombstones so
 *  the records can't be resurrected by a stale device after the bin is emptied. */
export async function recordPermanentDeletions(entries) {
  try { return await syncRecordDeletions(entries); } catch { return false; }
}

// ── Record scope: data this device may hold ───────────────────────────────────
// Petty cash is private per person (pettyAccess.js). A restricted user's device keeps only the
// petty cash they may see — in memory, localStorage and IndexedDB — so no screen, total, report,
// export or cache can show anyone else's. Pushes stay safe: the server MERGES a push into the
// org copy (union + tombstones), so a device holding a subset never drops the hidden records.
// Staff attendance (staffAttendance.js) adds its own keys: staff see only their own records.
export const SCOPED_KEYS = ['pettyCashCustodians', 'pettyCashTxns', 'recycleBin', 'staffPunches', 'staffAttendance', 'staffFaces', 'staffLeaves'];
const _scopeFns = {};                // key → fn
const _partial = new Set();          // keys held under a restriction (may lack rows) → never hard-replace
/** Petty cash: fn(key, rows, rawCustodians?) → the rows this device may hold, or null for all of them. */
export function setRecordScope(fn) { ['pettyCashCustodians', 'pettyCashTxns', 'recycleBin'].forEach(k => { _scopeFns[k] = typeof fn === 'function' ? fn : null; }); }
/** Another module's scope for its own keys (same contract). */
export function addRecordScope(keys, fn) { (keys || []).forEach(k => { _scopeFns[k] = typeof fn === 'function' ? fn : null; }); }
export const isKeyPartial = key => _partial.has(key);
// Incoming cloud/realtime copy of a key, as this device should take it: scoped (petty cash)
// and, for measurement BBS, never older than the bars already saved on this phone.
function _scoped(key, data, rawCustodians) { return _bbsGuard(key, _scopeOnly(key, data, rawCustodians)); }
let _bbsHealT = null;
function _bbsGuard(key, data) {
  try {
    if (key === 'sheets') {
      const r = guardSheetsBbs(data, state.sheets);
      if (r.kept) { clearTimeout(_bbsHealT); _bbsHealT = setTimeout(() => { try { syncPush('sheets', state.sheets); } catch {} }, 1500); }
      return r.data;
    }
    if (key === 'bbsData' && data && typeof data === 'object' && !Array.isArray(data)) return mergeBbsData(data, state.bbsData, state.sheets);
  } catch (e) { console.warn('[bbs guard]', e); }
  return data;
}
function _scopeOnly(key, data, rawCustodians) {
  const fn = _scopeFns[key];
  if (!fn || !SCOPED_KEYS.includes(key) || !Array.isArray(data)) return data;
  let out = null;
  try { out = fn(key, data, rawCustodians); } catch (e) { console.warn('[scope]', key, e); }
  if (!Array.isArray(out)) { _partial.delete(key); syncMod.setMergeOnly?.(key, false); return data; }
  _partial.add(key);   // restricted: this device may lack other people's rows at any moment
  syncMod.setMergeOnly?.(key, _partial.has(key));
  return out;
}
const _cloudOrder = obj => [...Object.entries(obj)].sort(([a], [b]) => SCOPED_KEYS.indexOf(a) - SCOPED_KEYS.indexOf(b));
function _persistLocal(key) {
  const json = JSON.stringify(state[key]);
  try { localStorage.setItem(STORAGE_KEYS[key], json); } catch { try { localStorage.removeItem(STORAGE_KEYS[key]); } catch {} idbSet(STORAGE_KEYS[key], json); }
}
/**
 * Re-apply the scope to what this device already holds (after login / a role or site change).
 * widen=true: the user may now see more — forget local timestamps so the next pull adopts the
 * cloud copy, then pull.
 */
export function rescopeLocal(widen = false) {
  SCOPED_KEYS.forEach(key => {
    if (!Array.isArray(state[key])) return;
    const before = state[key].length;
    state[key] = _scoped(key, state[key]);
    if (state[key].length !== before) { _persistLocal(key); seedSyncBaseline(key, state[key]); }
    if (widen) setLocalKeyTs(key, 0);
  });
  if (widen) { try { pullRemoteUpdates(); } catch {} }
}

/** Persist ONE key locally + HARD-overwrite the cloud (bypasses the union merge).
 *  Use when SHRINKING a synced array — emptying the recycle bin, permanent delete,
 *  restore — which a normal merge push can never do (it only re-adds removed rows). */
export function saveKeyReplace(key) {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  if (state[key] === undefined) return;
  const json = JSON.stringify(state[key]);
  try { localStorage.setItem(STORAGE_KEYS[key], json); } catch { try { localStorage.removeItem(STORAGE_KEYS[key]); } catch {} idbSet(STORAGE_KEYS[key], json); }
  setLocalKeyTs(key, Date.now());
  // A device holding only part of a key must never overwrite the org copy with it.
  if (_partial.has(key)) { syncPush(key, state[key]); return; }
  syncReplace(key, state[key]);
}

/**
 * `units` and `itemCategories` are plain string lists. A server merge bug used to
 * concatenate them on every push, exploding them to hundreds of thousands of dupes
 * (freezing the app + breaking sync). This collapses them back to unique values and
 * persists the small version so the bloat never re-pushes. Safe/idempotent — no-ops
 * once the lists are clean. Returns true if anything shrank.
 */
export function dedupNameLists() {
  let changed = false;
  ['units', 'itemCategories'].forEach(k => {
    const arr = state[k];
    if (!Array.isArray(arr) || arr.length < 2) return;
    const seen = new Set(); const out = [];
    for (const v of arr) { const key = typeof v === 'string' ? v : JSON.stringify(v); if (!seen.has(key)) { seen.add(key); out.push(v); } }
    if (out.length !== arr.length) {
      state[k] = out; changed = true;
      try { localStorage.setItem(STORAGE_KEYS[k], JSON.stringify(out)); } catch {}
      setLocalKeyTs(k, Date.now());
      try { syncPush(k, out); } catch {}   // push the small list so the cloud heals
    }
  });
  return changed;
}
if (typeof window !== 'undefined') window.dedupNameLists = dedupNameLists;

/**
 * Overlay any keys that live in IndexedDB (because they overflowed localStorage)
 * onto state. Called once at boot, before the cloud pull, so big locally-cached
 * datasets are restored even though localStorage couldn't hold them. Best-effort.
 */
export async function hydrateLocalCache() {
  for (const [key, storageKey] of Object.entries(STORAGE_KEYS)) {
    try {
      if (localStorage.getItem(storageKey) != null) continue; // localStorage has it — trust that
      const json = await idbGet(storageKey);
      if (json == null) continue;
      const val = JSON.parse(json);
      if (val !== undefined) { state[key] = val; try { window.__tssNoteRemote?.(key, val); } catch {} }
    } catch (e) { /* ignore a single bad key */ }
  }
  dedupNameLists();   // collapse any bloated units/itemCategories restored from IndexedDB
}

/**
 * Persist ONE key to localStorage only — no cloud push. Bumps the key's local
 * timestamp so a background pull keeps (and later heals-pushes) this local copy
 * instead of clobbering it with the older cloud value. Used by editors that batch
 * many rapid edits and sync once via an explicit Save (e.g. the Schedule Builder),
 * so a mid-edit sync can't make a just-added item vanish.
 */
export function saveLocalKey(key) {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  const storageKey = STORAGE_KEYS[key];
  if (!storageKey || state[key] === undefined) return;
  try { localStorage.setItem(storageKey, JSON.stringify(state[key])); } catch (e) { console.warn('[state] local save failed for', key, e?.name || e); }
  setLocalKeyTs(key, Date.now());
}

/** Persist labour-specific data */
export function saveLabourData() {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  const keys = ['labourMaster', 'attendanceLogs', 'labourSalaries', 'labourPayments'];
  keys.forEach(k => {
    localStorage.setItem(STORAGE_KEYS[k], JSON.stringify(state[k]));
    syncPush(k, state[k]);
  });
}

/** Persist equipment data */
export function saveEquipmentData() {
  if (_localWiped) return; // device data was just wiped — never write it back (page is reloading)
  const keys = ['equipmentList', 'equipmentLogs'];
  keys.forEach(k => {
    localStorage.setItem(STORAGE_KEYS[k], JSON.stringify(state[k]));
    syncPush(k, state[k]);
  });
}

/**
 * Load all data from Supabase cloud and merge into local state.
 * Cloud data wins over local if it exists (cloud is authoritative).
 * Returns true if cloud data was loaded.
 */
export async function loadFromCloud() {
  try {
    const cloudData = await syncPullAll();
    if (!cloudData || !Object.keys(cloudData).length) { markSyncReady(); return false; }

    let merged = 0, kept = 0;
    const rawCust = cloudData.pettyCashCustodians?.data;
    for (const [key, storageKey] of _cloudOrder(STORAGE_KEYS)) {
      const c0 = cloudData[key];
      if (!c0 || c0.data === undefined || c0.data === null) continue;
      const c = { ...c0, data: _scoped(key, c0.data, rawCust) };
      const cloudTs = Date.parse(c.updatedAt) || 0;
      const localTs = getLocalKeyTs(key);
      let newJson; try { newJson = JSON.stringify(c.data); } catch { newJson = null; }
      let curJson; try { curJson = JSON.stringify(state[key]); } catch { curJson = null; }
      // Keep local ONLY if it genuinely differs AND is newer (un-synced offline
      // edits from this device). Otherwise the cloud copy wins so every device —
      // and every module — converges to the same data.
      if (newJson !== null && curJson === newJson) { setLocalKeyTs(key, cloudTs); seedSyncBaseline(key, c.data); continue; }
      // ANTI-CLOBBER / RECOVERY: never let an EMPTY cloud value overwrite populated
      // local data. If a buggy/empty client wiped the shared cloud copy, the device
      // that still holds the real data restores it by re-pushing instead of adopting.
      if (_adoptEmptyBin(key, c.data, cloudTs)) { setLocalKeyTs(key, cloudTs); merged++; continue; }
      if (_isEmptyVal(c.data) && !_isEmptyVal(state[key])) {
        syncPush(key, state[key]);
        kept++;
        continue;
      }
      if (localTs && localTs > cloudTs + 1000 && curJson !== null) {
        syncPush(key, state[key]); // local newer & different → re-push (queued until ready)
        kept++;
        continue;
      }
      state[key] = c.data; try { window.__tssNoteRemote?.(key, c.data); } catch {}
      localStorage.setItem(storageKey, newJson);
      setLocalKeyTs(key, cloudTs);
      seedSyncBaseline(key, c.data); // adopted cloud → don't re-push unchanged
      merged++;
    }
    reconcileRecycleBin();   // never show a binned record the cloud copy still held
    console.log(`[sync] Loaded ${merged} keys from cloud (kept ${kept} newer-local)`);
    flushPendingTombstones();
    markSyncReady();
    // If login booted the app before this slow cloud pull finished, the current
    // view was rendered from empty state (the "Add Client" screen). Now that the
    // real data is in, refresh the view so it appears without the user navigating.
    if (merged > 0) notifySaved();
    if (merged > 0 && typeof window !== 'undefined' && typeof window.refreshCurrentView === 'function') {
      try { window.refreshCurrentView(); } catch {}
    }
    return merged > 0;
  } catch (e) {
    console.warn('[sync] loadFromCloud failed:', e);
    markSyncReady();
    return false;
  }
}

/**
 * Push all current local data to Supabase (full upload).
 * Use after first signup or backup restore.
 */
export async function pushAllToCloud() {
  return syncPushAll(state, STORAGE_KEYS);
}

/** Demo seeding is disabled — new accounts start empty. Kept as a no-op
 *  so existing imports/window bindings don't break. */
export function seedDemoData() { /* no demo data — fresh start for all users */ }

/**
 * One-time removal of the legacy built-in demo data ("City Mall Phase 1" /
 * "DEMO" client / "Demo Supplier Co." etc.) that older builds seeded into
 * accounts. Matches on the exact seed signatures only, so real user records
 * named similarly are never touched. Returns true if anything was removed.
 */
export function purgeDemoData() {
  const n0 = state.clients.length + state.projects.length + state.vendors.length + state.rawMaterials.length + (state.locations || []).length;

  // Default seeded "Main HQ Store" location — remove it (inventory/tools/assets/purchase)
  state.locations = (state.locations || []).filter(l =>
    !((l.id === 'loc_store_1') || (l.name === 'Main HQ Store' && l.type === 'Warehouse')));

  // Demo client: name 'DEMO' tied to the demo project name
  const demoClientIds = (state.clients || [])
    .filter(c => c.name === 'DEMO' && c.projectName === 'City Mall Phase 1')
    .map(c => c.id);
  if (demoClientIds.length) {
    state.clients = state.clients.filter(c => !demoClientIds.includes(c.id));
    demoClientIds.forEach(id => { if (state.items && state.items[id]) delete state.items[id]; });
  }

  // Demo project (exact name + code)
  state.projects = (state.projects || []).filter(p => !(p.name === 'City Mall Phase 1' && p.code === 'CMP-001'));

  // Demo vendor (exact name + GST)
  state.vendors = (state.vendors || []).filter(v => !(v.name === 'Demo Supplier Co.' && v.gst === '24AAAAA0000A1Z5'));

  // Demo raw material / tool (exact seed ids + names)
  state.rawMaterials = (state.rawMaterials || []).filter(r =>
    !((r.id === 'rm_1' && r.name === 'Cement') || (r.id === 'rm_2' && r.name === 'Drill Machine')));

  const n1 = state.clients.length + state.projects.length + state.vendors.length + state.rawMaterials.length + (state.locations || []).length;
  return n1 !== n0;
}
if (typeof window !== 'undefined') window.purgeDemoData = purgeDemoData;

/**
 * Link existing projects to the shared client master (Client → Projects).
 * For each project that has a clientName but no valid clientId, find a client
 * by name (case-insensitive) or create one from the project's embedded client
 * fields, then set project.clientId. Idempotent. Returns true if it changed data.
 */
export function migrateClientsProjects() {
  let changed = false;
  if (!state.clients) state.clients = [];
  const clients = state.clients;
  const byName = (nm) => clients.find(c => (c.name || '').trim().toLowerCase() === (nm || '').trim().toLowerCase());
  (state.projects || []).forEach(p => {
    if (p.clientId && clients.some(c => c.id === p.clientId)) return;
    const nm = (p.clientName || '').trim();
    if (!nm) return;
    let c = byName(nm);
    if (!c) {
      c = {
        id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        name: nm, contact: p.clientContact || '', phone: p.clientPhone || '', email: p.clientEmail || '',
        gst: p.clientGst || '', pan: p.clientPan || '', address: p.clientAddress || '',
        createdAt: new Date().toISOString(),
      };
      clients.push(c); changed = true;
    }
    if (p.clientId !== c.id) { p.clientId = c.id; changed = true; }
  });
  return changed;
}
if (typeof window !== 'undefined') window.migrateClientsProjects = migrateClientsProjects;

/** Apply a change pushed from another device/tab (realtime) into local state. */
let _rtRefreshTimer = null;
let _rtChangedKeys = new Set();
export function applyRemoteChange(key, data, opts = {}) {
  const storageKey = STORAGE_KEYS[key];
  if (!storageKey) { console.warn('[rt] unknown module key:', key); return; }
  data = _scoped(key, data);
  if (_partial.has(key)) {
    seedSyncBaseline(key, data);   // our subset is the baseline — don't re-push it on every save
    let a, b; try { a = JSON.stringify(data); b = JSON.stringify(state[key]); } catch {}
    if (a !== undefined && a === b) return;
  }
  // An emptied recycle bin is legitimate — adopt it (keeping only newer offline deletes).
  if (_adoptEmptyBin(key, data, Date.now() - 5000)) { _rtChangedKeys.add(key); return; }
  // ANTI-CLOBBER: ignore a realtime event that would replace our populated local
  // data with an empty value (another device wiped it) — and re-push to heal it.
  // Not for a push RESPONSE: the server merged our own payload, so an empty result
  // means our records were deleted, not wiped.
  if (!opts.fromPush && _isEmptyVal(data) && !_isEmptyVal(state[key])) {
    console.warn('[rt] ignoring empty remote value for "' + key + '" — keeping local data');
    try { syncPush(key, state[key]); } catch {}
    return;
  }
  console.log('[rt] applying remote change → state.' + key, Array.isArray(data) ? data.length + ' rows' : typeof data);
  state[key] = data; try { window.__tssNoteRemote?.(key, data); } catch {}
  try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch {}
  reconcileRecycleBin();  // a remote push may have re-added a binned item — strip it again
  if (key === 'units' || key === 'itemCategories') dedupNameLists();
  _rtChangedKeys.add(key);
  // Debounce a single UI refresh after a burst of remote changes. Kept short so
  // realtime changes appear near-instantly (only long enough to coalesce a burst
  // of keys arriving together).
  if (_rtRefreshTimer) clearTimeout(_rtRefreshTimer);
  _rtRefreshTimer = setTimeout(() => {
    const keys = [..._rtChangedKeys]; _rtChangedKeys.clear();
    try { _renderForKeys(keys); } catch (e) { console.warn('[rt] render error:', e); }
    if (typeof window !== 'undefined' && typeof window.refreshCurrentView === 'function') window.refreshCurrentView();
    if (typeof window !== 'undefined' && typeof window.showToast === 'function') window.showToast('🔄 Updated from another device', 'info');
  }, 120);
}

/**
 * Route changed module keys to their renderers so the live screen updates even
 * if it isn't the "current view" switchView would refresh. Renderers are on
 * window (set by their modules); guarded so a missing one never throws.
 */
function _renderForKeys(keys) {
  if (typeof window === 'undefined') return;
  const call = (fn) => { try { if (typeof window[fn] === 'function') window[fn](); } catch (e) { console.warn('[rt] ' + fn, e); } };
  const map = {
    clients: ['renderPartiesList', 'renderProjectsHome', 'renderClientHub'],
    projects: ['renderProjectsHome', 'renderProjectDashboard'],
    saleInvoices: ['renderSaleInvoices', 'renderSalesLedger', 'renderPartiesList', 'renderCashFlow'],
    invoices: ['renderInvoiceHistory', 'renderPartiesList', 'renderCashFlow'],
    abstracts: ['renderAbstractsList', 'renderPartiesList', 'renderCashFlow'],
    changeOrders: ['renderRABilling'],
    guarantees: ['renderGuarantees'],
    subcontracts: ['renderSubcontractors'],
    subPayments: ['renderSubcontractors', 'renderCashFlow'],
    labourBills: ['renderCashFlow'],
    paymentsIn: ['renderPaymentInList', 'renderPartiesList', 'renderCashFlow'],
    vendors: ['renderVendorLedger', 'renderPartiesList'],
    vendorMaterials: ['renderVendorLedger', 'renderPartiesList', 'renderCashFlow', '_viRefresh'],
    vendorPayments: ['renderVendorLedger', 'renderPartiesList', 'renderCashFlow'],
    labourMaster: ['renderLabourMasterList', 'renderMonthlyMuster', 'renderPartiesList'],
    attendanceLogs: ['renderMonthlyMuster'],
    labourPayments: ['renderPartiesList', 'renderCashFlow'],
    accounts: ['renderAccounts'],
    expenses: ['renderExpenseCategories', 'renderCashFlow'],
    issues: ['renderIssues'],
    rawMaterials: ['renderLiveInventory', 'renderItemsMasterView'],
    inventoryTx: ['renderLiveInventory'],
    equipmentList: ['renderEquipmentView'],
    itemsMaster: ['renderItemsMasterView'],
    itemCategories: ['renderItemsMasterView'],
    estimations: ['renderEstimationView'],
    projectDocs: ['renderProjectDocs'],
    execActivities: ['renderExecEngine'],
    execBaselines: ['renderExecEngine'],
    execPlans: ['renderExecEngine'],
    execChanges: ['renderExecEngine'],
    execActuals: ['renderExecEngine'],
    execAssignments: ['renderExecEngine'],
    scheduleLocations: ['renderScheduleBuilder'],
    planLocations: ['renderScheduleBuilder', 'renderExecEngine'],
    planActivities: ['renderScheduleBuilder', 'renderExecEngine'],
    planActuals: ['renderScheduleBuilder', 'renderExecEngine'],
    planBaselines: ['renderExecEngine'],
    planMilestones: ['renderExecEngine'],
    inspections: ['renderInspections', 'renderScheduleBuilder'],
    checklistRuns: ['renderInspections'],
    checklistTemplates: ['renderInspections'],
    siteInstructions: ['renderSiteActions'],
    meetingMinutes: ['renderSiteActions'],
    sitePhotos: ['renderFieldMedia'],
    docRegister: ['renderDocControl'],
    docRfis: ['renderDocControl'],
    docSubmittals: ['renderDocControl'],
    docTransmittals: ['renderDocControl'],
    docHandover: ['renderDocControl'],
    costCodes: ['renderCostControl'],
    projectBudgets: ['renderCostControl'],
    costEntries: ['renderCostControl'],
    contractChanges: ['renderContractChanges'],
    contractDeposits: ['renderContractChanges'],
    pvSetup: ['renderContractChanges'],
    bankRecons: ['renderAccountsDesk'],
    tallyLedgers: ['renderAccountsDesk'],
    payrollRuns: ['renderPayroll'],
    labourLeaves: ['renderPayroll'],
    hrSettings: ['renderPayroll'],
    machinePlans: ['renderMachineDesk'],
    machineServices: ['renderMachineDesk'],
    machineAllocs: ['renderMachineDesk'],
    machineHires: ['renderMachineDesk'],
    vehicleTrips: ['renderMachineDesk'],
    machinePings: ['renderMachineDesk'],
    stockReservations: ['renderInventoryDesk'],
    gatePasses: ['renderInventoryDesk'],
    contracts: ['renderCrmDesk'],
    labTests: ['renderQsDesk'],
    capas: ['renderQsDesk'],
    permits: ['renderQsDesk'],
    toolboxTalks: ['renderQsDesk'],
    ppeInspections: ['renderQsDesk'],
    jsas: ['renderQsDesk'],
    safetyAudits: ['renderQsDesk'],
    complianceItems: ['renderCompliance'],
    ownerTargets: ['renderOwnerDesk'],
    ownerPrefs: ['renderOwnerDesk'],
    leads: ['renderCrmDesk'],
    tenders: ['renderCrmDesk'],
    staffPunches: ['_stfRefresh'],
    staffFaces: ['_stfRefresh'],
    staffLeaves: ['_stfRefresh'],
    staffAttSettings: ['_stfRefresh'],
    workerTasks: ['_wpRefresh'],
    delayItems: ['renderIssues', 'renderSiteActions'],
    meetings: ['renderIssues'],
    materialRequests: ['_prRefresh', 'renderProjectHome'],
    rfqs: ['_prRefresh'],
    notifSettings: [],
    purchaseOrders: ['renderPurchaseOrders', '_prRefresh', '_rvRefresh'],
    purchaseReturns: ['renderPurchaseReturns', '_rvRefresh'],
    grnRecords: ['_rvRefresh', '_viRefresh'],
    toolRegister: ['renderToolsModule'],
    toolIssues: ['renderToolsModule'],
    currencySettings: ['hideRestrictedSidebar'],
  };
  const seen = new Set();
  keys.forEach(k => (map[k] || []).forEach(fn => { if (!seen.has(fn)) { seen.add(fn); call(fn); } }));
  // Parties list + closing balance always reflect the latest if it's open.
  if (document.getElementById('partyRoot') && typeof window.renderPartiesList === 'function') {
    try { window.renderPartiesList(); } catch {}
  }
}
/** Start live cloud sync (other devices' changes appear instantly). */
export function startCloudRealtime() {
  if (typeof window !== 'undefined' && typeof window.startRealtime === 'function') window.startRealtime(applyRemoteChange);
}
if (typeof window !== 'undefined') window.startCloudRealtime = startCloudRealtime;

/**
 * Pull the latest cloud data and apply any keys that are newer than the local
 * copy. This is the reliable cross-device safety net: realtime (postgres_changes)
 * delivers instant updates when the socket is healthy, but a periodic pull +
 * pull-on-focus guarantees every module (not just clients/projects) shows the
 * newest data within seconds on every device — even if the realtime socket
 * dropped or the device was asleep.
 */
let _pulling = false;
export async function pullRemoteUpdates() {
  if (_pulling) return 0;
  _pulling = true;
  try {
    const cloud = await syncPullAll();
    if (!cloud) return 0;
    let applied = 0;
    const rawCust = cloud.pettyCashCustodians?.data;
    for (const [key, storageKey] of _cloudOrder(STORAGE_KEYS)) {
      const c0 = cloud[key];
      if (!c0 || c0.data === undefined || c0.data === null) continue;
      const c = { ...c0, data: _scoped(key, c0.data, rawCust) };
      let newJson; try { newJson = JSON.stringify(c.data); } catch { continue; }
      let curJson; try { curJson = JSON.stringify(state[key]); } catch { curJson = null; }
      const cloudTs = Date.parse(c.updatedAt) || 0;
      if (curJson === newJson) { setLocalKeyTs(key, cloudTs); seedSyncBaseline(key, c.data); continue; } // already in sync
      // ANTI-CLOBBER / RECOVERY: an empty cloud value must never wipe populated
      // local data — re-push our copy to restore the shared cloud instead.
      if (_adoptEmptyBin(key, c.data, cloudTs)) { setLocalKeyTs(key, cloudTs); applied++; continue; }
      if (_isEmptyVal(c.data) && !_isEmptyVal(state[key])) { syncPush(key, state[key]); continue; }
      // Cloud differs from local. Keep local if we have a genuine un-synced edit
      // (it will be pushed).
      if (hasPendingPush(key)) continue;
      // TIMESTAMP GUARD (symmetric to the push-side anti-clobber): if OUR copy is
      // newer than the cloud's, the cloud has gone backwards (a stale device
      // clobbered it) — heal it by re-pushing our copy instead of adopting the
      // older data. Only adopt when the cloud is genuinely newer, so no device can
      // resurrect old data or drop newer data.
      const localTs = getLocalKeyTs(key) || 0;
      if (localTs && cloudTs && localTs > cloudTs) { syncPush(key, state[key]); continue; }
      state[key] = c.data; try { window.__tssNoteRemote?.(key, c.data); } catch {}
      try { localStorage.setItem(storageKey, newJson); } catch {}
      setLocalKeyTs(key, cloudTs);
      seedSyncBaseline(key, c.data);                          // adopted → don't re-push
      applied++;
    }
    if (applied && typeof window !== 'undefined') {
      reconcileRecycleBin();     // re-strip binned items a stale device may have re-pushed
      dedupNameLists();          // collapse any bloated units/itemCategories pulled from cloud
      if (typeof window.refreshCurrentView === 'function') window.refreshCurrentView();
      // Silent: data refreshes in place; no popup for routine background pulls.
    }
    return applied;
  } catch (e) {
    console.warn('[sync] pullRemoteUpdates failed:', e);
    return 0;
  } finally { _pulling = false; }
}
if (typeof window !== 'undefined') window.pullRemoteUpdates = pullRemoteUpdates;

/**
 * Near-real-time cross-device sync safety net: pull every 20s while online,
 * and immediately whenever the app/tab/window regains focus (i.e. the moment
 * you switch to another device). Idempotent.
 */
export function startPeriodicSync() {
  if (typeof window === 'undefined' || window.__periodicSyncStarted) return;
  window.__periodicSyncStarted = true;
  setInterval(() => { if (navigator.onLine) pullRemoteUpdates(); }, 20000);
  window.addEventListener('focus', () => { if (navigator.onLine) pullRemoteUpdates(); });
  window.addEventListener('online', () => pullRemoteUpdates());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) pullRemoteUpdates();
  });
}
if (typeof window !== 'undefined') window.startPeriodicSync = startPeriodicSync;

/** Migrate existing data — assign projectId to records that don't have one */
export function migrateToProjects() {
  const defaultProjId = state.projects[0]?.id;
  if (!defaultProjId) return;
  const arrKeys = ['clients','estimates','sheets','abstracts','invoices','paymentsIn','expenses',
    'vendors','vendorMaterials','vendorPayments','rawMaterials','inventoryTx','locations',
    'itemTransfers','maintenanceLogs','labourMaster','attendanceLogs','equipmentList','equipmentLogs',
    'labourSalaries','labourPayments','purchaseOrders','purchaseReturns','fixedAssets',
    'saleInvoices','proformaInvoices','saleOrders','deliveryChallans','saleReturns',
    'saleFixedAssets','otherIncome','itemsMaster','savedPOs',
    'leads','tenders','cubeTests','ncrReports','incidents','ppeChecks',
    'equipUtilization','dailyProgress','milestones','qualityChecks',
    'planningTasks','taskMaterials','taskEquipment','issues','concretePours',
    'execActivities','execBaselines','execPlans','execChanges','execActuals','execAssignments','scheduleLocations'];
  arrKeys.forEach(key => {
    if (Array.isArray(state[key])) {
      state[key].forEach(rec => { if (!rec.projectId) rec.projectId = defaultProjId; });
    }
  });
}

export { STORAGE_KEYS };
