/**
 * workCalendar.js — pure working-day arithmetic (unit-tested). No DOM, no state.
 *
 * A project calendar: { weekOff: [0..6] (0 = Sunday), holidays: [{ date, name }], shifts: [{ name, start, end, breakMin }] }.
 * Day numbers are UTC days since 1970 (Math.round(Date.UTC / 864e5)). With no week-offs and no holidays
 * every day is a working day, so the numbers match plain calendar arithmetic.
 */
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const _d = iso => { const [y, m, d] = String(iso || '').split('-').map(Number); return (y && m && d) ? Date.UTC(y, m - 1, d) : NaN; };
export const dayN = iso => Math.round(_d(iso) / 864e5);
export const isoN = n => new Date(n * 864e5).toISOString().slice(0, 10);
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Build a calendar helper. `cal` may be undefined (every day works). */
export function makeCal(cal) {
  const off = new Set((cal?.weekOff || []).map(Number).filter(x => x >= 0 && x <= 6));
  const hol = new Set((cal?.holidays || []).map(h => (typeof h === 'string' ? h : h?.date)).filter(Boolean).map(dayN));
  const plain = !off.size && !hol.size;
  const isWork = n => plain || (!off.has(((n % 7) + 7 + 4) % 7) && !hol.has(n));   // 1970-01-01 was a Thursday (4)
  // guard: a calendar where nothing works (all 7 days off) falls back to every day
  const allOff = off.size >= 7;
  const W = allOff ? () => true : isWork;
  const next = n => { let k = n, g = 0; while (!W(k) && g++ < 400) k++; return k; };        // first working day ≥ n
  const prev = n => { let k = n, g = 0; while (!W(k) && g++ < 400) k--; return k; };        // last working day ≤ n
  /** Last day of `k` working days starting on the first working day ≥ s (k ≥ 1). */
  const add = (s, k) => { let d = next(s), left = Math.max(1, Math.round(k)) - 1; while (left > 0) { d = next(d + 1); left--; } return d; };
  /** First day of `k` working days ending on the last working day ≤ e. */
  const sub = (e, k) => { let d = prev(e), left = Math.max(1, Math.round(k)) - 1; while (left > 0) { d = prev(d - 1); left--; } return d; };
  /** Working days from a to b inclusive (0 when b < a). */
  const count = (a, b) => { if (!(b >= a)) return 0; if (plain || allOff) return b - a + 1; let c = 0; for (let d = a; d <= b; d++) if (W(d)) c++; return c; };
  return { isWork: W, next, prev, add, sub, count, plain: plain || allOff };
}

/** Is this ISO date a working day? Returns the reason when not. */
export function dayInfo(iso, cal) {
  const n = dayN(iso), h = (cal?.holidays || []).find(x => (typeof x === 'string' ? x : x?.date) === iso);
  if (h) return { work: false, reason: typeof h === 'string' ? 'Holiday' : (h.name || 'Holiday') };
  const wd = ((n % 7) + 7 + 4) % 7;
  if ((cal?.weekOff || []).map(Number).includes(wd) && (cal?.weekOff || []).length < 7) return { work: false, reason: `${WEEKDAYS[wd]} (weekly off)` };
  return { work: true, reason: '' };
}

/** Working hours per day from the shifts ("08:00"-"17:00" minus break). 0 when no shifts. */
export function shiftHours(shifts) {
  const m = t => { const [h, mi] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (mi || 0) : NaN; };
  let mins = 0;
  (shifts || []).forEach(s => { const a = m(s.start), b = m(s.end); if (Number.isNaN(a) || Number.isNaN(b)) return; mins += Math.max(0, (b > a ? b - a : b + 1440 - a) - N(s.breakMin)); });
  return Math.round(mins / 60 * 100) / 100;
}

/** Check a calendar before saving. */
export function calendarErrors(cal) {
  const errs = [];
  if ((cal.weekOff || []).length >= 7) errs.push('At least one day of the week has to be a working day');
  const seen = new Set();
  (cal.holidays || []).forEach(h => { if (!h.date) errs.push('A holiday has no date'); else if (seen.has(h.date)) errs.push(`${h.date} is listed twice`); seen.add(h.date); });
  (cal.shifts || []).forEach(s => { if (!/^\d{1,2}:\d{2}$/.test(s.start || '') || !/^\d{1,2}:\d{2}$/.test(s.end || '')) errs.push(`Shift "${s.name || 'Shift'}" needs a start and end time`); });
  return errs;
}
