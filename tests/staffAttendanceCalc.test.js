import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS, faceDistance, matchFace, staffSites, evalGeofence, decidePunch, dayFromPunches,
  boardStatus, monthSummary, approvalQueue, visibleStaffIds, canApprove, computeStaffPay,
} from '../js/modules/staffAttendanceCalc.js';

const projects = [
  { id: 'p1', name: 'Hazira', siteGps: { lat: 21.1, lng: 72.6, radius: 200 }, teamMembers: ['ru-sup'] },
  { id: 'p2', name: 'Dahej', teamMembers: [] },
];
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00`).toISOString();
const P = (o) => ({ approval: 'auto', kind: 'punch', ...o });

test('face match: distance and threshold', () => {
  const a = new Array(128).fill(0), b = new Array(128).fill(0); b[0] = 0.3;
  assert.equal(faceDistance(a, b), 0.3);
  assert.equal(matchFace(a, { descriptors: [b] }).matched, true);
  const far = new Array(128).fill(0.1);
  assert.equal(matchFace(far, { descriptors: [a] }).matched, false);   // √(128 × 0.01) ≈ 1.13
  assert.equal(matchFace(a, { descriptors: [] }).matched, false);
});

test('geofence: inside, outside, poor accuracy, no fence, no gps', () => {
  const sites = staffSites({ siteIds: ['p1', 'p2'] }, projects);
  assert.equal(sites.length, 2);
  assert.equal(evalGeofence({ gps: { lat: 21.1005, lng: 72.6, acc: 10 }, sites }).status, 'inside');   // ≈ 56 m
  const out = evalGeofence({ gps: { lat: 21.11, lng: 72.6, acc: 10 }, sites });                        // ≈ 1.1 km
  assert.equal(out.status, 'outside'); assert.ok(out.distance > 1000); assert.equal(out.siteId, 'p1');
  assert.equal(evalGeofence({ gps: { lat: 21.1, lng: 72.6, acc: 450 }, sites }).status, 'poor_accuracy');
  assert.equal(evalGeofence({ gps: { lat: 1, lng: 1, acc: 5 }, sites: staffSites({ siteIds: ['p2'] }, projects) }).status, 'no_fence');
  assert.equal(evalGeofence({ gps: null, sites }).status, 'no_gps');
});

test('decidePunch: face rules, strict geofence, remark → pending', () => {
  const inside = { status: 'inside' }, outside = { status: 'outside', msg: 'Outside geofence' };
  assert.deepEqual([decidePunch({ face: 'matched', geo: inside }).ok, decidePunch({ face: 'matched', geo: inside }).approval], [true, 'auto']);
  assert.equal(decidePunch({ face: 'mismatch', geo: inside }).ok, false);
  assert.equal(decidePunch({ face: 'not_enrolled', geo: inside }).ok, false);
  const noRemark = decidePunch({ face: 'matched', geo: outside });
  assert.equal(noRemark.ok, false); assert.equal(noRemark.needRemark, true);
  const withRemark = decidePunch({ face: 'matched', geo: outside, remark: 'Client office meeting' });
  assert.deepEqual([withRemark.ok, withRemark.approval], [true, 'pending']);
  assert.equal(decidePunch({ face: 'matched', geo: outside, remark: 'x', cfg: { ...DEFAULTS, strictGeofence: true } }).ok, false);
  const desk = decidePunch({ face: 'no_camera', geo: { status: 'no_gps' }, remark: 'Office PC' });
  assert.equal(desk.approval, 'pending'); assert.equal(desk.reasons.length, 2);
  // face check could not load (offline browser): never auto-approved, needs a remark
  const off = decidePunch({ face: 'unavailable', geo: { status: 'inside' } });
  assert.equal(off.ok, false); assert.equal(off.needRemark, true);
  assert.equal(decidePunch({ face: 'unavailable', geo: { status: 'inside' }, remark: 'No signal' }).approval, 'pending');
});

test('day from punches: hours, late, half day, rejected / unapproved corrections ignored', () => {
  const d = '2026-12-14';
  const day = dayFromPunches([P({ type: 'in', at: at(d, '09:25'), date: d }), P({ type: 'out', at: at(d, '18:25'), date: d })]);
  assert.equal(day.hours, 9); assert.equal(day.late, true); assert.equal(day.lateMin, 25); assert.equal(day.half, false);
  // 2026-12-20 is a Sunday (weekly off): coming in at 11:00 is not a late mark
  assert.equal(dayFromPunches([P({ type: 'in', at: at('2026-12-20', '11:00'), date: '2026-12-20' })]).late, false);
  const half = dayFromPunches([P({ type: 'in', at: at(d, '09:00'), date: d }), P({ type: 'out', at: at(d, '12:00'), date: d })]);
  assert.equal(half.half, true); assert.equal(half.late, false);
  const rej = dayFromPunches([P({ type: 'in', at: at(d, '09:00'), approval: 'rejected' })]);
  assert.equal(rej.inAt, null);
  const corr = dayFromPunches([P({ type: 'in', at: at(d, '09:00') }), P({ type: 'out', at: at(d, '17:00'), kind: 'correction', approval: 'pending' })]);
  assert.equal(corr.outAt, null);
  const ok = dayFromPunches([P({ type: 'in', at: at(d, '09:00') }), P({ type: 'out', at: at(d, '17:00'), kind: 'correction', approval: 'approved' })]);
  assert.equal(ok.hours, 8);
});

test('board status and month summary', () => {
  const s = { id: 's1', name: 'Amit' };
  const now = new Date('2026-12-16T15:00:00');
  const punches = [
    P({ staffId: 's1', type: 'in', date: '2026-12-14', at: at('2026-12-14', '09:00') }), P({ staffId: 's1', type: 'out', date: '2026-12-14', at: at('2026-12-14', '18:00') }),
    P({ staffId: 's1', type: 'in', date: '2026-12-15', at: at('2026-12-15', '09:40') }), P({ staffId: 's1', type: 'out', date: '2026-12-15', at: at('2026-12-15', '12:40') }),
    P({ staffId: 's1', type: 'in', date: '2026-12-16', at: at('2026-12-16', '09:05'), approval: 'pending', reasons: ['Outside geofence'] }),
  ];
  const leaves = [{ staffId: 's1', date: '2026-12-11' }];
  assert.equal(boardStatus({ staff: s, date: '2026-12-14', punches, leaves, now }), 'checked_out');
  assert.equal(boardStatus({ staff: s, date: '2026-12-16', punches, leaves, now }), 'flagged');
  assert.equal(boardStatus({ staff: s, date: '2026-12-11', punches, leaves, now }), 'on_leave');
  assert.equal(boardStatus({ staff: s, date: '2026-12-13', punches, leaves, now }), 'off');      // Sunday
  assert.equal(boardStatus({ staff: s, date: '2026-12-12', punches, leaves, now }), 'absent');
  const [m] = monthSummary({ staff: [s], punches, leaves, month: '2026-12', now });
  assert.equal(m.present, 3); assert.equal(m.late, 1); assert.equal(m.half, 1); assert.equal(m.leave, 1); assert.equal(m.pending, 1);
  assert.equal(m.hours, 12);
  // Dec 1–15, minus 2 Sundays (6, 13), 1 leave, 2 present days → 10 absent (today not counted)
  assert.equal(m.absent, 10);
});

test('approval queue: flagged punches and missed check-out', () => {
  const s = { id: 's1', name: 'Amit' };
  const punches = [
    P({ id: 'a', staffId: 's1', type: 'in', date: '2026-12-14', at: at('2026-12-14', '09:00') }),
    P({ id: 'b', staffId: 's1', type: 'in', date: '2026-12-16', at: at('2026-12-16', '09:00'), approval: 'pending' }),
  ];
  const q = approvalQueue({ punches, staff: [s], now: new Date('2026-12-16T12:00:00') });
  assert.deepEqual(q.map(x => x.kind).sort(), ['flagged', 'missed_out']);
});

test('visibility: engineers and supervisors see only their own; management sees all', () => {
  const staff = [
    { id: 's1', userId: 'auth-amit', siteIds: ['p1'] },
    { id: 's2', userId: 'auth-bina', siteIds: ['p2'] },
    { id: 's3', userId: 'auth-sup', siteIds: ['p1'] },
  ];
  const ctx = { isFull: false, projects };
  assert.deepEqual([...visibleStaffIds(staff, { id: 'ru-amit', supabaseId: 'auth-amit', role: 'Engineer' }, ctx)], ['s1']);
  // a supervisor on site p1 still sees only their own card (team views are for management)
  assert.deepEqual([...visibleStaffIds(staff, { id: 'ru-sup', supabaseId: 'auth-sup', role: 'Site Supervisor' }, ctx)], ['s3']);
  assert.equal(visibleStaffIds(staff, { id: 'x', role: 'Accountant', can_view_team_attendance: true }, ctx), null);
  assert.equal(visibleStaffIds(staff, { id: 'x', role: 'Admin' }, { ...ctx, isFull: true }), null);
  const sup = { id: 'ru-sup', supabaseId: 'auth-sup', role: 'Site Supervisor' };
  assert.equal(canApprove(staff[0], sup, ctx), false);   // supervisors don't approve
  assert.equal(canApprove(staff[0], { id: 'x', role: 'Accountant', can_view_team_attendance: true }, ctx), true);
  assert.equal(canApprove(staff[0], { id: 'x', role: 'Admin' }, { ...ctx, isFull: true }), true);
  assert.equal(canApprove(staff[0], { id: 'ru-amit', supabaseId: 'auth-amit', role: 'Engineer' }, ctx), false);
});

test('pay: same rules as before (daily, OT)', () => {
  const p = computeStaffPay({ rate: 800, standardHours: 8, otAllowed: true }, 10);
  assert.deepEqual([p.dayPay, p.otHours, p.otPay, p.totalPay], [800, 2, 300, 1100]);
});
