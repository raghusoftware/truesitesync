/**
 * resourceCalc.js — pure rules (unit-tested) for allocating named workers and machines to
 * scheduled planning tasks:
 *   overlaps / clashes  the same worker or machine on two tasks whose dates overlap
 *   resourceDays        per day and trade: labour needed, workers allocated, workers on hand
 *
 * A task: { id, name, projectId, schedule: { start, finish }, labour: [{ type, count }],
 *           alloc: { workers: [workerId], machines: [equipmentId] } }.
 * Dates are ISO strings; days off come from the work calendar (workCalendar.js).
 */
import { makeCal, dayN, isoN } from './workCalendar.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const key = s => String(s || '').trim().toLowerCase();
const span = t => t?.schedule?.start && t?.schedule?.finish ? [dayN(t.schedule.start), dayN(t.schedule.finish)] : null;

/** Do two tasks' schedules overlap? → [from, to] ISO or null. */
export function overlap(a, b) {
  const x = span(a), y = span(b); if (!x || !y) return null;
  const s = Math.max(x[0], y[0]), e = Math.min(x[1], y[1]);
  return s <= e ? [isoN(s), isoN(e)] : null;
}

/** Every double-booking among `tasks` (any project): one row per resource and task pair. */
export function clashes(tasks) {
  const out = [];
  const list = (tasks || []).filter(t => span(t));
  ['workers', 'machines'].forEach(kind => {
    const by = new Map();
    list.forEach(t => (t.alloc?.[kind] || []).forEach(id => { if (!by.has(id)) by.set(id, []); by.get(id).push(t); }));
    by.forEach((ts, id) => {
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
        const o = overlap(ts[i], ts[j]);
        if (o) out.push({ kind, id, a: ts[i].id, b: ts[j].id, from: o[0], to: o[1] });
      }
    });
  });
  return out;
}

/** Clashes that involve one task. */
export const clashesOf = (taskId, all) => all.filter(c => c.a === taskId || c.b === taskId);

/**
 * Warnings for allocating `ids` (workers or machines) to `task`, before saving.
 *   busy: other tasks the resource is on in the same dates; down: machine under repair;
 *   short: trades still short of the planned labour.
 */
export function allocCheck(task, { workers = [], machines = [] }, { tasks = [], labourMaster = [], equipment = [] } = {}) {
  const me = { ...task, alloc: { workers, machines } };
  const others = (tasks || []).filter(t => t.id !== task.id);
  const busy = [];
  [['workers', workers], ['machines', machines]].forEach(([kind, ids]) => ids.forEach(id => others.forEach(o => {
    if ((o.alloc?.[kind] || []).includes(id)) { const ov = overlap(me, o); if (ov) busy.push({ kind, id, taskId: o.id, taskName: o.name, projectId: o.projectId, from: ov[0], to: ov[1] }); }
  })));
  const down = machines.filter(id => /REPAIR|BREAKDOWN/i.test(String(equipment.find(e => e.id === id)?.status || '')));
  const have = {};
  workers.forEach(id => { const w = labourMaster.find(x => x.id === id); const k = key(w?.trade); if (k) have[k] = (have[k] || 0) + 1; });
  const short = (task.labour || []).filter(l => l.type && N(l.count)).map(l => ({ type: l.type, need: N(l.count), have: have[key(l.type)] || 0 })).filter(x => x.have < x.need);
  return { busy, down, short };
}

/**
 * Per working day from `from` for `days` days, per trade:
 *   need      planned labour of scheduled tasks running that day
 *   allocated named workers of that trade allocated to those tasks
 *   available active workers of that trade on the project
 */
export function resourceDays(tasks, { from, days = 14, cal, labourMaster = [], projectId } = {}) {
  const C = makeCal(cal), a = dayN(from), out = [];
  const avail = {};
  (labourMaster || []).filter(w => (!projectId || w.projectId === projectId) && (!w.status || w.status === 'Active')).forEach(w => { const k = key(w.trade); if (k) avail[k] = (avail[k] || 0) + 1; });
  const names = {};
  const run = (tasks || []).filter(t => span(t));
  for (let d = a; d < a + days; d++) {
    if (!C.isWork(d)) { out.push({ date: isoN(d), off: true, trades: {} }); continue; }
    const tr = {};
    run.forEach(t => {
      const [s, e] = span(t); if (d < s || d > e) return;
      (t.labour || []).forEach(l => { const k = key(l.type); if (!k || !N(l.count)) return; names[k] = names[k] || String(l.type).trim(); (tr[k] = tr[k] || { need: 0, allocated: 0 }).need += N(l.count); });
      (t.alloc?.workers || []).forEach(id => { const w = labourMaster.find(x => x.id === id); const k = key(w?.trade); if (!k) return; names[k] = names[k] || String(w.trade).trim(); (tr[k] = tr[k] || { need: 0, allocated: 0 }).allocated += 1; });
    });
    Object.entries(tr).forEach(([k, v]) => { v.available = avail[k] || 0; v.over = v.need > v.available; v.unalloc = Math.max(0, v.need - v.allocated); });
    out.push({ date: isoN(d), off: false, trades: tr });
  }
  const trades = Object.keys(names).sort().map(k => {
    const peak = Math.max(0, ...out.map(d => d.trades[k]?.need || 0));
    return { key: k, name: names[k], available: avail[k] || 0, peak, overDays: out.filter(d => d.trades[k]?.over).length };
  });
  return { days: out, trades };
}
