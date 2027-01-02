/**
 * sitePlanCalc.js — pure rules for location-based planning (sitePlan.js). No DOM, no state.
 *
 *   Location   { id, projectId, name, startDate, finishDate }   allotted days = inclusive range
 *   Activity   { id, locationId, name, trade, qty, unit, labour[], machinery[], materials[],
 *                assignee: { kind: 'inhouse'|'sub', gangId, woId, woLineId },
 *                schedule: { engineerId, start, days, hours, finish } | null }
 *   Actual     { id, activityId, date, qty, hours, labour[], machinery[], materials[], prLogId }
 *
 * Durations are typed as Days and/or Hours; hours convert to working days at the project's
 * hours-per-day (default 8). A schedule must sit inside its location's date window.
 */
import { makeCal, dayInfo } from './workCalendar.js?v=1.0.0';
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(v * 100) / 100;
export const DEFAULT_HPD = 8;
export const TRADE_TYPES = ['Construction', 'Fabrication', 'Painting', 'Tile Work'];

const _d = iso => { const [y, m, d] = String(iso || '').split('-').map(Number); return (y && m && d) ? Date.UTC(y, m - 1, d) : NaN; };
const _iso = t => new Date(t).toISOString().slice(0, 10);
/** iso date + n days. */
export const addDays = (iso, n) => _iso(_d(iso) + n * 864e5);
/** Days from a to b inclusive (a == b → 1); 0 when unknown or reversed. */
export function daysBetween(a, b) { const x = _d(a), y = _d(b); return (isNaN(x) || isNaN(y) || y < x) ? 0 : Math.round((y - x) / 864e5) + 1; }
/** Working days in the location window (every day, unless a project calendar is given). */
export const allottedDays = (loc, cal) => { if (!cal) return daysBetween(loc?.startDate, loc?.finishDate); const a = _d(loc?.startDate), b = _d(loc?.finishDate); return (isNaN(a) || isNaN(b) || b < a) ? 0 : makeCal(cal).count(Math.round(a / 864e5), Math.round(b / 864e5)); };
/** Working days between two dates inclusive under a calendar. */
export const workDaysBetween = (a, b, cal) => { const x = _d(a), y = _d(b); return (isNaN(x) || isNaN(y) || y < x) ? 0 : makeCal(cal).count(Math.round(x / 864e5), Math.round(y / 864e5)); };

/** Days + hours → working hours and the calendar days the work occupies. */
export function duration(days, hours, hpd = DEFAULT_HPD) {
  const h = Math.max(1, N(hpd) || DEFAULT_HPD);
  const totalHours = Math.max(0, N(days)) * h + Math.max(0, N(hours));
  return { totalHours: r2(totalHours), workDays: r2(totalHours / h), calDays: totalHours > 0 ? Math.ceil(totalHours / h - 1e-9) : 0 };
}
/** "5d 3h" / "5 days" / "3h". */
export function durationLabel(days, hours) {
  const d = N(days), h = N(hours);
  if (d && h) return `${d}d ${h}h`;
  if (d) return `${d} day${d === 1 ? '' : 's'}`;
  if (h) return `${h}h`;
  return '—';
}

/**
 * Check a schedule against its location window. Blocks: no start, no duration, start before the
 * location start, finish after the location finish, or a duration longer than the location.
 * @returns {{ ok:boolean, error?:string, finish?:string, calDays:number, allotted:number, remaining:number }}
 *   remaining = allotted days left from the chosen start (whole location when no start yet)
 */
export function validateSchedule(loc, { start, days, hours }, hpd = DEFAULT_HPD, cal) {
  const allotted = allottedDays(loc, cal);
  const { calDays } = duration(days, hours, hpd);
  const remaining = start && _d(start) >= _d(loc?.startDate) ? workDaysBetween(start, loc?.finishDate, cal) : allotted;
  const out = { ok: false, calDays, allotted, remaining };
  if (!allotted) return { ...out, error: 'Set the location’s start and finish dates first.' };
  if (!start) return { ...out, error: 'Pick the planned start date.' };
  if (!calDays) return { ...out, error: 'Enter the duration in days and/or hours.' };
  if (_d(start) < _d(loc.startDate)) return { ...out, error: `Start can’t be before the location start (${loc.startDate}).` };
  if (_d(start) > _d(loc.finishDate)) return { ...out, remaining: 0, error: `Start is after the location finish (${loc.finishDate}). 0 allotted days left.` };
  if (calDays > allotted) return { ...out, error: `${calDays} days is more than the location’s ${allotted} allotted ${cal ? 'working ' : ''}days.` };
  if (cal) { const di = dayInfo(start, cal); if (!di.work) { const C = makeCal(cal); return { ...out, error: `${start} is not a working day (${di.reason}). Next working day: ${new Date(C.next(Math.round(_d(start) / 864e5)) * 864e5).toISOString().slice(0, 10)}.` }; } }
  const finish = cal ? new Date(makeCal(cal).add(Math.round(_d(start) / 864e5), calDays) * 864e5).toISOString().slice(0, 10) : addDays(start, calDays - 1);
  if (_d(finish) > _d(loc.finishDate)) return { ...out, finish, error: `Would finish ${finish}, after the location finish (${loc.finishDate}). Only ${remaining} allotted day${remaining === 1 ? '' : 's'} left from this start.` };
  return { ...out, ok: true, finish };
}

/** Scheduled = has a valid start and finish. Pending = everything else. */
export const isScheduled = a => !!(a && a.schedule && a.schedule.start && a.schedule.finish);
/** Is the activity planned to run on this date? */
export const activeOn = (a, date) => isScheduled(a) && a.schedule.start <= date && date <= a.schedule.finish;

const sum = (list, f) => (list || []).reduce((t, x) => t + N(f(x)), 0);
/** Group rows by a name, summing a field. */
function byName(rows, name, val) {
  const m = {};
  (rows || []).forEach(r => { const k = String(r[name] || '').trim(); if (!k) return; m[k] = r2((m[k] || 0) + N(val(r))); });
  return m;
}

/**
 * Plan vs Actual for one activity, up to and including `date`.
 * Labour and machinery plan figures are per working day, so the plan total is × planned days.
 * @returns {{ rows: Array<{ key, label, plan, actual, unit }>, progress:number, status:'Not started'|'On Track'|'Delayed'|'Done', daysUsed:number, planDays:number }}
 */
export function planVsActual(act, actuals, date, hpd = DEFAULT_HPD) {
  const s = act.schedule || {};
  const { workDays, calDays } = duration(s.days, s.hours, hpd);
  const planDays = workDays || 0;
  const done = (actuals || []).filter(x => x.activityId === act.id && (!date || x.date <= date));
  const rows = [];
  const qtyA = sum(done, x => x.qty);
  rows.push({ key: 'qty', label: 'Quantity', plan: r2(N(act.qty)), actual: r2(qtyA), unit: act.unit || '' });
  const labP = byName(act.labour, 'type', r => N(r.count) * planDays), labA = byName(done.flatMap(x => x.labour || []), 'type', r => r.count);
  new Set([...Object.keys(labP), ...Object.keys(labA)]).forEach(k => rows.push({ key: 'lab:' + k, label: k, plan: labP[k] || 0, actual: labA[k] || 0, unit: 'man-days', group: 'Labour' }));
  const machP = byName(act.machinery, 'type', r => N(r.count) * N(r.hours)), machA = byName(done.flatMap(x => x.machinery || []), 'type', r => N(r.count || 1) * N(r.hours));
  new Set([...Object.keys(machP), ...Object.keys(machA)]).forEach(k => rows.push({ key: 'mc:' + k, label: k, plan: machP[k] || 0, actual: machA[k] || 0, unit: 'hrs', group: 'Machinery' }));
  const matP = byName(act.materials, 'item', r => r.qty), matA = byName(done.flatMap(x => x.materials || []), 'item', r => r.qty);
  const unitOf = k => ((act.materials || []).find(r => r.item === k) || done.flatMap(x => x.materials || []).find(r => r.item === k) || {}).unit || '';
  new Set([...Object.keys(matP), ...Object.keys(matA)]).forEach(k => rows.push({ key: 'mat:' + k, label: k, plan: matP[k] || 0, actual: matA[k] || 0, unit: unitOf(k), group: 'Materials' }));
  const hoursA = sum(done, x => x.hours);
  const daysUsed = r2(hoursA ? hoursA / (N(hpd) || DEFAULT_HPD) : new Set(done.map(x => x.date)).size);
  rows.push({ key: 'time', label: 'Time used', plan: r2(planDays), actual: daysUsed, unit: 'days' });

  const progress = N(act.qty) > 0 ? Math.min(100, Math.round(qtyA / N(act.qty) * 100)) : 0;
  let status = 'Not started';
  if (progress >= 100) status = 'Done';
  else if (isScheduled(act) && date) {
    if (date > s.finish) status = 'Delayed';
    else if (date >= s.start) {
      // Expected share of the work by the end of `date`, by calendar days of the schedule.
      const expected = Math.round(daysBetween(s.start, date) / Math.max(1, calDays) * 100);
      status = (done.length || date > s.start) ? (progress + 10 < expected ? 'Delayed' : 'On Track') : 'Not started';
    }
  }
  return { rows, progress, status, daysUsed, planDays: r2(planDays) };
}

/**
 * Labour present on a site/date from attendance, as actual labour rows by trade.
 * For a sub contractor's activity pass gangId to take only their workers.
 * @returns {Array<{ type, count, workerIds }>}
 */
export function attendanceRows(S, projectId, date, gangId) {
  const lab = {}; (S.labourMaster || []).forEach(l => { lab[l.id] = l; });
  const out = {};
  (S.attendanceLogs || []).filter(a => (a.siteId === projectId || a.projectId === projectId) && a.date === date && (a.status === 'P' || a.status === 'H'))
    .forEach(a => {
      const l = lab[a.labourId] || {};
      if (gangId ? l.contractorId !== gangId : false) return;
      const t = l.trade || l.skill || 'General';
      const r = out[t] || (out[t] = { type: t, count: 0, workerIds: [] });
      r.count = r2(r.count + (a.status === 'H' ? 0.5 : 1)); r.workerIds.push(a.labourId);
    });
  return Object.values(out).sort((a, b) => b.count - a.count);
}

// ── Planning: task tree, critical path, auto-schedule ────────────────────────
// Task fields used here (on top of Activity): parentId, deps: [taskId], priority
// 'High'|'Medium'|'Low', planDays, planHours, engineerId. Only leaf tasks (no subtasks) carry
// work and get scheduled; a parent spans its subtasks. A dependency on a parent means "after all
// of its subtasks", and a parent's own dependencies apply to every subtask under it.
export const PRIORITIES = ['High', 'Medium', 'Low'];
const PRANK = { High: 0, Medium: 1, Low: 2 };
const _day = iso => Math.round(_d(iso) / 864e5);             // day number (UTC)
const _dIso = n => _iso(n * 864e5);

/** Children map, leaf test and the leaves under a task. */
export function taskTree(tasks) {
  const byId = new Map((tasks || []).map(t => [t.id, t]));
  const kids = new Map();
  (tasks || []).forEach(t => { const p = t.parentId && byId.has(t.parentId) ? t.parentId : ''; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(t); });
  const isLeaf = id => !(kids.get(id) || []).length;
  const leavesOf = id => isLeaf(id) ? [id] : (kids.get(id) || []).flatMap(c => leavesOf(c.id));
  const ancestors = id => { const out = []; let p = byId.get(id)?.parentId, guard = 0; while (p && byId.has(p) && guard++ < 50) { out.push(p); p = byId.get(p).parentId; } return out; };
  /** Depth-first order with depth, for lists and the Gantt. */
  const ordered = (parent = '', depth = 0, out = []) => { (kids.get(parent) || []).forEach(t => { out.push({ task: t, depth }); ordered(t.id, depth + 1, out); }); return out; };
  return { byId, kids, isLeaf, leavesOf, ancestors, ordered };
}
/** WBS codes: location number, then task / subtask position — 1, 1.1, 1.1.2 … (Map id → code). */
export function wbsCodes(tasks, locations) {
  const out = new Map(), tree = taskTree(tasks);
  const L = [...(locations || [])].sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')) || String(a.name || '').localeCompare(String(b.name || '')));
  const walk = (parentId, prefix, locId) => { let i = 0; (tree.kids.get(parentId) || []).filter(t => !locId || t.locationId === locId).forEach(t => { const c = `${prefix}.${++i}`; out.set(t.id, c); walk(t.id, c, null); }); };
  L.forEach((l, i) => walk('', String(i + 1), l.id));
  return out;
}
/** A task's planned length in calendar days (0 = not planned). */
export const planCalDays = (t, hpd = DEFAULT_HPD) => duration(t.planDays, t.planHours, hpd).calDays;

/** Leaf predecessors of a leaf task (its own deps and its ancestors' deps, parents expanded). */
export function leafPreds(id, tree) {
  const out = new Set();
  [id, ...tree.ancestors(id)].forEach(x => (tree.byId.get(x)?.deps || []).forEach(dep => { if (tree.byId.has(dep)) tree.leavesOf(dep).forEach(l => { if (l !== id) out.add(l); }); }));
  return [...out];
}

// ── Link types and lag ─────────────────────────────────────────────────────
// A task's link to a dependency: depLinks[depId] = { type: 'FS'|'SS'|'FF', lag: working days (± ) }.
// Missing = FS with no lag ("starts after it finishes").
export const LINK_TYPES = { FS: 'Finish → Start', SS: 'Start → Start', FF: 'Finish → Finish' };
const _link = (x, dep) => { const l = x?.depLinks?.[dep] || {}; return { type: LINK_TYPES[l.type] ? l.type : 'FS', lag: Math.round(N(l.lag)) }; };
/** Leaf predecessors with their link: [{ id, type, lag }]. */
export function leafPredLinks(id, tree) {
  const out = new Map();
  [id, ...tree.ancestors(id)].forEach(x => { const t = tree.byId.get(x); (t?.deps || []).forEach(dep => { if (tree.byId.has(dep)) tree.leavesOf(dep).forEach(l => { if (l !== id && !out.has(l)) out.set(l, { id: l, ..._link(t, dep) }); }); }); });
  return [...out.values()];
}
/** Move k working days from day n (k > 0 later, k < 0 earlier, 0 = n). */
export function shiftW(C, n, k) { let d = n; if (k > 0) for (let i = 0; i < k; i++) d = C.next(d + 1); else if (k < 0) for (let i = 0; i < -k; i++) d = C.prev(d - 1); return d; }
/** Earliest start (day number) a link allows, given the predecessor's start/finish day numbers. */
export function linkStart(C, link, pes, pef, days) {
  if (link.type === 'SS') return shiftW(C, pes, link.lag);
  if (link.type === 'FF') return C.sub(shiftW(C, pef, link.lag), days);
  return shiftW(C, pef, 1 + link.lag);
}
/** Latest finish (day number) a link allows, given the successor's late start/finish. */
function linkLateFinish(C, link, sls, slf, days) {
  if (link.type === 'SS') return C.add(shiftW(C, sls, -link.lag), days);
  if (link.type === 'FF') return shiftW(C, slf, -link.lag);
  return shiftW(C, sls, -(1 + link.lag));
}

/**
 * Critical path (CPM) over one project's tasks. Scheduled leaves keep their dates; the rest start
 * as early as their location and predecessors allow (no earlier than `from`, when given).
 * @returns {{ rows: Map<id,{ es, ef, ls, lf, float, critical, days, planned:boolean }>, finish, path: id[], cycle: id[]|null }}
 *   dates are ISO; float in days; parents get the span of their subtasks.
 */
export function criticalPath(tasks, locations, { hpd = DEFAULT_HPD, from = '', cal } = {}) {
  const C = makeCal(cal);
  const tree = taskTree(tasks), locBy = new Map((locations || []).map(l => [l.id, l]));
  const leaves = (tasks || []).filter(t => tree.isLeaf(t.id));
  const preds = new Map(leaves.map(t => [t.id, leafPreds(t.id, tree)]));
  const plinks = new Map(leaves.map(t => [t.id, leafPredLinks(t.id, tree)]));
  // topological order (Kahn); anything left over is in a cycle
  const indeg = new Map(leaves.map(t => [t.id, 0])), succ = new Map(leaves.map(t => [t.id, []]));
  leaves.forEach(t => preds.get(t.id).forEach(p => { if (succ.has(p)) { succ.get(p).push(t.id); indeg.set(t.id, indeg.get(t.id) + 1); } }));
  const q = leaves.filter(t => !indeg.get(t.id)).map(t => t.id), order = [];
  while (q.length) { const id = q.shift(); order.push(id); succ.get(id).forEach(s => { indeg.set(s, indeg.get(s) - 1); if (!indeg.get(s)) q.push(s); }); }
  const cycle = order.length < leaves.length ? leaves.map(t => t.id).filter(id => !order.includes(id)) : null;
  const rows = new Map(), fromN = from ? _day(from) : -Infinity;
  order.forEach(id => {
    const t = tree.byId.get(id), loc = locBy.get(t.locationId) || {};
    const fixed = isScheduled(t);
    const days = fixed ? Math.max(1, C.count(_day(t.schedule.start), _day(t.schedule.finish))) : Math.max(1, planCalDays(t, hpd));
    let es, ef;
    if (fixed) { es = _day(t.schedule.start); ef = _day(t.schedule.finish); }
    else {
      es = Math.max(isNaN(_day(loc.startDate)) ? fromN : _day(loc.startDate), fromN);
      plinks.get(id).forEach(l => { const r = rows.get(l.id); if (r) es = Math.max(es, linkStart(C, l, r._es, r._ef, days)); });
      if (t.notBefore) es = Math.max(es, _day(t.notBefore));   // forecast: a not-started task keeps its planned start as the earliest
      if (!Number.isFinite(es)) es = _day(new Date().toISOString().slice(0, 10));
      es = C.next(es); ef = C.add(es, days);
    }
    rows.set(id, { _es: es, _ef: ef, days, planned: !fixed });
  });
  const finishN = Math.max(...[...rows.values()].map(r => r._ef), -Infinity);
  [...order].reverse().forEach(id => {
    const r = rows.get(id), ss = succ.get(id).filter(s => rows.get(s));
    r._lf = C.prev(ss.length ? Math.min(...ss.map(s => { const sr = rows.get(s), l = plinks.get(s).find(x => x.id === id) || { type: 'FS', lag: 0 }; return linkLateFinish(C, l, sr._ls, sr._lf, r.days); })) : finishN);
    if (r._lf > finishN) r._lf = C.prev(finishN);
    r._ls = C.sub(r._lf, r.days);
  });
  const out = new Map();
  rows.forEach((r, id) => { const float = r._ls >= r._es ? C.count(r._es, r._ls) - 1 : -(C.count(r._ls, r._es) - 1); out.set(id, { es: _dIso(r._es), ef: _dIso(r._ef), ls: _dIso(r._ls), lf: _dIso(r._lf), float, critical: float <= 0, days: r.days, planned: r.planned }); });
  // parents: span of their leaves
  (tasks || []).filter(t => !tree.isLeaf(t.id)).forEach(t => {
    const ls = tree.leavesOf(t.id).map(l => out.get(l)).filter(Boolean); if (!ls.length) return;
    const es = ls.map(x => x.es).sort()[0], ef = ls.map(x => x.ef).sort().pop();
    out.set(t.id, { es, ef, ls: es, lf: ef, float: Math.min(...ls.map(x => x.float)), critical: ls.some(x => x.critical), days: daysBetween(es, ef), planned: ls.some(x => x.planned), parent: true });
  });
  // one critical chain: from the latest-finishing critical leaf, walk back through critical preds
  const path = []; let cur = order.filter(id => out.get(id).critical).sort((a, b) => out.get(b).ef.localeCompare(out.get(a).ef))[0];
  const seen = new Set();
  while (cur && !seen.has(cur)) { seen.add(cur); path.unshift(cur); cur = preds.get(cur).filter(p => out.get(p)?.critical && out.get(p).es < out.get(cur).es).sort((a, b) => out.get(b).ef.localeCompare(out.get(a).ef))[0]; }
  return { rows: out, finish: Number.isFinite(finishN) ? _dIso(finishN) : '', path, cycle };
}

/** Labour need of a task per day by type: { Mason: 4, Helper: 6 }. */
const needOf = t => { const m = {}; (t.labour || []).forEach(r => { const k = String(r.type || '').trim().toLowerCase(); if (k) m[k] = (m[k] || 0) + N(r.count); }); return m; };

/**
 * Auto-schedule the pending leaf tasks: dependencies first, then by priority (High → Low), then by
 * critical-path slack. Each task starts on the first day — no earlier than `today`, its location
 * start and its predecessors' finish — when its labour fits beside everything already scheduled
 * (capacity = workers on the project by trade; a trade with nobody listed is not limited), and it
 * must finish inside its location. Engineer comes from the plan.
 * @param {object} o { tasks, locations, capacity: { [labourTypeLower]: n }, today, hpd }
 * @returns {{ scheduled: Array<{ id, start, finish, days, hours, engineerId }>, skipped: Array<{ id, reason }> }}
 */
export function autoSchedule({ tasks, locations, capacity = {}, today, hpd = DEFAULT_HPD, cal }) {
  const C = makeCal(cal);
  const tree = taskTree(tasks), locBy = new Map((locations || []).map(l => [l.id, l]));
  const cp = criticalPath(tasks, locations, { hpd, from: today, cal });
  const used = {};                                  // day number → { type: count }
  const book = (t, s, e) => { const n = needOf(t); for (let d = s; d <= e; d++) { if (!C.isWork(d)) continue; const u = used[d] || (used[d] = {}); Object.entries(n).forEach(([k, v]) => { u[k] = (u[k] || 0) + v; }); } };
  const fits = (n, s, e) => { for (let d = s; d <= e; d++) { if (!C.isWork(d)) continue; const u = used[d] || {}; for (const [k, v] of Object.entries(n)) { const cap = capacity[k]; if (cap != null && cap > 0 && (u[k] || 0) + v > cap) return { ok: false, type: k, need: v, free: Math.max(0, cap - (u[k] || 0)) }; } } return { ok: true }; };
  const finishOf = new Map(), startOf = new Map();
  (tasks || []).filter(t => tree.isLeaf(t.id) && isScheduled(t)).forEach(t => { book(t, _day(t.schedule.start), _day(t.schedule.finish)); finishOf.set(t.id, _day(t.schedule.finish)); startOf.set(t.id, _day(t.schedule.start)); });
  let pending = (tasks || []).filter(t => tree.isLeaf(t.id) && !isScheduled(t));
  const scheduled = [], skipped = [], todayN = _day(today);
  const rank = t => [PRANK[t.priority] ?? 1, cp.rows.get(t.id)?.float ?? 0, cp.rows.get(t.id)?.es || ''];
  const cmp = (a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2])); };
  if (cp.cycle) { cp.cycle.forEach(id => skipped.push({ id, reason: 'Its links go round in a circle — fix the "after" tasks' })); pending = pending.filter(t => !cp.cycle.includes(t.id)); }
  let guard = 0;
  while (pending.length && guard++ < 5000) {
    // ready = every predecessor already has a finish (scheduled before or in this run)
    const ready = pending.filter(t => leafPreds(t.id, tree).every(p => finishOf.has(p))).sort(cmp);
    if (!ready.length) { pending.forEach(t => { const w = leafPreds(t.id, tree).filter(p => !finishOf.has(p)).map(p => tree.byId.get(p)?.name || 'a task'); skipped.push({ id: t.id, reason: `Waits for ${w.slice(0, 2).join(', ')}${w.length > 2 ? '…' : ''}, which could not be scheduled` }); }); break; }
    const t = ready[0]; pending = pending.filter(x => x !== t);
    const loc = locBy.get(t.locationId) || {}, days = planCalDays(t, hpd);
    if (!days) { skipped.push({ id: t.id, reason: 'No duration planned — add days or hours in Planning' }); continue; }
    if (!allottedDays(loc, cal)) { skipped.push({ id: t.id, reason: 'Its location has no start / finish dates' }); continue; }
    if (days > allottedDays(loc, cal)) { skipped.push({ id: t.id, reason: `Needs ${days} days; the location has ${allottedDays(loc, cal)}${cal ? ' working days' : ''}` }); continue; }
    let s = Math.max(_day(loc.startDate), todayN);
    leafPredLinks(t.id, tree).forEach(l => { s = Math.max(s, linkStart(C, l, startOf.get(l.id), finishOf.get(l.id), days)); });
    const last = _day(loc.finishDate), n = needOf(t);
    let got = null, why = null;
    for (s = C.next(s); C.add(s, days) <= last; s = C.next(s + 1)) { const e = C.add(s, days); const f = fits(n, s, e); if (f.ok) { got = s; break; } why = f; }
    if (got == null) {
      skipped.push({ id: t.id, reason: why ? `Not enough ${why.type} — needs ${why.need}/day, ${why.free} free before the location finishes` : `No room before the location finishes (${loc.finishDate})` });
      continue;
    }
    const end = C.add(got, days);
    book(t, got, end); finishOf.set(t.id, end); startOf.set(t.id, got);
    scheduled.push({ id: t.id, start: _dIso(got), finish: _dIso(end), days: N(t.planDays), hours: N(t.planHours), engineerId: t.engineerId || '' });
  }
  return { scheduled, skipped };
}
