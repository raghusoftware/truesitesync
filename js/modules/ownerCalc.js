/**
 * ownerCalc.js — pure rules for the Owner Cockpit (ownerDesk.js). No DOM; tested in
 * tests/ownerCalc.test.js.
 *
 *   projectHealth(parts)        0–100 score from schedule, cost, cash, quality & safety, issues
 *   projectAlerts(rows, opts)   delay and budget-overrun alerts with stable keys (notify once)
 *   approvalsQueue(S, today)    everything waiting for a decision, by module
 *   engineerStats / pmStats     people performance from tasks, DPRs, CAPAs, actions, projects
 *   monthSales / targetStatus   monthly sales vs target with run-rate projection
 *   KPI_CATALOG / kpiValue      KPIs the owner can pick, with month trend and traffic light
 *   WIDGETS / normalizePrefs    dashboard cards the owner can show, hide and reorder
 */
const N = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r1 = v => Math.round(N(v) * 10) / 10;
const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const d10 = s => String(s || '').slice(0, 10);
const m7 = s => String(s || '').slice(0, 7);
const live = x => x && !x.deleted && !/cancel|void|draft/i.test(String(x.status || ''));

/* ── Project health ─────────────────────────────────────────────────────── */
export const HEALTH_WEIGHTS = { schedule: 30, cost: 25, cash: 20, qs: 15, issues: 10 };
/**
 * parts: { slipDays (null = no plan), budget, eac (null = no budget), billed, received, spent,
 *          openCapaOverdue, failedTests, incidents30, expiredPermits, openDelays, delayDays }
 */
export function projectHealth(p = {}) {
  const c = {};
  c.schedule = p.slipDays == null ? null : clamp(100 - Math.max(0, N(p.slipDays)) * 5);
  c.cost = !(N(p.budget) > 0) || p.eac == null ? null : clamp(100 - Math.max(0, (N(p.eac) - N(p.budget)) / N(p.budget) * 100) * 5);
  if (N(p.billed) > 0) {
    let s = clamp(N(p.received) / N(p.billed) * 100);
    if (N(p.spent) > N(p.received) * 1.2 && N(p.spent) > 0) s = clamp(s - 20);
    c.cash = Math.round(s);
  } else c.cash = null;
  c.qs = clamp(100 - N(p.openCapaOverdue) * 10 - N(p.failedTests) * 15 - N(p.incidents30) * 25 - N(p.expiredPermits) * 20);
  c.issues = clamp(100 - N(p.openDelays) * 10 - N(p.delayDays) * 2);
  let w = 0, s = 0;
  Object.entries(HEALTH_WEIGHTS).forEach(([k, wt]) => { if (c[k] != null) { w += wt; s += c[k] * wt; } });
  const score = w ? Math.round(s / w) : null;
  const weakest = Object.entries(c).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0];
  return { score, grade: score == null ? '—' : score >= 80 ? 'Healthy' : score >= 60 ? 'Watch' : 'At risk', parts: c, weakest: weakest && weakest[1] < 80 ? weakest[0] : '' };
}
export const PART_LABEL = { schedule: 'Schedule', cost: 'Cost', cash: 'Collections', qs: 'Quality & safety', issues: 'Delays & issues' };

/* ── Alerts ─────────────────────────────────────────────────────────────── */
/**
 * rows: [{ id, name, slipDays, forecastFinish, plannedFinish, lateLocations:[{name, forecast, finish}],
 *          costAlerts:[{code, name, status, variance}], budget, eac }]
 * Keys change only when the situation changes, so a phone notification is sent once per change.
 */
export function projectAlerts(rows, { slipThreshold = 3 } = {}) {
  const out = [];
  (rows || []).forEach(r => {
    if (N(r.slipDays) >= slipThreshold) out.push({ key: `delay|${r.id}|${r.forecastFinish}`, kind: 'delay', projectId: r.id, severity: N(r.slipDays) >= 15 ? 'high' : 'medium', title: `${r.name}: ${r.slipDays} days behind`, body: `Forecast finish ${r.forecastFinish} against planned ${r.plannedFinish}` });
    (r.lateLocations || []).forEach(l => out.push({ key: `loc|${r.id}|${l.name}|${l.forecast}`, kind: 'delay', projectId: r.id, severity: 'medium', title: `${r.name} · ${l.name} will finish late`, body: `Forecast ${l.forecast}, due ${l.finish}` }));
    if (N(r.budget) > 0 && N(r.eac) > N(r.budget)) {
      const pct = Math.round((N(r.eac) - N(r.budget)) / N(r.budget) * 100);
      out.push({ key: `budget|${r.id}|${Math.floor(pct / 5)}`, kind: 'budget', projectId: r.id, severity: pct >= 10 ? 'high' : 'medium', title: `${r.name}: forecast cost ${pct}% over budget`, body: `Estimate at completion above the approved budget` });
    }
    (r.costAlerts || []).forEach(a => out.push({ key: `code|${r.id}|${a.code}|${a.status}`, kind: 'budget', projectId: r.id, severity: 'medium', title: `${r.name} · ${a.name} ${a.status === 'unbudgeted' ? 'has no budget' : 'is over budget'}`, body: a.variance ? `Variance ${a.variance}` : '' }));
  });
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/* ── Approvals waiting ──────────────────────────────────────────────────── */
/** One list of everything waiting for a decision. Each group: { kind, label, view, items:[{id, projectId, text, date}] } */
export function approvalsQueue(S, today = '') {
  const G = [];
  const add = (kind, label, view, items) => { if (items.length) G.push({ kind, label, view, items }); };
  const pn = id => (S.projects || []).find(p => p.id === id)?.name || '';
  add('mr', 'Material requests to process', 'procurementView', (S.materialRequests || []).filter(m => !m.deleted && m.status === 'submitted').map(m => ({ id: m.id, projectId: m.projectId, text: `${m.mrNo || 'MR'} · ${pn(m.projectId)} · ${m.requestedBy || ''}`, date: m.date })));
  add('rfq', 'Purchases to approve', 'procurementView', (S.rfqs || []).filter(r => !r.deleted && r.status === 'pending_approval').map(r => ({ id: r.id, projectId: r.projectId, text: `${r.rfqNo || 'RFQ'} · ${pn(r.projectId)}`, date: r.date })));
  add('poAmend', 'PO amendments to approve', 'purchaseOrderView', (S.purchaseOrders || []).filter(p => !p.deleted && p.pendingAmendment).map(p => ({ id: p.id, projectId: p.projectId, text: `${p.poNo || p.poNumber || 'PO'} · ${p.pendingAmendment.reason || ''}`, date: d10(p.pendingAmendment.at) })));
  add('budget', 'Budgets to approve', 'costCtrlView', (S.projectBudgets || []).filter(b => b.status === 'submitted').map(b => ({ id: b.id, projectId: b.projectId, text: `${pn(b.projectId)} · version ${b.version}`, date: d10(b.submittedAt) })));
  add('labourBill', 'Labour bills to certify', 'labourView', (S.labourBills || []).filter(b => !b.deleted && b.status === 'draft').map(b => ({ id: b.id, projectId: b.projectId, text: `${b.billNo || 'Bill'} · ${pn(b.projectId)}`, date: b.date })));
  add('inspection', 'Inspections requested', 'inspectView', (S.inspections || []).filter(i => !i.deleted && i.status === 'Requested').map(i => ({ id: i.id, projectId: i.projectId, text: `${i.inspNo || i.no || 'Inspection'} · ${i.title || i.activity || ''}`, date: d10(i.date || i.requestedAt) })));
  add('punch', 'Staff punches to approve', 'staffAttView', (S.staffPunches || []).filter(p => p.approval === 'pending').map(p => ({ id: p.id, projectId: p.siteId, text: `${(S.rbacUsers || []).find(u => u.id === p.staffId)?.name || p.staffName || ''} · ${p.date} · ${p.kind === 'correction' ? 'correction' : (p.type || '')}`, date: p.date })));
  add('leave', 'Leave requests', 'payrollView', (S.labourLeaves || []).filter(l => !l.deleted && l.status === 'Pending').map(l => ({ id: l.id, projectId: '', text: `${(S.labourMaster || []).find(w => w.id === l.labourId)?.name || ''} · ${l.from}${l.to && l.to !== l.from ? ' → ' + l.to : ''}`, date: l.from })));
  add('capa', 'CAPAs to verify', 'qsView', (S.capas || []).filter(c => c.status === 'Action done').map(c => ({ id: c.id, projectId: c.projectId, text: `${c.capaNo} · ${c.issue || ''}`, date: c.actionOn })));
  add('jsa', 'JSAs to approve', 'qsView', (S.jsas || []).filter(j => j.status === 'Draft').map(j => ({ id: j.id, projectId: j.projectId, text: `${j.jsaNo} · ${j.activity || ''}`, date: j.date })));
  G.forEach(g => g.items.forEach(i => { i.age = today && i.date ? Math.max(0, Math.round((Date.parse(today) - Date.parse(d10(i.date))) / 864e5)) : null; }));
  return G;
}
export const approvalsCount = G => G.reduce((s, g) => s + g.items.length, 0);

/** RFQs still out with suppliers and POs still open — the buying pipeline. */
export function buyingPipeline(S, today = '') {
  const rfqs = (S.rfqs || []).filter(r => !r.deleted && r.status === 'sent');
  const pos = (S.purchaseOrders || []).filter(p => !p.deleted && !p.isDraft && ['issued', 'acknowledged'].includes(p.stage || 'issued') && !/closed|cancel|received/i.test(String(p.status || '')));
  const lateRfq = rfqs.filter(r => r.dueDate && today && r.dueDate < today).length;
  const latePo = pos.filter(p => (p.deliveryDate || p.expectedDate) && today && (p.deliveryDate || p.expectedDate) < today).length;
  const value = pos.reduce((s, p) => s + N(p.totalAmount ?? p.grandTotal ?? p.total), 0);
  return { rfqs: rfqs.length, lateRfq, pos: pos.length, latePo, poValue: Math.round(value) };
}

/* ── People performance ─────────────────────────────────────────────────── */
/**
 * Engineer / supervisor: scheduled tasks they own (planActivities.schedule.engineerId), done and on time,
 * DPRs they wrote, CAPAs and site actions they own (overdue).
 * acts: planActivities; progressOf(a) → % complete; finishedOn(a) → last actual date.
 */
export function engineerStats({ users = [], acts = [], dprs = [], capas = [], actions = [], progressOf = () => 0, finishedOn = () => '', from = '', to = '9999', today = '' }) {
  return users.map(u => {
    const nm = u.name || u.email || '';
    const mine = acts.filter(a => a.schedule?.engineerId === u.id && d10(a.schedule.start) <= to && d10(a.schedule.finish) >= from);
    const done = mine.filter(a => progressOf(a) >= 100);
    const onTime = done.filter(a => !finishedOn(a) || d10(finishedOn(a)) <= d10(a.schedule.finish));
    const late = mine.filter(a => progressOf(a) < 100 && today && d10(a.schedule.finish) < today);
    const dpr = dprs.filter(d => (d.createdById === u.id || (nm && d.createdBy === nm)) && d10(d.date) >= from && d10(d.date) <= to).length;
    const cOwn = capas.filter(c => c.owner === nm), cLate = cOwn.filter(c => !['Closed', 'Verified'].includes(c.status) && c.dueOn && today && c.dueOn < today);
    const aOwn = actions.filter(a => a.ownerId === u.id || (nm && (a.owner === nm || a.assignee === nm))), aLate = aOwn.filter(a => !['Done', 'Closed'].includes(a.status) && a.dueOn && today && a.dueOn < today);
    const onTimePct = done.length ? Math.round(onTime.length / done.length * 100) : null;
    // score: on-time delivery 50, no late work 25, reporting 25
    const parts = [];
    if (onTimePct != null) parts.push([onTimePct, 50]);
    if (mine.length || cOwn.length || aOwn.length) parts.push([clamp(100 - (late.length + cLate.length + aLate.length) * 15), 25]);
    if (dpr || mine.length) parts.push([clamp(dpr * 10), 25]);
    const w = parts.reduce((s, x) => s + x[1], 0);
    return { id: u.id, name: nm, role: u.role || '', tasks: mine.length, done: done.length, onTimePct, late: late.length, dprs: dpr, capas: cOwn.length, capasLate: cLate.length, actions: aOwn.length, actionsLate: aLate.length, score: w ? Math.round(parts.reduce((s, x) => s + x[0] * x[1], 0) / w) : null };
  }).filter(r => r.tasks || r.dprs || r.capas || r.actions);
}
/** Project managers (project.manager) with their projects' health and money. */
export function pmStats(rows) {
  const m = {};
  (rows || []).forEach(r => {
    const k = String(r.manager || '').trim() || '(no manager)';
    const x = m[k] || (m[k] = { name: k, projects: 0, health: [], billed: 0, received: 0, slip: 0, atRisk: 0 });
    x.projects++; if (r.health != null) x.health.push(r.health); x.billed += N(r.billed); x.received += N(r.received); x.slip += Math.max(0, N(r.slipDays)); if (r.health != null && r.health < 60) x.atRisk++;
  });
  return Object.values(m).map(x => ({ ...x, health: x.health.length ? Math.round(x.health.reduce((s, v) => s + v, 0) / x.health.length) : null, collection: x.billed ? Math.round(x.received / x.billed * 100) : null })).sort((a, b) => (b.health ?? -1) - (a.health ?? -1));
}

/* ── Sales targets ──────────────────────────────────────────────────────── */
/** Revenue billed in a month (sale invoices + RA tax invoices + un-invoiced abstracts) and cash collected. */
export function monthSales(S, month) {
  let billed = 0;
  (S.saleInvoices || []).filter(i => live(i) && m7(i.date) === month).forEach(i => { billed += N(i.grandTotal ?? i.total); });
  (S.invoices || []).filter(i => live(i) && m7(i.date) === month).forEach(i => { billed += N(i.taxAmount ?? i.totalAmount); });
  (S.abstracts || []).filter(a => live(a) && a.status !== 'invoiced' && m7(a.date) === month).forEach(a => { billed += N(a.totalAmount); });
  const collected = (S.paymentsIn || []).filter(p => !p.deleted && m7(p.date) === month).reduce((s, p) => s + N(p.amount), 0);
  const orders = (S.estimates || []).filter(e => !e.deleted && e.status === 'approved' && m7(e.approvedOn || e.date) === month).reduce((s, e) => s + N(e.total), 0);
  return { billed: Math.round(billed), collected: Math.round(collected), orders: Math.round(orders) };
}
/** Progress against a target, with run-rate projection to month end. */
export function targetStatus(target, actual, { day, daysInMonth }) {
  const t = N(target), a = N(actual);
  if (!(t > 0)) return { pct: null, projected: null, status: 'none' };
  const projected = day > 0 ? Math.round(a / day * daysInMonth) : a;
  const pct = Math.round(a / t * 100), expected = day / daysInMonth * 100;
  return { pct, projected, gap: Math.max(0, Math.round(t - a)), status: pct >= 100 ? 'done' : pct >= expected * 0.9 ? 'on' : pct >= expected * 0.7 ? 'behind' : 'off' };
}
export const lastMonths = (month, n = 6) => {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)); return d.toISOString().slice(0, 7); });
};

/* ── KPIs ───────────────────────────────────────────────────────────────── */
/** better: 'up' (higher is good) or 'down'. Each compute gets (S, month). */
export const KPI_CATALOG = [
  { id: 'revenue', label: 'Revenue billed', unit: '₹', better: 'up', calc: (S, m) => monthSales(S, m).billed },
  { id: 'collections', label: 'Collections', unit: '₹', better: 'up', calc: (S, m) => monthSales(S, m).collected },
  { id: 'orders', label: 'New orders won', unit: '₹', better: 'up', calc: (S, m) => monthSales(S, m).orders },
  { id: 'spend', label: 'Spend (bills, labour, expenses)', unit: '₹', better: 'down', calc: (S, m) => Math.round(['vendorMaterials', 'labourPayments', 'expenses'].reduce((s, k) => s + (S[k] || []).filter(x => !x.deleted && m7(x.date || x.billDate) === m).reduce((t, x) => t + N(x.totalAmount ?? x.amount), 0), 0)) },
  { id: 'margin', label: 'Gross margin', unit: '%', better: 'up', calc: (S, m) => { const r = monthSales(S, m).billed, sp = KPI_CATALOG.find(k => k.id === 'spend').calc(S, m); return r > 0 ? r1((r - sp) / r * 100) : null; } },
  { id: 'collectionRate', label: 'Collection rate', unit: '%', better: 'up', calc: (S, m) => { const s = monthSales(S, m); return s.billed > 0 ? Math.round(s.collected / s.billed * 100) : null; } },
  { id: 'incidents', label: 'Safety incidents', unit: '', better: 'down', calc: (S, m) => (S.incidents || []).filter(i => m7(i.date) === m).length },
  { id: 'testFail', label: 'Failed tests', unit: '%', better: 'down', calc: (S, m) => { const L = (S.labTests || []).filter(t => m7(t.sampleDate) === m && (t.params || []).length); if (!L.length) return null; const f = L.filter(t => (t.params || []).some(p => p.value !== '' && p.value != null && ((p.min != null && p.min !== '' && N(p.value) < N(p.min)) || (p.max != null && p.max !== '' && N(p.value) > N(p.max))))).length; return Math.round(f / L.length * 100); } },
  { id: 'ppe', label: 'PPE compliance', unit: '%', better: 'up', calc: (S, m) => { let ok = 0, all = 0; (S.ppeInspections || []).filter(i => m7(i.date) === m).forEach(i => (i.rows || []).forEach(r => Object.values(r.items || {}).forEach(v => { if (v === 'Y' || v === 'N') { all++; if (v === 'Y') ok++; } }))); return all ? Math.round(ok / all * 100) : null; } },
  { id: 'openDelays', label: 'Delays raised', unit: '', better: 'down', calc: (S, m) => (S.delayItems || []).filter(d => !d.deleted && m7(d.date) === m).length },
  { id: 'labourDays', label: 'Labour man-days', unit: '', better: 'up', calc: (S, m) => (S.attendanceLogs || []).filter(a => m7(a.date) === m).reduce((s, a) => s + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0) },
];
export const DEFAULT_KPIS = ['revenue', 'collections', 'margin', 'incidents'];
export function kpiValue(S, id, month) { const k = KPI_CATALOG.find(x => x.id === id); if (!k) return null; try { const v = k.calc(S, month); return v == null ? null : v; } catch { return null; } }
/** Traffic light: green meets target, amber within 10 %, red otherwise. No target → trend only. */
export function kpiLight(value, target, better) {
  if (value == null || target == null || target === '') return '';
  const t = N(target), v = N(value);
  if (better === 'down') return v <= t ? 'ok' : v <= t * 1.1 || v - t <= 1 ? 'warn' : 'bad';
  return v >= t ? 'ok' : v >= t * 0.9 ? 'warn' : 'bad';
}
export function kpiTrend(S, id, month, n = 6) { return lastMonths(month, n).map(m => ({ month: m, value: kpiValue(S, id, m) })); }

/* ── Widgets ────────────────────────────────────────────────────────────── */
export const WIDGETS = [
  ['cash', 'Cash position'], ['alerts', 'Alerts'], ['approvals', 'Waiting for you'], ['health', 'Project health'],
  ['sales', 'Sales target'], ['kpis', 'KPIs'], ['forecast', 'Next 30 days cash'], ['buying', 'RFQs & POs'], ['trend', 'Revenue & spend trend'],
];
/** Keep the owner's order, drop unknown ids, append new widgets at the end. */
export function normalizePrefs(p = {}) {
  const ids = WIDGETS.map(w => w[0]);
  const order = [...new Set([...(p.order || []).filter(x => ids.includes(x)), ...ids])];
  return { order, hidden: (p.hidden || []).filter(x => ids.includes(x)), kpis: (p.kpis && p.kpis.length ? p.kpis : DEFAULT_KPIS).filter(x => KPI_CATALOG.some(k => k.id === x)) };
}
export function moveWidget(prefs, id, dir) {
  const p = normalizePrefs(prefs), i = p.order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= p.order.length) return p;
  [p.order[i], p.order[j]] = [p.order[j], p.order[i]];
  return p;
}
