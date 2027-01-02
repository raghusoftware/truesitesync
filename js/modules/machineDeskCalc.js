/**
 * machineDeskCalc.js — Maintenance & Fleet rules (no DOM, unit-tested).
 *
 * Service plans fall due by meter (hours or km since the last service) and/or by days.
 * Allocation records say which project a machine and an operator are on, and when.
 * Hire-out bills charge a client for our machine by hour, day or month.
 * Trips make the vehicle logbook. Cost per hour adds fuel, maintenance, rent,
 * operator wages and depreciation over a period and divides by hours (or km) run.
 */

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = n => Math.round(n * 100) / 100;
const dayMs = 86400000;
const toDate = s => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / dayMs);
export const addDays = (d, n) => { const x = toDate(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export const PLAN_TEMPLATES = [
  { task: 'Engine oil & filter change', every: 250, everyDays: 90, checklist: ['Drain and refill engine oil', 'Replace oil filter', 'Check for leaks'] },
  { task: 'Fuel & air filter', every: 500, everyDays: 180, checklist: ['Replace fuel filter', 'Clean / replace air filter', 'Drain water separator'] },
  { task: 'Hydraulic service', every: 1000, everyDays: 365, checklist: ['Replace hydraulic filter', 'Check hoses and cylinders', 'Top up hydraulic oil'] },
  { task: 'Daily walk-round', every: 0, everyDays: 1, checklist: ['Engine oil level', 'Coolant level', 'Tyres / tracks', 'Lights and horn', 'Greasing', 'Leaks'] },
  { task: 'Vehicle service', every: 10000, everyDays: 180, checklist: ['Engine oil and filter', 'Brakes', 'Tyre rotation and pressure', 'Battery', 'Wipers and lights'] },
];

export const unitOf = eq => (eq && eq.unit === 'KM') ? 'km' : 'hrs';

/**
 * When is a plan due? Meter-based (every N hrs / km since last service) and/or every N days.
 * status: 'overdue' | 'soon' | 'ok'
 */
export function serviceDue(plan, eq, today) {
  const meter = N(eq?.currentHMR);
  const lastMeter = plan.lastMeter != null && plan.lastMeter !== '' ? N(plan.lastMeter) : N(eq?.openingHMR);
  const lastDate = plan.lastDate || String(plan.createdAt || today).slice(0, 10);
  const every = N(plan.every), everyDays = N(plan.everyDays);
  const dueMeter = every > 0 ? lastMeter + every : null;
  const left = dueMeter != null ? r2(dueMeter - meter) : null;
  const dueDate = everyDays > 0 ? addDays(lastDate, everyDays) : null;
  const daysLeft = dueDate ? daysBetween(today, dueDate) : null;
  const soonMeter = every > 0 ? Math.max(every * 0.1, 1) : 0;
  let status = 'ok';
  if ((left != null && left <= 0) || (daysLeft != null && daysLeft < 0)) status = 'overdue';
  else if ((left != null && left <= soonMeter) || (daysLeft != null && daysLeft <= Math.min(7, Math.max(0, everyDays - 1)))) status = 'soon';
  return { dueMeter, left, dueDate, daysLeft, status, unit: unitOf(eq) };
}

/** Every active plan with its due state, worst first. */
export function dueList(plans = [], machines = [], today) {
  const byId = Object.fromEntries(machines.map(m => [m.id, m]));
  const rank = { overdue: 0, soon: 1, ok: 2 };
  return plans.filter(p => p.active !== false && !p.deleted && byId[p.assetId])
    .map(p => ({ plan: p, eq: byId[p.assetId], ...serviceDue(p, byId[p.assetId], today) }))
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.left ?? 1e9) - (b.left ?? 1e9) || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}

/** Record a service against a plan: resets the plan's last meter and date. */
export function applyService(plan, { date, meter }) {
  plan.lastDate = date; plan.lastMeter = N(meter);
  return plan;
}

/* ── Allocation (machine → project, operator → machine) ─────────────────── */
const overlaps = (a, b) => (a.from || '0000') <= (b.to || '9999') && (b.from || '0000') <= (a.to || '9999');

/** The allocation in force for a machine on a date. */
export function allocOn(allocs = [], assetId, date) {
  return allocs.filter(a => a.assetId === assetId && !a.deleted && (a.from || '0000') <= date && (!a.to || a.to >= date))
    .sort((a, b) => (a.from < b.from ? 1 : -1))[0] || null;
}

/** Same operator on two machines, or a machine on two projects, at the same time. */
export function clashes(allocs = []) {
  const list = allocs.filter(a => !a.deleted);
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (!overlaps(a, b)) continue;
    if (a.assetId === b.assetId && a.projectId !== b.projectId) out.push({ kind: 'machine', a, b });
    if (a.operatorId && a.operatorId === b.operatorId && a.assetId !== b.assetId) out.push({ kind: 'operator', a, b });
  }
  return out;
}

/** Close the open allocation of a machine the day before a new one starts. */
export function closeOpen(allocs = [], assetId, from) {
  allocs.filter(a => a.assetId === assetId && !a.deleted && !a.to && (a.from || '0000') < from).forEach(a => { a.to = addDays(from, -1); });
}

/* ── Hire out (our machine to a client) ─────────────────────────────────── */
const runbooks = (logs, assetId, from, to) => logs.filter(l => l.assetId === assetId && l.type === 'Runbook' && l.date >= from && l.date <= to);

/**
 * Bill for a hire period.
 * hire: { basis:'hourly'|'daily'|'monthly', rate, minHours (per working day), gstPct, from, to }
 */
export function hireBill(hire, logs = [], from, to) {
  const s = from < hire.from ? hire.from : from;
  const e = hire.to && hire.to < to ? hire.to : to;
  if (e < s) return { from: s, to: e, hours: 0, km: 0, days: 0, billHours: 0, qty: 0, unit: '', amount: 0, gst: 0, total: 0 };
  const L = runbooks(logs, hire.assetId, s, e);
  const byDay = {};
  L.forEach(l => { byDay[l.date] = (byDay[l.date] || 0) + N(l.hours); });
  const days = Object.keys(byDay).length;
  const hours = r2(L.reduce((t, l) => t + N(l.hours), 0));
  const km = r2(L.reduce((t, l) => t + N(l.km), 0));
  const minH = N(hire.minHours);
  const billHours = r2(Object.values(byDay).reduce((t, h) => t + Math.max(h, minH), 0));
  let qty, unit;
  if (hire.basis === 'daily') { qty = days; unit = 'days'; }
  else if (hire.basis === 'monthly') { qty = r2((daysBetween(s, e) + 1) / 30); unit = 'months'; }
  else { qty = billHours; unit = 'hrs'; }
  const amount = Math.round(qty * N(hire.rate));
  const gst = Math.round(amount * N(hire.gstPct) / 100);
  return { from: s, to: e, hours, km, days, billHours, qty, unit, amount, gst, total: amount + gst };
}

export function hireSummary(hire) {
  const bills = (hire.bills || []).filter(b => !b.deleted);
  const billed = bills.reduce((t, b) => t + N(b.total), 0);
  const received = bills.reduce((t, b) => t + N(b.received), 0);
  return { billed, received, due: r2(billed - received), billedTo: bills.map(b => b.to).sort().slice(-1)[0] || '' };
}

/* ── Vehicle logbook ────────────────────────────────────────────────────── */
export function tripKm(t) { return t && t.endKm != null && t.endKm !== '' ? r2(N(t.endKm) - N(t.startKm)) : null; }
export function checkTripEnd(t, endKm) {
  if (endKm === '' || endKm == null || !Number.isFinite(parseFloat(endKm))) return 'Enter the closing odometer reading';
  if (N(endKm) < N(t.startKm)) return `Closing reading can't be less than the opening ${N(t.startKm)}`;
  if (N(endKm) - N(t.startKm) > 2000) return 'That is more than 2,000 km in one trip — check the reading';
  return '';
}
export function logbook(trips = [], assetId, from, to) {
  const T = trips.filter(t => t.assetId === assetId && !t.deleted && t.date >= from && t.date <= to).sort((a, b) => (a.date + (a.startAt || '') < b.date + (b.startAt || '') ? -1 : 1));
  const km = r2(T.reduce((s, t) => s + (tripKm(t) || 0), 0));
  const fuel = r2(T.reduce((s, t) => s + N(t.fuelL), 0));
  return { trips: T, count: T.length, km, fuel, kmpl: fuel ? r2(km / fuel) : null };
}

/* ── Cost per operating hour ────────────────────────────────────────────── */
/** Average price per litre from tank receipts and pump fills. */
export function fuelRate(fuelTxns = []) {
  let q = 0, a = 0;
  fuelTxns.forEach(t => { if ((t.type === 'RECEIPT' || t.type === 'PUMP') && N(t.quantity) > 0 && N(t.amount) > 0) { q += N(t.quantity); a += N(t.amount); } });
  return q ? r2(a / q) : 0;
}

/**
 * Cost of running one machine over [from, to].
 * costs: { purchase, lifeYears, salvage } for depreciation of owned machines.
 */
export function machineCost({ eq, logs = [], master = [], fuelTxns = [], from, to }) {
  const L = logs.filter(l => l.assetId === eq.id && l.date >= from && l.date <= to);
  const R = L.filter(l => l.type === 'Runbook');
  const hours = r2(R.reduce((s, l) => s + N(l.hours), 0));
  const km = r2(R.reduce((s, l) => s + N(l.km), 0));
  const rate = fuelRate(fuelTxns);
  const fuelL = r2(L.filter(l => l.type === 'Fuel').reduce((s, l) => s + N(l.litres), 0));
  const fuel = Math.round(L.filter(l => l.type === 'Fuel').reduce((s, l) => s + (N(l.amount) > 0 ? N(l.amount) : N(l.litres) * rate), 0));
  const maint = Math.round(L.filter(l => l.type === 'Maintenance' || l.type === 'Repair').reduce((s, l) => s + N(l.amount), 0));
  const wk = Object.fromEntries(master.map(w => [w.id, w]));
  const opDays = {};
  R.forEach(l => { if (l.operatorId) opDays[l.operatorId + '|' + l.date] = l.operatorId; });
  const operator = Math.round(Object.values(opDays).reduce((s, id) => s + N(wk[id]?.dayRate || N(wk[id]?.monthlySalary) / 30), 0));
  const days = daysBetween(from, to) + 1;
  let rent = 0;
  if (eq.ownership === 'RENTED') {
    if (eq.rentBasis === 'hourly') rent = hours * N(eq.rentRate);
    else if (eq.rentBasis === 'daily') rent = new Set(R.map(l => l.date)).size * N(eq.rentRate);
    else rent = N(eq.rentRate) * days / 30;
  }
  rent = Math.round(rent);
  let dep = 0;
  if (eq.ownership !== 'RENTED' && N(eq.purchaseCost) > 0 && N(eq.lifeYears) > 0) dep = Math.round((N(eq.purchaseCost) - N(eq.salvage)) / (N(eq.lifeYears) * 365) * days);
  const total = fuel + maint + operator + rent + dep;
  const per = eq.unit === 'KM' ? km : hours;
  return { assetId: eq.id, name: eq.name, unit: unitOf(eq), hours, km, fuelL, fuel, maint, operator, rent, dep, total, perUnit: per ? r2(total / per) : null, lph: hours ? r2(fuelL / hours) : null, fuelRate: rate };
}
