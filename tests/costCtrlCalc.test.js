import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CODES, budgetTotal, approvedBudget, latestBudget, reviseBudget, approve, canRevise, actualByCode, committedByCode, costReport, profitView, contractValue } from '../js/modules/costCtrlCalc.js';

const line = (code, amount) => ({ code, amount });

test('budget versions: revise, approve, supersede', () => {
  const B = [];
  const v1 = { id: 'b1', ...reviseBudget(B, 'p1') }; B.push(v1);
  assert.equal(v1.version, 1); assert.equal(v1.status, 'draft'); assert.equal(v1.lines.length, DEFAULT_CODES.length);
  assert.equal(canRevise(B, 'p1'), false);
  v1.lines[0].amount = 500000; v1.lines[1].amount = 200000;
  approve(B, v1, 'Owner', 't');
  assert.equal(budgetTotal(v1), 700000);
  assert.equal(canRevise(B, 'p1'), true);
  const v2 = { id: 'b2', ...reviseBudget(B, 'p1') }; B.push(v2);
  assert.equal(v2.version, 2); assert.equal(v2.lines[0].amount, 500000); assert.equal(v2.basedOn, 1);
  assert.equal(approvedBudget(B, 'p1').id, 'b1');
  approve(B, v2, 'Owner', 't');
  assert.equal(v1.status, 'superseded'); assert.equal(approvedBudget(B, 'p1').id, 'b2'); assert.equal(latestBudget(B, 'p1').id, 'b2');
  assert.equal(approvedBudget(B, 'p9'), null);
});

test('actual cost by code', () => {
  const a = actualByCode({
    pid: 'p1', pnl: { matPurchased: 100000, labour: 40000, equipment: 8000, pettyCash: 3000, overhead: 2000 },
    bills: [{ projectId: 'p1', status: 'approved', gross: 50000 }, { projectId: 'p1', status: 'draft', gross: 9999 }, { projectId: 'p1', status: 'approved', type: 'final', gross: 2500 }],
    expenses: [{ projectId: 'p1', amount: 1000 }, { projectId: 'p1', amount: 7000, costCode: 'STF' }, { projectId: 'p1', amount: 5000, category: 'Piece-Rate Gang Payout' }, { projectId: 'p2', amount: 1 }],
    entries: [{ projectId: 'p1', code: 'OTH', amount: 600 }, { projectId: 'p1', code: 'ZZZ', amount: 400 }],
  });
  assert.deepEqual(a, { MAT: 100000, LAB: 40000, SUB: 50000, EQP: 8000, OVH: 6000, STF: 7000, OTH: 1000 });
  // no GRN → vendor bills
  assert.equal(actualByCode({ pid: 'p1', vendorBills: [{ siteId: 'p1', totalAmount: 1180, taxableAmount: 1000 }] }).MAT, 1000);
});

test('committed cost from open POs and work orders', () => {
  const c = committedByCode({
    pid: 'p1',
    pos: [{ id: 'po1', projectId: 'p1', stage: 'issued', items: [{ rawMatId: 'm1', qty: 100, rate: 50 }, { matId: 'm2', qty: 10, rate: 1000 }] },
      { id: 'po2', projectId: 'p1', stage: 'cancelled', items: [{ matId: 'm1', qty: 100, rate: 50 }] },
      { id: 'po3', projectId: 'p1', stage: 'draft', items: [{ matId: 'm1', qty: 100, rate: 50 }] }],
    grns: [{ poId: 'po1', matId: 'm1', qty: 60, rejectedQty: 10 }, { poId: 'po1', matId: 'm2', qty: 12 }],
    wos: [{ id: 'w1', projectId: 'p1', status: 'agreed', subtotal: 100000, total: 118000 }, { id: 'w2', projectId: 'p1', status: 'draft', subtotal: 5 }],
    bills: [{ woId: 'w1', status: 'approved', gross: 30000 }, { woId: 'w1', status: 'draft', gross: 1 }],
  });
  assert.deepEqual(c, { MAT: 2500, SUB: 70000 });
});

test('cost report: ETC, EAC, variance, alerts', () => {
  const budget = { lines: [line('MAT', 100000), line('LAB', 50000), line('SUB', 0)] };
  const codes = [{ code: 'MAT', name: 'M' }, { code: 'LAB', name: 'L' }, { code: 'SUB', name: 'S' }];
  const r = costReport({ codes, budget, actual: { MAT: 60000, LAB: 46000, SUB: 5000 }, committed: { MAT: 30000 }, forecast: { LAB: 10000 } });
  const [m, l, s] = r.rows;
  assert.equal(m.etc, 10000); assert.equal(m.eac, 100000); assert.equal(m.variance, 0); assert.equal(m.status, 'risk'); assert.equal(m.usedPct, 90);
  assert.equal(l.etc, 10000); assert.equal(l.manual, true); assert.equal(l.eac, 56000); assert.equal(l.variance, -6000); assert.equal(l.status, 'over');
  assert.equal(s.status, 'unbudgeted');
  assert.equal(r.totals.budget, 150000); assert.equal(r.totals.eac, 161000); assert.equal(r.alerts.length, 2);
  // over-spent with no forecast: ETC never negative
  assert.equal(costReport({ codes, budget, actual: { MAT: 120000 } }).rows[0].etc, 0);
});

test('estimate vs actual profitability', () => {
  const v = profitView({ contract: 1000000, budget: 850000, eac: 900000, earned: 400000, actual: 380000 });
  assert.equal(v.estMargin, 150000); assert.equal(v.estMarginPct, 15);
  assert.equal(v.fcMargin, 100000); assert.equal(v.fcMarginPct, 10); assert.equal(v.erosion, 50000);
  assert.equal(v.marginToDate, 20000); assert.equal(v.marginToDatePct, 5); assert.equal(v.progressPct, 40);
  assert.equal(contractValue({ boqs: [{ items: [{ qty: 10, rate: 100 }, { qty: 2, rate: 50 }] }, { items: [{ qty: 1, rate: 1 }] }] }), 1101);
});
