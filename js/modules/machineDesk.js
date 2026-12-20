/**
 * machineDesk.js — 🛠️ Maintenance & Fleet (all machines, all projects).
 *
 *   Machines   every machine with project, operator, meter, status and next service. Open one to
 *              move it to a project, assign an operator (clash warnings), set purchase cost for
 *              depreciation, add service plans and see its last known location.
 *   Service    preventive maintenance plans by hours / km / days with checklists; due and overdue
 *              list; record a service (ticks, cost, who did it) — posts a Maintenance log so cost
 *              totals stay right; owners get a notification when a service falls due.
 *   Hire out   rent our machines to clients by hour (with minimum hours a day), day or month;
 *              raise hire bills from the machine's usage entries, PDF, record receipts (posted as
 *              Other Income so Bank & Cash shows them).
 *   Logbook    vehicle trips: driver, from / to, purpose, opening and closing km, fuel, toll, and
 *              the phone's location at start and end. Closing a trip moves the odometer.
 *   Cost / hr  fuel + maintenance + operator wages + rent + depreciation ÷ hours (or km) run.
 *
 * Data (synced): machinePlans, machineServices, machineAllocs, machineHires, vehicleTrips, machinePings.
 * Rules: machineDeskCalc.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import * as MD from './machineDeskCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const num = x => (Math.round(N(x) * 100) / 100).toLocaleString('en-IN');
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const chk = id => !!document.getElementById(id)?.checked;
const save = () => { saveAllData(); setTimeout(() => window.renderMachineDesk?.(), 0); };
const modal = (title, html, label, fn, width = 540) => { window._mdOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._mdOk()' : '' }); };
const machines = () => (state.equipmentList || []).filter(e => !e.deleted);
const eqBy = id => machines().find(e => e.id === id);
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';
const worker = id => (state.labourMaster || []).find(w => w.id === id);
const thisMonth = () => today().slice(0, 7);
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`; };
const pdfDoc = (o = 'portrait') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};
const DUE = { overdue: ['Overdue', 'bad'], soon: ['Due soon', 'warn'], ok: ['OK', 'ok'] };
const STATUS = { ACTIVE: ['Working', 'ok'], SERVICE_DUE: ['Service due', 'warn'], UNDER_REPAIR: ['Under repair', 'bad'] };

let _tab = 'list', _open = '', _hire = '', _month = thisMonth(), _veh = '';

/* ── Reminders: mark machines SERVICE_DUE and notify owners once per due ──── */
function checkReminders() {
  let changed = false;
  MD.dueList(arr('machinePlans'), machines(), today()).forEach(d => {
    if (d.status === 'ok') return;
    const key = `${d.plan.lastDate || ''}|${d.plan.lastMeter ?? ''}|${d.status}`;
    if (d.status === 'overdue' && d.eq.status !== 'UNDER_REPAIR' && d.eq.status !== 'SERVICE_DUE') { d.eq.status = 'SERVICE_DUE'; changed = true; }
    if (d.plan.notified === key) return;
    d.plan.notified = key; changed = true;
    try { window.notifyOwners?.({ type: 'alert', title: `${d.eq.name}: ${d.plan.task} ${d.status === 'overdue' ? 'overdue' : 'due soon'}`, body: d.left != null ? `${num(Math.abs(d.left))} ${d.unit} ${d.left < 0 ? 'past due' : 'left'}` : `${d.daysLeft < 0 ? -d.daysLeft + ' days late' : d.daysLeft + ' days left'}`, data: { view: 'machDeskView' } }); } catch {}
  });
  if (changed) saveAllData();
}
window._mdCheckReminders = checkReminders;
setTimeout(() => { try { checkReminders(); } catch {} }, 8000);

export function renderMachineDesk() {
  const root = document.getElementById('mdRoot'); if (!root) return;
  try { checkReminders(); } catch {}
  const due = MD.dueList(arr('machinePlans'), machines(), today()).filter(d => d.status !== 'ok').length;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._mdTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp md">
    <header class="sp-head"><div><h2>Maintenance &amp; Fleet</h2><small>Service, operators, hire-out, logbook and running cost — all machines</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('list', 'Machines')}${tab('svc', 'Service' + (due ? ` (${due})` : ''))}${tab('hire', 'Hire out')}${tab('log', 'Logbook')}${tab('cost', 'Cost per hour')}</div>
    <div>${({ list: listTab, svc: svcTab, hire: hireTab, log: logTab, cost: costTab }[_tab] || listTab)()}</div></div>`;
}
window.renderMachineDesk = renderMachineDesk;
window._mdTab = k => { _tab = k; _open = ''; _hire = ''; renderMachineDesk(); };
window._mdBack = () => { if (_open || _hire) { _open = ''; _hire = ''; renderMachineDesk(); return true; } return false; };
window._mdOpen = id => { _tab = 'list'; _open = id; renderMachineDesk(); };

const onHire = id => arr('machineHires').find(h => h.assetId === id && !h.deleted && h.from <= today() && (!h.to || h.to >= today()));
const nextDue = id => MD.dueList(arr('machinePlans').filter(p => p.assetId === id), machines(), today())[0];
const dueText = d => !d ? '' : d.left != null && (d.daysLeft == null || d.left <= 0 || d.status !== 'overdue') ? `${num(Math.abs(d.left))} ${d.unit} ${d.left < 0 ? 'past due' : 'left'}` : d.daysLeft != null ? (d.daysLeft < 0 ? `${-d.daysLeft} days late` : `in ${d.daysLeft} days`) : '';
const lastPing = id => [...arr('machinePings').filter(p => p.assetId === id), ...arr('vehicleTrips').filter(t => t.assetId === id).flatMap(t => [t.startGeo && { ...t.startGeo, at: t.startAt }, t.endGeo && { ...t.endGeo, at: t.endAt }]).filter(Boolean)]
  .sort((a, b) => (a.at < b.at ? 1 : -1))[0];
const mapLink = g => g ? `<a class="prw-link" href="https://maps.google.com/?q=${g.lat},${g.lng}" target="_blank" rel="noopener">📍 ${nice(g.at)} ${String(g.at || '').slice(11, 16)}</a>` : '';

/* ── Machines ─────────────────────────────────────────────────────────────── */
function listTab() {
  if (_open) return machineDetail(eqBy(_open));
  const M = machines();
  if (!M.length) return `<div class="sp-empty"><b>No machines yet</b><p>Add machines in a project's Equipment → Add Equipment.</p></div>`;
  const C = MD.clashes(arr('machineAllocs'));
  return `${C.length ? `<div class="sp-warn">⚠ ${C.length} clash${C.length > 1 ? 'es' : ''}: ${C.slice(0, 3).map(c => c.kind === 'operator' ? `${esc(worker(c.a.operatorId)?.name || 'Operator')} on ${esc(eqBy(c.a.assetId)?.name || '')} and ${esc(eqBy(c.b.assetId)?.name || '')}` : `${esc(eqBy(c.a.assetId)?.name || '')} on two projects`).join('; ')}</div>` : ''}
    ${M.map(e => { const a = MD.allocOn(arr('machineAllocs'), e.id, today()), d = nextDue(e.id), h = onHire(e.id), st = STATUS[e.status || 'ACTIVE'] || STATUS.ACTIVE;
      const op = worker(a?.operatorId)?.name || e.operator || '';
      return `<button type="button" class="sp-card md-m" onclick="window._mdOpen('${e.id}')"><div class="sp-card-t"><b>${esc(e.name)}</b><span class="sp-badge ${st[1]}">${st[0]}</span></div>
      <small>${esc(e.regNo || 'No reg.')} · ${esc(e.type || '')} · ${e.ownership === 'RENTED' ? 'Rented in' : 'Owned'} · ${num(e.currentHMR)} ${MD.unitOf(e)}</small>
      <small>${h ? `🔁 On hire to ${esc(h.client)}` : `🏗 ${esc(projName(a?.projectId || e.projectId) || 'No project')}`}${op ? ` · 👷 ${esc(op)}` : ''}</small>
      ${d ? `<div class="py-tags"><span class="sp-badge ${DUE[d.status][1]}">${esc(d.plan.task)}: ${dueText(d)}</span></div>` : ''}</button>`; }).join('')}`;
}
function machineDetail(e) {
  if (!e) { _open = ''; return listTab(); }
  const A = arr('machineAllocs').filter(a => a.assetId === e.id && !a.deleted).sort((a, b) => (a.from < b.from ? 1 : -1));
  const P = MD.dueList(arr('machinePlans').filter(p => p.assetId === e.id), machines(), today());
  const S = arr('machineServices').filter(s => s.assetId === e.id).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10);
  const C = MD.clashes(arr('machineAllocs')).filter(c => c.a.assetId === e.id || c.b.assetId === e.id);
  const g = lastPing(e.id), h = onHire(e.id);
  return `<button type="button" class="prw-link" onclick="window._mdBack()">‹ All machines</button>
    <div class="sp-card-t py-h"><h3>${esc(e.name)}</h3><span class="sp-badge ${(STATUS[e.status || 'ACTIVE'] || STATUS.ACTIVE)[1]}">${(STATUS[e.status || 'ACTIVE'] || STATUS.ACTIVE)[0]}</span></div>
    <p class="sp-note">${esc(e.regNo || 'No reg.')} · ${esc(e.makeModel || e.type || '')} · meter ${num(e.currentHMR)} ${MD.unitOf(e)}${h ? ` · on hire to ${esc(h.client)} since ${nice(h.from)}` : ''} ${mapLink(g)}</p>
    <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._mdMove('${e.id}')">🏗 Move / assign operator</button><button type="button" class="sp-btn ghost sm" onclick="window._mdPlan('${e.id}')">+ Service plan</button>
      <button type="button" class="sp-btn ghost sm" onclick="window._mdCostSet('${e.id}')">💰 Cost settings</button><button type="button" class="sp-btn ghost sm" onclick="window._mdPing('${e.id}')">📍 Save location</button></div>
    ${C.length ? `<div class="sp-warn">⚠ ${C.map(c => c.kind === 'operator' ? `${esc(worker(c.a.operatorId)?.name || 'Operator')} is also on ${esc(eqBy(c.a.assetId === e.id ? c.b.assetId : c.a.assetId)?.name || 'another machine')} (${nice(c.b.from)})` : `Booked on ${esc(projName(c.a.projectId))} and ${esc(projName(c.b.projectId))} at the same time`).join('<br>')}</div>` : ''}
    <h3 class="py-h3">Service plans</h3>
    ${P.length ? P.map(d => `<div class="sp-card md-plan"><div class="sp-card-t"><b>${esc(d.plan.task)}</b><span class="sp-badge ${DUE[d.status][1]}">${DUE[d.status][0]}</span></div>
      <small>${d.plan.every ? `Every ${num(d.plan.every)} ${d.unit}` : ''}${d.plan.every && d.plan.everyDays ? ' or ' : ''}${d.plan.everyDays ? `every ${d.plan.everyDays} days` : ''} · next ${d.dueMeter != null ? `at ${num(d.dueMeter)} ${d.unit}` : ''}${d.dueMeter != null && d.dueDate ? ' / ' : ''}${d.dueDate ? nice(d.dueDate) : ''} · ${dueText(d)}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._mdService('${d.plan.id}')">✓ Record service</button><button type="button" class="sp-btn ghost sm" onclick="window._mdPlan('${e.id}','${d.plan.id}')">Edit</button></div></div>`).join('')
    : `<p class="sp-note">No service plans. Add one (oil change every 250 hrs, daily walk-round…) to get reminders.</p>`}
    <h3 class="py-h3">Project &amp; operator history</h3>
    ${A.length ? A.map(a => `<div class="py-log">${nice(a.from)} – ${a.to ? nice(a.to) : 'now'} · ${esc(projName(a.projectId) || '—')}${a.operatorId ? ' · 👷 ' + esc(worker(a.operatorId)?.name || '') : ''}${a.note ? ' · ' + esc(a.note) : ''}</div>`).join('') : `<p class="sp-note">Not moved yet — on ${esc(projName(e.projectId) || 'no project')}.</p>`}
    <h3 class="py-h3">Service history</h3>
    ${S.length ? S.map(s => `<div class="py-log">${nice(s.date)} · ${esc(s.task)} at ${num(s.meter)} ${MD.unitOf(e)} · ${money(s.cost)} · ${esc(s.doneBy || '')}${s.missed?.length ? ` · ⚠ not done: ${esc(s.missed.join(', '))}` : ''}</div>`).join('') : '<p class="sp-note">No services recorded.</p>'}`;
}
window._mdMove = id => {
  const e = eqBy(id); if (!e) return;
  const a = MD.allocOn(arr('machineAllocs'), id, today());
  const ops = (state.labourMaster || []).filter(w => (w.status || 'Active') !== 'Inactive' && !w.deleted);
  modal(`Move / assign — ${e.name}`, `<div class="sp-form">
    <label class="sp-f">Project<select id="mdP">${(state.projects || []).filter(p => !p.deleted && !p.archived).map(p => `<option value="${p.id}"${p.id === (a?.projectId || e.projectId) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label class="sp-f">Operator<select id="mdOp"><option value="">— none —</option>${ops.map(w => `<option value="${w.id}"${w.id === a?.operatorId ? ' selected' : ''}>${esc(w.name)}${w.trade ? ' · ' + esc(w.trade) : ''}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f">From<input type="date" id="mdF" value="${today()}"></label><label class="sp-f">Until<input type="date" id="mdT" placeholder="Open"></label></div>
    <label class="sp-f">Note<input id="mdN" placeholder="Optional"></label></div>`, 'Save', () => {
    const rec = { id: uid('mal'), assetId: id, projectId: v('mdP'), operatorId: v('mdOp'), from: v('mdF') || today(), to: v('mdT') || '', note: v('mdN'), by: who(), at: new Date().toISOString() };
    if (rec.to && rec.to < rec.from) { showToast('Until is before From', 'error'); return false; }
    MD.closeOpen(arr('machineAllocs'), id, rec.from);
    const clash = MD.clashes([...arr('machineAllocs'), rec]).filter(c => c.a.id === rec.id || c.b.id === rec.id);
    arr('machineAllocs').push(rec);
    if (rec.from <= today()) { e.projectId = rec.projectId; if (rec.operatorId) e.operator = worker(rec.operatorId)?.name || e.operator; }
    closeFormModal(); save(); window.renderEquipmentView?.();
    showToast(clash.length ? `Saved — but ${clash[0].kind === 'operator' ? 'that operator is on another machine' : 'the machine is booked on another project'} at the same time` : 'Saved', clash.length ? 'warning' : 'success');
    return true;
  }, 460);
};
window._mdCostSet = id => {
  const e = eqBy(id); if (!e) return;
  modal(`Cost settings — ${e.name}`, `<div class="sp-form"><p class="sp-note">Used for depreciation in Cost per hour (owned machines). Rented-in machines use their rent rate.</p>
    <div class="sp-2"><label class="sp-f">Purchase cost<input type="number" inputmode="decimal" id="mdPc" value="${e.purchaseCost || ''}"></label><label class="sp-f">Life (years)<input type="number" inputmode="decimal" id="mdLy" value="${e.lifeYears || ''}"></label></div>
    <label class="sp-f">Resale value at end of life<input type="number" inputmode="decimal" id="mdSv" value="${e.salvage || ''}"></label></div>`, 'Save', () => {
    Object.assign(e, { purchaseCost: N(v('mdPc')), lifeYears: N(v('mdLy')), salvage: N(v('mdSv')) }); closeFormModal(); save(); return true;
  }, 420);
};
const geo = () => new Promise(res => {
  if (!navigator.geolocation) return res(null);
  navigator.geolocation.getCurrentPosition(p => res({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, acc: Math.round(p.coords.accuracy) }), () => res(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
});
window._mdPing = async id => {
  const g = await geo();
  if (!g) return showToast('Location not available — turn on location for this app', 'warning');
  arr('machinePings').push({ id: uid('mping'), assetId: id, ...g, at: new Date().toISOString(), by: who() }); save();
  showToast('Location saved', 'success');
};

/* ── Service plans & records ─────────────────────────────────────────────── */
window._mdPlan = (assetId, planId) => {
  const e = eqBy(assetId); if (!e) return;
  const p = planId ? arr('machinePlans').find(x => x.id === planId) : null;
  modal(p ? 'Edit service plan' : `Service plan — ${e.name}`, `<div class="sp-form">
    ${p ? '' : `<label class="sp-f">Start from a template<select id="mdTpl" onchange="window._mdTpl(this.value)"><option value="">—</option>${MD.PLAN_TEMPLATES.map((t, i) => `<option value="${i}">${esc(t.task)}</option>`).join('')}</select></label>`}
    <label class="sp-f">Service<input id="mdTask" value="${esc(p?.task || '')}" placeholder="e.g. Engine oil change"></label>
    <div class="sp-2"><label class="sp-f">Every (${MD.unitOf(e)})<input type="number" inputmode="decimal" id="mdEv" value="${p?.every || ''}" placeholder="0 = not by meter"></label><label class="sp-f">or every (days)<input type="number" inputmode="numeric" id="mdEd" value="${p?.everyDays || ''}" placeholder="0 = not by date"></label></div>
    <div class="sp-2"><label class="sp-f">Last done at (${MD.unitOf(e)})<input type="number" inputmode="decimal" id="mdLm" value="${p?.lastMeter ?? (N(e.currentHMR) || '')}"></label><label class="sp-f">Last done on<input type="date" id="mdLd" value="${p?.lastDate || today()}"></label></div>
    <label class="sp-f">Checklist (one per line)<textarea id="mdCl" rows="4">${esc((p?.checklist || []).join('\n'))}</textarea></label>
    ${p ? `<label class="pk-chk"><input type="checkbox" id="mdOff"${p.active === false ? ' checked' : ''}> Stop this plan</label>` : ''}</div>`, 'Save', () => {
    const task = v('mdTask'), every = N(v('mdEv')), everyDays = N(v('mdEd'));
    if (!task) { showToast('Name the service', 'error'); return false; }
    if (!every && !everyDays) { showToast('Set hours / km or days', 'error'); return false; }
    const data = { task, every, everyDays, lastMeter: N(v('mdLm')), lastDate: v('mdLd') || today(), checklist: v('mdCl').split('\n').map(s => s.trim()).filter(Boolean) };
    if (p) Object.assign(p, data, { active: !chk('mdOff'), notified: '' });
    else arr('machinePlans').push({ id: uid('mpl'), assetId, ...data, active: true, createdAt: new Date().toISOString(), by: who() });
    closeFormModal(); save(); return true;
  }, 500);
};
window._mdTpl = i => { const t = MD.PLAN_TEMPLATES[i]; if (!t) return; const set = (id, x) => { const el = document.getElementById(id); if (el) el.value = x; };
  set('mdTask', t.task); set('mdEv', t.every || ''); set('mdEd', t.everyDays || ''); set('mdCl', t.checklist.join('\n')); };
window._mdService = planId => {
  const p = arr('machinePlans').find(x => x.id === planId); const e = p && eqBy(p.assetId); if (!e) return;
  const acc = (state.accounts || []).filter(a => !a.deleted).map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
  modal(`${p.task} — ${e.name}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f">Date<input type="date" id="mdSd" value="${today()}"></label><label class="sp-f">Meter (${MD.unitOf(e)})<input type="number" inputmode="decimal" id="mdSm" value="${N(e.currentHMR)}"></label></div>
    ${(p.checklist || []).length ? `<div class="pk-chks md-chk">${p.checklist.map((c, i) => `<label class="pk-chk"><input type="checkbox" class="mdC" data-i="${i}" checked> ${esc(c)}</label>`).join('')}</div>` : ''}
    <div class="sp-2"><label class="sp-f">Cost<input type="number" inputmode="decimal" id="mdSc" placeholder="0"></label><label class="sp-f">Paid from<select id="mdSa"><option value="">Not paid yet / no cost</option>${acc}</select></label></div>
    <label class="sp-f">Done by<input id="mdSb" placeholder="Own mechanic / workshop name"></label>
    <label class="sp-f">Notes<input id="mdSn" placeholder="Parts changed, readings…"></label></div>`, 'Save service', () => {
    const date = v('mdSd') || today(), meter = N(v('mdSm')), cost = N(v('mdSc'));
    if (meter < N(p.lastMeter) && p.every) { showToast(`Meter can't be below the last service (${num(p.lastMeter)})`, 'error'); return false; }
    const missed = [...document.querySelectorAll('.mdC')].filter(c => !c.checked).map(c => p.checklist[+c.dataset.i]);
    const rec = { id: uid('msv'), assetId: e.id, planId: p.id, task: p.task, date, meter, cost, accountId: v('mdSa'), doneBy: v('mdSb'), notes: v('mdSn'), missed, by: who(), at: new Date().toISOString() };
    arr('machineServices').push(rec);
    arr('equipmentLogs').push(window.stampCreate ? window.stampCreate({ id: uid('eql'), assetId: e.id, date, type: 'Maintenance', amount: cost, accountId: rec.accountId, remarks: `${p.task}${rec.doneBy ? ' · ' + rec.doneBy : ''}${rec.notes ? ' · ' + rec.notes : ''}`, projectId: e.projectId || '', serviceId: rec.id }) : {});
    MD.applyService(p, { date, meter }); p.notified = '';
    if (meter > N(e.currentHMR)) e.currentHMR = meter;
    if (e.status === 'SERVICE_DUE' && !MD.dueList(arr('machinePlans').filter(x => x.assetId === e.id), machines(), today()).some(d => d.status === 'overdue')) e.status = 'ACTIVE';
    closeFormModal(); save(); window.renderEquipmentView?.();
    showToast(missed.length ? `Saved — ${missed.length} checklist item${missed.length > 1 ? 's' : ''} not done` : 'Service recorded', missed.length ? 'warning' : 'success');
    return true;
  }, 520);
};
function svcTab() {
  const D = MD.dueList(arr('machinePlans'), machines(), today());
  const S = arr('machineServices').slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 25);
  return `${D.length ? D.map(d => `<div class="sp-card md-plan"><div class="sp-card-t"><b>${esc(d.eq.name)} · ${esc(d.plan.task)}</b><span class="sp-badge ${DUE[d.status][1]}">${DUE[d.status][0]}</span></div>
      <small>${dueText(d)} · meter ${num(d.eq.currentHMR)} ${d.unit}${d.dueMeter != null ? ` · due at ${num(d.dueMeter)}` : ''}${d.dueDate ? ` · by ${nice(d.dueDate)}` : ''} · ${esc(projName(d.eq.projectId) || '')}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._mdService('${d.plan.id}')">✓ Record service</button><button type="button" class="sp-btn ghost sm" onclick="window._mdOpen('${d.eq.id}')">Machine</button></div></div>`).join('')
    : `<div class="sp-empty"><b>No service plans yet</b><p>Open a machine and add plans like “Engine oil every 250 hrs”. You'll get reminders before they fall due.</p></div>`}
    <h3 class="py-h3">Recent services</h3>
    ${S.length ? `<div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._mdSvcXlsx()">📊 Excel</button></div>` + S.map(s => `<div class="py-log">${nice(s.date)} · ${esc(eqBy(s.assetId)?.name || '')} · ${esc(s.task)} · ${money(s.cost)}${s.missed?.length ? ' · ⚠ ' + s.missed.length + ' not done' : ''}</div>`).join('') : '<p class="sp-note">None yet.</p>'}`;
}
window._mdSvcXlsx = () => xlsx([['Date', 'Machine', 'Service', 'Meter', 'Cost', 'Done by', 'Not done', 'Notes'], ...arr('machineServices').slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map(s => [s.date, eqBy(s.assetId)?.name || '', s.task, s.meter, s.cost, s.doneBy, (s.missed || []).join(', '), s.notes])], 'Services', `Machine-services-${today()}.xlsx`, [11, 20, 24, 9, 10, 18, 24, 24]);

/* ── Hire out ─────────────────────────────────────────────────────────────── */
function hireTab() {
  if (_hire) return hireDetail(arr('machineHires').find(h => h.id === _hire));
  const H = arr('machineHires').filter(h => !h.deleted).sort((a, b) => (a.from < b.from ? 1 : -1));
  const due = H.reduce((s, h) => s + MD.hireSummary(h).due, 0);
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._mdNewHire()">+ Hire out a machine</button></div>
    ${due > 0 ? `<div class="cc-kpis"><div class="cc-kpi"><small>Hire bills not received</small><b>${money(due)}</b></div></div>` : ''}
    ${H.length ? H.map(h => { const s = MD.hireSummary(h), live = !h.to || h.to >= today(); return `<button type="button" class="sp-card md-m" onclick="window._mdOpenHire('${h.id}')"><div class="sp-card-t"><b>${esc(eqBy(h.assetId)?.name || 'Machine')} → ${esc(h.client)}</b><span class="sp-badge ${live ? 'ok' : ''}">${live ? 'On hire' : 'Ended'}</span></div>
      <small>${nice(h.from)} – ${h.to ? nice(h.to) : 'open'} · ${money(h.rate)}/${h.basis === 'hourly' ? 'hr' : h.basis === 'daily' ? 'day' : 'month'}${h.site ? ' · ' + esc(h.site) : ''}</small>
      <small>Billed ${money(s.billed)} · received ${money(s.received)}${s.due > 0 ? ` · <b>${money(s.due)} due</b>` : ''}</small></button>`; }).join('')
    : `<div class="sp-empty"><b>No machines on hire</b><p>Rent your own machines to other contractors and bill them from the usage entries.</p></div>`}`;
}
window._mdOpenHire = id => { _hire = id; renderMachineDesk(); };
window._mdNewHire = () => {
  const own = machines().filter(e => e.ownership !== 'RENTED');
  if (!own.length) return showToast('Only owned machines can be hired out', 'warning');
  modal('Hire out a machine', `<div class="sp-form">
    <label class="sp-f">Machine<select id="mdHa">${own.map(e => `<option value="${e.id}">${esc(e.name)}${e.regNo ? ' · ' + esc(e.regNo) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Hired to<input id="mdHc" list="mdHcl" placeholder="Client / contractor"><datalist id="mdHcl">${(state.clients || []).map(c => `<option value="${esc(c.name)}">`).join('')}</datalist></label>
    <label class="sp-f">Site<input id="mdHs" placeholder="Where it will work"></label>
    <div class="sp-2"><label class="sp-f">From<input type="date" id="mdHf" value="${today()}"></label><label class="sp-f">Until<input type="date" id="mdHt"></label></div>
    <div class="sp-2"><label class="sp-f">Charge by<select id="mdHb"><option value="hourly">Hour</option><option value="daily">Day</option><option value="monthly">Month</option></select></label><label class="sp-f">Rate<input type="number" inputmode="decimal" id="mdHr"></label></div>
    <div class="sp-2"><label class="sp-f">Minimum hours a day<input type="number" inputmode="decimal" id="mdHm" placeholder="e.g. 8"></label><label class="sp-f">GST %<input type="number" inputmode="decimal" id="mdHg" value="18"></label></div>
    <div class="sp-2"><label class="pk-chk"><input type="checkbox" id="mdHo" checked> With our operator</label><label class="pk-chk"><input type="checkbox" id="mdHfu"> Fuel by us</label></div></div>`, 'Start hire', () => {
    const h = { id: uid('mhire'), assetId: v('mdHa'), client: v('mdHc'), clientId: (state.clients || []).find(c => c.name === v('mdHc'))?.id || '', site: v('mdHs'), from: v('mdHf') || today(), to: v('mdHt'), basis: v('mdHb'), rate: N(v('mdHr')), minHours: N(v('mdHm')), gstPct: N(v('mdHg')), withOperator: chk('mdHo'), fuelByUs: chk('mdHfu'), bills: [], by: who(), at: new Date().toISOString() };
    if (!h.client) { showToast('Who is it hired to?', 'error'); return false; }
    if (!h.rate) { showToast('Enter the rate', 'error'); return false; }
    if (h.to && h.to < h.from) { showToast('Until is before From', 'error'); return false; }
    const busy = arr('machineHires').find(x => x.assetId === h.assetId && !x.deleted && x.from <= (h.to || '9999') && h.from <= (x.to || '9999'));
    if (busy) { showToast(`Already on hire to ${busy.client} for those dates`, 'error'); return false; }
    arr('machineHires').push(h); _hire = h.id; closeFormModal(); save(); return true;
  }, 520);
};
function hireDetail(h) {
  if (!h) { _hire = ''; return hireTab(); }
  const s = MD.hireSummary(h), e = eqBy(h.assetId) || {};
  const start = s.billedTo ? MD.addDays(s.billedTo, 1) : h.from, end = h.to && h.to < today() ? h.to : today();
  const preview = start <= end ? MD.hireBill(h, state.equipmentLogs || [], start, end) : null;
  return `<button type="button" class="prw-link" onclick="window._mdBack()">‹ All hires</button>
    <div class="sp-card-t py-h"><h3>${esc(e.name || 'Machine')} → ${esc(h.client)}</h3><span class="sp-badge">${money(h.rate)}/${h.basis === 'hourly' ? 'hr' : h.basis === 'daily' ? 'day' : 'month'}</span></div>
    <p class="sp-note">${nice(h.from)} – ${h.to ? nice(h.to) : 'open'}${h.site ? ' · ' + esc(h.site) : ''}${h.minHours ? ` · minimum ${h.minHours} hrs a day` : ''} · ${h.withOperator ? 'with operator' : 'without operator'} · fuel by ${h.fuelByUs ? 'us' : 'client'}</p>
    <div class="cc-kpis"><div class="cc-kpi"><small>Billed</small><b>${money(s.billed)}</b></div><div class="cc-kpi"><small>Received</small><b>${money(s.received)}</b></div><div class="cc-kpi ${s.due > 0 ? 'bad' : ''}"><small>Due</small><b>${money(s.due)}</b></div></div>
    ${preview ? `<div class="sp-card"><div class="sp-card-t"><b>Not billed yet: ${nice(preview.from)} – ${nice(preview.to)}</b></div>
      <small>${num(preview.hours)} hrs run on ${preview.days} day${preview.days === 1 ? '' : 's'}${h.basis === 'hourly' && preview.billHours !== preview.hours ? ` · ${num(preview.billHours)} hrs billable with the daily minimum` : ''} → ${num(preview.qty)} ${preview.unit} × ${money(h.rate)} = <b>${money(preview.amount)}</b> + GST ${money(preview.gst)}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._mdBill('${h.id}')">🧾 Raise bill</button></div></div>` : ''}
    <div class="pr-actions">${!h.to || h.to >= today() ? `<button type="button" class="sp-btn ghost sm" onclick="window._mdEndHire('${h.id}')">End hire</button>` : ''}</div>
    <h3 class="py-h3">Bills</h3>
    ${(h.bills || []).filter(b => !b.deleted).map(b => `<div class="sp-card"><div class="sp-card-t"><b>${esc(b.billNo)} · ${nice(b.from)} – ${nice(b.to)}</b><span class="sp-badge ${N(b.received) >= N(b.total) ? 'ok' : 'warn'}">${N(b.received) >= N(b.total) ? 'Received' : 'Due ' + money(N(b.total) - N(b.received))}</span></div>
      <small>${num(b.qty)} ${b.unit} · ${money(b.amount)} + GST ${money(b.gst)} = <b>${money(b.total)}</b></small>
      <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._mdBillPdf('${h.id}','${b.id}')">📄 PDF</button>${N(b.received) < N(b.total) ? `<button type="button" class="sp-btn sm" onclick="window._mdReceive('${h.id}','${b.id}')">⬇ Record receipt</button>` : ''}</div></div>`).join('') || '<p class="sp-note">No bills yet. Usage entries for this machine during the hire are what get billed.</p>'}`;
}
const nextBillNo = () => 'HB-' + String(arr('machineHires').flatMap(h => h.bills || []).reduce((m, b) => Math.max(m, parseInt(String(b.billNo || '').replace(/\D/g, ''), 10) || 0), 0) + 1).padStart(4, '0');
window._mdBill = id => {
  const h = arr('machineHires').find(x => x.id === id); if (!h) return;
  const s = MD.hireSummary(h), start = s.billedTo ? MD.addDays(s.billedTo, 1) : h.from, end = h.to && h.to < today() ? h.to : today();
  modal('Raise hire bill', `<div class="sp-form"><div class="sp-2"><label class="sp-f">From<input type="date" id="mdBf" value="${start}"></label><label class="sp-f">To<input type="date" id="mdBt" value="${end}"></label></div>
    <p class="sp-note">Bills the machine's usage entries in these dates.</p></div>`, 'Raise bill', () => {
    const f = v('mdBf'), t = v('mdBt');
    if (!f || !t || t < f) { showToast('Check the dates', 'error'); return false; }
    if ((h.bills || []).some(b => !b.deleted && b.from <= t && f <= b.to)) { showToast('Those dates are already billed', 'error'); return false; }
    const b = MD.hireBill(h, state.equipmentLogs || [], f, t);
    if (!b.amount) { showToast('Nothing to bill — no usage entries in those dates', 'warning'); return false; }
    (h.bills || (h.bills = [])).push({ id: uid('hb'), billNo: nextBillNo(), date: today(), ...b, received: 0, by: who() });
    closeFormModal(); save(); showToast(`Bill raised — ${money(b.total)}`, 'success'); return true;
  }, 420);
};
window._mdReceive = (id, bid) => {
  const h = arr('machineHires').find(x => x.id === id), b = h?.bills?.find(x => x.id === bid); if (!b) return;
  const acc = (state.accounts || []).filter(a => !a.deleted).map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('');
  modal(`Receipt for ${b.billNo}`, `<div class="sp-form"><label class="sp-f">Amount<input type="number" inputmode="decimal" id="mdRa" value="${N(b.total) - N(b.received)}"></label>
    <div class="sp-2"><label class="sp-f">Into<select id="mdRacc">${acc}</select></label><label class="sp-f">Date<input type="date" id="mdRd" value="${today()}"></label></div>
    <label class="sp-f">Reference<input id="mdRr" placeholder="UTR / cheque no."></label></div>`, 'Save receipt', () => {
    const amt = N(v('mdRa'));
    if (amt <= 0) { showToast('Enter the amount', 'error'); return false; }
    if (amt > N(b.total) - N(b.received) + 1) { showToast('More than the amount due', 'error'); return false; }
    const n = arr('otherIncome').reduce((m, x) => Math.max(m, parseInt(String(x.incomeNo || '').replace(/\D/g, ''), 10) || 0), 0) + 1;
    const rec = { id: uid('oi'), incomeNo: 'OI-' + String(n).padStart(4, '0'), source: `${h.client} — machine hire`, category: 'Machine Hire', date: v('mdRd') || today(), amount: amt, accountId: v('mdRacc'), payType: 'Bank', ref: [b.billNo, v('mdRr')].filter(Boolean).join(' · '), notes: eqBy(h.assetId)?.name || '', hireId: h.id, hireBillId: b.id, clientId: h.clientId || '' };
    arr('otherIncome').push(window.stampCreate ? window.stampCreate(rec) : rec);
    b.received = Math.round((N(b.received) + amt) * 100) / 100;
    closeFormModal(); save(); window.renderOtherIncome?.(); showToast('Receipt saved', 'success'); return true;
  }, 420);
};
window._mdEndHire = id => modal('End hire', `<label class="sp-f">Last day<input type="date" id="mdEh" value="${today()}"></label>`, 'End hire', () => {
  const h = arr('machineHires').find(x => x.id === id); if (!h) return true;
  if (v('mdEh') < h.from) { showToast('Before the hire started', 'error'); return false; }
  h.to = v('mdEh'); closeFormModal(); save(); return true;
}, 380);
window._mdBillPdf = (id, bid) => {
  const h = arr('machineHires').find(x => x.id === id), b = h?.bills?.find(x => x.id === bid); if (!b) return;
  try {
    const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc) + 4; const W = doc.internal.pageSize.getWidth();
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Machine hire bill', W / 2, y, { align: 'center' }); doc.setFont(undefined, 'normal');
    const e = eqBy(h.assetId) || {}, cl = (state.clients || []).find(c => c.id === h.clientId);
    doc.autoTable({ startY: y + 4, theme: 'plain', styles: { fontSize: 9, cellPadding: 1 }, columnStyles: { 0: { textColor: 110, cellWidth: 30 }, 2: { textColor: 110, cellWidth: 26 } },
      body: [['Bill no.', b.billNo, 'Date', nice(b.date)], ['To', h.client, 'GSTIN', cl?.gst || '-'], ['Machine', `${e.name || ''} ${e.regNo ? '(' + e.regNo + ')' : ''}`, 'Site', h.site || '-'], ['Period', `${nice(b.from)} - ${nice(b.to)}`, 'Basis', `${plain(h.rate)} per ${h.basis === 'hourly' ? 'hour' : h.basis === 'daily' ? 'day' : 'month'}`]] });
    const L = (state.equipmentLogs || []).filter(l => l.assetId === h.assetId && l.type === 'Runbook' && l.date >= b.from && l.date <= b.to).sort((a, c) => (a.date < c.date ? -1 : 1));
    doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [30, 41, 59] }, head: [['Date', 'Start', 'Finish', 'Hours', 'Km', 'Remarks']],
      body: L.map(l => [nice(l.date), l.startTime || '', l.finishTime || '', num(l.hours), num(l.km), String(l.remarks || '').slice(0, 60)]) });
    const gstLabel = `GST ${h.gstPct}%`;
    doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, theme: 'grid', styles: { fontSize: 9.5 }, columnStyles: { 1: { halign: 'right' } }, margin: { left: W / 2 },
      body: [[`${num(b.qty)} ${b.unit} x ${plain(h.rate)}`, plain(b.amount)], ...(h.basis === 'hourly' && b.billHours !== b.hours ? [[`(run ${num(b.hours)} hrs, minimum ${h.minHours} hrs/day)`, '']] : []), [gstLabel, plain(b.gst)], [{ content: 'Total', styles: { fontStyle: 'bold' } }, { content: plain(b.total), styles: { fontStyle: 'bold' } }]] });
    const fy = doc.lastAutoTable.finalY + 24; doc.setFontSize(8.5); doc.line(14, fy, 74, fy); doc.text('Received by (client)', 14, fy + 4); doc.line(W - 74, fy, W - 14, fy); doc.text('For ' + (state.companyProfile?.CompanyName || 'the company'), W - 74, fy + 4);
    mobileSavePDF(doc, `Hire-bill-${b.billNo}.pdf`);
  } catch (err) { showToast('PDF error: ' + err.message, 'error'); }
};

/* ── Vehicle logbook ──────────────────────────────────────────────────────── */
function logTab() {
  const V = machines().sort((a, b) => (a.unit === 'KM' ? 0 : 1) - (b.unit === 'KM' ? 0 : 1));
  if (!V.length) return `<div class="sp-empty"><b>No vehicles yet</b><p>Add vehicles in Equipment with meter unit KM.</p></div>`;
  if (!_veh || !eqBy(_veh)) _veh = V[0].id;
  const e = eqBy(_veh), open = arr('vehicleTrips').find(t => t.assetId === e.id && !t.deleted && t.endKm == null);
  const lb = MD.logbook(arr('vehicleTrips'), e.id, `${_month}-01`, monthEnd(_month));
  return `<div class="sp-form py-filter"><div class="sp-2"><label class="sp-f">Vehicle<select onchange="window._mdVeh(this.value)">${V.map(x => `<option value="${x.id}"${x.id === e.id ? ' selected' : ''}>${esc(x.name)}${x.regNo ? ' · ' + esc(x.regNo) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Month<input type="month" value="${_month}" onchange="window._mdMonth(this.value)"></label></div></div>
    ${open ? `<div class="sp-card md-trip"><div class="sp-card-t"><b>🚚 On a trip since ${String(open.startAt || '').slice(11, 16)}</b><span class="sp-badge warn">Open</span></div>
      <small>${esc(open.fromPlace)} → ${esc(open.toPlace || '…')} · ${esc(worker(open.driverId)?.name || '')} · opening ${num(open.startKm)} km${open.purpose ? ' · ' + esc(open.purpose) : ''}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._mdEndTrip('${open.id}')">🏁 End trip</button></div></div>`
    : `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._mdStartTrip('${e.id}')">▶ Start trip</button></div>`}
    <div class="cc-kpis"><div class="cc-kpi"><small>Trips</small><b>${lb.count}</b></div><div class="cc-kpi"><small>Km</small><b>${num(lb.km)}</b></div><div class="cc-kpi"><small>Fuel</small><b>${num(lb.fuel)} L</b><span>${lb.kmpl ? num(lb.kmpl) + ' km/L' : ''}</span></div><div class="cc-kpi"><small>Last location</small><b class="md-loc">${mapLink(lastPing(e.id)) || '—'}</b></div></div>
    ${lb.trips.length ? `<div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._mdLogPdf()">📄 Logbook PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._mdLogXlsx()">📊 Excel</button></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Trip</th><th>Driver</th><th>Opening</th><th>Closing</th><th>Km</th><th>Fuel L</th><th>Toll / other</th></tr></thead><tbody>
    ${lb.trips.map(t => `<tr><td data-l="Trip"><b>${esc(t.fromPlace)} → ${esc(t.toPlace || '…')}</b><small>${nice(t.date)} ${String(t.startAt || '').slice(11, 16)}${t.purpose ? ' · ' + esc(t.purpose) : ''}${t.load ? ' · ' + esc(t.load) : ''}</small></td><td data-l="Driver">${esc(worker(t.driverId)?.name || '—')}</td><td data-l="Opening">${num(t.startKm)}</td><td data-l="Closing">${t.endKm == null ? '—' : num(t.endKm)}</td><td data-l="Km">${MD.tripKm(t) == null ? '—' : num(MD.tripKm(t))}</td><td data-l="Fuel L">${num(t.fuelL)}</td><td data-l="Toll / other">${money(t.toll)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="sp-note">No trips this month.</p>'}`;
}
window._mdVeh = id => { _veh = id; renderMachineDesk(); };
window._mdMonth = m => { _month = m || thisMonth(); renderMachineDesk(); };
window._mdStartTrip = id => {
  const e = eqBy(id); if (!e) return;
  const ds = (state.labourMaster || []).filter(w => (w.status || 'Active') !== 'Inactive' && !w.deleted);
  modal(`Start trip — ${e.name}`, `<div class="sp-form">
    <label class="sp-f">Driver<select id="mdTd"><option value="">—</option>${ds.map(w => `<option value="${w.id}"${/driver/i.test(w.trade || '') ? ' selected' : ''}>${esc(w.name)}${w.trade ? ' · ' + esc(w.trade) : ''}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f">From<input id="mdTf" placeholder="e.g. Hazira site"></label><label class="sp-f">To<input id="mdTt" placeholder="e.g. Surat store"></label></div>
    <div class="sp-2"><label class="sp-f">Purpose<input id="mdTp" placeholder="Material pickup…"></label><label class="sp-f">Load<input id="mdTl" placeholder="Optional"></label></div>
    <label class="sp-f">Opening km<input type="number" inputmode="decimal" id="mdTk" value="${N(e.currentHMR)}"></label>
    <p class="sp-note">Your phone's location is saved with the start and end of the trip.</p></div>`, 'Start', async () => {
    if (!v('mdTf')) { showToast('Where is it starting from?', 'error'); return false; }
    const t = { id: uid('trip'), assetId: id, driverId: v('mdTd'), fromPlace: v('mdTf'), toPlace: v('mdTt'), purpose: v('mdTp'), load: v('mdTl'), startKm: N(v('mdTk')), date: today(), startAt: new Date().toISOString(), by: who(), projectId: e.projectId || '' };
    closeFormModal();
    t.startGeo = await geo();
    arr('vehicleTrips').push(t); save(); showToast(t.startGeo ? 'Trip started' : 'Trip started (location not available)', 'success');
    return true;
  }, 480);
};
window._mdEndTrip = id => {
  const t = arr('vehicleTrips').find(x => x.id === id); const e = t && eqBy(t.assetId); if (!e) return;
  modal('End trip', `<div class="sp-form"><label class="sp-f">To<input id="mdEt" value="${esc(t.toPlace || '')}"></label>
    <label class="sp-f">Closing km<input type="number" inputmode="decimal" id="mdEk" placeholder="Opening ${num(t.startKm)}"></label>
    <div class="sp-2"><label class="sp-f">Fuel filled (L)<input type="number" inputmode="decimal" id="mdEf"></label><label class="sp-f">Toll / parking / other<input type="number" inputmode="decimal" id="mdEo"></label></div></div>`, 'End trip', async () => {
    const err = MD.checkTripEnd(t, v('mdEk'));
    if (err) { showToast(err, 'error'); return false; }
    if (!v('mdEt')) { showToast('Where did it go?', 'error'); return false; }
    Object.assign(t, { toPlace: v('mdEt'), endKm: N(v('mdEk')), fuelL: N(v('mdEf')), toll: N(v('mdEo')), endAt: new Date().toISOString() });
    closeFormModal();
    t.endGeo = await geo();
    const km = MD.tripKm(t);
    if (km > 0 && window.logEquipmentRun) { const log = window.logEquipmentRun({ assetId: e.id, date: t.date, km, hours: 0, operatorId: t.driverId, remarks: `Trip ${t.fromPlace} → ${t.toPlace}`, projectId: e.projectId || '', src: 'trip' }); if (log) t.logId = log.id; }
    if (e.unit === 'KM' && N(t.endKm) > N(e.currentHMR)) e.currentHMR = N(t.endKm);
    save(); window.renderEquipmentView?.(); showToast(`Trip closed — ${num(km)} km`, 'success');
    return true;
  }, 440);
};
const _logRows = () => { const e = eqBy(_veh); return MD.logbook(arr('vehicleTrips'), e.id, `${_month}-01`, monthEnd(_month)).trips.map(t => [t.date, String(t.startAt || '').slice(11, 16), worker(t.driverId)?.name || '', t.fromPlace, t.toPlace || '', t.purpose || '', N(t.startKm), t.endKm == null ? '' : N(t.endKm), MD.tripKm(t) ?? '', N(t.fuelL), N(t.toll)]); };
const LOG_HEAD = ['Date', 'Time', 'Driver', 'From', 'To', 'Purpose', 'Opening km', 'Closing km', 'Km', 'Fuel L', 'Toll / other'];
window._mdLogXlsx = () => { const e = eqBy(_veh); xlsx([[`Vehicle logbook — ${e.name} ${e.regNo || ''} — ${_month}`], [], LOG_HEAD, ..._logRows()], 'Logbook', `Logbook-${(e.regNo || e.name).replace(/\W+/g, '-')}-${_month}.xlsx`, [11, 6, 16, 18, 18, 18, 10, 10, 8, 8, 10]); };
window._mdLogPdf = () => {
  const e = eqBy(_veh);
  try {
    const doc = pdfDoc('landscape'), y = getCompanyHeaderForPDF(doc); const lb = MD.logbook(arr('vehicleTrips'), e.id, `${_month}-01`, monthEnd(_month));
    doc.setFontSize(12); doc.text(`Vehicle logbook — ${e.name} ${e.regNo ? '(' + e.regNo + ')' : ''} — ${_month}`, 14, y + 6);
    doc.autoTable({ startY: y + 10, theme: 'grid', styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, head: [LOG_HEAD], body: _logRows().map(r => r.map(x => typeof x === 'number' ? num(x) : x)),
      foot: [['Total', '', '', '', '', '', '', '', num(lb.km), num(lb.fuel), plain(lb.trips.reduce((s, t) => s + N(t.toll), 0))]], footStyles: { fillColor: [241, 245, 249], textColor: 20 } });
    const fy = doc.lastAutoTable.finalY + 16; doc.setFontSize(8.5); doc.line(14, fy, 80, fy); doc.text('Driver', 14, fy + 4); doc.line(200, fy, 280, fy); doc.text('Checked by', 200, fy + 4);
    mobileSavePDF(doc, `Logbook-${(e.regNo || e.name).replace(/\W+/g, '-')}-${_month}.pdf`);
  } catch (err) { showToast('PDF error: ' + err.message, 'error'); }
};

/* ── Cost per hour ────────────────────────────────────────────────────────── */
const costRows = () => machines().map(e => MD.machineCost({ eq: e, logs: state.equipmentLogs || [], master: state.labourMaster || [], fuelTxns: state.fuelTxns || [], from: `${_month}-01`, to: monthEnd(_month) }));
function costTab() {
  const R = costRows(), T = R.reduce((s, r) => s + r.total, 0);
  const rate = R[0]?.fuelRate || 0;
  return `<div class="sp-form py-filter"><label class="sp-f">Month<input type="month" value="${_month}" onchange="window._mdMonth(this.value)"></label></div>
    <div class="cc-kpis"><div class="cc-kpi"><small>Running cost (all machines)</small><b>${money(T)}</b></div><div class="cc-kpi"><small>Fuel priced at</small><b>${rate ? money(rate) + '/L' : '—'}</b><span>average of tank receipts and pump fills</span></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._mdCostXlsx()">📊 Excel</button></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Machine</th><th>Run</th><th>Fuel</th><th>Maintenance</th><th>Operator</th><th>Rent</th><th>Depreciation</th><th>Total</th><th>Cost per hr / km</th></tr></thead><tbody>
    ${R.map(r => { const e = eqBy(r.assetId); return `<tr><td data-l="Machine"><b>${esc(r.name)}</b><small>${e?.ownership === 'RENTED' ? 'Rented in' : 'Owned'}${r.lph ? ' · ' + num(r.lph) + ' L/hr' : ''}${e?.ownership !== 'RENTED' && !N(e?.purchaseCost) ? ' · <a class="prw-link" onclick="window._mdCostSet(\'' + r.assetId + '\')">add purchase cost</a>' : ''}</small></td>
      <td data-l="Run">${r.unit === 'km' ? num(r.km) + ' km' : num(r.hours) + ' hrs'}</td><td data-l="Fuel">${money(r.fuel)}</td><td data-l="Maintenance">${money(r.maint)}</td><td data-l="Operator">${money(r.operator)}</td><td data-l="Rent">${money(r.rent)}</td><td data-l="Depreciation">${money(r.dep)}</td><td data-l="Total"><b>${money(r.total)}</b></td>
      <td data-l="Cost per hr / km"><b>${r.perUnit == null ? '—' : money(r.perUnit) + '/' + (r.unit === 'km' ? 'km' : 'hr')}</b></td></tr>`; }).join('')}
    </tbody></table></div><p class="sp-note">Fuel issued from a tank has no price on it, so it's priced at the average purchase rate. Operator cost is their day rate for each day they ran the machine.</p>`;
}
window._mdCostXlsx = () => xlsx([[`Machine running cost — ${_month}`], [], ['Machine', 'Hours', 'Km', 'Fuel L', 'Fuel', 'Maintenance', 'Operator', 'Rent', 'Depreciation', 'Total', 'Cost per hr / km'], ...costRows().map(r => [r.name, r.hours, r.km, r.fuelL, r.fuel, r.maint, r.operator, r.rent, r.dep, r.total, r.perUnit ?? ''])], 'Cost per hour', `Machine-cost-${_month}.xlsx`, [22, 8, 8, 8, 10, 11, 10, 10, 11, 11, 12]);
