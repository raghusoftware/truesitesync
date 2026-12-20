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
export const allottedDays = loc => daysBetween(loc?.startDate, loc?.finishDate);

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
export function validateSchedule(loc, { start, days, hours }, hpd = DEFAULT_HPD) {
  const allotted = allottedDays(loc);
  const { calDays } = duration(days, hours, hpd);
  const remaining = start && _d(start) >= _d(loc?.startDate) ? daysBetween(start, loc?.finishDate) : allotted;
  const out = { ok: false, calDays, allotted, remaining };
  if (!allotted) return { ...out, error: 'Set the location’s start and finish dates first.' };
  if (!start) return { ...out, error: 'Pick the planned start date.' };
  if (!calDays) return { ...out, error: 'Enter the duration in days and/or hours.' };
  if (_d(start) < _d(loc.startDate)) return { ...out, error: `Start can’t be before the location start (${loc.startDate}).` };
  if (_d(start) > _d(loc.finishDate)) return { ...out, remaining: 0, error: `Start is after the location finish (${loc.finishDate}). 0 allotted days left.` };
  if (calDays > allotted) return { ...out, error: `${calDays} days is more than the location’s ${allotted} allotted days.` };
  const finish = addDays(start, calDays - 1);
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
