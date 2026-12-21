/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Sale Invoice (tax invoice entry)
 * ═══════════════════════════════════════════════════════════
 * Premium sale-invoice form: smart item autocomplete, WO/PO combo-box,
 * pending-item loader, list + info view. Extracted from ui.js with all
 * its private SI helpers. Shared form chrome from formHelpers.js.
 * ═══════════════════════════════════════════════════════════
 */

import { state, saveAllData } from './state.js';
import { keepOnly } from './state.js';
import { settledAmount } from './deductions.js';
import { toBaseQty } from './units.js';
import { showToast, getCurrencySymbol, amountToWordsCur, getTaxConfig, getTerm } from './utils.js';
import { _openFullScreenForm, _populateClientSelect, closeFullScreenForm } from './formHelpers.js';
import { GST_STATE } from './constants.js?v=1.1.0';
import { groupByMonth } from './pendingGroups.js?v=1.0.0';
import { pendingMonthsHTML, mountTaxScope, autoTaxScope, syncTaxScopeFromLines } from './billPickers.js?v=1.0.1';
import { rulesFor, applyDeductions } from './billingRules.js?v=1.0.0';
import { openAmounts } from './cashForecast.js?v=2.0.4';
import { txCard, txMount } from './txList.js?v=1.1.0';
import './docExcel.js?v=1.0.0';

let _siItemDebounce = null;  // (was undeclared in ui.js — fixed here)

const _gstStateCode = g => (String(g || '').trim().slice(0, 2).match(/^\d{2}$/) || [])[0] || '';
const _gstStateName = g => { const c = _gstStateCode(g); return c ? (GST_STATE[c] || 'State ' + c) : ''; };

/** Next sequential invoice number using the Settings prefix (e.g. SI-1, SI-2 …). */
export function nextInvoiceNumber() {
  const ps = state.printSettings || {};
  const prefix = (ps.invoicePrefix != null ? ps.invoicePrefix : 'SI-');
  const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^' + esc + '0*(\\d+)$', 'i');
  let maxN = 0;
  (state.saleInvoices || []).forEach(i => {
    const m = re.exec(String(i.invoiceNo || '').trim());
    if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
  });
  const start = parseInt(ps.invoiceNextNo, 10) || 1;   // lets the user reset the series
  const next = Math.max(maxN + 1, start);
  return prefix + next;
}
if (typeof window !== 'undefined') window.nextInvoiceNumber = nextInvoiceNumber;

/** Ship-to same-as-billing toggle: lock the delivery field when checked. */
window.onSIShipSameToggle = function () {
  const same = document.getElementById('siFormShipSame')?.checked;
  const d = document.getElementById('siFormDelivery');
  if (!d) return;
  d.readOnly = !!same;
  d.style.opacity = same ? '.6' : '1';
  if (same) d.value = '';
  d.placeholder = same ? 'Same as billing address' : 'Site / delivery address';
};

export function setSIPayMode(mode) {
  const creditBtn = document.getElementById('siToggleCredit');
  const cashBtn = document.getElementById('siToggleCash');
  const hidden = document.getElementById('siFormPayType');
  if (hidden) hidden.value = mode;
  // Segmented control (.lxseg button.on) — toggle the active state only.
  if (creditBtn) creditBtn.classList.toggle('on', mode === 'Credit');
  if (cashBtn) cashBtn.classList.toggle('on', mode !== 'Credit');
}

// ── Project dropdown populate ──
function _populateSIProjectSelect() {
  const sel = document.getElementById('siFormProject');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Select Project --</option>';
  (state.projects || []).forEach(p => {
    sel.innerHTML += `<option value="${p.id}">${p.name}${p.clientName ? ' — ' + p.clientName : ''}</option>`;
  });
}

// ── Project change handler ──
export function onSIProjectChange() {
  setTimeout(_siApplyRules, 0);
  const projId = document.getElementById('siFormProject')?.value;
  const clientSel = document.getElementById('siFormClient');
  const woSel = document.getElementById('siFormWO');
  // Clear WO dropdown
  if (woSel) woSel.innerHTML = '<option value="">-- Select WO/PO --</option>';
  document.getElementById('siFormPO').value = '';
  document.getElementById('siFormPODate').value = '';
  if (!projId) { loadSIPendingItems(); return; }
  const proj = (state.projects || []).find(p => p.id === projId);
  if (!proj) return;
  // Auto-select client matching this project. Prefer the project's real
  // clientId — matching by name breaks the moment the client is renamed and the
  // project's stored clientName drifts, which silently orphaned invoices onto a
  // synthetic "proj_client_*" id instead of the real client.
  if (clientSel && (proj.clientId || proj.clientName)) {
    const matchClient =
      (proj.clientId && state.clients.find(c => c.id === proj.clientId)) ||
      (proj.clientName && state.clients.find(c =>
        c.name.toLowerCase().trim() === proj.clientName.toLowerCase().trim() ||
        (c.projectName || '').toLowerCase().trim() === proj.name.toLowerCase().trim()
      ));
    if (matchClient) {
      clientSel.value = matchClient.id;
    } else {
      // Client not in master list — add as temporary option from project data
      const tempId = 'proj_client_' + projId;
      // Remove any previous temp option
      const oldTemp = clientSel.querySelector(`option[value="${tempId}"]`);
      if (oldTemp) oldTemp.remove();
      const opt = document.createElement('option');
      opt.value = tempId;
      opt.textContent = proj.clientName + ' (from Project)';
      opt.dataset.projClient = '1';
      opt.dataset.clientName = proj.clientName;
      opt.dataset.clientPhone = proj.clientPhone || '';
      opt.dataset.clientEmail = proj.clientEmail || '';
      opt.dataset.clientGst = proj.clientGst || '';
      opt.dataset.clientAddress = proj.clientAddress || '';
      clientSel.appendChild(opt);
      clientSel.value = tempId;
    }
  }
  // Populate WO dropdown from ALL project BOQ groups
  const boqs = proj.boqs || [];
  boqs.forEach(g => {
    const label = g.woNumber
      ? `${g.woNumber} (${g.name || 'BOQ'})`
      : `${g.name || 'BOQ'} — No WO`;
    woSel.innerHTML += `<option value="${g.id}" data-wo="${g.woNumber || ''}" data-date="${g.woDate || ''}" data-gst="${g.gstRate || 18}" data-gsttype="${g.gstType || 'CGST_SGST'}" data-povalue="${g.poValue || ''}" data-sac="${g.sacCode || ''}" data-retention="${g.retention || ''}">${label}</option>`;
  });
  // Also add project-level woNumber if it exists and no boqs have it
  if (proj.woNumber && !boqs.some(g => g.woNumber)) {
    woSel.innerHTML += `<option value="proj_wo" data-wo="${proj.woNumber}" data-date="${proj.woDate || ''}">${proj.woNumber} (Project)</option>`;
  }
  loadSIPendingItems();
}

// ── WO/PO selection handler ──
export function onSIWOChange() {
  const woSel = document.getElementById('siFormWO');
  if (!woSel) return;
  const opt = woSel.selectedOptions[0];
  if (!opt || !opt.value) return;
  const wo = opt.dataset.wo || '';
  const woDate = opt.dataset.date || '';
  const gstRate = opt.dataset.gst || '';
  // Fill PO fields
  document.getElementById('siFormPO').value = wo;
  if (woDate) {
    document.getElementById('siFormPODate').value = woDate;
    // Default the invoice/document date from the selected WO/PO date (still editable)
    const dEl = document.getElementById('siFormDate');
    if (dEl) dEl.value = woDate;
  }
  // Fill GST if available
  if (gstRate) {
    const gstEl = document.getElementById('siFormGstPct');
    if (gstEl) { gstEl.value = gstRate; calcSIFormTotal(); }
  }
}

// ── Build master item index for autocomplete ──
function _buildItemIndex(clientId) {
  const idx = [];
  const seen = new Set();
  // 1. Pending abstracts for this client
  (state.abstracts || []).filter(a => a.clientId === clientId && a.status !== 'invoiced').forEach(a => {
    (a.items || []).forEach(item => {
      const name = (item.description || item.code || '').trim();
      if (!name) return;
      idx.push({ name, hsn: item.hsn || '', unit: item.uom || item.unit || 'Nos', rate: item.rate || 0, qty: item.totalQty || item.qty || 0, source: 'abstract', sourceLabel: a.abstractNum || a.name || a.id, abstractNum: a.abstractNum || a.id, abstractId: a.id, group: 'pending' });
    });
  });
  // 2. Shop / Manufacturing: stock items first, so selling one reduces stock.
  if (_shopLike()) {
    const prodNames = new Set((state.itemsMaster || []).filter(m => m.category === 'Production Items' && Array.isArray(m.bom) && m.bom.length).map(m => m.name.toLowerCase().trim()));
    const soh = _stockMap();
    (state.rawMaterials || []).filter(m => (m.status || 'Active') !== 'Inactive').forEach(m => {
      const key = (m.name || '').toLowerCase().trim();
      if (!key || seen.has(key) || prodNames.has(key)) return;
      seen.add(key);
      idx.push({ name: m.name, hsn: m.hsn || '', unit: m.unit || 'Nos', rate: m.saleRate || m.salePrice || m.rate || 0, source: 'stock', group: 'stock', stockItemId: m.id, stock: Math.round((soh[m.id] || 0) * 1000) / 1000 });
    });
  }
  // 3. Previously used items from itemsMaster (sorted by usage)
  const master = [...(state.itemsMaster || [])].sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0) || new Date(b.lastUsed || 0) - new Date(a.lastUsed || 0));
  master.forEach(m => {
    const key = m.name.toLowerCase().trim();
    if (seen.has(key)) return;
    seen.add(key);
    const isProd = m.category === 'Production Items' && Array.isArray(m.bom) && m.bom.length > 0;
    idx.push({ name: m.name, hsn: m.hsn || '', unit: m.unit || 'Nos', rate: m.defaultRate || 0, source: 'master', usageCount: m.usageCount || 0, group: 'used', itemId: m.id, isProduction: isProd });
  });
  // 3. Client-specific items
  const clientItems = state.items?.[clientId] || {};
  Object.values(clientItems).forEach(item => {
    const key = (item.description || item.code || '').toLowerCase().trim();
    if (seen.has(key) || !key) return;
    seen.add(key);
    idx.push({ name: item.description || item.code, hsn: item.hsn || '', unit: item.uom || 'Nos', rate: item.rate || 0, source: 'client', group: 'used' });
  });
  return idx;
}

/** Shop / Manufacturing business types sell stock items straight from inventory. */
function _shopLike() { return typeof window !== 'undefined' && typeof window.activeBusinessMode === 'function' && window.activeBusinessMode() !== 'construction'; }
function _stockMap() {
  const m = {};
  (state.inventoryTx || []).forEach(tx => { if (tx.rawMaterialId) m[tx.rawMaterialId] = (m[tx.rawMaterialId] || 0) + (tx.type === 'IN' ? 1 : -1) * (parseFloat(tx.qty) || 0); });
  return m;
}

// ── Smart Item Autocomplete ──
export function onSIItemInput(inputEl) {
  clearTimeout(_siItemDebounce);
  _siItemDebounce = setTimeout(() => _showItemDropdown(inputEl), 300);
}

function _showItemDropdown(inputEl) {
  const q = (inputEl.value || '').toLowerCase().trim();
  const row = inputEl.closest('tr');
  // Only ONE autocomplete may be open at a time. Otherwise every row you type in
  // leaves its populated dropdown open, and those floating panels (z-index 9999,
  // up to 280px tall) stack over the rows below and block clicking/typing in them
  // — which looked like the form "hanging" after a few rows.
  document.querySelectorAll('#siFormTableBody .si-ac-dropdown.active').forEach(d => {
    if (!row || !row.contains(d)) d.classList.remove('active');
  });
  let dd = row.querySelector('.si-ac-dropdown');
  if (!dd) {
    const wrap = inputEl.parentElement;
    wrap.style.position = 'relative';
    dd = document.createElement('div');
    dd.className = 'si-ac-dropdown';
    wrap.appendChild(dd);
  }
  if (!q) { dd.classList.remove('active'); return; }
  const clientId = document.getElementById('siFormClient')?.value || '';
  const items = _buildItemIndex(clientId);
  const filtered = items.filter(i => i.name.toLowerCase().includes(q));
  if (!filtered.length) {
    dd.innerHTML = `<div class="si-ac-group"><div class="si-ac-option"><span class="ac-name" style="color:#d97706;font-style:italic;">&#10010; Create "${inputEl.value.trim()}"</span><span class="ac-badge new">NEW</span></div></div>`;
    dd.classList.add('active');
    dd.querySelector('.si-ac-option').onclick = () => { dd.classList.remove('active'); };
    return;
  }
  const pending = filtered.filter(i => i.group === 'pending');
  const used = filtered.filter(i => i.group === 'used');
  const stock = filtered.filter(i => i.group === 'stock');
  let html = '';
  if (stock.length) {
    html += `<div class="si-ac-group"><div class="si-ac-group-label">In Stock</div>`;
    stock.slice(0, 10).forEach((item, i) => {
      const low = item.stock <= 0;
      html += `<div class="si-ac-option" data-type="stock" data-idx="${i}"><div><span class="ac-name">${_hl(item.name, q)}</span><div class="ac-meta">Stock: ${item.stock} ${item.unit} &middot; ${getCurrencySymbol()}${parseFloat(item.rate || 0).toLocaleString('en-IN')} / ${item.unit}</div></div><span class="ac-badge" style="background:${low ? '#fee2e2' : '#dcfce7'};color:${low ? '#b91c1c' : '#15803d'};">${low ? 'OUT' : 'STOCK'}</span></div>`;
    });
    html += '</div>';
  }
  if (pending.length) {
    html += `<div class="si-ac-group"><div class="si-ac-group-label">Pending Abstracts</div>`;
    pending.forEach((item, i) => {
      html += `<div class="si-ac-option" data-type="pending" data-idx="${i}"><div><span class="ac-name">${_hl(item.name, q)}</span><div class="ac-meta">${item.sourceLabel} &middot; Qty: ${item.qty} &middot; ${getCurrencySymbol()}${parseFloat(item.rate).toLocaleString('en-IN')}</div></div><span class="ac-badge pending">PENDING</span></div>`;
    });
    html += '</div>';
  }
  if (used.length) {
    html += `<div class="si-ac-group"><div class="si-ac-group-label">Previously Used</div>`;
    used.slice(0, 10).forEach((item, i) => {
      const meta = item.usageCount ? `Used ${item.usageCount}x` : 'Client item';
      const badge = item.isProduction ? '<span class="ac-badge" style="background:#ede9fe;color:#6d28d9;">🧩 PANEL</span>' : '<span class="ac-badge used">SAVED</span>';
      html += `<div class="si-ac-option" data-type="used" data-idx="${i}"><div><span class="ac-name">${_hl(item.name, q)}</span><div class="ac-meta">${item.isProduction ? 'Auto-deducts materials · ' : ''}${meta} &middot; ${getCurrencySymbol()}${parseFloat(item.rate).toLocaleString('en-IN')} / ${item.unit}</div></div>${badge}</div>`;
    });
    html += '</div>';
  }
  dd.innerHTML = html;
  dd.classList.add('active');
  // Bind clicks
  dd.querySelectorAll('.si-ac-option[data-type="pending"]').forEach(opt => {
    opt.onclick = () => {
      const pi = pending[parseInt(opt.dataset.idx)];
      _fillSIRowFromItem(row, pi);
      dd.classList.remove('active');
    };
  });
  dd.querySelectorAll('.si-ac-option[data-type="stock"]').forEach(opt => {
    opt.onclick = () => {
      _fillSIRowFromItem(row, stock[parseInt(opt.dataset.idx)]);
      dd.classList.remove('active');
    };
  });
  dd.querySelectorAll('.si-ac-option[data-type="used"]').forEach(opt => {
    opt.onclick = () => {
      const ui = used[parseInt(opt.dataset.idx)];
      _fillSIRowFromItem(row, ui);
      dd.classList.remove('active');
    };
  });
}

/** Stock item behind an invoice line: picked from the list, or (Shop / Manufacturing)
 *  typed with exactly the stock item's name. Construction never auto-links. */
function _lineStockItem(row, desc) {
  if (!_shopLike()) return undefined;
  if (row.dataset.stockItemId) return row.dataset.stockItemId;
  const key = String(desc || '').toLowerCase().trim();
  const m = key && (state.rawMaterials || []).find(r => (r.name || '').toLowerCase().trim() === key);
  return m ? m.id : undefined;
}

function _hl(text, q) {
  if (!q) return text;
  const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
  return text.replace(re, '<strong style="color:#2563eb">$1</strong>');
}

function _fillSIRowFromItem(row, item) {
  const nameInput = row.querySelector('.si-item-name');
  // When the item comes from an Abstract, stamp the ABS number into the line
  // description so the ABS → Invoice → Payment link is visible on the invoice.
  const _ref = item.abstractNum || '';
  if (nameInput) nameInput.value = (_ref && item.name && !String(item.name).includes(_ref)) ? `${item.name} (Ref: ${_ref})` : item.name;
  const hsnInput = row.querySelector('.si-item-hsn');
  if (hsnInput) hsnInput.value = item.hsn || '';
  const unitSel = row.querySelector('.si-item-unit');
  if (unitSel) unitSel.value = item.unit || 'Nos';
  const rateInput = row.querySelector('.si-item-rate');
  if (rateInput) rateInput.value = item.rate ? _siRate(item.rate) : '';
  if (item.qty) {
    const qtyInput = row.querySelector('.si-item-qty');
    if (qtyInput) qtyInput.value = item.qty;
  }
  // Store abstract ref
  if (item.abstractId) row.dataset.abstractId = item.abstractId;
  if (_ref) row.dataset.ref = _ref;
  // Production item → remember its id so saving the invoice deducts its BOM from stock.
  if (item.isProduction && item.itemId) row.dataset.bomItemId = item.itemId;
  else delete row.dataset.bomItemId;
  // Stock item (Shop / Manufacturing) → saving the invoice reduces its stock.
  if (item.stockItemId) row.dataset.stockItemId = item.stockItemId;
  else delete row.dataset.stockItemId;
  calcSIFormTotal();
}

export function closeSIDropdowns() {
  document.querySelectorAll('#siFormTableBody .si-ac-dropdown.active').forEach(d => d.classList.remove('active'));
  const po = document.getElementById('siPODropdown');
  if (po) po.classList.remove('active');
}

// ── PO Combo-box ──
export function searchSIPO() {
  const input = document.getElementById('siFormPO');
  const dd = document.getElementById('siPODropdown');
  if (!input || !dd) return;
  const q = (input.value || '').toLowerCase().trim();
  const allPOs = [...(state.savedPOs || [])];
  // Also gather from purchase orders
  (state.purchaseOrders || []).forEach(po => {
    if (!allPOs.find(p => p.poNumber === po.poNo)) {
      allPOs.push({ id: po.id, poNumber: po.poNo || po.id, date: po.date || '', vendor: po.vendorName || '', amount: po.total || 0 });
    }
  });
  // Also gather WO numbers from project BOQ groups
  const selProjId = document.getElementById('siFormProject')?.value;
  const projList = selProjId ? (state.projects || []).filter(p => p.id === selProjId) : (state.projects || []);
  projList.forEach(proj => {
    (proj.boqs || []).forEach(g => {
      if (g.woNumber && !allPOs.find(p => p.poNumber === g.woNumber)) {
        allPOs.push({ id: g.id, poNumber: g.woNumber, date: g.woDate || '', vendor: proj.clientName || '', amount: g.poValue || 0, isProjectWO: true, projName: proj.name });
      }
    });
  });
  const filtered = q ? allPOs.filter(p => (p.poNumber || '').toLowerCase().includes(q)) : allPOs;
  if (!filtered.length) { dd.classList.remove('active'); return; }
  dd.innerHTML = filtered.map(p => `<div class="si-po-option" data-id="${p.id}" data-po="${p.poNumber}"><div class="po-num">${p.poNumber}</div><div class="po-detail">${p.date || 'No date'} ${p.vendor ? '&middot; ' + p.vendor : ''} ${p.amount ? '&middot; ' + getCurrencySymbol() + parseFloat(p.amount).toLocaleString('en-IN') : ''}</div></div>`).join('');
  dd.classList.add('active');
  dd.querySelectorAll('.si-po-option').forEach(opt => {
    opt.onclick = () => {
      input.value = opt.dataset.po;
      const idEl = document.getElementById('siFormPOId');
      if (idEl) idEl.value = opt.dataset.id;
      // Try to fill PO date
      const match = filtered.find(p => p.id === opt.dataset.id);
      if (match?.date) { const dateEl = document.getElementById('siFormPODate'); if (dateEl) dateEl.value = match.date; }
      dd.classList.remove('active');
    };
  });
}

// ── Client change handler ──
/** New invoice: due date = invoice date + the client's payment terms (Net days), until the user edits it. */
function _siAutoDue() {
  const dueEl = document.getElementById('siFormDueDate'), dateEl = document.getElementById('siFormDate');
  if (!dueEl || dueEl.dataset.manual || document.getElementById('saleInvoiceFormPanel')?.dataset.editId) return;
  if (!dueEl.dataset.wired) {
    dueEl.dataset.wired = '1';
    dueEl.addEventListener('input', () => { dueEl.dataset.manual = '1'; });
    dateEl?.addEventListener('change', _siAutoDue);
  }
  const client = state.clients.find(c => c.id === document.getElementById('siFormClient')?.value);
  const rule = rulesFor(state, { projectId: document.getElementById('siFormProject')?.value || '', clientId: client?.id || '' });
  const days = rule.termsDays != null ? +rule.termsDays : (+state.cashFlowSettings?.creditDays || 30);
  const d = new Date((dateEl?.value || new Date().toISOString().slice(0, 10)) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  dueEl.value = d.toISOString().slice(0, 10);
  dueEl.title = rule.termsDays != null ? `${rule.source.terms === 'project' ? 'Project' : client?.name || 'Client'}: ${days ? 'Net ' + days : 'Immediate'}` : `Default ${days} days`;
}

/** Fill TDS % / Retention % from the project's (else client's) Billing & compliance rules, until the user edits them. */
function _siApplyRules() {
  const tEl = document.getElementById('siFormTdsPct'), rEl = document.getElementById('siFormRetPct'); if (!tEl || !rEl) return;
  const rule = rulesFor(state, { projectId: document.getElementById('siFormProject')?.value || '', clientId: _siRealClientId() });
  if (!tEl.dataset.touched) tEl.value = rule.tdsPct || 0;
  if (!rEl.dataset.touched) rEl.value = rule.retentionPct || 0;
  const src = [rule.source.tds, rule.source.retention].filter(Boolean);
  const lbl = document.getElementById('siDedSrc');
  if (lbl) lbl.textContent = src.includes('project') ? 'from the project rules' : src.length ? 'from the client rules' : 'no rules set — enter if the client deducts';
  _siAutoDue();
  calcSIFormTotal();
}
/** The real client id (project-client options resolve to the project's client). */
function _siRealClientId() {
  const v = document.getElementById('siFormClient')?.value || '';
  if (v.startsWith('proj_client_')) return (state.projects || []).find(p => p.id === v.slice(12))?.clientId || '';
  return v;
}

export function onSIClientChange() {
  setTimeout(_siApplyRules, 0);
  const clientId = document.getElementById('siFormClient')?.value;
  const client = state.clients.find(c => c.id === clientId);
  _siAutoDue();
  if (getTaxConfig().mode === 'gst') {
    autoTaxScope(document.getElementById('siFormDefType'), state.companyProfile?.GST, client?.gst, 'Client',
      { editing: !!document.getElementById('saleInvoiceFormPanel')?.dataset.editId });
  }
  // ── Buyer (Bill-To) info chip: GSTIN / state / address ──
  const info = document.getElementById('siFormBuyerInfo');
  if (info) {
    if (client && (client.gst || client.address)) {
      const _idl = getTerm('taxId');
      // State is a GST-only concept; skip it for VAT/sales-tax countries.
      const st = getTaxConfig().mode === 'gst' ? _gstStateName(client.gst) : '';
      info.style.display = 'block';
      info.innerHTML =
        (client.gst ? `<b>${_idl}:</b> ${client.gst}` : `<span style="color:#e11d48;font-weight:600">No ${_idl} on file</span>`) +
        (st ? ` &nbsp;·&nbsp; <b>State:</b> ${st}` : '') +
        (client.address ? `<br><b>Address:</b> ${client.address}` : '');
    } else { info.style.display = 'none'; info.innerHTML = ''; }
  }
  // Auto place-of-supply: compare buyer state code with the company's.
  const stSel = document.getElementById('siFormState');
  const coGst = (state.companyProfile?.GST || '').toUpperCase();
  if (stSel && !stSel.value && client?.gst && coGst) {
    stSel.value = _gstStateCode(client.gst) === _gstStateCode(coGst) ? 'intra' : 'inter';
  }
  // Auto-select project if client matches a project's clientName
  if (client && !document.getElementById('siFormProject')?.value) {
    const matchProj = (state.projects || []).find(p =>
      p.clientName && p.clientName.toLowerCase().trim() === client.name.toLowerCase().trim()
    );
    if (matchProj) {
      const projSel = document.getElementById('siFormProject');
      if (projSel) { projSel.value = matchProj.id; onSIProjectChange(); }
    }
  }
  loadSIPendingItems();
  // Clear existing autocomplete caches
  window._siPendingRows = null;
}

// ── Pending items loader ──
export function loadSIPendingItems() {
  const clientId = document.getElementById('siFormClient')?.value;
  const projId = document.getElementById('siFormProject')?.value;
  const panel = document.getElementById('siPendingItemsPanel');
  const tbody = document.getElementById('siPendingItemsBody');
  if (!panel || !tbody) return;
  if (!clientId && !projId) { panel.classList.add('hidden'); tbody.innerHTML = ''; return; }
  let rows = [];
  // One row per pending abstract with total amount
  (state.abstracts || []).filter(a => {
    if (a.status === 'invoiced') return false;
    if (projId && a.projectId === projId) return true;
    if (clientId && a.clientId === clientId) return true;
    return false;
  }).forEach(a => {
    const totalAmt = (a.items || []).reduce((s, item) => s + ((item.totalQty || item.qty || 0) * (item.rate || 0)), 0);
    const _ref = a.abstractNum || a.id;
    rows.push({ source: _ref, desc: `Civil Work as per Annexure (Ref: ${_ref})`, hsn: '', qty: 1, rate: totalAmt, unit: 'LS', abstractId: a.id, abstractNum: _ref, date: a.date || '' });
  });
  if (!rows.length) { panel.classList.add('hidden'); tbody.innerHTML = ''; return; }
  // Check which abstracts are already added to the invoice
  const addedAbstracts = new Set();
  const siTbody = document.getElementById('siFormTableBody');
  if (siTbody) Array.from(siTbody.rows).forEach(r => { if (r.dataset.abstractId) addedAbstracts.add(r.dataset.abstractId); });
  panel.classList.remove('hidden');
  // Oldest first under month headers (same component as the purchase GRN picker).
  const groups = groupByMonth(rows, r => r.date);
  const sorted = groups.flatMap(g => g.items);          // addSIPendingItem(i) indexes this order
  const cur = getCurrencySymbol();
  const money = n => cur + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const _dmy = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (d || '—'); };
  tbody.innerHTML = pendingMonthsHTML('siPending', groups, {
    money, sum: r => r.qty * r.rate,
    rowHTML: r => {
      const i = sorted.indexOf(r);
      const added = addedAbstracts.has(r.abstractId);
      return `<div class="pg-row${added ? ' done' : ''}">
        <span class="pg-date">${_dmy(r.date)}</span>
        <span class="pg-main"><b>${r.desc}</b><small><span class="pg-no">${r.source}</span>${r.hsn ? ' · ' + r.hsn : ''}</small></span>
        <span class="pg-amt">${money(r.qty * r.rate)}</span>
        ${added ? '<span class="pg-added">✓ Added</span>'
          : `<button type="button" class="pg-add" onclick="addSIPendingItem(${i})">+ Add</button>`}
      </div>`;
    },
  });
  window._siPendingRows = sorted;
}

/** Header tax scope → every line, then re-total. */
window._siApplyTaxScope = function () {
  const v = document.getElementById('siFormDefType')?.value; if (!v) return;
  document.querySelectorAll('#siFormTableBody .si-item-taxtype').forEach(el => { el.value = v; });
  calcSIFormTotal();
};

export function addSIPendingItem(idx) {
  const rows = window._siPendingRows || [];
  if (!rows[idx]) return;
  const r = rows[idx];
  // Check if this abstract is already added
  const siTbody = document.getElementById('siFormTableBody');
  if (siTbody && r.abstractId) {
    const alreadyAdded = Array.from(siTbody.rows).some(row => row.dataset.abstractId === r.abstractId);
    if (alreadyAdded) { showToast('This abstract is already added to the invoice', 'warning'); return; }
  }
  // Find first empty row to fill, or insert at top
  if (siTbody) {
    let filled = false;
    for (const row of Array.from(siTbody.rows)) {
      const nameInput = row.querySelector('.si-item-name');
      const qtyInput = row.querySelector('.si-item-qty');
      if (nameInput && !nameInput.value.trim() && (!qtyInput || !parseFloat(qtyInput.value))) {
        // Fill this empty row
        nameInput.value = r.desc;
        const hsnInput = row.querySelector('.si-item-hsn'); if (hsnInput) hsnInput.value = r.hsn || '';
        if (qtyInput) qtyInput.value = r.qty;
        const unitSel = row.querySelector('.si-item-unit'); if (unitSel) unitSel.value = r.unit || 'LS';
        const rateInput = row.querySelector('.si-item-rate'); if (rateInput) rateInput.value = _siRate(r.rate);
        if (r.abstractId) row.dataset.abstractId = r.abstractId;
        if (r.abstractNum) row.dataset.ref = r.abstractNum;
        filled = true;
        break;
      }
    }
    if (!filled) {
      // Insert at top of table
      _addSIRowAt(0, { desc: r.desc, hsn: r.hsn || '', qty: r.qty, unit: r.unit || 'LS', rate: r.rate, discPct: 0, taxPct: 0, abstractId: r.abstractId || '', ref: r.abstractNum || '' });
    }
  }
  _renumberSIRows();
  calcSIFormTotal();
  loadSIPendingItems();
  showToast('Abstract added to invoice');
}

/** Money for display: currency symbol + Indian grouping + always 2 decimals. */
function _siMoney(v) {
  const n = Number(v) || 0;
  return getCurrencySymbol() + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Money rate for the Rate box: rounded to paise, so float noise from a
 *  calculated rate (237940.59999999998) shows and saves as 237940.60. */
function _siRate(v) {
  if (v === '' || v == null) return '';
  const n = Number(v);
  if (!isFinite(n)) return '';
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
}

// ── Row HTML builder ──
function _siRowHTML(num, data = {}) {
  const units = ['Nos','M3','M2','RMT','SqFt','CuFt','Bag','KG','Ton','Ltr','Set','Lot','LS','Box','Pair','Trip','Day','Hour'];
  const unitOpts = units.map(u => `<option value="${u}" ${u === (data.unit || 'Nos') ? 'selected' : ''}>${u}</option>`).join('');
  const _tx = getTaxConfig();
  const taxType = data.taxType || document.getElementById('siFormDefType')?.value || _tx.defaultType;
  const taxTypeOpts = _tx.types
    .map(o => `<option value="${o.v}" ${o.v === taxType ? 'selected' : ''}>${o.l}</option>`).join('');
  const s = 'border:1px solid #e2e8f0;border-radius:4px;outline:none;';
  const _defRate = data.taxPct != null && data.taxPct !== '' ? data.taxPct : _tx.defaultRate;
  const taxRates = _tx.rates;
  const taxRateOpts = taxRates.map(v => `<option value="${v}" ${_defRate == v ? 'selected' : ''}>${v}%</option>`).join('');
  return `
    <td style="padding:5px 3px;text-align:center;font-size:10px;color:#94a3b8;font-weight:700;" class="si-row-num">${num}</td>
    <td style="padding:5px 4px;position:relative;">
      <div class="si-autocomplete-wrap">
        <input type="text" value="${data.desc || ''}" class="si-item-name" style="width:100%;padding:6px 8px;${s}font-size:12px;font-weight:500;" placeholder="Item name..." oninput="onSIItemInput(this)" onfocus="onSIItemInput(this)" autocomplete="off">
      </div>
    </td>
    <td style="padding:5px 3px;"><input type="text" value="${data.hsn || ''}" class="si-item-hsn" style="width:100%;padding:6px 4px;${s}font-size:11px;text-align:center;font-family:monospace;" placeholder="HSN/SAC"></td>
    <td style="padding:5px 3px;"><input type="number" value="${data.qty || ''}" min="0" step="any" class="si-item-qty" style="width:100%;padding:6px 4px;${s}font-size:12px;text-align:center;font-weight:600;" oninput="calcSIFormTotal()" placeholder="0"></td>
    <td style="padding:5px 3px;"><select class="si-item-unit" style="width:100%;padding:6px 2px;${s}font-size:11px;font-weight:600;">${unitOpts}</select></td>
    <td style="padding:5px 3px;"><input type="number" value="${data.rate ? _siRate(data.rate) : ''}" min="0" step="any" class="si-item-rate" style="width:100%;padding:6px 6px;${s}font-size:12px;text-align:right;font-weight:600;" oninput="calcSIFormTotal()" placeholder="0.00"></td>
    <td style="padding:5px 2px;"><input type="number" value="${data.discPct || ''}" min="0" max="100" step="any" class="si-item-disc" style="width:100%;padding:6px 3px;${s}font-size:11px;text-align:center;" oninput="calcSIFormTotal()" placeholder="0"></td>
    <td style="padding:5px 3px;">
      <div style="display:flex;gap:2px;align-items:center;">
        <select class="si-item-taxtype" style="${s}font-weight:600;flex:1;" onchange="calcSIFormTotal()" title="Tax type">${taxTypeOpts}</select>
        <select class="si-item-tax" style="${s}font-weight:700;" onchange="calcSIFormTotal()" title="Tax rate">${taxRateOpts}</select>
      </div>
    </td>
    <td style="padding:5px 4px;text-align:right;font-weight:700;color:#1e293b;font-size:12px;white-space:nowrap;" class="si-row-amt"><div class="si-amt-total">${getCurrencySymbol()}0.00</div><div class="si-amt-tax"></div></td>
    <td style="padding:5px 2px;text-align:center;"><button onclick="this.closest('tr').remove();_renumberSIRows();calcSIFormTotal()" style="width:20px;height:20px;border-radius:50%;background:#fef2f2;color:#f87171;border:none;cursor:pointer;font-size:10px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;" title="Delete">&#10005;</button></td>`;
}

// ── Row creation ──
function _addSIRow(data = {}) {
  const tbody = document.getElementById('siFormTableBody');
  if (!tbody) return;
  const row = tbody.insertRow();
  const num = tbody.rows.length;
  if (data.abstractId) row.dataset.abstractId = data.abstractId;
  if (data.ref) row.dataset.ref = data.ref;
  row.innerHTML = _siRowHTML(num, data);
}

function _addSIRowAt(position, data = {}) {
  const tbody = document.getElementById('siFormTableBody');
  if (!tbody) return;
  const row = tbody.insertRow(position);
  if (data.abstractId) row.dataset.abstractId = data.abstractId;
  if (data.ref) row.dataset.ref = data.ref;
  row.innerHTML = _siRowHTML(position + 1, data);
}

function _renumberSIRows() {
  const tbody = document.getElementById('siFormTableBody');
  if (!tbody) return;
  Array.from(tbody.rows).forEach((r, i) => { const c = r.querySelector('.si-row-num'); if (c) c.textContent = i + 1; });
}
// Expose to window for inline onclick
window._renumberSIRows = _renumberSIRows;

export function openSaleInvoiceForm(editId) {
  // A cancelled invoice is a closed audit record — show it, never edit it.
  const _cx = editId ? (state.saleInvoices || []).find(i => i.id === editId) : null;
  if (_cx && _cx.status === 'Cancelled') { showToast(`${_cx.invoiceNo || 'This invoice'} is cancelled — it can be viewed, not edited`, 'info'); viewSaleInvoiceInfo(editId); return; }
  _populateSIProjectSelect();
  _populateClientSelect('siFormClient');
  const woSel = document.getElementById('siFormWO');
  if (woSel) woSel.innerHTML = '<option value="">-- Select WO/PO --</option>';
  const today = new Date().toISOString().split('T')[0];

  // Stash the editing id on the panel so saveSaleInvoiceForm can detect edit mode.
  const panelEl = document.getElementById('saleInvoiceFormPanel');
  if (panelEl) panelEl.dataset.editId = editId || '';
  // Tax scope for all lines (options follow the country's tax rules).
  const typeSel = document.getElementById('siFormDefType');
  if (typeSel) {
    const _tx = getTaxConfig();
    typeSel.innerHTML = _tx.types.map(o => `<option value="${o.v}">${o.l}</option>`).join('');
    typeSel.value = _tx.defaultType;
    delete typeSel.dataset.userPicked; delete typeSel.dataset.mixed;
    mountTaxScope(typeSel, { label: getTaxConfig().mode === 'gst' ? 'GST' : 'Tax' });
  }

  // If editing, prefill EVERY field from the existing invoice. Otherwise defaults.
  const existing = editId ? (state.saleInvoices || []).find(i => i.id === editId) : null;

  if (existing) {
    document.getElementById('siFormDate').value = existing.date || today;
    document.getElementById('siFormNo').value = existing.invoiceNo || nextInvoiceNumber();
    const dueEl = document.getElementById('siFormDueDate'); if (dueEl) dueEl.value = existing.dueDate || '';
    const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v == null ? '' : v); };
    setEl('siFormPO', existing.poNo);
    setEl('siFormPODate', existing.poDate);
    setEl('siFormDelivery', existing.delivery);
    setEl('siFormNotes', existing.notes);
    setEl('siFormProject', existing.projectId);
    setEl('siFormPOId', '');
    setEl('siFormTerms', existing.terms);
    setEl('siFormState', existing.stateOfSupply);
    setEl('siFormTCS', existing.tcsPct || 0);
    const roundEl = document.getElementById('siFormRoundOff'); if (roundEl) roundEl.checked = existing.roundOff !== false;
    ['siFormTdsPct', 'siFormRetPct'].forEach((id, k) => { const el = document.getElementById(id); if (el) { el.value = +(k ? existing.retentionPct : existing.tdsPct) || 0; el.dataset.touched = '1'; } });
    const gstPctEl = document.getElementById('siFormGstPct'); if (gstPctEl) gstPctEl.value = existing.gstPct != null ? existing.gstPct : '18';
    // Client + WO need the project to repopulate dependent dropdowns first.
    const clEl = document.getElementById('siFormClient'); if (clEl) clEl.value = existing.clientId || '';
    try { if (existing.projectId && typeof onSIProjectChange === 'function') onSIProjectChange(); } catch {}
    const woEl = document.getElementById('siFormWO'); if (woEl && existing.boqGroupId) woEl.value = existing.boqGroupId;
    setSIPayMode(existing.payType || 'Credit');
    setEl('siFormReverseCharge', existing.reverseCharge || 'No');
    const shipEl = document.getElementById('siFormShipSame'); if (shipEl) shipEl.checked = existing.shipSame !== false && !existing.delivery;
    try { window.onSIShipSameToggle && window.onSIShipSameToggle(); } catch {}
    if (existing.delivery) { const d = document.getElementById('siFormDelivery'); if (d) { d.readOnly = false; d.style.opacity = '1'; d.value = existing.delivery; } }
    try { onSIClientChange(); } catch {}
  } else {
    document.getElementById('siFormDate').value = today;
    document.getElementById('siFormNo').value = nextInvoiceNumber();
    const dueEl = document.getElementById('siFormDueDate');
    if (dueEl) { delete dueEl.dataset.manual; _siAutoDue(); }
    ['siFormPO','siFormPODate','siFormDelivery','siFormNotes'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const projSel = document.getElementById('siFormProject'); if (projSel) projSel.value = '';
    const idEl = document.getElementById('siFormPOId'); if (idEl) idEl.value = '';
    const termsEl = document.getElementById('siFormTerms'); if (termsEl) termsEl.value = '';
    const stateEl = document.getElementById('siFormState'); if (stateEl) stateEl.value = '';
    const tcsEl = document.getElementById('siFormTCS'); if (tcsEl) tcsEl.value = '0';
    ['siFormTdsPct', 'siFormRetPct'].forEach(id => { const el = document.getElementById(id); if (el) { el.value = '0'; delete el.dataset.touched; } });
    const roundEl = document.getElementById('siFormRoundOff'); if (roundEl) roundEl.checked = true;
    const gstPctEl = document.getElementById('siFormGstPct'); if (gstPctEl) gstPctEl.value = '18';
    setSIPayMode('Credit');
    const rc = document.getElementById('siFormReverseCharge'); if (rc) rc.value = 'No';
    const ship = document.getElementById('siFormShipSame'); if (ship) ship.checked = true;
    const bi = document.getElementById('siFormBuyerInfo'); if (bi) { bi.style.display = 'none'; bi.innerHTML = ''; }
    const aw = document.getElementById('siFormAmountWords'); if (aw) aw.textContent = '—';
    try { window.onSIShipSameToggle && window.onSIShipSameToggle(); } catch {}
  }

  const pendingPanel = document.getElementById('siPendingItemsPanel'); if (pendingPanel) pendingPanel.classList.add('hidden');

  // Build the line items table.
  const tbody = document.getElementById('siFormTableBody');
  tbody.innerHTML = '';
  if (existing && Array.isArray(existing.items) && existing.items.length) {
    addSIFormRow(existing.items.length);
    Array.from(tbody.rows).forEach((r, i) => {
      const it = existing.items[i]; if (!it) return;
      const setF = (sel, v) => { const el = r.querySelector(sel); if (el) el.value = (v == null ? '' : v); };
      setF('.si-item-name', it.desc);
      setF('.si-item-hsn', it.hsn);
      setF('.si-item-qty', it.qty);
      setF('.si-item-unit', it.unit);
      setF('.si-item-rate', it.rate);
      setF('.si-item-disc', it.discPct);
      setF('.si-item-tax', it.taxPct);
      setF('.si-item-taxtype', it.taxType || getTaxConfig().defaultType);
      if (it.ref) r.dataset.ref = it.ref;
      if (it.abstractId) r.dataset.abstractId = it.abstractId;
    });
  } else {
    addSIFormRow(3);
  }
  calcSIFormTotal();
  _openFullScreenForm('saleInvoiceFormPanel');
  _ensureSIDropdownHandlers();
}

// One-time global handlers that keep the item autocompletes from piling up.
// Guarded so reopening the form doesn't stack duplicate listeners.
let _siDropdownHandlersBound = false;
let _siBlurTimer = null;
function _ensureSIDropdownHandlers() {
  if (_siDropdownHandlersBound) return;
  _siDropdownHandlersBound = true;
  // Click anywhere that isn't an item/PO field → close all dropdowns.
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.si-autocomplete-wrap') && !e.target.closest('.si-po-wrap')) closeSIDropdowns();
  });
  // Leaving an item field closes its dropdown shortly after (the delay lets an
  // option click register first). Moving focus into another item field cancels
  // the pending close so its own dropdown can open.
  document.addEventListener('focusout', (e) => {
    if (!e.target.closest?.('.si-item-name')) return;
    clearTimeout(_siBlurTimer);
    _siBlurTimer = setTimeout(closeSIDropdowns, 150);
  });
  document.addEventListener('focusin', (e) => {
    if (e.target.closest?.('.si-item-name')) clearTimeout(_siBlurTimer);
  });
}

export function addSIFormRow(count = 1) {
  for (let i = 0; i < count; i++) _addSIRow();
  _renumberSIRows();
}

export function calcSIFormTotal() {
  syncTaxScopeFromLines(document.getElementById('siFormDefType'), [...document.querySelectorAll('#siFormTableBody .si-item-taxtype')].map(e => e.value));
  const tbody = document.getElementById('siFormTableBody');
  if (!tbody) return;
  let grossTotal = 0, totalQty = 0, totalDiscount = 0, totalLineTax = 0, rowCount = 0;
  let totalCGST = 0, totalSGST = 0, totalIGST = 0;
  Array.from(tbody.rows).forEach(r => {
    const qty = parseFloat(r.querySelector('.si-item-qty')?.value) || 0;
    const rate = parseFloat(r.querySelector('.si-item-rate')?.value) || 0;
    const discPct = parseFloat(r.querySelector('.si-item-disc')?.value) || 0;
    const taxPct = parseFloat(r.querySelector('.si-item-tax')?.value) || 0;
    const taxType = r.querySelector('.si-item-taxtype')?.value || getTaxConfig().defaultType;
    const lineGross = qty * rate;
    const lineDisc = lineGross * discPct / 100;
    const taxable = lineGross - lineDisc;
    let lineTax = 0;
    if (taxType !== 'NONE' && taxPct > 0) {
      lineTax = taxable * taxPct / 100;
      // CGST+SGST is the only split type; VAT / IGST / sales tax are single-column.
      if (taxType === 'CGST_SGST') { totalCGST += lineTax / 2; totalSGST += lineTax / 2; }
      else { totalIGST += lineTax; }
    }
    const lineTotal = taxable + lineTax;
    grossTotal += lineGross;
    totalQty += qty;
    totalDiscount += lineDisc;
    totalLineTax += lineTax;
    if (qty > 0 || rate > 0) rowCount++;
    const amtCell = r.querySelector('.si-row-amt');
    if (amtCell) {
      // Line total + the tax inside it, so tax is visible on every line; a
      // filled line with no tax is flagged so a missed rate is easy to spot.
      const tEl = amtCell.querySelector('.si-amt-total'), xEl = amtCell.querySelector('.si-amt-tax');
      if (tEl) tEl.textContent = _siMoney(lineTotal);
      const taxLabel = taxType === 'CGST_SGST' ? 'GST' : getTaxConfig().singleLabel;
      const noTax = taxable > 0 && !(lineTax > 0);
      if (xEl) xEl.textContent = !(taxable > 0) ? '' : noTax ? (taxType === 'NONE' ? 'No tax' : '0% tax') : `incl. ${_siMoney(lineTax)} ${taxLabel} @${taxPct}%`;
      amtCell.classList.toggle('si-amt-notax', noTax);
      const rateSel = r.querySelector('.si-item-tax');
      if (rateSel) rateSel.classList.toggle('si-tax-zero', noTax && taxType !== 'NONE');
    }
  });
  const taxableAmount = grossTotal - totalDiscount;
  const setT = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const fmt = _siMoney;
  setT('siTotalRows', rowCount);
  setT('siTotalQty', totalQty);
  setT('siFormSubtotal', fmt(taxableAmount + totalLineTax));
  // Summary panel
  setT('siSummarySubtotal', fmt(grossTotal));
  setT('siSummaryDiscount', totalDiscount > 0 ? '-' + fmt(totalDiscount) : '-' + getCurrencySymbol() + '0');
  setT('siSummaryTaxable', fmt(taxableAmount));
  // Tax breakdown
  const cgstRow = document.getElementById('siSummaryCGSTRow');
  const sgstRow = document.getElementById('siSummarySGSTRow');
  const igstRow = document.getElementById('siSummaryIGSTRow');
  if (cgstRow) { cgstRow.style.display = totalCGST > 0 ? 'flex' : 'none'; setT('siSummaryCGST', fmt(totalCGST)); }
  if (sgstRow) { sgstRow.style.display = totalSGST > 0 ? 'flex' : 'none'; setT('siSummarySGST', fmt(totalSGST)); }
  if (igstRow) { igstRow.style.display = totalIGST > 0 ? 'flex' : 'none'; setT('siSummaryIGST', fmt(totalIGST)); }
  // The single-tax row is "IGST" in India but "VAT"/"GST/HST"/"Sales Tax" elsewhere.
  setT('siSummaryIGSTLabel', getTaxConfig().singleLabel);
  const gstAmt = totalLineTax;
  setT('siFormGstAmt', fmt(gstAmt));
  // TCS
  const tcsPct = parseFloat(document.getElementById('siFormTCS')?.value) || 0;
  const tcsAmt = (taxableAmount + totalLineTax) * tcsPct / 100;
  setT('siFormTCSAmt', tcsAmt > 0 ? getCurrencySymbol() + tcsAmt.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : getCurrencySymbol() + '0');
  // Grand total (no separate GST — tax is inline)
  let grand = taxableAmount + totalLineTax + tcsAmt;
  const roundEl = document.getElementById('siFormRoundOff');
  let roundAmt = 0;
  if (roundEl?.checked) { roundAmt = Math.round(grand) - grand; grand = Math.round(grand); }
  setT('siFormRoundAmt', roundAmt !== 0 ? (roundAmt > 0 ? '+' : '') + roundAmt.toFixed(2) : '0.00');
  setT('siFormTotal', getCurrencySymbol() + grand.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
  // Client deductions (TDS + retention on the taxable value) → net receivable
  const ded = applyDeductions({ taxable: taxableAmount, tax: totalLineTax, tcs: tcsAmt, roundOff: roundAmt,
    tdsPct: parseFloat(document.getElementById('siFormTdsPct')?.value) || 0, retentionPct: parseFloat(document.getElementById('siFormRetPct')?.value) || 0 });
  const box = document.getElementById('siDedBox');
  if (box) {
    box.classList.toggle('on', ded.deductions > 0);
    setT('siFormTdsAmt', '−' + fmt(ded.tds)); setT('siFormRetAmt', '−' + fmt(ded.retention)); setT('siFormNet', fmt(ded.net));
  }
  const words = document.getElementById('siFormAmountWords');
  if (words) words.textContent = grand > 0 ? amountToWordsCur(grand) : '—';
}

export function saveSaleInvoiceForm() {
  const clientId = document.getElementById('siFormClient').value;
  if (!clientId) { showToast('Select a client', 'error'); return; }
  const tbody = document.getElementById('siFormTableBody');
  let items = [], grossTotal = 0, totalDiscount = 0, totalLineTax = 0;
  const linkedAbstracts = new Set();
  Array.from(tbody.rows).forEach(r => {
    const desc = r.querySelector('.si-item-name')?.value?.trim() || '';
    const hsn = r.querySelector('.si-item-hsn')?.value?.trim() || '';
    const qty = parseFloat(r.querySelector('.si-item-qty')?.value) || 0;
    const unit = r.querySelector('.si-item-unit')?.value || 'Nos';
    const rate = parseFloat(r.querySelector('.si-item-rate')?.value) || 0;
    const discPct = parseFloat(r.querySelector('.si-item-disc')?.value) || 0;
    const taxPct = parseFloat(r.querySelector('.si-item-tax')?.value) || 0;
    const taxType = r.querySelector('.si-item-taxtype')?.value || getTaxConfig().defaultType;
    if (!desc || qty <= 0) return;
    const lineGross = qty * rate;
    const lineDisc = lineGross * discPct / 100;
    const taxable = lineGross - lineDisc;
    const lineTax = (taxType !== 'NONE' && taxPct > 0) ? taxable * taxPct / 100 : 0;
    items.push({ desc, hsn, qty, unit, rate, discPct, discount: lineDisc, taxPct, taxType, taxAmount: lineTax, amount: taxable + lineTax, ref: r.dataset.ref || '', bomItemId: r.dataset.bomItemId || undefined, stockItemId: _lineStockItem(r, desc) });
    grossTotal += lineGross; totalDiscount += lineDisc; totalLineTax += lineTax;
    if (r.dataset.abstractId) linkedAbstracts.add(r.dataset.abstractId);
  });
  if (!items.length) { showToast('Add at least one line item', 'error'); return; }
  // ── Shortage check for production items: warn if there isn't enough component stock ──
  {
    const _editId = document.getElementById('saleInvoiceFormPanel')?.dataset?.editId || '';
    const onHand = (matId) => (state.inventoryTx || []).reduce((sum, tx) => {
      if (tx.rawMaterialId !== matId) return sum;
      if (_editId && tx.saleInvoiceId === _editId) return sum;  // ignore this invoice's own prior deduction
      return sum + (tx.type === 'OUT' ? -1 : 1) * (parseFloat(tx.qty) || 0);
    }, 0);
    // Finished panels in stock cover the sale first; only the shortfall needs components.
    const need = {}; const finishedUsed = {};
    items.forEach(line => {
      if (!line.bomItemId) return;
      const prod = (state.itemsMaster || []).find(m => m.id === line.bomItemId);
      if (!prod || !Array.isArray(prod.bom)) return;
      const q = parseFloat(line.qty) || 0;
      const availFinished = Math.max(0, onHand(line.bomItemId) - (finishedUsed[line.bomItemId] || 0));
      const fromStock = Math.min(q, availFinished);
      finishedUsed[line.bomItemId] = (finishedUsed[line.bomItemId] || 0) + fromStock;
      const shortfall = q - fromStock;
      if (shortfall <= 0) return;                     // fully covered by finished stock
      prod.bom.forEach(c => { need[c.rawMatId] = (need[c.rawMatId] || 0) + (parseFloat(c.qty) || 0) * shortfall; });
    });
    const short = [];
    Object.entries(need).forEach(([matId, req]) => {
      const have = onHand(matId);
      if (req > have + 1e-9) {
        const rm = (state.rawMaterials || []).find(r => r.id === matId);
        short.push(`• ${rm ? rm.name : matId}: need ${req}${rm && rm.unit ? ' ' + rm.unit : ''}, in stock ${have} — short ${(req - have).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
      }
    });
    if (short.length && !confirm('⚠ Not enough material in stock to build these items:\n\n' + short.join('\n') + '\n\nSave the invoice anyway? Inventory will go negative until you restock.')) return;
  }
  const taxableAmount = grossTotal - totalDiscount;
  const gstPct = 0;
  const gstAmount = totalLineTax;
  const tcsPct = parseFloat(document.getElementById('siFormTCS')?.value) || 0;
  const tcsAmount = (taxableAmount + totalLineTax) * tcsPct / 100;
  let grand = taxableAmount + totalLineTax + tcsAmount;
  const roundOff = document.getElementById('siFormRoundOff')?.checked;
  let roundAmt = 0;
  if (roundOff) { roundAmt = Math.round(grand) - grand; grand = Math.round(grand); }
  // Resolve client name — handle project-based temp clients
  let resolvedClientId = clientId;
  let clientName = '';
  const clientOpt = document.getElementById('siFormClient')?.selectedOptions?.[0];
  if (clientId.startsWith('proj_client_')) {
    // Temp project-client option: resolve to the project's REAL client so the
    // invoice lands in that client's ledger (not orphaned on the synthetic id).
    const projId = clientId.slice('proj_client_'.length);
    const proj = (state.projects || []).find(p => p.id === projId);
    const realClient = proj?.clientId ? state.clients.find(c => c.id === proj.clientId) : null;
    if (realClient) {
      resolvedClientId = realClient.id;
      clientName = realClient.name;
    } else {
      clientName = clientOpt?.dataset?.clientName || '';
      resolvedClientId = '';
    }
  } else {
    const cl = state.clients.find(c => c.id === clientId);
    clientName = cl ? cl.name : '';
  }
  // Edit mode if the panel carries an editId (set by openSaleInvoiceForm(editId)).
  const panelEl = document.getElementById('saleInvoiceFormPanel');
  const editId = panelEl?.dataset?.editId || '';
  const existing = editId ? (state.saleInvoices || []).find(i => i.id === editId) : null;
  const invoiceId = existing ? existing.id : ('si_' + Date.now());
  const rec = {
    id: invoiceId, invoiceNo: document.getElementById('siFormNo').value,
    date: document.getElementById('siFormDate').value, clientId: resolvedClientId || clientId,
    clientName,
    projectId: document.getElementById('siFormProject')?.value || '',
    boqGroupId: document.getElementById('siFormWO')?.value || '',
    items,
    dueDate: document.getElementById('siFormDueDate')?.value || '',
    payType: document.getElementById('siFormPayType')?.value || 'Credit',
    poNo: document.getElementById('siFormPO')?.value || '',
    poDate: document.getElementById('siFormPODate')?.value || '',
    terms: document.getElementById('siFormTerms')?.value || '',
    stateOfSupply: document.getElementById('siFormState')?.value || '',
    reverseCharge: document.getElementById('siFormReverseCharge')?.value || 'No',
    shipSame: !!document.getElementById('siFormShipSame')?.checked,
    delivery: document.getElementById('siFormShipSame')?.checked ? '' : (document.getElementById('siFormDelivery')?.value || ''),
    notes: document.getElementById('siFormNotes')?.value || '',
    grossTotal, totalDiscount, taxableAmount, itemTax: totalLineTax,
    gstPct, gstAmount, tcsPct, tcsAmount, roundOff, roundAmt,
    ...(() => {
      const d = applyDeductions({ taxable: taxableAmount, tax: totalLineTax, tcs: tcsAmount, roundOff: roundAmt,
        tdsPct: parseFloat(document.getElementById('siFormTdsPct')?.value) || 0, retentionPct: parseFloat(document.getElementById('siFormRetPct')?.value) || 0 });
      return { tdsPct: d.tdsPct, tdsAmt: d.tds, retentionPct: d.retentionPct, retentionAmt: d.retention, netReceivable: d.net };
    })(),
    subtotal: taxableAmount, total: grand, status: existing ? (existing.status || 'Active') : 'Active',
    linkedAbstractIds: existing ? (existing.linkedAbstractIds || [...linkedAbstracts]) : [...linkedAbstracts]
  };
  // Audit stamp — carry the original creator forward on edit, record the editor.
  if (existing) {
    rec.createdBy = existing.createdBy; rec.createdById = existing.createdById; rec.createdAt = existing.createdAt;
    window.stampUpdate(rec);
  } else {
    window.stampCreate(rec);
  }
  // Save invoice — edit mode replaces the record in place; new mode pushes.
  if (!state.saleInvoices) state.saleInvoices = [];
  if (existing) {
    const idx = state.saleInvoices.findIndex(i => i.id === existing.id);
    if (idx >= 0) state.saleInvoices[idx] = rec;
  } else {
    state.saleInvoices.push(rec);
  }
  // ── Inventory for production items: deduct FINISHED stock first, then components ──
  // A production item (e.g. an electrical panel) either sells from finished stock built
  // via Build/Assemble, or — if not enough built — consumes its components make-to-order.
  // On edit we first reverse this invoice's previous movements, then recompute.
  // Cancelled invoices move nothing.
  if (!state.inventoryTx) state.inventoryTx = [];
  keepOnly('inventoryTx', tx => tx.saleInvoiceId !== invoiceId);
  if (rec.status !== 'Cancelled') {
    const outDate = rec.date || new Date().toISOString().slice(0, 10);
    const siteId = rec.projectId || (state.rawMaterials || []).find(r => r.projectId)?.projectId || '';
    const onHand = rid => state.inventoryTx.reduce((s, tx) => tx.rawMaterialId === rid ? s + (tx.type === 'OUT' ? -1 : 1) * (parseFloat(tx.qty) || 0) : s, 0);
    let moved = 0;
    items.forEach(line => {
      if (!line.bomItemId) return;
      const prod = (state.itemsMaster || []).find(m => m.id === line.bomItemId);
      if (!prod || !Array.isArray(prod.bom)) return;
      const qty = parseFloat(line.qty) || 0; if (qty <= 0) return;
      const fromStock = Math.max(0, Math.min(qty, onHand(line.bomItemId)));  // finished panels available now
      if (fromStock > 0) {
        state.inventoryTx.push({ id: 'tx_finout_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), date: outDate, siteId, type: 'OUT', rawMaterialId: line.bomItemId, qty: fromStock, rate: prod.defaultRate || 0, ref: `Sold ${prod.name} ×${fromStock} from finished stock (Inv ${rec.invoiceNo})`, saleInvoiceId: invoiceId });
        moved++;
      }
      const shortfall = qty - fromStock;   // make-to-order remainder → consume components
      if (shortfall > 0) prod.bom.forEach(comp => {
        const rm = (state.rawMaterials || []).find(r => r.id === comp.rawMatId);
        const outQty = (parseFloat(comp.qty) || 0) * shortfall;
        if (!rm || outQty <= 0) return;
        state.inventoryTx.push({ id: 'tx_bom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), date: outDate, siteId, type: 'OUT', rawMaterialId: comp.rawMatId, qty: outQty, rate: rm.rate || 0, ref: `Consumed for ${prod.name} ×${shortfall} (Inv ${rec.invoiceNo})`, saleInvoiceId: invoiceId });
        moved++;
      });
    });
    if (moved) showToast('Inventory updated for production items', 'info');
    // Shop / Manufacturing: plain stock items sold on this invoice go OUT of stock.
    if (_shopLike()) {
      const neg = [];
      items.forEach(line => {
        if (!line.stockItemId) return;
        const mat = (state.rawMaterials || []).find(r => r.id === line.stockItemId);
        const qty = parseFloat(line.qty) || 0; if (!mat || qty <= 0) return;
        const baseQty = toBaseQty(mat, qty, line.unit);
        state.inventoryTx.push({ id: 'tx_sale_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), date: outDate, siteId, type: 'OUT', rawMaterialId: mat.id, qty: baseQty, rate: mat.rate || 0, ref: `Sold on Inv ${rec.invoiceNo}`, saleInvoiceId: invoiceId, projectId: rec.projectId || '' });
        if (onHand(mat.id) < 0) neg.push(mat.name);
      });
      if (neg.length) showToast(`Stock is now below zero for: ${neg.join(', ')} — record the purchase to correct it`, 'warning');
    }
  }
  // ── Business logic: upsert items master & track usage ──
  if (!state.itemsMaster) state.itemsMaster = [];
  items.forEach(item => {
    const normName = item.desc.toLowerCase().trim();
    let found = state.itemsMaster.find(m => m.name.toLowerCase().trim() === normName);
    if (found) {
      found.usageCount = (found.usageCount || 0) + 1;
      found.lastUsed = new Date().toISOString();
      if (item.hsn && !found.hsn) found.hsn = item.hsn;
      found.defaultRate = item.rate;
    } else {
      // Items first seen on an invoice belong in the Items Master as Sales Items.
      state.itemsMaster.push({ id: 'im_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: item.desc, description: '', hsn: item.hsn, defaultRate: item.rate, unit: item.unit, category: 'Sales Items', status: 'Active', usageCount: 1, lastUsed: new Date().toISOString(), createdAt: new Date().toISOString() });
    }
  });
  // ── Save PO if new ──
  const poNo = rec.poNo?.trim();
  if (poNo) {
    if (!state.savedPOs) state.savedPOs = [];
    const existingPO = state.savedPOs.find(p => p.poNumber.toLowerCase() === poNo.toLowerCase());
    if (!existingPO) {
      state.savedPOs.push({ id: 'po_' + Date.now(), poNumber: poNo, date: rec.poDate || '', clientId, amount: grand, createdAt: new Date().toISOString() });
    }
  }
  // ── Mark linked abstracts as invoiced (only on first save, not on edit) ──
  // Set BOTH conventions: status/linkedInvoiceId (Sales module) AND
  // isInvoiced/linkedInvoice (what the Abstracts list badge reads) — otherwise
  // the abstract stays "Pending Invoice" even after the invoice is created.
  if (!existing) {
    linkedAbstracts.forEach(aId => {
      const abs = (state.abstracts || []).find(a => a.id === aId);
      if (abs) {
        abs.status = 'invoiced'; abs.linkedInvoiceId = invoiceId;
        abs.isInvoiced = true; abs.linkedInvoice = rec.invoiceNo;
      }
    });
  }
  // Clear edit-mode flag so the next "+ New" opens cleanly.
  if (panelEl) panelEl.dataset.editId = '';
  saveAllData(); closeFullScreenForm('saleInvoiceFormPanel');
  showToast(existing ? 'Sale Invoice updated!' : 'Sale Invoice saved!');
  renderSaleInvoices();
  // Refresh the parties ledger if it's currently showing this client.
  if (typeof window.renderPartyTransactions === 'function') { try { window.renderPartyTransactions(); } catch {} }
}
export function renderSaleInvoices() {
  // Filters (shared with the old RA-invoice ledger, which now renders through here too).
  const cfEl = document.getElementById('slFilterClient');
  if (cfEl) { const keep = cfEl.value; cfEl.innerHTML = '<option value="">All Clients</option>' + (state.clients || []).map(c => `<option value="${c.id}">${_esc(c.name)}</option>`).join(''); cfEl.value = keep; }
  const stEl = document.getElementById('slFilterStatus');
  if (stEl && !stEl.dataset.v2) { stEl.dataset.v2 = '1'; const keep = stEl.value; stEl.innerHTML = '<option value="">All Status</option>' + ['Unpaid', 'Partial', 'Overdue', 'Paid', 'Cancelled'].map(x => `<option value="${x}">${x}</option>`).join(''); stEl.value = keep; }
  const search = (document.getElementById('slSearch')?.value || '').toLowerCase().trim();
  const cFilter = cfEl?.value || '';
  const sFilter = stEl?.value || '';
  const fromD = document.getElementById('slFromDate')?.value || '';
  const toD = document.getElementById('slToDate')?.value || '';
  const today = new Date().toISOString().slice(0, 10);
  const cur = getCurrencySymbol();
  const money = v => cur + (Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

  // Every client document: sale invoices + RA tax invoices (legacy billing), one list.
  const docs = [
    ...(state.saleInvoices || []).map(i => ({ id: i.id, src: 'sale', no: i.invoiceNo, date: i.date, clientId: i.clientId, name: i.clientName, projectId: i.projectId, poNo: i.poNo, total: Number(i.total) || 0, due: i.dueDate, cancelled: i.status === 'Cancelled', rec: i })),
    ...(state.invoices || []).map(i => ({ id: i.id, src: 'ra', no: i.invoiceNum, date: i.date, clientId: i.clientId, total: Number(i.taxAmount) || Number(i.totalAmount) || 0, cancelled: i.status === 'Cancelled', rec: i })),
  ];
  // Paid / open per document: a receipt naming a document clears it first, the rest pays the oldest (FIFO).
  const open = {};
  const byClient = {};
  docs.filter(d => !d.cancelled).forEach(d => { open[d.id] = 0; (byClient[d.clientId] = byClient[d.clientId] || []).push(d); });   // openAmounts lists only unpaid docs
  Object.entries(byClient).forEach(([cid, list]) => {
    const pays = (state.paymentsIn || []).filter(p => p.clientId === cid).map(p => ({ amount: settledAmount(p), ref: p.againstBillId || p.invoiceId || '' }));
    openAmounts(list.slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))), pays).forEach(x => { open[x.id] = x.open; });
  });
  const statusOf = d => {
    if (d.cancelled) return 'Cancelled';
    const o = open[d.id] ?? d.total;
    if (o <= 0.5) return 'Paid';
    if (d.due && d.due < today) return 'Overdue';
    return o < d.total - 0.5 ? 'Partial' : 'Unpaid';
  };
  const filtered = docs.filter(d => {
    const c = (state.clients || []).find(x => x.id === d.clientId);
    const hay = [d.no, c?.name, d.name, d.poNo, String(Math.round(d.total))].join(' ').toLowerCase();
    return (!search || hay.includes(search)) && (!cFilter || d.clientId === cFilter) && (!sFilter || statusOf(d) === sFilter)
      && (!fromD || (d.date || '') >= fromD) && (!toD || (d.date || '') <= toD);
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.no || '').localeCompare(String(a.no || '')));

  let kTotal = 0, kOpen = 0, kCancel = 0;
  const cards = filtered.map(d => {
    const c = (state.clients || []).find(x => x.id === d.clientId);
    const proj = d.projectId ? (state.projects || []).find(p => p.id === d.projectId) : null;
    const st = statusOf(d), o = open[d.id] ?? d.total;
    if (d.cancelled) kCancel++; else { kTotal += d.total; kOpen += Math.max(0, o); }
    const sub = [d.src === 'ra' ? 'RA tax invoice' : '', proj?.name, d.poNo ? 'WO ' + d.poNo : '', d.cancelled && d.rec.cancelReason ? 'Cancelled: ' + d.rec.cancelReason : ''].filter(Boolean).join(' · ');
    return txCard({
      id: d.id, no: d.no || 'Invoice', date: d.date, party: c?.name || d.name || 'Unknown client', sub,
      amount: money(d.total), badge: st,
      amountSub: !d.cancelled && st !== 'Paid' && o < d.total - 0.5 ? `${money(o)} due` : '',
      cancelled: d.cancelled,
      tap: d.src === 'sale' ? `window._siMenu('${d.id}')` : `window._raInvMenu('${d.id}')`,
      menu: d.src === 'sale' ? `window._siMenu('${d.id}')` : `window._raInvMenu('${d.id}')`,
      // Swipe right → Share PDF · Excel; swipe left → Duplicate · Delete (sale invoices only).
      left: d.src === 'sale' ? [{ label: 'Share PDF', cls: 'share', onclick: `window.exportSaleInvoicePDF('${d.id}')` }, { label: 'Excel', cls: 'xls', onclick: `window.exportSaleInvoiceExcel('${d.id}')` }] : null,
      right: d.src === 'sale' ? [{ label: 'Duplicate', cls: 'dup', onclick: `window._siDuplicate('${d.id}')` }, ...(d.cancelled ? [] : [{ label: 'Delete', cls: 'del', onclick: `window.deleteSaleInvoice('${d.id}')` }])] : null,
    });
  }).join('');
  const tbody = document.getElementById('slTableBody');
  txMount(tbody, cards, {
    empty: docs.length ? 'No invoices match your filters' : 'No sale invoices yet',
    summary: `<span>${filtered.length} invoice${filtered.length === 1 ? '' : 's'}${kCancel ? ` · ${kCancel} cancelled` : ''}</span><span>Billed <b>${money(kTotal)}</b> · Due <b>${money(kOpen)}</b></span>`,
  });
  const foot = document.getElementById('slTableFoot'); if (foot) foot.innerHTML = '';
  const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setEl('slKpiTotal', money(kTotal));
  setEl('slKpiReceived', money(kTotal - kOpen));
  setEl('slKpiOutstanding', money(kOpen));
  setEl('slKpiCount', filtered.length - kCancel);
  const pct = kTotal > 0 ? Math.round((kTotal - kOpen) / kTotal * 100) : 0;
  setEl('slKpiReceivedSub', pct + '% collected'); setEl('slKpiOutstandingSub', (100 - pct) + '% pending');
  setEl('slKpiCountSub', kCancel ? `${kCancel} cancelled, not counted` : 'active invoices');
}
const _esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Row actions for a sale invoice. Cancelled invoices are read-only audit records. */
window._siMenu = function (id) {
  const inv = (state.saleInvoices || []).find(i => i.id === id); if (!inv) return;
  const cx = inv.status === 'Cancelled';
  window.shellSheet?.(`${inv.invoiceNo || 'Invoice'}${cx ? ' · Cancelled' : ''}`, [
    { icon: '👁', title: 'View details', desc: cx ? `Cancelled ${inv.cancelledAt ? inv.cancelledAt.slice(0, 10) : ''}${inv.cancelledBy ? ' by ' + inv.cancelledBy : ''}` : 'Items, links and payments', run: () => viewSaleInvoiceInfo(id) },
    { icon: '📄', title: 'PDF', desc: cx ? 'Marked CANCELLED' : 'Share or print', run: () => window.exportSaleInvoicePDF?.(id) },
    { icon: '📊', title: 'Excel', run: () => window.exportSaleInvoiceExcel?.(id) },
    { icon: '⧉', title: 'Duplicate', desc: 'A new invoice with the same lines, dated today', run: () => window._siDuplicate(id) },
    ...(cx ? [] : [
      { icon: '✏️', title: 'Edit', run: () => openSaleInvoiceForm(id) },
      { icon: '⛔', title: 'Cancel invoice', desc: 'Void it — kept on record, removed from totals and cash flow', danger: true, run: () => window._siCancel(id) },
      { icon: '🗑', title: 'Delete', desc: 'Only for mistakes never sent — prefer Cancel', danger: true, run: () => deleteSaleInvoice(id) },
    ]),
  ]);
};
/** Duplicate: open the form pre-filled from an invoice, as a NEW invoice (next number, today's date). */
window._siDuplicate = function (id) {
  const src = (state.saleInvoices || []).find(i => i.id === id); if (!src) return;
  const wasCx = src.status === 'Cancelled';
  if (wasCx) src.status = 'Active';                 // let the form read a cancelled invoice's lines
  try { openSaleInvoiceForm(id); } finally { if (wasCx) src.status = 'Cancelled'; }
  const panel = document.getElementById('saleInvoiceFormPanel'); if (panel) panel.dataset.editId = '';
  const set = (k, v) => { const el = document.getElementById(k); if (el) el.value = v; };
  set('siFormNo', nextInvoiceNumber());
  set('siFormDate', new Date().toISOString().split('T')[0]);
  const due = document.getElementById('siFormDueDate'); if (due) { delete due.dataset.manual; due.value = ''; }
  try { _siAutoDue(); } catch {}
  // A copy is not linked to the source's RA abstracts — those stay billed once.
  document.querySelectorAll('#siFormTableBody tr').forEach(r => delete r.dataset.abstractId);
  showToast(`Copy of ${src.invoiceNo || 'invoice'} — check and save`, 'info');
};
window._raInvMenu = function (id) {
  const inv = (state.invoices || []).find(i => i.id === id); if (!inv) return;
  const cx = inv.status === 'Cancelled';
  window.shellSheet?.(`${inv.invoiceNum || 'RA invoice'}${cx ? ' · Cancelled' : ''}`, [
    { icon: '👁', title: 'Open', run: () => window.viewInvoiceFromLedger?.(id) },
    ...(cx ? [] : [{ icon: '⛔', title: 'Cancel invoice', danger: true, run: () => window.cancelInvoiceFromLedger?.(id) }]),
  ]);
};

/** Audit-compliant cancellation: status CANCELLED + who / when / why; the record is never deleted. */
window._siCancel = function (id) {
  const inv = (state.saleInvoices || []).find(i => i.id === id); if (!inv || inv.status === 'Cancelled') return;
  const cur = getCurrencySymbol(), money = v => cur + (Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const paid = (state.paymentsIn || []).filter(p => (p.againstBillId || p.invoiceId) === id).reduce((s, p) => s + settledAmount(p), 0);
  const absN = (inv.linkedAbstractIds || []).length;
  document.getElementById('siCancelOverlay')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div id="siCancelOverlay" class="clf-bg" onclick="if(event.target===this)this.remove()">
    <section class="clf-sheet" role="dialog" aria-modal="true" aria-labelledby="siCxTitle" style="width:min(480px,100%)">
      <header class="clf-h"><span class="clf-ic" style="background:#fee2e2" aria-hidden="true">⛔</span><div><h3 id="siCxTitle">Cancel ${_esc(inv.invoiceNo || 'invoice')}?</h3><small>${_esc(inv.clientName || '')} · ${money(inv.total)}</small></div><button type="button" class="clf-x" aria-label="Close" onclick="document.getElementById('siCancelOverlay').remove()">✕</button></header>
      <div class="clf-body"><section class="clf-card">
        <ul class="si-cx-list">
          <li>The invoice stays in the Sales list, <b>struck through</b> with a red CANCELLED badge — it is not deleted.</li>
          <li>It stops counting in sales totals, GST reports, the client's balance, Cash Flow and Cost &amp; Profit.</li>
          ${absN ? `<li>${absN} linked abstract${absN === 1 ? '' : 's'} go back to <b>pending</b>, ready to bill again.</li>` : ''}
          <li>Stock used by this invoice goes back into inventory.</li>
          ${paid > 0 ? `<li class="warn">${money(paid)} already received against it stays on the client's account as an advance.</li>` : ''}
        </ul>
        <label class="clf-f">Reason for cancelling *<input id="siCxReason" placeholder="e.g. Wrong rate · re-issued as SI-14" maxlength="140"></label>
        <p class="br-note">Cancellation can't be undone. Raise a new invoice if needed.</p>
      </section></div>
      <footer class="clf-foot"><button type="button" class="clf-btn ghost" onclick="document.getElementById('siCancelOverlay').remove()">Keep invoice</button><button type="button" class="clf-btn" style="background:#dc2626;box-shadow:0 6px 16px rgba(220,38,38,.28)" onclick="window._siCancelNow('${id}')">Cancel invoice</button></footer>
    </section></div>`);
  setTimeout(() => document.getElementById('siCxReason')?.focus(), 50);
};
window._siCancelNow = function (id) {
  const inv = (state.saleInvoices || []).find(i => i.id === id); if (!inv || inv.status === 'Cancelled') return;
  const reason = (document.getElementById('siCxReason')?.value || '').trim();
  if (!reason) { document.getElementById('siCxReason')?.focus(); showToast('Enter the reason — it is kept on the audit record', 'error'); return; }
  let by = ''; try { const u = window.getCurrentUser?.(); by = u?.name || u?.email || ''; } catch {}
  inv.status = 'Cancelled';
  inv.cancelledAt = new Date().toISOString(); inv.cancelledBy = by; inv.cancelReason = reason;
  window.stampUpdate?.(inv);
  // Reverse what the invoice moved: stock back in, abstracts free to bill again.
  if (Array.isArray(state.inventoryTx)) keepOnly('inventoryTx', tx => tx.saleInvoiceId !== id);
  const ids = new Set(inv.linkedAbstractIds || []);
  (state.abstracts || []).forEach(a => {
    if (ids.has(a.id) || a.linkedInvoiceId === inv.id || a.linkedInvoice === inv.invoiceNo) { a.isInvoiced = false; a.status = 'pending'; delete a.linkedInvoiceId; delete a.linkedInvoice; }
  });
  saveAllData();   // → 'tss:data-saved': Cash Flow, Cost & Profit, parties and dashboards recompute without it
  document.getElementById('siCancelOverlay')?.remove();
  renderSaleInvoices();
  if (typeof window.renderAbstractsList === 'function') { try { window.renderAbstractsList(); } catch {} }
  if (typeof window.renderPartyTransactions === 'function') { try { window.renderPartyTransactions(); } catch {} }
  showToast(`${inv.invoiceNo} cancelled — kept on record, removed from totals`, 'warning');
};
export function deleteSaleInvoice(id) {
  if (!confirm('Move this Sale Invoice to the Recycle Bin?')) return;
  const inv = (state.saleInvoices || []).find(i => i.id === id);
  // Un-invoice any abstracts this invoice billed, so they're no longer stuck
  // "Invoiced" and can be re-billed or deleted. Match both the saved link list
  // and any abstract that points back at this invoice.
  // Reverse any BOM inventory consumption this invoice caused (materials back to stock).
  if (Array.isArray(state.inventoryTx)) keepOnly('inventoryTx', tx => tx.saleInvoiceId !== id);
  if (inv) {
    const ids = new Set(inv.linkedAbstractIds || []);
    (state.abstracts || []).forEach(a => {
      if (ids.has(a.id) || a.linkedInvoiceId === inv.id || a.linkedInvoice === inv.invoiceNo) {
        a.isInvoiced = false; a.status = 'pending';
        delete a.linkedInvoiceId; delete a.linkedInvoice;
      }
    });
  }
  window.recycleDelete?.('saleInvoices', id, 'Sale Invoice', inv?.invoiceNo || id);
  renderSaleInvoices();
  if (typeof window.renderAbstractsList === 'function') { try { window.renderAbstractsList(); } catch {} }
  if (typeof window.renderPartiesList === 'function') { try { window.renderPartiesList(); } catch {} }
  showToast('Sale Invoice moved to Recycle Bin — linked abstracts returned to pending', 'warning');
}

// ── View Sale Invoice Details with Links ──
export function viewSaleInvoiceInfo(id) {
  const inv = (state.saleInvoices || []).find(i => i.id === id);
  if (!inv) { showToast('Invoice not found', 'error'); return; }
  const c = state.clients.find(x => x.id === inv.clientId);
  const proj = inv.projectId ? (state.projects || []).find(p => p.id === inv.projectId) : null;
  const fmt = v => getCurrencySymbol() + (v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const modal = document.getElementById('saleInvoiceDetailModal');
  document.getElementById('siDetailTitle').textContent = inv.invoiceNo || 'Invoice';
  document.getElementById('siDetailSubtitle').textContent = inv.date + (inv.status === 'Cancelled' ? ' • CANCELLED' : ' • Active');
  // Build content
  let html = '';
  // ─── Invoice Summary Card ───
  html += `<div class="bg-slate-50 rounded-xl border p-4">
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Client</span><span class="font-bold text-slate-800">${c?.name || inv.clientName || '—'}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Date</span><span class="font-bold">${inv.date}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Pay Type</span><span class="font-bold">${inv.payType || '—'}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Due Date</span><span class="font-bold">${inv.dueDate || '—'}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">WO/PO No</span><span class="font-bold">${inv.poNo || '—'}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">State of Supply</span><span class="font-bold">${inv.stateOfSupply || '—'}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Subtotal</span><span class="font-bold">${fmt(inv.subtotal)}</span></div>
      <div><span class="text-[10px] font-bold uppercase text-slate-400 block">Grand Total</span><span class="font-extrabold text-lg text-green-700">${fmt(inv.total)}</span></div>
    </div>
    ${window.attributionHTML(inv, 'Created')}
  </div>`;
  // ─── Line Items ───
  html += `<div class="bg-white rounded-xl border overflow-hidden">
    <div class="bg-slate-800 text-white px-4 py-2.5 font-bold text-sm">Line Items</div>
    <table class="w-full text-sm"><thead class="bg-slate-50"><tr class="text-[10px] font-bold uppercase text-slate-500">
      <th class="px-3 py-2 text-left">#</th><th class="px-3 py-2 text-left">Item</th><th class="px-3 py-2">HSN</th><th class="px-3 py-2 text-right">Qty</th><th class="px-3 py-2">Unit</th><th class="px-3 py-2 text-right">Rate</th><th class="px-3 py-2 text-right">Tax</th><th class="px-3 py-2 text-right">Amount</th>
    </tr></thead><tbody class="divide-y">`;
  (inv.items || []).forEach((item, i) => {
    const taxLabel = item.taxType === 'NONE' ? '—'
      : item.taxType === 'IGST' ? 'IGST'
      : item.taxType === 'CGST_SGST' ? 'GST'
      : (item.taxType === 'VAT' || item.taxType === 'TAX') ? getTaxConfig().singleLabel
      : getTerm('tax');
    html += `<tr><td class="px-3 py-2 text-slate-400">${i + 1}</td><td class="px-3 py-2 font-medium">${item.desc}</td><td class="px-3 py-2 text-center text-slate-500">${item.hsn || '—'}</td><td class="px-3 py-2 text-right">${item.qty}</td><td class="px-3 py-2 text-center">${item.unit}</td><td class="px-3 py-2 text-right">${fmt(item.rate)}</td><td class="px-3 py-2 text-right text-slate-500">${item.taxPct || 0}% ${taxLabel}</td><td class="px-3 py-2 text-right font-bold">${fmt(item.amount)}</td></tr>`;
  });
  html += `</tbody></table></div>`;
  // ─── Financial Summary ───
  html += `<div class="bg-blue-50 rounded-xl border border-blue-200 p-4">
    <h4 class="font-bold text-sm text-blue-900 mb-2">Financial Summary</h4>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
      <div class="flex justify-between"><span class="text-slate-500">Gross Total</span><span class="font-bold">${fmt(inv.grossTotal)}</span></div>
      <div class="flex justify-between"><span class="text-slate-500">Discount</span><span class="font-bold text-red-500">-${fmt(inv.totalDiscount)}</span></div>
      <div class="flex justify-between"><span class="text-slate-500">Taxable</span><span class="font-bold">${fmt(inv.taxableAmount)}</span></div>
      <div class="flex justify-between"><span class="text-slate-500">Tax</span><span class="font-bold">${fmt(inv.gstAmount)}</span></div>
      ${inv.tcsAmount ? `<div class="flex justify-between"><span class="text-slate-500">TCS</span><span class="font-bold">${fmt(inv.tcsAmount)}</span></div>` : ''}
      ${inv.roundAmt ? `<div class="flex justify-between"><span class="text-slate-500">Round Off</span><span class="font-bold">${inv.roundAmt > 0 ? '+' : ''}${inv.roundAmt.toFixed(2)}</span></div>` : ''}
    </div>
  </div>`;
  // ─── Linked Project ───
  if (proj) {
    const boqGroup = inv.boqGroupId ? (proj.boqs || []).find(g => g.id === inv.boqGroupId) : null;
    html += `<div class="bg-purple-50 rounded-xl border border-purple-200 p-4">
      <h4 class="font-bold text-sm text-purple-900 mb-2">📁 Linked Project</h4>
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-lg flex items-center justify-center text-white font-bold text-lg" style="background:${proj.color || '#7c3aed'}">${proj.name.charAt(0)}</div>
        <div>
          <p class="font-bold text-purple-900 cursor-pointer hover:underline" onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');openProject('${proj.id}')">${proj.name}</p>
          <p class="text-xs text-purple-500">${proj.clientName || ''} ${proj.code ? '• ' + proj.code : ''}</p>
        </div>
        <button onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');openProject('${proj.id}')" class="ml-auto bg-purple-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-purple-700">Open Project →</button>
      </div>
      ${boqGroup ? `<div class="mt-3 bg-white rounded-lg border p-3">
        <p class="text-xs font-bold text-slate-500 uppercase mb-1">Work Order / BOQ Group</p>
        <p class="font-bold">${boqGroup.name || 'BOQ'} ${boqGroup.woNumber ? '• WO: ' + boqGroup.woNumber : ''}</p>
        <p class="text-xs text-slate-500">${boqGroup.woDate ? 'Date: ' + boqGroup.woDate : ''} ${boqGroup.poValue ? '• PO Value: ' + fmt(boqGroup.poValue) : ''}</p>
      </div>` : ''}
    </div>`;
  }
  // ─── Linked Abstracts & Measurement Sheets ───
  // Collect from multiple sources: saved linkedAbstractIds, abstracts that reference this invoice, and old invoice system
  const linkedAbsSet = new Set(inv.linkedAbstractIds || []);
  // Also find abstracts that have linkedInvoiceId pointing to this invoice
  (state.abstracts || []).forEach(a => {
    if (a.linkedInvoiceId === inv.id) linkedAbsSet.add(a.id);
  });
  // Also check old invoice system (abstractIds field)
  if (inv.abstractIds) inv.abstractIds.forEach(aId => linkedAbsSet.add(aId));
  // Also find sheets linked to this project that are billed
  const linkedAbsIds = [...linkedAbsSet];
  // If no abstracts found but project exists, try to find all invoiced abstracts for this project
  if (!linkedAbsIds.length && inv.projectId) {
    (state.abstracts || []).forEach(a => {
      if (a.projectId === inv.projectId && a.status === 'invoiced') linkedAbsSet.add(a.id);
    });
    linkedAbsIds.length = 0;
    linkedAbsSet.forEach(id => linkedAbsIds.push(id));
  }
  if (linkedAbsIds.length > 0) {
    html += `<div class="bg-orange-50 rounded-xl border border-orange-200 p-4">
      <h4 class="font-bold text-sm text-orange-900 mb-3">📋 Linked Abstracts & Measurement Sheets</h4>
      <div class="space-y-2">`;
    linkedAbsIds.forEach(aId => {
      const abs = (state.abstracts || []).find(a => a.id === aId);
      if (!abs) { html += `<div class="bg-white rounded-lg border p-3 text-slate-400 text-sm">Abstract ${aId} — not found</div>`; return; }
      const sheet = abs.sheetId ? state.sheets.find(s => s.id === abs.sheetId) : null;
      html += `<div class="bg-white rounded-lg border p-3">
        <div class="flex items-center gap-3 justify-between">
          <div>
            <p class="font-bold text-orange-800">${abs.abstractNum || abs.id}</p>
            <p class="text-xs text-slate-500">Items: ${(abs.items || []).length} • Total: ${fmt(abs.totalAmount)}</p>
          </div>
          <div class="flex gap-1.5 flex-wrap">
            <button onclick="exportAbstractPDF('${abs.id}')" class="bg-slate-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-slate-600" title="Download Abstract PDF">📄 PDF</button>
            <button onclick="exportDetailedAbstractPDF('${abs.id}')" class="bg-slate-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-slate-500" title="Detailed Abstract PDF">📋 Detailed</button>
            <button onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');_navigateToAbstract('${abs.id}')" class="bg-orange-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-orange-700">Open →</button>
          </div>
        </div>`;
      if (sheet) {
        html += `<div class="mt-2 bg-slate-50 rounded-lg border p-2.5">
          <div class="flex items-center justify-between">
            <div>
              <p class="text-xs font-bold text-slate-500 uppercase">Source Measurement Sheet</p>
              <p class="font-bold text-sm text-blue-800">${sheet.sheetNum || sheet.id}</p>
              <p class="text-[10px] text-slate-400">${sheet.area || '—'} • ${sheet.date || '—'}</p>
            </div>
            <div class="flex gap-1.5 flex-wrap">
              <button onclick="openMeasExport('pdf','${sheet.id}')" class="bg-slate-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-slate-600" title="Export to PDF">📄 PDF</button>
              <button onclick="openMeasExport('excel','${sheet.id}')" class="bg-green-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-green-600" title="Export to Excel">📊 Excel</button>
              <button onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');_navigateToSheet('${sheet.id}')" class="bg-blue-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-blue-700">Open →</button>
            </div>
          </div>
        </div>`;
      }
      html += `</div>`;
    });
    html += `</div></div>`;
  }
  // ─── Standalone Measurement Sheets (from project, not linked via abstracts) ───
  if (inv.projectId && linkedAbsIds.length === 0) {
    const projSheets = (state.sheets || []).filter(s => s.projectId === inv.projectId);
    if (projSheets.length > 0) {
      html += `<div class="bg-blue-50 rounded-xl border border-blue-200 p-4">
        <h4 class="font-bold text-sm text-blue-900 mb-3">📐 Project Measurement Sheets</h4>
        <div class="space-y-2">`;
      projSheets.forEach(sheet => {
        html += `<div class="bg-white rounded-lg border p-3 flex items-center justify-between">
          <div>
            <p class="font-bold text-blue-800">${sheet.sheetNum || sheet.id}</p>
            <p class="text-[10px] text-slate-400">${sheet.area || '—'} • ${sheet.date || '—'}</p>
          </div>
          <div class="flex gap-1.5 flex-wrap">
            <button onclick="openMeasExport('pdf','${sheet.id}')" class="bg-slate-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-slate-600" title="Export to PDF">📄 PDF</button>
            <button onclick="openMeasExport('excel','${sheet.id}')" class="bg-green-700 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-green-600" title="Export to Excel">📊 Excel</button>
            <button onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');_navigateToSheet('${sheet.id}')" class="bg-blue-600 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:bg-blue-700">Open →</button>
          </div>
        </div>`;
      });
      html += `</div></div>`;
    }
  }
  // ─── Notes & Delivery ───
  if (inv.notes || inv.delivery || inv.terms) {
    html += `<div class="bg-slate-50 rounded-xl border p-4">
      <h4 class="font-bold text-sm text-slate-700 mb-2">Notes</h4>
      ${inv.terms ? `<p class="text-sm text-slate-600 mb-1"><b>Terms:</b> ${inv.terms}</p>` : ''}
      ${inv.delivery ? `<p class="text-sm text-slate-600 mb-1"><b>Delivery:</b> ${inv.delivery}</p>` : ''}
      ${inv.notes ? `<p class="text-sm text-slate-600">${inv.notes}</p>` : ''}
    </div>`;
  }
  // ─── Action Buttons ───
  html += `<div class="flex gap-3 pt-2 pb-2">
    <button onclick="document.getElementById('saleInvoiceDetailModal').classList.add('hide');openSaleInvoiceForm('${inv.id}')" class="flex-1 bg-emerald-700 text-white py-2.5 rounded-lg font-bold text-sm hover:bg-emerald-600">✏️ Edit / Reopen</button>
    <button onclick="exportSaleInvoicePDF('${inv.id}')" class="flex-1 bg-slate-800 text-white py-2.5 rounded-lg font-bold text-sm hover:bg-slate-700">📄 Download PDF</button>
    <button onclick="printSaleInvoice('${inv.id}')" class="flex-1 bg-blue-700 text-white py-2.5 rounded-lg font-bold text-sm hover:bg-blue-600">🖨️ Print</button>
    <button onclick="shareSaleInvoice('${inv.id}')" class="flex-1 bg-purple-700 text-white py-2.5 rounded-lg font-bold text-sm hover:bg-purple-600">📤 Share</button>
  </div>`;

  document.getElementById('siDetailContent').innerHTML = html;
  // Move modal to body to escape any parent transforms
  if (modal.parentElement !== document.body) document.body.appendChild(modal);
  modal.classList.remove('hide');
}

// ── Navigate to Abstract ──
export function _navigateToAbstract(absId) {
  const abs = (state.abstracts || []).find(a => a.id === absId);
  if (!abs) { showToast('Abstract not found', 'error'); return; }
  const reveal = () => {
    window.switchView('abstractsView');
    renderAbstractsList();
    let tries = 0;
    const focusCard = () => {
      const el = document.getElementById('abscard_' + absId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.transition = 'box-shadow .3s, background-color .3s';
        el.style.boxShadow = '0 0 0 3px #f59e0b';
        el.style.backgroundColor = '#fffbeb';
        setTimeout(() => { el.style.boxShadow = ''; el.style.backgroundColor = ''; }, 2400);
      } else if (tries++ < 12) { setTimeout(focusCard, 120); }
    };
    setTimeout(focusCard, 150);
  };
  // Open the project that contains this abstract, then reveal the exact card
  if (abs.projectId && state.currentProjectId !== abs.projectId) {
    openProject(abs.projectId);
    setTimeout(reveal, 260);
  } else {
    reveal();
  }
}

// ── Navigate to Measurement Sheet ──
export function _navigateToSheet(sheetId) {
  const sheet = state.sheets.find(s => s.id === sheetId);
  if (!sheet) { showToast('Sheet not found', 'error'); return; }
  if (sheet.projectId) {
    openProject(sheet.projectId);
    setTimeout(() => { window.switchView('measurementView'); loadSheet(sheetId); }, 200);
  } else {
    window.switchView('measurementView');
    loadSheet(sheetId);
  }
}

// ── Export Sale Invoice as PDF ──
// Sale invoice & sales-ledger exporters moved to ./saleExports.js


// ══════════════════════════════════
// PROFORMA INVOICE
// ══════════════════════════════════

// One-time data repair. Earlier builds saved project-based sale invoices against
// a synthetic "proj_client_<projId>" id, orphaning them from the real client's
// ledger (they vanished from the party/client view even though the sale existed).
// Re-point those to the project's real clientId, and refresh the denormalized
// clientName on every sale invoice so a renamed client reads correctly wherever
// clientName is shown. Idempotent — safe to run on every boot. Returns true if
// anything changed (so the caller can persist).
export function relinkOrphanedSaleClients() {
  let changed = false;
  (state.saleInvoices || []).forEach(inv => {
    if (typeof inv.clientId === 'string' && inv.clientId.startsWith('proj_client_')) {
      const projId = inv.clientId.slice('proj_client_'.length);
      const proj = (state.projects || []).find(p => p.id === projId);
      const real = proj && proj.clientId ? (state.clients || []).find(c => c.id === proj.clientId) : null;
      if (real) {
        inv.clientId = real.id;
        if (inv.clientName !== real.name) inv.clientName = real.name;
        changed = true;
        return;
      }
    }
    // Rename catch-up: keep the stored clientName in step with the live client.
    const c = (state.clients || []).find(c => c.id === inv.clientId);
    if (c && inv.clientName !== c.name) { inv.clientName = c.name; changed = true; }
  });
  return changed;
}
window.relinkOrphanedSaleClients = relinkOrphanedSaleClients;
