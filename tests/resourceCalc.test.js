import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlap, clashes, clashesOf, allocCheck, resourceDays } from '../js/modules/resourceCalc.js';

const T = (id, s, f, extra = {}) => ({ id, name: id.toUpperCase(), projectId: 'p1', schedule: { start: s, finish: f }, ...extra });
const lm = [{ id: 'w1', trade: 'Mason', projectId: 'p1' }, { id: 'w2', trade: 'Mason', projectId: 'p1' }, { id: 'w3', trade: 'Helper', projectId: 'p1' }, { id: 'w9', trade: 'Mason', projectId: 'p1', status: 'Settled' }];

test('overlap and clashes', () => {
  assert.deepEqual(overlap(T('a', '2026-12-21', '2026-12-24'), T('b', '2026-12-23', '2026-12-28')), ['2026-12-23', '2026-12-24']);
  assert.equal(overlap(T('a', '2026-12-21', '2026-12-22'), T('b', '2026-12-23', '2026-12-28')), null);
  const tasks = [T('a', '2026-12-21', '2026-12-24', { alloc: { workers: ['w1'], machines: ['m1'] } }), T('b', '2026-12-23', '2026-12-28', { alloc: { workers: ['w1', 'w2'], machines: [] } }),
    T('c', '2026-12-26', '2026-12-30', { alloc: { workers: ['w2'], machines: ['m1'] } }), { id: 'u', alloc: { workers: ['w1'] } }];
  const c = clashes(tasks);
  assert.equal(c.length, 2);
  assert.deepEqual(c.map(x => `${x.kind}:${x.id}:${x.a}-${x.b}`).sort(), ['workers:w1:a-b', 'workers:w2:b-c']);
  assert.equal(clashesOf('b', c).length, 2);
});

test('allocation check: busy, machine down, labour short', () => {
  const others = [T('o', '2026-12-22', '2026-12-23', { alloc: { workers: ['w1'], machines: ['m1'] } })];
  const r = allocCheck(T('n', '2026-12-21', '2026-12-25', { labour: [{ type: 'Mason', count: 2 }, { type: 'Helper', count: 1 }] }), { workers: ['w1', 'w3'], machines: ['m1', 'm2'] },
    { tasks: others, labourMaster: lm, equipment: [{ id: 'm2', status: 'UNDER_REPAIR' }] });
  assert.equal(r.busy.length, 2); assert.equal(r.busy[0].taskName, 'O');
  assert.deepEqual(r.down, ['m2']);
  assert.deepEqual(r.short, [{ type: 'Mason', need: 2, have: 1 }]);
});

test('resource days: need vs allocated vs available, days off skipped', () => {
  const cal = { weekOff: [0], holidays: [] };   // 2026-12-27 is a Sunday
  const tasks = [T('a', '2026-12-26', '2026-12-28', { labour: [{ type: 'Mason', count: 3 }], alloc: { workers: ['w1'] } }), T('b', '2026-12-28', '2026-12-29', { labour: [{ type: 'mason', count: 1 }] })];
  const r = resourceDays(tasks, { from: '2026-12-26', days: 4, cal, labourMaster: lm, projectId: 'p1' });
  assert.equal(r.days[1].off, true);
  const d28 = r.days[2].trades.mason;
  assert.deepEqual([d28.need, d28.allocated, d28.available, d28.over, d28.unalloc], [4, 1, 2, true, 3]);
  assert.equal(r.trades[0].name, 'Mason'); assert.equal(r.trades[0].peak, 4); assert.equal(r.trades[0].overDays, 2);
});
