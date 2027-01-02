import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allottedDays, duration, validateSchedule, planVsActual, attendanceRows, isScheduled, activeOn, durationLabel } from '../js/modules/sitePlanCalc.js';

const loc = { id: 'L1', startDate: '2026-01-01', finishDate: '2026-01-10' };

test('allotted days are inclusive', () => {
  assert.equal(allottedDays(loc), 10);
  assert.equal(allottedDays({ startDate: '2026-01-05', finishDate: '2026-01-05' }), 1);
  assert.equal(allottedDays({ startDate: '2026-01-05', finishDate: '2026-01-01' }), 0);
});

test('days + hours convert at hours per day', () => {
  assert.deepEqual(duration(5, 3, 8), { totalHours: 43, workDays: 5.38, calDays: 6 });
  assert.equal(duration(0, 8, 8).calDays, 1);
  assert.equal(duration(2, 0, 10).calDays, 2);
  assert.equal(durationLabel(5, 3), '5d 3h');
});

test('schedule inside the window is accepted with its finish date', () => {
  const r = validateSchedule(loc, { start: '2026-01-03', days: 5, hours: 3 }, 8);
  assert.equal(r.ok, true);
  assert.equal(r.finish, '2026-01-08');
});

test('schedule before start, after finish or longer than the location is blocked', () => {
  assert.match(validateSchedule(loc, { start: '2025-12-31', days: 1 }).error, /before the location start/);
  const late = validateSchedule(loc, { start: '2026-01-08', days: 5 });
  assert.equal(late.ok, false); assert.equal(late.remaining, 3); assert.match(late.error, /Only 3 allotted days left/);
  assert.match(validateSchedule(loc, { start: '2026-01-01', days: 11 }).error, /more than the location’s 10 allotted days/);
  assert.match(validateSchedule(loc, { start: '2026-01-11', days: 1 }).error, /after the location finish/);
  assert.match(validateSchedule(loc, { start: '2026-01-02' }).error, /duration/);
  assert.match(validateSchedule({ name: 'x' }, { start: '2026-01-02', days: 1 }).error, /start and finish dates/);
  // exactly to the last day is fine
  assert.equal(validateSchedule(loc, { start: '2026-01-01', days: 10 }).ok, true);
});

test('plan vs actual totals, progress and status', () => {
  const act = { id: 'a', qty: 100, unit: 'Sqm', labour: [{ type: 'Mason', count: 2 }], machinery: [{ type: 'Mixer', count: 1, hours: 10 }], materials: [{ item: 'Cement', qty: 40, unit: 'Bag' }],
    schedule: { start: '2026-01-01', days: 4, hours: 0, finish: '2026-01-04' } };
  const actuals = [
    { activityId: 'a', date: '2026-01-01', qty: 20, labour: [{ type: 'Mason', count: 2 }], machinery: [{ type: 'Mixer', count: 1, hours: 3 }], materials: [{ item: 'Cement', qty: 9, unit: 'Bag' }] },
    { activityId: 'a', date: '2026-01-02', qty: 10, labour: [{ type: 'Mason', count: 1 }, { type: 'Helper', count: 2 }] },
    { activityId: 'b', date: '2026-01-02', qty: 999 },
  ];
  const r = planVsActual(act, actuals, '2026-01-02', 8);
  const row = k => r.rows.find(x => x.key === k);
  assert.deepEqual([row('qty').plan, row('qty').actual], [100, 30]);
  assert.deepEqual([row('lab:Mason').plan, row('lab:Mason').actual], [8, 3]);
  assert.deepEqual([row('lab:Helper').plan, row('lab:Helper').actual], [0, 2]);
  assert.deepEqual([row('mc:Mixer').plan, row('mc:Mixer').actual], [10, 3]);
  assert.deepEqual([row('mat:Cement').plan, row('mat:Cement').actual], [40, 9]);
  assert.equal(row('time').actual, 2);
  assert.equal(r.progress, 30);
  assert.equal(r.status, 'Delayed');            // 2 of 4 days gone (50%) but only 30% done
  assert.equal(planVsActual(act, actuals, '2026-01-01', 8).status, 'On Track');   // 20% vs 25% expected
  assert.equal(planVsActual(act, actuals, '2026-01-09', 8).status, 'Delayed');    // past finish
  assert.equal(planVsActual({ ...act, qty: 30 }, actuals, '2026-01-02', 8).status, 'Done');
});

test('attendance rows by trade, optionally one sub contractor', () => {
  const S = {
    labourMaster: [{ id: 'w1', trade: 'Mason', contractorId: 'g1' }, { id: 'w2', trade: 'Mason' }, { id: 'w3', trade: 'Helper', contractorId: 'g1' }],
    attendanceLogs: [{ labourId: 'w1', siteId: 'p', date: 'd', status: 'P' }, { labourId: 'w2', siteId: 'p', date: 'd', status: 'H' }, { labourId: 'w3', siteId: 'p', date: 'd', status: 'A' }, { labourId: 'w3', siteId: 'q', date: 'd', status: 'P' }],
  };
  assert.deepEqual(attendanceRows(S, 'p', 'd'), [{ type: 'Mason', count: 1.5, workerIds: ['w1', 'w2'] }]);
  assert.deepEqual(attendanceRows(S, 'p', 'd', 'g1'), [{ type: 'Mason', count: 1, workerIds: ['w1'] }]);
});

test('scheduled / active on a date', () => {
  const a = { schedule: { start: '2026-01-02', finish: '2026-01-04' } };
  assert.equal(isScheduled(a), true); assert.equal(isScheduled({ schedule: { start: '2026-01-02' } }), false);
  assert.equal(activeOn(a, '2026-01-04'), true); assert.equal(activeOn(a, '2026-01-05'), false);
});
