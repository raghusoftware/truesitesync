/**
 * planCore.js — Planning tabs on top of the location plan (sitePlan.js):
 *   📅 Look-ahead     7 / 14 / 30-day window: tasks working in it (scheduled or earliest dates),
 *                     daily labour need by trade, materials to arrange, PDF.
 *   🎯 Milestones     milestones linked to tasks (target vs forecast), progress forecast of the
 *                     project and each location, baseline (approved plan) and the slip against it.
 *   🗓 Work calendar  week-offs, holidays and shifts — used by Planning, Scheduling and Auto-schedule.
 *
 * Data: projects[].planCalendar, planBaselines, planMilestones (synced like every collection).
 * Rules: planCoreCalc.js + workCalendar.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { baselineSnapshot, baselineVariance, milestoneStatus, lookahead, forecast } from './planCoreCalc.js?v=1.0.1';
import { WEEKDAYS, shiftHours, calendarErrors, makeCal, dayN } from './workCalendar.js?v=1.0.0';
import { taskTree } from './sitePlanCalc.js?v=1.3.0';
import { impactInDays } from './delayLogCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nice = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
const niceY = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fq = v => (Math.round(N(v) * 100) / 100).toLocaleString('en-IN');
const arr = k => (state[k] || (state[k] = []));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let C = null;            // context from sitePlan.js (pid, proj, acts, locs, hpd, cal, today, userName, who, canAssign, tabs, re)
let _days = 7;
const ctx = () => C;
const actuals = () => arr('planActuals').filter(x => x.projectId === C.pid() || C.acts().some(a => a.id === x.activityId));
const baselines = () => arr('planBaselines').filter(b => b.projectId === C.pid()).sort((a, b) => String(b.setAt).localeCompare(String(a.setAt)));
const milestones = () => arr('planMilestones').filter(m => m.projectId === C.pid()).sort((a, b) => String(a.target || '9').localeCompare(String(b.target || '9')));
const opts = () => ({ hpd: C.hpd(), cal: C.cal(), today: C.today(), actuals: actuals() });
const locName = id => C.locs().find(l => l.id === id)?.name || '—';
const slipTxt = n => n == null ? '—' : n > 0 ? `${n}d late` : n < 0 ? `${-n}d early` : 'On time';
const slipCls = n => n > 0 ? 'bad' : 'ok';

export function planCoreInit(context) { C = context; }

// ── Look-ahead ───────────────────────────────────────────────────────────────
export function lookaheadView() {
  const la = lookahead(C.acts(), C.locs(), { ...opts(), days: _days });
  const seg = [7, 14, 30].map(d => `<button type="button" class="${_days === d ? 'on' : ''}" aria-pressed="${_days === d}" onclick="window._pkDays(${d})">${d} days</button>`).join('');
  const head = `<header class="sp-head"><div><h2>Look-ahead</h2><small>${esc(C.proj().name || '')} · ${nice(C.today())} → ${nice(la.days.at(-1)?.date)}</small></div>
      <button type="button" class="sp-btn ghost" onclick="window._pkPdf()" ${la.items.length ? '' : 'disabled'}>📄 PDF</button></header>${C.tabs()}
    <div class="pk-seg" role="group" aria-label="Look-ahead window">${seg}</div>`;
  if (!la.items.length) return head + `<div class="sp-empty"><b>Nothing planned in the next ${_days} days</b><span>Tasks show here from their scheduled dates, or their earliest dates if not scheduled yet.</span></div>${_calLine()}`;
  const work = la.days.filter(d => !d.off).length, off = la.days.length - work;
  const peak = Object.entries(la.peak).sort((a, b) => b[1] - a[1]);
  const card = it => `<div class="sp-card pk-it${it.critical ? ' crit' : ''}"><div class="sp-card-t"><b>${esc(it.name)}</b>
      ${it.overdue ? '<span class="sp-badge bad">Overdue</span>' : ''}${it.scheduled ? '' : '<span class="sp-badge bad">Not scheduled</span>'}${it.critical ? '<span class="sp-badge bad">Critical</span>' : ''}</div>
      <small>📍 ${esc(locName(it.locationId))} · ${nice(it.start)} → ${nice(it.finish)}${it.progress ? ` · ${it.progress}% done` : ''}${it.engineerId ? ` · 👷 ${esc(C.userName(it.engineerId))}` : ''}</small>
      ${it.labour.length ? `<small>Labour: ${it.labour.map(l => `${fq(l.count)} ${esc(l.type)}`).join(', ')}</small>` : ''}
      ${it.machinery.length ? `<small>Machinery: ${it.machinery.map(m => `${fq(m.count || 1)} ${esc(m.type)}`).join(', ')}</small>` : ''}</div>`;
  const grid = peak.length ? `<div class="pk-tbl-wrap"><table class="pk-tbl"><thead><tr><th>Trade</th>${la.days.map(d => `<th class="${d.off ? 'off' : ''}" title="${d.date}">${new Date(d.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric' })}<br><small>${WEEKDAYS[new Date(d.date + 'T12:00:00').getDay()][0]}</small></th>`).join('')}</tr></thead>
      <tbody>${peak.map(([k]) => `<tr><th>${esc(k)}</th>${la.days.map(d => `<td class="${d.off ? 'off' : ''}">${d.off ? '' : (d.need[k] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  return head + `
    <div class="pk-kpis"><div><b>${la.items.length}</b><span>Tasks</span></div><div><b>${work}</b><span>Working days${off ? ` · ${off} off` : ''}</span></div><div class="${la.items.some(i => i.overdue) ? 'bad' : ''}"><b>${la.items.filter(i => i.overdue).length}</b><span>Overdue · ${la.unscheduled} not scheduled</span></div></div>
    ${la.unscheduled ? `<p class="sp-note">⚠ ${plural(la.unscheduled, 'task')} in this window ${la.unscheduled === 1 ? 'has' : 'have'} no dates yet — shown at the earliest possible dates. Schedule them in Scheduling.</p>` : ''}
    <h3 class="pk-h">Tasks</h3><div class="sp-list">${la.items.map(card).join('')}</div>
    ${peak.length ? `<h3 class="pk-h">Labour needed per day</h3><p class="sp-note">Peak: ${peak.map(([k, v]) => `<b>${v}</b> ${esc(k)}`).join(' · ')}</p>${grid}` : ''}
    ${la.materials.length ? `<h3 class="pk-h">Materials to arrange (tasks starting in this window)</h3><div class="sp-card">${la.materials.map(m => `<div class="pk-row"><span>${esc(m.item)}</span><b>${fq(m.qty)} ${esc(m.unit)}</b></div>`).join('')}
      ${_mrLine(la)}</div>` : ''}
    ${_calLine()}`;
}
// Material requests already raised from Planning for these tasks (MR.planActIds)
function _mrFor(la) {
  const ids = new Set(la.items.filter(i => i.startsInWindow && i.materials.length).map(i => i.id));
  const mrs = (state.materialRequests || []).filter(m => !m.deleted && !['cancelled', 'rejected'].includes(m.status) && (m.planActIds || []).some(x => ids.has(x)));
  const covered = new Set(mrs.flatMap(m => m.planActIds || []));
  return { ids, mrs, todo: [...ids].filter(x => !covered.has(x)) };
}
function _mrLine(la) {
  const { mrs, todo } = _mrFor(la);
  const done = mrs.length ? `<p class="sp-note">📨 Requested: ${mrs.map(m => `<b>${esc(m.mrNo)}</b> (${esc(m.status)})`).join(', ')}</p>` : '';
  return done + (todo.length ? `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._pkRaiseMr()">📨 Raise material request${mrs.length ? ` for the other ${todo.length} task${todo.length > 1 ? 's' : ''}` : ''}</button></div>` : '');
}
window._pkRaiseMr = function () {
  const la = lookahead(C.acts(), C.locs(), { ...opts(), days: _days });
  const { todo } = _mrFor(la);
  const tasks = la.items.filter(i => todo.includes(i.id));
  if (!tasks.length) return showToast('Materials for these tasks are already requested', 'info');
  const mats = {};
  tasks.forEach(t => t.materials.forEach(m => { const k = `${m.item}|${m.unit || ''}`; (mats[k] ||= { name: m.item, unit: m.unit || '', qty: 0, for: [] }); mats[k].qty += Number(m.qty) || 0; mats[k].for.push(t.name); }));
  const first = tasks.map(t => t.start).sort()[0] || C.today();
  const by = new Date(first + 'T12:00:00'); by.setDate(by.getDate() - 2);
  const req = by.toISOString().slice(0, 10) < C.today() ? C.today() : by.toISOString().slice(0, 10);
  window._prMrForm?.('', { projectId: C.pid(), requiredBy: req, priority: 'Normal', purpose: `Planning look-ahead: ${tasks.map(t => t.name).slice(0, 4).join(', ')}${tasks.length > 4 ? '…' : ''}`,
    items: Object.values(mats).map(m => ({ name: m.name, unit: m.unit, qty: Math.round(m.qty * 100) / 100, remarks: `For ${[...new Set(m.for)].slice(0, 3).join(', ')}` })), planActIds: tasks.map(t => t.id) });
};
window._pkDays = d => { _days = d; C.re(); };
window._pkPdf = async function () {
  const la = lookahead(C.acts(), C.locs(), { ...opts(), days: _days });
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF) { showToast('PDF library not loaded', 'error'); return; }
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 14;
  try { y = getCompanyHeaderForPDF(doc) || 14; } catch {}
  doc.setFontSize(12); doc.setFont(undefined, 'bold'); doc.text(`${_days}-day look-ahead - ${C.proj().name || ''}`, 14, y); y += 5;
  doc.setFontSize(9); doc.setFont(undefined, 'normal'); doc.text(`${niceY(C.today())} to ${niceY(la.days.at(-1)?.date)}`, 14, y); y += 4;
  doc.autoTable({ startY: y, head: [['Task', 'Location', 'Start', 'Finish', 'Labour', 'Status']], styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] },
    body: la.items.map(i => [i.name, locName(i.locationId), nice(i.start), nice(i.finish), i.labour.map(l => `${fq(l.count)} ${l.type}`).join(', '), [i.overdue ? 'Overdue' : '', i.scheduled ? 'Scheduled' : 'Not scheduled', i.critical ? 'Critical' : ''].filter(Boolean).join(', ')]) });
  const peak = Object.keys(la.peak);
  if (peak.length) {
    doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, head: [['Trade', ...la.days.map(d => d.date.slice(8))]], styles: { fontSize: 7, halign: 'center' }, headStyles: { fillColor: [30, 41, 59] },
      body: peak.map(k => [k, ...la.days.map(d => d.off ? 'off' : (d.need[k] || ''))]) });
  }
  if (la.materials.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, head: [['Material', 'Quantity']], styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, body: la.materials.map(m => [m.item, `${fq(m.qty)} ${m.unit}`]) });
  await mobileSavePDF(doc, `Lookahead_${_days}d_${C.today()}.pdf`);
};

// ── Milestones, forecast and baseline ───────────────────────────────────────
export function milestonesView() {
  const fc = forecast(C.acts(), C.locs(), opts());
  const finishOf = id => fc.rows.get(id)?.ef || '';
  const ms = milestones();
  const bl = baselines()[0] || null;
  const v = bl ? baselineVariance(bl.snap, C.acts(), C.locs(), opts()) : null;
  const head = `<header class="sp-head"><div><h2>Milestones &amp; forecast</h2><small>${esc(C.proj().name || '')}</small></div>
      <button type="button" class="sp-btn" onclick="window._pkMs()">+ Milestone</button></header>${C.tabs()}`;
  if (!C.acts().length) return head + `<div class="sp-empty"><b>Nothing planned yet</b><span>Add locations and tasks first — milestones, the forecast and the baseline work from them.</span></div>${_calLine()}`;
  const late = fc.tasks.filter(t => t.slip > 0);
  const fcCard = `<div class="sp-card pk-fc"><div class="pk-kpis">
      <div><b>${nice(fc.plannedFinish)}</b><span>Planned finish</span></div>
      <div class="${fc.slip > 0 ? 'bad' : 'ok'}"><b>${nice(fc.forecastFinish)}</b><span>Forecast finish</span></div>
      <div class="${fc.slip > 0 ? 'bad' : 'ok'}"><b>${slipTxt(fc.slip)}</b><span>${fc.slip ? 'working days' : 'vs plan'}</span></div></div>
    <p class="sp-note">Forecast from the progress logged so far: each started task keeps its rate, tasks not started move after late work before them.</p>
    ${fc.locations.filter(l => l.forecast).map(l => `<div class="pk-row"><span>📍 ${esc(l.name)}</span><span class="sp-badge ${l.late ? 'bad' : 'ok'}">${l.late ? `Over by ${dayN(l.forecast) - dayN(l.finish)}d` : 'Inside'} · ${nice(l.forecast)} / ${nice(l.finish)}</span></div>`).join('')}
    ${late.length ? `<details class="pk-det"><summary>${plural(late.length, 'task')} running late</summary>${late.map(t => `<div class="pk-row"><span>${esc(t.name)}<small>${esc(t.why)}</small></span><span class="sp-badge bad">${t.slip}d · ${nice(t.forecastFinish)}</span></div>`).join('')}</details>` : ''}</div>`;
  const msCards = ms.length ? ms.map(m => {
    const s = milestoneStatus(m, { finishOf, today: C.today() });
    return `<div class="sp-card"><div class="sp-card-t"><b>🎯 ${esc(m.name)}</b><span class="sp-badge ${s.cls}">${esc(s.status)}${s.late ? ` · ${s.late}d` : ''}</span></div>
      <small>Target ${niceY(m.target)} · ${m.doneOn ? `achieved ${niceY(m.doneOn)}` : `forecast ${s.forecast ? niceY(s.forecast) : '—'}`} · ${plural((m.deps || []).length, 'task')}${m.payment ? ` · 💰 ${esc(m.payment)}` : ''}</small>
      <div class="pr-actions">${m.doneOn ? `<button type="button" class="sp-btn ghost" onclick="window._pkMsDone('${m.id}',0)">Undo achieved</button>` : `<button type="button" class="sp-btn ghost" onclick="window._pkMsDone('${m.id}',1)">✓ Mark achieved</button>`}
        <button type="button" class="sp-btn ghost" onclick="window._pkMs('${m.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._pkMsDel('${m.id}')" aria-label="Delete milestone">🗑</button></div></div>`;
  }).join('') : `<div class="sp-empty"><b>No milestones yet</b><span>e.g. "Slab casting done", "Handover of Block A" — link the tasks that complete it.</span></div>`;
  const blCard = bl ? `<div class="sp-card"><div class="sp-card-t"><b>📌 ${esc(bl.name)}</b><span class="sp-badge ${v?.projectSlip > 0 ? 'bad' : 'ok'}">${slipTxt(v?.projectSlip)}</span></div>
      <small>Set ${niceY(String(bl.setAt).slice(0, 10))}${bl.setBy ? ` by ${esc(bl.setBy)}` : ''} · baseline finish ${niceY(v?.baseFinish)} · now ${niceY(v?.finish)}</small>
      ${v && v.rows.some(r => r.slip > 0 || r.added) ? `<details class="pk-det"><summary>Changes against the baseline</summary>
        ${v.rows.filter(r => r.slip > 0).map(r => `<div class="pk-row"><span>${esc(r.name)}<small>${nice(r.bFinish)} → ${nice(r.finish)}</small></span><span class="sp-badge bad">+${r.slip}d</span></div>`).join('')}
        ${v.rows.filter(r => r.added).map(r => `<div class="pk-row"><span>${esc(r.name)}</span><span class="sp-badge">Added after baseline</span></div>`).join('')}
        ${v.removed.map(r => `<div class="pk-row"><span>${esc(r.name)}</span><span class="sp-badge">Removed</span></div>`).join('')}</details>` : '<p class="sp-note">No task has slipped against this baseline.</p>'}
      ${baselines().length > 1 ? `<small>${plural(baselines().length - 1, 'earlier baseline')} kept.</small>` : ''}</div>` : `<div class="sp-empty"><b>No baseline yet</b><span>Set a baseline once the plan is approved — later changes are measured against it.</span></div>`;
  return head + fcCard + _delaySummary() + `<h3 class="pk-h">Milestones</h3><div class="sp-list">${msCards}</div>
    <h3 class="pk-h">Baseline (approved plan)</h3>${blCard}
    ${C.canAssign() ? `<button type="button" class="sp-btn ghost wide" onclick="window._pkBaseline()">📌 ${bl ? 'Set a new baseline' : 'Set baseline'}</button>` : '<p class="sp-note">Only an owner or admin sets the baseline.</p>'}
    ${_calLine()}`;
}
window._pkBaseline = function () {
  if (!C.canAssign()) { showToast('Only an owner or admin sets the baseline', 'error'); return; }
  const n = baselines().length;
  const name = prompt('Name this baseline', n ? `Revised baseline ${n}` : 'Original baseline');
  if (name == null) return;
  const snap = baselineSnapshot(C.acts(), C.locs(), opts());
  if (!Object.keys(snap.tasks).length) { showToast('Add tasks with planned days first', 'error'); return; }
  arr('planBaselines').push({ id: uid('pbl'), projectId: C.pid(), name: name.trim() || 'Baseline', setAt: new Date().toISOString(), setBy: C.who() || '', snap });
  saveAllData(); showToast('Baseline set'); C.re();
};
window._pkMs = function (id) {
  const m = id ? arr('planMilestones').find(x => x.id === id) : null;
  const tr = taskTree(C.acts());
  const rows = tr.ordered().map(x => `<label class="pk-chk" style="padding-left:${x.depth * 14 + 4}px"><input type="checkbox" value="${x.task.id}" ${(m?.deps || []).includes(x.task.id) ? 'checked' : ''}> ${esc(x.task.name)} <small>📍 ${esc(locName(x.task.locationId))}</small></label>`).join('');
  openFormModal(m ? 'Edit milestone' : 'New milestone', `<div class="sp-form">
    <label class="sp-f">Milestone<input id="pkMsName" value="${esc(m?.name || '')}" placeholder="e.g. Slab casting done"></label>
    <label class="sp-f">Target date<input id="pkMsTarget" type="date" value="${esc(m?.target || '')}"></label>
    <label class="sp-f">Payment / note (optional)<input id="pkMsPay" value="${esc(m?.payment || '')}" placeholder="e.g. 20% client payment due"></label>
    <div class="sp-f"><span>Completed when these tasks are done</span><div class="pk-chks" id="pkMsDeps">${rows || '<p class="sp-note">No tasks yet.</p>'}</div></div></div>`,
  { grid: 1, width: 520, onSave: `window._pkMsSave('${id || ''}')` });
};
window._pkMsSave = function (id) {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const name = v('pkMsName'), target = v('pkMsTarget');
  if (!name) { showToast('Give the milestone a name', 'error'); return; }
  if (!target) { showToast('Pick a target date', 'error'); return; }
  const deps = [...document.querySelectorAll('#pkMsDeps input:checked')].map(x => x.value);
  const list = arr('planMilestones');
  const m = id ? list.find(x => x.id === id) : null;
  if (m) Object.assign(m, { name, target, deps, payment: v('pkMsPay'), updatedAt: new Date().toISOString() });
  else list.push({ id: uid('pms'), projectId: C.pid(), name, target, deps, payment: v('pkMsPay'), createdAt: new Date().toISOString() });
  saveAllData(); closeFormModal(); showToast('Milestone saved'); C.re();
};
window._pkMsDone = function (id, on) {
  const m = arr('planMilestones').find(x => x.id === id); if (!m) return;
  if (on) { const d = prompt('Achieved on (YYYY-MM-DD)', C.today()); if (d == null) return; if (!/^\d{4}-\d{2}-\d{2}$/.test(d.trim())) { showToast('Use the format YYYY-MM-DD', 'error'); return; } m.doneOn = d.trim(); }
  else delete m.doneOn;
  saveAllData(); C.re();
};
window._pkMsDel = function (id) {
  if (!confirm('Delete this milestone?')) return;
  state.planMilestones = arr('planMilestones').filter(x => x.id !== id);
  saveAllData(); C.re();
};

// ── Work calendar ────────────────────────────────────────────────────────────
function _calLine() {
  const c = C.cal();
  const off = (c?.weekOff || []).map(d => WEEKDAYS[d]).join(', ');
  const hol = (c?.holidays || []).length;
  return `<p class="sp-hpd">🗓 Work calendar: ${off ? `${esc(off)} off` : 'every day works'}${hol ? ` · ${plural(hol, 'holiday')}` : ''} · ${C.hpd()} h/day
    <button type="button" class="sp-btn ghost" onclick="window._pkCal()">Edit calendar</button></p>`;
}
export const calendarLine = () => _calLine();
let _draft = null;
window._pkCal = function () {
  const c = C.cal() || {};
  _draft = { weekOff: [...(c.weekOff || [])], holidays: (c.holidays || []).map(h => ({ ...h })), shifts: (c.shifts || []).map(s => ({ ...s })) };
  openFormModal('Work calendar', `<div class="sp-form" id="pkCalBody">${_calForm()}</div>`, { grid: 1, width: 520, onSave: 'window._pkCalSave()' });
};
function _calForm() {
  const d = _draft;
  const hrs = shiftHours(d.shifts);
  return `<div class="sp-f"><span>Weekly off</span><div class="pk-week">${WEEKDAYS.map((w, i) => `<label><input type="checkbox" ${d.weekOff.includes(i) ? 'checked' : ''} onchange="window._pkCalWk(${i},this.checked)"> ${w}</label>`).join('')}</div></div>
    <div class="sp-f"><span>Holidays</span>${d.holidays.map((h, i) => `<div class="pk-hrow"><input type="date" value="${esc(h.date || '')}" onchange="window._pkCalSet('holidays',${i},'date',this.value)" aria-label="Holiday date"><input value="${esc(h.name || '')}" placeholder="e.g. Diwali" onchange="window._pkCalSet('holidays',${i},'name',this.value)" aria-label="Holiday name"><button type="button" class="sp-btn ghost" onclick="window._pkCalDel('holidays',${i})" aria-label="Remove holiday">✕</button></div>`).join('') || '<p class="sp-note">No holidays.</p>'}
      <button type="button" class="sp-btn ghost" onclick="window._pkCalAdd('holidays')">+ Holiday</button></div>
    <div class="sp-f"><span>Shifts</span>${d.shifts.map((s, i) => `<div class="pk-srow"><input value="${esc(s.name || '')}" placeholder="Shift" onchange="window._pkCalSet('shifts',${i},'name',this.value)" aria-label="Shift name"><input type="time" value="${esc(s.start || '')}" onchange="window._pkCalSet('shifts',${i},'start',this.value)" aria-label="Start"><input type="time" value="${esc(s.end || '')}" onchange="window._pkCalSet('shifts',${i},'end',this.value)" aria-label="End"><input type="number" inputmode="numeric" min="0" value="${esc(s.breakMin ?? '')}" placeholder="Break min" onchange="window._pkCalSet('shifts',${i},'breakMin',this.value)" aria-label="Break minutes"><button type="button" class="sp-btn ghost" onclick="window._pkCalDel('shifts',${i})" aria-label="Remove shift">✕</button></div>`).join('') || '<p class="sp-note">No shifts — hours per day stays as set in Scheduling.</p>'}
      <button type="button" class="sp-btn ghost" onclick="window._pkCalAdd('shifts')">+ Shift</button>
      ${hrs ? `<p class="sp-note">Working hours per day from shifts: <b>${hrs}</b></p>` : ''}</div>
    <p class="sp-note">Planning, Scheduling and Auto-schedule count only working days. Tasks are never booked on a week-off or holiday.</p>`;
}
const _calRe = () => { const b = document.getElementById('pkCalBody'); if (b) b.innerHTML = _calForm(); };
window._pkCalWk = (i, on) => { _draft.weekOff = on ? [...new Set([..._draft.weekOff, i])].sort() : _draft.weekOff.filter(x => x !== i); };
window._pkCalSet = (k, i, f, v) => { _draft[k][i][f] = f === 'breakMin' ? N(v) : v; if (k === 'shifts') _calRe(); };
window._pkCalAdd = k => { _draft[k].push(k === 'shifts' ? { name: _draft.shifts.length ? `Shift ${_draft.shifts.length + 1}` : 'General', start: '09:00', end: '18:00', breakMin: 60 } : { date: '', name: '' }); _calRe(); };
window._pkCalDel = (k, i) => { _draft[k].splice(i, 1); _calRe(); };
window._pkCalSave = function () {
  const cal = { weekOff: _draft.weekOff, holidays: _draft.holidays.filter(h => h.date || h.name).sort((a, b) => String(a.date).localeCompare(String(b.date))), shifts: _draft.shifts };
  const errs = calendarErrors(cal);
  if (errs.length) { showToast(errs[0], 'error'); return; }
  const p = C.proj(); if (!p.id) return;
  p.planCalendar = cal;
  const h = shiftHours(cal.shifts); if (h >= 1 && h <= 24) p.planHoursPerDay = h;
  // warn about scheduled tasks now sitting on days off (they keep their dates)
  const K = makeCal(cal);
  const onOff = C.acts().filter(a => a.schedule?.start && !K.isWork(dayN(a.schedule.start))).length;
  saveAllData(); closeFormModal();
  showToast(onOff ? `Calendar saved — ${plural(onOff, 'scheduled task')} start${onOff === 1 ? 's' : ''} on a day off; reschedule ${onOff === 1 ? 'it' : 'them'}` : 'Calendar saved', onOff ? 'warning' : 'success');
  C.re();
};

// ── Delay summary (from Delays & Changes) ───────────────────────────────────
function _delaySummary() {
  const items = (state.delayItems || []).filter(x => x.projectId === C.pid() && !x.deleted && (impactInDays(x, C.hpd()) > 0));
  if (!items.length) return '';
  const group = k => { const m = new Map(); items.forEach(x => { const g = x[k] || 'Other', r = m.get(g) || { n: 0, d: 0 }; r.n++; r.d += impactInDays(x, C.hpd()); m.set(g, r); }); return [...m.entries()].sort((a, b) => b[1].d - a[1].d); };
  const total = items.reduce((t, x) => t + impactInDays(x, C.hpd()), 0);
  const max = Math.max(...group('reasonCat').map(([, r]) => r.d), 1);
  const bars = rows => rows.map(([g, r]) => `<div class="pk-bar"><span>${esc(g)}<small>${r.n}</small></span><i style="width:${Math.max(4, r.d / max * 100)}%"></i><b>${fq(r.d)}d</b></div>`).join('');
  const byTask = new Map(); items.filter(x => x.activityId).forEach(x => byTask.set(x.activityId, (byTask.get(x.activityId) || 0) + impactInDays(x, C.hpd())));
  const tn = id => C.acts().find(a => a.id === id)?.name;
  const topT = [...byTask.entries()].filter(([id]) => tn(id)).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return `<h3 class="pk-h">Delays by cause</h3><div class="sp-card pk-dl">
    <p class="sp-note"><b>${fq(total)} days</b> of impact logged in ${plural(items.length, 'item')} (Delays &amp; Changes) · ${items.filter(x => (x.status || 'Open') !== 'Closed').length} still open</p>
    ${bars(group('reasonCat'))}
    <details class="pk-det"><summary>By who caused it</summary>${bars(group('initiator'))}</details>
    ${topT.length ? `<details class="pk-det"><summary>Tasks hit most</summary>${topT.map(([id, d]) => `<div class="pk-row"><span>${esc(tn(id))}</span><b>${fq(d)}d</b></div>`).join('')}</details>` : ''}</div>`;
}
