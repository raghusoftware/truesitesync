/**
 * sitePlan.js — location-based Planning (Project → Planning tile) and Scheduling (Scheduling tile).
 *
 *   Planning       Locations → tasks with subtasks, "after" links, BOQ or non-BOQ items, planned
 *                  duration, labour / machinery / materials, priority, and the Engineer /
 *                  Supervisor (only an owner or admin assigns). Gantt tab with the critical path.
 *   Scheduling     Pending for Scheduling (planned tasks without dates) → Schedule one, or
 *                  ⚡ Auto-schedule all of them by dependencies, priority and labour on hand.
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
import { DEFAULT_HPD, TRADE_TYPES, PRIORITIES, allottedDays, daysBetween, duration, durationLabel, validateSchedule, isScheduled, activeOn, planVsActual, attendanceRows, taskTree, leafPreds, leafPredLinks, linkStart, LINK_TYPES, wbsCodes, criticalPath, autoSchedule, planCalDays } from './sitePlanCalc.js?v=1.3.0';
import { isCurrentUserAdmin, getCurrentUser } from './rbac.js';
import { planCoreInit, lookaheadView, milestonesView, calendarLine } from './planCore.js?v=1.0.1';
import { makeCal } from './workCalendar.js?v=1.0.0';
import { clashes, clashesOf, allocCheck, resourceDays } from './resourceCalc.js?v=1.0.0';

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
/** Project work calendar (week-offs, holidays, shifts) — null = every day works. */
const cal = () => proj().planCalendar || null;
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

// Planning surface (execEngineView): 'locs' | 'loc' | 'gantt' | 'ahead' | 'ms'.  Scheduling surface: tabs only.
let _view = 'locs', _locId = null, _tab = 'pending';
const _f = { loc: '', trade: '', eng: '' };
const _onPlanning = () => window.__currentViewId === 'execEngineView';
const _re = () => {
  if (window.__currentViewId === 'scheduleBuilderView') { const h = document.getElementById('scheduleBuilderContent'); if (h) renderSitePlan(h); }
  else if (_onPlanning()) { const h = document.getElementById('execEngineContent'); if (h) renderSitePlanning(h); }
};
/** Owner / admin decide who (engineer / supervisor) is assigned. */
const _canAssign = () => { try { return !!isCurrentUserAdmin(); } catch { return true; } };
const _tree = () => taskTree(acts());
const _isLeaf = id => _tree().isLeaf(id);
const _leaves = list => { const tr = _tree(); return list.filter(a => tr.isLeaf(a.id)); };

/** Back inside Planning: location → locations; Gantt → locations. true = handled. */
window._spBack = function () {
  if (!_onPlanning()) return false;
  if (_view !== 'locs') { _view = 'locs'; _re(); return true; }
  return false;
};
window._spGo = (v, id) => {
  if (['loc', 'locs', 'gantt', 'ahead', 'ms'].includes(v)) { _view = v; if (id) _locId = id; window._eePlan?.(); if (!_onPlanning()) { window.switchView?.('execEngineView'); return; } }
  _re(); window.scrollTo?.(0, 0);
};
window._spTab = t => { _tab = t; _re(); };
window._spFilter = (k, v) => { _f[k] = v; _re(); };

// ── Main render ──────────────────────────────────────────────────────────────
const _noProj = '<div class="sb-empty"><div style="font-size:34px">🗓️</div><p class="font-bold text-slate-700">Open a project first</p></div>';
/** Scheduling tile. */
export function renderSitePlan(host) {
  if (!pid()) { host.innerHTML = _noProj; return; }
  host.innerHTML = `<div class="sp">${_schedView()}</div>`;
}
window.renderSitePlan = renderSitePlan;
/** Planning tile. */
export function renderSitePlanning(host) {
  if (!pid()) { host.innerHTML = _noProj; return; }
  if (_view === 'loc' && !locById(_locId)) _view = 'locs';
  const V = { loc: () => _locView(locById(_locId)), gantt: _ganttView, ahead: lookaheadView, ms: milestonesView }[_view] || _locsView;
  host.innerHTML = `<div class="sp">${V()}</div>`;
}
window.renderSitePlanning = renderSitePlanning;
const _planTabs = () => {
  const t = (k, label, n) => { const on = k === 'locs' ? (_view === 'locs' || _view === 'loc') : _view === k; return `<button type="button" role="tab" aria-selected="${on}" class="sp-tab${on ? ' on' : ''}" onclick="window._spGo('${k}')">${label}${n != null ? `<span>${n}</span>` : ''}</button>`; };
  return `<div class="sp-tabs pk-tabs4" role="tablist">${t('locs', '📍 Locations', locs().length)}${t('gantt', '📊 Gantt')}${t('ahead', '📅 Look-ahead')}${t('ms', '🎯 Milestones')}</div>`;
};
const _meName = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || ''; } catch { return ''; } };
planCoreInit({ pid, proj, acts: () => acts(), locs, hpd, cal, today, userName, who: _meName, canAssign: _canAssign, tabs: _planTabs, re: () => _re() });

function _legacyLinks() {
  const old = (state.scheduleLocations || []).some(l => l.projectId === pid()) || (state.execActivities || []).some(a => a.projectId === pid() && a.schedule?.plannedStart);
  return old ? `<p class="sp-legacy">Earlier planners: <button type="button" onclick="window._sbSetMode('locations')">Location Planner</button> · <button type="button" onclick="window._sbSetMode('timeline')">Activity Timeline</button></p>` : '';
}

function _schedView() {
  const all = _leaves(acts());
  const pending = all.filter(a => !isScheduled(a)).sort((a, b) => (PRIORITIES.indexOf(a.priority || 'Medium') - PRIORITIES.indexOf(b.priority || 'Medium')));
  let planned = all.filter(isScheduled);
  if (_f.loc) planned = planned.filter(a => a.locationId === _f.loc);
  if (_f.trade) planned = planned.filter(a => a.trade === _f.trade);
  if (_f.eng) planned = planned.filter(a => a.schedule.engineerId === _f.eng);
  planned.sort((a, b) => a.schedule.start.localeCompare(b.schedule.start));
  const nL = locs().length;
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._spTab('${k}')">${label}${n != null ? `<span>${n}</span>` : ''}</button>`;
  const opt = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const engs = [...new Set(all.filter(isScheduled).map(a => a.schedule.engineerId).filter(Boolean))];
  const body = _tab === 'res' ? _resView() : _tab === 'plan'
    ? `<div class="sp-filters">
        <select aria-label="Filter by location" onchange="window._spFilter('loc',this.value)"><option value="">All locations</option>${opt(locs().map(l => [l.id, l.name]), _f.loc)}</select>
        <select aria-label="Filter by trade" onchange="window._spFilter('trade',this.value)"><option value="">All trades</option>${opt(trades().map(t => [t, t]), _f.trade)}</select>
        <select aria-label="Filter by engineer" onchange="window._spFilter('eng',this.value)"><option value="">All engineers</option>${opt(engs.map(e => [e, userName(e) || 'Unknown']), _f.eng)}</select></div>
      ${planned.length ? `<div class="sp-list">${planned.map(_planCard).join('')}</div>` : `<div class="sp-empty"><b>Nothing in the plan${_f.loc || _f.trade || _f.eng ? ' for these filters' : ' yet'}</b><span>Schedule activities from Pending for Scheduling.</span></div>`}`
    : (pending.length ? `<button type="button" class="sp-btn wide" onclick="window._spAuto()">⚡ Auto-schedule ${pending.length} task${pending.length === 1 ? '' : 's'}</button>
        <p class="sp-note">Auto-schedule follows the task links, then priority, and books labour against the workers on this project by trade.</p>
        <div class="sp-list">${pending.map(_pendingCard).join('')}</div>`
      : `<div class="sp-empty"><b>${all.length ? 'Everything is scheduled' : 'Nothing planned yet'}</b><span>${nL ? 'Plan tasks in a location — they wait here until scheduled.' : 'Start in Planning: create a location (e.g. Block A · Ground floor) and add its tasks.'}</span>
          <button type="button" class="sp-btn" onclick="window._spGo('locs')">Open Planning</button></div>`);
  return `<header class="sp-head"><div><h2>Scheduling</h2><small>${esc(proj().name || '')}</small></div>
      <button type="button" class="sp-btn ghost" onclick="window._spGo('locs')">🗓 Planning <b>${nL}</b></button></header>
    <div class="sp-tabs pk-tabs3" role="tablist">${tab('pending', 'Pending', pending.length)}${tab('plan', 'Plan', all.length - pending.length)}${tab('res', 'Resources', _clashCount() || null)}</div>
    ${body}
    <p class="sp-hpd">Working hours per day <input type="number" inputmode="decimal" min="1" max="24" value="${hpd()}" onchange="window._spHpd(this.value)" aria-label="Working hours per day"> — used to turn hours into days.</p>
    ${calendarLine()}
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
    <div class="sp-chips">${_who(a)}${_allocChips(a)}${_holdChip(a)}</div>
    <div class="sp-prog" aria-label="${pva.progress}% done"><i style="width:${pva.progress}%"></i></div><small class="sp-prog-t">${pva.progress}% · ${fq(pva.rows[0].actual)} of ${fq(a.qty)} ${esc(a.unit || '')}</small>
    <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._spActual('${a.id}','${today()}')">Log today</button><button type="button" class="sp-btn ghost" onclick="window._spAlloc('${a.id}')">👷 Allocate</button><button type="button" class="sp-btn ghost" onclick="window._inRequest?.('${a.id}'); window._inTab?.('ins')">🔍 Inspection</button><button type="button" class="sp-btn ghost" onclick="window._spSchedule('${a.id}')">Reschedule</button></div></article>`;
}

// ── Planning: locations ─────────────────────────────────────────────────────
function _locsView() {
  const list = locs();
  return `<header class="sp-head"><div><h2>Planning</h2><small>${esc(proj().name || '')} · plan by location, then schedule.</small></div>
      <button type="button" class="sp-btn" onclick="window._spLocForm()">+ New location</button></header>
    ${_planTabs()}
    ${list.length ? `<div class="sp-list">${list.map(l => {
      const a = _leaves(acts(l.id)), sch = a.filter(isScheduled).length;
      return `<button type="button" class="sp-card sp-loc" onclick="window._spGo('loc','${l.id}')"><div class="sp-card-t"><b>${esc(l.name)}</b>
        <small>🗓 ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${allottedDays(l, cal())} allotted days</b></small>
        <small>${acts(l.id).length} task${acts(l.id).length === 1 ? '' : 's'} · ${sch} of ${a.length} scheduled</small></div><span class="sp-chev" aria-hidden="true">›</span></button>`;
    }).join('')}</div>` : `<div class="sp-empty"><b>No locations yet</b><span>For example "Block A · Ground floor" from 1 Jan to 31 Jan. Then add its tasks — BOQ items or your own.</span></div>`}
    <p class="sp-legacy"><button type="button" onclick="window._eeLegacy?.()">Earlier activity list (baseline &amp; versions)</button></p>`;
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
    const bad = acts(id).filter(a => isScheduled(a) && !validateSchedule({ startDate, finishDate }, a.schedule, hpd(), cal()).ok);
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
  const all = acts(l.id), tr = taskTree(all), al = allottedDays(l, cal());
  const cp = criticalPath(acts(), locs(), { hpd: hpd(), cal: cal() });
  const rows = tr.ordered(), WB = wbsCodes(acts(), locs());
  const card = ({ task: a, depth }) => {
    const leaf = tr.isLeaf(a.id), r = cp.rows.get(a.id), pd = planCalDays(a, hpd());
    const deps = (a.deps || []).map(d => actById(d)?.name).filter(Boolean);
    const src = a.boqCode ? `<span class="sp-chip boq">BOQ ${esc(a.boqCode)}</span>` : '<span class="sp-chip">Non-BOQ</span>';
    const pr = a.priority && a.priority !== 'Medium' ? `<span class="sp-chip pr-${a.priority.toLowerCase()}">${esc(a.priority)}</span>` : '';
    return `<article class="sp-card sp-task${leaf ? '' : ' parent'}" style="--d:${Math.min(depth, 4)}" draggable="true" data-id="${a.id}" ondragstart="window._spDragTask(event,'${a.id}')" ondragover="window._spAllow(event)" ondragleave="window._spLeave(event)" ondrop="window._spDrop(event,'${a.id}')">
      <div class="sp-card-t">${WB.get(a.id) ? `<small class="sp-wbs">${WB.get(a.id)}</small>` : ''}<b>${esc(a.name)}</b>${!leaf ? `<span class="sp-badge">${tr.leavesOf(a.id).length} subtasks</span>` : isScheduled(a) ? `<span class="sp-badge ok">Scheduled</span>` : '<span class="sp-badge">Pending</span>'}${r?.critical ? '<span class="sp-badge bad">Critical</span>' : ''}
        <small>${esc(a.trade || '')}${N(a.qty) ? ` · ${fq(a.qty)} ${esc(a.unit || '')}` : ''}${leaf && pd ? ` · ⏱ ${durationLabel(a.planDays, a.planHours)}` : ''}${r ? ` · ${nice(r.es)} → ${nice(r.ef)}` : ''}</small>
        ${leaf ? `<small>${_resSummary(a)}</small>` : ''}
        ${deps.length ? `<small>↳ after ${esc(deps.join(', '))}</small>` : ''}
        ${a.engineerId || a.schedule?.engineerId ? `<small>👷 ${esc(userName(a.schedule?.engineerId || a.engineerId) || '—')}</small>` : ''}</div>
      <div class="sp-chips">${src}${pr}${leaf ? _who(a) : ''}</div>
      <div class="sp-card-a"><button type="button" class="sp-btn ghost" onclick="window._spActForm('${l.id}','${a.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._spActForm('${l.id}','','${a.id}')">+ Subtask</button>${leaf ? `<button type="button" class="sp-btn ghost" onclick="window._spDelay('${a.id}')">⚠ Issue</button>` : ''}<button type="button" class="sp-btn ghost danger" aria-label="Delete task" onclick="window._spActDel('${a.id}')">🗑</button></div>
    </article>`;
  };
  const late = rows.map(x => cp.rows.get(x.task.id)).filter(r => r && l.finishDate && r.ef > l.finishDate).length;
  return `<header class="sp-head"><div><h2>${esc(l.name)}</h2><small>🗓 ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${al} allotted days</b></small></div>
      <div class="sp-head-a"><button type="button" class="sp-btn ghost sm" onclick="window._spLocForm('${l.id}')">Edit</button><button type="button" class="sp-btn ghost sm danger" onclick="window._spLocDel('${l.id}')">Delete</button></div></header>
    ${_paletteHTML(l)}
    <div class="sp-quick"><input id="spQuick" type="text" placeholder="Type a non-BOQ task, e.g. Debris removal" enterkeyhint="done" aria-label="New non-BOQ task" onkeydown="if(event.key==='Enter'){event.preventDefault();window._spQuickAdd('${l.id}')}"><button type="button" class="sp-btn" onclick="window._spQuickAdd('${l.id}')" aria-label="Add task">+</button></div>
    <div class="sp-2"><button type="button" class="sp-btn ghost wide" onclick="window._spActForm('${l.id}')">+ Task with details</button><button type="button" class="sp-btn ghost wide" onclick="window._spGo('gantt')">📊 Gantt</button></div>
    ${late ? `<div class="sp-flag"><b>${late} task${late === 1 ? '' : 's'} would finish after this location’s finish date.</b><span>Shorten durations, change the links, or extend the location.</span></div>` : ''}
    <div class="sp-drop" ondragover="window._spAllow(event)" ondragleave="window._spLeave(event)" ondrop="window._spDrop(event,'')">
      ${rows.length ? `<div class="sp-list">${rows.map(card).join('')}</div><div class="sp-drop-tail">Drop here to add as a main task</div>` : '<div class="sp-empty"><b>No tasks yet</b><span>Drag BOQ items here (or tap them), or type a non-BOQ task above. Drop an item on a task to make it a subtask.</span></div>'}
    </div>`;
}
const _resSummary = a => [
  (a.labour || []).length ? '👷 ' + a.labour.map(r => `${fq(r.count)} ${r.type}`).join(', ') : '',
  (a.machinery || []).length ? '🚜 ' + a.machinery.map(r => `${fq(r.count || 1)} ${r.type}${N(r.hours) ? ` ${fq(r.hours)}h` : ''}`).join(', ') : '',
  (a.materials || []).length ? '🧱 ' + a.materials.map(r => `${r.item} ${fq(r.qty)} ${r.unit || ''}`).join(', ') : '',
].filter(Boolean).map(esc).join(' · ') || 'No resources planned';

// ── BOQ palette + drag & drop (Planning → location) ─────────────────────────
// Native HTML5 drag; touchDnd.js makes the same handlers work with a finger (hold, then drag).
let _palQ = '', _palOpen = true, _drag = null;
function _boqLeft() {
  const used = {}; acts().forEach(a => { if (a.boqCode) used[a.boqCode] = (used[a.boqCode] || 0) + N(a.qty); });
  return _boqList().map(b => ({ ...b, left: Math.max(0, Math.round((b.qty - (used[b.code] || 0)) * 100) / 100), usedHere: 0 }));
}
function _palChips(l) {
  const q = _palQ.trim().toLowerCase(), here = new Set(acts(l.id).map(a => a.boqCode).filter(Boolean));
  const items = _boqLeft().filter(b => !q || (b.code + ' ' + b.description).toLowerCase().includes(q));
  _boqCache = items;
  return items.length ? items.map(b => `<div role="button" tabindex="0" class="sp-pchip${here.has(b.code) ? ' in' : ''}${b.qty && !b.left ? ' done' : ''}" draggable="true" ondragstart="window._spDragBoq(event,'${esc(b.code)}')" onclick="window._spBoqAdd('${l.id}','${esc(b.code)}','')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}" title="Drag onto the task list or onto a task, or tap to add">
      <b>${esc(b.code)}</b><span>${esc(b.description)}</span><small>${b.qty ? (b.left ? `${fq(b.left)} ${esc(b.unit)} left` : 'Fully planned') : esc(b.unit)}${here.has(b.code) ? ' · ✓ here' : ''}</small></div>`).join('')
    : `<p class="sp-pempty">${_boqList().length ? 'No BOQ item matches.' : 'This project has no BOQ items yet — type non-BOQ tasks below.'}</p>`;
}
function _paletteHTML(l) {
  const n = _boqList().length;
  return `<section class="sp-pal${_palOpen ? '' : ' shut'}"><button type="button" class="sp-pal-h" onclick="window._spPalToggle()" aria-expanded="${_palOpen}"><span>📦 BOQ items <em>${n}</em></span><small>Hold &amp; drag onto the list, or tap to add</small><i aria-hidden="true">▾</i></button>
    <div class="sp-pal-b">${n > 6 ? `<input type="search" class="sp-pal-q" placeholder="Search BOQ code or item" value="${esc(_palQ)}" oninput="window._spPalQ(this.value,'${l.id}')" aria-label="Search BOQ items">` : ''}
      <div class="sp-pal-l" id="spPalList">${_palChips(l)}</div></div></section>`;
}
window._spPalToggle = () => { _palOpen = !_palOpen; document.querySelector('.sp-pal')?.classList.toggle('shut', !_palOpen); };
window._spPalQ = (v, locId) => { _palQ = v; const el = document.getElementById('spPalList'), l = locById(locId); if (el && l) el.innerHTML = _palChips(l); };
window._spDragBoq = (ev, code) => { _drag = { kind: 'boq', code }; try { ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setData('text/plain', code); } catch {} };
window._spDragTask = (ev, id) => { ev.stopPropagation?.(); _drag = { kind: 'task', id }; try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', id); } catch {} };
window._spAllow = ev => { ev.preventDefault(); ev.stopPropagation?.(); try { ev.dataTransfer.dropEffect = _drag?.kind === 'boq' ? 'copy' : 'move'; } catch {} ev.currentTarget?.classList?.add('sp-over'); };
window._spLeave = ev => { ev.currentTarget?.classList?.remove('sp-over'); };
const _descendants = id => { const tr = _tree(); return (function d(x) { return (tr.kids.get(x) || []).flatMap(k => [k.id, ...d(k.id)]); })(id); };
/** Drop on a task → becomes its subtask; drop on the list → main task. */
window._spDrop = function (ev, parentId) {
  ev.preventDefault(); ev.stopPropagation?.();
  document.querySelectorAll('.sp-over').forEach(x => x.classList.remove('sp-over'));
  const d = _drag; _drag = null; if (!d || !_locId) return;
  if (d.kind === 'boq') { window._spBoqAdd(_locId, d.code, parentId); return; }
  const a = actById(d.id); if (!a || d.id === parentId) return;
  if (parentId && _descendants(d.id).includes(parentId)) { showToast('A task can’t go inside its own subtask', 'error'); return; }
  if ((a.parentId || '') === (parentId || '')) return;
  if (parentId && (a.deps || []).includes(parentId)) a.deps = a.deps.filter(x => x !== parentId);
  a.parentId = parentId || ''; a.updatedAt = new Date().toISOString();
  const list = arr('planActivities'); list.splice(list.indexOf(a), 1); list.push(a);   // goes last under its new parent
  _summaryParent(parentId);
  saveAllData(); _re();
  showToast(parentId ? `“${a.name}” is now a subtask of “${actById(parentId)?.name}”` : `“${a.name}” is now a main task`, 'success');
};
/** A task that gets subtasks becomes a summary — its own schedule (if no work logged) is cleared. */
function _summaryParent(parentId) { const par = parentId && actById(parentId); if (par && isScheduled(par) && !actualsOf(par.id).length) { par.schedule = null; par.updatedAt = new Date().toISOString(); } }
function _addTask(locId, data, parentId) {
  const l = locById(locId); if (!l) return null;
  const base = { id: uid('pact'), projectId: pid(), locationId: locId, schedule: null, trade: parentId ? actById(parentId)?.trade || 'Construction' : 'Construction',
    qty: 0, unit: '', labour: [], machinery: [], materials: [], assignee: { kind: 'inhouse' }, boqCode: '', parentId: parentId || '', deps: [], planDays: 0, planHours: 0, priority: 'Medium', ...data, updatedAt: new Date().toISOString() };
  const t = window.stampCreate ? window.stampCreate(base) : base;
  arr('planActivities').push(t); _summaryParent(parentId);
  saveAllData(); _re(); return t;
}
window._spBoqAdd = function (locId, code, parentId) {
  const b = _boqLeft().find(x => x.code === code); if (!b) return;
  if (acts(locId).some(a => a.boqCode === code && (a.parentId || '') === (parentId || '')) && !confirm(`${b.code} is already in this location. Add it again?`)) return;
  const t = _addTask(locId, { name: b.description, boqCode: b.code, unit: b.unit, qty: b.qty ? (b.left || 0) : 0 }, parentId);
  if (t) showToast(`${b.code} added${parentId ? ' as a subtask' : ''} — tap Edit to set days, labour and links`, 'success');
};
window._spQuickAdd = function (locId) {
  const el = document.getElementById('spQuick'), name = (el?.value || '').trim();
  if (!name) { el?.focus(); return; }
  const t = _addTask(locId, { name }, '');
  if (t) { showToast(`“${name}” added — tap Edit for days and resources`, 'success'); setTimeout(() => document.getElementById('spQuick')?.focus(), 30); }
};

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
let _boqCache = [];
const _boqList = () => { const out = [], seen = new Set(); const p = proj();
  (p.boqs || []).forEach(g => (g.items || []).forEach(it => { const code = it.code || it.itemNo; if (!code || seen.has(code)) return; seen.add(code); out.push({ code, description: it.description || it.name || code, unit: it.uom || it.unit || '', qty: N(it.qty || it.quantity) }); }));
  (p.boqItems || []).forEach(it => { const code = it.code || it.itemNo || it.id; if (!code || seen.has(code)) return; seen.add(code); out.push({ code, description: it.description || it.name || code, unit: it.uom || it.unit || '', qty: N(it.qty || it.quantity) }); });
  return out; };
window._spActForm = function (locId, id, parentId) {
  const a = id ? actById(id) : { trade: parentId ? actById(parentId)?.trade || 'Construction' : 'Construction', assignee: { kind: 'inhouse' }, parentId: parentId || '', priority: 'Medium' };
  const tr = trades(), custom = a.trade && !tr.includes(a.trade);
  const sub = a.assignee?.kind === 'sub';
  _boqCache = _boqList();
  const tree = _tree(), blocked = new Set(id ? [id, ...tree.leavesOf(id), ...(function d(x) { return (tree.kids.get(x) || []).flatMap(k => [k.id, ...d(k.id)]); })(id)] : []);
  const others = tree.ordered().filter(x => !blocked.has(x.task.id));
  const parents = acts(locId).length ? tree.ordered().filter(x => x.task.locationId === locId && !blocked.has(x.task.id)) : [];
  const canAssign = _canAssign(), us = users();
  openFormModal(id ? 'Edit task' : parentId ? 'Add subtask' : 'Add task', `<div class="sp-form">${_datalists()}
    <div class="sp-seg"><label><input type="radio" name="spSrc" value="boq" ${a.boqCode ? 'checked' : ''} onchange="window._spSrc()"><span>BOQ item</span></label><label><input type="radio" name="spSrc" value="non" ${a.boqCode ? '' : 'checked'} onchange="window._spSrc()"><span>Non-BOQ</span></label></div>
    <label class="sp-f" id="spBoqWrap" ${a.boqCode ? '' : 'hidden'}>BOQ item<select id="spActBoq" onchange="window._spBoqPick()"><option value="">${_boqCache.length ? '— Pick a BOQ item —' : 'No BOQ items in this project'}</option>${_boqCache.map(b => `<option value="${esc(b.code)}" ${b.code === a.boqCode ? 'selected' : ''}>${esc(b.code)} · ${esc(String(b.description).slice(0, 70))}</option>`).join('')}</select></label>
    <label class="sp-f">Task name<input id="spActName" value="${esc(a.name || '')}" placeholder="e.g. Slab shuttering, Wall putty, Floor tiling" enterkeyhint="next"></label>
    ${parents.length ? `<label class="sp-f">Part of<select id="spActParent"><option value="">— Main task (no parent) —</option>${parents.map(x => `<option value="${x.task.id}" ${x.task.id === a.parentId ? 'selected' : ''}>${'— '.repeat(x.depth)}${esc(x.task.name)}</option>`).join('')}</select></label>` : ''}
    <label class="sp-f">Trade<select id="spActTrade" onchange="document.getElementById('spActTradeC').hidden=this.value!=='__c'">${tr.map(t => `<option ${t === a.trade ? 'selected' : ''}>${esc(t)}</option>`).join('')}<option value="__c" ${custom ? 'selected' : ''}>+ Custom trade…</option></select></label>
    <label class="sp-f" id="spActTradeC" ${custom ? '' : 'hidden'}>Custom trade<input id="spActTradeIn" value="${custom ? esc(a.trade) : ''}" placeholder="e.g. Waterproofing"></label>
    <div class="sp-2"><label class="sp-f">Quantity<input id="spActQty" type="number" inputmode="decimal" min="0" step="any" value="${esc(a.qty ?? '')}"></label>
      <label class="sp-f">Unit<input id="spActUnit" list="spUnitT" value="${esc(a.unit || '')}" placeholder="Sqm"></label></div>
    <div class="sp-2"><label class="sp-f">Planned days<input id="spActDays" type="number" inputmode="numeric" min="0" step="1" value="${esc(a.planDays ?? '')}" placeholder="0"></label>
      <label class="sp-f">+ Hours<input id="spActHours" type="number" inputmode="decimal" min="0" step="any" value="${esc(a.planHours ?? '')}" placeholder="0"></label></div>
    <label class="sp-f">Priority<select id="spActPri">${PRIORITIES.map(x => `<option ${x === (a.priority || 'Medium') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    ${others.length ? `<fieldset class="sp-rows"><legend>Starts after (links)</legend><div class="sp-deps">${others.map(x => { const lk = a.depLinks?.[x.task.id] || {}, on = (a.deps || []).includes(x.task.id); return `<div class="sp-dep"><label><input type="checkbox" value="${x.task.id}" ${on ? 'checked' : ''}><span>${wbsOf(x.task.id) ? `<small>${wbsOf(x.task.id)}</small> ` : ''}${'— '.repeat(x.depth)}${esc(x.task.name)}${x.task.locationId !== locId ? ` <small>· ${esc(locById(x.task.locationId)?.name || '')}</small>` : ''}</span></label>
          <span class="sp-dep-l"><select data-dep-type="${x.task.id}" aria-label="Link type">${Object.entries(LINK_TYPES).map(([k, t]) => `<option value="${k}" ${(lk.type || 'FS') === k ? 'selected' : ''}>${t}</option>`).join('')}</select><input data-dep-lag="${x.task.id}" type="number" inputmode="numeric" step="1" value="${esc(lk.lag || '')}" placeholder="Lag" aria-label="Lag in working days"></span></div>`; }).join('')}</div><p class="sp-note">Lag = working days of gap (negative = overlap). Start → Start: begins once the other has started; Finish → Finish: ends after it.</p></fieldset>` : ''}
    <label class="sp-f">Engineer / Supervisor${canAssign ? '' : ' <small>(only the owner or an admin assigns)</small>'}<select id="spActEng" ${canAssign ? '' : 'disabled'}><option value="">— Not assigned —</option>${us.map(u => `<option value="${u.id}" ${u.id === a.engineerId ? 'selected' : ''}>${esc(u.name || u.username || u.email)}${u.role ? ' · ' + esc(u.role) : ''}</option>`).join('')}</select></label>
    ${_rowsBlock('labour', 'Planned labour (per day)', a.labour)}
    ${_rowsBlock('machinery', 'Machinery', a.machinery)}
    ${_rowsBlock('materials', 'Materials', a.materials)}
    <fieldset class="sp-rows"><legend>Assigned to</legend>
      <div class="sp-seg"><label><input type="radio" name="spWho" value="inhouse" ${sub ? '' : 'checked'} onchange="window._spWho()"><span>In-house labour</span></label><label><input type="radio" name="spWho" value="sub" ${sub ? 'checked' : ''} onchange="window._spWho()"><span>Sub contractor</span></label></div>
      <div id="spWhoSub" ${sub ? '' : 'hidden'}><label class="sp-f">Sub contractor<select id="spActGang" onchange="window._spWoBox()"><option value="">— Pick —</option>${gangs().map(g => `<option value="${g.id}" ${g.id === a.assignee?.gangId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
        <div id="spWoBox" data-line="${esc(a.assignee?.woLineId || '')}"></div></div></fieldset>
    <p class="sp-note">A task with subtasks is a summary: its subtasks are what get scheduled.</p></div>`,
    { grid: 1, width: 560, onSave: `window._spActSave('${locId}','${id || ''}')` });
  window._spWoBox();
};
window._spSrc = function () { const b = document.querySelector('input[name="spSrc"]:checked')?.value === 'boq'; document.getElementById('spBoqWrap').hidden = !b; if (!b) document.getElementById('spActBoq').value = ''; };
window._spBoqPick = function () {
  const b = _boqCache.find(x => x.code === document.getElementById('spActBoq').value); if (!b) return;
  const set = (k, v) => { const el = document.getElementById(k); if (el && !el.value) el.value = v; };
  set('spActName', b.description); set('spActUnit', b.unit); if (b.qty) set('spActQty', b.qty);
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
  const boqCode = document.querySelector('input[name="spSrc"]:checked')?.value === 'boq' ? v('spActBoq') : '';
  const deps = [...document.querySelectorAll('.sp-deps input[type=checkbox]:checked')].map(i => i.value);
  const depLinks = {};
  deps.forEach(d => { const t = document.querySelector(`[data-dep-type="${d}"]`)?.value || 'FS', lag = Math.round(N(document.querySelector(`[data-dep-lag="${d}"]`)?.value)); if (t !== 'FS' || lag) depLinks[d] = { type: t, lag }; });
  const data = { name, trade, qty: N(v('spActQty')), unit: v('spActUnit'), labour: _readRows('labour'), machinery: _readRows('machinery'), materials: _readRows('materials'),
    assignee: sub ? { kind: 'sub', gangId, woId, woLineId } : { kind: 'inhouse' }, boqCode, parentId: v('spActParent'), deps, depLinks,
    planDays: N(v('spActDays')), planHours: N(v('spActHours')), priority: v('spActPri') || 'Medium', updatedAt: new Date().toISOString() };
  if (_canAssign()) data.engineerId = v('spActEng');
  // a link that loops back (A after B after A) is refused before saving
  const trial = acts().map(x => x.id === id ? { ...x, ...data } : x);
  if (!id) trial.push({ id: '__new', projectId: pid(), locationId: locId, ...data });
  if (criticalPath(trial, locs(), { hpd: hpd(), cal: cal() }).cycle) { showToast('These links go round in a circle — untick one of the "Starts after" tasks', 'error'); return; }
  if (id) Object.assign(actById(id), data);
  else {
    const base = { id: uid('pact'), projectId: pid(), locationId: locId, schedule: null, ...data };
    arr('planActivities').push(window.stampCreate ? window.stampCreate(base) : base);
    if (data.parentId) { const par = actById(data.parentId); if (par && isScheduled(par) && !actualsOf(par.id).length) par.schedule = null; } // a parent becomes a summary
  }
  saveAllData(); closeFormModal(); _re();
  showToast(id ? 'Task updated' : 'Task added — it waits in Scheduling → Pending', 'success');
};
window._spActDel = function (id) {
  const tr = _tree(), sub = (function d(x) { return (tr.kids.get(x) || []).flatMap(k => [k.id, ...d(k.id)]); })(id), all = [id, ...sub];
  if (all.some(x => actualsOf(x).length)) { showToast('Work has been logged on this task — it can’t be deleted', 'error'); return; }
  if (!confirm(sub.length ? `Delete this task and its ${sub.length} subtask${sub.length === 1 ? '' : 's'}?` : 'Delete this task?')) return;
  const gone = new Set(all);
  keepOnly('planActivities', x => !gone.has(x.id));
  arr('planActivities').forEach(x => { if ((x.deps || []).some(d => gone.has(d))) x.deps = x.deps.filter(d => !gone.has(d)); });
  saveAllData(); _re();
};

// ── Schedule form (hard cap to the location window) ──────────────────────────
let _schId = null;
window._spSchedule = function (id) {
  const a = actById(id); if (!a) return;
  _schId = id;
  const l = locById(a.locationId) || {}, s = a.schedule || { engineerId: a.engineerId, days: a.planDays || '', hours: a.planHours || '' };
  const us = users(), canAssign = _canAssign();
  const after = _predFinish(id);
  openFormModal('Schedule task', `<div class="sp-form">
    <p class="sp-note"><b>${esc(a.name)}</b> · 📍 ${esc(l.name || '—')}<br>Location window ${nice(l.startDate)} → ${nice(l.finishDate)} · <b>${allottedDays(l, cal())} allotted days</b> · ${hpd()} h/day</p>
    ${after ? `<p class="sp-note">Starts after its linked tasks — earliest <b>${nice(after)}</b>.</p>` : ''}
    <label class="sp-f">Engineer / Supervisor${canAssign ? '' : ' <small>(set by the owner or an admin)</small>'}<select id="spSchEng" ${canAssign ? '' : 'disabled'}><option value="">— Assign —</option>${us.map(u => `<option value="${u.id}" ${u.id === s.engineerId ? 'selected' : ''}>${esc(u.name || u.username || u.email)}${u.role ? ' · ' + esc(u.role) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Planned start<input id="spSchStart" type="date" value="${esc(s.start || (after && after > (l.startDate || '') ? after : l.startDate) || '')}" min="${esc(l.startDate || '')}" max="${esc(l.finishDate || '')}" oninput="window._spSchCheck()"></label>
    <div class="sp-2"><label class="sp-f">Days<input id="spSchDays" type="number" inputmode="numeric" min="0" step="1" value="${esc(s.days ?? '')}" placeholder="0" oninput="window._spSchCheck()"></label>
      <label class="sp-f">Hours<input id="spSchHours" type="number" inputmode="decimal" min="0" step="any" value="${esc(s.hours ?? '')}" placeholder="0" oninput="window._spSchCheck()"></label></div>
    <p class="sp-check" id="spSchMsg" role="status" aria-live="polite"></p>
    ${isScheduled(a) ? `<button type="button" class="sp-btn ghost sm" onclick="window._spUnschedule('${id}')">Move back to Pending</button>` : ''}</div>`,
    { grid: 1, width: 460, onSave: `window._spSchSave('${id}')`, saveLabel: 'Save to plan' });
  window._spSchCheck();
};
/** Earliest start allowed by scheduled predecessors (day after the latest finish), or ''. */
function _predFinish(id, days) {
  const tr = _tree(), K = makeCal(cal()); let e = -Infinity;
  const a = actById(id), dd = Math.max(1, days || planCalDays(a || {}, hpd()) || 1);
  leafPredLinks(id, tr).forEach(l => { const x = tr.byId.get(l.id); if (isScheduled(x)) e = Math.max(e, linkStart(K, l, _gDay(x.schedule.start), _gDay(x.schedule.finish), dd)); });
  return Number.isFinite(e) ? new Date(K.next(e) * 864e5).toISOString().slice(0, 10) : '';
}
/** WBS code of a task in this project (1.2.3 — location, task, subtask). */
const wbsOf = id => wbsCodes(acts(), locs()).get(id) || '';
function _schInput() { const v = k => document.getElementById(k)?.value || ''; return { start: v('spSchStart'), days: N(v('spSchDays')), hours: N(v('spSchHours')), engineerId: v('spSchEng') }; }
window._spSchCheck = function () {
  const el = document.getElementById('spSchMsg'); if (!el) return null;
  const a = actById(_schId), l = locById(a?.locationId) || {}, inp = _schInput();
  let r = validateSchedule(l, inp, hpd(), cal());
  const after = _predFinish(_schId, r.calDays);
  if (r.ok && after && inp.start < after) r = { ...r, ok: false, error: `It is linked to start after other tasks — pick ${nice(after)} or later.` };
  const pristine = !inp.days && !inp.hours;
  el.className = 'sp-check' + (r.ok ? ' ok' : pristine ? '' : ' bad');
  el.innerHTML = r.ok ? `Finishes <b>${nice(r.finish)}</b> · uses ${r.calDays} of ${r.remaining} remaining allotted day${r.remaining === 1 ? '' : 's'}`
    : pristine ? `${r.remaining} allotted day${r.remaining === 1 ? '' : 's'} available from this start.` : `⚠ ${esc(r.error)}${/allotted|linked/.test(r.error) ? '' : ` ${r.remaining} allotted day${r.remaining === 1 ? '' : 's'} remaining in this location.`}`;
  return r;
};
window._spSchSave = function (id) {
  const a = actById(id); if (!a) return;
  const inp = _schInput();
  const r = window._spSchCheck();
  if (!inp.engineerId) { const el = document.getElementById('spSchMsg'); el.className = 'sp-check bad'; el.textContent = _canAssign() ? '⚠ Assign an Engineer / Supervisor.' : '⚠ The owner or an admin must assign an Engineer / Supervisor in Planning first.'; return; }
  if (!r || !r.ok) { document.getElementById('spSchMsg')?.classList.add('bad'); return; }   // blocked — the reason is already shown
  a.schedule = { engineerId: inp.engineerId, start: inp.start, days: inp.days, hours: inp.hours, finish: r.finish, scheduledAt: new Date().toISOString() };
  a.updatedAt = new Date().toISOString();
  saveAllData(); closeFormModal(); _tab = 'plan'; _re();
  showToast(`Scheduled ${nice(inp.start)} → ${nice(r.finish)}`, 'success');
};
window._spUnschedule = function (id) { const a = actById(id); if (!a) return; a.schedule = null; a.updatedAt = new Date().toISOString(); saveAllData(); closeFormModal(); _re(); };

// ── Auto-schedule (Scheduling → Pending) ────────────────────────────────────
/** Workers on hand per trade (active Labour Master workers on this project), lower-cased keys. */
function _capacity() {
  const cap = {};
  (state.labourMaster || []).filter(w => w.projectId === pid() && (!w.status || w.status === 'Active')).forEach(w => { const k = String(w.trade || '').trim().toLowerCase(); if (k) cap[k] = (cap[k] || 0) + 1; });
  return cap;
}
let _autoRes = null;
window._spAuto = function () {
  _autoRes = autoSchedule({ tasks: acts(), locations: locs(), capacity: _capacity(), today: today(), hpd: hpd(), cal: cal() });
  const { scheduled: ok, skipped } = _autoRes, cap = _capacity();
  const nm = id => esc(actById(id)?.name || 'Task'), lc = id => esc(locById(actById(id)?.locationId)?.name || '');
  const capTxt = Object.keys(cap).length ? Object.entries(cap).map(([k, v]) => `${v} ${esc(k)}`).join(', ') : 'none listed — labour is not limited';
  openFormModal('⚡ Auto-schedule', `<div class="sp-form">
    <p class="sp-note">Order: linked tasks first, then <b>High → Medium → Low</b> priority, then the critical path. Each task starts no earlier than today and its location, and fits the labour on hand: ${capTxt}.</p>
    ${ok.length ? `<h4 class="sp-h4">Will schedule (${ok.length})</h4><div class="sp-auto">${ok.map(x => `<div><b>${nm(x.id)}</b><small>📍 ${lc(x.id)} · ${nice(x.start)} → ${nice(x.finish)}${x.engineerId ? ' · 👷 ' + esc(userName(x.engineerId)) : ' · <i>no engineer</i>'}</small></div>`).join('')}</div>` : '<p class="sp-check bad">Nothing can be scheduled automatically yet.</p>'}
    ${skipped.length ? `<h4 class="sp-h4">Left in Pending (${skipped.length})</h4><div class="sp-auto skip">${skipped.map(x => `<div><b>${nm(x.id)}</b><small>${esc(x.reason)}</small></div>`).join('')}</div>` : ''}
    ${ok.some(x => !x.engineerId) ? '<p class="sp-note">Tasks without an engineer are still scheduled; the owner or an admin can assign one in Planning.</p>' : ''}</div>`,
    { grid: 1, width: 520, onSave: ok.length ? 'window._spAutoApply()' : 'window.closeFormModal()', saveLabel: ok.length ? `Schedule ${ok.length}` : 'Close' });
};
window._spAutoApply = function () {
  if (!_autoRes) return;
  const at = new Date().toISOString();
  _autoRes.scheduled.forEach(x => { const a = actById(x.id); if (!a || isScheduled(a)) return; a.schedule = { engineerId: x.engineerId, start: x.start, days: x.days, hours: x.hours, finish: x.finish, scheduledAt: at, auto: true }; a.updatedAt = at; });
  const n = _autoRes.scheduled.length; _autoRes = null;
  saveAllData(); closeFormModal(); _tab = 'plan'; _re();
  showToast(`${n} task${n === 1 ? '' : 's'} scheduled`, 'success');
};

// ── Gantt & critical path (Planning) ─────────────────────────────────────────
const _gDay = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);
function _ganttView() {
  const all = acts(), L = locs(), cp = criticalPath(all, L, { hpd: hpd(), cal: cal() }), tr = taskTree(all);
  const head = `<header class="sp-head"><div><h2>Gantt &amp; critical path</h2><small>${esc(proj().name || '')}</small></div></header>${_planTabs()}`;
  if (!cp.rows.size) return head + '<div class="sp-empty"><b>Nothing to chart yet</b><span>Add tasks with planned days in a location.</span></div>';
  const spans = [...cp.rows.values()], d0 = Math.min(..._spanDays(spans, 'es'), ...L.filter(l => l.startDate).map(l => _gDay(l.startDate)));
  const d1 = Math.max(..._spanDays(spans, 'ef'), ...L.filter(l => l.finishDate).map(l => _gDay(l.finishDate)));
  const W = 22, n = Math.min(d1 - d0 + 1, 400), px = d => (d - d0) * W, K = makeCal(cal()), WG = wbsCodes(all, L);
  const iso = d => new Date(d * 864e5).toISOString().slice(0, 10);
  const scale = Array.from({ length: n }, (_, i) => { const dt = new Date((d0 + i) * 864e5); const dd = dt.getUTCDate(); return `<i class="${!K.isWork(d0 + i) ? 'sun' : ''}${dd === 1 && i ? ' m1' : ''}" style="left:${i * W}px">${dd === 1 && i ? dt.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }) : dd}</i>`; }).join('');
  const tdy = _gDay(today()), todayLine = tdy >= d0 && tdy < d0 + n ? `<b class="sp-g-today" style="left:${px(tdy) + W / 2}px" aria-hidden="true"></b>` : '';
  const crit = cp.path.map(id => actById(id)?.name).filter(Boolean);
  const finish = cp.finish, lastLoc = L.map(l => l.finishDate).filter(Boolean).sort().pop();
  const lines = [];
  L.forEach(l => {
    const rows = tr.ordered().filter(x => x.task.locationId === l.id); if (!rows.length) return;
    lines.push({ loc: l });
    rows.forEach(x => lines.push(x));
  });
  const bar = ({ task: a, depth }) => {
    const r = cp.rows.get(a.id); if (!r) return '';
    const s = _gDay(r.es), e = _gDay(r.ef), leaf = tr.isLeaf(a.id);
    const cls = !leaf ? 'sum' : r.critical ? 'crit' : '';
    const mov = leaf && !r.planned && isScheduled(a);
    return `<div class="sp-g-bar ${cls}${r.planned ? ' plan' : ''}${mov ? ' mov' : ''}" ${mov ? `onpointerdown="window._spGDown(event,'${a.id}',${W})"` : ''} style="left:${px(s)}px;width:${Math.max(W - 4, (e - s + 1) * W - 4)}px" title="${esc(a.name)}: ${nice(r.es)} → ${nice(r.ef)}${leaf ? ` · float ${r.float} d` : ''}"><span>${r.days}d</span></div>`;
  };
  return `${head}
    <div class="sp-g-sum"><div><small>Planned finish</small><b>${nice(finish)}</b></div><div><small>Latest location finish</small><b class="${finish && lastLoc && finish > lastLoc ? 'bad' : ''}">${nice(lastLoc)}</b></div><div><small>Critical tasks</small><b>${cp.path.length}</b></div></div>
    ${cp.cycle ? '<div class="sp-flag"><b>Some links go round in a circle.</b><span>Those tasks are left off the chart until the links are fixed.</span></div>' : ''}
    ${crit.length ? `<p class="sp-note"><b>Critical path:</b> ${crit.map(esc).join(' → ')}. A delay on any of these moves the finish date.</p>` : ''}
    <div class="sp-g-legend"><span><i class="crit"></i>Critical</span><span><i></i>Has float</span><span><i class="sum"></i>Summary</span><span><i class="plan"></i>Not scheduled yet (planned)</span></div>
    <div class="sp-gantt" role="img" aria-label="Gantt chart"><div class="sp-g-names"><div class="sp-g-h">Task · ${new Date(d0 * 864e5).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</div>${lines.map(x => x.loc ? `<div class="sp-g-loc">📍 ${esc(x.loc.name)}</div>` : `<div class="sp-g-n${tr.isLeaf(x.task.id) ? '' : ' sum'}" style="padding-left:${8 + Math.min(x.depth, 4) * 12}px"><small class="sp-wbs">${WG.get(x.task.id) || ''}</small> ${esc(x.task.name)}</div>`).join('')}</div>
      <div class="sp-g-scroll"><div class="sp-g-chart" style="width:${n * W}px"><div class="sp-g-h sp-g-scale">${scale}</div>${todayLine}
        ${lines.map(x => x.loc ? `<div class="sp-g-loc"><em style="left:${px(_gDay(x.loc.startDate || iso(d0)))}px;width:${Math.max(1, allottedDays(x.loc)) * W}px"></em></div>` : `<div class="sp-g-row">${bar(x)}</div>`).join('')}</div></div></div>
    <p class="sp-note">Scheduled tasks show their dates; the rest show the earliest dates their links allow (dashed). Float = days a task can slip without moving the finish. <b>Hold a scheduled bar, then drag</b> to move it.</p>`;
}
// Drag a scheduled bar to move it (hold ~¼ s first so a swipe still scrolls the chart).
let _gd = null;
const _gBlock = e => { if (_gd?.on) e.preventDefault(); };
window._spGDown = function (e, id, W) {
  const bar = e.currentTarget; if (e.button > 0) return;
  _gd = { id, W, bar, x0: e.clientX, y0: e.clientY, dx: 0, on: false, pid: e.pointerId };
  _gd.t = setTimeout(() => { if (!_gd) return; _gd.on = true; bar.classList.add('drag'); try { bar.setPointerCapture(_gd.pid); } catch {} navigator.vibrate?.(15); }, e.pointerType === 'mouse' ? 0 : 250);
  document.addEventListener('touchmove', _gBlock, { passive: false });
  bar.onpointermove = ev => {
    if (!_gd) return;
    if (!_gd.on) { if (Math.abs(ev.clientX - _gd.x0) > 8 || Math.abs(ev.clientY - _gd.y0) > 8) _gEnd(); return; }
    ev.preventDefault(); _gd.dx = Math.round((ev.clientX - _gd.x0) / W);
    bar.style.transform = `translateX(${_gd.dx * W}px)`; bar.dataset.shift = _gd.dx ? (_gd.dx > 0 ? '+' : '') + _gd.dx + 'd' : '';
  };
  bar.onpointerup = bar.onpointercancel = ev => { const g = _gd; _gEnd(); if (g?.on && g.dx && ev.type === 'pointerup') _gMove(g.id, g.dx); };
};
function _gEnd() {
  if (!_gd) return; clearTimeout(_gd.t);
  const b = _gd.bar; b.classList.remove('drag'); b.style.transform = ''; delete b.dataset.shift; b.onpointermove = b.onpointerup = b.onpointercancel = null;
  document.removeEventListener('touchmove', _gBlock); _gd = null;
}
function _gMove(id, dx) {
  const a = actById(id); if (!a?.schedule?.start) return;
  const K = makeCal(cal()), sd = _gDay(a.schedule.start), start = new Date(K.next(sd + dx) * 864e5).toISOString().slice(0, 10);
  const l = locById(a.locationId) || {}, inp = { start, days: a.schedule.days, hours: a.schedule.hours, engineerId: a.schedule.engineerId };
  const r = validateSchedule(l, inp, hpd(), cal());
  if (!r.ok) { showToast(r.error || 'That date is not allowed', 'error'); _re(); return; }
  const after = _predFinish(id, r.calDays);
  if (after && start < after) { showToast(`It is linked to start after other tasks — ${nice(after)} or later`, 'error'); _re(); return; }
  if (!confirm(`Move "${a.name}" to ${nice(start)} → ${nice(r.finish)}?`)) { _re(); return; }
  a.schedule = { ...a.schedule, start, finish: r.finish, movedAt: new Date().toISOString() };
  a.updatedAt = new Date().toISOString();
  saveAllData(); showToast('Task moved'); _re();
}
const _spanDays = (rows, k) => rows.map(r => _gDay(r[k])).filter(Number.isFinite);

// ── Daily Report: Plan vs Actual ─────────────────────────────────────────────
/** Activities to show on a Daily Report date: running that day, or with work logged that day. */
export function dayActivities(date) {
  const logged = new Set(arr('planActuals').filter(x => x.projectId === pid() && x.date === date).map(x => x.activityId));
  return acts().filter(a => activeOn(a, date) || logged.has(a.id));
}
/** Daily Report → "Today's work": tasks scheduled on this day (schedulable ones only), for the work picker. */
window.spTodayTasks = function (date) {
  const tr = _tree();
  return dayActivities(date).filter(a => tr.isLeaf(a.id)).map(a => {
    const pva = planVsActual(a, arr('planActuals'), date, hpd()), wl = woLineOf(a);
    return { id: a.id, name: a.name, unit: a.unit || '', qty: N(a.qty), boqCode: a.boqCode || '', code: a.boqCode || wl?.line.code || 'NB:' + a.name,
      location: locById(a.locationId)?.name || '', gangId: a.assignee?.kind === 'sub' ? a.assignee.gangId || '' : '', progress: pva.progress, status: pva.status };
  });
};
/** Daily Report measurement lines → this task's actual quantity for the day (one record per task per day).
 *  The sub contractor's Daily Log comes from the DPR line itself, so an older plan-synced log is removed. */
window.spRecordQty = function (actId, date, qty) {
  const a = actById(actId); if (!a) return;
  const list = arr('planActuals');
  let t = list.find(x => x.activityId === actId && x.date === date);
  if (!t && !(N(qty) > 0)) return;
  if (!t) { t = { id: uid('pa'), projectId: pid(), locationId: a.locationId, activityId: actId, date, labour: [], machinery: [], materials: [] }; window.stampCreate?.(t); list.push(t); }
  if (t.prLogId) { window.prSyncPlanActual?.({ ...t, qty: 0 }, { ...a, assignee: { kind: 'sub' } }, ''); t.prLogId = ''; t.needsWo = false; }
  t.qty = N(qty); t.fromDpr = true; t.updatedAt = new Date().toISOString();
  if (!t.qty && !t.hours && !(t.labour || []).length && !(t.machinery || []).length && !(t.materials || []).length && !t.note) keepOnly('planActuals', x => x.id !== t.id);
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

// ── Resources: named workers / machines on scheduled tasks ───────────────────
const allTasks = () => arr('planActivities').filter(t => t.schedule?.start);            // every project: a worker can't be in two places
const workers = () => (state.labourMaster || []).filter(w => w.projectId === pid() && (!w.status || w.status === 'Active'));
const machines = () => (state.equipmentList || []).filter(e => !e.projectId || e.projectId === pid());
const wName = id => (state.labourMaster || []).find(w => w.id === id)?.name || 'Worker';
const mName = id => { const e = (state.equipmentList || []).find(x => x.id === id); return e ? `${e.name}${e.regNo ? ' · ' + e.regNo : ''}` : 'Machine'; };
const _clashCount = () => { const ids = new Set(acts().map(a => a.id)); return clashes(allTasks()).filter(c => ids.has(c.a) || ids.has(c.b)).length; };
function _allocChips(a) {
  const w = (a.alloc?.workers || []).length, m = (a.alloc?.machines || []).length;
  const cl = clashesOf(a.id, clashes(allTasks())).length;
  const need = (a.labour || []).reduce((t, l) => t + N(l.count), 0);
  return (w || m ? `<span class="sp-chip">👷 ${w}${need ? '/' + need : ''}${m ? ` · 🚜 ${m}` : ''}</span>` : need ? '<span class="sp-chip warn">Labour not allocated</span>' : '') + (cl ? `<span class="sp-chip warn">⚠ ${cl} clash${cl === 1 ? '' : 'es'}</span>` : '');
}
let _al = null;
window._spAlloc = function (id) {
  const a = actById(id); if (!a?.schedule) return;
  _al = { id, workers: [...(a.alloc?.workers || [])], machines: [...(a.alloc?.machines || [])] };
  const needT = new Set((a.labour || []).map(l => String(l.type || '').trim().toLowerCase()));
  const ws = workers().sort((x, y) => (needT.has(String(y.trade || '').toLowerCase()) - needT.has(String(x.trade || '').toLowerCase())) || String(x.trade).localeCompare(String(y.trade)) || String(x.name).localeCompare(String(y.name)));
  const ms = machines();
  openFormModal('Allocate workers & machines', `<div class="sp-form">
    <p class="sp-note"><b>${esc(a.name)}</b> · ${nice(a.schedule.start)} → ${nice(a.schedule.finish)}${(a.labour || []).length ? `<br>Planned: ${a.labour.filter(l => l.type).map(l => `${fq(l.count)} ${esc(l.type)}`).join(', ')}` : ''}</p>
    <div id="spAlWarn"></div>
    <div class="sp-f"><span>Workers (${ws.length} on this project)</span><div class="pk-chks">${ws.map(w => `<label class="pk-chk"><input type="checkbox" data-k="workers" value="${w.id}" ${_al.workers.includes(w.id) ? 'checked' : ''} onchange="window._spAlTick(this)"> ${esc(w.name)} <small>${esc(w.trade || '')}</small></label>`).join('') || '<p class="sp-note">No active workers on this project — add them in Labour Master.</p>'}</div></div>
    <div class="sp-f"><span>Machines</span><div class="pk-chks">${ms.map(e => `<label class="pk-chk"><input type="checkbox" data-k="machines" value="${e.id}" ${_al.machines.includes(e.id) ? 'checked' : ''} onchange="window._spAlTick(this)"> ${esc(e.name)} <small>${esc(e.regNo || '')}${/REPAIR/i.test(e.status || '') ? ' · under repair' : ''}</small></label>`).join('') || '<p class="sp-note">No machines registered — add them in Equipment.</p>'}</div></div></div>`,
  { grid: 1, width: 520, onSave: 'window._spAlSave()' });
  _spAlWarn();
};
window._spAlTick = el => { const k = el.dataset.k; _al[k] = el.checked ? [...new Set([..._al[k], el.value])] : _al[k].filter(x => x !== el.value); _spAlWarn(); };
function _alCheck() {
  return allocCheck(actById(_al.id), _al, { tasks: allTasks(), labourMaster: state.labourMaster || [], equipment: state.equipmentList || [] });
}
function _spAlWarn() {
  const el = document.getElementById('spAlWarn'); if (!el || !_al) return;
  const r = _alCheck();
  const pn = id => (state.projects || []).find(p => p.id === id)?.name || '';
  el.innerHTML = [
    ...r.busy.map(b => `<p class="sp-warn">⚠ ${esc(b.kind === 'workers' ? wName(b.id) : mName(b.id))} is on <b>${esc(b.taskName)}</b>${b.projectId !== pid() ? ` (${esc(pn(b.projectId))})` : ''} ${nice(b.from)} → ${nice(b.to)}</p>`),
    ...r.down.map(id => `<p class="sp-warn">🔧 ${esc(mName(id))} is under repair</p>`),
    ...r.short.map(x => `<p class="sp-note">${esc(x.type)}: ${x.have} of ${x.need} allocated</p>`),
  ].join('') || '<p class="sp-note ok">✓ No clashes</p>';
}
window._spAlSave = function () {
  const a = actById(_al.id); if (!a) return;
  const r = _alCheck();
  if (r.down.length) { showToast(`${mName(r.down[0])} is under repair — untick it`, 'error'); return; }
  if (r.busy.length && !confirm(`${r.busy.length} clash${r.busy.length === 1 ? '' : 'es'}: the same worker or machine is on another task in these dates. Save anyway?`)) return;
  a.alloc = { workers: _al.workers, machines: _al.machines, updatedAt: new Date().toISOString() };
  saveAllData(); closeFormModal(); showToast('Allocation saved'); _re();
};

function _resView() {
  const from = today(), R = resourceDays(acts().filter(a => a.schedule?.start), { from, days: 14, cal: cal(), labourMaster: state.labourMaster || [], projectId: pid() });
  const ids = new Set(acts().map(a => a.id));
  const cl = clashes(allTasks()).filter(c => ids.has(c.a) || ids.has(c.b));
  const tName = id => actById(id)?.name || 'Task';
  const unalloc = _leaves(acts()).filter(a => a.schedule?.start && a.schedule.finish >= from && (a.labour || []).some(l => N(l.count)) && !(a.alloc?.workers || []).length);
  const grid = R.trades.length ? `<div class="pk-tbl-wrap"><table class="pk-tbl sp-res"><thead><tr><th>Trade<br><small>on hand</small></th>${R.days.map(d => `<th class="${d.off ? 'off' : ''}">${new Date(d.date + 'T12:00:00').getDate()}</th>`).join('')}</tr></thead>
    <tbody>${R.trades.map(t => `<tr><th>${esc(t.name)}<br><small>${t.available}</small></th>${R.days.map(d => { const v = d.trades[t.key]; return d.off ? '<td class="off"></td>' : !v ? '<td></td>' : `<td class="${v.over ? 'over' : v.unalloc ? 'part' : 'okc'}" title="need ${v.need} · allocated ${v.allocated} · on hand ${v.available}">${v.need}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="sp-note">Number = workers needed that day. <span class="sp-key over">red</span> more than on hand · <span class="sp-key part">amber</span> not all allocated · <span class="sp-key okc">green</span> allocated.</p>` : '<div class="sp-empty"><b>No labour planned in the next 14 days</b><span>Add labour to tasks in Planning and schedule them.</span></div>';
  const short = R.trades.filter(t => t.overDays);
  return `${short.length ? `<p class="sp-warn">⚠ Short of ${short.map(t => `<b>${esc(t.name)}</b> on ${t.overDays} day${t.overDays === 1 ? '' : 's'} (need ${t.peak}, have ${t.available})`).join(' · ')}</p>` : ''}
    <h3 class="pk-h">Labour by day · next 14 days</h3>${grid}
    <h3 class="pk-h">Clashes${cl.length ? ` (${cl.length})` : ''}</h3>
    ${cl.length ? `<div class="sp-card">${cl.map(c => `<div class="pk-row"><span>${c.kind === 'workers' ? '👷 ' + esc(wName(c.id)) : '🚜 ' + esc(mName(c.id))}<small>${esc(tName(c.a))} ↔ ${esc(tName(c.b))} · ${nice(c.from)} → ${nice(c.to)}</small></span><button type="button" class="sp-btn ghost" onclick="window._spAlloc('${ids.has(c.a) ? c.a : c.b}')">Fix</button></div>`).join('')}</div>` : '<p class="sp-note ok">✓ No worker or machine is booked on two tasks at once.</p>'}
    <h3 class="pk-h">Scheduled without workers${unalloc.length ? ` (${unalloc.length})` : ''}</h3>
    ${unalloc.length ? `<div class="sp-card">${unalloc.map(a => `<div class="pk-row"><span>${esc(a.name)}<small>${nice(a.schedule.start)} → ${nice(a.schedule.finish)} · ${(a.labour || []).filter(l => N(l.count)).map(l => `${fq(l.count)} ${esc(l.type)}`).join(', ')}</small></span><button type="button" class="sp-btn ghost" onclick="window._spAlloc('${a.id}')">Allocate</button></div>`).join('')}</div>` : '<p class="sp-note ok">✓ Every scheduled task with labour has workers allocated.</p>'}`;
}

/** Hold point chip (inspections.js). */
function _holdChip(a) {
  const h = window.inTaskHold?.(a.id); if (!h || h.state === 'none') return '';
  return h.blocked ? `<span class="sp-chip warn">⛔ On hold · ${esc(h.last.refNo)} ${h.state === 'rejected' ? 'rejected' : 'awaiting'}</span>` : `<span class="sp-chip">✓ ${esc(h.last.refNo)} passed</span>`;
}
