/**
 * planCoreCalc.js — pure rules (unit-tested) on top of sitePlanCalc's critical path:
 *   baseline snapshot + variance, milestones, look-ahead (7 / 14 / 30 days) and the progress forecast.
 *
 * Inputs are the planning tasks (planActivities), locations, actuals (planActuals) and an optional
 * work calendar (workCalendar.js). Dates are ISO strings.
 */
import { criticalPath, taskTree, planVsActual, isScheduled, DEFAULT_HPD } from './sitePlanCalc.js?v=1.3.0';
import { makeCal, dayN, isoN } from './workCalendar.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** Freeze today's plan: every task's start / finish (scheduled, or its earliest dates) + project finish. */
export function baselineSnapshot(tasks, locations, { hpd = DEFAULT_HPD, cal, today = '' } = {}) {
  const cp = criticalPath(tasks, locations, { hpd, cal, from: today });
  const out = {};
  (tasks || []).forEach(t => { const r = cp.rows.get(t.id); if (r) out[t.id] = { start: r.es, finish: r.ef, days: r.days, name: t.name || '' }; });
  return { tasks: out, finish: cp.finish, locations: Object.fromEntries((locations || []).map(l => [l.id, { start: l.startDate || '', finish: l.finishDate || '' }])) };
}

/** Slip of each task and the project against a baseline (+ = later than baseline, in working days). */
export function baselineVariance(baseline, tasks, locations, { hpd = DEFAULT_HPD, cal, today = '' } = {}) {
  if (!baseline) return null;
  const C = makeCal(cal);
  const cp = criticalPath(tasks, locations, { hpd, cal, from: today });
  const slip = (a, b) => { if (!a || !b) return null; const x = dayN(a), y = dayN(b); return y >= x ? C.count(x, y) - 1 : -(C.count(y, x) - 1); };
  const rows = [];
  (tasks || []).forEach(t => {
    const b = baseline.tasks?.[t.id], r = cp.rows.get(t.id);
    if (!r) return;
    rows.push({ id: t.id, name: t.name, bStart: b?.start || '', bFinish: b?.finish || '', start: r.es, finish: r.ef, slip: b ? slip(b.finish, r.ef) : null, added: !b, critical: r.critical });
  });
  const removed = Object.keys(baseline.tasks || {}).filter(id => !(tasks || []).some(t => t.id === id)).map(id => ({ id, name: baseline.tasks[id].name }));
  return { rows: rows.sort((a, b) => (b.slip ?? -1e9) - (a.slip ?? -1e9)), finish: cp.finish, baseFinish: baseline.finish, projectSlip: slip(baseline.finish, cp.finish), removed };
}

/**
 * Milestone status. A milestone = { id, name, target, deps: [taskIds], doneOn? }.
 * Forecast = latest forecast finish of its tasks (from `fc`, else the critical path).
 */
export function milestoneStatus(ms, { finishOf, today }) {
  const dates = (ms.deps || []).map(id => finishOf(id)).filter(Boolean).sort();
  const forecast = ms.doneOn || dates.pop() || '';
  let status = 'No tasks linked', cls = '';
  if (ms.doneOn) { status = ms.target && ms.doneOn > ms.target ? 'Achieved late' : 'Achieved'; cls = ms.target && ms.doneOn > ms.target ? 'warn' : 'ok'; }
  else if (ms.target && today > ms.target) { status = 'Missed'; cls = 'bad'; }
  else if (forecast && ms.target && forecast > ms.target) { status = 'At risk'; cls = 'bad'; }
  else if (forecast) { status = 'On track'; cls = 'ok'; }
  const late = forecast && ms.target && forecast > ms.target ? Math.round((dayN(forecast) - dayN(ms.target))) : 0;
  return { forecast, status, cls, late };
}

/**
 * Look-ahead: leaf tasks working in [today, today + n − 1] — scheduled dates, or the critical-path
 * earliest dates for tasks not scheduled yet (flagged). Daily labour need by type over the window.
 */
export function lookahead(tasks, locations, { today, days = 7, hpd = DEFAULT_HPD, cal, actuals = [] } = {}) {
  const C = makeCal(cal);
  const tree = taskTree(tasks);
  const cp = criticalPath(tasks, locations, { hpd, cal, from: today });
  const a = dayN(today), b = a + days - 1;
  const items = [];
  (tasks || []).filter(t => tree.isLeaf(t.id)).forEach(t => {
    const r = cp.rows.get(t.id); if (!r) return;
    const s = dayN(r.es), e = dayN(r.ef);
    if (s > b) return;
    const pva = planVsActual(t, actuals, today, hpd);
    if (pva.progress >= 100) return;
    const overdue = e < a;                       // planned to be done already but not finished → still on the list
    if (overdue && !isScheduled(t)) return;
    items.push({ id: t.id, name: t.name, locationId: t.locationId, start: r.es, finish: r.ef, scheduled: isScheduled(t), critical: r.critical, engineerId: t.schedule?.engineerId || t.engineerId || '',
      labour: (t.labour || []).filter(x => x.type && N(x.count)), materials: (t.materials || []).filter(x => x.item && N(x.qty)), machinery: (t.machinery || []).filter(x => x.type), progress: pva.progress, startsInWindow: s >= a, overdue });
  });
  items.sort((x, y) => (y.overdue - x.overdue) || x.start.localeCompare(y.start) || (y.critical - x.critical));
  // daily labour need (working days only)
  const daysOut = [];
  for (let d = a; d <= b; d++) {
    if (!C.isWork(d)) { daysOut.push({ date: isoN(d), off: true, need: {} }); continue; }
    const need = {};
    items.forEach(it => { if (dayN(it.start) <= d && (it.overdue || d <= dayN(it.finish))) it.labour.forEach(l => { const k = String(l.type).trim(); need[k] = (need[k] || 0) + N(l.count); }); });
    daysOut.push({ date: isoN(d), off: false, need });
  }
  const peak = {};
  daysOut.forEach(d => Object.entries(d.need).forEach(([k, v]) => { peak[k] = Math.max(peak[k] || 0, v); }));
  const mats = {};
  items.filter(i => i.startsInWindow).forEach(i => i.materials.forEach(m => { const k = `${m.item}|${m.unit || ''}`; mats[k] = (mats[k] || 0) + N(m.qty); }));
  return { items, days: daysOut, peak, materials: Object.entries(mats).map(([k, q]) => { const [item, unit] = k.split('|'); return { item, unit, qty: Math.round(q * 100) / 100 }; }), unscheduled: items.filter(i => !i.scheduled).length };
}

/**
 * Progress forecast. For each scheduled leaf task:
 *   done (100%)          → finish = last actual date
 *   started, 0 < p < 100 → working-day rate so far → remaining days → forecast finish
 *   start passed, 0%     → starts next working day, takes its planned days
 *   not started yet      → as planned
 * Then the critical path is run again with these dates → project forecast finish.
 */
export function forecast(tasks, locations, { today, hpd = DEFAULT_HPD, cal, actuals = [] } = {}) {
  const C = makeCal(cal), tN = dayN(today);
  const tree = taskTree(tasks);
  const per = new Map();
  const adj = (tasks || []).map(t => {
    if (!tree.isLeaf(t.id) || !isScheduled(t)) return t;
    const s = dayN(t.schedule.start), f = dayN(t.schedule.finish), planned = Math.max(1, C.count(s, f));
    const mine = actuals.filter(x => x.activityId === t.id && x.date <= today);
    const p = planVsActual(t, actuals, today, hpd).progress;
    let fs = s, ff = f, why = 'As planned';
    if (p >= 100) { const last = mine.map(x => x.date).sort().pop() || t.schedule.finish; ff = dayN(last); why = 'Done'; }
    else if (s <= tN && p > 0) {
      const first = mine.map(x => x.date).sort()[0] || t.schedule.start;
      const elapsed = Math.max(1, C.count(dayN(first), tN));
      const remaining = Math.ceil((100 - p) / (p / elapsed) - 1e-9);
      ff = C.add(tN + 1, remaining); why = `${p}% in ${elapsed} working day${elapsed === 1 ? '' : 's'}`;
    } else if (s < tN && p <= 0) { fs = C.next(tN); ff = C.add(fs, planned); why = 'Not started yet'; }
    if (p <= 0) {   // not started: let it move after late predecessors, never earlier than planned (or today)
      per.set(t.id, { id: t.id, name: t.name, progress: p, plannedFinish: t.schedule.finish, why, pending: true, planned });
      return { ...t, schedule: null, planDays: planned, planHours: 0, notBefore: isoN(fs) };
    }
    const slip = ff >= f ? C.count(f, ff) - 1 : -(C.count(ff, f) - 1);
    per.set(t.id, { id: t.id, name: t.name, progress: p, plannedFinish: t.schedule.finish, forecastFinish: isoN(ff), slip, why });
    return { ...t, schedule: { ...t.schedule, start: isoN(fs), finish: isoN(ff) } };
  });
  const planned = criticalPath(tasks, locations, { hpd, cal, from: today });
  const fc = criticalPath(adj, locations, { hpd, cal, from: today });
  per.forEach(r => { if (!r.pending) return; const ef = fc.rows.get(r.id)?.ef || r.plannedFinish; r.forecastFinish = ef; const x = dayN(r.plannedFinish), y = dayN(ef); r.slip = y >= x ? C.count(x, y) - 1 : -(C.count(y, x) - 1); if (r.slip > 0 && r.why === 'As planned') r.why = 'Waits for late work before it'; delete r.pending; });
  const slipN = planned.finish && fc.finish ? (dayN(fc.finish) >= dayN(planned.finish) ? C.count(dayN(planned.finish), dayN(fc.finish)) - 1 : -(C.count(dayN(fc.finish), dayN(planned.finish)) - 1)) : 0;
  // locations: forecast finish of their tasks vs location finish
  const locRows = (locations || []).map(l => {
    const ids = (tasks || []).filter(t => t.locationId === l.id && tree.isLeaf(t.id)).map(t => t.id);
    const f = ids.map(id => fc.rows.get(id)?.ef).filter(Boolean).sort().pop() || '';
    return { id: l.id, name: l.name, finish: l.finishDate || '', forecast: f, late: f && l.finishDate && f > l.finishDate };
  });
  return { tasks: [...per.values()].sort((a, b) => b.slip - a.slip), plannedFinish: planned.finish, forecastFinish: fc.finish, slip: slipN, rows: fc.rows, locations: locRows };
}
