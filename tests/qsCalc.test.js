import test from 'node:test';
import assert from 'node:assert/strict';
import * as Q from '../js/modules/qsCalc.js';

test('lab test results from parameters', () => {
  const t = { kind: 'Reinforcement steel', dueOn: '2026-12-10', params: [{ name: 'YS', min: 500, value: 545 }, { name: 'El', min: 14.5, value: '' }] };
  assert.equal(Q.testResult(t, '2026-12-05'), 'Pending');
  assert.equal(Q.testResult(t, '2026-12-11'), 'Overdue');
  t.params[1].value = 16; assert.equal(Q.testResult(t, '2026-12-11'), 'Pass');
  t.params[1].value = 12; assert.equal(Q.testResult(t), 'Fail');
  assert.equal(Q.testResult({ params: [], result: 'Pass' }), 'Pass');
  assert.equal(Q.paramPass({ min: -7, max: 7, value: -8 }), false);
  const s = Q.slumpStats([{ kind: 'Concrete slump', params: [{ min: 75, max: 125, value: 100 }] }, { kind: 'Concrete slump', params: [{ min: 75, max: 125, value: 140 }] }]);
  assert.deepEqual(s, { count: 2, fail: 1, avg: 120 });
});

test('CAPA steps need actions and an independent verifier', () => {
  const c = { status: 'Open', owner: 'Ravi' };
  assert.match(Q.checkCapa(c, 'Action done'), /corrective/);
  c.corrective = 'Re-did cover blocks'; c.status = 'Action done';
  assert.match(Q.checkCapa(c, 'Verified', { by: 'Ravi' }), /other than/);
  assert.equal(Q.checkCapa(c, 'Verified', { by: 'QA Head' }), '');
  c.status = 'Verified'; assert.match(Q.checkCapa(c, 'Closed'), /preventive/);
  c.preventive = 'Cover block checklist before pour'; assert.equal(Q.checkCapa(c, 'Closed'), '');
  assert.equal(Q.capaOverdue({ status: 'Open', dueOn: '2026-12-01' }, '2026-12-02'), true);
});

test('permits: issue checks, state, clashes', () => {
  const p = { kind: 'Confined space', issuer: 'A', receiver: 'B', from: '2026-12-20T08:00', to: '2026-12-20T22:00', precautions: [{ done: true }], gasTest: { o2: 20.9, lel: 0 } };
  assert.match(Q.checkIssue(p), /12 hours/);
  p.to = '2026-12-20T17:00'; assert.equal(Q.checkIssue(p), '');
  p.gasTest.o2 = 18; assert.match(Q.checkIssue(p), /Gas test/);
  p.status = 'Active';
  assert.equal(Q.permitState(p, '2026-12-20T07:00'), 'scheduled');
  assert.equal(Q.permitState(p, '2026-12-20T12:00'), 'active');
  assert.equal(Q.permitState(p, '2026-12-20T18:00'), 'expired');
  p.extensions = [{ to: '2026-12-20T19:00' }]; assert.equal(Q.permitState(p, '2026-12-20T18:00'), 'active');
  const other = { id: 'x', status: 'Active', location: 'Tank 2 ', from: '2026-12-20T16:00', to: '2026-12-20T20:00' };
  assert.equal(Q.permitClashes([other], { id: 'y', location: 'tank 2', from: '2026-12-20T08:00', to: '2026-12-20T17:00' }).length, 1);
  assert.equal(Q.permitClashes([other], { id: 'y', location: 'Tank 3', from: '2026-12-20T08:00', to: '2026-12-20T17:00' }).length, 0);
});

test('PPE inspection summary and report rows', () => {
  const insp = { id: 'i', projectId: 'p', date: '2026-12-20', rows: [{ workerId: 'w1', name: 'A', items: { helmet: 'Y', safetyShoes: 'N', harness: 'NA' } }, { workerId: 'w2', name: 'B', items: { helmet: 'Y', safetyShoes: 'Y' }, action: '' }] };
  assert.deepEqual(Q.ppeSummary(insp), { workers: 2, nonCompliant: 1, pct: 75, open: 1 });
  const R = Q.ppeReportRows(insp);
  assert.equal(R[0].safetyShoes, 'No'); assert.equal(R[0].harness, 'N/A'); assert.equal(R[0].helmet, 'Yes');
});

test('JSA risk and approval check', () => {
  assert.equal(Q.riskLevel(Q.riskScore(4, 4)), 'High'); assert.equal(Q.riskLevel(8), 'Medium'); assert.equal(Q.riskLevel(3), 'Low');
  const j = { steps: [{ step: 'Erect scaffold', hazard: 'Fall', l: 4, s: 5, controls: '', rl: 2, rs: 5 }] };
  assert.match(Q.checkJsa(j), /control/);
  j.steps[0].controls = 'Harness, trained erectors'; assert.equal(Q.checkJsa(j), '');
  j.steps[0].rl = 3; assert.match(Q.checkJsa(j), /still High/);
  assert.equal(Q.jsaMax(j), 20);
});

test('safety audit weighted score', () => {
  const a = { sections: [{ name: 'H', weight: 10, items: [{ q: 'a', score: 2 }, { q: 'b', score: 2 }] }, { name: 'W', weight: 30, items: [{ q: 'c', score: 0 }, { q: 'd', score: 2 }, { q: 'e', score: null }] }] };
  const s = Q.auditScore(a);
  assert.equal(s.pct, 63); // (100×10 + 50×30)/40 = 62.5
  assert.equal(s.grade, 'Poor'); assert.deepEqual(s.fails, ['W: c']);
});

test('compliance expiry and renewal', () => {
  const c = { kind: 'Operator / driver licence', expiry: '2027-01-10', remindDays: 30, ref: 'DL1' };
  assert.equal(Q.complianceState(c, '2026-12-20').state, 'soon');
  assert.equal(Q.complianceState(c, '2027-01-11').state, 'expired');
  assert.match(Q.renew(c, { expiry: '2027-01-01' }), /after/);
  assert.equal(Q.renew(c, { expiry: '2032-01-10', ref: 'DL2', on: '2026-12-20', by: 'me' }), '');
  assert.equal(c.renewals.length, 1); assert.equal(c.ref, 'DL2');
  assert.equal(Q.complianceList([c, { expiry: '2026-01-01' }], '2026-12-20')[0].state, 'expired');
  assert.equal(Q.nextNo([{ permitNo: 'PTW-009' }], 'permitNo', 'PTW-'), 'PTW-010');
});
