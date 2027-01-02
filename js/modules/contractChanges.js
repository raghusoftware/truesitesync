/**
 * contractChanges.js — Project → 🔁 Variations & Claims.
 *
 *   Register    variation orders (VO), change orders (CO), extra items (EI), claims (CL) and price
 *               escalation (PV): numbered, linked to Delays & Changes, submitted to the client,
 *               decision recorded (approved / partly / rejected / settled), time extension.
 *               Approved changes go into the project BOQ ("Approved variations") so they can be
 *               measured and billed on RA bills like any other item. Revised contract value.
 *   Escalation  price variation clause: components with share % and base index; enter the
 *               current indices and work done → escalation amount → save as a PV claim.
 *   Deposits    EMD, security deposit, performance security held by the client, release due dates,
 *               plus retention withheld on this project's bills.
 *
 * Data (synced): contractChanges, contractDeposits, pvSetup. Rules: contractChangeCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import { clientFinance } from './billingRules.js?v=1.0.0';
import {
  TYPES, isChange, STATUS, statusLabel, isDecided, isWon, isPending, DEPOSIT_KINDS, nextNo, lineAmount, linesTotal, claimed, approvedValue,
  summary, boqItemsFor, delayCandidates, priceVariation, DEFAULT_PV, depositSummary,
} from './contractChangeCalc.js?v=1.0.0';
import { contractValue } from './costCtrlCalc.js?v=1.0.0';
/** Original contract = BOQ value without the 'Approved variations' group (those are counted as changes). */
const original = () => { const p = proj(); return contractValue({ boqs: (p.boqs || []).filter(g => g.type !== 'VAR') }); };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const list = () => arr('contractChanges').filter(c => c.projectId === pid() && !c.deleted);
const byId = id => arr('contractChanges').find(c => c.id === id);
const touch = x => { x.updatedAt = new Date().toISOString(); };
const hist = (c, text) => { (c.history = c.history || []).push({ at: new Date().toISOString(), by: who(), text }); touch(c); };
const save = () => { saveAllData(); setTimeout(() => window.renderContractChanges?.(), 0); };
const modal = (title, html, label, fn, width = 640) => { window._voOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._voOk()' : '' }); };
const BADGE = { draft: '', submitted: 'warn', notified: 'warn', negotiation: 'warn', approved: 'ok', partly: 'ok', settled: 'ok', rejected: 'bad' };
const badge = c => `<span class="sp-badge ${BADGE[c.status] ?? ''}">${esc(statusLabel(c))}</span>`;

let _tab = 'reg', _type = '';

export function renderContractChanges() {
  const root = document.getElementById('voRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  const s = summary(list(), original());
  const tab = (k, l, n) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._voTab('${k}')">${l}${n ? ` <span>${n}</span>` : ''}</button>`;
  const dep = depositSummary(arr('contractDeposits').filter(d => d.projectId === pid()), today());
  root.innerHTML = `<div class="sp vo">
    <header class="sp-head"><div><h2>Variations &amp; Claims</h2><small>${esc(proj().name || '')}</small></div>
      <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._voRegPdf()">📄 PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._voXlsx()">📊 Excel</button></div></header>
    <div class="cc-kpis">
      <div class="cc-kpi"><small>Original contract</small><b>${money(s.original)}</b><span>BOQ value</span></div>
      <div class="cc-kpi ok"><small>Approved changes</small><b>${money(s.approvedChanges)}</b><span>VO · CO · extra items</span></div>
      <div class="cc-kpi ok"><small>Claims won</small><b>${money(s.approvedClaims)}</b><span>claims · escalation</span></div>
      <div class="cc-kpi"><small>Revised contract</small><b>${money(s.revised)}</b><span>${s.successPct == null ? '' : s.successPct + '% of value asked was approved'}</span></div>
      <div class="cc-kpi ${s.pending ? 'bad' : ''}"><small>Waiting for client</small><b>${money(s.pending)}</b><span>submitted, not decided</span></div>
      <div class="cc-kpi"><small>Time extension</small><b>${s.eotDays} days</b><span>approved of ${s.eotAsked} asked</span></div>
    </div>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('reg', 'Register', list().filter(isPending).length)}${tab('pv', 'Escalation')}${tab('dep', 'Deposits', dep.dueCount)}</div>
    <div>${_tab === 'pv' ? pvTab() : _tab === 'dep' ? depTab(dep) : regTab()}</div></div>`;
}
window.renderContractChanges = renderContractChanges;
window._voTab = k => { _tab = k; renderContractChanges(); };
window._voType = k => { _type = k; renderContractChanges(); };

/* ── Register ───────────────────────────────────────────────────────────────── */
function regTab() {
  const cands = delayCandidates(state.delayItems || [], list(), pid());
  const rows = list().filter(c => !_type || c.type === _type).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.no || '').localeCompare(a.no || ''));
  const chip = (k, l) => `<button type="button" class="sp-chip${_type === k ? ' on' : ''}" onclick="window._voType('${k}')">${l}</button>`;
  return `${cands.length ? `<div class="sp-warn"><b>${cands.length} item${cands.length === 1 ? '' : 's'} from Delays &amp; Changes not raised yet</b>
      ${cands.slice(0, 5).map(d => `<div class="cc-entry"><div><b>${esc(d.refNo || '')}</b> ${esc(d.title)}<small>${esc(d.type)}${N(d.impactDays) ? ` · ${N(d.impactDays)} days` : ''}${N(d.costImpact) ? ` · ${money(d.costImpact)}` : ''}</small></div>
        <button type="button" class="sp-btn sm" onclick="window._voNew('${d.suggest}','${d.id}')">Raise ${d.suggest}</button></div>`).join('')}</div>` : ''}
    <div class="vo-bar"><div class="vo-chips">${chip('', 'All')}${Object.entries(TYPES).map(([k, t]) => chip(k, t.label)).join('')}</div>
      <button type="button" class="sp-btn" onclick="window._voPick()">＋ New</button></div>
    ${rows.length ? rows.map(c => `<button type="button" class="sp-card vo-card" onclick="window._voOpen('${c.id}')">
      <div class="sp-card-t"><b>${esc(c.no)} · ${esc(c.title)}</b>${badge(c)}</div>
      <small>${esc(TYPES[c.type].label)} · ${nice(c.date)}${c.delayRef ? ' · from ' + esc(c.delayRef) : ''}${N(c.timeDays) ? ` · ${N(c.timeDays)} days asked` : ''}${c.boqAdded ? ' · in BOQ' : ''}</small>
      <div class="vo-amts"><span>Asked <b>${money(claimed(c))}</b></span>${isWon(c) ? `<span>Approved <b class="ok">${money(approvedValue(c))}</b></span>` : ''}</div></button>`).join('')
      : `<div class="sp-empty"><b>No ${_type ? TYPES[_type].label.toLowerCase() + 's' : 'variations or claims'} yet</b><span>Record every change the client asks for and every claim you make — with the client’s decision, so nothing is lost at final bill.</span></div>`}`;
}

window._voPick = () => modal('What are you raising?', `<div class="vo-pick">${Object.entries(TYPES).map(([k, t]) => `<button type="button" class="sp-card" onclick="window._voNew('${k}')"><b>${esc(t.label)}</b><small>${esc(t.hint)}</small></button>`).join('')}</div>`, '', null, 520);

const boqItems = () => (proj().boqs || []).flatMap(g => (g.items || []).map(i => ({ ...i, group: g.name || g.type || 'BOQ' }))).filter(i => i.code);
function lineRow(l = {}, i) {
  return `<div class="vo-line" data-vo-line="${i}">
    <input type="text" list="voBoqList" class="vo-lc" value="${esc(l.code || '')}" placeholder="BOQ ref" aria-label="BOQ item it varies" onchange="window._voFillLine(this)">
    <input type="text" class="vo-ld" value="${esc(l.description || '')}" placeholder="Description" aria-label="Description">
    <input type="text" class="vo-lu" value="${esc(l.uom || '')}" placeholder="Unit" aria-label="Unit">
    <input type="number" inputmode="decimal" step="any" class="vo-lq" value="${l.qty ?? ''}" placeholder="Qty" aria-label="Quantity" oninput="window._voLineSum()">
    <input type="number" inputmode="decimal" step="any" class="vo-lr" value="${l.rate ?? ''}" placeholder="Rate" aria-label="Rate" oninput="window._voLineSum()">
    <span class="vo-la">${l.qty || l.rate ? money(lineAmount(l)) : ''}</span>
    <button type="button" class="prw-btn sm ghost" aria-label="Remove line" onclick="this.closest('.vo-line').remove();window._voLineSum()">✕</button></div>`;
}
window._voFillLine = inp => {
  const it = boqItems().find(i => i.code === inp.value.trim()); if (!it) return;
  const row = inp.closest('.vo-line');
  if (!row.querySelector('.vo-ld').value) row.querySelector('.vo-ld').value = it.description || '';
  if (!row.querySelector('.vo-lu').value) row.querySelector('.vo-lu').value = it.uom || '';
  if (!row.querySelector('.vo-lr').value) row.querySelector('.vo-lr').value = it.rate || '';
  window._voLineSum();
};
const readLines = () => [...document.querySelectorAll('[data-vo-line]')].map(r => ({ code: r.querySelector('.vo-lc').value.trim(), description: r.querySelector('.vo-ld').value.trim(), uom: r.querySelector('.vo-lu').value.trim(), qty: N(r.querySelector('.vo-lq').value), rate: N(r.querySelector('.vo-lr').value) }))
  .filter(l => l.description || l.qty || l.rate);
window._voLineSum = () => {
  document.querySelectorAll('[data-vo-line]').forEach(r => { const a = N(r.querySelector('.vo-lq').value) * N(r.querySelector('.vo-lr').value); r.querySelector('.vo-la').textContent = a ? money(a) : ''; });
  const t = document.getElementById('voTotal'); if (t) t.textContent = money(linesTotal(readLines()));
};
window._voAddLine = () => { const box = document.getElementById('voLines'); box.insertAdjacentHTML('beforeend', lineRow({}, box.children.length)); };

window._voNew = (type, delayId) => window._voForm(null, type, delayId);
window._voForm = (id, type, delayId) => {
  const c = id ? byId(id) : null; type = c?.type || type || 'VO';
  const d = delayId ? (state.delayItems || []).find(x => x.id === delayId) : null;
  const change = TYPES[type].kind === 'change';
  const lines = c?.lines?.length ? c.lines : change ? [{}] : [];
  const delays = (state.delayItems || []).filter(x => x.projectId === pid() && !x.deleted);
  modal(`${c ? 'Edit' : 'New'} ${TYPES[type].label.toLowerCase()}`, `<div class="sp-form">
    <datalist id="voBoqList">${boqItems().map(i => `<option value="${esc(i.code)}">${esc((i.description || '').slice(0, 60))}</option>`).join('')}</datalist>
    <label class="sp-f"><span>Title</span><input id="voTitle" type="text" maxlength="100" value="${esc(c?.title || d?.title || '')}" placeholder="${change ? 'e.g. Additional RCC wall at gate' : 'e.g. Idle labour during drawing hold'}"></label>
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="voDate" type="date" value="${esc(c?.date || today())}"></label>
      <label class="sp-f"><span>Asked / caused by</span><select id="voInit">${['Client', 'Consultant', 'Management', 'Site Team', 'External'].map(x => `<option ${(c?.initiator || d?.initiator) === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
    <label class="sp-f"><span>Reason / basis</span><textarea id="voReason" rows="2" maxlength="400" placeholder="${change ? 'Client instruction ref, drawing rev, site instruction…' : 'What happened, contract clause you rely on'}">${esc(c?.reason || d?.reason || '')}</textarea></label>
    <label class="sp-f"><span>Linked delay / change record</span><select id="voDelay"><option value="">— none —</option>${delays.map(x => `<option value="${x.id}" ${(c?.delayId || delayId) === x.id ? 'selected' : ''}>${esc(x.refNo || '')} ${esc(x.title)}</option>`).join('')}</select></label>
    ${change || lines.length ? `<div class="vo-lines-h"><b>${change ? 'Items and rates' : 'Breakdown (optional)'}</b><span>Total <b id="voTotal">${money(linesTotal(lines))}</b></span></div>
      <div id="voLines">${lines.map(lineRow).join('')}</div><button type="button" class="sp-btn ghost sm" onclick="window._voAddLine()">＋ Add line</button>` : ''}
    ${!change ? `<label class="sp-f"><span>Amount claimed (${cur()})${lines.length ? ' — used if no breakdown' : ''}</span><input id="voAmt" type="number" inputmode="decimal" step="any" value="${esc(c?.amount ?? d?.costImpact ?? '')}"></label>
      ${!lines.length ? `<button type="button" class="prw-link" onclick="this.remove();document.getElementById('voAmt').insertAdjacentHTML('afterend','<div class=&quot;vo-lines-h&quot;><b>Breakdown</b><span>Total <b id=&quot;voTotal&quot;>—</b></span></div><div id=&quot;voLines&quot;></div><button type=&quot;button&quot; class=&quot;sp-btn ghost sm&quot; onclick=&quot;window._voAddLine()&quot;>＋ Add line</button>');window._voAddLine()">Add a breakdown</button>` : ''}` : ''}
    <label class="sp-f"><span>Extra time needed (days)</span><input id="voDays" type="number" inputmode="decimal" min="0" step="any" value="${esc(c?.timeDays ?? (d ? N(d.impactDays) || '' : ''))}"></label></div>`,
  c ? 'Save' : 'Save draft', () => {
    const title = v('voTitle'); if (!title) return showToast('Add a title', 'error');
    const L = document.getElementById('voLines') ? readLines() : [];
    if (change && !linesTotal(L)) return showToast('Add at least one item with quantity and rate', 'error');
    const dl = (state.delayItems || []).find(x => x.id === v('voDelay'));
    const f = { title, date: v('voDate') || today(), initiator: v('voInit'), reason: v('voReason'), delayId: dl?.id || '', delayRef: dl?.refNo || '', lines: L, timeDays: N(v('voDays')), ...(change ? {} : { amount: N(v('voAmt')) }) };
    if (!change && !linesTotal(L) && !f.amount) return showToast('Enter the amount claimed', 'error');
    let rec = c;
    if (rec) { Object.assign(rec, f); hist(rec, 'Details edited'); }
    else {
      rec = { id: uid('cc'), projectId: pid(), type, no: nextNo(list(), type), status: 'draft', history: [], ...f };
      window.stampCreate?.(rec); hist(rec, `${TYPES[type].label} raised`);
      arr('contractChanges').push(rec);
      if (dl) { (dl.history = dl.history || []).push({ at: new Date().toISOString(), by: who(), kind: 'edit', text: `Raised as ${rec.no}` }); dl.updatedAt = new Date().toISOString(); }
    }
    closeFormModal(); save(); setTimeout(() => window._voOpen(rec.id), 50);
  }, 720);
};

window._voOpen = id => {
  const c = byId(id); if (!c) return;
  const change = isChange(c), A = [];
  if (c.status === 'draft') A.push(['Edit', `window._voForm('${c.id}')`, 'ghost'], change ? ['Submit to client', `window._voStatus('${c.id}','submitted')`] : ['Give notice to client', `window._voStatus('${c.id}','notified')`]);
  if (c.type !== 'VO' && c.type !== 'CO' && c.type !== 'EI' && c.status === 'notified') A.push(['Submit claim', `window._voStatus('${c.id}','submitted')`]);
  if (!change && c.status === 'submitted') A.push(['Under negotiation', `window._voStatus('${c.id}','negotiation')`, 'ghost']);
  if (isPending(c)) A.push([change ? 'Record client decision' : 'Record settlement', `window._voDecide('${c.id}')`]);
  if (change && isWon(c) && !c.boqAdded) A.push(['Add to BOQ for billing', `window._voToBoq('${c.id}')`]);
  if (isDecided(c)) A.push(['Reopen', `window._voReopen('${c.id}')`, 'ghost']);
  A.push(['📄 PDF', `window._voPdf('${c.id}')`, 'ghost']);
  if (c.status === 'draft') A.push(['Delete', `window._voDel('${c.id}')`, 'ghost danger']);
  modal(`${c.no} · ${c.title}`, `<div class="vo-det">
    <p>${badge(c)} <small>${esc(TYPES[c.type].label)} · ${nice(c.date)} · by ${esc(c.initiator || '—')}${c.delayRef ? ' · from ' + esc(c.delayRef) : ''}</small></p>
    ${c.reason ? `<p class="sp-note">${esc(c.reason)}</p>` : ''}
    ${(c.lines || []).length ? `<div class="cc-table-wrap"><table class="pk-tbl"><thead><tr><th>Ref</th><th>Description</th><th>Unit</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
      ${c.lines.map(l => `<tr><td>${esc(l.code || '')}</td><td>${esc(l.description)}</td><td>${esc(l.uom)}</td><td>${N(l.qty)}</td><td>${plain(l.rate)}</td><td>${plain(lineAmount(l))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="vo-amts big"><span>Asked <b>${money(claimed(c))}</b></span>${isDecided(c) ? `<span>Approved <b class="${isWon(c) ? 'ok' : 'bad'}">${money(approvedValue(c))}</b></span>` : ''}${N(c.timeDays) ? `<span>Time <b>${N(c.timeDays)}d asked${isWon(c) && c.approvedDays != null ? ` · ${N(c.approvedDays)}d given` : ''}</b></span>` : ''}</div>
    ${c.approvalRef || c.approvedOn ? `<p class="sp-note">Client ref ${esc(c.approvalRef || '—')} · ${nice(c.approvedOn)}${c.decisionNote ? ' · ' + esc(c.decisionNote) : ''}</p>` : ''}
    ${c.boqAdded ? `<p class="sp-note ok">✓ Added to the BOQ as ${esc((c.boqCodes || []).join(', '))} on ${nice(c.boqAdded)} — measure and bill it on RA bills.</p>` : ''}
    <div class="pr-actions">${A.map(([l, f, k]) => `<button type="button" class="sp-btn sm ${k || ''}" onclick="${f}">${l}</button>`).join('')}</div>
    <details class="pk-det"><summary>History (${(c.history || []).length})</summary>${(c.history || []).slice().reverse().map(h => `<div class="cc-entry"><div>${esc(h.text)}<small>${esc(h.by)} · ${nice(h.at)}</small></div></div>`).join('')}</details></div>`, '', null, 700);
};

window._voStatus = (id, st) => {
  const c = byId(id); if (!c) return;
  c.status = st; if (st === 'submitted') c.submittedOn = today();
  hist(c, statusLabel(c)); closeFormModal(); save(); setTimeout(() => window._voOpen(id), 50);
};
window._voDecide = id => {
  const c = byId(id); if (!c) return;
  const change = isChange(c), opts = change ? [['approved', 'Approved in full'], ['partly', 'Partly approved'], ['rejected', 'Rejected']] : [['settled', 'Settled'], ['rejected', 'Rejected']];
  modal(`${change ? 'Client decision' : 'Settlement'} · ${c.no}`, `<div class="sp-form">
    <div class="vo-seg" role="radiogroup">${opts.map(([k, l], i) => `<label><input type="radio" name="voDec" value="${k}" ${i === 0 ? 'checked' : ''} onchange="document.getElementById('voAppAmt').closest('label').style.display=this.value==='rejected'?'none':''"> ${l}</label>`).join('')}</div>
    <label class="sp-f"><span>Amount approved (${cur()}) — asked ${money(claimed(c))}</span><input id="voAppAmt" type="number" inputmode="decimal" step="any" value="${claimed(c)}"></label>
    <div class="sp-2"><label class="sp-f"><span>Client letter / ref no.</span><input id="voAppRef" type="text" maxlength="60"></label>
      <label class="sp-f"><span>Date</span><input id="voAppOn" type="date" value="${today()}"></label></div>
    ${N(c.timeDays) ? `<div class="sp-2"><label class="sp-f"><span>Extra days given (asked ${N(c.timeDays)})</span><input id="voAppDays" type="number" inputmode="decimal" min="0" step="1" value="${N(c.timeDays)}"></label>
      <label class="sp-f"><span>Extend the finish of</span><select id="voEotTo">${_eotTargets(c).map(([k, l], i) => `<option value="${k}" ${i === 0 ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
      <p class="sp-note">Approved days move this finish date in Planning, so health, alerts and forecasts judge the site against the extended date.</p>` : ''}
    <label class="sp-f"><span>Note</span><input id="voAppNote" type="text" maxlength="160"></label></div>`,
  'Save decision', () => {
    const st = document.querySelector('input[name="voDec"]:checked').value, amt = N(v('voAppAmt'));
    if (st !== 'rejected' && amt <= 0) return showToast('Enter the amount approved', 'error');
    let fin = st;
    if (st === 'approved' && Math.abs(amt - claimed(c)) > 0.5) fin = 'partly';
    c.status = fin; c.approvedAmount = st === 'rejected' ? 0 : amt; c.approvalRef = v('voAppRef'); c.approvedOn = v('voAppOn') || today(); c.decisionNote = v('voAppNote');
    c.approvedDays = st === 'rejected' ? 0 : (document.getElementById('voAppDays') ? N(v('voAppDays')) : 0);
    hist(c, `${statusLabel(c)} · ${money(approvedValue(c))}${c.approvedDays ? ` · ${c.approvedDays} days` : ''}${c.approvalRef ? ' · ref ' + c.approvalRef : ''}`);
    if (c.approvedDays > 0 && !c.eotApplied) _applyEot(c, document.getElementById('voEotTo')?.value || '');
    closeFormModal(); save(); showToast(`${c.no}: ${statusLabel(c)}`, 'success'); setTimeout(() => window._voOpen(id), 50);
  }, 560);
};
window._voReopen = id => {
  const c = byId(id); if (!c) return;
  if (c.boqAdded) return showToast('Already in the BOQ — remove those BOQ lines first', 'warning');
  c.status = isChange(c) ? 'submitted' : 'submitted'; delete c.approvedAmount; _undoEot(c); hist(c, 'Decision reopened'); closeFormModal(); save();
};
// ── Approved extension of time → Planning finish dates ─────────────────────
const _addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + Math.round(n)); return x.toISOString().slice(0, 10); };
function _eotTargets(c) {
  const dl = c.delayId ? (state.delayItems || []).find(x => x.id === c.delayId) : null;
  const locs = (state.planLocations || []).filter(l => !l.deleted && l.projectId === pid() && l.finishDate);
  const first = dl?.locationId && locs.some(l => l.id === dl.locationId) ? dl.locationId : '';
  const out = [];
  if (first) { const l = locs.find(x => x.id === first); out.push([`loc:${l.id}`, `📍 ${l.name} (finish ${l.finishDate})`]); }
  if (proj().endDate) out.push(['proj', `Whole project (finish ${proj().endDate})`]);
  locs.filter(l => l.id !== first).forEach(l => out.push([`loc:${l.id}`, `📍 ${l.name} (finish ${l.finishDate})`]));
  out.push(['', 'Don\'t change any date']);
  return out;
}
function _applyEot(c, to) {
  const days = N(c.approvedDays); if (!to || !(days > 0)) return;
  if (to === 'proj') {
    const p = proj(); if (!p.endDate) return;
    const from = p.endDate; p.endDate = _addDays(from, days); p.eotLog = [...(p.eotLog || []), { ref: c.no, days, from, to: p.endDate, on: today() }];
    c.eotApplied = { kind: 'proj', id: p.id, from, to: p.endDate };
  } else {
    const l = (state.planLocations || []).find(x => x.id === to.slice(4)); if (!l?.finishDate) return;
    const from = l.finishDate; l.finishDate = _addDays(from, days); l.eotLog = [...(l.eotLog || []), { ref: c.no, days, from, to: l.finishDate, on: today() }];
    l.updatedAt = new Date().toISOString();
    c.eotApplied = { kind: 'loc', id: l.id, from, to: l.finishDate, name: l.name };
  }
  hist(c, `Finish extended ${c.eotApplied.from} → ${c.eotApplied.to}${c.eotApplied.name ? ' · ' + c.eotApplied.name : ' · project'}`);
  showToast(`Finish moved to ${c.eotApplied.to} (+${days} days)`, 'success');
}
function _undoEot(c) {
  const e = c.eotApplied; if (!e) return;
  const t = e.kind === 'proj' ? (state.projects || []).find(p => p.id === e.id) : (state.planLocations || []).find(l => l.id === e.id);
  const key = e.kind === 'proj' ? 'endDate' : 'finishDate';
  if (t && t[key] === e.to) { t[key] = e.from; t.eotLog = (t.eotLog || []).filter(x => x.ref !== c.no); t.updatedAt = new Date().toISOString(); hist(c, `Finish put back to ${e.from}`); }
  delete c.eotApplied;
}
window._voDel = id => { const c = byId(id); if (!c || !confirm(`Delete ${c.no}?`)) return; _undoEot(c); c.deleted = true; touch(c); closeFormModal(); save(); };
window._voToBoq = id => {
  const c = byId(id), p = proj(); if (!c || !p.id) return;
  const items = boqItemsFor(c); if (!items.length) return showToast('No item lines to add', 'error');
  p.boqs = p.boqs || [];
  let g = p.boqs.find(x => x.type === 'VAR');
  if (!g) { g = { id: uid('boq'), name: 'Approved variations', type: 'VAR', items: [] }; p.boqs.push(g); }
  g.items.push(...items);
  c.boqAdded = today(); c.boqCodes = items.map(i => i.code); hist(c, `Added to BOQ: ${c.boqCodes.join(', ')}`);
  p.updatedAt = new Date().toISOString();
  closeFormModal(); save(); showToast(`${items.length} item${items.length === 1 ? '' : 's'} added to the BOQ`, 'success');
};

/* ── Escalation (price variation) ───────────────────────────────────────────── */
const pvSet = () => { state.pvSetup = state.pvSetup && typeof state.pvSetup === 'object' && !Array.isArray(state.pvSetup) ? state.pvSetup : {}; return state.pvSetup[pid()] || null; };
function pvTab() {
  const s = pvSet();
  const done = list().filter(c => c.type === 'PV');
  if (!s) return `<div class="sp-empty"><b>Set up the escalation clause</b><span>Enter the components from your contract’s price variation clause — the share of work value tied to each index and the base index (usually the month before tender).</span><button type="button" class="sp-btn" onclick="window._voPvSetup()">Set up clause</button></div>`;
  const raBills = (state.raBills || []).filter(b => b.projectId === pid());
  return `<div class="sp-card"><div class="sp-card-t"><b>Clause</b><button type="button" class="prw-btn sm ghost" onclick="window._voPvSetup()">Edit</button></div>
      <small class="cc-meta">Base month ${esc(s.baseDate || '—')} · fixed (non-escalating) part ${priceVariation({ work: 0, components: s.components }).fixedPct}%</small>
      ${s.components.map(c => `<div class="cc-entry"><div><b>${esc(c.name)}</b><small>${N(c.share)}% of work value</small></div><small>base index ${N(c.baseIndex)}</small></div>`).join('')}</div>
    <div class="sp-card"><div class="sp-card-t"><b>Calculate for a period</b></div><div class="sp-form">
      <div class="sp-2"><label class="sp-f"><span>From</span><input id="voPvFrom" type="date" onchange="window._voPvWork()"></label><label class="sp-f"><span>To</span><input id="voPvTo" type="date" value="${today()}" onchange="window._voPvWork()"></label></div>
      <label class="sp-f"><span>Work done in the period (${cur()}) <small>${raBills.length ? 'filled from RA bills — edit if needed' : ''}</small></span><input id="voPvW" type="number" inputmode="decimal" step="any" oninput="window._voPvCalc()"></label>
      ${s.components.map((c, i) => `<label class="sp-f"><span>${esc(c.name)} — current index (base ${N(c.baseIndex)})</span><input data-pv-i="${i}" type="number" inputmode="decimal" step="any" oninput="window._voPvCalc()"></label>`).join('')}
      <div id="voPvOut"></div></div></div>
    ${done.length ? `<div class="sp-card"><div class="sp-card-t"><b>Escalation claims</b></div>${done.map(c => `<button type="button" class="cc-entry vo-row" onclick="window._voOpen('${c.id}')"><div><b>${esc(c.no)}</b> ${esc(c.title)}<small>${statusLabel(c)}</small></div><b>${money(claimed(c))}</b></button>`).join('')}</div>` : ''}`;
}
window._voPvSetup = () => {
  const s = pvSet() || { baseDate: '', components: DEFAULT_PV.map(c => ({ ...c })) };
  const row = (c = {}) => `<div class="vo-pvrow"><input type="text" class="pvn" value="${esc(c.name || '')}" placeholder="Component" aria-label="Component"><input type="number" inputmode="decimal" step="any" class="pvs" value="${c.share ?? ''}" placeholder="Share %" aria-label="Share %"><input type="number" inputmode="decimal" step="any" class="pvb" value="${c.baseIndex || ''}" placeholder="Base index" aria-label="Base index"><button type="button" class="prw-btn sm ghost" aria-label="Remove" onclick="this.parentNode.remove()">✕</button></div>`;
  window._voPvRow = row;
  modal('Escalation clause', `<div class="sp-form">
    <label class="sp-f"><span>Base month (indices as of)</span><input id="voPvBase" type="month" value="${esc(s.baseDate || '')}"></label>
    <p class="sp-note">Share = % of work value tied to that index. What is left of 100% is the fixed part that never escalates.</p>
    <div id="voPvRows">${s.components.map(row).join('')}</div>
    <button type="button" class="sp-btn ghost sm" onclick="document.getElementById('voPvRows').insertAdjacentHTML('beforeend', window._voPvRow())">＋ Add component</button></div>`,
  'Save clause', () => {
    const comps = [...document.querySelectorAll('.vo-pvrow')].map(r => ({ name: r.querySelector('.pvn').value.trim(), share: N(r.querySelector('.pvs').value), baseIndex: N(r.querySelector('.pvb').value) })).filter(c => c.name);
    if (!comps.length) return showToast('Add at least one component', 'error');
    if (comps.some(c => c.baseIndex <= 0)) return showToast('Every component needs its base index', 'error');
    if (comps.reduce((s, c) => s + c.share, 0) > 100) return showToast('Shares add up to more than 100%', 'error');
    pvSet(); state.pvSetup[pid()] = { baseDate: v('voPvBase'), components: comps, updatedAt: new Date().toISOString() };
    closeFormModal(); save();
  }, 600);
};
window._voPvWork = () => {
  const f = v('voPvFrom'), t = v('voPvTo') || '9999';
  const w = (state.raBills || []).filter(b => b.projectId === pid() && (!f || (b.date || '') >= f) && (b.date || '') <= t).reduce((s, b) => s + N(b.taxable ?? b.subtotal ?? b.total), 0);
  if (w) document.getElementById('voPvW').value = Math.round(w);
  window._voPvCalc();
};
const _pvRead = () => { const s = pvSet(); const current = {}; s.components.forEach((c, i) => { current[c.name] = N(document.querySelector(`[data-pv-i="${i}"]`)?.value); }); return priceVariation({ work: N(v('voPvW')), components: s.components, current }); };
window._voPvCalc = () => {
  const out = document.getElementById('voPvOut'); if (!out) return;
  const r = _pvRead();
  if (!N(v('voPvW')) || r.rows.every(x => !x.current)) { out.innerHTML = '<p class="sp-note">Enter work done and the current indices.</p>'; return; }
  out.innerHTML = `<table class="pk-tbl"><thead><tr><th>Component</th><th>Share</th><th>Change</th><th>Amount</th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.name)}</td><td>${x.share}%</td><td>${x.current ? x.changePct + '%' : '—'}</td><td>${plain(x.amount)}</td></tr>`).join('')}</tbody></table>
    <div class="cc-btotal"><span>Escalation for the period</span><b>${money(r.total)}</b></div>
    ${r.total > 0 ? `<button type="button" class="sp-btn wide" onclick="window._voPvSave()">Save as escalation claim</button>` : `<p class="sp-note">${r.total < 0 ? 'Prices fell — under most clauses this is a deduction the client may recover.' : ''}</p>`}`;
};
window._voPvSave = () => {
  const r = _pvRead(); if (r.total <= 0) return;
  const f = v('voPvFrom'), t = v('voPvTo');
  const rec = { id: uid('cc'), projectId: pid(), type: 'PV', no: nextNo(list(), 'PV'), status: 'draft', title: `Price escalation ${f ? nice(f) + ' – ' : 'to '}${nice(t)}`, date: today(), initiator: 'Management',
    reason: `Work done ${money(N(v('voPvW')))}. ` + r.rows.filter(x => x.current).map(x => `${x.name} ${x.base}→${x.current} (${x.changePct}%)`).join('; '), amount: r.total, lines: [], pvCalc: { from: f, to: t, work: N(v('voPvW')), rows: r.rows }, history: [] };
  window.stampCreate?.(rec); hist(rec, 'Calculated from price indices'); arr('contractChanges').push(rec);
  save(); showToast(`${rec.no} saved — submit it from the register`, 'success');
};

/* ── Deposits ────────────────────────────────────────────────────────────────── */
function depTab(s) {
  const deps = arr('contractDeposits').filter(d => d.projectId === pid() && !d.deleted).sort((a, b) => (a.status === 'released') - (b.status === 'released') || (a.releaseDue || '9').localeCompare(b.releaseDue || '9'));
  let ret = null; try { const cid = proj().clientId; if (cid) ret = clientFinance(state, cid); } catch {}
  const t = today();
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Deposits with client</small><b>${money(s.held)}</b></div>
      <div class="cc-kpi ${s.dueNow ? 'bad' : ''}"><small>Due for release now</small><b>${money(s.dueNow)}</b><span>${s.dueCount} deposit${s.dueCount === 1 ? '' : 's'}</span></div>
      <div class="cc-kpi ok"><small>Released</small><b>${money(s.released)}</b></div>
      ${ret ? `<div class="cc-kpi"><small>Retention withheld (client)</small><b>${money(ret.retentionHeld)}</b><span>from bills · release from Billing</span></div>` : ''}</div>
    <div class="sp-card"><div class="sp-card-t"><b>Deposits</b><button type="button" class="sp-btn sm" onclick="window._voDep()">＋ Add deposit</button></div>
      ${deps.length ? deps.map(d => `<div class="cc-entry"><div><b>${money(d.amount)}</b> · ${esc(d.kind)}<small>Paid ${nice(d.date)}${d.ref ? ' · ' + esc(d.ref) : ''}${d.status === 'released' ? ` · released ${nice(d.releasedOn)}` : d.releaseDue ? ` · release due ${nice(d.releaseDue)}${d.releaseDue <= t ? ' — <b style="color:#b91c1c">claim it now</b>' : ''}` : ''}</small></div>
        <div>${d.status !== 'released' ? `<button type="button" class="prw-btn sm" onclick="window._voDepRel('${d.id}')">Released</button>` : ''}<button type="button" class="prw-btn sm ghost" onclick="window._voDep('${d.id}')">Edit</button></div></div>`).join('')
      : '<p class="sp-note">EMD, security deposit or cash performance security the client is holding — with the date you can claim it back.</p>'}</div>
    <p class="sp-note">Bank guarantees are tracked in Bank Guarantees, with expiry alerts.</p>`;
}
window._voDep = id => {
  const d = id ? arr('contractDeposits').find(x => x.id === id) : null;
  modal(d ? 'Edit deposit' : 'Add deposit', `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Type</span><select id="voDK">${DEPOSIT_KINDS.map(k => `<option ${d?.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label class="sp-f"><span>Amount (${cur()})</span><input id="voDA" type="number" inputmode="decimal" step="any" value="${esc(d?.amount ?? '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Paid on</span><input id="voDD" type="date" value="${esc(d?.date || today())}"></label>
      <label class="sp-f"><span>Release due</span><input id="voDR" type="date" value="${esc(d?.releaseDue || '')}"></label></div>
    <label class="sp-f"><span>Reference (DD / UTR / receipt no.)</span><input id="voDRef" type="text" maxlength="60" value="${esc(d?.ref || '')}"></label>
    ${d ? `<button type="button" class="prw-link" style="color:#b91c1c" onclick="window._voDepDel('${d.id}')">Delete deposit</button>` : ''}</div>`,
  'Save', () => {
    const amount = N(v('voDA')); if (amount <= 0) return showToast('Enter the amount', 'error');
    const f = { kind: v('voDK'), amount, date: v('voDD') || today(), releaseDue: v('voDR'), ref: v('voDRef') };
    if (d) { Object.assign(d, f); touch(d); } else { const rec = { id: uid('dep'), projectId: pid(), status: 'held', ...f }; window.stampCreate?.(rec); arr('contractDeposits').push(rec); }
    closeFormModal(); save();
  }, 560);
};
window._voDepRel = id => { const d = arr('contractDeposits').find(x => x.id === id); if (!d) return; d.status = 'released'; d.releasedOn = today(); touch(d); save(); showToast('Marked released', 'success'); };
window._voDepDel = id => { const d = arr('contractDeposits').find(x => x.id === id); if (!d || !confirm('Delete this deposit?')) return; d.deleted = true; touch(d); closeFormModal(); save(); };

/* ── Exports ─────────────────────────────────────────────────────────────────── */
const _fname = (s, ext) => `${s}-${(proj().name || 'project').replace(/[^\w-]+/g, '-')}.${ext}`;
const _pdf = (orientation = 'portrait') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation, unit: 'mm', format: 'a4' }); };
const _foot = doc => { const n = doc.internal.getNumberOfPages(); for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.text(`Page ${i} of ${n}`, doc.internal.pageSize.getWidth() - 30, doc.internal.pageSize.getHeight() - 6); } };
window._voPdf = id => {
  try {
    const c = byId(id); if (!c) return;
    const doc = _pdf(); let y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`${TYPES[c.type].label} ${c.no}`, 14, y + 4);
    doc.setFontSize(9.5); doc.setFont(undefined, 'normal');
    const p = proj(), client = (state.clients || []).find(x => x.id === p.clientId);
    doc.autoTable({ startY: y + 8, theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1.2 }, columnStyles: { 0: { cellWidth: 38, fontStyle: 'bold' } },
      body: [['Project', p.name || ''], ['Client', client?.name || p.clientName || ''], ['Subject', c.title], ['Date', nice(c.date)], ['Raised by', c.initiator || ''], ...(c.delayRef ? [['Our record', c.delayRef]] : []), ['Basis', c.reason || '—'], ...(N(c.timeDays) ? [['Extra time asked', `${N(c.timeDays)} days`]] : []), ['Status', statusLabel(c)]] });
    if ((c.lines || []).length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] },
      head: [['#', 'BOQ ref', 'Description', 'Unit', 'Qty', 'Rate', 'Amount']], body: c.lines.map((l, i) => [i + 1, l.code || '', l.description, l.uom, N(l.qty), plain(l.rate), plain(lineAmount(l))]),
      foot: [['', '', 'Total', '', '', '', plain(claimed(c))]], columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
    else { doc.setFont(undefined, 'bold'); doc.text(`Amount claimed: Rs ${plain(claimed(c))}`, 14, doc.lastAutoTable.finalY + 8); doc.setFont(undefined, 'normal'); }
    let yy = (doc.lastAutoTable.finalY || y) + 14;
    if (isDecided(c)) { doc.text(`Client decision: ${statusLabel(c)} - Rs ${plain(approvedValue(c))}${c.approvalRef ? ' (ref ' + c.approvalRef + ', ' + nice(c.approvedOn) + ')' : ''}`, 14, yy); yy += 8; }
    doc.text('We request your approval of the above. Quantities are subject to joint measurement.', 14, yy);
    yy += 22; doc.line(14, yy, 74, yy); doc.line(124, yy, 184, yy);
    doc.setFontSize(8.5); doc.text('For the contractor', 14, yy + 5); doc.text('Accepted by client / consultant', 124, yy + 5);
    _foot(doc); mobileSavePDF(doc, _fname(c.no, 'pdf'));
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};
const _regRows = () => list().sort((a, b) => (a.no || '').localeCompare(b.no || '')).map(c => [c.no, TYPES[c.type].label, c.title, c.date || '', c.delayRef || '', claimed(c), approvedValue(c), N(c.timeDays), isWon(c) ? N(c.approvedDays) : 0, statusLabel(c), c.approvalRef || '', c.boqAdded ? 'Yes' : '']);
window._voRegPdf = () => {
  try {
    const s = summary(list(), original());
    const doc = _pdf('landscape'); let y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Variations & Claims Register', 14, y + 4);
    doc.setFontSize(9); doc.setFont(undefined, 'normal');
    doc.text(`${proj().name || ''} · Original Rs ${plain(s.original)} · Approved changes Rs ${plain(s.approvedChanges)} · Claims won Rs ${plain(s.approvedClaims)} · Revised Rs ${plain(s.revised)} · Pending Rs ${plain(s.pending)} · EOT ${s.eotDays} days`, 14, y + 10);
    doc.autoTable({ startY: y + 14, theme: 'grid', styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] },
      head: [['No.', 'Type', 'Title', 'Date', 'From', 'Asked', 'Approved', 'Days asked', 'Days given', 'Status', 'Client ref', 'In BOQ']],
      body: _regRows().map(r => r.map((x, i) => (i === 5 || i === 6) ? plain(x) : x)), columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' } } });
    _foot(doc); mobileSavePDF(doc, _fname('Variations-register', 'pdf'));
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};
window._voXlsx = () => {
  try {
    if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
    const ws = window.XLSX.utils.aoa_to_sheet([['No.', 'Type', 'Title', 'Date', 'From', 'Asked', 'Approved', 'Days asked', 'Days given', 'Status', 'Client ref', 'In BOQ'], ..._regRows()]);
    ws['!cols'] = [9, 16, 34, 11, 10, 12, 12, 9, 9, 18, 14, 7].map(w => ({ wch: w }));
    const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'Variations'); mobileSaveXLSX(wb, _fname('Variations-register', 'xlsx'));
  } catch (e) { console.error(e); showToast('Excel error: ' + e.message, 'error'); }
};
