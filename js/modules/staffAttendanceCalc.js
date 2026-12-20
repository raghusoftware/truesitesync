/**
 * staffAttendanceCalc.js — Staff Attendance rules (no DOM; tests/staffAttendanceCalc.test.js).
 *
 * Staff (salaried site staff, not daily-wage labour) punch in / out themselves. Every punch is
 * one record in state.staffPunches; the day record in state.staffAttendance (payroll, DPR) is
 * rebuilt from the punches, so an approval or rejection always flows through to pay and hours.
 *
 *   evalGeofence({ gps, sites, cfg })        → inside / outside / no_fence / no_gps / poor_accuracy
 *   decidePunch({ face, geo, cfg, remark })  → ok | blocked, approval auto | pending, reasons
 *   dayFromPunches(punches, staff, cfg)      → in / out / hours / late / half / pending / flags
 *   boardStatus(...)                         → present | late | checked_out | flagged | absent | on_leave
 *   monthSummary(...)                        → per staff: present, late, half, absent, leave, hours
 *   approvalQueue(...)                       → flagged punches, pending corrections, missed check-outs
 *   canSeeTeam / visibleStaffIds              → staff see only their own; admin, flag, supervisor
 *
 * Geofence distance reuses attendanceGuard.distanceM (the existing anti-proxy rules).
 */
import { distanceM, DEFAULT_RADIUS_M } from './attendanceGuard.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;

export const DEFAULTS = {
  strictGeofence: false,  // true: an outside-geofence punch is refused instead of sent for approval
  maxAccuracyM: 100,      // GPS worse than this is "poor accuracy" (needs a remark / approval)
  faceThreshold: 0.45,    // descriptor distance at or below = same person (tested: different people can score 0.48)
  graceMin: 10,           // minutes after shift start before a check-in counts as late
  halfDayHours: 4,        // worked hours below this = half day
  shiftStart: '09:00', shiftEnd: '18:00', weeklyOff: [0], // Sunday
};
export const cfgOf = (S, staff) => {
  const c = { ...DEFAULTS, ...((S && S.staffAttSettings) || {}) };
  if (staff) { if (staff.shiftStart) c.shiftStart = staff.shiftStart; if (staff.shiftEnd) c.shiftEnd = staff.shiftEnd; if (Array.isArray(staff.weeklyOff)) c.weeklyOff = staff.weeklyOff; }
  return c;
};

/** Euclidean distance of two face descriptors (128 numbers). */
export function faceDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
/** Best (smallest) distance to any enrolled sample → { matched, distance }. */
export function matchFace(live, enrolled, threshold = DEFAULTS.faceThreshold) {
  const list = (enrolled && enrolled.descriptors) || [];
  if (!live || !list.length) return { matched: false, distance: null };
  const distance = Math.min(...list.map(d => faceDistance(live, d)));
  return { matched: distance <= threshold, distance: Math.round(distance * 1000) / 1000 };
}

/** The sites a staff member is assigned to: [{ id, name, fence }]. */
export function staffSites(staff, projects) {
  const ids = (staff && Array.isArray(staff.siteIds) && staff.siteIds.length) ? staff.siteIds : (staff && staff.projectId ? [staff.projectId] : []);
  return ids.map(id => (projects || []).find(p => p.id === id)).filter(Boolean)
    .map(p => ({ id: p.id, name: p.name || '', fence: p.siteGps && p.siteGps.lat != null ? { lat: N(p.siteGps.lat), lng: N(p.siteGps.lng), radius: N(p.siteGps.radius) || DEFAULT_RADIUS_M } : null }));
}

/**
 * Where the punch is, against the staff member's sites.
 * @returns {{ status, siteId, siteName, distance, radius, accuracy, msg }}
 */
export function evalGeofence({ gps, sites = [], cfg = DEFAULTS }) {
  const first = sites[0] || null;
  const base = { siteId: first ? first.id : '', siteName: first ? first.name : '', distance: null, radius: null, accuracy: gps ? N(gps.acc) : null };
  if (!gps || gps.lat == null) return { ...base, status: 'no_gps', msg: 'Location not available' };
  const fenced = sites.filter(s => s.fence);
  if (!fenced.length) {
    if (N(gps.acc) > cfg.maxAccuracyM) return { ...base, status: 'poor_accuracy', msg: `GPS accuracy is ±${N(gps.acc)} m (needs ±${cfg.maxAccuracyM} m or better)` };
    return { ...base, status: 'no_fence', msg: 'No site location set — location saved for the record' };
  }
  const best = fenced.map(s => ({ s, d: distanceM(s.fence, gps) })).sort((a, b) => a.d - b.d)[0];
  const out = { ...base, siteId: best.s.id, siteName: best.s.name, distance: best.d, radius: best.s.fence.radius };
  if (N(gps.acc) > cfg.maxAccuracyM) return { ...out, status: 'poor_accuracy', msg: `GPS accuracy is ±${N(gps.acc)} m (needs ±${cfg.maxAccuracyM} m or better) — move to open sky and retry` };
  // Up to 100 m of the phone's own GPS error is given back before calling it off-site (as attendanceGuard).
  if (best.d <= best.s.fence.radius + Math.min(N(gps.acc), 100)) return { ...out, status: 'inside', msg: `Verified on-site · ${best.d} m from ${best.s.name}` };
  const far = best.d >= 1000 ? (best.d / 1000).toFixed(1) + ' km' : best.d + ' m';
  return { ...out, status: 'outside', msg: `Outside geofence · ${far} from ${best.s.name} (allowed ${best.s.fence.radius} m)` };
}

export const FACE_LABEL = { matched: 'Face matched', mismatch: 'Face did not match', not_enrolled: 'Face not enrolled', no_camera: 'No camera on this device', unavailable: 'Face check unavailable (selfie only)', not_checked: 'Not checked' };
export const GEO_LABEL = { inside: 'Verified on-site', outside: 'Outside geofence', no_fence: 'No site fence', no_gps: 'No location', poor_accuracy: 'Poor GPS accuracy' };

/**
 * Can this punch be saved, and does it need approval?
 * face: matched | mismatch | not_enrolled | no_camera.   geo: evalGeofence() result.
 * @returns {{ ok, approval: 'auto'|'pending', needRemark, reasons: string[], msg }}
 */
export function decidePunch({ face, geo, cfg = DEFAULTS, remark = '' }) {
  const reasons = [];
  if (face === 'not_enrolled') return { ok: false, approval: null, needRemark: false, reasons, msg: 'Your face is not enrolled yet. Ask your Admin to enroll it from your staff profile, then punch.' };
  if (face === 'mismatch') return { ok: false, approval: null, needRemark: false, reasons, msg: 'Face did not match your enrolled profile. Face the camera in good light and try again.' };
  if (face === 'no_camera') reasons.push('No camera — face not verified');
  if (face === 'unavailable') reasons.push('Face check unavailable — selfie kept for review');
  const st = geo ? geo.status : 'no_gps';
  if (st === 'outside') {
    if (cfg.strictGeofence) return { ok: false, approval: null, needRemark: false, reasons, msg: (geo.msg || 'Outside the site geofence') + '. Strict geofence is on — punch when you reach the site.' };
    reasons.push(geo.msg || 'Outside geofence');
  }
  if (st === 'no_gps') reasons.push('No location');
  if (st === 'poor_accuracy') reasons.push(geo.msg || 'Poor GPS accuracy');
  if (!reasons.length) return { ok: true, approval: 'auto', needRemark: false, reasons, msg: '' };
  if (!String(remark || '').trim()) return { ok: false, approval: 'pending', needRemark: true, reasons, msg: 'Add a remark — this punch goes to your Admin for approval.' };
  return { ok: true, approval: 'pending', needRemark: true, reasons, msg: '' };
}

const hm = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const minsOf = iso => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
const live = p => p && p.approval !== 'rejected' && !(p.kind === 'correction' && p.approval !== 'approved');

/**
 * One staff member's day from their punches (rejected punches and unapproved corrections ignored).
 * @returns {{ inAt, outAt, inPunch, outPunch, hours, late, lateMin, half, pending, flags: string[] }}
 */
export function dayFromPunches(punches, cfg = DEFAULTS) {
  const ps = (punches || []).filter(live).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const ins = ps.filter(p => p.type === 'in'), outs = ps.filter(p => p.type === 'out');
  const inPunch = ins[0] || null;
  const outPunch = inPunch ? outs.filter(p => p.at >= inPunch.at).pop() || null : null;
  const inAt = inPunch ? inPunch.at : null, outAt = outPunch ? outPunch.at : null;
  const hours = inAt && outAt ? Math.max(0, r2((new Date(outAt) - new Date(inAt)) / 3600000)) : 0;
  const lateMin = inAt ? Math.max(0, minsOf(inAt) - hm(cfg.shiftStart)) : 0;
  const late = !!inAt && lateMin > N(cfg.graceMin) && !isOff(String(inPunch.date || inAt).slice(0, 10), cfg);   // no late mark on a weekly off
  const half = !!(inAt && outAt && hours < N(cfg.halfDayHours));
  const pending = ps.some(p => p.approval === 'pending');
  const flags = [...new Set(ps.filter(p => p.approval === 'pending').flatMap(p => p.reasons || []))];
  return { inAt, outAt, inPunch, outPunch, hours, late, lateMin: late ? lateMin : 0, half, pending, flags };
}

export const isOff = (dateISO, cfg = DEFAULTS) => (cfg.weeklyOff || []).includes(new Date(dateISO + 'T12:00:00').getDay());
const onLeave = (leaves, staffId, date) => (leaves || []).find(l => l.staffId === staffId && l.date === date && l.status !== 'cancelled');

/**
 * Board status for one staff member on one date.
 * present | late | checked_out | flagged | absent | on_leave | off | not_in (today, before shift end)
 */
export function boardStatus({ staff, date, punches, leaves, cfg = DEFAULTS, now = new Date() }) {
  if (onLeave(leaves, staff.id, date)) return 'on_leave';
  const day = dayFromPunches((punches || []).filter(p => p.staffId === staff.id && p.date === date), cfg);
  if (!day.inAt) {
    if (isOff(date, cfg)) return 'off';
    const today = isoDay(now);
    if (date === today && minsOf(now.toISOString()) < hm(cfg.shiftEnd)) return 'not_in';
    return date > today ? 'not_in' : 'absent';
  }
  if (day.pending) return 'flagged';
  if (day.outAt) return 'checked_out';
  return day.late ? 'late' : 'present';
}
export const STATUS_LABEL = { present: 'Present', late: 'Late', checked_out: 'Checked out', flagged: 'Flagged', absent: 'Absent', on_leave: 'On leave', off: 'Weekly off', not_in: 'Not in yet' };

export const isoDay = d => { const x = d instanceof Date ? d : new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

/**
 * Month summary per staff member (up to today for the current month).
 * @returns [{ staffId, name, present, late, half, absent, leave, hours, pending }]
 */
export function monthSummary({ staff, punches, leaves, month, S = {}, now = new Date() }) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const today = isoDay(now);
  return (staff || []).map(s => {
    const cfg = cfgOf(S, s);
    const mine = (punches || []).filter(p => p.staffId === s.id && String(p.date || '').startsWith(month));
    const o = { staffId: s.id, name: s.name || '', designation: s.designation || '', present: 0, late: 0, half: 0, absent: 0, leave: 0, hours: 0, pending: 0 };
    for (let d = 1; d <= last; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      if (date > today) break;
      if (onLeave(leaves, s.id, date)) { o.leave++; continue; }
      const day = dayFromPunches(mine.filter(p => p.date === date), cfg);
      if (!day.inAt) { if (!isOff(date, cfg) && date < today) o.absent++; continue; }
      o.present++; o.hours += day.hours;
      if (day.late) o.late++;
      if (day.half) o.half++;
      if (day.pending) o.pending++;
    }
    o.hours = r2(o.hours);
    return o;
  });
}

/**
 * Items waiting for an Admin / Supervisor: flagged punches, correction requests, and
 * missed check-outs (a past day with an in punch but no out).
 */
export function approvalQueue({ punches, staff, now = new Date(), S = {} }) {
  const today = isoDay(now);
  const out = [];
  (punches || []).filter(p => p.approval === 'pending').forEach(p => out.push({ kind: p.kind === 'correction' ? 'correction' : 'flagged', punch: p, staffId: p.staffId, date: p.date }));
  (staff || []).forEach(s => {
    const byDate = {};
    (punches || []).filter(p => p.staffId === s.id && p.date < today).forEach(p => (byDate[p.date] = byDate[p.date] || []).push(p));
    Object.entries(byDate).forEach(([date, ps]) => {
      const day = dayFromPunches(ps, cfgOf(S, s));
      if (day.inAt && !day.outAt && !ps.some(p => p.kind === 'correction' && p.type === 'out' && p.approval === 'pending') && !ps.some(p => p.missedOutAck))
        out.push({ kind: 'missed_out', staffId: s.id, date, inAt: day.inAt });
    });
  });
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** Day pay + overtime for a staff member (same rules as the Staff & Attendance payroll). */
export function computeStaffPay(staff, hours) {
  const std = N(staff.standardHours) || 8;
  const otAllowed = !!staff.otAllowed;
  const otHours = Math.max(0, +(hours - std).toFixed(2));
  const rate = N(staff.rate);
  const mode = staff.wageMode || 'daily';
  let base = 0, perHour = 0;
  if (mode === 'hourly') { perHour = rate; base = Math.min(hours, std) * rate; }
  else if (mode === 'monthly') { perHour = (rate / 30) / std; base = rate / 30; }
  else { perHour = std ? rate / std : 0; base = rate; }
  const otRate = N(staff.otRate) || +(perHour * 1.5).toFixed(2);
  const otPay = otAllowed ? +(otHours * otRate).toFixed(2) : 0;
  return { std, otHours: otAllowed ? otHours : 0, otRate, dayPay: +base.toFixed(2), otPay, totalPay: +(base + otPay).toFixed(2) };
}

// ── Who sees whose attendance ────────────────────────────────────────────────
/** Sees every staff member: owners / admins (full-access) and users given "View team staff attendance". */
export function canSeeTeam(user, isFull) {
  if (!user) return true;                         // solo owner, no Users & Roles yet
  if (isFull) return true;
  return !!(user.can_view_team_attendance || user.canViewTeamAttendance);
}
export const isSupervisor = role => /supervisor/i.test(String(role || ''));
/** Is this staff card the signed-in person's own? */
export const isOwnStaff = (s, user) => !!s && !!user && ((!!s.userId && (s.userId === user.supabaseId || s.userId === user.uid || s.userId === user.id)) || (!!s.userEmail && !!user.email && s.userEmail.toLowerCase() === String(user.email).toLowerCase()));
/** Sites (project ids) a supervisor is on: project.teamMembers holds Users & Roles ids. */
export const supervisorSites = (user, projects) => new Set((projects || []).filter(p => Array.isArray(p.teamMembers) && user && p.teamMembers.includes(user.id)).map(p => p.id));
/**
 * Staff ids this user may see. Returns null when they may see everyone.
 * Supervisor: staff assigned to any of their sites; everyone else: only their own card.
 */
export function visibleStaffIds(staffList, user, { isFull = false, projects = [] } = {}) {
  if (canSeeTeam(user, isFull)) return null;
  const sites = isSupervisor(user.role) ? supervisorSites(user, projects) : new Set();
  return new Set((staffList || []).filter(s => isOwnStaff(s, user) || staffSites(s, projects).some(x => sites.has(x.id)) || (s.projectId && sites.has(s.projectId))).map(s => s.id));
}
/** May approve / reject: full access, the team flag, or a supervisor for staff on their sites. */
export function canApprove(staff, user, ctx = {}) {
  if (canSeeTeam(user, ctx.isFull)) return !!(user == null || ctx.isFull || user.can_view_team_attendance || user.canViewTeamAttendance);
  if (!isSupervisor(user && user.role)) return false;
  const ids = visibleStaffIds([staff], user, ctx);
  return !!ids && ids.has(staff.id) && !isOwnStaff(staff, user);
}
