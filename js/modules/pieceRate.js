/**
 * pieceRate.js — Piece-Rate Labour Billing (Labour → Piece-Rate Work).
 *
 *   Work Orders  a labour group + BOQ items at agreed rates (₹20 / sqft plaster), with an
 *                optional labour budget per unit for the cost report; non-BOQ work (debris removal,
 *                shuttering cleaning…) can be a work-order line too — keyed 'NB:<description>'
 *   From Field   work tagged to a sub contractor in the Daily Report (BOQ or non-BOQ, measured
 *                Nos × L × B × H) arrives as "Unbilled Work (From Field)" on Labour Bills
 *   Daily Logs   who did what, captured in the DPR ("Done by" on each measurement row) or
 *                entered here; one log per row, linked to the BOQ item and the work-order line
 *   Labour Bills the period's unbilled logs for a group → one line per item (qty × rate);
 *                approve → it is a payable (Cash Forecast); paying via Payments / Petty Cash
 *                settles it (oldest bill first, or the bill named in the payment reference)
 *   BOQ Cost     "BOQ Labour Cost Analysis" — per BOQ item: scope & budget, done, groups,
 *                labour cost, paid, variance — on screen and as a PDF
 *
 * Rules live in pieceRateCalc.js (pure, tested).
 */
import { state, saveAllData, keepOnly } from './state.js';
import { showToast, getCurrencySymbol, getPdfCurrency, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal, FS_INPUT, FS_LABEL } from './formHelpers.js';
import { rateFor, priceLogs, unbilledLogs, draftBillLines, billSettlement, boqLabourReport, reportTotals, nbCode, isNonBoq, lineQty, measureQty, fieldLedger, itemKey as itemKeyOf } from './pieceRateCalc.js?v=1.2.0';
import { billDeductions, netOf, certifyLines, payableOf } from './subconCalc.js?v=1.0.0';
import { contractorContext, accountsView } from './subconAccount.js?v=1.0.0';
import { nextPayDay, addDays } from './cashForecast.js?v=2.0.4';
import { projectWos, woCardHtml, syncRates } from './workOrders.js?v=1.0.2';
import { loggableLines, nextWoNo, rateIdFor, isLoggable, woTotals, defaultPayment, defaultTerms } from './workOrderCalc.js?v=1.0.0';

const N = v => parseFloat(v) || 0;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => (N(v) < 0 ? '−' : '') + getCurrencySymbol() + Math.round(Math.abs(N(v))).toLocaleString('en-IN');
const qtyF = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const today = () => new Date().toISOString().slice(0, 10);
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const arr = k => (state[k] || (state[k] = []));
const mine = k => arr(k).filter(x => x.projectId === pid());
const gangs = () => (state.labourContractors || []).filter(c => !c.projectId || c.projectId === pid());
const gangName = id => (state.labourContractors || []).find(g => g.id === id)?.name || 'Sub contractor';
const payDay = () => (state.cashFlowSettings?.labourPayDay != null ? N(state.cashFlowSettings.labourPayDay) : 6);
const who = () => { try { const u = window.getCurrentUser?.(); return u?.name || u?.email || 'Engineer'; } catch { return 'Engineer'; } };

/** BOQ items of the current project: { code, description, uom, qty, rate }. */
export function boqItems() {
  const out = [], seen = new Set();
  (proj().boqs || []).forEach(g => (g.items || []).forEach(it => {
    const code = it.code || it.itemNo; if (!code || seen.has(code)) return; seen.add(code);
    out.push({ code, description: it.description || it.name || code, uom: it.uom || it.unit || '', qty: N(it.qty || it.quantity), rate: N(it.rate) });
  }));
  return out;
}
const budgets = () => proj().labourBudget || {};
const rates = () => mine('workItemRates');
const logs = () => priceLogs(mine('workMeasurements'), rates());
const nextNo = (list, key, prefix) => prefix + String(list.reduce((m, x) => Math.max(m, parseInt(String(x[key] || '').replace(/\D/g, ''), 10) || 0), 0) + 1).padStart(3, '0');

let _tab = 'orders';
const TABS = [['orders', '📋 Work Orders'], ['logs', '📏 Daily Logs'], ['bills', '🧾 Labour Bills'], ['report', '📊 BOQ Cost'], ['acct', '📒 Accounts']];

window._prTab = function (tab) {
  _tab = { rates: 'orders', measure: 'logs', approve: 'bills', payout: 'bills' }[tab] || tab || 'orders';
  const host = document.getElementById('labourSecPiecerate'); if (!host) return;
  const body = _tab === 'acct' ? accountsView() : _tab === 'logs' ? _logsView() : _tab === 'bills' ? _billsView() : _tab === 'report' ? _reportView() : _ordersView();
  host.innerHTML = `<div class="prw">
    <div class="prw-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="${_tab === k ? 'on' : ''}" onclick="window._prTab('${k}')">${l}</button>`).join('')}</div>
    ${body}</div>`;
};
const rerender = () => { if (document.getElementById('labourSecPiecerate')?.offsetParent) window._prTab(_tab); };
window.__prRerender = rerender;
window.__prBoqItems = () => boqItems();

// ── Work Orders ──────────────────────────────────────────────────────────────
function _ordersView() {
  const rs = rates(), lg = logs(), bud = budgets();
  const doneBy = {}; lg.forEach(m => { doneBy[m.rateId] = (doneBy[m.rateId] || 0) + measureQty(m); });
  const groups = {};
  rs.filter(r => !r.woId).forEach(r => { (groups[r.gangId || ''] = groups[r.gangId || ''] || []).push(r); });
  const card = (gid, list) => `<section class="prw-card">
    <header><div><b>${gid ? esc(gangName(gid)) : 'Any sub contractor (general rates)'}</b><small>${[...new Set(list.map(r => r.woNo).filter(Boolean))].join(', ') || 'Rate card'}</small></div>
</header>
    <div class="prw-rows">${list.map(r => {
      const code = r.boqCode || r.itemCode || '', done = doneBy[r.id] || 0;
      return `<div class="prw-row${r.status === 'closed' ? ' off' : ''}">
        <div class="prw-main">${isNonBoq(code) ? '<span class="prw-chip">Non-BOQ</span>' : `<b>${esc(code)}</b>`} ${esc(r.workCategory || '')}<small>${money(r.rate)} / ${esc(r.uom)}${bud[code] ? ` · budget ${money(bud[code])} / ${esc(r.uom)}` : ''}${N(r.scopeQty) ? ` · scope ${qtyF(r.scopeQty)}` : ''}${r.status === 'closed' ? ' · closed' : ''}</small></div>
        <div class="prw-num"><b>${qtyF(done)} ${esc(r.uom)}</b><small>${money(done * N(r.rate))}</small></div>
        <button type="button" class="prw-icon" aria-label="More" onclick="window._prWoMenu('${r.id}')">⋯</button>
      </div>`;
    }).join('')}</div></section>`;
  const order = Object.keys(groups).sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || gangName(a).localeCompare(gangName(b)));
  // Work Order documents, grouped by sub contractor (tap the name for their profile).
  const wos = projectWos().slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const byGang = {}; wos.forEach(w => { (byGang[w.gangId] = byGang[w.gangId] || []).push(w); });
  const woHtml = Object.keys(byGang).sort((a, b) => gangName(a).localeCompare(gangName(b))).map(gid => `<section class="wo-group">
      <header><button type="button" class="wo-gname" onclick="window._woContractor('${gid}')">${esc(gangName(gid))} ›</button><button type="button" class="prw-btn sm ghost" onclick="window._woForm('${gid}')">+ Work order</button></header>
      ${byGang[gid].map(w => woCardHtml(w)).join('')}</section>`).join('');
  const legacy = order.filter(g => groups[g].length);
  return `<div class="prw-bar"><p>A Work Order fixes the items, rates, payment conditions and terms with a sub contractor, and prints as an agreement to sign. Daily work can only be logged against its items.</p>
      <button type="button" class="prw-btn" onclick="window._woForm()">+ Generate Work Order</button></div>
    ${woHtml || `<div class="prw-empty"><b>No work orders yet</b><span>Generate one: pick a sub contractor, add the items and rates, set the payment conditions and terms.</span></div>`}
    ${legacy.length ? `<details class="wo-legacy"><summary>Older rate cards (before Work Orders) · ${legacy.reduce((n, g) => n + groups[g].length, 0)}</summary>${legacy.map(g => card(g, groups[g])).join('')}</details>` : ''}`;
}

// Old per-item rate form, kept for reference data only — new items go through a Work Order.
window._prWoForm = function (gangId) { window._woForm(gangId); };
window._prRateFormLegacy = function (gangId) {
  const boq = boqItems();
  const gs = gangs();
  const gangSel = `<select id="prwGang" style="${FS_INPUT}"><option value="">— Select sub contractor —</option>${gs.map(g => `<option value="${g.id}" ${g.id === gangId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>`;
  openFormModal('Labour work order', `
    <div><label style="${FS_LABEL}">Sub contractor <span style="color:#dc2626">*</span></label>
      <div style="display:flex;gap:8px;">${gangSel}<button type="button" class="prw-btn ghost" onclick="window._prQuickGang()">+ New</button></div></div>
    <div><label style="${FS_LABEL}">BOQ items and agreed labour rates</label>
      <div id="prwLines">${boq.length ? _woLine(boq) : _woNbLine()}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        <button type="button" class="prw-btn ghost" onclick="document.getElementById('prwLines').insertAdjacentHTML('beforeend', window._prWoLine())">+ Add BOQ item</button>
        <button type="button" class="prw-btn ghost" onclick="document.getElementById('prwLines').insertAdjacentHTML('beforeend', window._prWoNbLine())">+ Add non-BOQ item</button></div>
      <p class="prw-hint">Labour budget / unit is your estimate's labour allowance for the item. It drives the profit / loss column of the BOQ cost report.</p></div>`,
    { grid: 1, width: 640, onSave: 'window._prWoSave()', saveLabel: 'Save work order' });
};
function _woLine(boq) {
  boq = boq || boqItems();
  const bud = budgets();
  return `<div class="prw-line">
    <select class="wl-boq" style="${FS_INPUT}" onchange="window._prWoPick(this)"><option value="">— BOQ item —</option>${boq.map(b => `<option value="${esc(b.code)}" data-uom="${esc(b.uom)}" data-budget="${N(bud[b.code]) || ''}" data-qty="${b.qty}">${esc(b.code)} — ${esc(b.description)} (${qtyF(b.qty)} ${esc(b.uom)})</option>`).join('')}</select>
    <div class="prw-line-nums">
      <label>Rate / <span class="wl-uom">unit</span><input class="wl-rate" type="number" inputmode="decimal" min="0" step="any" style="${FS_INPUT}"></label>
      <label>Scope qty<input class="wl-scope" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" style="${FS_INPUT}"></label>
      <label>Labour budget / unit<input class="wl-budget" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" style="${FS_INPUT}"></label>
      <button type="button" class="prw-icon" aria-label="Remove item" onclick="this.closest('.prw-line').remove()">✕</button>
    </div></div>`;
}
window._prWoLine = () => _woLine();
const NB_UOMS = ['Nos', 'Sqm', 'Sqft', 'Cum', 'Rmt', 'Kg', 'MT', 'Trip', 'Hours', 'Day', 'LS'];
/** A non-BOQ work-order line: free description + unit. Same code the DPR writes for non-BOQ work. */
function _woNbLine() {
  return `<div class="prw-line nb">
    <div style="display:flex;gap:8px"><input class="wl-nbdesc" placeholder="Non-BOQ work, e.g. Debris removal" style="${FS_INPUT};flex:1">
      <select class="wl-nbuom" style="${FS_INPUT};flex:0 0 96px">${NB_UOMS.map(u => `<option>${u}</option>`).join('')}</select></div>
    <div class="prw-line-nums">
      <label>Rate / unit<input class="wl-rate" type="number" inputmode="decimal" min="0" step="any" style="${FS_INPUT}"></label>
      <label>Scope qty<input class="wl-scope" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" style="${FS_INPUT}"></label>
      <span class="prw-chip">Non-BOQ</span>
      <button type="button" class="prw-icon" aria-label="Remove item" onclick="this.closest('.prw-line').remove()">✕</button>
    </div></div>`;
}
window._prWoNbLine = () => _woNbLine();
window._prWoPick = function (sel) {
  const o = sel.selectedOptions[0], line = sel.closest('.prw-line');
  line.querySelector('.wl-uom').textContent = o?.dataset.uom || 'unit';
  const b = line.querySelector('.wl-budget'); if (b && !b.value && o?.dataset.budget) b.value = o.dataset.budget;
};
window._prQuickGang = function (selId = 'prwGang') {
  const name = prompt('Sub contractor name:'); if (!name || !name.trim()) return;
  const phone = prompt('Phone (optional):') || '';
  const g = { id: 'ctr_' + Date.now(), name: name.trim(), phone: phone.trim(), projectId: pid() };
  arr('labourContractors').push(g); saveAllData();
  const sel = document.getElementById(selId);
  if (sel) { sel.insertAdjacentHTML('beforeend', `<option value="${g.id}">${esc(g.name)}</option>`); sel.value = g.id; }
};
window._prWoSave = function () {
  const gangId = document.getElementById('prwGang')?.value;
  if (!gangId) { showToast('Pick the sub contractor', 'error'); return; }
  const lines = [...document.querySelectorAll('#prwLines .prw-line')].map(l => {
    if (l.classList.contains('nb')) {
      const desc = (l.querySelector('.wl-nbdesc').value || '').trim();
      return { code: desc ? nbCode(desc) : '', desc, uom: l.querySelector('.wl-nbuom').value, rate: N(l.querySelector('.wl-rate').value), scope: N(l.querySelector('.wl-scope').value), budget: '', nb: true };
    }
    const sel = l.querySelector('.wl-boq'), o = sel.selectedOptions[0];
    return { code: sel.value, desc: (o?.textContent || '').split(' — ').slice(1).join(' — ').replace(/ \([^)]*\)$/, ''), uom: o?.dataset.uom || '', rate: N(l.querySelector('.wl-rate').value), scope: N(l.querySelector('.wl-scope').value), budget: l.querySelector('.wl-budget').value };
  }).filter(x => x.code);
  if (!lines.length) { showToast('Add at least one BOQ or non-BOQ item', 'error'); return; }
  if (lines.some(x => !(x.rate > 0))) { showToast('Enter the agreed rate for every item', 'error'); return; }
  const woNo = nextNo(rates(), 'woNo', 'LWO-');
  const p = proj(); if (!p.labourBudget) p.labourBudget = {};
  lines.forEach(x => {
    // One active line per group + item: a new rate closes the old one (logs keep their own rate).
    rates().filter(r => r.gangId === gangId && rateFor([r], gangId, x.code) && r.status !== 'closed').forEach(r => { r.status = 'closed'; r.closedAt = today(); });
    arr('workItemRates').push(window.stampCreate({ id: 'rate_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), woNo, gangId, boqCode: x.code, itemCode: x.code, workCategory: x.desc, uom: x.uom, rate: x.rate, scopeQty: x.scope || null, ...(x.nb ? { isNonBoq: true } : {}), status: 'active', date: today(), projectId: pid() }));
    if (!x.nb && x.budget !== '') p.labourBudget[x.code] = N(x.budget);
  });
  saveAllData(); closeFormModal(); showToast(`${woNo} saved — ${lines.length} item${lines.length === 1 ? '' : 's'} for ${gangName(gangId)}`, 'success'); rerender();
};
window._prWoMenu = function (id) {
  const r = rates().find(x => x.id === id); if (!r) return;
  const used = mine('workMeasurements').some(m => m.rateId === id);
  openFormModal(esc((r.boqCode || r.itemCode || '') + ' · ' + (r.workCategory || '')), `
    <p class="prw-hint" style="margin:0">${r.gangId ? esc(gangName(r.gangId)) + ' · ' : ''}${money(r.rate)} / ${esc(r.uom)}${r.woNo ? ' · ' + esc(r.woNo) : ''}${r.status === 'closed' ? ' · closed' : ''}</p>
    <button type="button" class="prw-btn ghost" onclick="window._prWoAct('${id}','toggle')">${r.status === 'closed' ? 'Reopen this rate' : 'Close this rate (no new work)'}</button>
    ${used ? '<p class="prw-hint" style="margin:0">Work is logged at this rate, so it can be closed but not deleted.</p>' : `<button type="button" class="prw-btn ghost danger" onclick="window._prWoAct('${id}','delete')">Delete this rate</button>`}`,
    { grid: 1, width: 420 });
};
window._prWoAct = function (id, what) {
  const r = rates().find(x => x.id === id); if (!r) return;
  if (what === 'toggle') r.status = r.status === 'closed' ? 'active' : 'closed';
  else if (what === 'delete' && !mine('workMeasurements').some(m => m.rateId === id)) keepOnly('workItemRates', x => x.id !== id);
  saveAllData(); closeFormModal(); rerender();
};

// ── Daily Logs ───────────────────────────────────────────────────────────────
/** " · 2 × 3 × 0.15" when a log was measured. */
const _dims = m => { const d = [m.nos, m.l, m.b, m.h].filter(x => N(x) > 0).map(qtyF); return d.length > 1 ? ' · ' + d.join(' × ') : ''; };
let _showOld = false;
window._prLogsOld = () => { _showOld = !_showOld; rerender(); };
function _logsView() {
  const rById = {}; rates().forEach(r => { rById[r.id] = r; });
  const wos = projectWos();
  if (!wos.length) return `<div class="prw-empty wo-need"><b>No Work Order yet</b><span>Daily work can only be logged against the items of a Work Order. Generate one for the sub contractor first — its items then appear here.</span>
      <button type="button" class="prw-btn" onclick="window._woForm()">+ Generate Work Order</button></div>`;
  const all = logs().slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const onWo = m => !!(m.woId || rById[m.rateId]?.woId);
  const old = all.filter(m => !onWo(m)).length;
  const lg = _showOld ? all : all.filter(onWo);
  const woNo = m => wos.find(w => w.id === (m.woId || rById[m.rateId]?.woId))?.woNo || '';
  const billNo = id => mine('labourBills').find(b => b.id === id)?.billNo || '';
  const byDate = {}; lg.forEach(m => { (byDate[m.date] = byDate[m.date] || []).push(m); });
  const dprNo = id => (state.dailyProgress || []).find(d => d.id === id)?.dprNum || 'DPR';
  const rows = Object.entries(byDate).slice(0, 60).map(([d, list]) => `<div class="prw-day"><div class="prw-day-h">${esc(d)}</div>${list.map(m => {
    const r = rById[m.rateId];
    return `<div class="prw-row">
      <div class="prw-main"><b>${esc(gangName(m.gangId))}</b> · ${isNonBoq(m.boqCode) ? 'Non-BOQ' : esc(m.boqCode || r?.boqCode || '')} ${esc(r?.workCategory || m.description || (isNonBoq(m.boqCode) ? m.boqCode.slice(3) : ''))}
        <small>${woNo(m) ? esc(woNo(m)) + ' · ' : ''}${m.src === 'dpr' ? `From ${esc(dprNo(m.dprId))}` : m.src === 'plan' ? '🔗 From Daily Report · Plan' : 'Entered here'}${m.location ? ' · ' + esc(m.location) : ''}${_dims(m)}${r ? '' : ' · <em class="warn">no rate for this sub contractor — add a work order</em>'}</small></div>
      <div class="prw-num"><b>${qtyF(measureQty(m))} ${esc(r?.uom || m.uom || '')}</b><small>${r ? money(measureQty(m) * N(r.rate)) : '—'}</small></div>
      <span class="prw-chip ${m.billId ? 'ok' : m.paid ? 'ok' : ''}">${m.billId ? esc(billNo(m.billId)) : m.paid ? 'Paid' : 'Unbilled'}</span>
      ${!m.billId && !m.paid && m.src === 'plan' ? `<button type="button" class="prw-icon" aria-label="Edit quantity" onclick="window._prPlanEdit('${m.id}')">✎</button>` : ''}
      ${!m.billId && !m.paid && m.src !== 'dpr' && m.src !== 'plan' ? `<button type="button" class="prw-icon" aria-label="Delete" onclick="window._prDelLog('${m.id}')">✕</button>` : ''}
    </div>`;
  }).join('')}</div>`).join('');
  return `<div class="prw-bar"><p>Work done against Work Order items. Most come from the Daily Progress Report ("Done by" on each measurement row).</p>
      <button type="button" class="prw-btn" onclick="window._prLogForm()">+ Log work</button></div>
    ${old ? `<button type="button" class="wo-oldlogs" onclick="window._prLogsOld()">${_showOld ? 'Hide' : 'Show'} ${old} entr${old === 1 ? 'y' : 'ies'} not on a Work Order</button>` : ''}
    ${rows || `<div class="prw-empty"><b>No work logged yet</b><span>In the DPR, pick who did each measurement row — it appears here, ready to bill.</span></div>`}`;
}
window._prLogForm = function (gangId) {
  const wos = projectWos();
  if (!wos.length) { showToast('Generate a Work Order first — daily work is logged against its items', 'warning'); window._woForm(); return; }
  const gs = gangs().filter(g => wos.some(w => w.gangId === g.id));
  openFormModal('Log work against a Work Order', `
    <div><label style="${FS_LABEL}">Date</label><input id="prlDate" type="date" value="${today()}" style="${FS_INPUT}"></div>
    <div><label style="${FS_LABEL}">Done by <span style="color:#dc2626">*</span></label><select id="prlGang" style="${FS_INPUT}" onchange="window._prLogItems()"><option value="">— Sub contractor —</option>${gs.map(g => `<option value="${g.id}" ${g.id === gangId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div style="grid-column:1/-1" id="prlItemBox"></div>
    <div style="grid-column:1/-1"><label style="${FS_LABEL}">Measure (optional — fills the quantity)</label>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${['nos', 'l', 'b', 'h'].map(k => `<input id="prlD${k}" type="number" inputmode="decimal" min="0" step="any" placeholder="${k === 'nos' ? 'Nos' : k.toUpperCase()}" style="${FS_INPUT}" oninput="window._prLogDims()">`).join('')}</div></div>
    <div><label style="${FS_LABEL}">Quantity <span style="color:#dc2626">*</span></label><input id="prlQty" type="number" inputmode="decimal" min="0" step="any" style="${FS_INPUT}" oninput="this.dataset.typed=1"></div>
    <div><label style="${FS_LABEL}">Location</label><input id="prlLoc" placeholder="e.g. 2nd floor, Flat 203" style="${FS_INPUT}"></div>`,
    { grid: 2, width: 560, onSave: 'window._prLogSave()', saveLabel: 'Save' });
  window._prLogItems();
};
/** Items the chosen sub contractor can log: lines of their open Work Orders on this project. */
window._prLogItems = function () {
  const box = document.getElementById('prlItemBox'); if (!box) return;
  const gangId = document.getElementById('prlGang')?.value;
  if (!gangId) { box.innerHTML = `<label style="${FS_LABEL}">Item</label><p class="prw-hint" style="margin:0">Pick the sub contractor to see their Work Order items.</p>`; return; }
  const ls = loggableLines(projectWos(), gangId, pid());
  box.innerHTML = ls.length
    ? `<label style="${FS_LABEL}">Work Order item <span style="color:#dc2626">*</span></label><select id="prlBoq" style="${FS_INPUT}"><option value="">— Item —</option>${ls.map(({ wo, line }) => `<option value="${esc(line.id)}" data-wo="${esc(wo.id)}">${esc(wo.woNo)} · ${isNonBoq(line.code) ? '' : esc(line.code) + ' — '}${esc(line.description)} (${money(line.rate)} / ${esc(line.unit)})</option>`).join('')}</select>`
    : `<div class="wo-need sm"><b>${esc(gangName(gangId))} has no open Work Order on this project.</b><button type="button" class="prw-btn sm" onclick="window._woForm('${gangId}')">+ Generate Work Order</button></div>`;
};
window._prLogDims = function () {
  const q = document.getElementById('prlQty'); if (!q || q.dataset.typed) return;
  const d = {}; ['nos', 'l', 'b', 'h'].forEach(k => { d[k] = document.getElementById('prlD' + k)?.value; });
  const v = lineQty(d); q.value = v ? String(v) : '';
};
window._prLogSave = function () {
  const v = id => (document.getElementById(id)?.value || '').trim();
  const gangId = v('prlGang'), lineId = v('prlBoq'), quantity = N(v('prlQty'));
  if (!gangId || !lineId || !(quantity > 0)) { showToast('Pick the sub contractor, the Work Order item and a quantity', 'error'); return; }
  const hit = loggableLines(projectWos(), gangId, pid()).find(x => x.line.id === lineId);
  if (!hit) { showToast('That item is not on an open Work Order', 'error'); return; }
  const boqCode = hit.line.code, woId = hit.wo.id;
  const r = rates().find(x => x.id === rateIdFor(lineId));
  const dims = {}; ['nos', 'l', 'b', 'h'].forEach(k => { if (N(v('prlD' + k)) > 0) dims[k] = N(v('prlD' + k)); });
  arr('workMeasurements').push(window.stampCreate({ id: 'meas_' + Date.now(), date: v('prlDate') || today(), gangId, boqCode, woId, woLineId: lineId, rateId: r?.id || '', quantity, ...dims, location: v('prlLoc'), src: 'manual', approved: false, projectId: pid() }));
  saveAllData(); closeFormModal();
  showToast(`Logged ${qtyF(quantity)} ${hit.line.unit} on ${hit.wo.woNo} = ${money(quantity * N(hit.line.rate))}`, 'success');
  rerender();
};
window._prDelLog = function (id) { if (!confirm('Delete this work log?')) return; keepOnly('workMeasurements', m => m.id !== id); saveAllData(); rerender(); };

/**
 * DPR hook: sync one DPR's "Done by" rows into labour logs. Billed logs are never changed;
 * unbilled ones follow the DPR (edit / remove). Returns ids kept, and rows that have no rate.
 * @param {string} dprId @param {string} date
 * @param {Array<{ gangId, code, qty, location, labourLogId? }>} rows
 */
window.prSyncDprLogs = function (dprId, date, rows) {
  const list = arr('workMeasurements');
  const keep = new Set(); let unpriced = 0, locked = 0;
  rows.filter(r => r.gangId && r.code && N(r.qty) > 0).forEach(r => {
    const rate = rateFor(rates().filter(x => x.woId), r.gangId, r.code) || rateFor(rates(), r.gangId, r.code);
    if (!rate) unpriced++;
    let m = r.labourLogId && list.find(x => x.id === r.labourLogId);
    if (m && m.billId) { keep.add(m.id); if (N(m.quantity) !== N(r.qty) || m.gangId !== r.gangId) locked++; return; }
    if (!m) { m = window.stampCreate({ id: 'meas_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), src: 'dpr', dprId, approved: false, projectId: pid() }); list.push(m); }
    Object.assign(m, { date, gangId: r.gangId, boqCode: r.code, rateId: rate?.id || '', woId: rate?.woId || '', woLineId: rate?.woLineId || '', quantity: N(r.qty), location: r.location || '',
      description: r.description || '', uom: r.uom || '', nos: N(r.nos) || null, l: N(r.l) || null, b: N(r.b) || null, h: N(r.h) || null });
    r.labourLogId = m.id; keep.add(m.id);
  });
  keepOnly('workMeasurements', x => !(x.dprId === dprId && x.src === 'dpr' && !x.billId && !keep.has(x.id)));
  if (unpriced) showToast(`${unpriced} row${unpriced === 1 ? '' : 's'} tagged to a sub contractor with no rate for that item — add it to a Work Order from Sub Contractor → Labour Bills → Unbilled Work (From Field)`, 'warning');
  if (locked) showToast(`${locked} row${locked === 1 ? ' is' : 's are'} already on a labour bill — the bill keeps the original quantity`, 'warning');
};
/**
 * Planning hook (sitePlan.js): keep ONE Daily Log entry per plan actual, keyed by the actual's id
 * (planActualId — the shared link). qty 0 removes the unbilled entry; a billed entry is never changed.
 * @returns {{ logId?: string, status: 'ok'|'removed'|'no-wo'|'billed' }}
 */
window.prSyncPlanActual = function (actual, act, location) {
  const list = arr('workMeasurements');
  let m = list.find(x => x.planActualId === actual.id) || (actual.prLogId && list.find(x => x.id === actual.prLogId));
  if (m && m.billId) return { logId: m.id, status: 'billed' };
  const as = act?.assignee || {};
  const hit = as.gangId && as.woLineId ? loggableLines(projectWos(), as.gangId, pid()).find(x => x.line.id === as.woLineId) : null;
  if (!(N(actual.qty) > 0) || !hit) {
    if (m) keepOnly('workMeasurements', x => x.id !== m.id);
    return { status: N(actual.qty) > 0 ? 'no-wo' : 'removed' };
  }
  if (!m) { m = window.stampCreate({ id: 'meas_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), src: 'plan', planActualId: actual.id, approved: false, projectId: pid() }); list.push(m); }
  Object.assign(m, { date: actual.date, gangId: as.gangId, boqCode: hit.line.code, woId: hit.wo.id, woLineId: hit.line.id, rateId: rateIdFor(hit.line.id),
    quantity: N(actual.qty), location: location || m.location || '', description: act.name || '', uom: hit.line.unit || '' });
  return { logId: m.id, status: 'ok' };
};
/** Edit the quantity of a planning-synced log here; the Daily Report actual follows. */
window._prPlanEdit = function (id) {
  const m = arr('workMeasurements').find(x => x.id === id); if (!m || m.billId) return;
  const v = prompt('Quantity done' + (m.uom ? ` (${m.uom})` : ''), String(N(m.quantity)));
  if (v === null) return;
  const q = N(v); if (!(q > 0)) { showToast('Enter a quantity above 0 — to remove it, clear it in the Daily Report', 'error'); return; }
  m.quantity = q;
  if (m.planActualId) window.spSetActualQty?.(m.planActualId, q);
  saveAllData(); rerender(); window.renderExecution?.();
};
/** Options for the DPR "Done by" picker. */
window.prGangOptions = (cur) => `<option value="">Own labour / not tagged</option>` + gangs().map(g => `<option value="${g.id}" ${g.id === cur ? 'selected' : ''}>${esc(g.name)}</option>`).join('');

// ── Labour Bills ─────────────────────────────────────────────────────────────
function _billsView() {
  const bills = mine('labourBills').slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.billNo).localeCompare(String(a.billNo)));
  const settled = {}; billSettlement(bills, state).forEach(b => { settled[b.id] = b; });
  const unbilled = {};
  logs().forEach(m => { if (!m.billId && !m.paid && m.rateId) { const r = rates().find(x => x.id === m.rateId); unbilled[m.gangId] = (unbilled[m.gangId] || 0) + measureQty(m) * N(r?.rate); } });
  const ready = Object.entries(unbilled).filter(([, v]) => v > 0);
  const chip = b => {
    if (b.status === 'draft') return '<span class="prw-chip">Draft</span>';
    if (b.status === 'cancelled') return '<span class="prw-chip off">Cancelled</span>';
    const s = settled[b.id];
    return s?.state === 'paid' ? '<span class="prw-chip ok">Paid</span>' : s?.state === 'part' ? `<span class="prw-chip warn">Part paid · ${money(s.open)} due</span>` : `<span class="prw-chip warn">Approved · due ${esc(b.dueDate || '')}</span>`;
  };
  return `<div class="prw-bar"><p>Turn a sub contractor's logged work into a bill. Approved bills show in Cash Forecast; paying from Payments or Petty Cash settles them.</p>
      <button type="button" class="prw-btn" onclick="window._prBillForm()">+ Generate bill</button></div>
    ${_fieldPanel()}
    ${ready.length ? `<div class="prw-ready">${ready.map(([g, v]) => `<button type="button" onclick="window._prBillForm('${g}')"><b>${esc(gangName(g))}</b><span>${money(v)} unbilled work</span></button>`).join('')}</div>` : ''}
    ${bills.map(b => `<section class="prw-card bill">
      <header><div><b>${esc(b.billNo)} · ${esc(gangName(b.gangId))}</b><small>${b.type === 'final' ? 'Final settlement · ' : ''}${esc(b.from)} → ${esc(b.to)} · ${(b.lines || []).length} item${(b.lines || []).length === 1 ? '' : 's'}</small></div><div class="prw-amt">${money(payableOf(b))}${b.net != null && b.net !== b.gross ? `<small>gross ${money(b.gross)}</small>` : ''}</div></header>
      ${b.deductions && b.net !== b.gross ? `<p class="prw-hint">${[['retention', 'Retention'], ['advance', 'Advance'], ['material', 'Material'], ['tds', 'TDS'], ['other', 'Other']].filter(([k]) => N(b.deductions[k])).map(([k, l]) => `${l} ${money(b.deductions[k])}`).join(' · ')}</p>` : ''}
      <div class="prw-bill-f">${chip(b)}<span class="prw-acts">
        ${b.status === 'draft' ? `<button type="button" class="prw-btn sm" onclick="window._prBillApprove('${b.id}')">Approve</button>` : ''}
        ${b.status === 'approved' && settled[b.id]?.open > 0 ? `<button type="button" class="prw-btn sm" onclick="window._prBillPay('${b.id}')">Pay ${money(settled[b.id].open)}</button>` : ''}
        <button type="button" class="prw-btn sm ghost" onclick="window._prBillPdf('${b.id}')">PDF</button>
        ${b.status !== 'cancelled' && !(settled[b.id]?.paid > 0) ? `<button type="button" class="prw-btn sm ghost" onclick="window._prBillCancel('${b.id}')">Cancel</button>` : ''}
      </span></div></section>`).join('') || `<div class="prw-empty"><b>No labour bills yet</b><span>Generate one from a sub contractor's logged work.</span></div>`}`;
}
/** "Unbilled Work (From Field)" — what site engineers tagged in the Daily Report, waiting to be billed. */
function _fieldPanel() {
  const led = fieldLedger(logs(), rates());
  if (!led.length) return '';
  const total = led.reduce((t, g) => t + g.amount, 0);
  return `<section class="prw-card prw-field">
    <header><div><b>Unbilled Work (From Field)</b><small>Logged in the Daily Report · ${led.length} sub contractor${led.length === 1 ? '' : 's'}</small></div><div class="prw-amt">${money(total)}</div></header>
    ${led.map(g => `<div class="prw-field-g">
      <div class="prw-field-h"><b>${esc(gangName(g.gangId))}</b><span>${money(g.amount)}${g.unpriced ? ` · <em class="warn">${g.unpriced} need${g.unpriced === 1 ? 's' : ''} a rate</em>` : ''}</span>
        <button type="button" class="prw-btn sm" onclick="window._prBillForm('${g.gangId}', '${g.lines.flatMap(l => l.days)[0] || ''}')"${g.amount > 0 ? '' : ' disabled'}>Bill now</button></div>
      ${g.lines.map(l => `<div class="prw-row${l.priced ? '' : ' warn'}">
        <div class="prw-main">${isNonBoq(l.code) ? '<span class="prw-chip">Non-BOQ</span>' : `<b>${esc(l.code)}</b>`} ${esc(l.description)}<small>${l.days.length} day${l.days.length === 1 ? '' : 's'} · ${esc(l.days[0] || '')}${l.days.length > 1 ? ' → ' + esc(l.days[l.days.length - 1]) : ''}</small></div>
        <div class="prw-num"><b>${qtyF(l.qty)} ${esc(l.uom)}</b><small>${l.priced ? `${money(l.rate)} → ${money(l.amount)}` : 'no rate yet'}</small></div>
        ${l.priced ? '' : `<button type="button" class="prw-btn sm ghost" onclick="window._prFieldRate('${g.gangId}', '${encodeURIComponent(l.code)}', '${encodeURIComponent(l.description)}', '${encodeURIComponent(l.uom)}')">Add to Work Order</button>`}
      </div>`).join('')}</div>`).join('')}</section>`;
}
/** Price unrated field work in one step: adds a work-order line for that sub contractor and item. */
window._prFieldRate = function (gangId, code, desc, uom) {
  [code, desc, uom] = [code, desc, uom].map(decodeURIComponent);
  const v = prompt(`Agreed rate for "${desc}" per ${uom || 'unit'} (${gangName(gangId)}):`); if (v == null) return;
  const rate = N(v); if (!(rate > 0)) { showToast('Enter a rate above zero', 'error'); return; }
  const qty = logs().filter(m => m.gangId === gangId && m.src === 'dpr' && !m.billId && itemKeyOf(m.boqCode) === itemKeyOf(code)).reduce((t, m) => t + measureQty(m), 0);
  const line = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), code, description: desc, unit: uom || 'Nos', qty, rate, amount: Math.round(qty * rate * 100) / 100 };
  // Added to this contractor's draft WO if there is one, else a new draft WO (a variation to sign).
  let wo = projectWos().find(w => w.gangId === gangId && w.status === 'draft');
  if (wo) { wo.lines.push(line); Object.assign(wo, woTotals(wo.lines, wo.taxPct, wo.taxMode)); }
  else {
    const g = (state.labourContractors || []).find(x => x.id === gangId) || {};
    wo = window.stampCreate({ id: 'wo_' + line.id, projectId: pid(), woNo: nextWoNo(arr('workOrders')), date: today(), status: 'draft', gangId, workType: 'labour',
      scope: 'Work recorded in the Daily Progress Report', exclusions: '', provides: { material: 'company', water: 'company', power: 'company', tools: 'sub' },
      party: { name: g.name || '', address: g.address || '', phone: g.phone || '', gstin: g.gstin || '', pan: g.pan || '' },
      lines: [line], taxPct: 0, taxMode: 'extra', ...woTotals([line], 0, 'extra'), schedule: { start: today(), end: '', milestones: [] },
      payment: defaultPayment(), terms: defaultTerms(), customTerms: [] });
    arr('workOrders').push(wo);
  }
  syncRates(wo);
  logs().filter(m => m.gangId === gangId && !m.billId && itemKeyOf(m.boqCode) === itemKeyOf(code)).forEach(p => {
    const m = arr('workMeasurements').find(x => x.id === p.id); if (m) Object.assign(m, { rateId: rateIdFor(line.id), woId: wo.id, woLineId: line.id });
  });
  saveAllData(); showToast(`${desc} added to ${wo.woNo} (draft) at ${money(rate)} / ${uom || 'unit'}`, 'success'); rerender();
};
window._prBillForm = function (gangId, fromDate) {
  const gs = gangs(); if (!gs.length) { showToast('No sub contractors yet', 'error'); return; }
  const last = gid => mine('labourBills').filter(b => b.gangId === gid && b.status !== 'cancelled').map(b => b.to).sort().pop();
  const from = fromDate || (gangId && last(gangId) ? addDays(last(gangId), 1) : addDays(today(), -6));
  openFormModal('Generate labour bill', `
    <div style="grid-column:1/-1"><label style="${FS_LABEL}">Sub contractor</label><select id="prbGang" style="${FS_INPUT}" onchange="window._prBillPreview()">${gs.map(g => `<option value="${g.id}" ${g.id === gangId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div><label style="${FS_LABEL}">From</label><input id="prbFrom" type="date" value="${from}" style="${FS_INPUT}" onchange="window._prBillPreview()"></div>
    <div><label style="${FS_LABEL}">To</label><input id="prbTo" type="date" value="${today()}" style="${FS_INPUT}" onchange="window._prBillPreview()"></div>
    <div id="prbPreview" style="grid-column:1/-1"></div>`,
    { grid: 2, width: 680, onSave: 'window._prBillSave()', saveLabel: 'Certify & approve' });
  window._prBillPreview();
};
function _billDraft() {
  const v = id => document.getElementById(id)?.value || '';
  const gangId = v('prbGang'), from = v('prbFrom'), to = v('prbTo');
  const pending = unbilledLogs(logs(), gangId, from, to);
  const lines = draftBillLines(pending, rates()).map((l, i) => ({ ...l, key: 'l' + i }));
  return { gangId, from, to, pending, lines, unpriced: pending.filter(m => !m.rateId) };
}
/** Certified lines + deductions as currently entered in the bill form. */
function _billFinal(d) {
  const cq = {}; document.querySelectorAll('#prbPreview input[data-cq]').forEach(i => { cq[i.dataset.cq] = i.value; });
  const lines = certifyLines(d.lines, cq), gross = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const ded = {}; ['retention', 'advance', 'material', 'tds', 'other'].forEach(k => { ded[k] = Math.max(0, N(document.getElementById('prbD_' + k)?.value)); });
  ded.otherNote = document.getElementById('prbD_note')?.value?.trim() || '';
  return { lines, gross, deductions: ded, net: netOf(gross, ded) };
}
window._prBillRecalc = function (resuggest) {
  const d = _billDraft(); if (!d.lines.length) return;
  if (resuggest) {   // certified quantities changed → suggest deductions again for the new gross
    const { gross } = _billFinal(d), c = contractorContext(d.gangId);
    const s = billDeductions({ gross, wo: c.wo, prior: c.bills, advanceGiven: c.advanceGiven, materialPending: c.materialPending, tdsPct: c.tdsPct });
    ['retention', 'advance', 'material', 'tds'].forEach(k => { const el = document.getElementById('prbD_' + k); if (el) el.value = s[k]; });
  }
  const f = _billFinal(d);
  const g = document.getElementById('prbGross'); if (g) g.textContent = money(f.gross);
  const n = document.getElementById('prbNet'); if (n) n.textContent = money(f.net);
  d.lines.forEach(l => { const el = document.getElementById('prbAmt_' + l.key); const q = document.querySelector(`#prbPreview input[data-cq="${l.key}"]`); if (el && q) el.textContent = money(Math.max(0, N(q.value)) * l.rate); });
};
window._prBillPreview = function () {
  const d = _billDraft(), box = document.getElementById('prbPreview'); if (!box) return;
  const gross = d.lines.reduce((s, l) => s + l.amount, 0);
  const c = d.lines.length ? contractorContext(d.gangId) : null;
  const sug = c ? billDeductions({ gross, wo: c.wo, prior: c.bills, advanceGiven: c.advanceGiven, materialPending: c.materialPending, tdsPct: c.tdsPct }) : {};
  const dIn = (k, l, hint) => `<label class="prb-d"><span>${l}${hint ? `<small>${hint}</small>` : ''}</span><input id="prbD_${k}" type="number" min="0" step="any" value="${N(sug[k])}" oninput="window._prBillRecalc()"></label>`;
  const p = c?.wo?.payment || {};
  box.innerHTML = d.lines.length ? `<table class="prw-table"><thead><tr><th>BOQ item</th><th>Claimed</th><th>Certified</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
      ${d.lines.map(l => `<tr><td><b>${isNonBoq(l.boqCode) ? 'Non-BOQ' : esc(l.boqCode)}</b> ${esc(l.description)}<small>${l.logIds.length} log${l.logIds.length === 1 ? '' : 's'}</small></td><td>${qtyF(l.qty)} ${esc(l.uom)}</td>
        <td><input class="prb-cq" type="number" min="0" step="any" data-cq="${l.key}" value="${l.qty}" aria-label="Certified quantity" oninput="window._prBillRecalc(true)"></td><td>${money(l.rate)}</td><td><b id="prbAmt_${l.key}">${money(l.amount)}</b></td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="4">Gross (certified)</td><td><b id="prbGross">${money(gross)}</b></td></tr></tfoot></table>
      <div class="prb-ded"><b>Deductions</b>${c?.wo ? `<small>from ${esc(c.wo.woNo)} payment conditions</small>` : '<small>no work order — enter any deductions by hand</small>'}
        ${dIn('retention', 'Retention', N(p.retentionPct) ? `${N(p.retentionPct)}%${N(p.retentionCapPct) ? `, cap ${N(p.retentionCapPct)}% of WO` : ''}` : '')}
        ${dIn('advance', 'Advance recovery', c?.advanceGiven ? `${money(c.advanceGiven)} advance paid` : '')}
        ${dIn('material', 'Material recovery', c?.materialPending ? `${money(c.materialPending)} excess material` : '')}
        ${dIn('tds', 'TDS', c?.tdsPct ? `${c.tdsPct}%` : '')}
        ${dIn('other', 'Other (penalty, damage…)', '')}
        <label class="prb-d"><span>Reason for other</span><input id="prbD_note" type="text" maxlength="80"></label>
        <div class="prb-net">Net payable <b id="prbNet">${money(sug.net ?? gross)}</b></div></div>
      ${d.unpriced.length ? `<p class="prw-hint warn">${d.unpriced.length} log${d.unpriced.length === 1 ? ' has' : 's have'} no rate for this sub contractor and ${d.unpriced.length === 1 ? 'is' : 'are'} left out — add the item to a work order.</p>` : ''}
      <p class="prw-hint">Certify &amp; approve records you as certifier, makes the net payable on ${esc(nextPayDay(today(), payDay()))} (your labour pay day) and locks these logs. <button type="button" class="prw-link" onclick="window._prBillSave(true)">Save as draft instead</button></p>`
    : `<div class="prw-empty"><b>Nothing to bill</b><span>No unbilled, priced work for this sub contractor in these dates.</span></div>`;
};
window._prBillSave = function (asDraft) {
  const d = _billDraft();
  if (!d.lines.length) { showToast('Nothing to bill in this period', 'error'); return; }
  const f = _billFinal(d);
  if (f.net < 0) { showToast('Deductions are more than the bill — reduce them', 'error'); return; }
  const id = 'lb_' + Date.now();
  const bill = window.stampCreate({ id, billNo: nextNo(mine('labourBills').filter(b => b.type !== 'final'), 'billNo', 'LB-'), projectId: pid(), gangId: d.gangId, from: d.from, to: d.to, date: today(), status: 'draft',
    lines: f.lines, gross: f.gross, deductions: f.deductions, net: f.net, woId: contractorContext(d.gangId).wo?.id || '' });
  if (!asDraft) { bill.certifiedBy = who(); bill.certifiedAt = new Date().toISOString(); }
  arr('labourBills').push(bill);
  const ids = new Set(d.lines.flatMap(l => l.logIds));
  arr('workMeasurements').forEach(m => { if (ids.has(m.id)) { m.billId = id; if (!m.rateId) m.rateId = d.pending.find(x => x.id === m.id)?.rateId || ''; } });
  if (!asDraft) _approve(bill);
  saveAllData(); closeFormModal();
  showToast(`${bill.billNo} ${asDraft ? 'saved as draft' : 'certified & approved'} — ${money(bill.net)} net`, 'success'); _tab = 'bills'; rerender();
};
function _approve(b) {
  b.status = 'approved'; b.approvedBy = who(); b.approvedAt = new Date().toISOString(); b.dueDate = nextPayDay(today(), payDay());
  const ids = new Set((b.lines || []).flatMap(l => l.logIds || []));
  arr('workMeasurements').forEach(m => { if (ids.has(m.id)) { m.approved = true; m.approvedBy = b.approvedBy; m.approvedAt = b.approvedAt; } });
}
window._prBillApprove = function (id) { const b = mine('labourBills').find(x => x.id === id); if (!b) return; b.certifiedBy = b.certifiedBy || who(); b.certifiedAt = b.certifiedAt || new Date().toISOString(); _approve(b); saveAllData(); showToast(`${b.billNo} approved — due ${b.dueDate}`, 'success'); rerender(); };
window._prBillCancel = function (id) {
  const b = mine('labourBills').find(x => x.id === id); if (!b || !confirm(`Cancel ${b.billNo}? Its work goes back to unbilled.`)) return;
  b.status = 'cancelled';
  arr('workMeasurements').forEach(m => { if (m.billId === id) { delete m.billId; m.approved = false; } });
  saveAllData(); rerender();
};
/** Pay through the Payments screen (account or petty cash), pre-filled with the group, amount and bill number. */
window._prBillPay = function (id) {
  const b = billSettlement(mine('labourBills'), state).find(x => x.id === id); if (!b) return;
  window._pmtStart?.('out', { payeeType: 'contractor', id: b.gangId });
  setTimeout(() => {
    const a = document.getElementById('pmtAmt'); if (a) { a.value = b.open; a.dispatchEvent(new Event('input', { bubbles: true })); }
    const r = document.getElementById('pmtRef'); if (r) r.value = b.billNo;
  }, 60);
};

// ── BOQ Labour Cost Analysis ─────────────────────────────────────────────────
function _report() {
  const measured = {};
  (state.sheets || []).filter(s => s.projectId === pid()).forEach(s => (s.entries || []).forEach(e => { if (e.code) measured[e.code] = (measured[e.code] || 0) + N(e.qty); }));
  const rows = boqLabourReport({ boq: boqItems(), rates: rates(), logs: logs(), bills: mine('labourBills'), S: state, budget: budgets(), measured, gangName });
  return { rows, t: reportTotals(rows) };
}
function _reportView() {
  const { rows, t } = _report();
  if (!rows.length) return `<div class="prw-empty"><b>No BOQ for this project</b><span>Add the BOQ, then work orders — labour cost per item shows here.</span></div>`;
  const vcls = v => (v == null ? '' : v < 0 ? 'neg' : 'pos');
  return `<div class="prw-bar"><p><b>BOQ Labour Cost Analysis</b> — labour paid per BOQ item against your labour budget.</p>
      <button type="button" class="prw-btn" onclick="window._prReportPdf()">⬇ PDF</button></div>
    <div class="prw-kpis">
      <div><span>Labour cost to date</span><b>${money(t.cost)}</b><small>work done × agreed rates</small></div>
      <div><span>Paid to labour</span><b>${money(t.paid)}</b><small>${money(t.billed)} billed</small></div>
      <div><span>Budget for work done</span><b>${money(t.budgetDone)}</b><small>${t.unbudgeted ? `${t.unbudgeted} item${t.unbudgeted === 1 ? '' : 's'} without a budget` : 'all items budgeted'}</small></div>
      <div><span>${t.variance >= 0 ? 'Labour saving' : 'Labour overrun'}</span><b class="${vcls(t.variance)}">${money(Math.abs(t.variance))}</b><small>budget − cost, budgeted items</small></div>
    </div>
    <div class="prw-scroll"><table class="prw-table rep"><thead><tr>
      <th>BOQ item</th><th>BOQ qty</th><th>Labour budget</th><th>Done</th><th>Sub contractors</th><th>Labour cost</th><th>Paid</th><th>Variance</th></tr></thead><tbody>
      ${rows.map(r => `<tr>
        <td class="rep-item"><b>${esc(r.code)}</b> ${esc(r.description)}<small>BOQ value ${money(r.boqValue)}</small></td>
        <td data-l="BOQ qty">${qtyF(r.boqQty)} ${esc(r.uom)}</td>
        <td data-l="Labour budget"><label class="prw-bud">${getCurrencySymbol()}<input type="number" inputmode="decimal" min="0" step="any" value="${r.budgetRate || ''}" placeholder="—" aria-label="Labour budget per ${esc(r.uom)} for ${esc(r.code)}" onchange="window._prSetBudget('${esc(r.code)}', this.value)">/${esc(r.uom)}</label><small>${r.budget != null ? money(r.budget) + ' total' : 'set a rate'}</small></td>
        <td data-l="Done">${qtyF(r.done)} ${esc(r.uom)}<small>${r.pctDone != null ? r.pctDone + '% of BOQ' : ''}${r.untagged ? ` · ${qtyF(r.untagged)} measured, no group` : ''}</small></td>
        <td data-l="Sub contractors">${r.gangs.map(g => `<div class="prw-g">${esc(g.name)} <small>${qtyF(g.qty)} @ ${money(g.rate)}</small></div>`).join('') || '<small>—</small>'}</td>
        <td data-l="Labour cost"><b>${money(r.cost)}</b>${r.avgRate ? `<small>${money(r.avgRate)} / ${esc(r.uom)}</small>` : ''}</td>
        <td data-l="Paid">${money(r.paid)}${r.billed > r.paid ? `<small>${money(r.billed - r.paid)} due</small>` : ''}</td>
        <td data-l="Variance" class="${vcls(r.variance)}">${r.variance == null ? '<small>no budget</small>' : `<b>${r.variance < 0 ? '−' : '+'}${money(Math.abs(r.variance))}</b><small>${r.variance < 0 ? 'loss' : 'profit'}</small>`}</td>
      </tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="5" class="rep-item">Total</td><td data-l="Labour cost"><b>${money(t.cost)}</b></td><td data-l="Paid">${money(t.paid)}</td><td data-l="Variance" class="${vcls(t.variance)}"><b>${t.variance < 0 ? '−' : '+'}${money(Math.abs(t.variance))}</b></td></tr></tfoot></table></div>
    <p class="prw-hint">Variance = labour budget for the quantity done − labour cost of that quantity. "Measured, no group" is work in the measurement sheets that nobody was tagged for in the DPR.</p>`;
}
window._prSetBudget = function (code, v) {
  const p = proj(); if (!p.id) return;
  if (!p.labourBudget) p.labourBudget = {};
  if (v === '' || !(N(v) > 0)) delete p.labourBudget[code]; else p.labourBudget[code] = N(v);
  saveAllData(); rerender();
};

window._prReportPdf = function () {
  try {
    if (!window.jspdf?.jsPDF) return showToast('PDF library not loaded — refresh', 'error');
    const { rows, t } = _report(); const cur = getPdfCurrency();
    const m = v => (N(v) < 0 ? '-' : '') + cur + Math.round(Math.abs(N(v))).toLocaleString('en-IN');
    const doc = new window.jspdf.jsPDF('l', 'mm', 'a4');
    const pw = doc.internal.pageSize.getWidth(), ml = 12;
    let y = getCompanyHeaderForPDF(doc);
    doc.setFillColor(23, 37, 84); doc.rect(ml, y, pw - ml * 2, 9, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text('BOQ LABOUR COST ANALYSIS', pw / 2, y + 6, { align: 'center' });
    y += 13; doc.setTextColor(0); doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text(`Project: ${proj().name || '—'}    As on: ${today()}    Labour cost ${m(t.cost)} · Paid ${m(t.paid)} · Budget for work done ${m(t.budgetDone)} · Variance ${m(t.variance)}`, ml, y); y += 4;
    doc.autoTable({
      startY: y + 2, theme: 'grid', margin: { left: ml, right: ml },
      head: [['BOQ item', 'BOQ qty', 'BOQ value', 'Labour budget', 'Done', 'Sub contractors', 'Labour cost', 'Paid', 'Variance']],
      body: rows.map(r => [`${r.code} ${r.description}`, `${qtyF(r.boqQty)} ${r.uom}`, m(r.boqValue), r.budget != null ? `${m(r.budget)}\n@ ${m(r.budgetRate)}/${r.uom}` : '—',
        `${qtyF(r.done)} ${r.uom}${r.pctDone != null ? `\n${r.pctDone}%` : ''}`, r.gangs.map(g => `${g.name}: ${qtyF(g.qty)} @ ${m(g.rate)}`).join('\n') || '—',
        m(r.cost), m(r.paid), r.variance == null ? 'no budget' : (r.variance < 0 ? 'Loss ' : 'Profit ') + m(Math.abs(r.variance))]),
      foot: [['Total', '', m(t.boqValue), m(t.budget), '', '', m(t.cost), m(t.paid), m(t.variance)]],
      styles: { fontSize: 8, cellPadding: 1.8, lineColor: [203, 213, 225], lineWidth: 0.1, valign: 'top' },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      footStyles: { fillColor: [255, 243, 234], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 62 }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { cellWidth: 52 }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' } },
      didParseCell: d => { if (d.section === 'body' && d.column.index === 8) { const r = rows[d.row.index]; if (r && r.variance != null) d.cell.styles.textColor = r.variance < 0 ? [185, 28, 28] : [4, 120, 87]; } },
    });
    doc.setFontSize(7.5); doc.setTextColor(90);
    doc.text('Variance = labour budget for the quantity done - labour cost of that quantity (work done x agreed piece rates).', ml, doc.lastAutoTable.finalY + 6);
    mobileSavePDF(doc, `BOQ-Labour-Cost-${(proj().name || 'project').replace(/[\\/]/g, '-')}.pdf`);
  } catch (e) { console.error('BOQ labour PDF failed:', e); showToast('PDF error: ' + (e.message || e), 'error'); }
};

window._prBillPdf = function (id) {
  try {
    if (!window.jspdf?.jsPDF) return showToast('PDF library not loaded — refresh', 'error');
    const b = mine('labourBills').find(x => x.id === id); if (!b) return;
    const s = billSettlement([b], state)[0];
    const cur = getPdfCurrency(), m = v => cur + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
    const doc = new window.jspdf.jsPDF('p', 'mm', 'a4');
    const pw = doc.internal.pageSize.getWidth(), ml = 14;
    let y = getCompanyHeaderForPDF(doc);
    doc.setFillColor(23, 37, 84); doc.rect(ml, y, pw - ml * 2, 9, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text('LABOUR BILL (PIECE-RATE)', pw / 2, y + 6, { align: 'center' });
    y += 14; doc.setTextColor(0); doc.setFontSize(9);
    [[`Bill No: ${b.billNo}`, `Date: ${b.date}`], [`Sub contractor: ${gangName(b.gangId)}`, `Period: ${b.from} to ${b.to}`], [`Project: ${proj().name || '—'}`, `Status: ${b.status === 'approved' ? (s?.state === 'paid' ? 'Paid' : 'Approved') : b.status}`]]
      .forEach(([l, r]) => { doc.text(l, ml, y); doc.text(r, pw - ml, y, { align: 'right' }); y += 5; });
    doc.autoTable({
      startY: y + 2, theme: 'grid', margin: { left: ml, right: ml },
      head: [['BOQ item', 'Work', 'Claimed', 'Certified', 'Unit', 'Rate', 'Amount']],
      body: (b.lines || []).map(l => [isNonBoq(l.boqCode) ? 'Non-BOQ' : (l.boqCode || ''), l.description, qtyF(l.claimedQty ?? l.qty), qtyF(l.qty), l.uom, m(l.rate), m(l.amount)]),
      foot: [['', 'Gross', '', '', '', '', m(b.gross)],
        ...[['retention', 'Less retention'], ['advance', 'Less advance recovery'], ['material', 'Less material recovery'], ['tds', 'Less TDS'], ['other', 'Less other' + (b.deductions?.otherNote ? ` (${b.deductions.otherNote})` : '')]]
          .filter(([k]) => N(b.deductions?.[k])).map(([k, l]) => ['', l, '', '', '', '', '- ' + m(b.deductions[k])]),
        ['', 'Net payable', '', '', '', '', m(payableOf(b))],
        ...(s && s.paid ? [['', 'Paid', '', '', '', '', m(s.paid)], ['', 'Balance due', '', '', '', '', m(s.open)]] : [])],
      styles: { fontSize: 9, cellPadding: 2, lineColor: [203, 213, 225], lineWidth: 0.1 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42] }, footStyles: { fillColor: [255, 243, 234], textColor: [15, 23, 42] },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    });
    y = doc.lastAutoTable.finalY + 18;
    doc.setFontSize(8.5); doc.line(ml, y, ml + 60, y); doc.line(pw - ml - 60, y, pw - ml, y);
    doc.text(`Certified & approved by${b.approvedBy ? ': ' + (b.certifiedBy || b.approvedBy) : ''}`, ml, y + 4); doc.text('Received by (sub contractor)', pw - ml - 60, y + 4);
    mobileSavePDF(doc, `${b.billNo}-${gangName(b.gangId).replace(/[\\/]/g, '-')}.pdf`);
  } catch (e) { console.error('Labour bill PDF failed:', e); showToast('PDF error: ' + (e.message || e), 'error'); }
};

// Keep an open Piece-Rate screen current when data changes (a DPR saved, a payment recorded).
window.addEventListener('tss:data-saved', () => { if (!document.getElementById('tssFormModal')) rerender(); });
