/**
 * ownerDesk.js — 🧭 Owner Cockpit: one screen for the owner and senior management.
 *
 *   Overview   widgets the owner arranges: cash position, alerts, waiting-for-you, project health,
 *              sales target, KPIs, next-30-days cash, RFQs & POs, revenue vs spend trend
 *   Projects   all-project board: health score (schedule, cost, collections, quality & safety,
 *              delays), forecast finish and slip, budget vs forecast cost, billed / received
 *   Approvals  everything waiting for a decision across modules, oldest first, with Open
 *   People     site engineer / supervisor scorecards, project managers, staff attendance
 *   Targets    monthly sales targets and KPI targets with 6-month trends
 *   Customize  show / hide / reorder widgets and pick KPIs (saved per user)
 *
 * Delay and budget-overrun alerts are sent once per change as phone notifications to owners.
 * Data: ownerTargets [{ id: 'YYYY-MM' | 'kpi', sales, targets }], ownerPrefs [{ id: userId, order, hidden, kpis }].
 * Rules: ownerCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import { computeAnalytics } from './analyticsCalc.js';
import { settledAmount } from './deductions.js';
import { forecastItems, bucketize } from './cashForecast.js?v=2.0.3';
import { forecast as planForecast } from './planCoreCalc.js?v=1.0.1';
import { planVsActual, DEFAULT_HPD } from './sitePlanCalc.js?v=1.3.0';
import { monthSummary } from './staffAttendanceCalc.js?v=1.0.1';
import * as O from './ownerCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const N = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '-' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const short = x => { const a = Math.abs(N(x)), s = N(x) < 0 ? '-' : ''; return s + cur() + (a >= 1e7 ? (a / 1e7).toFixed(2) + ' Cr' : a >= 1e5 ? (a / 1e5).toFixed(1) + ' L' : Math.round(a).toLocaleString('en-IN')); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const monthName = m => new Date(m + '-01T12:00:00').toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
const arr = k => (state[k] || (state[k] = []));
const me = () => { try { return getCurrentUser() || {}; } catch { return {}; } };
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const modal = (title, html, label, fn, width = 520) => { window._owOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._owOk()' : '' }); };
const GRADE = { Healthy: 'ok', Watch: 'warn', 'At risk': 'bad', '—': '' };
const daysAgo = (iso, n) => { const t = Date.parse(iso + 'T00:00:00Z') - n * 864e5; return new Date(t).toISOString().slice(0, 10); };

let _tab = 'overview', _sort = 'health', _pMonth = '';

/* ── Data per project ───────────────────────────────────────────────────── */
function projectRows() {
  const d = today(), d30 = daysAgo(d, 30), nowT = new Date().toISOString().slice(0, 16);
  return (state.projects || []).filter(p => !p.deleted && (p.status || 'Active') !== 'Closed').map(p => {
    const acts = arr('planActivities').filter(a => a.projectId === p.id), locs = arr('planLocations').filter(l => l.projectId === p.id);
    let fc = null;
    if (acts.some(a => a.schedule?.start)) { try { fc = planForecast(acts, locs, { today: d, hpd: N(p.planHoursPerDay) || DEFAULT_HPD, cal: p.planCalendar || null, actuals: arr('planActuals') }); } catch (e) { console.warn('forecast', e); } }
    let cd = null; try { cd = window.costData?.(p.id) || null; } catch (e) { console.warn('cost', e); }
    const budget = cd?.approved ? N(cd.report?.totals?.budget) : 0, eac = cd?.approved ? N(cd.report?.totals?.eac) : null;
    let a = { billed: 0, received: 0, purchases: 0, labour: 0, expenses: 0 }; try { a = computeAnalytics(state, p.id); } catch {}
    const spent = N(a.purchases) + N(a.labour) + N(a.expenses);
    const capasLate = arr('capas').filter(c => c.projectId === p.id && !['Closed', 'Verified'].includes(c.status) && c.dueOn && c.dueOn < d).length;
    const failed = arr('labTests').filter(t => t.projectId === p.id && t.sampleDate >= d30 && (t.params || []).some(x => x.value !== '' && x.value != null && ((x.min != null && x.min !== '' && N(x.value) < N(x.min)) || (x.max != null && x.max !== '' && N(x.value) > N(x.max))))).length;
    const inc = arr('incidents').filter(i => i.projectId === p.id && String(i.date || '') >= d30 && !/near/i.test(i.type || '')).length;
    const expPermits = arr('permits').filter(x => x.projectId === p.id && x.status === 'Active' && (x.extensions?.length ? x.extensions.at(-1).to : x.to) < nowT).length;
    const delays = arr('delayItems').filter(x => x.projectId === p.id && !x.deleted && x.status !== 'Closed');
    const delayDays = delays.reduce((s, x) => s + N(x.impactDays), 0);
    const h = O.projectHealth({ slipDays: fc ? fc.slip : null, budget, eac, billed: a.billed, received: a.received, spent, openCapaOverdue: capasLate, failedTests: failed, incidents30: inc, expiredPermits: expPermits, openDelays: delays.length, delayDays });
    return { id: p.id, name: p.name || 'Project', manager: p.manager || '', health: h.score, grade: h.grade, parts: h.parts, weakest: h.weakest,
      slipDays: fc ? fc.slip : null, plannedFinish: fc?.plannedFinish || '', forecastFinish: fc?.forecastFinish || '', lateLocations: (fc?.locations || []).filter(l => l.late),
      budget, eac, costAlerts: cd?.approved ? (cd.report?.alerts || []) : [], billed: N(a.billed), received: N(a.received), outstanding: N(a.outstanding), spent, delays: delays.length, delayDays, capasLate, failed, inc };
  });
}

/* ── Alerts → phone notifications once per change ───────────────────────── */
function sendAlerts(alerts) {
  let sent = {}; try { sent = JSON.parse(localStorage.getItem('tss_owner_alerts') || '{}'); } catch {}
  let n = 0;
  alerts.forEach(a => { if (sent[a.key]) return; sent[a.key] = today(); n++; try { window.notifyOwners?.({ type: 'alert', title: a.title, body: a.body, data: { view: 'ownerView' } }); } catch {} });
  if (n) try { localStorage.setItem('tss_owner_alerts', JSON.stringify(sent)); } catch {}
}
setTimeout(() => { try { if ((state.projects || []).length) sendAlerts(O.projectAlerts(projectRows())); } catch (e) { console.warn('owner alerts', e); } }, 13000);

/* ── Prefs & targets ────────────────────────────────────────────────────── */
const prefs = () => O.normalizePrefs(arr('ownerPrefs').find(x => x.id === (me().id || 'me')) || {});
function savePrefs(p) {
  const id = me().id || 'me', L = arr('ownerPrefs'), i = L.findIndex(x => x.id === id), rec = { id, ...p, updatedAt: new Date().toISOString() };
  if (i >= 0) L[i] = rec; else L.push(rec);
  saveAllData(); renderOwnerDesk();
}
const tgt = id => arr('ownerTargets').find(x => x.id === id) || null;
const kpiTargets = () => tgt('kpi')?.targets || {};
function setTarget(id, patch) { const L = arr('ownerTargets'); let t = L.find(x => x.id === id); if (!t) { t = { id }; L.push(t); } Object.assign(t, patch, { updatedAt: new Date().toISOString(), by: me().name || '' }); saveAllData(); }

/* ── Render ─────────────────────────────────────────────────────────────── */
export function renderOwnerDesk() {
  const root = document.getElementById('owRoot'); if (!root) return;
  const rows = projectRows(), alerts = O.projectAlerts(rows), G = O.approvalsQueue(state, today());
  try { sendAlerts(alerts); } catch {}
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._owTab('${k}')">${l}</button>`;
  const n = O.approvalsCount(G);
  root.innerHTML = `<div class="sp ow"><header class="sp-head"><div><h2>Owner Cockpit</h2><small>${nice(today())} · ${rows.length} active project${rows.length === 1 ? '' : 's'}</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('overview', 'Overview')}${tab('projects', 'Projects')}${tab('approvals', 'Approvals' + (n ? ` (${n})` : ''))}${tab('people', 'People')}${tab('targets', 'Targets')}${tab('custom', 'Customize')}</div>
    <div>${({ overview: () => overview(rows, alerts, G), projects: () => projectsTab(rows), approvals: () => approvalsTab(G), people: () => peopleTab(rows), targets: targetsTab, custom: customTab }[_tab] || (() => ''))()}</div></div>`;
}
window.renderOwnerDesk = renderOwnerDesk;
window._owTab = k => { _tab = k; renderOwnerDesk(); };

/* ── Overview widgets ───────────────────────────────────────────────────── */
function overview(rows, alerts, G) {
  const P = prefs(), W = {};
  const m = today().slice(0, 7);
  W.cash = () => { let a = {}; try { a = computeAnalytics(state, ''); } catch {} ; const acc = (state.accounts || []).length;
    return card('Cash position', `<div class="cc-kpis"><div class="cc-kpi${N(a.cash) < 0 ? ' bad' : ' ok'}"><small>Cash & bank</small><b>${short(a.cash)}</b><span>${acc} account${acc === 1 ? '' : 's'}</span></div><div class="cc-kpi"><small>To receive</small><b>${short(a.outstanding)}</b></div><div class="cc-kpi"><small>Received (all time)</small><b>${short(a.received)}</b></div><div class="cc-kpi"><small>Net (cash basis)</small><b>${short(a.netProfit)}</b></div></div>`, 'cashFlowView'); };
  W.alerts = () => card(`Alerts${alerts.length ? ` (${alerts.length})` : ''}`, alerts.length ? alerts.slice(0, 6).map(a => `<div class="ow-al ${a.severity}"><b>${esc(a.title)}</b><small>${esc(a.body)}</small></div>`).join('') + (alerts.length > 6 ? `<small>+${alerts.length - 6} more on the Projects tab</small>` : '') : '<p class="sp-note">No delay or budget alerts. Alerts appear when a project forecast slips 3+ days, a location will finish late, or forecast cost passes the approved budget.</p>');
  W.approvals = () => card(`Waiting for you (${O.approvalsCount(G)})`, G.length ? G.map(g => `<button type="button" class="ow-row md-m" onclick="window._owTab('approvals')"><span>${esc(g.label)}</span><b>${g.items.length}</b></button>`).join('') : '<p class="sp-note">Nothing waiting.</p>');
  W.health = () => card('Project health', rows.length ? [...rows].sort((a, b) => (a.health ?? 101) - (b.health ?? 101)).slice(0, 6).map(r => `<button type="button" class="ow-row md-m" onclick="window._owProject('${r.id}')"><span>${esc(r.name)}${r.weakest ? ` <small>· ${O.PART_LABEL[r.weakest]}</small>` : ''}</span><span class="sp-badge ${GRADE[r.grade]}">${r.health ?? '—'} ${r.grade}</span></button>`).join('') + `<button type="button" class="prw-link" onclick="window._owTab('projects')">All projects ›</button>` : '<p class="sp-note">No active projects.</p>');
  W.sales = () => { const s = O.monthSales(state, m), t = tgt(m), d = new Date(), dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), st = O.targetStatus(t?.sales, s.billed, { day: d.getDate(), daysInMonth: dim });
    return card(`Sales · ${monthName(m)}`, st.status === 'none' ? `<p>Billed <b>${short(s.billed)}</b> · collected <b>${short(s.collected)}</b> · orders won <b>${short(s.orders)}</b></p><button type="button" class="sp-btn sm" onclick="window._owTarget('${m}')">Set this month's target</button>`
      : `<div class="ow-meter"><i style="width:${Math.min(100, st.pct)}%"></i></div><p><b>${short(s.billed)}</b> of ${short(t.sales)} (${st.pct}%) · <span class="sp-badge ${{ done: 'ok', on: 'ok', behind: 'warn', off: 'bad' }[st.status]}">${{ done: 'Target met', on: 'On track', behind: 'Behind', off: 'Off track' }[st.status]}</span></p><small>At this pace: ${short(st.projected)} by month end · ${short(st.gap)} to go · collected ${short(s.collected)}</small>`); };
  W.kpis = () => { const T = kpiTargets(); return card('KPIs · this month', `<div class="cc-kpis">${P.kpis.map(id => { const k = O.KPI_CATALOG.find(x => x.id === id), val = O.kpiValue(state, id, m), prev = O.kpiValue(state, id, O.lastMonths(m, 2)[0]), l = O.kpiLight(val, T[id], k.better);
      return `<div class="cc-kpi ${l}"><small>${esc(k.label)}</small><b>${fmtK(k, val)}</b><span>${prev != null && val != null ? `${val >= prev ? '▲' : '▼'} vs ${fmtK(k, prev)} last month` : ''}${T[id] != null && T[id] !== '' ? ` · target ${fmtK(k, T[id])}` : ''}</span></div>`; }).join('')}</div>`); };
  W.forecast = () => { try { let a = {}; try { a = computeAnalytics(state, ''); } catch {} ; const items = forecastItems(state, { today: today(), settled: settledAmount }); const [b] = bucketize(items, { today: today(), size: 30, count: 1, openingCash: N(a.cash) }); const vend = b.outItems.filter(i => ['bill', 'subcon'].includes(i.src)).reduce((s, i) => s + i.amount, 0);
      return card('Next 30 days cash', `<div class="cc-kpis"><div class="cc-kpi ok"><small>Collections due</small><b>${short(b.in)}</b><span>${b.inItems.filter(i => i.overdue).length} overdue</span></div><div class="cc-kpi"><small>Payments due</small><b>${short(b.out)}</b><span>vendors ${short(vend)}</span></div><div class="cc-kpi${b.endCash < 0 ? ' bad' : ''}"><small>Cash in 30 days</small><b>${short(b.endCash)}</b></div></div>`, 'cashFlowView'); } catch (e) { return card('Next 30 days cash', '<p class="sp-note">Not enough data yet.</p>'); } };
  W.buying = () => { const b = O.buyingPipeline(state, today()); return card('RFQs & POs', `<div class="cc-kpis"><div class="cc-kpi${b.lateRfq ? ' warn' : ''}"><small>RFQs out</small><b>${b.rfqs}</b><span>${b.lateRfq} past quote date</span></div><div class="cc-kpi${b.latePo ? ' bad' : ''}"><small>Open POs</small><b>${b.pos}</b><span>${b.latePo} delivery overdue · ${short(b.poValue)}</span></div></div>`, 'procurementView'); };
  W.trend = () => { const R = O.lastMonths(m, 6).map(x => ({ m: x, r: O.kpiValue(state, 'revenue', x) || 0, s: O.kpiValue(state, 'spend', x) || 0 })); const max = Math.max(1, ...R.map(x => Math.max(x.r, x.s)));
    return card('Revenue vs spend · 6 months', `<div class="ow-trend">${R.map(x => `<div class="ow-tr"><small>${monthName(x.m)}</small><div><i class="r" style="width:${x.r / max * 100}%" title="Revenue ${money(x.r)}"></i><i class="s" style="width:${x.s / max * 100}%" title="Spend ${money(x.s)}"></i></div><small>${short(x.r)} / ${short(x.s)}</small></div>`).join('')}</div><p class="ow-leg"><i class="r"></i> Revenue billed <i class="s"></i> Spend</p>`); };
  return `<div class="ow-grid">${P.order.filter(id => !P.hidden.includes(id)).map(id => W[id]?.() || '').join('')}</div>`;
}
const fmtK = (k, val) => val == null ? '—' : k.unit === '₹' ? short(val) : `${val}${k.unit}`;
const card = (title, body, view) => `<section class="sp-card ow-card"><div class="sp-card-t"><b>${title}</b>${view ? `<button type="button" class="prw-link" onclick="window.switchView('${view}')">Open ›</button>` : ''}</div>${body}</section>`;

/* ── Projects board ─────────────────────────────────────────────────────── */
function projectsTab(rows) {
  const S = { health: (a, b) => (a.health ?? 101) - (b.health ?? 101), slip: (a, b) => N(b.slipDays) - N(a.slipDays), cost: (a, b) => (N(b.eac) - N(b.budget)) - (N(a.eac) - N(a.budget)), due: (a, b) => b.outstanding - a.outstanding };
  const L = [...rows].sort(S[_sort] || S.health), pc = v => v == null ? '–' : v;
  const tot = k => L.reduce((s, r) => s + N(r[k]), 0);
  return `<div class="iv-bar"><label class="sp-f"><span>Sort by</span><select onchange="window._owSort(this.value)">${[['health', 'Health (worst first)'], ['slip', 'Days behind'], ['cost', 'Cost overrun'], ['due', 'Money to receive']].map(([k, l]) => `<option value="${k}"${_sort === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><button type="button" class="sp-btn ghost sm" onclick="window._owXls()">⬇ Excel</button><button type="button" class="sp-btn ghost sm" onclick="window._owPdf()">📄 PDF</button></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Project</th><th>Health</th><th>Schedule</th><th>Cost</th><th>Billed / received</th><th>Issues</th></tr></thead><tbody>
    ${L.map(r => `<tr onclick="window._owProject('${r.id}')" class="ow-click"><td data-l="Project"><b>${esc(r.name)}</b>${r.manager ? `<small> · ${esc(r.manager)}</small>` : ''}</td>
      <td data-l="Health"><span class="sp-badge ${GRADE[r.grade]}">${r.health ?? '—'} ${r.grade}</span><small class="ow-parts">${Object.entries(r.parts).map(([k, x]) => `${O.PART_LABEL[k]} ${pc(x)}`).join(' · ')}</small></td>
      <td data-l="Schedule">${r.slipDays == null ? '<small>No schedule</small>' : `${r.slipDays > 0 ? `<b class="iv-bad">${r.slipDays}d late</b>` : r.slipDays < 0 ? `${-r.slipDays}d ahead` : 'On time'}<small> · ${nice(r.forecastFinish)}</small>`}</td>
      <td data-l="Cost">${r.budget ? `${short(r.eac)} / ${short(r.budget)}${r.eac > r.budget ? ' <b class="iv-bad">over</b>' : ''}` : '<small>No approved budget</small>'}</td>
      <td data-l="Billed / received">${short(r.billed)} / ${short(r.received)}${r.outstanding > 0 ? `<small> · due ${short(r.outstanding)}</small>` : ''}</td>
      <td data-l="Issues">${r.delays} delay${r.delays === 1 ? '' : 's'}${r.capasLate ? ` · ${r.capasLate} CAPA late` : ''}${r.inc ? ` · ${r.inc} incident` : ''}</td></tr>`).join('') || '<tr><td colspan="6">No active projects.</td></tr>'}
    </tbody>${L.length ? `<tfoot><tr><td>Total</td><td></td><td></td><td>${short(tot('eac'))} / ${short(tot('budget'))}</td><td>${short(tot('billed'))} / ${short(tot('received'))}</td><td>${tot('delays')}</td></tr></tfoot>` : ''}</table></div>
    <p class="sp-note">Health = schedule 30 + cost 25 + collections 20 + quality & safety 15 + delays 10 (parts without data are left out). 80+ Healthy, 60–79 Watch, below 60 At risk.</p>`;
}
window._owSort = k => { _sort = k; renderOwnerDesk(); };
window._owProject = id => { state.currentProjectId = id; try { window.openProject?.(id); } catch {} window.switchView('costCtrlView'); };
window._owXls = () => {
  if (!window.XLSX) return showToast('Excel library is still loading', 'warning');
  const rows = [['Project', 'Manager', 'Health', 'Grade', 'Schedule', 'Cost', 'Collections', 'Quality & safety', 'Delays', 'Days late', 'Forecast finish', 'Budget', 'Forecast cost', 'Billed', 'Received', 'To receive', 'Open delays']];
  projectRows().forEach(r => rows.push([r.name, r.manager, r.health, r.grade, r.parts.schedule, r.parts.cost, r.parts.cash, r.parts.qs, r.parts.issues, r.slipDays, r.forecastFinish, r.budget, r.eac, r.billed, r.received, r.outstanding, r.delays]));
  const ws = window.XLSX.utils.aoa_to_sheet(rows), wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'Projects'); mobileSaveXLSX(wb, `Project_health_${today()}.xlsx`);
};
window._owPdf = () => {
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const y = getCompanyHeaderForPDF(doc); doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`Project health - ${nice(today())}`, 14, y + 6); doc.setFont(undefined, 'normal');
  const m = s => (N(s) < 0 ? '-' : '') + 'Rs ' + Math.abs(Math.round(N(s))).toLocaleString('en-IN');
  doc.autoTable({ startY: y + 10, head: [['Project', 'Manager', 'Health', 'Days late', 'Forecast finish', 'Budget', 'Forecast cost', 'Billed', 'Received', 'Delays']],
    body: projectRows().map(r => [r.name, r.manager, `${r.health ?? '-'} ${r.grade}`, r.slipDays ?? '-', r.forecastFinish || '-', r.budget ? m(r.budget) : '-', r.eac != null && r.budget ? m(r.eac) : '-', m(r.billed), m(r.received), r.delays]),
    theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [226, 232, 240], textColor: 20 }, showHead: 'everyPage' });
  mobileSavePDF(doc, `Project_health_${today()}.pdf`);
};

/* ── Approvals ──────────────────────────────────────────────────────────── */
function approvalsTab(G) {
  if (!G.length) return '<div class="sp-empty"><b>Nothing is waiting for a decision</b><p>Material requests, purchase approvals, PO amendments, budgets, labour bills, inspections, staff punches, leave, CAPAs and JSAs appear here.</p></div>';
  return G.map((g, gi) => `<section class="sp-card"><div class="sp-card-t"><b>${esc(g.label)}</b><button type="button" class="sp-btn sm" onclick="window._owOpenG(${gi})">Open</button></div>
    ${[...g.items].sort((a, b) => N(b.age) - N(a.age)).slice(0, 8).map(i => `<small class="ow-ap">${esc(i.text)}${i.age != null ? ` · <b class="${i.age > 3 ? 'iv-bad' : ''}">${i.age}d</b>` : ''}</small>`).join('')}${g.items.length > 8 ? `<small>+${g.items.length - 8} more</small>` : ''}</section>`).join('');
}
window._owOpenG = gi => {
  const g = O.approvalsQueue(state, today())[gi]; if (!g) return;
  const pid = g.items.find(i => i.projectId)?.projectId; if (pid && ['costCtrlView', 'inspectView', 'qsView', 'labourView'].includes(g.view)) state.currentProjectId = pid;
  if (g.view === 'labourView') { window.switchView('labourView'); window._openLabourSection?.('piecerate'); return; }
  if (g.view === 'procurementView') { window._prOpen ? window._prOpen(pid || '') : window.switchView('procurementView'); return; }
  if (g.view === 'qsView') window._qsTab?.(g.kind === 'jsa' ? 'jsa' : 'capa');
  window.switchView(g.view);
};

/* ── People ─────────────────────────────────────────────────────────────── */
function peopleTab(rows) {
  const m = _pMonth || today().slice(0, 7), from = m + '-01', to = m + '-31', d = today();
  const acts = arr('planActivities'), act = arr('planActuals');
  const hpdOf = a => N((state.projects || []).find(p => p.id === a.projectId)?.planHoursPerDay) || DEFAULT_HPD;
  const E = O.engineerStats({ users: (state.rbacUsers || []).filter(u => u && u.active !== false), acts, dprs: arr('dailyProgress'), capas: arr('capas'), actions: [],
    progressOf: a => { try { return planVsActual(a, act, d, hpdOf(a)).progress; } catch { return 0; } }, finishedOn: a => act.filter(x => x.activityId === a.id).map(x => x.date).sort().pop() || '', from, to, today: d }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const PM = O.pmStats(rows);
  let ST = []; try { ST = monthSummary({ staff: (state.staffMaster || []).filter(s => s.active !== false), punches: state.staffPunches || [], leaves: state.staffLeaves || [], month: m, S: state }); } catch {}
  const ms = O.lastMonths(today().slice(0, 7), 6).reverse();
  return `<div class="iv-bar"><label class="sp-f"><span>Month</span><select onchange="window._owPM(this.value)">${ms.map(x => `<option value="${x}"${x === m ? ' selected' : ''}>${monthName(x)}</option>`).join('')}</select></label></div>
    <h3 class="py-h3">Site engineers & supervisors</h3>
    ${E.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Name</th><th>Score</th><th>Tasks</th><th>Done on time</th><th>Late</th><th>DPRs</th><th>CAPAs</th></tr></thead><tbody>${E.map(r => `<tr><td data-l="Name"><b>${esc(r.name)}</b> <small>${esc(r.role)}</small></td><td data-l="Score"><span class="sp-badge ${r.score == null ? '' : r.score >= 80 ? 'ok' : r.score >= 60 ? 'warn' : 'bad'}">${r.score ?? '—'}</span></td><td data-l="Tasks">${r.done}/${r.tasks}</td><td data-l="Done on time">${r.onTimePct == null ? '—' : r.onTimePct + '%'}</td><td data-l="Late">${r.late}</td><td data-l="DPRs">${r.dprs}</td><td data-l="CAPAs">${r.capas}${r.capasLate ? ` (${r.capasLate} late)` : ''}</td></tr>`).join('')}</tbody></table></div><p class="sp-note">Score: tasks finished on time 50 · no late tasks or CAPAs 25 · daily reports 25.</p>` : '<p class="sp-note">No tasks with an engineer, daily reports or CAPAs in this month yet. Assign engineers in Planning to see scorecards.</p>'}
    <h3 class="py-h3">Project managers</h3>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Manager</th><th>Projects</th><th>Avg health</th><th>At risk</th><th>Collection</th><th>Days late</th></tr></thead><tbody>${PM.map(r => `<tr><td data-l="Manager"><b>${esc(r.name)}</b></td><td data-l="Projects">${r.projects}</td><td data-l="Avg health">${r.health ?? '—'}</td><td data-l="At risk">${r.atRisk}</td><td data-l="Collection">${r.collection == null ? '—' : r.collection + '%'}</td><td data-l="Days late">${r.slip}</td></tr>`).join('') || '<tr><td colspan="6">Set a manager on each project to compare them.</td></tr>'}</tbody></table></div>
    <h3 class="py-h3">Staff attendance · ${monthName(m)}</h3>
    ${ST.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Staff</th><th>Present</th><th>Late</th><th>Half day</th><th>Absent</th><th>Leave</th><th>Hours</th></tr></thead><tbody>${ST.map(r => `<tr><td data-l="Staff"><b>${esc(r.name)}</b></td><td data-l="Present">${r.present}</td><td data-l="Late">${r.late ? `<b class="iv-bad">${r.late}</b>` : 0}</td><td data-l="Half day">${r.half}</td><td data-l="Absent">${r.absent}</td><td data-l="Leave">${r.leave}</td><td data-l="Hours">${Math.round(N(r.hours))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="sp-note">No staff in Staff Attendance yet.</p>'}`;
}
window._owPM = m => { _pMonth = m; renderOwnerDesk(); };

/* ── Targets ────────────────────────────────────────────────────────────── */
function targetsTab() {
  const m = today().slice(0, 7), ms = O.lastMonths(m, 6), T = kpiTargets();
  const nextM = (() => { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm, 1)).toISOString().slice(0, 7); })();
  return `<h3 class="py-h3">Monthly sales targets</h3>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Month</th><th>Target</th><th>Billed</th><th>Achieved</th><th>Collected</th><th></th></tr></thead><tbody>
    ${[...ms, nextM].reverse().map(x => { const s = O.monthSales(state, x), t = tgt(x)?.sales; const p = t ? Math.round(s.billed / t * 100) : null;
      return `<tr><td data-l="Month">${monthName(x)}</td><td data-l="Target">${t ? short(t) : '—'}</td><td data-l="Billed">${short(s.billed)}</td><td data-l="Achieved">${p == null ? '—' : `<span class="sp-badge ${p >= 100 ? 'ok' : p >= 80 ? 'warn' : 'bad'}">${p}%</span>`}</td><td data-l="Collected">${short(s.collected)}</td><td data-l=""><button type="button" class="sp-btn sm ghost" onclick="window._owTarget('${x}')">Set</button></td></tr>`; }).join('')}
    </tbody></table></div>
    <h3 class="py-h3">KPI targets & trends</h3>
    ${O.KPI_CATALOG.map(k => { const tr = O.kpiTrend(state, k.id, m, 6), vals = tr.map(x => x.value).filter(x => x != null), max = Math.max(1, ...vals.map(Math.abs)); const l = O.kpiLight(tr.at(-1).value, T[k.id], k.better);
      return `<div class="sp-card"><div class="sp-card-t"><b>${esc(k.label)}</b><span class="sp-badge ${l}">${fmtK(k, tr.at(-1).value)}</span></div>
        <div class="ow-spark">${tr.map(x => `<span title="${monthName(x.month)}: ${fmtK(k, x.value)}"><i style="height:${x.value == null ? 0 : Math.max(4, Math.abs(x.value) / max * 100)}%"></i><small>${monthName(x.month).slice(0, 3)}</small></span>`).join('')}</div>
        <div class="iv-inline"><label class="sp-f"><span>Target (${k.better === 'up' ? 'at least' : 'at most'}${k.unit ? ', ' + k.unit : ''})</span><input type="number" step="any" inputmode="decimal" value="${esc(T[k.id] ?? '')}" onchange="window._owKpiT('${k.id}', this.value)"></label></div></div>`; }).join('')}`;
}
window._owTarget = m => {
  modal(`Sales target · ${monthName(m)}`, `<div class="sp-form"><label class="sp-f"><span>Revenue to bill this month</span><input id="owTs" type="number" min="0" inputmode="decimal" value="${esc(tgt(m)?.sales ?? '')}"></label><p class="sp-note">Counts sale invoices, RA tax invoices and RA abstracts not yet invoiced.</p></div>`, 'Save', () => {
    const x = N(v('owTs')); if (!(x > 0)) return showToast('Enter the target amount', 'warning');
    setTarget(m, { sales: x }); closeFormModal(); renderOwnerDesk(); showToast('Target saved', 'success');
  });
};
window._owKpiT = (id, val) => { const t = { ...kpiTargets() }; if (val === '') delete t[id]; else t[id] = N(val); setTarget('kpi', { targets: t }); renderOwnerDesk(); };

/* ── Customize ──────────────────────────────────────────────────────────── */
function customTab() {
  const P = prefs(), name = id => O.WIDGETS.find(w => w[0] === id)?.[1] || id;
  return `<p class="sp-note">Choose the cards on your Overview and their order. Saved for you on every device.</p>
    ${P.order.map((id, i) => `<div class="iv-row ow-wr"><label class="pk-chk"><input type="checkbox"${P.hidden.includes(id) ? '' : ' checked'} onchange="window._owShow('${id}', this.checked)"> <span>${esc(name(id))}</span></label><span><button type="button" class="sp-btn sm ghost" aria-label="Move up" onclick="window._owMove('${id}',-1)"${i ? '' : ' disabled'}>▲</button><button type="button" class="sp-btn sm ghost" aria-label="Move down" onclick="window._owMove('${id}',1)"${i < P.order.length - 1 ? '' : ' disabled'}>▼</button></span></div>`).join('')}
    <h3 class="py-h3">KPIs on the Overview</h3>
    <div class="pk-chks">${O.KPI_CATALOG.map(k => `<label class="pk-chk"><input type="checkbox"${P.kpis.includes(k.id) ? ' checked' : ''} onchange="window._owKpi('${k.id}', this.checked)"> <span>${esc(k.label)}</span></label>`).join('')}</div>`;
}
window._owShow = (id, on) => { const P = prefs(); P.hidden = on ? P.hidden.filter(x => x !== id) : [...P.hidden, id]; savePrefs(P); };
window._owMove = (id, d) => savePrefs(O.moveWidget(prefs(), id, d));
window._owKpi = (id, on) => { const P = prefs(); P.kpis = on ? [...new Set([...P.kpis, id])] : P.kpis.filter(x => x !== id); if (!P.kpis.length) return showToast('Keep at least one KPI', 'warning'); savePrefs(P); };
