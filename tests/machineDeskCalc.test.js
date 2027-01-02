import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/modules/machineDeskCalc.js';

test('service due by meter and by days', () => {
  const eq = { id: 'e1', currentHMR: 1180, openingHMR: 1000 };
  const p = { assetId: 'e1', task: 'Oil', every: 250, everyDays: 90, lastMeter: 950, lastDate: '2026-10-01' };
  let d = M.serviceDue(p, eq, '2026-11-01');
  assert.equal(d.dueMeter, 1200); assert.equal(d.left, 20); assert.equal(d.status, 'soon');
  d = M.serviceDue(p, { ...eq, currentHMR: 1210 }, '2026-11-01');
  assert.equal(d.status, 'overdue');
  d = M.serviceDue({ ...p, every: 0 }, eq, '2027-01-05');
  assert.equal(d.dueDate, '2026-12-30'); assert.equal(d.daysLeft, -6); assert.equal(d.status, 'overdue');
  M.applyService(p, { date: '2026-11-01', meter: 1210 });
  assert.equal(M.serviceDue(p, { ...eq, currentHMR: 1210 }, '2026-11-01').status, 'ok');
});

test('due list puts overdue first and skips deleted machines', () => {
  const machines = [{ id: 'a', currentHMR: 100 }, { id: 'b', currentHMR: 600 }];
  const plans = [{ id: '1', assetId: 'a', every: 250, lastMeter: 0 }, { id: '2', assetId: 'b', every: 250, lastMeter: 0 }, { id: '3', assetId: 'zz', every: 10 }];
  const L = M.dueList(plans, machines, '2026-11-01');
  assert.deepEqual(L.map(x => x.plan.id), ['2', '1']);
});

test('allocation clashes for operator and machine', () => {
  const A = [
    { id: '1', assetId: 'jcb', projectId: 'p1', operatorId: 'op', from: '2026-11-01' },
    { id: '2', assetId: 'crane', projectId: 'p1', operatorId: 'op', from: '2026-11-10', to: '2026-11-20' },
    { id: '3', assetId: 'jcb', projectId: 'p2', from: '2026-12-01' },
  ];
  const c = M.clashes(A);
  assert.equal(c.filter(x => x.kind === 'operator').length, 1);
  assert.equal(c.filter(x => x.kind === 'machine').length, 1);
  M.closeOpen(A, 'jcb', '2026-12-01');
  assert.equal(A[0].to, '2026-11-30');
  assert.equal(M.clashes(A).filter(x => x.kind === 'machine').length, 0);
  assert.equal(M.allocOn(A, 'jcb', '2026-12-05').projectId, 'p2');
});

test('hire bill by hours with minimum per day, by day and by month', () => {
  const logs = [
    { assetId: 'e', type: 'Runbook', date: '2026-11-02', hours: 6 },
    { assetId: 'e', type: 'Runbook', date: '2026-11-03', hours: 10 },
    { assetId: 'e', type: 'Runbook', date: '2026-11-03', hours: 1 },
    { assetId: 'x', type: 'Runbook', date: '2026-11-03', hours: 9 },
  ];
  const h = { assetId: 'e', basis: 'hourly', rate: 1200, minHours: 8, gstPct: 18, from: '2026-11-01' };
  const b = M.hireBill(h, logs, '2026-11-01', '2026-11-30');
  assert.equal(b.hours, 17); assert.equal(b.billHours, 19); assert.equal(b.amount, 22800); assert.equal(b.gst, 4104);
  assert.equal(M.hireBill({ ...h, basis: 'daily', rate: 9000 }, logs, '2026-11-01', '2026-11-30').amount, 18000);
  assert.equal(M.hireBill({ ...h, basis: 'monthly', rate: 300000 }, logs, '2026-11-01', '2026-11-30').amount, 300000);
  assert.equal(M.hireBill({ ...h, to: '2026-11-02' }, logs, '2026-11-01', '2026-11-30').billHours, 8);
});

test('trips: km, closing reading checks and km per litre', () => {
  const t = { assetId: 'v', date: '2026-11-02', startKm: 45200 };
  assert.match(M.checkTripEnd(t, 45100), /less than/);
  assert.match(M.checkTripEnd(t, ''), /closing odometer/);
  assert.equal(M.checkTripEnd(t, 45260), '');
  const lb = M.logbook([{ ...t, endKm: 45260, fuelL: 6 }, { assetId: 'v', date: '2026-11-03', startKm: 45260, endKm: 45320, fuelL: 0 }], 'v', '2026-11-01', '2026-11-30');
  assert.equal(lb.km, 120); assert.equal(lb.kmpl, 20);
});

test('cost per hour adds fuel, maintenance, operator, rent and depreciation', () => {
  const eq = { id: 'e', name: 'JCB', ownership: 'OWNED', purchaseCost: 3650000, lifeYears: 10, salvage: 0 };
  const logs = [
    { assetId: 'e', type: 'Runbook', date: '2026-11-02', hours: 8, operatorId: 'op' },
    { assetId: 'e', type: 'Runbook', date: '2026-11-03', hours: 12, operatorId: 'op' },
    { assetId: 'e', type: 'Fuel', date: '2026-11-02', litres: 50, amount: 0 },
    { assetId: 'e', type: 'Fuel', date: '2026-11-03', litres: 10, amount: 1000 },
    { assetId: 'e', type: 'Maintenance', date: '2026-11-03', amount: 2500 },
  ];
  const c = M.machineCost({ eq, logs, master: [{ id: 'op', dayRate: 900 }], fuelTxns: [{ type: 'RECEIPT', quantity: 1000, amount: 92000 }], from: '2026-11-01', to: '2026-11-10' });
  assert.equal(c.hours, 20); assert.equal(c.fuel, 4600 + 1000); assert.equal(c.maint, 2500); assert.equal(c.operator, 1800);
  assert.equal(c.dep, 10000); assert.equal(c.total, 19900); assert.equal(c.perUnit, 995); assert.equal(c.lph, 3);
  const r = M.machineCost({ eq: { id: 'e', ownership: 'RENTED', rentBasis: 'hourly', rentRate: 1000 }, logs, from: '2026-11-01', to: '2026-11-10' });
  assert.equal(r.rent, 20000); assert.equal(r.dep, 0);
});
