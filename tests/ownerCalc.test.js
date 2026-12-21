import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../js/modules/ownerCalc.js';

test('project health: weighted, skips missing parts, grades', () => {
  const good = O.projectHealth({ slipDays: 0, budget: 100, eac: 95, billed: 100, received: 100, spent: 80 });
  assert.equal(good.score, 100); assert.equal(good.grade, 'Healthy'); assert.equal(good.weakest, '');
  const bad = O.projectHealth({ slipDays: 10, budget: 100, eac: 110, billed: 100, received: 40, spent: 90, openDelays: 2, delayDays: 10, incidents30: 1 });
  assert.equal(bad.parts.schedule, 50); assert.equal(bad.parts.cost, 50); assert.equal(bad.parts.cash, 20);
  assert.equal(bad.parts.issues, 60); assert.equal(bad.parts.qs, 75);
  assert.equal(bad.grade, 'At risk'); assert.equal(bad.weakest, 'cash');
  const none = O.projectHealth({});
  assert.equal(none.parts.schedule, null); assert.equal(none.parts.cost, null); assert.equal(none.score, 100); // only qs + issues
});

test('alerts: delay over threshold, late location, budget overrun; stable keys', () => {
  const rows = [{ id: 'p1', name: 'Hazira', slipDays: 5, forecastFinish: '2027-03-10', plannedFinish: '2027-03-03', lateLocations: [{ name: 'Block A', forecast: '2027-02-10', finish: '2027-02-01' }], budget: 100, eac: 112, costAlerts: [] },
    { id: 'p2', name: 'Dahej', slipDays: 2, budget: 0, eac: 50 }];
  const A = O.projectAlerts(rows);
  assert.equal(A.length, 3);
  assert.equal(A[0].kind, 'budget'); assert.equal(A[0].severity, 'high'); // 12 % over → high first
  assert.ok(A.some(a => a.key === 'delay|p1|2027-03-10'));
  assert.ok(A.some(a => a.key === 'budget|p1|2'));
  assert.equal(O.projectAlerts(rows).map(a => a.key).join(), A.map(a => a.key).join());
});

test('approvals queue collects pending items across modules with age', () => {
  const S = {
    projects: [{ id: 'p1', name: 'Hazira' }],
    materialRequests: [{ id: 'm1', mrNo: 'MR-001', projectId: 'p1', status: 'submitted', date: '2026-12-10' }, { id: 'm2', status: 'ordered' }],
    rfqs: [{ id: 'r1', rfqNo: 'RFQ-001', projectId: 'p1', status: 'pending_approval', date: '2026-12-15' }],
    purchaseOrders: [{ id: 'po1', poNo: 'PO-5', pendingAmendment: { reason: 'Qty up', at: '2026-12-18T10:00:00Z' } }],
    projectBudgets: [{ id: 'b1', projectId: 'p1', status: 'submitted', version: 2, submittedAt: '2026-12-01' }],
    labourBills: [{ id: 'lb1', status: 'draft', billNo: 'LB-1', projectId: 'p1' }],
    staffPunches: [{ id: 'sp1', approval: 'pending', staffId: 'u1', date: '2026-12-19', type: 'in' }],
    rbacUsers: [{ id: 'u1', name: 'Neha' }],
    capas: [{ id: 'c1', status: 'Action done', capaNo: 'CAPA-001' }],
    jsas: [{ id: 'j1', status: 'Approved' }],
  };
  const G = O.approvalsQueue(S, '2026-12-20');
  assert.deepEqual(G.map(g => g.kind), ['mr', 'rfq', 'poAmend', 'budget', 'labourBill', 'punch', 'capa']);
  assert.equal(O.approvalsCount(G), 7);
  assert.equal(G[0].items[0].age, 10);
  assert.match(G.find(g => g.kind === 'punch').items[0].text, /Neha/);
});

test('buying pipeline counts open RFQs and POs, late ones', () => {
  const S = { rfqs: [{ status: 'sent', dueDate: '2026-12-01' }, { status: 'ordered' }], purchaseOrders: [{ stage: 'issued', deliveryDate: '2026-12-05', totalAmount: 1000 }, { stage: 'closed', totalAmount: 50 }, { isDraft: true }] };
  assert.deepEqual(O.buyingPipeline(S, '2026-12-20'), { rfqs: 1, lateRfq: 1, pos: 1, latePo: 1, poValue: 1000 });
});

test('engineer stats: on-time, late, DPRs, CAPAs', () => {
  const users = [{ id: 'e1', name: 'Ravi' }, { id: 'e2', name: 'Idle' }];
  const acts = [
    { id: 'a1', schedule: { engineerId: 'e1', start: '2026-12-01', finish: '2026-12-05' } },
    { id: 'a2', schedule: { engineerId: 'e1', start: '2026-12-01', finish: '2026-12-08' } },
    { id: 'a3', schedule: { engineerId: 'e1', start: '2026-12-01', finish: '2026-12-10' } },
  ];
  const prog = { a1: 100, a2: 100, a3: 40 }, fin = { a1: '2026-12-05', a2: '2026-12-09' };
  const R = O.engineerStats({ users, acts, dprs: [{ createdBy: 'Ravi', date: '2026-12-02' }, { createdById: 'e1', date: '2026-12-03' }], capas: [{ owner: 'Ravi', status: 'Open', dueOn: '2026-12-01' }], progressOf: a => prog[a.id], finishedOn: a => fin[a.id], from: '2026-12-01', to: '2026-12-31', today: '2026-12-20' });
  assert.equal(R.length, 1);
  const r = R[0];
  assert.equal(r.tasks, 3); assert.equal(r.done, 2); assert.equal(r.onTimePct, 50); assert.equal(r.late, 1); assert.equal(r.dprs, 2); assert.equal(r.capasLate, 1);
  assert.equal(r.score, Math.round((50 * 50 + 70 * 25 + 20 * 25) / 100));
});

test('PM stats group projects by manager', () => {
  const R = O.pmStats([{ manager: 'Amit', health: 90, billed: 100, received: 80 }, { manager: 'Amit', health: 50, billed: 100, received: 20, slipDays: 4 }, { manager: '', health: 70 }]);
  assert.equal(R[0].name, 'Amit'); assert.equal(R[0].projects, 2); assert.equal(R[0].health, 70); assert.equal(R[0].atRisk, 1); assert.equal(R[0].collection, 50);
  assert.equal(R[1].name, '(no manager)');
});

test('month sales and target status with run rate', () => {
  const S = { saleInvoices: [{ date: '2026-12-03', grandTotal: 100000 }, { date: '2026-11-30', grandTotal: 5 }, { date: '2026-12-04', grandTotal: 999, status: 'Cancelled' }],
    invoices: [{ date: '2026-12-10', taxAmount: 50000 }], abstracts: [{ date: '2026-12-11', totalAmount: 20000, status: 'invoiced' }, { date: '2026-12-12', totalAmount: 30000 }],
    paymentsIn: [{ date: '2026-12-15', amount: 90000 }], estimates: [{ status: 'approved', approvedOn: '2026-12-02', total: 400000 }] };
  assert.deepEqual(O.monthSales(S, '2026-12'), { billed: 180000, collected: 90000, orders: 400000 });
  const t = O.targetStatus(400000, 180000, { day: 15, daysInMonth: 30 });
  assert.equal(t.pct, 45); assert.equal(t.projected, 360000); assert.equal(t.status, 'on'); assert.equal(t.gap, 220000);
  assert.equal(O.targetStatus(400000, 60000, { day: 15, daysInMonth: 30 }).status, 'off');
  assert.equal(O.targetStatus(0, 5, { day: 1, daysInMonth: 30 }).status, 'none');
  assert.deepEqual(O.lastMonths('2027-02', 3), ['2026-12', '2027-01', '2027-02']);
});

test('KPIs, traffic light and widget prefs', () => {
  const S = { saleInvoices: [{ date: '2026-12-03', grandTotal: 1000 }], expenses: [{ date: '2026-12-05', amount: 700 }], incidents: [{ date: '2026-12-01' }] };
  assert.equal(O.kpiValue(S, 'margin', '2026-12'), 30);
  assert.equal(O.kpiValue(S, 'incidents', '2026-12'), 1);
  assert.equal(O.kpiLight(30, 25, 'up'), 'ok'); assert.equal(O.kpiLight(23, 25, 'up'), 'warn'); assert.equal(O.kpiLight(10, 25, 'up'), 'bad');
  assert.equal(O.kpiLight(1, 0, 'down'), 'warn'); assert.equal(O.kpiLight(3, 0, 'down'), 'bad'); assert.equal(O.kpiLight(5, '', 'up'), '');
  assert.equal(O.kpiTrend(S, 'revenue', '2026-12', 3).at(-1).value, 1000);
  const p = O.normalizePrefs({ order: ['kpis', 'bogus', 'cash'], hidden: ['trend', 'x'] });
  assert.equal(p.order[0], 'kpis'); assert.equal(p.order[1], 'cash'); assert.equal(p.order.length, O.WIDGETS.length); assert.deepEqual(p.hidden, ['trend']);
  assert.deepEqual(p.kpis, O.DEFAULT_KPIS);
  assert.equal(O.moveWidget(p, 'cash', -1).order[0], 'cash');
  assert.equal(O.moveWidget(p, 'kpis', -1).order[0], 'kpis');
});
