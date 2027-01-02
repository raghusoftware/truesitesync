import test from 'node:test';
import assert from 'node:assert/strict';
import { taskTree, leafPreds, criticalPath, autoSchedule, planCalDays } from '../js/modules/sitePlanCalc.js';

const L = [{ id: 'L1', startDate: '2027-01-04', finishDate: '2027-01-20' }];
const T = (id, o = {}) => ({ id, locationId: 'L1', name: id, planDays: 2, deps: [], ...o });

test('tree: leaves, parents, preds through parents', () => {
  const tasks = [T('P', { planDays: 0 }), T('a', { parentId: 'P' }), T('b', { parentId: 'P', deps: ['a'] }), T('c', { deps: ['P'] }), T('d', { parentId: 'X' })];
  const tr = taskTree(tasks);
  assert.equal(tr.isLeaf('P'), false); assert.deepEqual(tr.leavesOf('P').sort(), ['a', 'b']);
  assert.deepEqual(leafPreds('c', tr).sort(), ['a', 'b']);          // after all of P's subtasks
  assert.deepEqual(leafPreds('b', tr), ['a']);
  // a parent's own deps apply to its subtasks
  const t2 = taskTree([T('Q', { deps: ['z'] }), T('q1', { parentId: 'Q' }), T('z')]);
  assert.deepEqual(leafPreds('q1', t2), ['z']);
  assert.deepEqual(tr.ordered().map(x => x.task.id + x.depth), ['P0', 'a1', 'b1', 'c0', 'd0']);   // orphan parent → top level
  assert.equal(planCalDays({ planDays: 1, planHours: 4 }, 8), 2);
});

test('critical path: longest chain is critical, side task has float', () => {
  // a(2) → b(3) → d(1);  c(1) → d   ⇒ a,b,d critical; c has float
  const tasks = [T('a'), T('b', { planDays: 3, deps: ['a'] }), T('c', { planDays: 1 }), T('d', { planDays: 1, deps: ['b', 'c'] })];
  const cp = criticalPath(tasks, L);
  const r = id => cp.rows.get(id);
  assert.equal(r('a').es, '2027-01-04'); assert.equal(r('b').es, '2027-01-06'); assert.equal(r('d').es, '2027-01-09');
  assert.equal(cp.finish, '2027-01-09');
  assert.deepEqual(['a', 'b', 'c', 'd'].map(id => r(id).critical), [true, true, false, true]);
  assert.equal(r('c').float, 4);
  assert.deepEqual(cp.path, ['a', 'b', 'd']);
  // a scheduled task keeps its dates and pushes its successors
  const s = criticalPath([T('a', { schedule: { start: '2027-01-10', finish: '2027-01-11' } }), T('b', { deps: ['a'] })], L);
  assert.equal(s.rows.get('b').es, '2027-01-12');
  // cycles are reported
  assert.deepEqual(criticalPath([T('x', { deps: ['y'] }), T('y', { deps: ['x'] })], L).cycle.sort(), ['x', 'y']);
});

test('auto-schedule: dependencies, priority, labour capacity, location window', () => {
  const lab = n => [{ type: 'Mason', count: n }];
  const tasks = [
    T('low', { priority: 'Low', labour: lab(3), engineerId: 'e1' }),
    T('high', { priority: 'High', labour: lab(3) }),
    T('after', { deps: ['high'], planDays: 1 }),
    T('long', { planDays: 30 }),
    T('nodur', { planDays: 0 }),
  ];
  const out = autoSchedule({ tasks, locations: L, capacity: { mason: 4 }, today: '2027-01-01' });
  const at = id => out.scheduled.find(x => x.id === id);
  assert.equal(at('high').start, '2027-01-04');            // High first, from the location start
  assert.equal(at('low').start, '2027-01-06');             // waits: only 4 masons, high uses 3
  assert.equal(at('low').engineerId, 'e1');                // engineer from the plan
  assert.equal(at('after').start, '2027-01-06');           // right after its predecessor
  assert.match(out.skipped.find(x => x.id === 'long').reason, /30 days/);
  assert.match(out.skipped.find(x => x.id === 'nodur').reason, /No duration/);
  // never before today
  assert.equal(autoSchedule({ tasks: [T('t')], locations: L, today: '2027-01-10' }).scheduled[0].start, '2027-01-10');
  // a task whose predecessor can't be scheduled is skipped with the reason
  const w = autoSchedule({ tasks: [T('big', { planDays: 40 }), T('next', { deps: ['big'] })], locations: L, today: '2027-01-01' });
  assert.match(w.skipped.find(x => x.id === 'next').reason, /Waits for big/);
  // not enough labour before the location finishes
  const s = autoSchedule({ tasks: [T('m', { labour: lab(9) })], locations: L, capacity: { mason: 4 }, today: '2027-01-01' });
  assert.match(s.skipped[0].reason, /Not enough mason/);
});

test('link types and lag: SS, FF and FS with lag', async () => {
  const { criticalPath } = await import('../js/modules/sitePlanCalc.js');
  const loc = { id: 'L', startDate: '2026-01-05', finishDate: '2026-03-31' };
  const base = { locationId: 'L', planHours: 0 };
  const tasks = [
    { id: 'a', name: 'A', planDays: 5, ...base },
    { id: 'b', name: 'B', planDays: 3, deps: ['a'], depLinks: { a: { type: 'SS', lag: 2 } }, ...base },
    { id: 'c', name: 'C', planDays: 2, deps: ['a'], depLinks: { a: { type: 'FF', lag: 1 } }, ...base },
    { id: 'd', name: 'D', planDays: 1, deps: ['a'], depLinks: { a: { type: 'FS', lag: 3 } }, ...base },
  ];
  const cp = criticalPath(tasks, [loc], {});
  const r = id => cp.rows.get(id);
  assert.equal(r('a').es, '2026-01-05'); assert.equal(r('a').ef, '2026-01-09');
  assert.equal(r('b').es, '2026-01-07');          // start 2 days after A starts
  assert.equal(r('c').ef, '2026-01-10');          // finish 1 day after A finishes
  assert.equal(r('d').es, '2026-01-13');          // 3 days gap after A finishes
  assert.equal(cp.finish, '2026-01-13');
  assert.equal(r('d').critical, true); assert.equal(r('a').critical, true);
  assert.ok(r('b').float > 0);
});

test('WBS codes follow location and task order', async () => {
  const { wbsCodes } = await import('../js/modules/sitePlanCalc.js');
  const locs = [{ id: 'L2', name: 'B', startDate: '2026-02-01' }, { id: 'L1', name: 'A', startDate: '2026-01-01' }];
  const t = [{ id: 'x', locationId: 'L1' }, { id: 'x1', locationId: 'L1', parentId: 'x' }, { id: 'x2', locationId: 'L1', parentId: 'x' }, { id: 'y', locationId: 'L1' }, { id: 'z', locationId: 'L2' }];
  const w = wbsCodes(t, locs);
  assert.deepEqual(['x', 'x1', 'x2', 'y', 'z'].map(id => w.get(id)), ['1.1', '1.1.1', '1.1.2', '1.2', '2.1']);
});
