import test from 'node:test';
import assert from 'node:assert/strict';
import { criticalPath, autoSchedule, validateSchedule } from '../js/modules/sitePlanCalc.js';
import { baselineSnapshot, baselineVariance, milestoneStatus, lookahead, forecast } from '../js/modules/planCoreCalc.js';

const cal = { weekOff: [0], holidays: [{ date: '2026-12-25', name: 'Christmas' }] };
const loc = { id: 'L', name: 'Block A', startDate: '2026-12-21', finishDate: '2027-01-31' };
const T = (id, o = {}) => ({ id, projectId: 'p', locationId: 'L', name: id.toUpperCase(), planDays: 3, ...o });

test('critical path and auto-schedule skip Sundays and holidays', () => {
  const tasks = [T('a'), T('b', { deps: ['a'] })];
  const cp = criticalPath(tasks, [loc], { cal, from: '2026-12-21' });
  assert.equal(cp.rows.get('a').ef, '2026-12-23');
  assert.equal(cp.rows.get('b').es, '2026-12-24'); assert.equal(cp.rows.get('b').ef, '2026-12-28'); // 24, 26, 28
  const r = autoSchedule({ tasks, locations: [loc], today: '2026-12-20', cal });
  assert.deepEqual(r.scheduled.map(x => [x.start, x.finish]), [['2026-12-21', '2026-12-23'], ['2026-12-24', '2026-12-28']]);
  const v = validateSchedule(loc, { start: '2026-12-27', days: 2 }, 8, cal);
  assert.equal(v.ok, false); assert.match(v.error, /not a working day.*2026-12-28/);
  assert.equal(validateSchedule(loc, { start: '2026-12-24', days: 2 }, 8, cal).finish, '2026-12-26');
});

test('baseline variance shows slip in working days', () => {
  const tasks = [T('a', { schedule: { start: '2026-12-21', finish: '2026-12-23' } }), T('b', { deps: ['a'] })];
  const base = baselineSnapshot(tasks, [loc], { cal, today: '2026-12-21' });
  assert.equal(base.finish, '2026-12-28');
  const later = [T('a', { schedule: { start: '2026-12-21', finish: '2026-12-26' } }), T('b', { deps: ['a'] }), T('c')];
  const v = baselineVariance(base, later, [loc], { cal, today: '2026-12-21' });
  assert.equal(v.rows.find(r => r.id === 'a').slip, 2);   // 23 → 26 (24, 26 working; 25 holiday)
  assert.equal(v.projectSlip, 2);                          // 28 Dec → 30 Dec
  assert.ok(v.rows.find(r => r.id === 'c').added);
});

test('milestones', () => {
  const f = { a: '2026-12-23', b: '2026-12-29' };
  assert.equal(milestoneStatus({ target: '2026-12-28', deps: ['a', 'b'] }, { finishOf: id => f[id], today: '2026-12-21' }).status, 'At risk');
  assert.equal(milestoneStatus({ target: '2026-12-31', deps: ['a', 'b'] }, { finishOf: id => f[id], today: '2026-12-21' }).status, 'On track');
  assert.equal(milestoneStatus({ target: '2026-12-20', deps: ['a'] }, { finishOf: id => f[id], today: '2026-12-21' }).status, 'Missed');
  assert.equal(milestoneStatus({ target: '2026-12-20', doneOn: '2026-12-19', deps: [] }, { finishOf: () => '', today: '2026-12-21' }).status, 'Achieved');
});

test('look-ahead lists work in the window and labour per day', () => {
  const tasks = [T('a', { labour: [{ type: 'Mason', count: 2 }], materials: [{ item: 'Cement', qty: 40, unit: 'Bag' }], schedule: { start: '2026-12-21', finish: '2026-12-23' } }),
    T('b', { deps: ['a'], labour: [{ type: 'Mason', count: 3 }] }), T('z', { schedule: { start: '2027-01-20', finish: '2027-01-22' } })];
  const la = lookahead(tasks, [loc], { today: '2026-12-21', days: 7, cal });
  assert.deepEqual(la.items.map(i => i.id), ['a', 'b']);
  assert.equal(la.unscheduled, 1);
  assert.equal(la.days.find(d => d.date === '2026-12-25').off, true);
  assert.equal(la.peak.Mason, 3);
  assert.deepEqual(la.materials, [{ item: 'Cement', unit: 'Bag', qty: 40 }]);
  // a scheduled task that should have finished but has no progress stays on the list as overdue
  const late = lookahead([T('o', { schedule: { start: '2026-12-14', finish: '2026-12-16' } })], [loc], { today: '2026-12-21', days: 7, cal });
  assert.equal(late.items.length, 1); assert.equal(late.items[0].overdue, true);
});

test('forecast from progress rate', () => {
  const tasks = [T('a', { qty: 100, schedule: { start: '2026-12-21', finish: '2026-12-23', days: 3 } }), T('b', { deps: ['a'], qty: 10, schedule: { start: '2026-12-24', finish: '2026-12-28', days: 3 } })];
  // 2 working days in (21, 22), 40% done → 20%/day → 3 more days after 22nd: 23, 24, 26
  const actuals = [{ activityId: 'a', date: '2026-12-21', qty: 20 }, { activityId: 'a', date: '2026-12-22', qty: 20 }];
  const f = forecast(tasks, [loc], { today: '2026-12-22', cal, actuals });
  const a = f.tasks.find(x => x.id === 'a');
  assert.equal(a.forecastFinish, '2026-12-26'); assert.equal(a.slip, 2);
  assert.equal(f.plannedFinish, '2026-12-28');
  const b = f.tasks.find(x => x.id === 'b');
  assert.equal(b.forecastFinish, '2026-12-30'); assert.equal(b.slip, 2); assert.equal(b.why, 'Waits for late work before it');
  assert.equal(f.forecastFinish, '2026-12-30'); assert.equal(f.slip, 2);
});
