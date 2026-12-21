/**
 * procurement.js — Purchasing: Material Request → RFQ → Vendor quotes → Comparative Statement →
 * Vendor selection (with justification) → Purchase approval → Purchase Orders.
 *
 *   Requests   a site engineer raises a Material Request (MR) for a project: items, quantities,
 *              required-by date, priority. Buyers turn open MR items into an RFQ, or reject.
 *   RFQs       invited suppliers get the RFQ as a PDF / WhatsApp message; their rates are entered
 *              per item (GST %, freight, delivery days, payment terms). The comparative statement
 *              ranks every item (L1, L2 …) and each supplier's total; the buyer picks a supplier per
 *              item (L1 by default — anything else needs a written reason) and sends it for approval.
 *   Approvals  the owner / admin / anyone given "Approve purchases" approves or rejects with a note.
 *              Once approved, one Purchase Order per chosen supplier is created in Purchase Orders
 *              (same records, PDF and goods-receipt tracking as before), linked back to the RFQ / MR.
 *
 * Who: anyone with Purchasing raises MRs; RFQs / quotes / selection need Purchase Orders access;
 * approval needs the 'procurementApproveAction' permission (Owner / Admin / CEO always).
 * Data (synced like every collection): materialRequests, rfqs. Rules: procurementCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, getPdfCurrency } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';
import {
  PRIORITIES, MR_STATUS, RFQ_STATUS, DEFAULT_GST, nextNo, quoteLine, hasQuote, vendorTotal, compare, defaultAward,
  nonL1Items, awardSummary, approvalBlockers, lastPurchaseRate, buildPOs, pendingMrItems, rfqItemsFromMrs, rfqQuoteStatus,
  daysLeft, wa,
} from './procurementCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (iso, n) => new Date(new Date(iso + 'T12:00:00').getTime() + n * 864e5).toISOString().slice(0, 10);
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const arr = k => (state[k] || (state[k] = []));
const money = v => '₹' + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const qtyS = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '—';
const vendor = id => (state.vendors || []).find(v => v.id === id) || null;
const vName = id => vendor(id)?.name || 'Supplier';
const mat = id => (state.rawMaterials || []).find(m => m.id === id) || null;
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const myId = () => { try { const u = getCurrentUser(); return u?.id || u?.supabaseId || ''; } catch { return ''; } };
const mrById = id => arr('materialRequests').find(x => x.id === id);
const rfqById = id => arr('rfqs').find(x => x.id === id);
const canBuy = () => { try { return isCurrentUserAdmin() || hasAccess('purchaseOrderView'); } catch { return false; } };
const canApprove = () => { try { return isCurrentUserAdmin() || hasAccess('procurementApproveAction'); } catch { return false; } };
const MR_CLS = { submitted: '', rfq: 'ok', ordered: 'done', closed: 'done', rejected: 'bad', cancelled: 'bad' };
const RFQ_CLS = { sent: '', quoted: 'ok', pending_approval: 'bad', approved: 'ok', rejected: 'bad', ordered: 'done', cancelled: 'bad' };

let _tab = 'requests', _mrId = null, _rfqId = null, _scope = '', _filter = 'open';
const _inScope = x => !_scope || x.projectId === _scope;
const mrs = () => arr('materialRequests').filter(_inScope).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.mrNo).localeCompare(String(a.mrNo)));
const rfqs = () => arr('rfqs').filter(_inScope).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.rfqNo).localeCompare(String(a.rfqNo)));
const openMr = m => ['submitted', 'rfq'].includes(m.status);
const openRfq = r => !['ordered', 'cancelled'].includes(r.status);
/** Materials budget left for the project, compared with this purchase (Budget & Cost → MAT code). */
function _budgetCheck(projectId, amount) {
  let row = null;
  try { row = window.costData?.(projectId)?.report?.rows?.find(x => x.code === 'MAT'); } catch { row = null; }
  if (!row) return '';
  if (!(row.budget > 0)) return `<p class="sp-note pr-late">💰 No approved materials budget for this project yet. Set it in Budget &amp; Cost so purchases can be checked against it.</p>`;
  const left = row.budget - row.actual - row.committed, after = left - (Number(amount) || 0);
  const pct = Math.round((row.actual + row.committed + (Number(amount) || 0)) / row.budget * 100);
  return `<div class="pr-budget ${after < 0 ? 'over' : pct >= 90 ? 'risk' : ''}"><b>💰 Materials budget</b>
    <span>Budget ${money(row.budget)} · spent ${money(row.actual)} · on open POs ${money(row.committed)}</span>
    <span>Left now <b>${money(left)}</b> → after this purchase <b class="${after < 0 ? 'pr-late' : ''}">${money(after)}</b> (${pct}% used)</span>
    ${after < 0 ? '<span class="pr-late">⚠ This purchase takes materials over budget.</span>' : ''}</div>`;
}
const pendingApproval = () => rfqs().filter(r => r.status === 'pending_approval');

function _root() { return document.getElementById('procRoot'); }
function _re() { const r = _root(); if (r && !document.getElementById('procurementView')?.classList.contains('hide')) renderProcurement(); }
window._prRefresh = _re;

/** Open Purchasing. scope = a project id (from Project Home) or '' (Business → all projects). */
window._prOpen = function (scope = '', tab = 'requests') {
  _scope = scope || ''; _tab = tab; _mrId = null; _rfqId = null;
  window.switchView?.('procurementView');
};
/** Back inside Purchasing: a request / RFQ → its list. true = handled. */
window._prBack = function () {
  if (window.__currentViewId !== 'procurementView') return false;
  if (_mrId || _rfqId) { _mrId = null; _rfqId = null; _re(); return true; }
  return false;
};
window._pqTab = t => { _tab = t; _mrId = null; _rfqId = null; _re(); };
window._prFilter = f => { _filter = f; _re(); };
window._prOpenMr = id => { _mrId = id; _rfqId = null; _re(); window.scrollTo?.(0, 0); };
window._prOpenRfq = id => { _rfqId = id; _mrId = null; _re(); window.scrollTo?.(0, 0); };

export function renderProcurement() {
  const root = _root(); if (!root) return;
  if (_mrId && !mrById(_mrId)) _mrId = null;
  if (_rfqId && !rfqById(_rfqId)) _rfqId = null;
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._pqTab('${k}')">${label}${n ? `<span>${n}</span>` : ''}</button>`;
  const body = _mrId ? _mrView(mrById(_mrId)) : _rfqId ? _rfqView(rfqById(_rfqId)) : _tab === 'rfqs' ? _rfqList() : _tab === 'approvals' ? _approvalList() : _mrList();
  root.innerHTML = `<div class="sp pr">
    <div class="sp-tabs" role="tablist">${tab('requests', 'Requests', mrs().filter(m => m.status === 'submitted').length)}${canBuy() ? tab('rfqs', 'RFQs', rfqs().filter(r => ['sent', 'quoted'].includes(r.status)).length) : ''}${canApprove() ? tab('approvals', 'Approvals', pendingApproval().length + arr('purchaseOrders').filter(p => p.pendingAmendment).length) : ''}</div>
    ${body}</div>`;
}
window.renderProcurement = renderProcurement;

const _scopeLine = () => _scope ? esc(projName(_scope)) : 'All projects';
const _seg = (cur, opts, fn) => `<div class="pr-seg" role="group">${opts.map(([k, l]) => `<button type="button" class="${cur === k ? 'on' : ''}" onclick="${fn}('${k}')">${l}</button>`).join('')}</div>`;

// ── Material Requests ─────────────────────────────────────────────────────
function _mrCard(m) {
  const left = daysLeft(m.requiredBy, today());
  const due = m.requiredBy ? (openMr(m) && left != null && left < 0 ? `<b class="pr-late">overdue ${-left}d</b>` : `need by ${nice(m.requiredBy)}`) : '';
  return `<button type="button" class="sp-card pr-card" onclick="window._prOpenMr('${m.id}')">
    <div class="sp-card-t"><b>${esc(m.mrNo)} · ${esc((m.items || []).map(i => i.name).slice(0, 3).join(', '))}${(m.items || []).length > 3 ? ' …' : ''}</b>
      <span class="sp-badge ${MR_CLS[m.status] || ''}">${esc(MR_STATUS[m.status] || m.status)}</span>
      <small>${_scope ? '' : esc(projName(m.projectId)) + ' · '}${nice(m.date)} · ${(m.items || []).length} item${(m.items || []).length === 1 ? '' : 's'}${due ? ' · ' + due : ''}</small>
      <small>${m.priority === 'Urgent' ? '<b class="pr-late">Urgent</b> · ' : ''}by ${esc(m.requestedBy || '—')}${m.purpose ? ' · ' + esc(m.purpose) : ''}</small></div></button>`;
}
function _mrList() {
  const all = mrs(), list = _filter === 'open' ? all.filter(openMr) : all;
  return `<header class="sp-head"><div><h2>Material Requests</h2><small>${_scopeLine()}</small></div>
      <button type="button" class="sp-btn" onclick="window._prMrForm()">+ New request</button></header>
    ${_seg(_filter, [['open', `Open (${all.filter(openMr).length})`], ['all', `All (${all.length})`]], 'window._prFilter')}
    ${list.length ? `<div class="sp-list">${list.map(_mrCard).join('')}</div>`
      : `<div class="sp-empty"><b>${all.length ? 'No open requests' : 'No material requests yet'}</b><span>Site teams ask for materials here. Buyers turn requests into RFQs, compare quotes and raise POs after approval.</span></div>`}`;
}

function _mrRow(it = {}) {
  const id = it.id || uid('mri');
  return `<div class="pr-irow" data-id="${id}">
    <label class="sp-f pr-iname">Material<input list="prMats" value="${esc(it.name || '')}" placeholder="Type or pick" oninput="window._prMatPick(this)" enterkeyhint="next"></label>
    <label class="sp-f">Qty<input type="number" inputmode="decimal" min="0" step="any" class="pr-q" value="${esc(it.qty ?? '')}" enterkeyhint="next"></label>
    <label class="sp-f">Unit<input class="pr-u" value="${esc(it.unit || '')}" placeholder="Bag, Kg…" enterkeyhint="next"></label>
    <label class="sp-f pr-irem">Remarks<input class="pr-r" value="${esc(it.remarks || '')}" placeholder="Brand, size, grade…" enterkeyhint="done"></label>
    <button type="button" class="sp-x" aria-label="Remove item" onclick="this.closest('.pr-irow').remove()">✕</button></div>`;
}
let _mrPre = null;   // prefill from Planning look-ahead: { projectId, requiredBy, purpose, items, planActIds }
window._prMrForm = function (id, pre) {
  _mrPre = !id && pre ? pre : null;
  const m = id ? mrById(id) : (pre ? { ...pre, id: '' } : null);
  const pid = m?.projectId || _scope || state.currentProjectId || '';
  const projects = (state.projects || []).filter(p => !p.deleted);
  openFormModal(m?.id ? `Edit ${esc(m.mrNo)}` : 'New material request', `<div class="sp-form" id="prMrForm" data-id="${m?.id || ''}">
    <label class="sp-f">Project<select id="prMrProj">${projects.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f">Required by<input id="prMrBy" type="date" value="${esc(m?.requiredBy || addDays(today(), 3))}"></label>
      <label class="sp-f">Priority<select id="prMrPri">${PRIORITIES.map(p => `<option ${p === (m?.priority || 'Normal') ? 'selected' : ''}>${p}</option>`).join('')}</select></label></div>
    <label class="sp-f">Purpose / where it's needed<input id="prMrPurpose" value="${esc(m?.purpose || '')}" placeholder="e.g. 3rd floor slab, Block B"></label>
    <fieldset class="sp-rows"><legend>Items</legend><div id="prMrRows">${(m?.items?.length ? m.items : [{}, {}]).map(_mrRow).join('')}</div>
      <button type="button" class="sp-btn ghost sm" onclick="document.getElementById('prMrRows').insertAdjacentHTML('beforeend', window._prMrRowHtml())">+ Add item</button></fieldset>
    <datalist id="prMats">${(state.rawMaterials || []).map(x => `<option value="${esc(x.name)}">${esc(x.unit || '')}</option>`).join('')}</datalist></div>`,
    { grid: 1, width: 620, onSave: 'window._prMrSave()', saveLabel: m?.id ? 'Save' : 'Submit request' });
};
window._prMrRowHtml = () => _mrRow();
window._prMatPick = function (inp) {
  const m = (state.rawMaterials || []).find(x => x.name.toLowerCase() === inp.value.trim().toLowerCase());
  const u = inp.closest('.pr-irow')?.querySelector('.pr-u');
  if (m && u && !u.value) u.value = m.unit || '';
};
window._prMrSave = function () {
  const form = document.getElementById('prMrForm'); if (!form) return;
  const items = [];
  for (const row of form.querySelectorAll('.pr-irow')) {
    const name = row.querySelector('.pr-iname input').value.trim(), qty = N(row.querySelector('.pr-q').value);
    let unit = row.querySelector('.pr-u').value.trim();
    if (!name && !qty) continue;
    if (!name) return showToast('Enter the material name', 'warning');
    if (!(qty > 0)) return showToast(`Enter the quantity for ${name}`, 'warning');
    const m = (state.rawMaterials || []).find(x => x.name.toLowerCase() === name.toLowerCase());
    if (m && !unit) unit = m.unit || '';
    if (!unit) return showToast(`Enter the unit for ${name}`, 'warning');
    items.push({ id: row.dataset.id, matId: m?.id || '', name: m?.name || name, unit, qty, remarks: row.querySelector('.pr-r').value.trim() });
  }
  if (!items.length) return showToast('Add at least one item', 'warning');
  const projectId = document.getElementById('prMrProj')?.value || '';
  if (!projectId) return showToast('Pick the project', 'warning');
  const fields = { projectId, requiredBy: document.getElementById('prMrBy').value, priority: document.getElementById('prMrPri').value, purpose: document.getElementById('prMrPurpose').value.trim(), items };
  const id = form.dataset.id;
  let m = id ? mrById(id) : null;
  if (m) Object.assign(m, fields, { updatedAt: new Date().toISOString() });
  else {
    m = window.stampCreate({ id: uid('mr'), mrNo: nextNo(arr('materialRequests'), 'mrNo', 'MR-'), date: today(), requestedBy: who(), requestedById: myId(), status: 'submitted', rfqIds: [], ...fields,
      ...(_mrPre?.planActIds?.length ? { planActIds: _mrPre.planActIds, source: 'planning' } : {}) });
    if (_mrPre?.planActIds?.length) setTimeout(() => window.refreshCurrentView?.(), 0);
    _mrPre = null;
    arr('materialRequests').push(m);
    try { window.notifyOwners?.({ type: 'purchase', title: `Material request ${m.mrNo}`, body: `${projName(projectId)} · ${items.length} item(s) · need by ${nice(fields.requiredBy)}${fields.priority === 'Urgent' ? ' · URGENT' : ''}`, data: { view: 'procurementView' } }); } catch {}
  }
  saveAllData(); closeFormModal();
  showToast(id ? 'Request updated' : `${m.mrNo} submitted`, 'success');
  _mrId = m.id; _re();
};

function _mrView(m) {
  const rf = (m.rfqIds || []).map(rfqById).filter(Boolean);
  const pend = new Set(pendingMrItems(m, arr('rfqs')).map(i => i.id));
  const mine = m.requestedById && m.requestedById === myId();
  const btn = [];
  if (canBuy() && openMr(m) && pend.size) btn.push(`<button type="button" class="sp-btn" onclick="window._prRfqForm('${m.id}')">Create RFQ</button>`);
  if ((mine || canBuy()) && m.status === 'submitted' && !rf.length) btn.push(`<button type="button" class="sp-btn ghost" onclick="window._prMrForm('${m.id}')">Edit</button>`);
  if (canBuy() && m.status === 'submitted') btn.push(`<button type="button" class="sp-btn ghost danger" onclick="window._prMrReject('${m.id}')">Reject</button>`);
  if ((mine || canBuy()) && m.status === 'submitted' && !rf.length) btn.push(`<button type="button" class="sp-btn ghost danger" onclick="window._prMrCancel('${m.id}')">Cancel request</button>`);
  if (canBuy() && ['rfq', 'ordered'].includes(m.status)) btn.push(`<button type="button" class="sp-btn ghost" onclick="window._prMrClose('${m.id}')">Mark closed</button>`);
  return `<header class="sp-head"><div><h2>${esc(m.mrNo)}</h2><small>${esc(projName(m.projectId))} · raised ${nice(m.date)} by ${esc(m.requestedBy || '—')}</small></div>
      <span class="sp-badge ${MR_CLS[m.status] || ''}">${esc(MR_STATUS[m.status] || m.status)}</span></header>
    <section class="sp-card pr-sec"><dl class="pr-dl">
      <dt>Required by</dt><dd>${nice(m.requiredBy)}</dd><dt>Priority</dt><dd>${m.priority === 'Urgent' ? '<b class="pr-late">Urgent</b>' : esc(m.priority || 'Normal')}</dd>
      ${m.purpose ? `<dt>Purpose</dt><dd>${esc(m.purpose)}</dd>` : ''}${m.rejectNote ? `<dt>Rejected</dt><dd>${esc(m.rejectNote)}</dd>` : ''}</dl></section>
    <section class="sp-card pr-sec"><h3>Items</h3>${(m.items || []).map(i => `<div class="pr-line"><div><b>${esc(i.name)}</b>${i.remarks ? `<small>${esc(i.remarks)}</small>` : ''}</div>
      <span>${qtyS(i.qty)} ${esc(i.unit)}</span><span class="sp-chip ${pend.has(i.id) ? 'warn' : ''}">${pend.has(i.id) ? 'Not on RFQ' : 'On RFQ'}</span></div>`).join('')}</section>
    ${rf.length ? `<section class="sp-card pr-sec"><h3>RFQs</h3>${rf.map(r => `<button type="button" class="pr-link" onclick="window._prOpenRfq('${r.id}')"><b>${esc(r.rfqNo)}</b><span class="sp-badge ${RFQ_CLS[r.status] || ''}">${esc(RFQ_STATUS[r.status] || r.status)}</span></button>`).join('')}</section>` : ''}
    ${btn.length ? `<div class="pr-actions">${btn.join('')}</div>` : ''}`;
}
window._prMrReject = function (id) {
  const m = mrById(id); if (!m) return;
  const note = prompt(`Reject ${m.mrNo}? Give a reason for ${m.requestedBy || 'the requester'}:`);
  if (note == null) return;
  if (!note.trim()) return showToast('A reason is needed to reject', 'warning');
  Object.assign(m, { status: 'rejected', rejectNote: note.trim(), rejectedBy: who(), rejectedAt: new Date().toISOString() });
  saveAllData(); _re(); showToast(`${m.mrNo} rejected`, 'info');
};
window._prMrCancel = function (id) {
  const m = mrById(id); if (!m || !confirm(`Cancel ${m.mrNo}?`)) return;
  m.status = 'cancelled'; saveAllData(); _re();
};
window._prMrClose = function (id) {
  const m = mrById(id); if (!m || !confirm(`Mark ${m.mrNo} closed? Items not yet ordered won't be bought.`)) return;
  m.status = 'closed'; saveAllData(); _re();
};

// ── RFQs ──────────────────────────────────────────────────────────────────
function _rfqCard(r) {
  const s = (r.vendorIds || []).length, q = (r.vendorIds || []).filter(v => hasQuote(r, v)).length;
  const left = daysLeft(r.dueDate, today());
  const sum = ['pending_approval', 'approved', 'ordered'].includes(r.status) ? ' · ' + money(awardSummary(r).total) : '';
  return `<button type="button" class="sp-card pr-card" onclick="window._prOpenRfq('${r.id}')">
    <div class="sp-card-t"><b>${esc(r.rfqNo)} · ${esc((r.items || []).map(i => i.name).slice(0, 3).join(', '))}${(r.items || []).length > 3 ? ' …' : ''}</b>
      <span class="sp-badge ${RFQ_CLS[r.status] || ''}">${esc(RFQ_STATUS[r.status] || r.status)}</span>
      <small>${_scope ? '' : esc(projName(r.projectId)) + ' · '}${nice(r.date)} · ${q}/${s} quotes in${['sent', 'quoted'].includes(r.status) && r.dueDate ? ' · ' + (left < 0 ? `<b class="pr-late">due ${nice(r.dueDate)}</b>` : `due ${nice(r.dueDate)}`) : ''}${sum}</small></div></button>`;
}
function _rfqList() {
  const all = rfqs(), list = _filter === 'open' ? all.filter(openRfq) : all;
  const ready = mrs().filter(m => openMr(m) && pendingMrItems(m, arr('rfqs')).length);
  return `<header class="sp-head"><div><h2>Requests for Quotation</h2><small>${_scopeLine()}</small></div>
      ${ready.length ? `<button type="button" class="sp-btn" onclick="window._prRfqForm()">+ New RFQ</button>` : ''}</header>
    ${ready.length ? `<p class="sp-note">${ready.length} material request${ready.length === 1 ? ' has' : 's have'} items waiting for an RFQ.</p>` : ''}
    ${_seg(_filter, [['open', `Open (${all.filter(openRfq).length})`], ['all', `All (${all.length})`]], 'window._prFilter')}
    ${list.length ? `<div class="sp-list">${list.map(_rfqCard).join('')}</div>`
      : `<div class="sp-empty"><b>No RFQs ${all.length ? 'open' : 'yet'}</b><span>Open a material request and tap Create RFQ to ask suppliers for rates.</span></div>`}`;
}
function _approvalList() {
  const list = pendingApproval();
  const amends = arr('purchaseOrders').filter(p => p.pendingAmendment && (!_scope || p.projectId === _scope || !p.projectId));
  return `<header class="sp-head"><div><h2>Purchase approvals</h2><small>${_scopeLine()}</small></div></header>
    ${list.length ? `<div class="sp-list">${list.map(r => {
      const s = awardSummary(r), n = nonL1Items(r).length;
      return `<button type="button" class="sp-card pr-card" onclick="window._prOpenRfq('${r.id}')"><div class="sp-card-t"><b>${esc(r.rfqNo)} · ${money(s.total)}</b>
        <span class="sp-badge bad">Pending approval</span>
        <small>${esc(projName(r.projectId))} · ${s.vendors.map(v => esc(vName(v.vendorId))).join(', ')} · sent by ${esc(r.submittedBy || '—')}</small>
        ${n ? `<small><b class="pr-late">${n} item${n === 1 ? '' : 's'} not to the lowest supplier</b></small>` : ''}</div></button>`;
    }).join('')}</div>` : ''}
    ${amends.length ? `<h3 class="pr-sec">PO amendments</h3><div class="sp-list">${amends.map(p => `<button type="button" class="sp-card pr-card" onclick="window._pcManage('${p.id}')"><div class="sp-card-t"><b>${esc(p.poNo || 'PO')} · ${money(p.totalAmount)} → ${money(p.pendingAmendment.totalAmount)}</b>
        <span class="sp-badge bad">Amendment</span><small>${esc(vName(p.vendorId))} · by ${esc(p.pendingAmendment.by || '—')} · ${esc(p.pendingAmendment.reason || '')}</small></div></button>`).join('')}</div>` : ''}
    ${!list.length && !amends.length ? '<div class="sp-empty"><b>Nothing waiting for approval</b><span>RFQs and PO amendments sent for approval show up here.</span></div>' : ''}`;
}

/** New RFQ from open material requests of one project (preselects `mrId`). */
window._prRfqForm = function (mrId) {
  const first = mrId ? mrById(mrId) : null;
  const pid = first?.projectId || _scope || '';
  const candidates = arr('materialRequests').filter(m => openMr(m) && (!pid || m.projectId === pid) && pendingMrItems(m, arr('rfqs')).length);
  if (!candidates.length) return showToast('No request has items waiting for an RFQ', 'info');
  const usePid = pid || candidates[0].projectId;
  const list = candidates.filter(m => m.projectId === usePid);
  const matIds = new Set(list.flatMap(m => (m.items || []).map(i => i.matId)).filter(Boolean));
  const vendors = [...(state.vendors || [])].map(v => ({ v, onFile: (state.rawMaterials || []).some(m => matIds.has(m.id) && (m.supplierRates || []).some(s => s.vendorId === v.id)) }))
    .sort((a, b) => (b.onFile - a.onFile) || String(a.v.name).localeCompare(String(b.v.name)));
  if (!vendors.length) return showToast('Add suppliers in Parties first', 'warning');
  const p = (state.projects || []).find(x => x.id === usePid) || {};
  openFormModal('New RFQ', `<div class="sp-form" id="prRfqForm" data-pid="${esc(usePid)}">
    <p class="sp-note">${esc(p.name || '')}${pid ? '' : ' — RFQs are per project; other projects\' requests are left for their own RFQ.'}</p>
    <fieldset class="sp-rows"><legend>Material requests to include</legend>
      ${list.map(m => `<label class="pr-pick"><input type="checkbox" name="prM" value="${m.id}" ${!mrId || m.id === mrId ? 'checked' : ''}><span><b>${esc(m.mrNo)}</b> · ${pendingMrItems(m, arr('rfqs')).map(i => `${esc(i.name)} ${qtyS(i.qty)} ${esc(i.unit)}`).join(', ')}</span></label>`).join('')}</fieldset>
    <fieldset class="sp-rows"><legend>Suppliers to ask</legend>
      ${vendors.map(({ v, onFile }) => `<label class="pr-pick"><input type="checkbox" name="prV" value="${v.id}" ${onFile ? 'checked' : ''}><span>${esc(v.name)}${onFile ? ' <small class="pr-ok">rate on file</small>' : ''}${v.contact ? ` <small>${esc(v.contact)}</small>` : ''}</span></label>`).join('')}</fieldset>
    <div class="sp-2"><label class="sp-f">Quotes due by<input id="prRfqDue" type="date" value="${addDays(today(), 2)}"></label>
      <label class="sp-f">Deliver to<input id="prRfqTo" value="${esc(p.location || p.name || '')}"></label></div>
    <label class="sp-f">Terms / notes for suppliers<textarea id="prRfqTerms" rows="2">Rates to include loading. Mention GST %, freight, delivery days and payment terms.</textarea></label></div>`,
    { grid: 1, width: 620, onSave: 'window._prRfqSave()', saveLabel: 'Create RFQ' });
};
window._prRfqSave = function () {
  const form = document.getElementById('prRfqForm'); if (!form) return;
  const mrIds = [...form.querySelectorAll('input[name="prM"]:checked')].map(x => x.value);
  const vendorIds = [...form.querySelectorAll('input[name="prV"]:checked')].map(x => x.value);
  if (!mrIds.length) return showToast('Tick at least one material request', 'warning');
  if (!vendorIds.length) return showToast('Tick at least one supplier', 'warning');
  const chosen = mrIds.map(mrById).filter(Boolean);
  const items = rfqItemsFromMrs(chosen, arr('rfqs'), () => uid('rqi'));
  if (!items.length) return showToast('These requests are already on RFQs', 'info');
  const r = window.stampCreate({
    id: uid('rfq'), rfqNo: nextNo(arr('rfqs'), 'rfqNo', 'RFQ-'), projectId: form.dataset.pid, date: today(),
    dueDate: document.getElementById('prRfqDue').value, deliveryTo: document.getElementById('prRfqTo').value.trim(),
    terms: document.getElementById('prRfqTerms').value.trim(), mrIds, items, vendorIds, quotes: {}, award: {},
    requiredBy: chosen.map(m => m.requiredBy).filter(Boolean).sort()[0] || '', status: 'sent', createdBy: who(), poIds: [],
  });
  arr('rfqs').push(r);
  chosen.forEach(m => { m.status = 'rfq'; m.rfqIds = [...new Set([...(m.rfqIds || []), r.id])]; });
  saveAllData(); closeFormModal(); showToast(`${r.rfqNo} created — send it to the suppliers`, 'success');
  _rfqId = r.id; _mrId = null; _re();
};

const _editable = r => ['sent', 'quoted', 'rejected'].includes(r.status);

function _rfqView(r) {
  const c = compare(r), award = r.award || {};
  const supRows = (r.vendorIds || []).map(v => {
    const t = vendorTotal(r, v), q = hasQuote(r, v), vd = vendor(v) || {};
    return `<div class="pr-sup"><div><b>${esc(vName(v))}</b><small>${q ? `Quoted ${money(t.total)}${t.missing ? ` · ${t.missing} item${t.missing === 1 ? '' : 's'} not quoted` : ''}` : 'Waiting for quote'}${vd.contact ? ' · ' + esc(vd.contact) : ''}</small></div>
      <div class="pr-sup-a">
        <button type="button" class="sp-btn ghost sm" onclick="window._prRfqPdf('${r.id}','${v}')" title="RFQ PDF for this supplier">📄 RFQ</button>
        ${wa(vd.contact) ? `<a class="sp-btn ghost sm" href="https://wa.me/${wa(vd.contact)}?text=${encodeURIComponent(_waText(r, v))}" target="_blank" rel="noopener">💬 Send</a>` : ''}
        ${canBuy() && _editable(r) ? `<button type="button" class="sp-btn ${q ? 'ghost ' : ''}sm" onclick="window._prQuoteForm('${r.id}','${v}')">${q ? '✎ Quote' : '+ Enter quote'}</button>` : ''}</div></div>`;
  }).join('');
  const quoted = c.vendors.length;
  const lpr = it => it.matId ? lastPurchaseRate(arr('purchaseOrders').filter(p => p.rfqId !== r.id), it.matId, r.date) : null;
  const csItems = c.items.map(row => {
    const it = row.item, lp = lpr(it);
    return `<div class="pr-cs-item"><div class="pr-cs-h"><b>${esc(it.name)}</b><span>${qtyS(it.qty)} ${esc(it.unit)}</span>${lp ? `<small>Last bought ${money(lp.rate)} (${esc(lp.poNo)})</small>` : ''}</div>
      ${row.offers.length ? row.offers.map(o => `<label class="pr-offer${award[it.id] === o.vendorId ? ' on' : ''}">
        <input type="radio" name="prAw_${it.id}" value="${o.vendorId}" ${award[it.id] === o.vendorId ? 'checked' : ''} ${canBuy() && _editable(r) ? '' : 'disabled'} onchange="window._prAward('${r.id}','${it.id}',this.value)">
        <span class="pr-rank${o.rank === 1 ? ' l1' : ''}">L${o.rank}</span>
        <span class="pr-ov">${esc(vName(o.vendorId))}<small>${money(o.rate)} / ${esc(it.unit)} + GST ${o.gstPct}%${lp && o.rate > lp.rate ? ` <b class="pr-late">▲ ${money(o.rate - lp.rate)}</b>` : ''}</small></span>
        <b class="pr-oa">${money(o.total)}</b></label>`).join('') : '<p class="sp-note">No rates yet</p>'}</div>`;
  }).join('');
  const totRows = c.vendors.map(v => `<tr${c.overallL1 === v.vendorId ? ' class="l1"' : ''}><th>${esc(vName(v.vendorId))}${c.overallL1 === v.vendorId ? ' <span class="pr-rank l1">L1</span>' : ''}</th>
    <td>${money(v.subtotal)}</td><td>${money(v.gst)}</td><td>${money(v.freight)}</td><td><b>${money(v.total)}</b></td>
    <td>${N(r.quotes?.[v.vendorId]?.deliveryDays) ? N(r.quotes[v.vendorId].deliveryDays) + ' d' : '—'}</td><td>${esc(r.quotes?.[v.vendorId]?.paymentTerms || '—')}</td><td>${v.missing ? v.missing + ' missing' : 'All'}</td></tr>`).join('');
  const sum = awardSummary(r), off = nonL1Items(r), blockers = approvalBlockers(r);
  const ap = r.approval || {};
  const pos = (r.poIds || []).map(id => arr('purchaseOrders').find(p => p.id === id)).filter(Boolean);
  return `<header class="sp-head"><div><h2>${esc(r.rfqNo)}</h2><small>${esc(projName(r.projectId))} · ${nice(r.date)} · quotes due ${nice(r.dueDate)}${r.mrIds?.length ? ' · from ' + r.mrIds.map(id => esc(mrById(id)?.mrNo || '')).join(', ') : ''}</small></div>
      <span class="sp-badge ${RFQ_CLS[r.status] || ''}">${esc(RFQ_STATUS[r.status] || r.status)}</span></header>
    <section class="sp-card pr-sec"><h3>Items</h3>${(r.items || []).map(i => `<div class="pr-line"><div><b>${esc(i.name)}</b></div><span>${qtyS(i.qty)} ${esc(i.unit)}</span></div>`).join('')}
      ${r.deliveryTo ? `<p class="sp-note">Deliver to: ${esc(r.deliveryTo)}</p>` : ''}</section>
    <section class="sp-card pr-sec"><h3>Suppliers</h3>${supRows}
      ${canBuy() && _editable(r) ? `<button type="button" class="sp-btn ghost sm" onclick="window._prAddVendor('${r.id}')">+ Add supplier</button>` : ''}</section>
    ${quoted ? `<section class="sp-card pr-sec"><div class="pr-sec-h"><h3>Comparative statement</h3>
        <div class="pr-sup-a">${canBuy() && _editable(r) ? `<button type="button" class="sp-btn ghost sm" onclick="window._prAwardL1('${r.id}')">Pick L1 for all</button>` : ''}<button type="button" class="sp-btn ghost sm" onclick="window._prCsPdf('${r.id}')">📄 CS PDF</button></div></div>
      <div class="pr-tot-w"><table class="pr-tot"><thead><tr><th>Supplier</th><th>Basic</th><th>GST</th><th>Freight</th><th>Total</th><th>Delivery</th><th>Payment</th><th>Items</th></tr></thead><tbody>${totRows}</tbody></table></div>
      <h4 class="sp-h4">Pick a supplier for each item</h4>${csItems}
      <div class="pr-award"><span>Selected order value</span><b>${money(sum.total)}</b><small>${sum.vendors.map(v => `${esc(vName(v.vendorId))} ${money(v.total)}`).join(' · ') || 'Nothing selected'}</small></div>
      ${off.length || r.justification ? `<label class="sp-f">Reason for not choosing the lowest supplier${off.length ? ` <small class="pr-late">(${off.map(o => esc(o.item.name) + ' +' + money(o.extra)).join(', ')})</small>` : ''}
        <textarea id="prJust" rows="2" ${canBuy() && _editable(r) ? '' : 'disabled'} placeholder="e.g. L1 can't deliver before 20th; L2 delivers in 2 days" oninput="window._prJust('${r.id}',this.value)" onchange="window._prJust('${r.id}',this.value,true)">${esc(r.justification || '')}</textarea></label>` : ''}
      ${canBuy() && _editable(r) ? `<p class="sp-note" id="prBlk" ${blockers.length ? '' : 'hidden'}>${blockers.map(esc).join('<br>')}</p><button type="button" id="prSend" class="sp-btn wide" ${blockers.length ? 'disabled' : ''} onclick="window._prSubmit('${r.id}')">Send for approval</button>` : ''}
    </section>` : ''}
    ${r.status === 'pending_approval' ? `<section class="sp-card pr-sec"><h3>Approval</h3><p class="sp-note">Sent by ${esc(r.submittedBy || '—')} on ${nice(r.submittedAt)}.</p>${_budgetCheck(r.projectId, sum.total)}
      ${canApprove() ? `<label class="sp-f">Note (optional for approve, needed to reject)<textarea id="prApNote" rows="2"></textarea></label>
        <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._prDecide('${r.id}','approved')">✓ Approve ${money(sum.total)}</button><button type="button" class="sp-btn ghost danger" onclick="window._prDecide('${r.id}','rejected')">Reject</button></div>`
        : '<p class="sp-note">Waiting for the owner or an approver.</p>'}</section>` : ''}
    ${ap.decision ? `<section class="sp-card pr-sec"><h3>${ap.decision === 'approved' ? '✓ Approved' : '✕ Rejected'}</h3><p class="sp-note">${esc(ap.by || '')} · ${nice(ap.at)}${ap.note ? ' — ' + esc(ap.note) : ''}</p>
      ${r.status === 'approved' && canBuy() ? `<button type="button" class="sp-btn wide" onclick="window._prMakePOs('${r.id}')">Create ${sum.vendors.length} purchase order${sum.vendors.length === 1 ? '' : 's'}</button>` : ''}
      ${r.status === 'rejected' ? '<p class="sp-note">Change the selection or reason above and send it again.</p>' : ''}</section>` : ''}
    ${pos.length ? `<section class="sp-card pr-sec"><h3>Purchase orders</h3>${pos.map(p => `<div class="pr-sup"><div><b>${esc(p.poNo)} · ${esc(vName(p.vendorId))}</b><small>${money(p.grandTotal || p.totalAmount)} · delivery ${nice(p.deliveryDate)} · ${esc(window.poFulfillment?.(p)?.status || p.deliveryStatus || '')}</small></div>
      <div class="pr-sup-a"><button type="button" class="sp-btn ghost sm" onclick="window.exportPurchaseOrderPDF?.('${p.id}')">📄 PO</button><button type="button" class="sp-btn ghost sm" onclick="window._prOpenPo('${p.id}')">Track</button></div></div>`).join('')}</section>` : ''}
    ${canBuy() && openRfq(r) && r.status !== 'pending_approval' ? `<div class="pr-actions"><button type="button" class="sp-btn ghost danger" onclick="window._prRfqCancel('${r.id}')">Cancel RFQ</button></div>` : ''}`;
}

function _waText(r, v) {
  const co = state.companyProfile?.CompanyName || '';
  return [`Request for Quotation ${r.rfqNo}${co ? ' from ' + co : ''}`, `Dear ${vName(v)},`, `Please send your best rates (with GST %, freight, delivery days and payment terms) by ${nice(r.dueDate)} for:`,
    ...(r.items || []).map((i, n) => `${n + 1}. ${i.name} — ${qtyS(i.qty)} ${i.unit}`), r.deliveryTo ? `Delivery: ${r.deliveryTo}` : '', r.terms || ''].filter(Boolean).join('\n');
}

window._prAddVendor = function (rid) {
  const r = rfqById(rid); if (!r) return;
  const rest = (state.vendors || []).filter(v => !(r.vendorIds || []).includes(v.id));
  if (!rest.length) return showToast('Every supplier is already on this RFQ', 'info');
  openFormModal('Add supplier', `<div class="sp-form" id="prAddV">${rest.map(v => `<label class="pr-pick"><input type="checkbox" value="${v.id}"><span>${esc(v.name)}${v.contact ? ` <small>${esc(v.contact)}</small>` : ''}</span></label>`).join('')}</div>`,
    { grid: 1, width: 460, onSave: `window._prAddVendorSave('${rid}')`, saveLabel: 'Add' });
};
window._prAddVendorSave = function (rid) {
  const r = rfqById(rid); if (!r) return;
  const ids = [...document.querySelectorAll('#prAddV input:checked')].map(x => x.value);
  if (!ids.length) return showToast('Tick a supplier', 'warning');
  r.vendorIds = [...new Set([...(r.vendorIds || []), ...ids])];
  saveAllData(); closeFormModal(); _re();
};

window._prQuoteForm = function (rid, v) {
  const r = rfqById(rid); if (!r) return;
  const q = r.quotes?.[v] || {}, vd = vendor(v) || {};
  const pt = q.paymentTerms || (vd.paymentTermsDays != null ? `${vd.paymentTermsDays} days credit` : '');
  const onFile = it => { const m = mat(it.matId); const s = (m?.supplierRates || []).find(x => x.vendorId === v && x.approved !== false && x.rate != null); return s ? s.rate : null; };
  openFormModal(`Quote · ${esc(vName(v))}`, `<div class="sp-form" id="prQForm">
    <p class="sp-note">${esc(r.rfqNo)} — enter the rate per unit before GST. Leave an item blank if they didn't quote it.</p>
    ${(r.items || []).map(it => { const l = q.lines?.[it.id] || {}, f = onFile(it); return `<div class="pr-qrow" data-id="${it.id}"><div class="pr-qn"><b>${esc(it.name)}</b><small>${qtyS(it.qty)} ${esc(it.unit)}${f != null ? ` · on file ${money(f)}` : ''}</small></div>
      <label class="sp-f">Rate / ${esc(it.unit)}<input class="pr-qr" type="number" inputmode="decimal" min="0" step="any" value="${esc(l.rate ?? '')}" placeholder="${f != null ? f : ''}" enterkeyhint="next"></label>
      <label class="sp-f">GST %<input class="pr-qg" type="number" inputmode="decimal" min="0" step="any" value="${esc(l.gstPct ?? DEFAULT_GST)}" enterkeyhint="next"></label></div>`; }).join('')}
    <div class="sp-2"><label class="sp-f">Freight / transport (total)<input id="prQFr" type="number" inputmode="decimal" min="0" step="any" value="${esc(q.freight ?? '')}"></label>
      <label class="sp-f">Delivery in (days)<input id="prQDd" type="number" inputmode="decimal" min="0" step="1" value="${esc(q.deliveryDays ?? '')}"></label></div>
    <div class="sp-2"><label class="sp-f">Payment terms<input id="prQPt" value="${esc(pt)}" placeholder="e.g. 30 days credit"></label>
      <label class="sp-f">Valid till<input id="prQVt" type="date" value="${esc(q.validTill || '')}"></label></div>
    <div class="sp-2"><label class="sp-f">Received on<input id="prQRo" type="date" value="${esc(q.receivedOn || today())}"></label>
      <label class="sp-f">Notes<input id="prQNo" value="${esc(q.notes || '')}" placeholder="Brand, make, conditions"></label></div></div>`,
    { grid: 1, width: 600, onSave: `window._prQuoteSave('${rid}','${v}')`, saveLabel: 'Save quote' });
};
window._prQuoteSave = function (rid, v) {
  const r = rfqById(rid); if (!r) return;
  const lines = {};
  document.querySelectorAll('#prQForm .pr-qrow').forEach(row => {
    const rate = N(row.querySelector('.pr-qr').value);
    if (rate > 0) lines[row.dataset.id] = { rate, gstPct: N(row.querySelector('.pr-qg').value) };
  });
  if (!Object.keys(lines).length) return showToast('Enter at least one rate', 'warning');
  const g = id => document.getElementById(id)?.value || '';
  r.quotes = r.quotes || {};
  r.quotes[v] = { lines, freight: N(g('prQFr')), deliveryDays: N(g('prQDd')), paymentTerms: g('prQPt').trim(), validTill: g('prQVt'), receivedOn: g('prQRo'), notes: g('prQNo').trim(), enteredBy: who() };
  if (r.status === 'rejected') r.status = 'quoted';
  r.status = rfqQuoteStatus(r);
  if (!r.awardManual) r.award = defaultAward(r);
  saveAllData(); closeFormModal(); showToast('Quote saved', 'success'); _re();
};
window._prAward = function (rid, itemId, v) {
  const r = rfqById(rid); if (!r || !_editable(r)) return;
  r.award = { ...(r.award || {}), [itemId]: v }; r.awardManual = true;
  if (r.status === 'rejected') r.status = 'quoted';
  saveAllData(); _re();
};
window._prAwardL1 = function (rid) {
  const r = rfqById(rid); if (!r || !_editable(r)) return;
  r.award = defaultAward(r); r.awardManual = false; saveAllData(); _re();
};
/** Reason typed: keep it and update the Send button in place (no re-render, so a tap on Send isn't lost). */
window._prJust = function (rid, text, commit) {
  const r = rfqById(rid); if (!r || !_editable(r)) return;
  r.justification = String(text || '').trim();
  const b = approvalBlockers(r), note = document.getElementById('prBlk'), btn = document.getElementById('prSend');
  if (note) { note.hidden = !b.length; note.innerHTML = b.map(esc).join('<br>'); }
  if (btn) btn.disabled = !!b.length;
  if (commit) saveAllData();
};
window._prSubmit = function (rid) {
  const r = rfqById(rid); if (!r) return;
  const j = document.getElementById('prJust'); if (j) r.justification = j.value.trim();
  const b = approvalBlockers(r);
  if (b.length) { showToast(b[0], 'warning'); _re(); return; }
  Object.assign(r, { status: 'pending_approval', submittedBy: who(), submittedAt: new Date().toISOString(), approval: null });
  saveAllData();
  const s = awardSummary(r);
  try { window.notifyOwners?.({ type: 'purchase', title: `Purchase approval · ${r.rfqNo}`, body: `${projName(r.projectId)} · ${money(s.total)} · ${s.vendors.map(x => vName(x.vendorId)).join(', ')}`, data: { view: 'procurementView' } }); } catch {}
  showToast('Sent for approval', 'success'); _re();
};
window._prDecide = function (rid, decision) {
  const r = rfqById(rid); if (!r || r.status !== 'pending_approval' || !canApprove()) return;
  const note = (document.getElementById('prApNote')?.value || '').trim();
  if (decision === 'rejected' && !note) return showToast('Write why it is rejected', 'warning');
  r.approval = { decision, by: who(), byId: myId(), at: new Date().toISOString(), note, total: awardSummary(r).total };
  r.status = decision;
  r.history = [...(r.history || []), { ...r.approval }];
  saveAllData(); showToast(decision === 'approved' ? 'Approved — create the purchase orders' : 'Rejected', decision === 'approved' ? 'success' : 'info'); _re();
};
window._prMakePOs = function (rid) {
  const r = rfqById(rid); if (!r || r.status !== 'approved') return;
  if (r.items.some(i => !i.matId)) {
    // POs and goods receipts work on the materials list — add any new material there first.
    r.items.forEach(i => {
      if (i.matId) return;
      const found = (state.rawMaterials || []).find(m => m.name.toLowerCase() === i.name.toLowerCase());
      if (found) { i.matId = found.id; return; }
      const rec = window.stampCreate({ id: uid('rm'), name: i.name, unit: i.unit, type: 'Raw Material', category: 'Raw Material', projectId: r.projectId || undefined });
      arr('rawMaterials').push(rec); i.matId = rec.id;
    });
  }
  const list = arr('purchaseOrders');
  const n0 = parseInt(nextNo(list, 'poNo', 'PO-').slice(3), 10);
  const created = buildPOs(r, { nextPoNo: i => 'PO-' + String(n0 + i).padStart(3, '0'), date: today(), address: r.deliveryTo || '' })
    .map(po => window.stampCreate({ id: uid('po'), ...po }));
  list.push(...created);
  r.poIds = created.map(p => p.id); r.status = 'ordered'; r.orderedAt = new Date().toISOString();
  // Each chosen rate becomes the supplier's latest rate on the material (feeds the PO form's rate fill).
  created.forEach(po => po.items.forEach(it => {
    const m = mat(it.rawMatId); if (!m) return;
    m.supplierRates = (m.supplierRates || []).filter(s => s.vendorId !== po.vendorId);
    m.supplierRates.push({ vendorId: po.vendorId, rate: it.rate, approved: true, date: po.date, source: r.rfqNo });
  }));
  // A request is Ordered once every item is on an RFQ and all its live RFQs have POs.
  (r.mrIds || []).map(mrById).filter(Boolean).forEach(m => {
    const live = (m.rfqIds || []).map(rfqById).filter(x => x && x.status !== 'cancelled');
    if (!pendingMrItems(m, arr('rfqs')).length && live.every(x => x.status === 'ordered')) m.status = 'ordered';
  });
  saveAllData(); showToast(`${created.length} purchase order${created.length === 1 ? '' : 's'} created`, 'success'); _re();
};
window._prOpenPo = function (id) {
  window.switchView?.('purchaseOrderView');
  setTimeout(() => window.viewPurchaseOrderReport?.(id), 50);
};
window._prRfqCancel = function (rid) {
  const r = rfqById(rid); if (!r || !confirm(`Cancel ${r.rfqNo}? Its request items go back to waiting for an RFQ.`)) return;
  r.status = 'cancelled';
  (r.mrIds || []).map(mrById).filter(Boolean).forEach(m => { if (m.status === 'rfq' && !(m.rfqIds || []).some(id => id !== r.id && rfqById(id)?.status !== 'cancelled')) m.status = 'submitted'; });
  saveAllData(); _re();
};

// ── PDFs ──────────────────────────────────────────────────────────────────
function _doc(orient = 'p') {
  if (!window.jspdf?.jsPDF) { showToast('PDF library not loaded — refresh', 'error'); return null; }
  return new window.jspdf.jsPDF(orient, 'mm', 'a4');
}
function _footer(doc) {
  const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight(), n = doc.internal.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(148, 163, 184); doc.text(`Page ${i} of ${n}`, pw - 12, ph - 6, { align: 'right' }); }
}
const _fname = s => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') + '.pdf';

/** RFQ for one supplier: items with blank rate columns to fill in. */
window._prRfqPdf = function (rid, v) {
  const r = rfqById(rid), doc = r && _doc(); if (!doc) return;
  const pw = doc.internal.pageSize.getWidth(), ml = 14, vd = vendor(v) || {};
  let y = getCompanyHeaderForPDF(doc) + 2;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(15, 23, 42); doc.text('REQUEST FOR QUOTATION', pw / 2, y, { align: 'center' }); y += 8;
  doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(51, 65, 85);
  doc.text([`To: ${vd.name || ''}`, vd.address || '', vd.gst ? `GSTIN: ${vd.gst}` : ''].filter(Boolean), ml, y);
  doc.text([`RFQ No: ${r.rfqNo}`, `Date: ${nice(r.date)}`, `Quote by: ${nice(r.dueDate)}`, `Project: ${projName(r.projectId)}`], pw - ml, y, { align: 'right' }); y += 22;
  doc.text(doc.splitTextToSize('Please quote your best rates for the items below. Mention GST %, freight, delivery period, payment terms and validity.', pw - 2 * ml), ml, y); y += 6;
  doc.autoTable({ startY: y, margin: { left: ml, right: ml }, theme: 'grid',
    head: [['#', 'Item', 'Unit', 'Qty', 'Rate (before GST)', 'GST %', 'Amount']],
    body: (r.items || []).map((i, n) => [n + 1, i.name, i.unit, qtyS(i.qty), '', '', '']),
    styles: { fontSize: 9, cellPadding: 2.4, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.1, minCellHeight: 9 },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 9 }, 2: { cellWidth: 16 }, 3: { cellWidth: 18, halign: 'right' }, 4: { cellWidth: 32 }, 5: { cellWidth: 16 }, 6: { cellWidth: 28 } } });
  y = doc.lastAutoTable.finalY + 6;
  const lines = [r.deliveryTo ? `Delivery to: ${r.deliveryTo}` : '', r.terms ? `Terms: ${r.terms}` : '', 'Freight: ________   Delivery in ____ days   Payment terms: ______________   Valid till: __________'].filter(Boolean);
  doc.text(doc.splitTextToSize(lines.join('\n'), pw - 2 * ml), ml, y); y += 6 + lines.length * 5;
  doc.text('For ' + (state.companyProfile?.CompanyName || ''), ml, y + 8); doc.text('Supplier signature & stamp', pw - ml, y + 8, { align: 'right' });
  doc.line(ml, y + 22, ml + 60, y + 22); doc.line(pw - ml - 60, y + 22, pw - ml, y + 22);
  _footer(doc);
  mobileSavePDF(doc, _fname(`${r.rfqNo}-${vd.name || 'Supplier'}`));
};

/** Comparative statement (landscape): item × supplier, L1 marked, selection, reason and approval. */
window._prCsPdf = function (rid) {
  const r = rfqById(rid), doc = r && _doc('l'); if (!doc) return;
  const cur = getPdfCurrency(), m2 = v => cur + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN');
  const c = compare(r), award = r.award || {}, vids = c.vendors.map(v => v.vendorId);
  const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight(), ml = 12;
  let y = getCompanyHeaderForPDF(doc) + 2;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(15, 23, 42); doc.text(`Comparative Statement — ${r.rfqNo}`, ml, y); y += 6;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(71, 85, 105);
  doc.text(`Project: ${projName(r.projectId)}   ·   RFQ date: ${nice(r.date)}   ·   Requests: ${(r.mrIds || []).map(id => mrById(id)?.mrNo || '').join(', ') || '—'}   ·   Printed ${nice(today())}`, ml, y); y += 4;
  const body = c.items.map((row, n) => {
    const lp = row.item.matId ? lastPurchaseRate(arr('purchaseOrders').filter(p => p.rfqId !== r.id), row.item.matId, r.date) : null;
    return [n + 1, row.item.name, `${qtyS(row.item.qty)} ${row.item.unit}`, lp ? m2(lp.rate) : '—', ...vids.map(v => {
      const o = row.offers.find(x => x.vendorId === v);
      return o ? `${m2(o.rate)} +${o.gstPct}%\n${m2(o.total)}\nL${o.rank}${award[row.item.id] === v ? '  SELECTED' : ''}` : 'not quoted';
    })];
  });
  const totals = [['', 'Basic', '', '', ...c.vendors.map(v => m2(v.subtotal))], ['', 'GST', '', '', ...c.vendors.map(v => m2(v.gst))], ['', 'Freight', '', '', ...c.vendors.map(v => m2(v.freight))],
    ['', 'Total', '', '', ...c.vendors.map(v => m2(v.total) + (c.overallL1 === v.vendorId ? '  (L1)' : ''))],
    ['', 'Delivery', '', '', ...c.vendors.map(v => N(r.quotes?.[v.vendorId]?.deliveryDays) ? `${N(r.quotes[v.vendorId].deliveryDays)} days` : '—')],
    ['', 'Payment terms', '', '', ...c.vendors.map(v => r.quotes?.[v.vendorId]?.paymentTerms || '—')]];
  doc.autoTable({ startY: y + 2, margin: { left: ml, right: ml }, theme: 'grid',
    head: [['#', 'Item', 'Qty', 'Last rate', ...vids.map(vName)]], body: [...body, ...totals],
    styles: { fontSize: 8, cellPadding: 1.8, valign: 'top', textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.1 },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 8 }, 1: { cellWidth: 46 }, 2: { cellWidth: 24 }, 3: { cellWidth: 22 } },
    didParseCell: d => { if (d.section === 'body' && d.row.index >= body.length) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [248, 250, 252]; }
      if (d.section === 'body' && d.row.index < body.length && String(d.cell.raw || '').includes('SELECTED')) d.cell.styles.fillColor = [220, 252, 231]; } });
  y = doc.lastAutoTable.finalY + 6;
  if (y + 50 > ph - 10) { doc.addPage(); y = 16; }
  const s = awardSummary(r), off = nonL1Items(r);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(15, 23, 42); doc.text('Recommendation', ml, y); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(51, 65, 85);
  const rec = [`Selected: ${s.vendors.map(v => `${vName(v.vendorId)} ${m2(v.total)} (${v.items.map(x => x.item.name).join(', ')})`).join('; ') || '—'}`, `Order value: ${m2(s.total)} incl. GST & freight`,
    off.length ? `Not L1: ${off.map(o => `${o.item.name} -> ${vName(o.chosen)} (+${m2(o.extra)} vs ${vName(o.l1)})`).join('; ')}` : 'All items to the lowest (L1) supplier.', r.justification ? `Reason: ${r.justification}` : ''].filter(Boolean);
  const wrapped = doc.splitTextToSize(rec.join('\n'), pw - 2 * ml); doc.text(wrapped, ml, y); y += wrapped.length * 4.4 + 4;
  const ap = r.approval || {};
  const boxes = [['Prepared by', r.submittedBy || r.createdBy || '', r.submittedAt], ['Approved by', ap.decision === 'approved' ? ap.by : '', ap.decision === 'approved' ? ap.at : '']];
  const bw = 90;
  boxes.forEach(([t, name, at], i) => {
    const x = ml + i * (bw + 10);
    doc.setDrawColor(203, 213, 225); doc.rect(x, y, bw, 24);
    doc.setFont('helvetica', 'bold'); doc.text(t, x + 3, y + 5); doc.setFont('helvetica', 'normal');
    doc.text(`Name: ${name || ''}`, x + 3, y + 11); doc.text(`Date: ${at ? nice(at) : ''}`, x + 3, y + 16); doc.text('Signature:', x + 3, y + 21);
  });
  if (ap.note) doc.text(doc.splitTextToSize(`Approval note: ${ap.note}`, pw - 2 * ml - 2 * (bw + 10)), ml + 2 * (bw + 10), y + 5);
  _footer(doc);
  mobileSavePDF(doc, _fname(`CS-${r.rfqNo}-${projName(r.projectId)}`));
};
