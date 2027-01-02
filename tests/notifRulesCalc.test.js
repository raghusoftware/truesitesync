import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, ruleOf, recipients, diffRecords, alertsFromDiff, sigOf, eventForLegacy, isStale, normSettings } from '../js/modules/notifRulesCalc.js';

const users = [
  { id: 'a1', name: 'Owner', email: 'o@x.in', role: 'Owner' },
  { id: 'a2', name: 'Admin', email: 'ad@x.in', role: 'Admin' },
  { id: 'e1', name: 'Site Eng A', email: 'e1@x.in', role: 'Engineer' },
  { id: 'e2', name: 'Site Eng B', email: 'e2@x.in', role: 'Engineer' },
  { id: 'c1', name: 'Accountant', email: 'c1@x.in', role: 'Accountant' },
  { id: 'x1', name: 'Left', email: 'x@x.in', role: 'Engineer', active: false },
];
const projects = [{ id: 'P1', teamMembers: ['e1'] }, { id: 'P2', teamMembers: ['e2'] }];
const isAdmin = u => ['Owner', 'Admin', 'CEO'].includes(u.role);
const ids = l => l.map(u => u.id).sort();

test('every event has a group and label; keys are unique', () => {
  const keys = EVENTS.map(e => e.key);
  assert.equal(new Set(keys).size, keys.length);
  EVENTS.forEach(e => assert.ok(e.group && e.label, e.key));
});

test('defaults: admins only, rule on unless the event is off by default', () => {
  const S = normSettings(null);
  assert.equal(ruleOf(S, 'dpr').on, true);
  assert.equal(ruleOf(S, 'fuel').on, false);
  assert.deepEqual(ids(recipients({ S, event: 'dpr', users, projects, isAdmin })), ['a1', 'a2']);
});

test('picked users are added; actor and inactive users are skipped', () => {
  const S = normSettings({ rules: { dpr: { on: true, users: ['c1', 'x1'] } } });
  assert.deepEqual(ids(recipients({ S, event: 'dpr', users, projects, isAdmin, actor: users[0] })), ['a2', 'c1']);
});

test('site users only hear about their own project; users with no project hear everything', () => {
  const S = normSettings({ rules: { attendance: { users: ['e1', 'e2', 'c1'] } } });
  assert.deepEqual(ids(recipients({ S, event: 'attendance', users, projects, isAdmin, projectId: 'P1' })), ['a1', 'a2', 'c1', 'e1']);
  assert.deepEqual(ids(recipients({ S, event: 'attendance', users, projects, isAdmin, projectId: 'P2' })), ['a1', 'a2', 'c1', 'e2']);
});

test('switching an event off sends nothing, even to admins', () => {
  const S = normSettings({ rules: { dpr: { on: false } } });
  assert.equal(recipients({ S, event: 'dpr', users, projects, isAdmin }).length, 0);
});

test('requester is told for decided events only', () => {
  const S = normSettings({});
  assert.ok(ids(recipients({ S, event: 'mr_decided', users, projects, isAdmin, extra: ['e1'], projectId: 'P1' })).includes('e1'));
  assert.ok(!ids(recipients({ S, event: 'dpr', users, projects, isAdmin, extra: ['e1'], projectId: 'P1' })).includes('e1'));
});

test('diff: new records and status changes', () => {
  const prev = new Map([['m1', sigOf('materialRequests', { status: 'pending' })]]);
  const arr = [{ id: 'm1', status: 'Approved', mrNo: 'MR-001', projectId: 'P1', createdById: 'e1' }, { id: 'm2', status: 'pending' }];
  const d = diffRecords('materialRequests', prev, arr);
  assert.equal(d.created.length, 1);
  assert.equal(d.changed.length, 1);
  const a = alertsFromDiff('materialRequests', d, {});
  assert.equal(a.length, 1);
  assert.equal(a[0].event, 'mr_decided');
  assert.match(a[0].title, /MR-001 approved/);
  assert.deepEqual(a[0].extra, ['e1']);
});

test('one alert per save per project, with totals', () => {
  const now = Date.now();
  const d = { created: [
    { id: 'p1', amount: 5000, clientId: 'C', projectId: 'P1', createdAt: now },
    { id: 'p2', amount: 2500, clientId: 'C', projectId: 'P1', createdAt: now },
    { id: 'p3', amount: 100, clientId: 'C', projectId: 'P2', createdAt: now },
  ], changed: [] };
  const ctx = { clientName: () => 'Client', projName: id => id };
  const a = alertsFromDiff('paymentsIn', d, ctx, now);
  assert.equal(a.length, 2);
  assert.match(a.find(x => x.projectId === 'P1').title, /₹7,500/);
});

test('old records (imports, migrations) never fire', () => {
  const now = Date.now();
  assert.equal(isStale({ createdAt: now - 60 * 60000 }, now), true);
  assert.equal(isStale({ createdAt: now - 60000 }, now), false);
  assert.equal(isStale({}, now), false);
  const a = alertsFromDiff('sitePhotos', { created: [{ id: 's', createdAt: now - 3600000 }], changed: [] }, { projName: () => '' }, now);
  assert.equal(a.length, 0);
});

test('expense alert only above the limit; GRN short delivery wording', () => {
  const now = Date.now();
  const ctx = { S: { expenseLimit: 10000 }, projName: () => 'Site', matName: () => 'Cement', vendorName: () => 'V' };
  assert.equal(alertsFromDiff('expenses', { created: [{ id: 'x', amount: 9000, createdAt: now }], changed: [] }, ctx, now).length, 0);
  assert.equal(alertsFromDiff('expenses', { created: [{ id: 'y', amount: 12000, createdAt: now }], changed: [] }, ctx, now).length, 1);
  const g = alertsFromDiff('grnRecords', { created: [{ id: 'g', name: 'Cement', qty: 80, expectedQty: 100, unit: 'bag', poNo: 'PO-7', createdAt: now }], changed: [] }, ctx, now);
  assert.match(g[0].title, /Short delivery/);
  assert.match(g[0].body, /80 bag of 100/);
});

test('task assignment tells the assigned engineer', () => {
  const now = Date.now();
  const prev = new Map([['t1', sigOf('planActivities', { engineerId: '' })]]);
  const d = diffRecords('planActivities', prev, [{ id: 't1', name: 'Plaster', schedule: { engineerId: 'e1', start: '2027-01-05' }, projectId: 'P1' }]);
  const a = alertsFromDiff('planActivities', d, { userName: () => 'Site Eng A' }, now);
  assert.equal(a[0].event, 'task_assigned');
  assert.deepEqual(a[0].extra, ['e1']);
});

test('older direct calls map to the right event', () => {
  assert.equal(eventForLegacy({ type: 'attendance', title: 'Attendance needs approval' }), 'staff_approval');
  assert.equal(eventForLegacy({ type: 'attendance', title: 'Attendance marked' }), 'attendance');
  assert.equal(eventForLegacy({ type: 'purchase', title: 'Material request MR-1' }), 'mr_raised');
  assert.equal(eventForLegacy({ type: 'approval', title: 'Leave request' }), 'leave_request');
  assert.equal(eventForLegacy({ type: 'alert', title: 'GP-3 not returned' }), 'stock_alert');
  assert.equal(eventForLegacy({ type: 'alert', title: 'JCB: Oil change overdue' }), 'service_due');
  assert.equal(eventForLegacy({ type: 'alert', title: 'Labour licence expires in 10 days' }), 'compliance');
  assert.equal(eventForLegacy({ type: 'alert', title: 'Block A finishing 6 days late' }), 'delay_alert');
  assert.equal(eventForLegacy({ type: 'event', title: 'Saved' }), 'activity');
});

import { attendanceSummary } from '../js/modules/notifRulesCalc.js';
test('labour attendance is batched into one summary per site and day', () => {
  const prev = new Map();
  const arr = [
    { id: 'a1', date: '2027-01-02', siteId: 'P1', labourId: 'w1', status: 'P', ot: 2 },
    { id: 'a2', date: '2027-01-02', siteId: 'P1', labourId: 'w2', status: 'A' },
    { id: 'a3', date: '2027-01-02', siteId: 'P2', labourId: 'w3', status: 'P' },
  ];
  const a = alertsFromDiff('attendanceLogs', diffRecords('attendanceLogs', prev, arr), {});
  assert.equal(a.length, 2);
  assert.ok(a.every(x => x.batch && x.event === 'attendance'));
  const s = attendanceSummary(arr, 'P1', '2027-01-02');
  assert.equal(s.total, 2);
  assert.equal(s.text, '1 present · 1 absent · OT 2h');
});

test('staff check-in: on-time goes to attendance, late to late, pending to neither', () => {
  const now = Date.now();
  const ctx = { staffName: () => 'Ravi', isLate: r => r.late };
  const d = { created: [{ id: 'p1', type: 'in', at: '2027-01-02T09:05:00', late: false, createdAt: now }, { id: 'p2', type: 'in', at: '2027-01-02T10:30:00', late: true, createdAt: now }, { id: 'p3', type: 'in', approval: 'pending', createdAt: now }], changed: [] };
  const a = alertsFromDiff('staffPunches', d, ctx, now);
  assert.deepEqual(a.map(x => x.event).sort(), ['attendance', 'staff_late']);
});
