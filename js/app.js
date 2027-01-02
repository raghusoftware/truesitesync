import './icons.js?v=1.0.0';
import { state, saveAllData, saveLabourData, saveEquipmentData, seedDemoData, migrateToProjects, loadFromCloud, pushAllToCloud, hydrateLocalCache, dedupNameLists } from './modules/state.js';
import { getSupabase } from './database/supabase.js';
import { installErrorMonitor } from './database/errorMonitor.js';
import { installPdfMonochrome } from './modules/pdfMono.js?v=1.5.54';
import { getSyncStatus } from './database/sync.js';
import { loadUserOrg, loadOrgMembers, loadOrgInvites, renderOrgSettings, createOrganization, bindOrgWindowFunctions, getCurrentOrg } from './modules/organization.js?v=1.6.70';
import { isSuperAdmin, renderSuperAdminDashboard, bindSuperAdminFunctions } from './modules/superAdmin.js?v=1.7.8';
import { showToast, getAllLocations, isNameTaken, refreshPurchaseDropdowns, populateDropdowns, setDateFields, formatINR, formatINR2, printReport, getCompanyHeaderForPDF } from './modules/utils.js?v=1.0.8';
import { subscribe, publish, EVENTS } from './modules/events.js';
import {
  calcPurchaseTotal, calcQty, calcEstimateRow, calcEstimateTotal,
  calculateLiveBill, buildClientLedger, savePaymentIn, saveExpense,
  saveVendorPayment, savePurchaseBill, renderVendorLedger, deleteVendorRecord,
  renderAccounts, openAccountModal, saveAccount, renderReports,
  renderMasterClientList, renderMasterVendorList, exportMasterList,
  exportVendorLedgerPDF, exportClientStatementPDF
} from './modules/finance.js?v=1.6.49';
import {
  renderReportsDashboard, openReportCategory, runReport,
  searchReports, filterCatReports, applyFilters, clearFilters,
  exportReportPDF, exportReportExcel, printCurrentReport,
} from './controllers/reportController.js?v=1.6.107';
import {
  openEntryForm, saveEntry, closeEntryForm, deleteEntry
} from './modules/formEngine.js';
import {
  renderPlanningView, refreshTaskList, openTaskForm, saveTask, deleteTask, closeTaskForm,
  openTaskDetail, closeTaskDetail, switchPlanTab,
  addTaskMaterial, saveMaterial as planSaveMaterial, removeMaterial as planRemoveMaterial, onMaterialSelect as planOnMaterialSelect,
  addTaskEquipment, saveEquipment as planSaveEquipment, removeEquipment as planRemoveEquipment,
  checkResourceAvailability, runPreflight
} from './modules/planning.js?v=1.3.27';
import {
  openLocationModal, saveLocation, deleteLocation, renderAssetsView,
  openTransferModal, executeTransfer, openMaintenanceModal, saveMaintenance,
  renderMaintenanceLogs, showAssetHistory, openEquipmentModal, saveEquipment,
  renderEquipmentView, saveEquipmentLog, renderEquipmentLog,
  deleteEquipment, deleteEquipmentLog
} from './modules/fleet.js?v=1.0.6';
import {
  switchView, handleDescInput,
  goProjectsHome, renderProjectsHome, openProject, renderProjectDashboard,
  openClientProjects, backToClients, projHomeAction, _projFormClientChanged,
  openProjectForm, closeProjectForm, saveProject, deleteProject,
  addBOQRow, removeBOQRow, calcBOQRow, handleBOQUpload, downloadBOQTemplate,
  addNewBOQGroup, switchBOQTab, deleteActiveBOQGroup,
  renderGlobalDashboard, clearDashboardFilters, renderAnalyticsDashboard,
  openVendorModal, saveVendor,
  addPurchaseRow, updatePurRowNums,
  openRawMaterialModal, saveRawMaterial,
  saveItem, saveInventoryTx, renderLiveInventory,
  convertSheetToEstimate, directInvoiceFromSheet,
  generateAbstractFromSheet, confirmAndSaveAbstract,
  renderAbstractsList, deleteAbstract,
  openAbstractEditor, closeAbstractEditor, addAbstractEditRow, removeAbstractEditRow, calcAbstractEditRow, saveAbstractEdits,
  loadPendingAbstractsForBilling, toggleGstInputs,
  generateFinalInvoice, renderInvoiceHistory,
  cancelInvoice, deleteInvoice, openInvoiceInfo,
  openLabourModal, saveLabour, renderLabourMasterList, deleteLabour,
  loadAttendanceSheet, saveAttendance, renderMonthlyMuster,
  generateLabourSalary, downloadMusterCard,
  openLabourPaymentModal, saveLabourPayment,
  toggleSidebarDropdown,
} from './modules/ui.js?v=1.7.78';
import { exportAbstractPDF, exportDetailedAbstractPDF, exportDetailedAbstractExcel, exportRABillExcel } from './modules/abstractExports.js?v=1.6.75';
import { exportSimpleMeasurementPdf, exportDetailedMeasurementPdf, exportToExcel, exportDetailedMeasurementExcel } from './modules/measurementExports.js?v=1.8.3';
import { exportInvoicePDF, exportEstimatePDF } from './modules/invoiceExports.js?v=1.6.29';
import { exportSaleInvoicePDF, printSaleInvoice, shareSaleInvoice, exportSalesLedgerPDF, exportSalesLedgerExcel, shareSalesLedger } from './modules/saleExports.js?v=1.3.28';
import { renderPettyCash } from './modules/pettyCash.js?v=1.3.0';
import { renderNotifications } from './modules/notifications.js?v=1.2.0';
import { initNotifWatcher, startNotifChecks } from './modules/notifRules.js?v=1.0.0';
import { initPush } from './modules/push.js?v=1.1.0';
import { renderIssues } from './modules/issues.js?v=1.3.27';
import { renderExecution } from './modules/execution.js?v=1.6.132';
import './modules/chat.js?v=1.1.1';
import './modules/projectReport.js?v=1.3.37';
import './modules/financeReports.js?v=1.3.41';
import './modules/ledgerReports.js?v=1.0.1';
import './modules/mobileShell.js?v=1.6.105';
import './modules/onboarding.js?v=1.0.2';
import './modules/payApplication.js?v=1.0.1';
import './modules/businessMode.js';
import './modules/bizHome.js?v=1.0.0';
import './modules/labourHome.js?v=1.0.7';
import './modules/calcTools.js?v=1.0.1';
import './modules/appShell.js?v=1.0.47';
import './modules/staffAttendance.js?v=1.0.1';
import './modules/procurement.js?v=1.0.2';
import './modules/receiving.js?v=1.0.0';
import './modules/vendorInsight.js?v=1.0.0';
import './modules/inspections.js?v=1.0.0';
import './modules/siteActions.js?v=1.0.0';
import './modules/fieldMedia.js?v=1.0.2';
import './modules/docControl.js?v=1.0.0';
import './modules/costControl.js?v=1.0.1';
import './modules/contractChanges.js?v=1.0.1';
import './modules/accountsDesk.js?v=1.0.0';
import './modules/payroll.js?v=1.0.0';
import './modules/machineDesk.js?v=1.0.0';
import './modules/inventoryDesk.js?v=1.0.0';
import './modules/crmDesk.js?v=1.0.0';
import './modules/qsDesk.js?v=1.0.0';
import './modules/ownerDesk.js?v=1.0.1';
import './modules/wps.js?v=1.0.2';
import './modules/ipc.js?v=1.0.2';
import './modules/guarantees.js?v=1.0.3';
import './modules/subcontractors.js?v=1.0.3';
import './modules/pieceRate.js?v=1.1.4';
import './modules/orgTeam.js?v=1.4.10';
import './modules/cashFlow.js?v=1.6.63';
import './modules/bankCash.js?v=1.0.0';
import './modules/recycleBin.js?v=1.6.65';
import { renderRecipeView, recipeFilterList, recipeOpenEditor, recipeCloseEditor, recipeAddRow, recipeSave, recipeDelete, loadRecipeItemsDropdown, renderExistingRecipesList, loadRecipeEditor, addRecipeIngredientRow, saveRecipe, deleteRecipe } from './modules/recipe.js?v=1.1.1';
import { createNewEstimate, closeEstimateEditor, addEstimateRow, saveEstimate, renderEstimatesList } from './modules/estimate.js?v=1.3.2';
import './modules/estimateFlow.js?v=1.0.4';
import './modules/estimation.js?v=1.0.6';
import './modules/executionEngine.js?v=1.6.92';
import './modules/scheduleBuilder.js?v=1.6.102';
import { renderClientHub, openClientModal, saveClient, renderClientTable, editClient, deleteClient } from './modules/clientHub.js?v=1.6.61';
import { loadCompanyProfile, saveCompanyProfile, handleLogoUpload, removeCompanyLogo, updateProfilePreview } from './modules/companyProfile.js';
import { openItemModal, renderItemMasterTable, editItem, renderRawMaterialTable, editRawMaterial, deleteRawMaterial } from './modules/masterData.js';
import './modules/units.js?v=1.2.1';
import './modules/inventoryList.js?v=1.0.2';
import './modules/toolsUI.js?v=1.0.1';
import './modules/touchDnd.js?v=1.0.1';
import './modules/unitConverter.js?v=1.0.0';
import './modules/itemsMaster.js?v=1.1.5';
import './modules/projectDocs.js?v=1.0.0';
import { exportJSONBackup, restoreJSONBackup } from './modules/backupRestore.js?v=1.0.1';
import { renderSalesLedger, clearSalesLedgerFilters, cancelInvoiceFromLedger, deleteInvoiceFromLedger, viewInvoiceFromLedger } from './modules/salesLedger.js?v=1.6.53';
import { renderPurchaseLedger, clearPurchaseLedgerFilters, viewPurchaseBill, deletePurchaseBill, previewPurchaseBillPDF, openPurchaseBillPDF, savePurchaseBillPDF, openPurchaseFormPanel, closePurchaseFormPanel, addPurchaseRowToPanel, updatePanelRowNums, calcPanelPurchaseTotal, savePanelPurchaseBill } from './modules/purchase.js?v=1.6.92';
import './modules/purchaseScan.js?v=1.0.2';   // registers window.purScanBill / purScanHandleFile (OCR)
import { renderPartiesList, renderPartyTransactions, selectParty, _editParty, _deleteParty } from './modules/parties.js?v=1.6.63';
import { closeFullScreenForm } from './modules/formHelpers.js';
import { openPaymentOutForm, savePaymentOutForm, renderPaymentOut, clearPaymentOutFilters, deletePaymentOutRecord, openExpenseForm, saveExpenseForm, renderExpenseCategories, selectExpenseCategory, renderExpenseTransactions } from './modules/expenseOut.js?v=1.6.89';
import { renderPaymentsHub } from './modules/paymentsUI.js?v=1.0.11';
import { openPurchaseOrderForm, addPOFormRow, calcPOFormTotal, savePurchaseOrderForm, renderPurchaseOrders, clearPOFilters, deletePurchaseOrder, openPurchaseReturnForm, savePurchaseReturnForm, renderPurchaseReturns, deletePurchaseReturn, openFixedAssetForm, saveFixedAssetForm, renderFixedAssets, deleteFixedAsset } from './modules/purchaseDocs.js?v=1.6.77';
import { openProformaInvoiceForm, addPIFormRow, calcPIFormTotal, saveProformaInvoiceForm, renderProformaInvoices, clearPIFilters, deleteProformaInvoice, openPaymentInForm, savePaymentInForm, renderPaymentInList, clearPaymentInFilters, deletePaymentIn, openSaleOrderForm, addSOFormRow, calcSOFormTotal, saveSaleOrderForm, renderSaleOrders, clearSOFilters, deleteSaleOrder, openDeliveryChallanForm, saveDeliveryChallanForm, renderDeliveryChallans, clearDCFilters, deleteDeliveryChallan, openSaleReturnForm, saveSaleReturnForm, renderSaleReturns, clearSRFilters, deleteSaleReturn, openSaleFixedAssetForm, saveSaleFixedAssetForm, renderSaleFixedAssets, clearSFAFilters, deleteSaleFixedAsset, openOtherIncomeForm, saveOtherIncomeForm, renderOtherIncome, clearOIFilters, deleteOtherIncome } from './modules/saleDocs.js?v=1.0.8';
import { openSaleInvoiceForm, addSIFormRow, calcSIFormTotal, saveSaleInvoiceForm, setSIPayMode, loadSIPendingItems, addSIPendingItem, onSIItemInput, onSIClientChange, onSIProjectChange, onSIWOChange, searchSIPO, closeSIDropdowns, renderSaleInvoices, deleteSaleInvoice, viewSaleInvoiceInfo, _navigateToAbstract, _navigateToSheet } from './modules/saleInvoice.js?v=1.6.69';
import { hideAutocomplete, handleSheetProjectChange, onMeasureItemInput, onMeasureDescInput, closeBoqDropdowns, showBOQQuickRef, onSheetBoqGroupChange, createNewSheet, confirmCloseSheet, handleSheetClientChange, addMoreEntries, saveEntries, loadSheet, renderSavedSheets, deleteSheet, renderMeasurementList, deleteMeasurementSheet, getCustomColumns, openCustomColumnsModal, closeCustomColumnsModal, addCustomColumn, removeCustomColumn, toggleBBSSection, addBBSRow, calcBBSRow, postBBSToSheet, toggleAttachmentsSection, addSheetAttachments, removeSheetAttachment } from './modules/sheet.js?v=1.7.17';
import {
  initRBAC, getCurrentUser, isLoggedIn, loginUser, logoutUser,
  hasAccess, enforceAccess, hideRestrictedSidebar,
  showLoginPage, handleLogin, toggleAuthMode,
  loginUserSupabase, signupUserSupabase, loginWithGoogle,
  resendConfirmation, backToLogin,
  _ensureRbacUser,
  renderUsersRolesPanel, openUserForm, saveUser, deleteUser, closeUserForm,
  togglePermission, toggleGroupPermissions
} from './modules/rbac.js?v=1.6.110';
import {
  THEMES, getThemeList, getActiveThemeId, setActiveTheme, renderWithTheme,
  getPrintSettings as getPrintSettingsTheme, getMargins, fmtINR, numWords
} from './modules/pdfThemes.js?v=1.0.2';
import {
  renderSettingsView, switchSettingsTab, openSettingsSection, backToSettingsHome, settPrintSwitchDoc, savePrintConfig, resetPrintConfig,
  settThemeSwitchDoc, selectTheme, saveCurrencySettings, saveAutoNumbering,
  anPreview, restoreJSONBackupFromSettings, saveHeaderSettings, resetHeaderSettings
} from './modules/settings.js?v=1.6.90';
import {
  renderMicroPlanningView, mpGenerate, mpToggleUtil, mpSaveProgress,
  mpExportDayPDF, mpPrintDay, mpSwitchMode,
  mpOpenTaskForm, mpAddLabourRow, mpCloseTaskForm, mpSaveTask, mpDeleteTask,
  decomposeTasksToDaily, calculateLaborRequirements, allocateLabor,
  detectConflicts, generateDailySheet, reallocateForDelays, computeUtilization,
  computeProjectPnL
} from './modules/microPlanning.js?v=1.4.45';

// Expose every function to window for inline onclick handlers
Object.assign(window, {
  // Unified Payments (Payment Out + In)
  renderPaymentsHub,
  // Planning & Scheduling
  renderPlanningView, checkResourceAvailability,
  _planRender: renderPlanningView,
  _planRefreshList: refreshTaskList,
  // Recipe aliases
  _recipeFilterList: recipeFilterList, _recipeOpenEditor: recipeOpenEditor,
  _recipeCloseEditor: recipeCloseEditor, _recipeAddRow: recipeAddRow,
  _recipeSave: recipeSave, _recipeDelete: recipeDelete,
  _planOpenTaskForm: openTaskForm,
  _planSaveTask: saveTask,
  _planDeleteTask: deleteTask,
  _planCloseForm: closeTaskForm,
  _planOpenTaskDetail: openTaskDetail,
  _planCloseDetail: closeTaskDetail,
  _planSwitchTab: switchPlanTab,
  _planAddMaterial: addTaskMaterial,
  _planSaveMaterial: planSaveMaterial,
  _planRemoveMaterial: planRemoveMaterial,
  _planOnMaterialSelect: planOnMaterialSelect,
  _planAddEquipment: addTaskEquipment,
  _planSaveEquipment: planSaveEquipment,
  _planRemoveEquipment: planRemoveEquipment,
  _planRunPreflight: runPreflight,
  // Report Controller
  renderReportsDashboard, openReportCategory, runReport,
  searchReports, filterCatReports, applyFilters, clearFilters,
  exportReportPDF, exportReportExcel, printCurrentReport,
  // Form Engine
  _efOpen: openEntryForm, _efSave: saveEntry, _efClose: closeEntryForm, _efDelete: deleteEntry,
  // State
  state, saveAllData, saveLabourData, saveEquipmentData, seedDemoData, migrateToProjects,
  // Utils
  showToast, getAllLocations, isNameTaken, refreshPurchaseDropdowns,
  populateDropdowns, setDateFields, formatINR, formatINR2,
  printReport, getCompanyHeaderForPDF,
  // Events
  subscribe, publish, EVENTS,
  // Finance
  calcPurchaseTotal, calcQty, calcEstimateRow, calcEstimateTotal,
  calculateLiveBill, buildClientLedger, savePaymentIn, saveExpense,
  saveVendorPayment, savePurchaseBill, renderVendorLedger, deleteVendorRecord,
  renderAccounts, openAccountModal, saveAccount, renderReports,
  renderMasterClientList, renderMasterVendorList, exportMasterList,
  exportVendorLedgerPDF, exportClientStatementPDF,
  // Fleet
  openLocationModal, saveLocation, deleteLocation, renderAssetsView,
  openTransferModal, executeTransfer, openMaintenanceModal, saveMaintenance,
  renderMaintenanceLogs, showAssetHistory, openEquipmentModal, saveEquipment,
  renderEquipmentView, saveEquipmentLog, renderEquipmentLog,
  deleteEquipment, deleteEquipmentLog,
  // UI
  switchView, handleDescInput, hideAutocomplete,
  goProjectsHome, renderProjectsHome, openProject, renderProjectDashboard,
  openClientProjects, backToClients, projHomeAction, _projFormClientChanged,
  openProjectForm, closeProjectForm, saveProject, deleteProject,
  addBOQRow, removeBOQRow, calcBOQRow, handleBOQUpload, downloadBOQTemplate,
  addNewBOQGroup, switchBOQTab, deleteActiveBOQGroup,
  handleSheetProjectChange, onMeasureItemInput, onMeasureDescInput, closeBoqDropdowns, showBOQQuickRef, onSheetBoqGroupChange,
  renderGlobalDashboard, clearDashboardFilters, renderAnalyticsDashboard,
  openVendorModal, saveVendor,
  addPurchaseRow, updatePurRowNums,
  openRawMaterialModal, saveRawMaterial,
  saveItem, saveInventoryTx, renderLiveInventory,
  loadRecipeItemsDropdown, renderExistingRecipesList,
  loadRecipeEditor, addRecipeIngredientRow, saveRecipe, deleteRecipe,
  renderRecipeView, recipeFilterList, recipeOpenEditor, recipeCloseEditor, recipeAddRow, recipeSave, recipeDelete,
  createNewSheet, confirmCloseSheet, handleSheetClientChange, addMoreEntries, saveEntries,
  loadSheet, renderSavedSheets, deleteSheet, renderMeasurementList, deleteMeasurementSheet,
  exportSimpleMeasurementPdf, exportDetailedMeasurementPdf, exportToExcel, exportDetailedMeasurementExcel,
  openCustomColumnsModal, closeCustomColumnsModal, addCustomColumn, removeCustomColumn,
  toggleBBSSection, addBBSRow, calcBBSRow, postBBSToSheet,
  toggleAttachmentsSection, addSheetAttachments, removeSheetAttachment,
  convertSheetToEstimate, directInvoiceFromSheet,
  generateAbstractFromSheet, confirmAndSaveAbstract,
  renderAbstractsList, exportAbstractPDF, exportDetailedAbstractPDF, exportDetailedAbstractExcel, exportRABillExcel, deleteAbstract,
  openAbstractEditor, closeAbstractEditor, addAbstractEditRow, removeAbstractEditRow, calcAbstractEditRow, saveAbstractEdits,
  loadPendingAbstractsForBilling, toggleGstInputs,
  generateFinalInvoice, renderInvoiceHistory,
  exportInvoicePDF, cancelInvoice, deleteInvoice, openInvoiceInfo,
  createNewEstimate, closeEstimateEditor, addEstimateRow,
  saveEstimate, renderEstimatesList, exportEstimatePDF,
  renderClientHub,
  openClientModal, saveClient, renderClientTable,
  editClient, deleteClient,
  openItemModal, renderItemMasterTable, editItem,
  renderRawMaterialTable, editRawMaterial, deleteRawMaterial,
  exportJSONBackup, restoreJSONBackup,
  loadCompanyProfile, saveCompanyProfile, handleLogoUpload,
  removeCompanyLogo, updateProfilePreview,
  renderSalesLedger, clearSalesLedgerFilters,
  cancelInvoiceFromLedger, deleteInvoiceFromLedger, viewInvoiceFromLedger,
  renderPurchaseLedger, clearPurchaseLedgerFilters,
  viewPurchaseBill, deletePurchaseBill, previewPurchaseBillPDF, openPurchaseBillPDF, savePurchaseBillPDF,
  openPurchaseFormPanel, closePurchaseFormPanel, addPurchaseRowToPanel,
  updatePanelRowNums, calcPanelPurchaseTotal, savePanelPurchaseBill,
  openLabourModal, saveLabour, renderLabourMasterList, deleteLabour,
  loadAttendanceSheet, saveAttendance, renderMonthlyMuster,
  generateLabourSalary, downloadMusterCard,
  renderPartiesList, renderPartyTransactions,
  selectParty, openLabourPaymentModal, saveLabourPayment, _editParty, _deleteParty,
  toggleSidebarDropdown, closeFullScreenForm,
  openPaymentOutForm, savePaymentOutForm, renderPaymentOut,
  clearPaymentOutFilters, deletePaymentOutRecord,
  openExpenseForm, saveExpenseForm, renderExpenseCategories,
  selectExpenseCategory, renderExpenseTransactions,
  openPurchaseOrderForm, addPOFormRow, calcPOFormTotal,
  savePurchaseOrderForm, renderPurchaseOrders, clearPOFilters, deletePurchaseOrder,
  openPurchaseReturnForm, savePurchaseReturnForm, renderPurchaseReturns, deletePurchaseReturn,
  openFixedAssetForm, saveFixedAssetForm, renderFixedAssets, deleteFixedAsset,
  openSaleInvoiceForm, addSIFormRow, calcSIFormTotal, saveSaleInvoiceForm,
  setSIPayMode, loadSIPendingItems, addSIPendingItem,
  onSIItemInput, onSIClientChange, onSIProjectChange, onSIWOChange, searchSIPO, closeSIDropdowns,
  renderSaleInvoices, deleteSaleInvoice,
  viewSaleInvoiceInfo, exportSaleInvoicePDF, printSaleInvoice, shareSaleInvoice,
  exportSalesLedgerPDF, exportSalesLedgerExcel, shareSalesLedger,
  _navigateToAbstract, _navigateToSheet,
  openProformaInvoiceForm, addPIFormRow, calcPIFormTotal, saveProformaInvoiceForm,
  renderProformaInvoices, clearPIFilters, deleteProformaInvoice,
  openPaymentInForm, savePaymentInForm, renderPaymentInList,
  clearPaymentInFilters, deletePaymentIn,
  openSaleOrderForm, addSOFormRow, calcSOFormTotal, saveSaleOrderForm,
  renderSaleOrders, clearSOFilters, deleteSaleOrder,
  openDeliveryChallanForm, saveDeliveryChallanForm, renderDeliveryChallans,
  clearDCFilters, deleteDeliveryChallan,
  openSaleReturnForm, saveSaleReturnForm, renderSaleReturns,
  clearSRFilters, deleteSaleReturn,
  openSaleFixedAssetForm, saveSaleFixedAssetForm, renderSaleFixedAssets,
  clearSFAFilters, deleteSaleFixedAsset,
  openOtherIncomeForm, saveOtherIncomeForm, renderOtherIncome,
  clearOIFilters, deleteOtherIncome,
  // Petty Cash
  renderPettyCash,
  // Issues
  renderIssues,
  // Execution
  renderExecution,
  // Micro-Planning
  renderMicroPlanningView,
  _mpGenerate: mpGenerate, _mpToggleUtil: mpToggleUtil,
  _mpSaveProgress: mpSaveProgress, _mpSwitchMode: mpSwitchMode,
  _mpExportDayPDF: mpExportDayPDF, _mpPrintDay: mpPrintDay,
  _mpOpenTaskForm: mpOpenTaskForm, _mpAddLabourRow: mpAddLabourRow,
  _mpCloseTaskForm: mpCloseTaskForm, _mpSaveTask: mpSaveTask, _mpDeleteTask: mpDeleteTask,
  decomposeTasksToDaily, calculateLaborRequirements, allocateLabor,
  detectConflicts, generateDailySheet, reallocateForDelays, computeUtilization,
  // Settings Module
  renderSettingsView, switchSettingsTab, openSettingsSection, backToSettingsHome, settPrintSwitchDoc,
  savePrintConfig, resetPrintConfig, settThemeSwitchDoc,
  selectTheme, saveCurrencySettings, saveAutoNumbering,
  _anPreview: anPreview, restoreJSONBackupFromSettings,
  saveHeaderSettings, resetHeaderSettings,
  // PDF Theme Engine
  THEMES, getThemeList, getActiveThemeId, setActiveTheme, renderWithTheme,
  getPrintSettingsTheme, getMargins, fmtINR, numWords,
  // RBAC & Auth
  _rbacHandleLogin: handleLogin,
  _rbacToggleAuth: toggleAuthMode,
  _rbacGoogleLogin: loginWithGoogle,
  _rbacResendConfirmation: resendConfirmation,
  _rbacBackToLogin: backToLogin,
  _rbacLogout: async () => {
    console.log('[logout] Starting logout...');
    _appBooted = false;
    try { window.stopRealtime?.(); } catch {}
    // Sign out of Supabase, but never hang the UI on a slow/offline network.
    try {
      const sb = getSupabase();
      if (sb) await Promise.race([sb.auth.signOut(), new Promise(r => setTimeout(r, 3000))]);
    } catch (e) { console.warn('[logout] signOut error:', e); }
    // Force-clear every session token so the reload definitely lands on login.
    try {
      localStorage.removeItem('mes_current_user');
      sessionStorage.clear();
      Object.keys(localStorage)
        .filter(k => k.startsWith('sb-') && k.endsWith('-auth-token'))
        .forEach(k => localStorage.removeItem(k));
    } catch {}
    console.log('[logout] Done — reloading');
    location.reload();
  },
  _rbacOpenUserForm: openUserForm,
  _rbacSaveUser: saveUser,
  _rbacDeleteUser: deleteUser,
  _rbacCloseUserForm: closeUserForm,
  _rbacTogglePerm: togglePermission,
  _rbacToggleGroup: toggleGroupPermissions,
  initRBAC, getCurrentUser, isLoggedIn, hasAccess, enforceAccess,
  hideRestrictedSidebar, renderUsersRolesPanel,
  // Cloud Sync
  loadFromCloud, pushAllToCloud, getSyncStatus,
  getSupabase,
  // Organization
  renderOrgSettings, getCurrentOrg,
  // Super Admin
  renderSuperAdminDashboard,
  // Mobile
  toggleMobileSidebar() {
    const sidebar = document.getElementById('appSidebar');
    const overlay = document.getElementById('mobileOverlay');
    if (!sidebar) return;
    const isOpen = sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', !isOpen);
    if (overlay) overlay.classList.toggle('active', !isOpen);
  },
});

let _appBooted = false;

document.addEventListener('DOMContentLoaded', async () => {
  console.log('[boot] DOMContentLoaded fired');
  if (window._splashStatus) window._splashStatus('Loading modules...');

  try {
    installErrorMonitor();
  } catch (e) {
    console.error('[boot] installErrorMonitor failed:', e);
  }

  try {
    installPdfMonochrome();
  } catch (e) {
    console.error('[boot] installPdfMonochrome failed:', e);
  }

  try {
    initRBAC();
  } catch (e) {
    console.error('[boot] initRBAC failed:', e);
  }

  try { renderNotifications(); } catch (e) { console.warn('[boot] notifications render skipped:', e?.message || e); }
  try { initPush(); } catch (e) { console.warn('[boot] push init skipped:', e?.message || e); }

  // Restore any big datasets that overflowed localStorage into IndexedDB, before
  // the cloud pull overlays the newest data. Best-effort; never blocks boot.
  try { await hydrateLocalCache(); } catch (e) { console.warn('[boot] IndexedDB hydrate skipped:', e?.message || e); }
  // Remember what's already here, so only records saved from now on raise notifications.
  try { initNotifWatcher(); startNotifChecks(); } catch (e) { console.warn('[boot] notif rules skipped:', e?.message || e); }

  const sb = getSupabase();
  console.log('[boot] Supabase client:', sb ? 'OK' : 'FAILED');

  if (sb) {
    if (window._splashStatus) window._splashStatus('Connecting to cloud...');

    // If the user arrived from a password-reset email, the recovery token is in the
    // URL (implicit flow: #...type=recovery). Detect it up front so the session it
    // silently establishes does NOT auto-boot the app to the home page — we must land
    // on the "set a new password" screen instead.
    const _recoveryMode = /type=recovery/i.test(window.location.hash || '') || /[?&]type=recovery/i.test(window.location.search || '');

    sb.auth.onAuthStateChange(async (event, session) => {
      console.log('[auth] event:', event, 'booted:', _appBooted, 'recovery:', _recoveryMode);
      // Keep the realtime websocket authenticated with the latest JWT so RLS
      // doesn't silently drop postgres_changes payloads (kept fresh on refresh).
      try { if (session?.access_token && sb.realtime?.setAuth) sb.realtime.setAuth(session.access_token); } catch {}
      if (event === 'SIGNED_OUT') {
        _appBooted = false;
        return;
      }
      if (event === 'PASSWORD_RECOVERY') {
        // Only show the standalone "set new password" screen when recovery came from an
        // email LINK (token in the URL → _recoveryMode). The in-app 6-digit code flow
        // (resetWithCode → verifyOtp) ALSO fires this event, but that screen already
        // collected the new password — surfacing a second screen would double the ask.
        if (_recoveryMode) {
          try { if (window._hideSplash) window._hideSplash(); window._rbacShowPasswordReset?.(); } catch (e) { console.warn('[auth] recovery UI:', e); }
        }
        return;
      }
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session && !_appBooted && !_recoveryMode) {
        // Different user than the one this browser last held? Wipe the previous
        // user's cached data and reload clean BEFORE loading this user's cloud
        // data — otherwise a brand-new/empty account could be seeded with the
        // previous user's leftover localStorage (cross-account data bleed).
        try {
          if (await window.claimLocalData(session.user.id) === 'wiped') { window.location.reload(); return; }
        } catch (e) { console.warn('[auth] user-switch guard:', e); }
        _ensureRbacUser(session.user);
        if (window._splashStatus) window._splashStatus('Syncing your data...');
        await _bootWithCloud(session.user.id);
        showToast(`Welcome, ${session.user.user_metadata?.display_name || session.user.email}!`, 'success');
      }
    });

    // Session check with 8s timeout — don't hang forever
    try {
      if (window._splashStatus) window._splashStatus('Checking session...');
      const sessionPromise = sb.auth.getSession();
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Session check timed out')), 8000));
      const { data: { session } } = await Promise.race([sessionPromise, timeoutPromise]);
      // Password-recovery arrival: show the set-new-password screen, never the home page,
      // even though a (recovery) session exists.
      if (_recoveryMode) {
        if (window._hideSplash) window._hideSplash();
        window._rbacShowPasswordReset?.();
        return;
      }
      if (session && !_appBooted) {
        // Restored session: make sure the cached data on this device is THIS
        // user's before anything is pulled or pushed (cross-account bleed guard).
        try { if (await window.claimLocalData(session.user.id) === 'wiped') { window.location.reload(); return; } } catch (e) { console.warn('[auth] user-switch guard:', e); }
        _ensureRbacUser(session.user);
        if (window._splashStatus) window._splashStatus('Loading your projects...');
        await _bootWithCloud(session.user.id);
        return;
      }
    } catch (e) {
      console.warn('[auth] session check failed or timed out:', e.message);
    }
  }

  if (isLoggedIn()) {
    _bootApp();
    if (window._hideSplash) window._hideSplash();
    return;
  }

  console.log('[boot] No session — showing login');
  if (window._hideSplash) window._hideSplash();
  showLoginPage();
});

window._bootApp = _bootApp;
window.installPdfMonochrome = installPdfMonochrome; // re-run once the background PDF library arrives

/**
 * Boot after sign-in. When this device already holds THIS user's data (same uid as
 * last session, cache present) the app opens instantly from it and the cloud pull
 * runs in the background — loadFromCloud refreshes the current view when newer
 * data lands, and pushes stay queued until that first pull completes. A first
 * login / different user / empty cache still waits for the cloud (capped at 6 s).
 */
async function _bootWithCloud(uid) {
  const cached = _hasCachedDataFor(uid);
  const pull = loadFromCloud()
    .catch(e => console.warn('[boot] cloud load failed:', e))
    .finally(() => { try { dedupNameLists(); } catch {} }); // collapse bloated units/itemCategories from cloud
  if (!cached) {
    // Never let a slow/stuck cloud load freeze the splash — cap it, then boot.
    // (loadFromCloud keeps running; realtime + periodic pull catch up after.)
    await Promise.race([pull, new Promise(r => setTimeout(r, 6000))]);
  } else {
    try { dedupNameLists(); } catch {}
  }
  _bootApp();
  if (window._hideSplash) window._hideSplash();
}
function _hasCachedDataFor(uid) {
  try {
    if (!uid || localStorage.getItem('tss_last_uid') !== uid) return false;
    return ['projects', 'clients', 'sheets', 'saleInvoices', 'abstracts'].some(k => Array.isArray(state[k]) && state[k].length > 0);
  } catch { return false; }
}
function _bootApp() {
  if (_appBooted) return; // prevent double-boot
  _appBooted = true;

  // Re-apply any pending soft-deletes (Recycle Bin) that a prior sync may have
  // resurrected in a source array.
  try { window.reconcileRecycleBin?.(); } catch (e) { console.warn('[boot] recycle reconcile failed:', e); }

  // Live multi-device sync — other devices' changes appear instantly.
  try { window.startCloudRealtime?.(); } catch (e) { console.warn('[boot] realtime start failed:', e); }
  // Near-real-time safety net: periodic pull + pull-on-focus so every module
  // syncs across devices even if the realtime socket drops.
  try { window.startPeriodicSync?.(); } catch (e) { console.warn('[boot] periodic sync failed:', e); }

  // Mobile shell: bottom nav, hardware back button, safe areas.
  try { document.body.classList.add('app-ready'); window.initMobileShell?.(); } catch (e) { console.warn('[boot] mobile shell init failed:', e); }

  // Hide login, show app
  const loginPage = document.getElementById('loginPage');
  const appContainer = document.getElementById('appContainer');
  if (loginPage) loginPage.style.display = 'none';
  if (appContainer) appContainer.style.display = '';

  // Show user badge
  const user = getCurrentUser();
  const badge = document.getElementById('headerUserBadge');
  if (badge && user) badge.textContent = `👤 ${user.name || user.username} (${user.role}) — Logout`;

  // Show sync badge
  _updateSyncBadge();

  // No demo data — fresh start for new users
  // if (!state.clients.length && !state.sheets.length) { seedDemoData(); }
  // Remove any legacy built-in demo data (City Mall / DEMO) left in old accounts.
  // Called via window (not a named import) so a freshly-bumped app.js paired with
  // a still-cached older state.js can't fail at module-link time — it just no-ops.
  // NOTE: only saveAllData() here — it syncs the CHANGED keys per-key (dirty-check
  // + timestamp guarded). Do NOT bulk pushAllToCloud() on boot: if this device's
  // pull was stale/timed-out, a full push would overwrite the whole org with old
  // data (the overnight-data-loss bug).
  try { if (typeof window.purgeDemoData === 'function' && window.purgeDemoData()) { saveAllData(); } } catch (e) { console.warn('[boot] demo purge failed:', e); }
  // Link existing projects to the shared client master (Client → Projects hierarchy)
  try { if (typeof window.migrateClientsProjects === 'function' && window.migrateClientsProjects()) { saveAllData(); } } catch (e) { console.warn('[boot] client/project migration failed:', e); }
  // Re-link project-based sale invoices orphaned onto synthetic client ids, and
  // refresh denormalized client names after any rename.
  try { if (typeof window.relinkOrphanedSaleClients === 'function' && window.relinkOrphanedSaleClients()) { saveAllData(); } } catch (e) { console.warn('[boot] sale-client relink failed:', e); }
  // Migrate existing data to projects if needed
  if (state.projects.length && state.clients.some(c => !c.projectId)) {
    migrateToProjects();
    saveAllData();
  }

  populateDropdowns();
  setDateFields();
  loadCompanyProfile();
  addPurchaseRow(3);

  // First-run only: ask a brand-new workspace which country it operates in, and
  // configure currency + terminology + tax from that one choice. No-ops for any
  // workspace that already has data or a chosen currency.
  setTimeout(() => { try { window.maybeShowCountryOnboarding?.(); } catch (e) { console.warn('[boot] onboarding skipped:', e?.message || e); } }, 500);
  // Warn owners about guarantees/bonds approaching expiry (once per guarantee).
  setTimeout(() => { try { window.checkGuaranteeExpiry?.(); } catch (e) { console.warn('[boot] guarantee check skipped:', e?.message || e); } }, 1500);

  // Bind organization & super admin modules
  bindOrgWindowFunctions();
  bindSuperAdminFunctions();

  // Trial gate — block instantly from cache if the free trial already expired
  // (the authoritative re-check runs again after loadUserOrg below). Re-check
  // whenever the app regains focus so a fresh expiry/payment is reflected.
  try { window.hydrateOrgFromCache?.(); window.enforceTrialGate?.(); } catch {}
  try { window.addEventListener('focus', () => { try { window.enforceTrialGate?.(); } catch {} }); } catch {}

  // Show super admin nav if user is admin (retry after 2s if session not ready)
  const _checkSuperAdmin = () => {
    isSuperAdmin().then(isAdmin => {
      console.log('[boot] isSuperAdmin:', isAdmin);
      const saNav = document.getElementById('superAdminNav');
      if (saNav) saNav.style.display = isAdmin ? '' : 'none';
    }).catch(() => {});
  };
  _checkSuperAdmin();
  setTimeout(_checkSuperAdmin, 2000);

  // Load user's organization (async, non-blocking)
  loadUserOrg().then(async (org) => {
    if (!org) {
      // New user — auto-create org from their name/email
      const sb = getSupabase();
      if (sb) {
        const { data: { user } } = await sb.auth.getUser();
        if (user) {
          const orgName = user.user_metadata?.display_name || user.email?.split('@')[0] || 'My Company';
          await createOrganization(orgName + "'s Team", user.id, user.email);
        }
      }
    }
    // Authoritative trial check once the live org is loaded (lifts the gate for
    // paid users / fresh trials, or enforces it if the free trial has ended).
    try { window.enforceTrialGate?.(); } catch {}
    // Pre-load members and invites
    await loadOrgMembers();
    await loadOrgInvites();
    // If arriving from a landing-page "Buy Now" link (app.html?plan=X), launch checkout
    try {
      const pendingPlan = new URLSearchParams(location.search).get('plan');
      const VALID_PLANS = ['starter', 'business', 'pro', 'enterprise'];
      if (pendingPlan && VALID_PLANS.includes(pendingPlan) && typeof window._orgUpgrade === 'function') {
        // Clear the param so a refresh doesn't re-trigger
        history.replaceState({}, '', location.pathname);
        // Land on the Plan & Billing page, then open the secure payment popup
        if (typeof window.switchView === 'function') window.switchView('planBillingView');
        showToast('Opening secure payment…', 'success');
        setTimeout(() => window._orgUpgrade(pendingPlan), 900);
      }
    } catch (e) { console.warn('[plan] checkout launch failed:', e); }
  }).catch(e => console.warn('[org] load failed:', e));

  // Hide sidebar items user can't access
  hideRestrictedSidebar();

  // Start on Projects Home
  switchView('projectsHome');

  const searchInput = document.getElementById('searchSheets');
  if (searchInput) {
    searchInput.addEventListener('input', () => renderSavedSheets());
  }

  // In-app update checker (for web & APK — EXE uses electron-updater)
  _checkForAppUpdate();

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#autocomplete-list') && !e.target.classList.contains('table-input')) {
      hideAutocomplete();
    }
    if (!e.target.closest('.boq-dropdown') && !e.target.classList.contains('code-input') && !e.target.classList.contains('desc-input')) {
      closeBoqDropdowns();
    }
  });

  const attDate = document.getElementById('attDate');
  if (attDate) attDate.value = new Date().toISOString().split('T')[0];

  const months = [];
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const val = d.toISOString().slice(0, 7);
    const label = d.toLocaleString('default', { month: 'long', year: 'numeric' });
    months.push({ val, label });
  }
  const monthFilter = document.getElementById('attMonthFilter');
  if (monthFilter) {
    monthFilter.innerHTML = months.map(m => `<option value="${m.val}">${m.label}</option>`).join('');
  }

  const allLocs = getAllLocations();
  const attSite = document.getElementById('attSite');
  if (attSite) {
    allLocs.forEach(l => {
      attSite.innerHTML += `<option value="${l.id}">${l.name}</option>`;
    });
  }
  const attSiteFilter = document.getElementById('attSiteFilter');
  if (attSiteFilter) {
    allLocs.forEach(l => {
      attSiteFilter.innerHTML += `<option value="${l.id}">${l.name}</option>`;
    });
  }

  const eqLogSite = document.getElementById('eqLogSite');
  if (eqLogSite) {
    allLocs.forEach(l => {
      eqLogSite.innerHTML += `<option value="${l.id}">${l.name}</option>`;
    });
  }

  renderLabourMasterList();
  renderEquipmentView();
}

window.addEventListener('beforeunload', () => {
  saveAllData();
});

// ── Cloud Sync Buttons (Settings > Backup) ──
window._cloudPushAll = async function() {
  showToast('Pushing all data to cloud...', 'warning');
  const ok = await pushAllToCloud();
  if (ok) {
    showToast('All data pushed to cloud!', 'success');
  } else {
    showToast('Cloud push failed — are you logged in?', 'error');
  }
  _updateSyncBadge();
};
window._cloudPullAll = async function() {
  showToast('Pulling data from cloud...', 'warning');
  const ok = await loadFromCloud();
  if (ok) {
    showToast('Cloud data loaded! Refreshing...', 'success');
    populateDropdowns();
    switchView('projectsHome');
  } else {
    showToast('No cloud data found or pull failed.', 'error');
  }
  _updateSyncBadge();
};

// ── Sync Badge Updater ──
function _updateSyncBadge() {
  const el = document.getElementById('headerSyncBadge');
  if (!el) return;
  // Badge doubles as the Sync Doctor button — one tap shows full sync health.
  el.style.cursor = 'pointer';
  el.title = 'Tap for sync status & force sync';
  if (!el.onclick) el.onclick = () => window._openSyncDoctor?.();
  const sb = getSupabase();
  const status = sb ? getSyncStatus() : null;
  const [st, label] = !sb ? ['local', 'Local only']
    : !status.online ? ['offline', 'Offline']
    : status.dirtyCount > 0 ? ['syncing', `Syncing (${status.dirtyCount})`]
    : ['ok', 'Synced'];
  _paintSyncBadge(el, st, label);
}
// App-bar sync chip: cloud icon + short label (label hides on phones).
function _paintSyncBadge(el, st, label) {
  el.className = 'tsb-sync';
  el.dataset.sync = st;
  el.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z"/>${st === 'ok' ? '<path d="M9.5 13.2l1.8 1.8 3.4-3.6"/>' : st === 'offline' ? '<path d="M4 4l16 16"/>' : ''}</svg><span class="tsb-sync-tx">${label}</span>`;
}
// Update sync badge every 10s
setInterval(_updateSyncBadge, 10000);

// ── Sync Doctor: one-tap diagnosis + force sync (click the header badge) ──
window._openSyncDoctor = async function () {
  document.getElementById('syncDoctorOverlay')?.remove();
  const d = await (window.getSyncDiagnostics ? window.getSyncDiagnostics() : Promise.resolve(null));
  if (!d) { showToast('Diagnostics unavailable', 'error'); return; }
  const yes = t => `<span style="color:#d6402c;font-weight:800;">✓ ${t}</span>`;
  const no = t => `<span style="color:#dc2626;font-weight:800;">✕ ${t}</span>`;
  const row = (k, v) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px;"><span style="color:#64748b;font-weight:600;">${k}</span><span style="text-align:right;font-weight:700;color:#0f172a;">${v}</span></div>`;
  const rtOk = d.realtime.status === 'SUBSCRIBED';
  const unsynced = [...new Set([...(d.dirtyKeys||[]), ...(d.pendingKeys||[])])];
  const html = `
  <div id="syncDoctorOverlay" style="position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:199999;display:flex;align-items:center;justify-content:center;padding:16px;" onclick="if(event.target===this)this.remove()">
    <div style="background:#fff;border-radius:16px;max-width:460px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 70px rgba(0,0,0,.35);padding:22px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h3 style="font-size:17px;font-weight:800;color:#0f172a;">🩺 Sync Doctor</h3>
        <button onclick="document.getElementById('syncDoctorOverlay').remove()" style="border:none;background:none;font-size:22px;color:#94a3b8;cursor:pointer;">&times;</button>
      </div>
      ${row('App version', APP_VERSION)}
      ${row('Internet', d.online ? yes('Online') : no('Offline'))}
      ${row('Cloud login', d.hasSession ? yes(d.email || 'Signed in') : no('NOT signed in to cloud — nothing can sync'))}
      ${row('Company (org)', d.orgId ? yes(d.orgId.slice(0, 8) + '…') : no('No company joined'))}
      ${row('Live updates (realtime)', rtOk ? yes('Connected') : no(d.realtime.status))}
      ${row('Last live update received', d.realtime.lastEventAt)}
      ${row('Un-synced changes', unsynced.length ? no(unsynced.length + ' waiting: ' + unsynced.slice(0, 4).join(', ') + (unsynced.length > 4 ? '…' : '')) : yes('All saved to cloud'))}
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button onclick="this.textContent='Syncing…';window.forceFullSync().then(()=>{showToast('✅ Forced full sync complete','success');document.getElementById('syncDoctorOverlay').remove();window._openSyncDoctor();})" style="flex:1;padding:11px;background:#2563eb;color:#fff;border:none;border-radius:10px;font-weight:800;font-size:13px;cursor:pointer;">⚡ Force Full Sync</button>
        <button onclick="window.location.reload(true)" style="padding:11px 14px;background:#f1f5f9;color:#334155;border:1px solid #e2e8f0;border-radius:10px;font-weight:800;font-size:13px;cursor:pointer;">↻ Reload App</button>
      </div>
      <p style="font-size:10.5px;color:#94a3b8;margin-top:10px;line-height:1.5;">If "Cloud login" or "Company" shows ✕ on a teammate's device, they are not connected to your company — their changes stay on their phone only.</p>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);
};

// Per-save sync feedback: the sync layer calls this ~once after a burst of saves
// settles. Success → brief "saved to cloud"; failure → clear error so the user
// knows their change is only on this device (and will retry).
let _lastSyncToast = 0;
window._onSyncBatch = function ({ ok, errCount }) {
  _updateSyncBadge();
  const now = Date.now();
  if (!ok) {
    // Always surface sync failures.
    if (typeof window.showToast === 'function') window.showToast('⚠️ Saved on this device — cloud sync failed. Will retry; tap ☁️ to sync now.', 'error');
    _lastSyncToast = now;
    return;
  }
  // Routine successful sync is silent — the header ☁️ badge already reflects it.
  // (Failures above still toast so the user knows their change is device-only.)
  _lastSyncToast = now;
};

// Manual "Sync Now" — click the header badge to force a cloud pull + flush.
window._manualSync = async function () {
  const el = document.getElementById('headerSyncBadge');
  if (el) _paintSyncBadge(el, 'syncing', 'Syncing…');
  try { window.flushPendingSaves?.(); } catch {}
  let n = 0;
  try { n = (await window.pullRemoteUpdates?.()) || 0; } catch {}
  if (typeof window.showToast === 'function') {
    window.showToast(n > 0 ? `Synced — ${n} item${n === 1 ? '' : 's'} updated from cloud` : 'Up to date — everything is synced', n > 0 ? 'success' : 'info');
  }
  _updateSyncBadge();
};

// ══════════════════════════════════════
// IN-APP UPDATE CHECKER
// ══════════════════════════════════════
// MUST match the release tag (package.json version). The installed APK compares
// this against the latest GitHub release tag to decide whether to show the
// "update available" banner — if it lags behind the tag, every fresh APK falsely
// shows an update prompt. Bump this together with package.json on every release.
const APP_VERSION = '1.7.6';
const GH_RELEASES_API = 'https://api.github.com/repos/raghusoftware/truesitesync/releases/latest';

async function _checkForAppUpdate() {
  // Electron handles its own updates
  if (window.process?.versions?.electron) return;
  // The WEB app (truesitesync.com) is ALWAYS the latest on refresh — never show banner.
  // Only the installed APK (fixed version) needs an update check.
  const isAPK = navigator.userAgent.includes('TrueSiteSync-Android');
  if (!isAPK) return;

  const dismissed = localStorage.getItem('tss_update_dismissed');
  try {
    const res = await fetch(GH_RELEASES_API);
    if (!res.ok) return;
    const release = await res.json();
    const latest = (release.tag_name || '').replace('v', '');
    if (!latest) return;
    if (!_isNewerVersion(latest, APP_VERSION)) return;
    if (dismissed === latest) return;
    _showUpdateBanner(latest);
  } catch {}
}

function _isNewerVersion(latest, current) {
  const l = latest.split('.').map(Number);
  const c = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((l[i] || 0) > (c[i] || 0)) return true;
    if ((l[i] || 0) < (c[i] || 0)) return false;
  }
  return false;
}

function _showUpdateBanner(version) {
  if (document.getElementById('updateBanner')) return;
  const b = document.createElement('div');
  b.id = 'updateBanner';
  b.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:99999;background:#fff;border:1px solid #bfdbfe;border-radius:14px;padding:14px 18px;box-shadow:0 8px 30px rgba(0,0,0,.12);max-width:320px;font-family:Inter,sans-serif;';
  b.innerHTML = `<div style="display:flex;align-items:center;gap:10px;">
    <span style="font-size:20px;">🚀</span>
    <div style="flex:1;"><p style="font-size:12px;font-weight:700;color:#0f172a;margin:0;">Update v${version}</p><p style="font-size:10px;color:#64748b;margin:2px 0 0;">New version available</p></div>
    <button onclick="window.open('https://truesitesync.com/#download','_blank')" style="padding:5px 12px;background:#2563eb;color:#fff;border:none;border-radius:6px;font-size:10px;font-weight:700;cursor:pointer;">Update</button>
    <button onclick="localStorage.setItem('tss_update_dismissed','${version}');this.closest('#updateBanner').remove()" style="background:none;border:none;color:#94a3b8;font-size:16px;cursor:pointer;line-height:1;">×</button>
  </div>`;
  document.body.appendChild(b);
}
