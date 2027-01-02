/**
 * workerProfile.js — one full-screen Worker Profile, opened from Labour Master (or a worker's menu).
 *
 *   window.openWorkerProfile(id)   cards · tasks & activities · totals & payments (+ statement PDF/Excel)
 *                                  · PPE issued (issue / return / replace) · tools issued (issue / return)
 *   window._wpClose()              Back closes it (mobileShell.handleBack)
 *   window._wpRefresh()            re-render after Tools / sync changes
 *
 * Everything is read from where it already lives (workerProfileCalc.js, tested). The only new
 * records are the worker's own assigned tasks (state.workerTasks) and PPE issues (state.labourPPE).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getPdfCurrency } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { formatNumber2 } from './format.js?v=1.0.1';
import { TASK_STATUS, PPE_ITEMS, workerStart, workerTasks, workerPPE, workerTools, workerMoney, workerCards, workerStatement, workerHistory, HISTORY_KINDS } from './workerProfileCalc.js?v=1.0.1';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const n2 = v => formatNumber2(v || 0, (state.currencySettings || {}).locale || 'en-IN');
const nq = v => (Math.round(N(v) * 100) / 100).toLocaleString('en-IN');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '—';
const cur = () => { try { return window.getCurrencySymbol?.() || '₹'; } catch { return '₹'; } };
const proj = id => (state.projects || []).find(p => p.id === id)?.name || '';

let _ctx = null; // { id, from, to }
let _hist = 'all'; // History filter: all | ppe | tool | money | rate
const W = () => (state.labourMaster || []).find(x => x.id === _ctx?.id);
const range = () => ({ from: _ctx.from || '', to: _ctx.to || '' });

window.openWorkerProfile = function (id) {
  if (!(state.labourMaster || []).some(x => x.id === id)) return;
  const d = new Date();
  _ctx = { id, from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`, to: today(), q: 'm' };
  _render();
  document.getElementById('wpSheet')?.querySelector('.pst-body')?.scrollTo(0, 0);
};
window._wpClose = function () {
  const h = document.getElementById('wpSheet'); if (!h) return false;
  h.remove(); document.body.classList.remove('wp-open'); _ctx = null; return true;
};
window._wpRefresh = function () { if (_ctx && document.getElementById('wpSheet')) { if (!W()) return window._wpClose(); _render(); } };
window._wpHist = function (k) { _hist = k; _render(); };
window._wpRange = function (k) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const fy = (m >= 3 ? y : y - 1) + '-04-01';
  const r = { m: [iso(new Date(y, m, 1)), today()], pm: [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))], fy: [fy, today()], all: [workerStart(state, _ctx.id), today()] }[k];
  if (r) { _ctx.from = r[0]; _ctx.to = r[1]; _ctx.q = k; }
  _render();
};
window._wpDates = function () {
  const f = document.getElementById('wpFrom')?.value || '', t = document.getElementById('wpTo')?.value || '';
  if (f && t && f > t) { showToast('From date is after To date', 'error'); return; }
  _ctx.from = f; _ctx.to = t; _ctx.q = ''; _render();
};

function _render() {
  const w = W(); if (!w) return;
  const r = range(), c = workerCards(state, w.id, r), m = workerMoney(state, w.id, r);
  const tasks = workerTasks(state, w.id, r), ppe = workerPPE(state, w.id), tl = workerTools(state, w.id);
  const hist = workerHistory(state, w.id, { kind: _hist });
  const ctr = (state.labourContractors || []).find(x => x.id === w.contractorId);
  const active = !w.status || w.status === 'Active';
  const wage = (w.compType || 'DAILY_WAGE') === 'PIECE_RATE' ? 'Piece rate' : 'Daily wage';
  const facts = [['Trade', w.trade], ['Phone', w.phone], ['Site', proj(w.projectId)], ['Sub contractor', ctr?.name], ['Wage', `${wage}${N(w.dayRate) ? ` · ${cur()}${nq(w.dayRate)}/day` : ''}`],
    ['Aadhaar', w.aadhar ? '•••• ' + String(w.aadhar).slice(-4) : ''], ['PAN', w.pan ? String(w.pan).toUpperCase() : ''], ['Emergency', [w.emergName, w.emergPhone].filter(Boolean).join(' · ')]]
    .filter(([, v]) => v);
  const card = (k, v, sub = '', cls = '') => `<div class="${cls}"><small>${k}</small><b>${v}</b>${sub ? `<i>${sub}</i>` : ''}</div>`;
  const chip = (k, l) => `<button type="button" class="dl-chip${_ctx.q === k ? ' on' : ''}" onclick="window._wpRange('${k}')">${l}</button>`;

  const taskRows = tasks.map(t => `<tr${t.own ? ` class="wp-tap" onclick="window._wpTask('${t.id}')"` : ''}>
      <td data-l="Date">${nice(t.date)}</td><td data-l="Site / location">${esc([t.site, t.location].filter(Boolean).join(' · ') || '—')}</td>
      <td data-l="Task / activity">${esc(t.activity)}<small>${esc(t.src)}${t.crew ? ' · crew total' : ''}</small></td>
      <td class="n" data-l="Qty given">${t.given == null ? '—' : nq(t.given) + ' ' + esc(t.unit)}</td><td class="n" data-l="Qty done">${t.done == null ? '—' : nq(t.done) + ' ' + esc(t.unit)}</td>
      <td data-l="Status"><span class="wp-st wp-${esc(String(t.status).toLowerCase().replace(/\s+/g, '-'))}">${esc(t.status)}</span></td></tr>`).join('');

  const pay = [['Wages earned', m.earned], ['Paid (cash / bank)', m.paid], ['Advances', m.advance], ['Deductions', m.deduction]];
  const ppeRows = ppe.map(p => `<tr><td data-l="Item">${esc(p.item)}</td><td class="n" data-l="Qty">${nq(p.qty)}</td><td data-l="Size / condition">${esc([p.size, p.condition].filter(Boolean).join(' · ') || '—')}</td>
      <td data-l="Issued">${nice(p.date)}</td><td data-l="Returned / replaced">${p.returnedDate ? nice(p.returnedDate) : '—'}</td>
      <td data-l="Status"><span class="wp-st wp-${p.status.toLowerCase()}">${p.status}</span>${p.status === 'Issued' ? `<span class="wp-acts"><button type="button" class="sp-btn ghost sm" onclick="window._wpPpeReturn('${p.recId}')">Return</button><button type="button" class="sp-btn ghost sm" onclick="window._wpPpeReplace('${p.recId}')">Replace</button></span>` : ''}</td></tr>`).join('');
  const toolNow = tl.current.map(t => `<tr><td data-l="Tool">${esc(t.name)}<small>${esc(t.code)}</small></td><td data-l="Site">${esc(t.site || '—')}</td><td data-l="Issued">${nice(t.since)}</td><td data-l="Condition">In use</td><td data-l="Returned">—</td>
      <td data-l="Status"><span class="wp-st wp-issued">Issued</span><span class="wp-acts"><button type="button" class="sp-btn ghost sm" onclick="window._tlReturn('${t.toolId}')">Return</button></span></td></tr>`).join('');
  const toolPast = tl.history.filter(h => h.status === 'Returned').map(t => `<tr><td data-l="Tool">${esc(t.name)}<small>${esc(t.code)}</small></td><td data-l="Site">${esc(t.site || '—')}</td><td data-l="Issued">${nice(t.issued)}</td><td data-l="Condition">${esc(t.condition || '—')}</td><td data-l="Returned">${nice(t.returned)}</td><td data-l="Status"><span class="wp-st wp-returned">Returned</span></td></tr>`).join('');

  let host = document.getElementById('wpSheet');
  if (!host) { host = document.createElement('div'); host.id = 'wpSheet'; host.className = 'pst-sheet wp-sheet'; host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true'); document.body.appendChild(host); }
  const keep = host.querySelector('.pst-body')?.scrollTop || 0;
  host.innerHTML = `<header class="pst-bar"><button type="button" class="pst-x" aria-label="Close profile" onclick="window._wpClose()">←</button>
      <div><b>${esc(w.name)}</b><small>${esc([w.labourCode, w.trade, active ? 'Active' : 'Inactive'].filter(Boolean).join(' · '))}</small></div>
      <button type="button" class="pst-edit" onclick="window.openLabourModal?.('${w.id}')">Edit</button></header>
    <div class="pst-body">
      <section class="wp-head">
        ${w.photo ? `<img src="${esc(w.photo)}" alt="">` : `<span class="wp-av">${esc((w.name || '?').charAt(0).toUpperCase())}</span>`}
        <dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>
      <section class="wp-range">${chip('m', 'This month')}${chip('pm', 'Last month')}${chip('fy', 'This FY')}${chip('all', 'All time')}
        <span class="wp-dates"><input id="wpFrom" type="date" value="${esc(_ctx.from)}" onchange="window._wpDates()" aria-label="From"><span>–</span><input id="wpTo" type="date" value="${esc(_ctx.to)}" onchange="window._wpDates()" aria-label="To"></span></section>
      <section class="pst-cards wp-cards">
        ${card('Days worked', nq(c.days), `${c.present} P${c.half ? ` · ${c.half} H` : ''}${c.otHours ? ` · ${nq(c.otHours)} h OT` : ''}`)}
        ${card('Tasks assigned', c.tasks)}
        ${card('Qty given vs done', `${nq(c.qtyGiven)} / ${nq(c.qtyDone)}`, c.qtyGiven ? Math.round(c.qtyDone / c.qtyGiven * 100) + '% done' : 'own tasks')}
        ${card('Total earned', cur() + n2(c.earned))}
        ${card('Paid / given', cur() + n2(c.given), c.advance ? `incl. ${cur()}${n2(c.advance)} advance` : '')}
        ${card('Balance due', cur() + n2(c.balance), c.balance < 0 ? 'over-paid' : 'to pay', 'pst-close')}
        ${card('Active PPE', nq(c.ppe), 'items with worker')}
        ${card('Active tools', c.tools, 'tools in hand')}</section>

      <section class="wp-sec"><header><h3>Tasks &amp; activities</h3><button type="button" class="sp-btn sm" onclick="window._wpTask()">+ Assign task</button></header>
        <div class="pst-tw"><table class="pst-t"><thead><tr><th>Date</th><th>Site / location</th><th>Task / activity</th><th class="n">Qty given</th><th class="n">Qty done</th><th>Status</th></tr></thead>
          <tbody>${taskRows || `<tr class="pst-none"><td colspan="6">No tasks in this period. Assign one, or log work for this worker's crew in the Daily Report.</td></tr>`}</tbody></table></div>
        <p class="pst-hint">Tap an assigned task to update qty done or status. Daily Report and sub contractor rows show the crew's total for the day.</p></section>

      <section class="wp-sec"><header><h3>Totals &amp; payments</h3><span class="wp-acts"><button type="button" class="sp-btn sm" onclick="window._wpPdf()">Statement PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._wpExcel()">Excel</button></span></header>
        <div class="wp-att"><div><small>Present</small><b>${m.present}</b></div><div><small>Half days</small><b>${m.half}</b></div><div><small>Absent</small><b>${m.absent ?? 0}</b></div><div><small>OT hours</small><b>${nq(m.otHours)}</b></div></div>
        <div class="pst-tw"><table class="pst-t wp-pay"><tbody>${pay.map(([k, v]) => `<tr><td>${k}</td><td class="n">${cur()}${n2(v)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Net balance due</td><td class="n b">${cur()}${n2(m.balance)}</td></tr></tfoot></table></div>
        <div class="wp-btns"><button type="button" class="sp-btn ghost sm" onclick="window.openLabourPaymentModal?.('${w.id}')">Pay</button><button type="button" class="sp-btn ghost sm" onclick="window.openLabourWorkerPanel?.('${w.id}')">Payments &amp; attendance</button></div></section>

      <section class="wp-sec"><header><h3>PPE issued</h3><button type="button" class="sp-btn sm" onclick="window._wpPpeIssue()">Issue PPE</button></header>
        <div class="pst-tw"><table class="pst-t"><thead><tr><th>Item</th><th class="n">Qty</th><th>Size / condition</th><th>Issued</th><th>Returned / replaced</th><th>Status</th></tr></thead>
          <tbody>${ppeRows || `<tr class="pst-none"><td colspan="6">No PPE issued yet.</td></tr>`}</tbody></table></div></section>

      <section class="wp-sec"><header><h3>Tools issued</h3><button type="button" class="sp-btn sm" onclick="window._wpToolIssue()">Issue tool</button></header>
        <div class="pst-tw"><table class="pst-t"><thead><tr><th>Tool</th><th>Site</th><th>Issued</th><th>Condition</th><th>Returned</th><th>Status</th></tr></thead>
          <tbody>${toolNow + toolPast || `<tr class="pst-none"><td colspan="6">No tools issued yet.</td></tr>`}</tbody></table></div>
        <p class="pst-hint">Issue and return update the Tools register, so stock status stays the same everywhere.</p></section>

      <section class="wp-sec" id="wpHistory"><header><h3>History</h3><span class="wp-acts">${HISTORY_KINDS.map(([k, l]) => `<button type="button" class="dl-chip${_hist === k ? ' on' : ''}" onclick="window._wpHist('${k}')">${l}</button>`).join('')}</span></header>
        ${hist.length ? `<ol class="wp-hist">${hist.map(e => `<li><span class="wp-hi">${e.icon}</span><div><b>${esc(e.title)}</b>${e.detail ? `<small>${esc(e.detail)}</small>` : ''}<i>${nice(e.date)}${e.by ? ' · by ' + esc(e.by) : ''}</i></div>${e.amount != null ? `<em class="${e.amount < 0 ? 'neg' : ''}">${e.amount < 0 ? '−' : ''}${cur()}${n2(Math.abs(e.amount))}</em>` : ''}</li>`).join('')}</ol>`
          : '<p class="pst-hint">Nothing recorded here yet.</p>'}
        <p class="pst-hint">Everything given to or recorded for this worker, across all dates: rate, PPE, tools, payments, advances and deductions.</p></section>
    </div>`;
  document.body.classList.add('wp-open');
  if (keep) host.querySelector('.pst-body').scrollTop = keep;
}

/* ── Tasks ─────────────────────────────────────────────────────────────── */
window._wpTask = function (taskId) {
  const w = W(); if (!w) return;
  const t = taskId ? (state.workerTasks || []).find(x => x.id === taskId) : null;
  const pid = t?.projectId || w.projectId || state.currentProjectId;
  const locs = (state.planLocations || []).filter(l => l.projectId === pid);
  const acts = [...new Set((state.planActivities || []).filter(a => a.projectId === pid).map(a => a.name).filter(Boolean))];
  const projs = (state.projects || []).filter(p => !p.archived);
  openFormModal(t ? 'Update task' : `Assign task · ${esc(w.name)}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f">Date<input id="wptDate" type="date" value="${esc(t?.date || today())}"></label>
      <label class="sp-f">Site<select id="wptProj">${projs.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div>
    <label class="sp-f">Location<input id="wptLoc" list="wptLocL" value="${esc(t?.location || '')}" placeholder="e.g. Block A · 2nd floor"></label>
    <datalist id="wptLocL">${locs.map(l => `<option value="${esc(l.name)}">`).join('')}</datalist>
    <label class="sp-f">Task / activity<input id="wptAct" list="wptActL" value="${esc(t?.activity || '')}" placeholder="e.g. Brickwork 230 mm"></label>
    <datalist id="wptActL">${acts.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
    <div class="sp-3"><label class="sp-f">Qty given<input id="wptGiven" type="number" inputmode="decimal" min="0" step="any" value="${esc(t?.qtyGiven ?? '')}"></label>
      <label class="sp-f">Qty done<input id="wptDone" type="number" inputmode="decimal" min="0" step="any" value="${esc(t?.qtyDone ?? '')}"></label>
      <label class="sp-f">Unit<input id="wptUnit" value="${esc(t?.unit || '')}" placeholder="sqm"></label></div>
    <label class="sp-f">Status<select id="wptSt">${TASK_STATUS.map(s => `<option ${s === (t?.status || 'Assigned') ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    ${t ? `<button type="button" class="sp-btn ghost sm wp-del" onclick="window._wpTaskDel('${t.id}')">Delete task</button>` : ''}</div>`,
    { grid: 1, width: 460, onSave: `window._wpTaskSave('${t?.id || ''}')`, saveLabel: t ? 'Save' : 'Assign' });
};
window._wpTaskSave = function (taskId) {
  const v = id => document.getElementById(id)?.value ?? '';
  const activity = v('wptAct').trim();
  if (!activity) { showToast('Enter the task or activity', 'error'); return; }
  const given = N(v('wptGiven')), done = N(v('wptDone'));
  let status = v('wptSt');
  if (given > 0 && done >= given && status !== 'Done') status = 'Done';
  const projectId = v('wptProj'), location = v('wptLoc').trim();
  const loc = (state.planLocations || []).find(l => l.projectId === projectId && l.name === location);
  const act = (state.planActivities || []).find(a => a.projectId === projectId && a.name === activity);
  const data = { date: v('wptDate') || today(), projectId, location, locationId: loc?.id || '', activity, activityId: act?.id || '', qtyGiven: given, qtyDone: done, unit: v('wptUnit').trim(), status, updatedAt: Date.now() };
  state.workerTasks = state.workerTasks || [];
  const t = taskId && state.workerTasks.find(x => x.id === taskId);
  if (t) Object.assign(t, data);
  else { const rec = { id: 'wtk_' + Date.now(), labourId: _ctx.id, ...data }; window.stampCreate?.(rec); state.workerTasks.push(rec); }
  saveAllData(); closeFormModal(); _render();
  showToast(t ? 'Task updated' : 'Task assigned', 'success');
};
window._wpTaskDel = function (taskId) {
  if (!confirm('Delete this task?')) return;
  state.workerTasks = (state.workerTasks || []).filter(x => x.id !== taskId);
  saveAllData(); closeFormModal(); _render();
};

/* ── PPE ───────────────────────────────────────────────────────────────── */
window._wpPpeIssue = function (item = '', size = '') {
  const w = W(); if (!w) return;
  openFormModal(`Issue PPE · ${esc(w.name)}`, `<div class="sp-form">
    <label class="sp-f">Item<input id="wppItem" list="wppItemL" value="${esc(item)}" placeholder="Safety Helmet"></label>
    <datalist id="wppItemL">${PPE_ITEMS.map(i => `<option value="${i}">`).join('')}</datalist>
    <div class="sp-3"><label class="sp-f">Qty<input id="wppQty" type="number" inputmode="decimal" min="1" step="1" value="1"></label>
      <label class="sp-f">Size<input id="wppSize" value="${esc(size)}" placeholder="e.g. 8 / L"></label>
      <label class="sp-f">Condition<select id="wppCond"><option>New</option><option>Good</option><option>Used</option></select></label></div>
    <div class="sp-2"><label class="sp-f">Issue date<input id="wppDate" type="date" value="${today()}"></label>
      <label class="sp-f">Value (${esc(cur())}, optional)<input id="wppVal" type="number" inputmode="decimal" min="0" step="any" placeholder="0"></label></div>
    <p class="sp-note">Unreturned PPE value is counted in the worker's final settlement, as before.</p></div>`,
    { grid: 1, width: 440, onSave: 'window._wpPpeSave()', saveLabel: 'Issue' });
};
window._wpPpeSave = function () {
  const v = id => document.getElementById(id)?.value ?? '';
  const name = v('wppItem').trim();
  if (!name) { showToast('Pick or type the PPE item', 'error'); return; }
  const qty = Math.max(1, N(v('wppQty'))), value = N(v('wppVal'));
  const w = W();
  const rec = { id: 'ppe_' + Date.now(), labourId: w.id, date: v('wppDate') || today(), items: [{ name, qty, rate: qty ? value / qty : 0, value, size: v('wppSize').trim(), condition: v('wppCond') }], totalValue: value, returned: false, projectId: w.projectId || state.currentProjectId };
  window.stampCreate?.(rec);
  (state.labourPPE = state.labourPPE || []).push(rec);
  saveAllData(); closeFormModal(); _render(); window.renderLabourMasterList?.(); window._lmRefresh?.();
  showToast(`${name} issued to ${w.name}`, 'success');
};
window._wpPpeReturn = function (recId) {
  const rec = (state.labourPPE || []).find(p => p.id === recId); if (!rec) return;
  if (!confirm('Mark this PPE as returned?')) return;
  rec.returned = true; rec.returnedDate = today(); rec.updatedAt = Date.now();
  saveAllData(); _render(); window.renderLabourMasterList?.(); window._lmRefresh?.();
  showToast('PPE marked returned', 'success');
};
/** Replace = close the old issue as replaced, then issue the same item again. */
window._wpPpeReplace = function (recId) {
  const rec = (state.labourPPE || []).find(p => p.id === recId); if (!rec) return;
  rec.returned = true; rec.replaced = true; rec.returnedDate = today(); rec.updatedAt = Date.now();
  saveAllData(); _render(); window.renderLabourMasterList?.(); window._lmRefresh?.();
  const i = (rec.items || [])[0] || {};
  window._wpPpeIssue(i.name || '', i.size || '');
};

/* ── Tools (Tools register) ────────────────────────────────────────────── */
window._wpToolIssue = function () {
  const w = W(); if (!w) return;
  const pid = w.projectId || state.currentProjectId;
  const free = (state.toolRegister || []).filter(t => t.status === 'available' && (!pid || t.projectId === pid));
  if (!free.length) { showToast('No available tools on this site — add them in Inventory → Tools', 'warning'); return; }
  openFormModal(`Issue tool · ${esc(w.name)}`, `<div class="sp-form">
    <label class="sp-f">Tool<select id="wpTool">${free.map(t => `<option value="${t.id}">${esc(t.name)}${t.code ? ' · ' + esc(t.code) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Note (optional)<input id="wpToolNote" placeholder="e.g. for Block A shuttering"></label>
    <p class="sp-note">The tool is marked "In use" with ${esc(w.name)} in the Tools register.</p></div>`,
    { grid: 1, width: 420, onSave: 'window._wpToolSave()', saveLabel: 'Issue' });
};
window._wpToolSave = function () {
  const id = document.getElementById('wpTool')?.value;
  const note = document.getElementById('wpToolNote')?.value.trim() || '';
  if (!window._tlIssueTo?.(id, _ctx.id, note)) { showToast('Could not issue — the tool is no longer available', 'error'); return; }
  closeFormModal(); _render();
};

/* ── Worker statement (PDF / Excel) ────────────────────────────────────── */
const _file = ext => `Worker-Statement-${W()?.name || 'Worker'}-${_ctx.from || 'start'}-to-${_ctx.to || today()}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') + '.' + ext;

window._wpPdf = function () {
  if (!window.jspdf?.jsPDF) { showToast('PDF library not loaded — refresh', 'error'); return; }
  try {
    const w = W(), r = range(), st = workerStatement(state, w.id, r), m = workerMoney(state, w.id, r), c = workerCards(state, w.id, r), pc = getPdfCurrency();
    const doc = new window.jspdf.jsPDF('p', 'mm', 'a4');
    const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight(), ml = 12;
    let y = getCompanyHeaderForPDF(doc) + 2;
    doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('WORKER STATEMENT', pw / 2, y, { align: 'center' }); y += 6;
    doc.setDrawColor(203, 213, 225); doc.setLineWidth(0.2); doc.rect(ml, y, pw - 2 * ml, 18);
    doc.setFontSize(10.5); doc.text(String(w.name || ''), ml + 3, y + 6);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text([w.labourCode, w.trade, w.phone].filter(Boolean).join(' · '), ml + 3, y + 10.5);
    doc.text([proj(w.projectId) && 'Site: ' + proj(w.projectId), N(w.dayRate) ? `Rate: ${pc}${n2(w.dayRate)}/day` : ''].filter(Boolean).join('   '), ml + 3, y + 15);
    doc.text(`Period: ${nice(st.from)} to ${nice(st.to)}`, pw - ml - 3, y + 6, { align: 'right' });
    doc.text(`Days: ${c.present} P${c.half ? ` + ${c.half} H` : ''}${c.otHours ? ` · ${nq(c.otHours)} h OT` : ''}`, pw - ml - 3, y + 10.5, { align: 'right' });
    doc.text('Printed ' + nice(today()), pw - ml - 3, y + 15, { align: 'right' });
    y += 22;
    const cards = [['Wages earned', m.earned], ['Paid', m.paid], ['Advances', m.advance], ['Deductions', m.deduction], ['Balance due', m.balance]];
    const cw = (pw - 2 * ml - 4 * 3) / 5;
    cards.forEach(([k, v], i) => {
      const x = ml + i * (cw + 3);
      doc.setLineWidth(i === 4 ? 0.5 : 0.2); doc.rect(x, y, cw, 12);
      doc.setFontSize(7); doc.setTextColor(100, 116, 139); doc.setFont('helvetica', 'normal'); doc.text(k.toUpperCase(), x + 2, y + 4.2);
      doc.setFontSize(9.5); doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.text(pc + n2(v), x + 2, y + 9.4);
    });
    y += 16;
    doc.autoTable({
      startY: y, margin: { left: ml, right: ml, bottom: 16 }, theme: 'grid', showHead: 'everyPage', showFoot: 'lastPage',
      head: [['Date', 'Particulars', 'Earned', 'Paid / Given', 'Balance']],
      body: st.rows.map(x => [nice(x.date), x.particulars, x.earned ? n2(x.earned) : '', x.paid ? n2(x.paid) : '', n2(x.balance)]),
      foot: [[{ content: 'Total', colSpan: 2, styles: { halign: 'right' } }, n2(st.earned), n2(st.paid), n2(st.balance)]],
      styles: { fontSize: 8, cellPadding: 1.6, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.1 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 26, halign: 'right' }, 3: { cellWidth: 26, halign: 'right' }, 4: { cellWidth: 28, halign: 'right' } },
      didParseCell: d => { if (d.section !== 'body' && d.column.index >= 2) d.cell.styles.halign = 'right'; },
    });
    y = doc.lastAutoTable.finalY + 8;
    if (y + 30 > ph - 16) { doc.addPage(); y = 18; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
    doc.text(`Net balance due: ${pc}${n2(st.balance)}`, ml, y); y += 16;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setDrawColor(100, 116, 139);
    doc.line(ml, y, ml + 62, y); doc.line(pw - ml - 62, y, pw - ml, y);
    doc.text('For ' + ((state.companyProfile || {}).CompanyName || 'the company'), ml, y + 4); doc.text('Authorised signatory', ml, y + 8);
    doc.text('Worker: ' + (w.name || ''), pw - ml, y + 4, { align: 'right' }); doc.text('Signature / thumb & date', pw - ml, y + 8, { align: 'right' });
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(148, 163, 184);
      doc.text(`${w.name || ''} · Worker statement ${nice(st.from)} – ${nice(st.to)}`, ml, ph - 7);
      doc.text(`Page ${i} of ${pages}`, pw - ml, ph - 7, { align: 'right' });
    }
    mobileSavePDF(doc, _file('pdf'));
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};

window._wpExcel = function () {
  if (!window.XLSX) { showToast('Excel library still loading — try again in a moment', 'warning'); return; }
  try {
    const w = W(), r = range(), st = workerStatement(state, w.id, r), m = workerMoney(state, w.id, r);
    const num = v => Math.round(N(v) * 100) / 100;
    const aoa = [[(state.companyProfile || {}).CompanyName || ''], ['Worker Statement'], [],
      ['Worker:', w.name || ''], ['Code / trade:', [w.labourCode, w.trade].filter(Boolean).join(' · ')], ['Site:', proj(w.projectId)], ['Period:', `${st.from} to ${st.to}`],
      ['Present / half / OT h:', `${m.present} / ${m.half} / ${num(m.otHours)}`], [],
      ['Wages earned', num(m.earned)], ['Paid', num(m.paid)], ['Advances', num(m.advance)], ['Deductions', num(m.deduction)], ['Balance due', num(m.balance)], [],
      ['Date', 'Particulars', 'Earned', 'Paid / Given', 'Balance'],
      ...st.rows.map(x => [x.date, x.particulars, x.earned || '', x.paid || '', num(x.balance)]),
      ['', 'Total', num(st.earned), num(st.paid), num(st.balance)]];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [14, 44, 14, 14, 14].map(x => ({ wch: x }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    mobileSaveXLSX(wb, _file('xlsx'));
  } catch (e) { console.error(e); showToast('Excel error: ' + e.message, 'error'); }
};
