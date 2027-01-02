import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acknowledge, pendingAcks, collectActions, isMine } from '../js/modules/actionsCalc.js';

test('instruction acknowledgement', () => {
  let si = { to: ['u1', 'u2'], status: 'Issued' };
  si = acknowledge(si, 'u1', '2026-01-01T10:00:00Z');
  assert.equal(si.status, 'Issued'); assert.deepEqual(pendingAcks(si), ['u2']);
  si = acknowledge(si, 'u2');
  assert.equal(si.status, 'Acknowledged'); assert.equal(si.acks.u1, '2026-01-01T10:00:00Z');
  assert.equal(acknowledge({ to: ['u1'], status: 'Done' }, 'u1').status, 'Done');
});

test('action tracker collects open actions, overdue first', () => {
  const a = collectActions({ today: '2026-01-10', userName: id => ({ u1: 'Ravi' }[id] || id),
    minutes: [{ id: 'm1', mnNo: 'MOM-001', title: 'Weekly', date: '2026-01-05', points: [{ id: 'p1', text: 'Shuttering', decision: 'Order extra plates', owner: 'Ravi', due: '2026-01-08' }, { id: 'p2', text: 'FYI only' }, { id: 'p3', text: 'x', owner: 'Asha', due: '2026-01-20', status: 'Done' }] }],
    instructions: [{ id: 's1', siNo: 'SI-001', subject: 'Barricade shaft', to: ['u1'], due: '2026-01-12', status: 'Issued' }, { id: 's2', siNo: 'SI-002', subject: 'old', to: [], status: 'Closed' }],
    delayItems: [{ id: 'd1', refNo: 'IDC-001', title: 'Rain', status: 'Decision Taken', decisions: [{ action: 'Extend Date / EOT', owner: 'PM', due: '2026-01-15', at: '2026-01-06' }] }] });
  assert.deepEqual(a.map(x => x.key), ['mn:m1:p1', 'si:s1', 'dl:d1']);
  assert.equal(a[0].overdue, true); assert.equal(a[0].days, 2);
  assert.equal(a[1].owner, 'Ravi');
  assert.ok(isMine(a[0], { id: 'u9', name: 'Ravi Kumar' }));
  assert.ok(isMine(a[1], { id: 'u1', name: 'Someone' }));
  assert.ok(!isMine(a[2], { id: 'u1', name: 'Ravi' }));
  assert.equal(collectActions({ today: '2026-01-10', minutes: [{ id: 'm', points: [{ id: 'p', owner: 'A', status: 'Done' }] }], includeDone: true }).length, 1);
});
