/**
 * payrollCalc.js — Payroll & HR rules (no DOM, unit-tested).
 *
 * A payroll run takes one month of attendance for every worker and works out
 * earnings, statutory deductions (PF / ESI / PT), advance recovery and net pay.
 * Approving the run posts the month's salary to each worker's ledger
 * (labourSalaries) and locks that month's attendance for them.
 *
 * Ledger rule (keeps the party ledger right):
 *   salary row amount = gross − PF − ESI − PT   (what the company owes the worker)
 *   advances and deductions are already their own ledger lines, so
 *   cash to hand over (net) = amount − other deductions − advance recovered.
 */

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r0 = n => Math.round(n);
const r2 = n => Math.round(n * 100) / 100;

/** Approved (or paid) runs count; drafts and runs waiting for approval do not. */
export const isFinal = r => r && (r.status === 'approved' || r.status === 'paid');

export const SKILLS = ['Unskilled', 'Semi-skilled', 'Skilled', 'Highly skilled'];
export const WAGE_TYPES = { DAILY_WAGE: 'Daily wage', MONTHLY: 'Monthly salary', PIECE_RATE: 'Piece rate' };
export const LEAVE_TYPES = { CL: 'Casual leave', SL: 'Sick leave', EL: 'Earned leave', LWP: 'Leave without pay' };
export const PAID_LEAVE = new Set(['CL', 'SL', 'EL']);

export const DEFAULT_HR = {
  hoursPerDay: 8, otMult: 1.5,
  pfRate: 12, pfCeiling: 15000, erPfRate: 12,
  esiEe: 0.75, esiEr: 3.25, esiCeiling: 21000,
  ptOn: false, ptSlabs: [{ upto: 11999, amt: 0 }, { upto: 0, amt: 200 }], // upto 0 = and above
  sundayPaid: true,              // monthly staff: Sundays not marked absent are paid
  nightAllowance: 0,             // ₹ per night shift
  minWages: { 'Unskilled': 0, 'Semi-skilled': 0, 'Skilled': 0, 'Highly skilled': 0 }, // ₹/day
  leave: { CL: 7, SL: 7, elEvery: 20 }, // EL: 1 day for every N days worked in the year
  shifts: [
    { id: 'G', name: 'General', start: '09:00', end: '18:00', hours: 8 },
    { id: 'N', name: 'Night', start: '21:00', end: '06:00', hours: 8, night: true },
  ],
};

export const hrOf = (s = {}) => ({ ...DEFAULT_HR, ...s, minWages: { ...DEFAULT_HR.minWages, ...(s.minWages || {}) }, leave: { ...DEFAULT_HR.leave, ...(s.leave || {}) }, shifts: (s.shifts && s.shifts.length) ? s.shifts : DEFAULT_HR.shifts, ptSlabs: (s.ptSlabs && s.ptSlabs.length) ? s.ptSlabs : DEFAULT_HR.ptSlabs });

/** Skill level: the worker's own, else a guess from the trade. */
export function skillOf(w = {}) {
  if (SKILLS.includes(w.skill)) return w.skill;
  const t = String(w.trade || '').toLowerCase();
  if (/helper|unskilled|coolie|beldar|cleaner|watch/.test(t)) return 'Unskilled';
  if (/foreman|operator|welder|electric|surveyor|fitter/.test(t)) return 'Highly skilled';
  if (/mason|carpenter|bar ?bender|fabricat|plumb|painter|tile|shutter|steel/.test(t)) return 'Skilled';
  return 'Semi-skilled';
}
export const wageTypeOf = w => (w && WAGE_TYPES[w.compType]) ? w.compType : 'DAILY_WAGE';

/** Month helpers. */
export function monthDays(month) {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}
export const isSunday = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay() === 0; };
export const monthLabel = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, 1)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }); };

/** Expand an approved leave into the dates it covers. */
export function leaveDates(l) {
  const out = [];
  if (!l || !l.from) return out;
  const to = l.to && l.to >= l.from ? l.to : l.from;
  for (let d = l.from; d <= to && out.length < 400;) {
    out.push(d);
    const [y, m, dd] = d.split('-').map(Number);
    d = new Date(Date.UTC(y, m - 1, dd + 1)).toISOString().slice(0, 10);
  }
  return l.half ? out.slice(0, 1) : out;
}

/** Leave balance for a worker in a calendar year. */
export function leaveBalance({ worker, leaves = [], logs = [], year, hr = DEFAULT_HR }) {
  const id = worker.id, H = hrOf(hr);
  const mine = leaves.filter(l => l.labourId === id && l.status === 'Approved');
  const taken = { CL: 0, SL: 0, EL: 0, LWP: 0 };
  mine.forEach(l => leaveDates(l).forEach(d => { if (d.startsWith(String(year))) taken[l.type] = r2((taken[l.type] || 0) + (l.half ? 0.5 : 1)); }));
  const worked = logs.filter(a => a.labourId === id && String(a.date || '').startsWith(String(year))).reduce((s, a) => s + (a.status === 'P' ? 1 : a.status === 'H' ? 0.5 : 0), 0);
  const elEarned = H.leave.elEvery > 0 ? Math.floor(worked / H.leave.elEvery) : 0;
  const ent = { CL: N(H.leave.CL), SL: N(H.leave.SL), EL: elEarned };
  return Object.fromEntries(['CL', 'SL', 'EL'].map(t => [t, { entitled: ent[t], taken: taken[t], left: r2(ent[t] - taken[t]) }]));
}

/** Professional tax for a gross wage from the slab table. */
export function ptFor(gross, H) {
  if (!H.ptOn) return 0;
  for (const s of H.ptSlabs) if (!N(s.upto) || gross <= N(s.upto)) return N(s.amt);
  return 0;
}

/** Outstanding advance for a worker as at month end, after recoveries in earlier approved runs. */
export function advanceOutstanding({ labourId, advances = [], runs = [], month, excludeRunId }) {
  const end = monthDays(month).slice(-1)[0];
  const given = advances.filter(a => a.labourId === labourId && a.date && a.date <= end).reduce((s, a) => s + N(a.amount), 0);
  const rec = runs.filter(r => r.id !== excludeRunId && isFinal(r) && r.month <= month)
    .reduce((s, r) => s + (r.lines || []).filter(l => l.labourId === labourId).reduce((t, l) => t + N(l.advRec), 0), 0);
  return r2(Math.max(0, given - rec));
}

/**
 * One worker's payroll line for a month.
 * edits: { allowance, advRec } the user typed (kept when the run is recalculated).
 */
export function payLine({ worker, month, logs = [], leaves = [], advances = [], deductions = [], runs = [], runId, hr = {}, edits = {} }) {
  const H = hrOf(hr), id = worker.id, days = monthDays(month);
  const type = wageTypeOf(worker);
  const byDate = {};
  logs.forEach(a => { if (a.labourId === id && a.date && a.date.startsWith(month)) byDate[a.date] = a; });
  const leaveOn = {};
  leaves.filter(l => l.labourId === id && l.status === 'Approved').forEach(l => leaveDates(l).forEach(d => { if (d.startsWith(month)) leaveOn[d] = l; }));
  const shift = H.shifts.find(s => s.id === worker.shiftId) || null;
  let present = 0, half = 0, absent = 0, paidLeave = 0, unpaidLeave = 0, sundays = 0, otHours = 0, nights = 0;
  days.forEach(d => {
    const a = byDate[d], lv = leaveOn[d];
    if (a) { otHours += N(a.ot); if ((a.status === 'P' || a.status === 'H') && (a.shift === 'Night' || (!a.shift && shift?.night))) nights++; }
    if (a && a.status === 'P') { present++; return; }
    if (a && a.status === 'H') {
      half++;
      if (lv) { const v = 0.5; if (PAID_LEAVE.has(lv.type)) paidLeave += v; else unpaidLeave += v; }
      return;
    }
    if (lv) { const v = lv.half ? 0.5 : 1; if (PAID_LEAVE.has(lv.type)) paidLeave += v; else unpaidLeave += v; return; }
    if (a && a.status === 'A') { absent++; return; }
    if (type === 'MONTHLY' && H.sundayPaid && isSunday(d)) sundays++;
  });
  const rate = type === 'MONTHLY' ? N(worker.monthlySalary) : N(worker.dayRate);
  const dayRate = type === 'MONTHLY' ? rate / days.length : rate;
  const payDays = r2(present + half * 0.5 + paidLeave + sundays);
  let basic = type === 'MONTHLY' ? Math.min(rate, dayRate * payDays) : dayRate * payDays;
  if (type === 'PIECE_RATE') basic = 0; // piece-rate earnings come from labour bills, not days
  basic = r0(basic);
  const ot = type === 'PIECE_RATE' ? 0 : r0(otHours * (dayRate / (N(shift?.hours) || H.hoursPerDay || 8)) * H.otMult);
  const nightAllow = r0(nights * N(H.nightAllowance));
  const allowance = r0(N(edits.allowance));
  const gross = basic + ot + nightAllow + allowance;
  const pfWage = worker.pf ? Math.min(basic, N(H.pfCeiling) || basic) : 0;
  const pf = r0(pfWage * N(H.pfRate) / 100);
  const erPf = r0(pfWage * N(H.erPfRate) / 100);
  const esiOn = !!worker.esi && gross > 0 && gross <= N(H.esiCeiling);
  const esi = esiOn ? Math.ceil(gross * N(H.esiEe) / 100) : 0;
  const erEsi = esiOn ? Math.ceil(gross * N(H.esiEr) / 100) : 0;
  const pt = gross > 0 ? ptFor(gross, H) : 0;
  const otherDed = r2(deductions.filter(d => d.labourId === id && d.date && d.date.startsWith(month)).reduce((s, d) => s + N(d.amount), 0));
  const advOut = advanceOutstanding({ labourId: id, advances, runs, month, excludeRunId: runId });
  const room = Math.max(0, gross - pf - esi - pt - otherDed);
  const advRec = r2(Math.min(advOut, room, edits.advRec != null && edits.advRec !== '' ? Math.max(0, N(edits.advRec)) : Infinity));
  const amount = r2(gross - pf - esi - pt);
  const net = r2(amount - otherDed - advRec);
  const minWage = N(H.minWages[skillOf(worker)]);
  const minShort = type === 'DAILY_WAGE' && minWage > 0 && N(worker.dayRate) < minWage ? r2(minWage - N(worker.dayRate)) : 0;
  return {
    labourId: id, shift: shift?.name || '', name: worker.name || '', code: worker.labourCode || '', trade: worker.trade || '', skill: skillOf(worker),
    wageType: type, rate, present, half, absent, paidLeave: r2(paidLeave), unpaidLeave: r2(unpaidLeave), sundays, payDays,
    otHours: r2(otHours), nights, basic, ot, nightAllow, allowance, gross,
    pfWage, pf, erPf, esi, erEsi, pt, otherDed, advOut, advRec, amount, net,
    ctc: gross + erPf + erEsi, minWage, minShort,
    noWork: present + half + paidLeave === 0 && otHours === 0,
  };
}

export function totals(lines = []) {
  const k = ['payDays', 'otHours', 'basic', 'ot', 'nightAllow', 'allowance', 'gross', 'pf', 'erPf', 'esi', 'erEsi', 'pt', 'otherDed', 'advRec', 'amount', 'net', 'ctc'];
  const t = Object.fromEntries(k.map(x => [x, 0]));
  lines.forEach(l => k.forEach(x => { t[x] = r2(t[x] + N(l[x])); }));
  t.count = lines.length;
  return t;
}

/** Workers that belong in a run: active, in the project (or all), not piece-rate. */
export function runWorkers(master = [], projectId) {
  return master.filter(w => (w.status || 'Active') !== 'Inactive' && !w.deleted && wageTypeOf(w) !== 'PIECE_RATE' && (!projectId || w.projectId === projectId));
}

/** Build / refresh a run's lines, keeping the user's edits. */
export function buildRun({ run, master, logs, leaves, advances, deductions, runs, hr, salaries = [] }) {
  const edits = Object.fromEntries((run.lines || []).map(l => [l.labourId, { allowance: l.allowance, advRec: l.advRecEdited ? l.advRec : undefined }]));
  const skipped = [];
  const lines = runWorkers(master, run.projectId).map(w => {
    const ext = salaries.find(s => s.labourId === w.id && s.month === run.month && s.runId !== run.id);
    if (ext) { skipped.push({ labourId: w.id, name: w.name, why: ext.runId ? 'In another payroll run' : 'Salary already posted from the muster' }); return null; }
    const l = payLine({ worker: w, month: run.month, logs, leaves, advances, deductions, runs, runId: run.id, hr, edits: edits[w.id] || {} });
    if (edits[w.id]?.advRec != null) l.advRecEdited = true;
    return l;
  }).filter(l => l && !l.noWork);
  return { lines, skipped };
}

/** Is this worker's attendance on this date locked by an approved run? */
export function lockedBy(runs = [], labourId, date) {
  const m = String(date || '').slice(0, 7);
  return runs.find(r => isFinal(r) && r.month === m && (r.lines || []).some(l => l.labourId === labourId)) || null;
}

/** Salary rows posted to the ledger when a run is approved. */
export function salaryRows(run, date, makeId = (l) => 'lsal_' + run.id + '_' + l.labourId) {
  return (run.lines || []).map(l => ({
    id: makeId(l), labourId: l.labourId, month: run.month, date, runId: run.id, projectId: run.projectId || '',
    amount: l.amount, grossWage: l.gross, basicPay: l.basic, daysPresent: l.payDays, otHours: l.otHours, otAmount: l.ot,
    allowance: l.allowance + l.nightAllow, pf: l.pf, esi: l.esi, pt: l.pt, otherDeduction: l.otherDed,
    advanceRecovered: l.advRec, netPay: l.net,
  }));
}

/** Can a run be reopened? Not once any of its wages are paid. */
export const canReopen = (run, payments = []) => run.status === 'approved' && !payments.some(p => p.runId === run.id);

/* ── Productivity ─────────────────────────────────────────────────────────── */

/**
 * Worker-wise and activity-wise labour figures from logged task actuals.
 * A day's quantity is shared equally between the workers recorded on it.
 */
export function productivity({ actuals = [], activities = [], master = [], from, to, projectId }) {
  const act = Object.fromEntries(activities.map(a => [a.id, a]));
  const wk = Object.fromEntries(master.map(w => [w.id, w]));
  const W = {}, A = {};
  actuals.filter(x => (!projectId || x.projectId === projectId) && x.date >= from && x.date <= to).forEach(x => {
    const a = act[x.activityId] || {};
    const ids = (x.labour || []).flatMap(r => r.workerIds || []);
    const md = (x.labour || []).reduce((s, r) => s + N(r.count), 0);
    const ak = x.activityId;
    const AA = A[ak] || (A[ak] = { activityId: ak, name: a.name || 'Task', unit: a.unit || '', qty: 0, manDays: 0, cost: 0, workers: new Set() });
    AA.qty = r2(AA.qty + N(x.qty)); AA.manDays = r2(AA.manDays + md);
    ids.forEach(id => {
      AA.workers.add(id);
      AA.cost = r2(AA.cost + N(wk[id]?.dayRate || (N(wk[id]?.monthlySalary) / 30)));
      const R = W[id] || (W[id] = { labourId: id, name: wk[id]?.name || id, trade: wk[id]?.trade || '', days: new Set(), byUnit: {}, tasks: new Set() });
      R.days.add(x.date); R.tasks.add(ak);
      const u = a.unit || 'units';
      R.byUnit[u] = r2((R.byUnit[u] || 0) + (ids.length ? N(x.qty) / ids.length : 0));
    });
  });
  const workers = Object.values(W).map(r => ({
    labourId: r.labourId, name: r.name, trade: r.trade, manDays: r.days.size, tasks: r.tasks.size,
    output: Object.entries(r.byUnit).map(([unit, qty]) => ({ unit, qty: r2(qty), perDay: r.days.size ? r2(qty / r.days.size) : 0 })),
  })).sort((a, b) => b.manDays - a.manDays);
  const tasks = Object.values(A).map(r => ({ ...r, workers: r.workers.size, perManDay: r.manDays ? r2(r.qty / r.manDays) : 0, costPerUnit: r.qty ? r2(r.cost / r.qty) : 0 }))
    .sort((a, b) => b.manDays - a.manDays);
  return { workers, tasks };
}
