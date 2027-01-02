import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN, allTemplates, nextNo, runResult, holdState, safetyDays } from '../js/modules/checklistCalc.js';

test('built-in templates have unique ids and item ids', () => {
  assert.ok(BUILT_IN.length >= 8);
  assert.equal(new Set(BUILT_IN.map(t => t.id)).size, BUILT_IN.length);
  BUILT_IN.forEach(t => assert.equal(new Set(t.items.map(i => i.id)).size, t.items.length, t.name));
  assert.ok(BUILT_IN.every(t => ['quality', 'safety', 'task'].includes(t.kind)));
  const saved = [{ id: 'bt_rcc', name: 'Our pour card', kind: 'quality', items: [] }, { id: 'own1', name: 'X', kind: 'task', items: [] }, { id: 'gone', deleted: true }];
  const all = allTemplates(saved);
  assert.equal(all.find(t => t.id === 'bt_rcc').name, 'Our pour card');
  assert.ok(all.some(t => t.id === 'own1')); assert.ok(!all.some(t => t.id === 'gone'));
});

test('numbering and checklist result', () => {
  assert.equal(nextNo([{ refNo: 'IR-002' }, { refNo: 'IR-010' }]), 'IR-011');
  assert.equal(nextNo([]), 'IR-001');
  const t = { items: [{ id: 'a', mandatory: true }, { id: 'b', photo: true }, { id: 'c' }] };
  assert.equal(runResult(t, []).status, 'Incomplete');
  const r = runResult(t, [{ itemId: 'a', result: 'ok' }, { itemId: 'b', result: 'ok' }, { itemId: 'c', result: 'na' }]);
  assert.equal(r.status, 'Pass'); assert.equal(r.needPhoto.length, 1); assert.equal(r.score, 100);
  const f = runResult(t, [{ itemId: 'a', result: 'ok' }, { itemId: 'b', result: 'fail' }]);
  assert.equal(f.status, 'Fail'); assert.equal(f.score, 50);
});

test('hold point state and safety days', () => {
  assert.equal(holdState('t1', []).blocked, false);
  const ins = [{ activityId: 't1', status: 'Rejected', requestedAt: '2026-01-01' }, { activityId: 't1', status: 'Requested', requestedAt: '2026-01-03' }];
  assert.deepEqual([holdState('t1', ins).state, holdState('t1', ins).blocked], ['waiting', true]);
  ins.push({ activityId: 't1', status: 'Approved', requestedAt: '2026-01-04' });
  assert.equal(holdState('t1', ins).blocked, false);
  const d = safetyDays([{ projectId: 'p', kind: 'safety', date: '2026-01-09', status: 'Pass' }, { projectId: 'p', kind: 'safety', date: '2026-01-10', status: 'Fail' }], { projectId: 'p', today: '2026-01-10', days: 3 });
  assert.deepEqual(d.map(x => [x.date, x.done, x.fail]), [['2026-01-08', false, false], ['2026-01-09', true, false], ['2026-01-10', true, true]]);
});
