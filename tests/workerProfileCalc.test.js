import test from 'node:test';
import assert from 'node:assert/strict';
import { workerCards, workerTasks, workerPPE, workerTools, workerStatement, filterWorkers } from '../js/modules/workerProfileCalc.js';
import { wagesFor } from '../js/modules/labourCalc.js';

const S = {
  projects: [{ id: 'p1', name: 'Tower' }],
  labourMaster: [{ id: 'w1', name: 'Raju', trade: 'Mason', dayRate: 800, joinedAt: '2026-03-01', contractorId: 'g1', status: 'Active' }, { id: 'w2', name: 'Sonu', trade: 'Helper', status: 'Settled', compType: 'PIECE_RATE' }],
  attendanceLogs: [
    { labourId: 'w1', date: '2026-03-30', status: 'P', ot: 0 }, { labourId: 'w1', date: '2026-04-01', status: 'P', ot: 2 },
    { labourId: 'w1', date: '2026-04-02', status: 'H', ot: 0 }, { labourId: 'w1', date: '2026-04-03', status: 'A', ot: 0 },
  ],
  labourPayments: [{ id: 'lp1', labourId: 'w1', date: '2026-04-02', amount: 900, deductions: [{ label: 'TDS', amount: 100 }] }],
  labourAdvances: [{ id: 'ad1', labourId: 'w1', date: '2026-04-01', amount: 300 }],
  labourDeductions: [{ id: 'dd1', labourId: 'w1', date: '2026-04-03', amount: 50, deductionType: 'Damaged Tool' }],
  workerTasks: [{ id: 't1', labourId: 'w1', projectId: 'p1', date: '2026-04-01', activity: 'Brick wall', qtyGiven: 20, qtyDone: 15, unit: 'Sqm', status: 'In progress' }],
  planActivities: [{ id: 'A1', name: 'Plaster', unit: 'Sqm' }],
  planActuals: [{ id: 'pa1', activityId: 'A1', projectId: 'p1', date: '2026-04-02', qty: 30, labour: [{ type: 'Mason', count: 2, workerIds: ['w1', 'w9'] }] }],
  workOrders: [{ id: 'wo1', lines: [{ id: 'l1', description: 'Floor tiling', unit: 'Sqm' }] }],
  workMeasurements: [{ id: 'm1', gangId: 'g1', woId: 'wo1', woLineId: 'l1', date: '2026-04-01', quantity: 12, projectId: 'p1', approved: true }, { id: 'm2', gangId: 'g1', date: '2026-04-03', quantity: 5 }],
  labourPPE: [{ id: 'pp1', labourId: 'w1', date: '2026-04-01', items: [{ name: 'Safety Helmet', qty: 1, size: 'M', value: 150 }, { name: 'Safety Shoes', qty: 1, size: '8', value: 600 }], returned: false },
              { id: 'pp2', labourId: 'w1', date: '2026-03-01', items: [{ name: 'Safety Gloves', qty: 2, value: 80 }], returned: true, returnedDate: '2026-03-20' }],
  toolRegister: [{ id: 'T1', projectId: 'p1', name: 'Drill', code: 'T-001', status: 'in_use', holder: { labourId: 'w1', since: '2026-04-02' }, value: 3000,
                   history: [{ at: '2026-03-10T09:00:00Z', type: 'checkout', labourId: 'w1' }, { at: '2026-03-12T09:00:00Z', type: 'return', labourId: 'w1', condition: 'damaged' }, { at: '2026-04-02T09:00:00Z', type: 'checkout', labourId: 'w1' }] }],
};
const R = { from: '2026-04-01', to: '2026-04-30' };

test('summary cards: days, earned, paid/given, balance, PPE and tools', () => {
  const c = workerCards(S, 'w1', R);
  assert.equal(c.days, 1.5);
  assert.equal(c.earned, wagesFor(800, 1, 1, 2));
  assert.equal(c.paid, 1000);                  // cash 900 + TDS 100
  assert.equal(c.given, 1300);                 // + advance
  assert.equal(c.balance, c.earned - 1000 - 300 - 50);
  assert.equal(c.ppe, 2); assert.equal(c.tools, 1);
  assert.equal(c.qtyGiven, 20); assert.equal(c.qtyDone, 15);
});

test('tasks pulled from own list, Daily Report crew rows and the crew sub contractor log (days present only)', () => {
  const t = workerTasks(S, 'w1', R);
  assert.deepEqual(t.map(x => x.src).sort(), ['Assigned', 'Daily Report', 'Sub contractor log']);
  assert.equal(t.find(x => x.src === 'Sub contractor log').activity, 'Floor tiling');
  assert.ok(!t.some(x => x.id === 'm2'), 'absent day left out');
  assert.equal(workerCards(S, 'w1', R).tasks, 3);
});

test('PPE rows by item, tools held + issue history', () => {
  const p = workerPPE(S, 'w1');
  assert.deepEqual(p.map(x => `${x.item}:${x.status}`), ['Safety Helmet:Issued', 'Safety Shoes:Issued', 'Safety Gloves:Returned']);
  const tl = workerTools(S, 'w1');
  assert.equal(tl.current.length, 1);
  assert.deepEqual(tl.history.map(h => `${h.issued}:${h.status}:${h.condition}`), ['2026-04-02:Issued:', '2026-03-10:Returned:Damaged']);
});

test('worker statement: monthly wages vs payments, balance equals the card', () => {
  const st = workerStatement(S, 'w1', R);
  const c = workerCards(S, 'w1', R);
  assert.equal(st.balance, c.balance);
  assert.equal(st.rows[st.rows.length - 1].balance, c.balance);
  assert.ok(st.rows.some(r => /^Wages Apr/.test(r.particulars)));
});

test('Labour Master filters', () => {
  assert.deepEqual(filterWorkers(S.labourMaster, { status: 'inactive' }).map(w => w.id), ['w2']);
  assert.deepEqual(filterWorkers(S.labourMaster, { wage: 'PIECE_RATE' }).map(w => w.id), ['w2']);
  assert.deepEqual(filterWorkers(S.labourMaster, { trade: 'Mason', q: 'raj' }).map(w => w.id), ['w1']);
});
