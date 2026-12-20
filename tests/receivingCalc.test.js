import test from 'node:test';
import assert from 'node:assert/strict';
import { grnNetQty, returnable, inspectionErrors, applyInspection, shortExcess, challanShorts, rtvErrors, rtvValue, nextRtvNo, QC } from '../js/modules/receivingCalc.js';

test('inspection: accepted + rejected = received, status and reason', () => {
  const g = { qty: 100 };
  assert.deepEqual(inspectionErrors(g, 120, ''), ["Accepted can't be more than received (100)"]);
  assert.deepEqual(inspectionErrors(g, 90, ''), ['Say why part of it was rejected']);
  assert.deepEqual(inspectionErrors(g, 100, ''), []);
  const r = applyInspection(g, { accepted: 90, reason: 'Wet bags', by: 'A', at: 't' });
  assert.equal(r.rejectedQty, 10); assert.equal(r.qcStatus, QC.partial); assert.equal(r.rejectReason, 'Wet bags');
  assert.equal(applyInspection(g, { accepted: 0, reason: 'x' }).qcStatus, QC.rejected);
  assert.equal(applyInspection(g, { accepted: 100 }).qcStatus, QC.accepted);
  // can't un-reject what was already sent back
  assert.match(inspectionErrors({ qty: 100, rejectedQty: 10, returnedRejQty: 10 }, 95, 'x')[0], /already returned/);
});

test('net qty and returnable', () => {
  const g = { qty: 100, rejectedQty: 10, returnedRejQty: 4, returnedGoodQty: 5 };
  assert.equal(grnNetQty(g), 85);
  assert.deepEqual(returnable(g), { rejected: 6, good: 85 });
});

test('short / excess per PO item', () => {
  const pos = [
    { id: 'p1', poNo: 'PO-1', items: [{ rawMatId: 'c', qty: 100, rate: 10 }, { rawMatId: 's', qty: 50, rate: 2 }, { rawMatId: 'w', qty: 5, rate: 1 }] },
    { id: 'p2', poNo: 'PO-2', stage: 'cancelled', items: [{ rawMatId: 'c', qty: 1 }] },
  ];
  const grns = [
    { poId: 'p1', matId: 'c', qty: 110 }, // excess 10
    { poId: 'p1', matId: 's', qty: 40, rejectedQty: 5 }, // net 35 → short 15
    { poId: 'p1', matId: 'x', qty: 3 }, // not on PO → excess 3
    { poId: 'p2', matId: 'c', qty: 1 },
  ];
  const r = shortExcess(pos, grns);
  assert.equal(r.length, 3);
  const c = r.find(x => x.matId === 'c'); assert.equal(c.kind, 'excess'); assert.equal(c.diff, 10); assert.equal(c.value, 100);
  const s = r.find(x => x.matId === 's'); assert.equal(s.kind, 'short'); assert.equal(s.diff, -15); assert.equal(s.rejected, 5);
  assert.equal(r.find(x => x.matId === 'x').kind, 'excess');
  assert.ok(!r.some(x => x.matId === 'w'), 'nothing delivered yet is not a short');
});

test('challan shorts', () => {
  assert.deepEqual(challanShorts([{ id: 'g', grnNo: 'G1', matId: 'c', expectedQty: 50, qty: 48 }, { id: 'h', qty: 5, expectedQty: 5 }]).map(x => x.short), [2]);
});

test('return to vendor checks quantities and reason', () => {
  const G = { g1: { id: 'g1', grnNo: 'GRN-1', qty: 100, rejectedQty: 10, rate: 5 } };
  const by = id => G[id];
  assert.deepEqual(rtvErrors([{ grnId: 'g1', qty: 0 }], by, 'x'), ['Enter a quantity to return']);
  assert.deepEqual(rtvErrors([{ grnId: 'g1', qty: 10, fromRejected: true }], by, ''), ['Pick a reason for the return']);
  assert.match(rtvErrors([{ grnId: 'g1', qty: 11, fromRejected: true }], by, 'r')[0], /only 10 rejected/);
  assert.match(rtvErrors([{ grnId: 'g1', qty: 91 }], by, 'r')[0], /only 90 in stock/);
  assert.deepEqual(rtvErrors([{ grnId: 'g1', qty: 10, fromRejected: true }, { grnId: 'g1', qty: 5 }], by, 'r'), []);
  assert.equal(rtvValue([{ grnId: 'g1', qty: 10 }, { grnId: 'g1', qty: 5 }], by), 75);
  assert.equal(nextRtvNo([{ returnNo: 'RTV-004' }, { returnNo: 'DN-9' }]), 'RTV-005');
});
