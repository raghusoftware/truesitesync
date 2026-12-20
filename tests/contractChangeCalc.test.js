import test from 'node:test';
import assert from 'node:assert/strict';
import { nextNo, claimed, approvedValue, summary, boqItemsFor, delayCandidates, priceVariation, depositSummary, statusLabel } from '../js/modules/contractChangeCalc.js';

const vo = { id: 'c1', type: 'VO', no: 'VO-001', title: 'Extra slab', status: 'approved', lines: [{ code: '2.1', description: 'RCC slab', uom: 'Cum', qty: 10, rate: 6000 }], timeDays: 5 };
const ei = { id: 'c2', type: 'EI', no: 'EI-001', title: 'Anti-termite', status: 'partly', approvedAmount: 15000, lines: [{ description: 'ATT', uom: 'Sqm', qty: 200, rate: 100 }] };
const cl = { id: 'c3', type: 'CL', no: 'CL-001', title: 'Idle time', status: 'submitted', amount: 80000, timeDays: 10 };
const co = { id: 'c4', type: 'CO', no: 'CO-001', title: 'Door change', status: 'rejected', lines: [{ qty: 1, rate: 5000 }] };

test('numbering and values', () => {
  assert.equal(nextNo([vo, ei, { type: 'VO', no: 'VO-007' }], 'VO'), 'VO-008');
  assert.equal(nextNo([], 'PV'), 'PV-001');
  assert.equal(claimed(vo), 60000); assert.equal(approvedValue(vo), 60000);
  assert.equal(claimed(ei), 20000); assert.equal(approvedValue(ei), 15000);
  assert.equal(claimed(cl), 80000); assert.equal(approvedValue(cl), 0);
  assert.equal(approvedValue(co), 0);
  assert.equal(statusLabel(cl), 'Submitted'); assert.equal(statusLabel(ei), 'Partly approved');
});

test('summary and revised contract', () => {
  const s = summary([vo, ei, cl, co, { ...vo, deleted: true }], 1000000);
  assert.equal(s.approvedChanges, 75000); assert.equal(s.revised, 1075000);
  assert.equal(s.pending, 80000); assert.equal(s.by.CO.rejected, 5000);
  assert.equal(s.eotDays, 5); assert.equal(s.eotAsked, 15);
  assert.equal(s.successPct, Math.round(75000 / 165000 * 100));
});

test('BOQ items from approved change', () => {
  assert.deepEqual(boqItemsFor(vo)[0], { code: 'VO-001/1', description: 'RCC slab (varies 2.1) [VO-001]', uom: 'Cum', qty: 10, rate: 6000, amount: 60000, gst: 0, variationId: 'c1' });
  const p = boqItemsFor(ei)[0];
  assert.equal(p.qty, 150); assert.equal(p.amount, 15000);
});

test('delay items that should become variations', () => {
  const d = [{ id: 'd1', projectId: 'p1', type: 'Client Change' }, { id: 'd2', projectId: 'p1', type: 'Delay', decisions: [{ action: 'Extend Date / EOT' }] },
    { id: 'd3', projectId: 'p1', type: 'Delay' }, { id: 'd4', projectId: 'p1', type: 'Extra Work' }, { id: 'd5', projectId: 'p2', type: 'Extra Work' }];
  const c = delayCandidates(d, [{ delayId: 'd4' }], 'p1');
  assert.deepEqual(c.map(x => x.id + x.suggest), ['d1CO', 'd2CL']);
});

test('price variation formula', () => {
  const pv = priceVariation({ work: 1000000, components: [{ name: 'Steel', share: 20, baseIndex: 100 }, { name: 'Labour', share: 25, baseIndex: 200 }], current: { Steel: 110, Labour: 190 } });
  assert.equal(pv.rows[0].amount, 20000); assert.equal(pv.rows[1].amount, -12500); assert.equal(pv.total, 7500);
  assert.equal(pv.fixedPct, 55); assert.equal(pv.valid, true);
  assert.equal(priceVariation({ work: 1, components: [{ name: 'x', share: 120, baseIndex: 1 }] }).valid, false);
});

test('deposits', () => {
  const s = depositSummary([{ amount: 50000, releaseDue: '2026-01-01' }, { amount: 20000, status: 'released' }, { amount: 30000, releaseDue: '2027-06-01' }], '2026-12-20');
  assert.deepEqual(s, { held: 80000, released: 20000, dueNow: 50000, dueCount: 1 });
});
