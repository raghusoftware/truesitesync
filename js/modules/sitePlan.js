/**
 * sitePlan.js — simple location-based Planning & Scheduling (Project → Scheduling tile).
 *
 *   Locations      name + start / finish date → allotted days. Each location holds Activity Items
 *                  by trade (Construction, Fabrication, Painting, Tile Work or a custom trade):
 *                  quantity, planned labour / machinery / materials, and who does it — in-house
 *                  labour or a sub contractor (linked to their Work Order item when there is one).
 *   Scheduling     two tabs: Pending for Scheduling (not scheduled yet) and Plan (scheduled).
 *                  Scheduling picks an Engineer / Supervisor, a start date and a duration in days
 *                  and/or hours (project hours-per-day, default 8). A schedule that starts before
 *                  the location, ends after it, or is longer than it is refused with the reason.
 *   Daily Report   "Planned work" step: each activity running that day opens a Plan vs Actual
 *                  sheet (quantity, labour, machinery, materials, time) with Pull from Attendance.
 *                  A sub contractor's actual is written to their Daily Log through one shared
 *                  link (pieceRate.js prSyncPlanActual) — editing either side keeps one entry.
 *
 * Data (synced like every collection): planLocations, planActivities, planActuals.
 * Rules: sitePlanCalc.js (pure, tested).
 */
import { state, saveAllData, keepOnly } from './state.js';
import { showToast } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { projectWos } from './workOrders.js?v=1.0.1';
import { loggableLines } from './workOrderCalc.js?v=1.0.0';
import { DEFAULT_HPD, TRADE_TYPES, allottedDays, duration, durationLabel, validateSchedule, isScheduled, activeOn, planVsActual, attendanceRows } from './sitePlanCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fq = v => (Math.round(N(v) * 100) / 100).toLocaleString('en-IN');
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const arr = k => (state[k] || (state[k] = []));
const hpd = () => N(proj().planHoursPerDay) || DEFAULT_HPD;
const locs = () => arr('planLocations').filter(l => l.projectId === pid()).sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || String(a.name).localeCompare(String(b.name)));
const locById = id => arr('planLocations').find(l => l.id === id);
const acts = locId => arr('planActivities').filter(a => a.projectId === pid() && (!locId || a.locationId === locId));
const actById = id => arr('planActivities').find(a => a.id === id);
const actualsOf = id => arr('planActuals').filter(x => x.activityId === id);
const gangs = () => (state.labourContractors || []).filter(c => !c.projectId || c.projectId === pid());
const gangName = id => (state.labourContractors || []).find(g => g.id === id)?.name || 'Sub contractor';
const users = () => (state.rbacUsers || []).filter(u => u && u.active !== false);
const userName = id => { const u = (state.rbacUsers || []).find(x => x.id === id); return u ? (u.name || u.username || u.email || 'User') : ''; };
const woLines = gangId => gangId ? loggableLines(projectWos(), gangId, pid()) : [];
const woLineOf = a => a?.assignee?.kind === 'sub' ? woLines(a.assignee.gangId).find(x => x.line.id === a.assignee.woLineId) || null : null;
const trades = () => [...new Set([...TRADE_TYPES, ...acts().map(a => a.trade).filter(Boolean)])];
const UNITS = ['Nos', 'Sqm', 'Sqft', 'Cum', 'Rmt', 'Kg', 'MT', 'Bag', 'Ltr', 'Trip', 'LS'];
const LAB_TYPES = ['Mason', 'Helper', 'Bar Bender', 'Carpenter', 'Fabricator', 'Welder', 'Fitter', 'Painter', 'Tiles Mason', 'Plumber', 'Electrician', 'Operator', 'Rigger'];
const MACH_TYPES = ['Mixer', 'JCB', 'Crane', 'Vibrator', 'Welding machine', 'Cutting machine', 'Scaffolding', 'Compressor', 'Dumper'];

let _view = 'plan', _locId = null, _tab = 'pending';
const _f = { loc: '', trade: '', eng: '' };
const _host = () => document.getElementById('scheduleBuilderContent');
const _re = () => { const h = _host(); if (h && window.__currentViewId === 'scheduleBuilderView') renderSitePlan(h); };

/** Back inside Scheduling: location → locations list → scheduling tabs. true = handled. */
window._spBack = function () {
  if (window.__currentViewId !== 'scheduleBuilderView') return false;
  if (_view === 'loc') { _view = 'locs'; _re(); return true; }
  if (_view === 'locs') { _view = 'plan'; _re(); return true; }
  return false;
};
window._spGo = (v, id) => { _view = v; if (id) _locId = id; _re(); window.scrollTo?.(0, 0); };
window._spTab = t => { _tab = t; _re(); };
window._spFilter = (k, v) => { _f[k] = v; _re(); };

// ── Main render ──────────────────────────────────────────────────────────────
export function renderSitePlan(host) {
  if (!pid()) { host.innerHTML = '<div class="sb-empty"><div style="font-size:34px">🗓️</div><p class="font-bold text-slate-700">Open a project first</p></div>'; return; }
  if (_view === 'loc' && !locById(_locId)) _view = 'locs';
  host.innerHTML = `<div class="sp">${_view === 'locs' ? _locsView() : _view === 'loc' ? _locView(locById(_locId)) : _schedView()}</div>`;
}
window.renderSitePlan = renderSitePlan;

function _legacyLinks() {
  const old = (state.scheduleLocations || []).some(l => l.projectId === pid()) || (state.execActivities || []).some(a => a.projectId === pid() && a.schedule?.plannedStart);
  return old ? `<p class="sp-legacy">Earlier planners: <button type="button" onclick="window._sbSetMode('locations')">Location Planner</button> · <button type="button" onclick="window._sbSetMode('timeline')">Activity Timeline</button></p>` : '';
}

function _schedView() {
  const all = acts();
  const pending = all.filter(a => !isScheduled(a));
  let planned = all.filter(isScheduled);
  if (_f.loc) planned = planned.filter(a => a.locationId === _f.loc);
  if (_f.trade) planned = planned.filter(a => a.trade === _f.trade);
  if (_f.eng) planned = planned.filter(a => a.schedule.engineerId === _f.eng);
  planned.sort((a, b) => a.schedule.start.localeCompare(b.schedule.start));
  const nL = locs().length;
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._spTab('${k}')">${label}<span>${n}</span></button>`;
  const opt = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const engs = [...new Set(all.filter(isScheduled).map(a => a.schedule.engineerId).filter(Boolean))];
  const body = _tab === 'plan'
    ? `<div class="sp-filters">
        <select aria-label="Filter by location" onchange="window._spFilter('loc',this.value)"><option value="">All locations</option>${opt(locs().map(l => [l.id, l.name]), _f.loc)}</select>
        <select aria-label="Filter by trade" onchange="window._spFilter('trade',this.value)"><option value="">All trades</option>${opt(trades().map(t => [t, t]), _f.trade)}</select>
        <select aria-label="Filter by engineer" onchange="window._spFilter('eng',this.value)"><option value="">All engineers</option>${opt(engs.map(e => [e, userName(e) || 'Unknown']), _f.eng)}</select></div>
      ${planned.length ? `<div class="sp-list">${planned.map(_planCard).join('')}</div>` : `<div class="sp-empty"><b>Nothing in the plan${_f.loc || _f.trade || _f.eng ? ' for these filters' : ' yet'}</b><span>Schedule activities from Pending for Scheduling.</span></div>`}`
    : (pending.length ? `<div class="sp-list">${pending.map(_pendingCard).join('')}</div>`
      : `<div class="sp-empty"><b>${all.length ? 'Everything is scheduled' : 'No activities yet'}</b><span>${nL ? 'Add activities to a location — they wait here until scheduled.' : 'Create a location (e.g. Block A · Ground floor) and add its activities.'}</span>
          <button type="button" class="sp-btn" onclick="window._spGo('locs')">${nL ? 'Open locations' : '+ Create location'}</button></div>`);
  return `<header class="sp-head"><div><h2>Scheduling</h2><small>${esc(proj().name || '')}</small></div>
      <button type="button" class="sp-btn ghost" onclick="window._spGo('locs')">📍 Locations <b>${nL}</b></button></header>
    <div class="sp-tabs" role="tablist">${tab('pending', 'Pending for Scheduling', pending.length)}${tab('plan', 'Plan', all.length - pending.length)}</div>
    ${body}
    <p class="sp-hpd">Working hours per day <input type="number" inputmode="decimal" min="1" max="24" value="${hpd()}" onchange="window._spHpd(this.value)" aria-label="Working hours per day"> — used to turn hours into days.</p>
    ${_legacyLinks()}`;
}
window._spHpd = v => { const n = N(v); if (!(n >= 1 && n <= 24)) { showToast('Enter 1 to 24 hours', 'error'); _re(); return; } proj().planHoursPerDay = n; saveAllData(); _re(); };

function _who(a) {
  if (a.assignee?.kind !== 'sub') return '<span class="sp-chip">In-house</span>';
  const hit = woLineOf(a);
  return `<span class="sp-chip sub">${esc(gangName(a.assignee.gangId))}${hit ? ' · ' + esc(hit.wo.woNo) : ''}</span>${hit ? '' : '<span class="sp-chip warn">No Work Order item</span>'}`;
}
function _pendingCard(a) {
  const l = locById(a.locationId);
  return `<article class="sp-card"><div class="sp-card-t"><b>${esc(a.name)}</b><small>📍 ${esc(l?.name || '—')} · ${esc(a.trade || '')}${N(a.qty) ? ` · ${fq(a.qty)} ${esc(a.unit || '')}` : ''}</small></div>
    <div class="sp-chips">${_who(a)}</div>
    <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._spSchedule('${a.id}')">Schedule</button><button type="button" class="sp-btn ghost" onclick="window._spActForm('${a.locationId}','${a.id}')">Edit</button></div></article>`;
}
const BADGE = { 'On Track': 'ok', Delayed: 'bad', Done: 'done', 'Not started': '' };
function _planCard(a) {
  const l = locById(a.locationId), s = a.schedule, pva = planVsActual(a, arr('planActuals'), today(), hpd());
  return `<article class="sp-card"><div class="sp-card-t"><b>${esc(a.name)}</b><span class="sp-badge ${BADGE[pva.status]}">${pva.status}</span>
      <small>📍 ${esc(l?.name || '—')} · ${esc(a.trade || '')} · 👷 ${esc(userName(s.engineerId) || '—')}</small>
      <small>🗓 ${nice(s.start)} → ${nice(s.finish)} · ${durationLabel(s.days, s.hours)}</small></div>
    <div class="sp-chips">${_who(a)}</div>
    <div class="sp-prog" aria-label="${pva.progress}% done"><i style="width:${pva.progress}%"></i></div><small class="sp-prog-t">${pva.progress}% · ${fq(pva.rows[0].actual)} of ${fq(a.qty)} ${esc(a.unit || '')}</small>
    <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._spActual('${a.id}','${today()}')">Log today</button><button type="button" class="sp-btn ghost" onclick="window._spSchedule('${a.id}')">Reschedule</button></div></article>`;
}

// ── Locations ────────────────────────────────────────────────────────────────
function _locsView() {
  const list = locs();
  return `<header class="sp-head"><div><h2>Locations</h2><small>Each location has a date window; its activities are scheduled inside it.</small></div>
      <button type="button" class="sp-btn" onclick="window._spLocForm()">+ New location</button></header>
    ${list.length ? `<div class="sp-list">${list.map(l => {
      const a = acts(l.id), sch = a.filter(isScheduled).length;
      return `<button type="button" class="sp-card sp-loc" onclick="window._spGo('loc','${l.id}')"><div class="sp-card-t"><b>${esc(l.name)}</b>
        <small>🗓 ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${allottedDays(l)} allotted days</b></small>
        <small>${a.length} activit${a.length === 1 ? 'y' : 'ies'} · ${sch} scheduled</small></div><span class="sp-chev" aria-hidden="true">›</span></button>`;
    }).join('')}</div>` : `<div class="sp-empty"><b>No locations yet</b><span>For example "Block A · Ground floor" from 1 Jan to 31 Jan.</span></div>`}`;
}
window._spLocForm = function (id) {
  const l = id ? locById(id) : {};
  openFormModal(id ? 'Edit location' : 'New location', `<div class="sp-form">
    <label class="sp-f">Location name<input id="spLocName" value="${esc(l.name || '')}" placeholder="e.g. Block A · Ground floor" enterkeyhint="next"></label>
    <label class="sp-f">Project / site<input value="${esc(proj().name || '')}" disabled></label>
    <div class="sp-2"><label class="sp-f">Start date<input id="spLocStart" type="date" value="${esc(l.startDate || today())}" oninput="window._spLocDays()"></label>
      <label class="sp-f">Finish date<input id="spLocFinish" type="date" value="${esc(l.finishDate || '')}" oninput="window._spLocDays()"></label></div>
    <p class="sp-note" id="spLocDays"></p></div>`, { grid: 1, width: 480, onSave: `window._spLocSave('${id || ''}')` });
  window._spLocDays();
};
window._spLocDays = function () {
  const el = document.getElementById('spLocDays'); if (!el) return;
  const n = allottedDays({ startDate: document.getElementById('spLocStart').value, finishDate: document.getElementById('spLocFinish').value });
  el.innerHTML = n ? `Total allotted days: <b>${n}</b>` : 'Pick a finish date on or after the start date.';
};
window._spLocSave = function (id) {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const name = v('spLocName'), startDate = v('spLocStart'), finishDate = v('spLocFinish');
  if (!name) { showToast('Name the location', 'error'); return; }
  if (!allottedDays({ startDate, finishDate })) { showToast('Finish date must be on or after the start date', 'error'); return; }
  if (id) {
    const bad = acts(id).filter(a => isScheduled(a) && !validateSchedule({ startDate, finishDate }, a.schedule, hpd()).ok);
    if (bad.length) { showToast(`${bad.length} scheduled activit${bad.length === 1 ? 'y falls' : 'ies fall'} outside these dates — reschedule ${bad.length === 1 ? 'it' : 'them'} first`, 'error'); return; }
    Object.assign(locById(id), { name, startDate, finishDate, updatedAt: new Date().toISOString() });
  } else {
    const l = window.stampCreate ? window.stampCreate({ id: uid('ploc'), projectId: pid(), name, startDate, finishDate }) : { id: uid('ploc'), projectId: pid(), name, startDate, finishDate, createdAt: new Date().toISOString() };
    arr('planLocations').push(l); _locId = l.id; _view = 'loc';
  }
  saveAllData(); closeFormModal(); _re();
};
window._spLocDel = function (id) {
  const a = acts(id);
  if (a.some(x => actualsOf(x.id).length)) { showToast('Work has been logged in this location — it can’t be deleted', 'error'); return; }
  if (!confirm(`Delete this location${a.length ? ` and its ${a.length} activit${a.length === 1 ? 'y' : 'ies'}` : ''}?`)) return;
  const ids = new Set(a.map(x => x.id));
  keepOnly('planActivities', x => !ids.has(x.id));
  keepOnly('planLocations', x => x.id !== id);
  saveAllData(); _view = 'locs'; _re();
};

function _locView(l) {
  const list = acts(l.id), al = allottedDays(l);
  const byTrade = {}; list.forEach(a => { (byTrade[a.trade || 'Other'] = byTrade[a.trade || 'Other'] || []).push(a); });
  const order = [...TRADE_TYPES, ...Object.keys(byTrade).filter(t => !TRADE_TYPES.includes(t))].filter(t => byTrade[t]);
  return `<header class="sp-head"><div><h2>${esc(l.name)}</h2><small>🗓 ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${al} allotted days</b></small></div>
      <div class="sp-head-a"><button type="button" class="sp-btn ghost sm" onclick="window._spLocForm('${l.id}')">Edit</button><button type="button" class="sp-btn ghost sm danger" onclick="window._spLocDel('${l.id}')">Delete</button></div></header>
    <button type="button" class="sp-btn wide" onclick="window._spActForm('${l.id}')">+ Add activity</button>
    ${order.length ? order.map(t => `<section class="sp-trade"><h3>${esc(t)} <span>${byTrade[t].length}</span></h3><div class="sp-list">${byTrade[t].map(a => `<article class="sp-card">
      <div class="sp-card-t"><b>${esc(a.name)}</b>${isScheduled(a) ? `<span class="sp-badge ok">Scheduled</span>` : '<span class="sp-badge">Pending</span>'}
        <small>${N(a.qty) ? `${fq(a.qty)} ${esc(a.unit || '')} · ` : ''}${_resSummary(a)}</small>
        ${isScheduled(a) ? `<small>🗓 ${nice(a.schedule.start)} → ${nice(a.schedule.finish)} · 👷 ${esc(userName(a.schedule.engineerId) || '—')}</small>` : ''}</div>
      <div class="sp-chips">${_who(a)}</div>
      <div class="sp-card-a"><button type="button" class="sp-btn ghost" onclick="window._spActForm('${l.id}','${a.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._spSchedule('${a.id}')">${isScheduled(a) ? 'Reschedule' : 'Schedule'}</button><button type="button" class="sp-btn ghost" onclick="window._spDelay('${a.id}')">⚠ Issue / delay</button><button type="button" class="sp-btn ghost danger" aria-label="Delete activity" onclick="window._spActDel('${a.id}')">🗑</button></div>
    </article>`).join('')}</div></section>`).join('') : '<div class="sp-empty"><b>No activities yet</b><span>Add Construction, Fabrication, Painting or Tile Work items — or a trade of your own.</span></div>'}`;
}
const _resSummary = a => [
  (a.labour || []).length ? '👷 ' + a.labour.map(r => `${fq(r.count)} ${r.type}`).join(', ') : '',
  (a.machinery || []).length ? '🚜 ' + a.machinery.map(r => `${fq(r.count || 1)} ${r.type}${N(r.hours) ? ` ${fq(r.hours)}h` : ''}`).join(', ') : '',
  (a.materials || []).length ? '🧱 ' + a.materials.map(r => `${r.item} ${fq(r.qty)} ${r.unit || ''}`).join(', ') : '',
].filter(Boolean).map(esc).join(' · ') || 'No resources planned';

// ── Resource rows (labour / machinery / materials), shared by plan + actual forms ──
const ROWDEF = {
  labour: [['type', 'Labour type', 'text', 'spLabT'], ['count', 'Count', 'decimal']],
  machinery: [['type', 'Machine', 'text', 'spMachT'], ['count', 'Count', 'decimal'], ['hours', 'Hours', 'decimal']],
  materials: [['item', 'Material', 'text', 'spMatT'], ['qty', 'Qty', 'decimal'], ['unit', 'Unit', 'text', 'spUnitT']],
};
const ADDLBL = { labour: '+ Labour', machinery: '+ Machine', materials: '+ Material' };
function _rowHTML(kind, r = {}) {
  const w = kind === 'labour' && (r.workerIds || []).length ? ` data-w="${esc(r.workerIds.join(','))}"` : '';
  return `<div class="sp-row" data-kind="${kind}"${w}>${ROWDEF[kind].map(([f, lbl, t, list]) => `<label class="sp-rf${t === 'text' ? ' grow' : ''}"><span>${lbl}</span><input data-f="${f}" ${t === 'decimal' ? 'type="number" inputmode="decimal" min="0" step="any"' : 'type="text"'}${list ? ` list="${list}"` : ''} value="${esc(r[f] ?? '')}" enterkeyhint="next"></label>`).join('')}
    <button type="button" class="sp-x" aria-label="Remove row" onclick="this.closest('.sp-row').remove();window._spActRecalc?.()">✕</button></div>`;
}
function _rowsBlock(kind, title, rows, extra = '') {
  return `<fieldset class="sp-rows" data-kind="${kind}"><legend>${title}</legend><div class="sp-rows-l">${(rows || []).map(r => _rowHTML(kind, r)).join('')}</div>
    <div class="sp-rows-a"><button type="button" class="sp-btn ghost sm" onclick="window._spAddRow(this,'${kind}')">${ADDLBL[kind]}</button>${extra}</div></fieldset>`;
}
window._spAddRow = function (btn, kind) {
  const l = btn.closest('.sp-rows').querySelector('.sp-rows-l');
  l.insertAdjacentHTML('beforeend', _rowHTML(kind)); l.lastElementChild.querySelector('input')?.focus();
};
function _readRows(kind) {
  return [...document.querySelectorAll(`.sp-rows[data-kind="${kind}"] .sp-row`)].map(row => {
    const o = {}; row.querySelectorAll('[data-f]').forEach(i => { o[i.dataset.f] = i.type === 'number' ? N(i.value) : i.value.trim(); });
    if (row.dataset.w) o.workerIds = row.dataset.w.split(',').filter(Boolean); // keeps who worked (Worker Profile)
    return o;
  }).filter(o => String(o.type || o.item || '').trim());
}
const _datalists = () => `<datalist id="spLabT">${LAB_TYPES.map(t => `<option value="${t}">`).join('')}</datalist>
  <datalist id="spMachT">${[...new Set([...MACH_TYPES, ...(state.equipmentList || []).map(e => e.name).filter(Boolean)])].map(t => `<option value="${esc(t)}">`).join('')}</datalist>
  <datalist id="spMatT">${[...new Set([...(state.itemsMaster || []), ...(state.rawMaterials || [])].map(i => i.name || i.itemName).filter(Boolean))].slice(0, 300).map(t => `<option value="${esc(t)}">`).join('')}</datalist>
  <datalist id="spUnitT">${UNITS.map(u => `<option value="${u}">`).join('')}</datalist>`;

// ── Activity form ────────────────────────────────────────────────────────────
window._spActForm = function (locId, id) {
  const a = id ? actById(id) : { trade: 'Construction', assignee: { kind: 'inhouse' } };
  const tr = trades(), custom = a.trade && !tr.includes(a.trade);
  const sub = a.assignee?.kind === 'sub';
  openFormModal(id ? 'Edit activity' : 'Add activity', `<div class="sp-form">${_datalists()}
    <label class="sp-f">Activity name<input id="spActName" value="${esc(a.name || '')}" placeholder="e.g. Slab shuttering, Wall putty, Floor tiling" enterkeyhint="next"></label>
    <label class="sp-f">Trade<select id="spActTrade" onchange="document.getElementById('spActTradeC').hidden=this.value!=='__c'">${tr.map(t => `<option ${t === a.trade ? 'selected' : ''}>${esc(t)}</option>`).join('')}<option value="__c" ${custom ? 'selected' : ''}>+ Custom trade…</option></select></label>
    <label class="sp-f" id="spActTradeC" ${custom ? '' : 'hidden'}>Custom trade<input id="spActTradeIn" value="${custom ? esc(a.trade) : ''}" placeholder="e.g. Waterproofing"></label>
    <div class="sp-2"><label class="sp-f">Quantity<input id="spActQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(a.qty ?? '')}"></label>
      <label class="sp-f">Unit<input id="spActUnit" list="spUnitT" value="${esc(a.unit || '')}" placeholder="Sqm"></label></div>
    ${_rowsBlock('labour', 'Planned labour (per day)', a.labour)}
    ${_rowsBlock('machinery', 'Machinery', a.machinery)}
    ${_rowsBlock('materials', 'Materials', a.materials)}
    <fieldset class="sp-rows"><legend>Assigned to</legend>
      <div class="sp-seg"><label><input type="radio" name="spWho" value="inhouse" ${sub ? '' : 'checked'} onchange="window._spWho()"><span>In-house labour</span></label><label><input type="radio" name="spWho" value="sub" ${sub ? 'checked' : ''} onchange="window._spWho()"><span>Sub contractor</span></label></div>
      <div id="spWhoSub" ${sub ? '' : 'hidden'}><label class="sp-f">Sub contractor<select id="spActGang" onchange="window._spWoBox()"><option value="">— Pick —</option>${gangs().map(g => `<option value="${g.id}" ${g.id === a.assignee?.gangId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
        <div id="spWoBox" data-line="${esc(a.assignee?.woLineId || '')}"></div></div></fieldset></div>`,
    { grid: 1, width: 560, onSave: `window._spActSave('${locId}','${id || ''}')` });
  window._spWoBox();
};
window._spWho = function () {
  const sub = document.querySelector('input[name="spWho"]:checked')?.value === 'sub';
  document.getElementById('spWhoSub').hidden = !sub; if (sub) window._spWoBox();
};
/** The picked sub contractor's Work Order items, or a clear "prepare a Work Order" flag. */
window._spWoBox = function () {
  const box = document.getElementById('spWoBox'); if (!box) return;
  const g = document.getElementById('spActGang')?.value, cur = box.dataset.line;
  if (!g) { box.innerHTML = ''; return; }
  const ls = woLines(g);
  box.innerHTML = ls.length
    ? `<label class="sp-f">Work Order item<select id="spActWoLine"><option value="">— Pick the item this work is paid on —</option>${ls.map(({ wo, line }) => `<option value="${esc(line.id)}" data-wo="${esc(wo.id)}" ${line.id === cur ? 'selected' : ''}>${esc(wo.woNo)} · ${esc(line.description || line.code)} (${esc(line.unit || '')})</option>`).join('')}</select></label>`
    : `<div class="sp-flag"><b>${esc(gangName(g))} has no Work Order on this project yet.</b><span>You can save the activity now; its daily work reaches their Daily Log once a Work Order item is linked.</span>
        <button type="button" class="sp-btn sm" onclick="window.closeFormModal();window._spPrepWo('${g}')">Prepare Work Order</button></div>`;
};
window._spPrepWo = function (gangId) {
  window.switchView?.('labourView'); window._openLabourSection?.('piecerate');
  setTimeout(() => window._woForm?.(gangId), 60);
};
window._spActSave = function (locId, id) {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const name = v('spActName');
  let trade = v('spActTrade'); if (trade === '__c') trade = v('spActTradeIn');
  if (!name) { showToast('Name the activity', 'error'); return; }
  if (!trade) { showToast('Pick or type the trade', 'error'); return; }
  const sub = document.querySelector('input[name="spWho"]:checked')?.value === 'sub';
  const gangId = sub ? v('spActGang') : '';
  if (sub && !gangId) { showToast('Pick the sub contractor', 'error'); return; }
  const lineSel = document.getElementById('spActWoLine');
  const woLineId = sub && lineSel ? lineSel.value : '', woId = woLineId ? lineSel.selectedOptions[0]?.dataset.wo || '' : '';
  const data = { name, trade, qty: N(v('spActQty')), unit: v('spActUnit'), labour: _readRows('labour'), machinery: _readRows('machinery'), materials: _readRows('materials'),
    assignee: sub ? { kind: 'sub', gangId, woId, woLineId } : { kind: 'inhouse' }, updatedAt: new Date().toISOString() };
  if (id) Object.assign(actById(id), data);
  else {
    const base = { id: uid('pact'), projectId: pid(), locationId: locId, schedule: null, ...data };
    arr('planActivities').push(window.stampCreate ? window.stampCreate(base) : base);
  }
  saveAllData(); closeFormModal(); _re();
  showToast(id ? 'Activity updated' : 'Activity added — it is in Pending for Scheduling', 'success');
};
window._spActDel = function (id) {
  if (actualsOf(id).length) { showToast('Work has been logged on this activity — it can’t be deleted', 'error'); return; }
  if (!confirm('Delete this activity?')) return;
  keepOnly('planActivities', x => x.id !== id); saveAllData(); _re();
};

// ── Schedule form (hard cap to the location window) ──────────────────────────
let _schId = null;
window._spSchedule = function (id) {
  const a = actById(id); if (!a) return;
  _schId = id;
  const l = locById(a.locationId) || {}, s = a.schedule || {};
  const us = users();
  openFormModal('Schedule activity', `<div class="sp-form">
    <p class="sp-note"><b>${esc(a.name)}</b> · 📍 ${esc(l.name || '—')}<br>Location window ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${allottedDays(l)} allotted days</b> · ${hpd()} h/day</p>
    <label class="sp-f">Engineer / Supervisor<select id="spSchEng"><option value="">— Assign —</option>${us.map(u => `<option value="${u.id}" ${u.id === s.engineerId ? 'selected' : ''}>${esc(u.name || u.username || u.email)}${u.role ? ' · ' + esc(u.role) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Planned start<input id="spSchStart" type="date" value="${esc(s.start || l.startDate || '')}" min="${esc(l.startDate || '')}" max="${esc(l.finishDate || '')}" oninput="window._spSchCheck()"></label>
    <div class="sp-2"><label class="sp-f">Days<input id="spSchDays" type="number" inputmode="numeric" min="0" step="1" value="${esc(s.days ?? '')}" placeholder="0" oninput="window._spSchCheck()"></label>
      <label class="sp-f">Hours<input id="spSchHours" type="number" inputmode="decimal" min="0" step="any" value="${esc(s.hours ?? '')}" placeholder="0" oninput="window._spSchCheck()"></label></div>
    <p class="sp-check" id="spSchMsg" role="status" aria-live="polite"></p>
    ${isScheduled(a) ? `<button type="button" class="sp-btn ghost sm" onclick="window._spUnschedule('${id}')">Move back to Pending</button>` : ''}</div>`,
    { grid: 1, width: 460, onSave: `window._spSchSave('${id}')`, saveLabel: 'Save to plan' });
  window._spSchCheck();
};
function _schInput() { const v = k => document.getElementById(k)?.value || ''; return { start: v('spSchStart'), days: N(v('spSchDays')), hours: N(v('spSchHours')), engineerId: v('spSchEng') }; }
window._spSchCheck = function () {
  const el = document.getElementById('spSchMsg'); if (!el) return null;
  const a = actById(_schId), l = locById(a?.locationId) || {}, inp = _schInput();
  const r = validateSchedule(l, inp, hpd());
  const pristine = !inp.days && !inp.hours;
  el.className = 'sp-check' + (r.ok ? ' ok' : pristine ? '' : ' bad');
  el.innerHTML = r.ok ? `Finishes <b>${nice(r.finish)}</b> · uses ${r.calDays} of ${r.remaining} remaining allotted day${r.remaining === 1 ? '' : 's'}`
    : pristine ? `${r.remaining} allotted day${r.remaining === 1 ? '' : 's'} available from this start.` : `⚠ ${esc(r.error)}${/allotted/.test(r.error) ? '' : ` ${r.remaining} allotted day${r.remaining === 1 ? '' : 's'} remaining in this location.`}`;
  return r;
};
window._spSchSave = function (id) {
  const a = actById(id); if (!a) return;
  const inp = _schInput();
  const r = window._spSchCheck();
  if (!inp.engineerId) { const el = document.getElementById('spSchMsg'); el.className = 'sp-check bad'; el.textContent = '⚠ Assign an Engineer / Supervisor.'; return; }
  if (!r || !r.ok) { document.getElementById('spSchMsg')?.classList.add('bad'); return; }   // blocked — the reason is already shown
  a.schedule = { engineerId: inp.engineerId, start: inp.start, days: inp.days, hours: inp.hours, finish: r.finish, scheduledAt: new Date().toISOString() };
  a.updatedAt = new Date().toISOString();
  saveAllData(); closeFormModal(); _tab = 'plan'; _re();
  showToast(`Scheduled ${nice(inp.start)} → ${nice(r.finish)}`, 'success');
};
window._spUnschedule = function (id) { const a = actById(id); if (!a) return; a.schedule = null; a.updatedAt = new Date().toISOString(); saveAllData(); closeFormModal(); _re(); };

// ── Daily Report: Plan vs Actual ─────────────────────────────────────────────
/** Activities to show on a Daily Report date: running that day, or with work logged that day. */
export function dayActivities(date) {
  const logged = new Set(arr('planActuals').filter(x => x.projectId === pid() && x.date === date).map(x => x.activityId));
  return acts().filter(a => activeOn(a, date) || logged.has(a.id));
}
/** The Daily Report step: { count, done, body } or null when the project has no plan. */
window.spDayStep = function (date, locked) {
  if (!locs().length) return null;
  const list = dayActivities(date);
  const done = list.filter(a => arr('planActuals').some(x => x.activityId === a.id && x.date === date)).length;
  const byLoc = {}; list.forEach(a => { (byLoc[a.locationId] = byLoc[a.locationId] || []).push(a); });
  const body = list.length ? Object.entries(byLoc).map(([lid, as]) => `<div class="sp-day-loc"><h4>📍 ${esc(locById(lid)?.name || '—')}</h4><ul class="eod-list">${as.map(a => {
      const pva = planVsActual(a, arr('planActuals'), date, hpd());
      const t = arr('planActuals').find(x => x.activityId === a.id && x.date === date);
      return `<li class="sp-day-row" role="button" tabindex="0" onclick="window._spActual('${a.id}','${date}')" onkeydown="if(event.key==='Enter')this.click()">
        <div class="eod-li-main"><b>${esc(a.name)}</b><small>${esc(a.trade || '')} · ${t ? `today ${fq(t.qty)} ${esc(a.unit || '')}` : 'nothing logged today'}${a.assignee?.kind === 'sub' ? ' · ' + esc(gangName(a.assignee.gangId)) : ''}${t?.needsWo ? ' · ⚠ no Work Order' : ''}</small>
          <div class="sp-prog sm"><i style="width:${pva.progress}%"></i></div></div>
        <div class="eod-li-r"><span class="sp-badge ${BADGE[pva.status]}">${pva.status}</span><small>${pva.progress}%</small></div></li>`;
    }).join('')}</ul></div>`).join('')
    : '<p class="eod-hint" style="margin:0 0 10px">No planned activity runs on this day. Schedule activities in Scheduling.</p>';
  return { count: list.length, done, body: body + `<button type="button" class="eod-btn wide ghost" onclick="window.switchView('scheduleBuilderView')">Open Scheduling</button>`, locked };
};

/** Log an issue, change or delay for this activity (delayLog.js), project / location / activity filled in. */
window._spDelay = function (id, date) {
  const a = actById(id); if (!a) return;
  window._dlNew?.({ locationId: a.locationId, activityId: a.id, date: date || today() });
};

let _actCtx = null;   // { id, date }
window._spActual = function (id, date) {
  const a = actById(id); if (!a) return;
  date = date || today();
  const t = arr('planActuals').find(x => x.activityId === id && x.date === date) || {};
  const dpr = (state.dailyProgress || []).find(x => x.projectId === pid() && (x.date || '').slice(0, 10) === date);
  const locked = !!dpr?.eodSubmitted;
  _actCtx = { id, date, locked };
  const sub = a.assignee?.kind === 'sub', hit = woLineOf(a);
  const subNote = !sub ? '' : hit
    ? `<p class="sp-note">🔗 Syncs to <b>${esc(gangName(a.assignee.gangId))}</b>’s Daily Log on ${esc(hit.wo.woNo)} · ${esc(hit.line.description || hit.line.code)}.</p>`
    : `<div class="sp-flag"><b>No Work Order item linked for ${esc(gangName(a.assignee.gangId))}.</b><span>This work is saved here and flagged; it reaches their Daily Log once the activity is linked to a Work Order item.</span>
        <button type="button" class="sp-btn sm" onclick="window.closeFormModal();window._spPrepWo('${a.assignee.gangId}')">Prepare Work Order</button></div>`;
  openFormModal(`${esc(a.name)} · ${nice(date)}`, `<div class="sp-form">${_datalists()}
    <p class="sp-note">📍 ${esc(locById(a.locationId)?.name || '—')}${isScheduled(a) ? ` · plan ${nice(a.schedule.start)} → ${nice(a.schedule.finish)} (${durationLabel(a.schedule.days, a.schedule.hours)})` : ' · not scheduled'}
      <button type="button" class="sp-inl" onclick="window.closeFormModal();window._spDelay('${a.id}','${date}')">⚠ Report issue / delay</button></p>
    ${subNote}
    <div id="spPva"></div>
    <div class="sp-2"><label class="sp-f">Quantity done today${a.unit ? ` (${esc(a.unit)})` : ''}<input id="spAQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(t.qty ?? '')}" oninput="window._spActRecalc()"></label>
      <label class="sp-f">Hours worked<input id="spAHrs" type="number" inputmode="decimal" min="0" step="any" value="${esc(t.hours ?? '')}" placeholder="${hpd()}" oninput="window._spActRecalc()"></label></div>
    ${_rowsBlock('labour', 'Actual labour', t.labour || [], `<button type="button" class="sp-btn sm" onclick="window._spPullAtt()">⇣ Pull from Attendance</button>`)}
    <p class="sp-note" id="spAttNote" hidden></p>
    ${_rowsBlock('machinery', 'Machinery used', t.machinery || [])}
    ${_rowsBlock('materials', 'Materials used', t.materials || [])}
    <label class="sp-f">Note<input id="spANote" value="${esc(t.note || '')}" placeholder="Optional"></label>
    ${locked ? '<p class="sp-note">🔒 This day’s report is submitted — view only.</p>' : ''}</div>`,
    { grid: 1, width: 600, ...(locked ? {} : { onSave: 'window._spActualSave()' }) });
  const m = document.getElementById('tssFormModal');
  m?.addEventListener('input', e => { if (e.target.closest('.sp-rows')) window._spActRecalc(); });
  if (locked) m?.querySelectorAll('input,select,.sp-x,.sp-rows-a button').forEach(e => { e.disabled = true; });
  window._spActRecalc();
};
function _draftActual() {
  const v = k => document.getElementById(k)?.value || '';
  return { activityId: _actCtx.id, date: _actCtx.date, qty: N(v('spAQty')), hours: N(v('spAHrs')), labour: _readRows('labour'), machinery: _readRows('machinery'), materials: _readRows('materials'), note: v('spANote').trim() };
}
window._spActRecalc = function () {
  const box = document.getElementById('spPva'); if (!box || !_actCtx) return;
  const a = actById(_actCtx.id), d = _draftActual();
  const others = arr('planActuals').filter(x => !(x.activityId === d.activityId && x.date === d.date));
  const r = planVsActual(a, [...others, d], d.date, hpd());
  let grp = '';
  const rows = r.rows.map(x => {
    const g = x.group && x.group !== grp ? `<tr class="sp-pva-g"><th colspan="3">${(grp = x.group)}</th></tr>` : '';
    const over = x.plan && x.actual > x.plan;
    return `${g}<tr><td>${esc(x.label)}</td><td>${fq(x.plan)} <em>${esc(x.unit)}</em></td><td class="${over ? 'over' : ''}">${fq(x.actual)} <em>${esc(x.unit)}</em></td></tr>`;
  }).join('');
  box.innerHTML = `<div class="sp-pva"><div class="sp-pva-h"><b>Plan vs Actual</b><span class="sp-badge ${BADGE[r.status]}">${r.status}</span><span>${r.progress}% done</span></div>
    <div class="sp-prog"><i style="width:${r.progress}%"></i></div>
    <table><thead><tr><th></th><th>Plan</th><th>Actual to date</th></tr></thead><tbody>${rows}</tbody></table></div>`;
};
/** Fill labour rows from the day's attendance (the sub contractor's own workers for a sub activity),
 *  less what other activities already took that day — the rest can be split by editing counts. */
window._spPullAtt = function () {
  if (!_actCtx) return;
  const a = actById(_actCtx.id), gangId = a.assignee?.kind === 'sub' ? a.assignee.gangId : null;
  const att = attendanceRows(state, pid(), _actCtx.date, gangId);
  const note = document.getElementById('spAttNote');
  if (!att.length) { note.hidden = false; note.textContent = `No ${gangId ? esc(gangName(gangId)) + ' ' : ''}attendance marked for ${nice(_actCtx.date)}.`; return; }
  const taken = {};
  arr('planActuals').filter(x => x.projectId === pid() && x.date === _actCtx.date && x.activityId !== _actCtx.id)
    .forEach(x => (x.labour || []).forEach(r => { taken[r.type] = (taken[r.type] || 0) + N(r.count); }));
  const rows = att.map(r => ({ type: r.type, count: Math.max(0, Math.round((r.count - (taken[r.type] || 0)) * 2) / 2), workerIds: r.workerIds })).filter(r => r.count > 0);
  const list = document.querySelector('.sp-rows[data-kind="labour"] .sp-rows-l');
  list.innerHTML = rows.map(r => _rowHTML('labour', r)).join('');
  const tk = Object.values(taken).reduce((t, n) => t + n, 0);
  note.hidden = false;
  note.textContent = `${att.reduce((t, r) => t + r.count, 0)} present from attendance${tk ? ` · ${tk} already on other activities today` : ''}. Edit the counts to split workers between activities.`;
  window._spActRecalc();
};
window._spActualSave = function () {
  if (!_actCtx || _actCtx.locked) return;
  const a = actById(_actCtx.id), d = _draftActual();
  const list = arr('planActuals');
  let t = list.find(x => x.activityId === d.activityId && x.date === d.date);
  const empty = !d.qty && !d.hours && !d.labour.length && !d.machinery.length && !d.materials.length && !d.note;
  if (empty) {
    if (t) { window.prSyncPlanActual?.({ ...t, qty: 0 }, a, ''); keepOnly('planActuals', x => x.id !== t.id); }
    saveAllData(); closeFormModal(); window.renderExecution?.(); _re(); return;
  }
  if (!t) { t = { id: uid('pa'), projectId: pid(), locationId: a.locationId }; window.stampCreate?.(t); list.push(t); }
  Object.assign(t, d, { updatedAt: new Date().toISOString() });
  // Sub contractor work → their Daily Log (one entry per actual, keyed by this actual's id).
  if (a.assignee?.kind === 'sub') {
    const r = window.prSyncPlanActual?.(t, a, locById(a.locationId)?.name || '') || {};
    t.prLogId = r.logId || ''; t.needsWo = r.status === 'no-wo';
    if (r.status === 'no-wo') showToast('Saved — flagged: link a Work Order item so this reaches the sub contractor’s Daily Log', 'warning');
    if (r.status === 'billed') showToast('Already on a labour bill — the Daily Log keeps the billed quantity', 'warning');
  } else if (t.prLogId) { window.prSyncPlanActual?.({ ...t, qty: 0 }, { ...a, assignee: { kind: 'sub' } }, ''); t.prLogId = ''; t.needsWo = false; }
  saveAllData(); closeFormModal(); window.renderExecution?.(); _re();
  showToast('Actuals saved', 'success');
};
/** pieceRate.js calls this when a synced Daily Log quantity is edited there. */
window.spSetActualQty = function (actualId, qty) {
  const t = arr('planActuals').find(x => x.id === actualId); if (!t) return false;
  t.qty = N(qty); t.updatedAt = new Date().toISOString(); return true;
};
