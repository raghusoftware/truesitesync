import test from 'node:test';
import assert from 'node:assert/strict';
import { billMatch, rateHistory, vendorScores, itemDeliveries } from '../js/modules/vendorInsightCalc.js';

const po = { id: 'p1', poNo: 'PO-1', vendorId: 'v1', date: '2026-01-01', deliveryDate: '2026-01-10', items: [{ rawMatId: 'c', qty: 100, rate: 360 }, { rawMatId: 's', qty: 50, rate: 60 }] };
const grns = [
  { id: 'g1', poId: 'p1', matId: 'c', supplierId: 'v1', qty: 100, rejectedQty: 10, date: '2026-01-08' },
  { id: 'g2', poId: 'p1', matId: 's', supplierId: 'v1', qty: 50, date: '2026-01-15' },
];

test('bill matches PO and GRN', () => {
  const bill = { id: 'b1', vendorId: 'v1', poId: 'p1', items: [{ rawMatId: 'c', qty: 90, rate: 360, grnId: 'g1' }] };
  const r = billMatch(bill, { pos: [po], grns });
  assert.equal(r.status, 'matched'); assert.deepEqual(r.issues, []);
});

test('bill mismatches: rate, qty over received, item not on PO', () => {
  const bill = { id: 'b1', vendorId: 'v1', poId: 'p1', items: [{ rawMatId: 'c', qty: 100, rate: 380, grnId: 'g1' }, { rawMatId: 'x', qty: 1, rate: 5 }] };
  const r = billMatch(bill, { pos: [po], grns });
  assert.equal(r.status, 'mismatch');
  assert.ok(r.issues.some(i => /rate 380 is above the PO rate 360/.test(i)));
  assert.ok(r.issues.some(i => /billing 100 but only 90 received/.test(i)));
  assert.ok(r.issues.some(i => /x is not on PO-1/.test(i)));
});

test('second bill counts what was already billed', () => {
  const b1 = { id: 'b1', vendorId: 'v1', poId: 'p1', items: [{ rawMatId: 's', qty: 40, rate: 60 }] };
  const b2 = { id: 'b2', vendorId: 'v1', poId: 'p1', items: [{ rawMatId: 's', qty: 20, rate: 60 }] };
  const r = billMatch(b2, { pos: [po], grns, bills: [b1, b2] });
  assert.ok(r.issues.some(i => /billing 20 but only 10 received and not yet billed/.test(i)));
  assert.ok(r.issues.some(i => /60 billed on PO-1 against 50 ordered/.test(i)));
  assert.equal(billMatch({ id: 'b3', vendorId: 'v1', items: [{ rawMatId: 'c', qty: 1, rate: 1 }] }, { pos: [po], grns }).status, 'nopo');
  assert.ok(billMatch({ id: 'b4', vendorId: 'v9', poId: 'p1', items: [{ rawMatId: 'c', qty: 1, rate: 360 }] }, { pos: [po], grns }).issues[0].includes('different supplier'));
});

test('rate history with change % and stats', () => {
  const pos = [{ id: 'a', poNo: 'PO-1', vendorId: 'v1', date: '2026-01-01', items: [{ rawMatId: 'c', qty: 100, rate: 350 }] }, { id: 'b', poNo: 'PO-2', vendorId: 'v2', date: '2026-02-01', items: [{ rawMatId: 'c', qty: 100, rate: 385 }] }];
  const h = rateHistory('c', { pos, bills: [{ billNo: 'B1', vendorId: 'v1', date: '2026-01-05', items: [{ rawMatId: 'c', qty: 100, netRate: 352 }] }] });
  assert.equal(h.rows.length, 3); assert.equal(h.rows[0].no, 'PO-2'); assert.equal(h.rows[0].changePct, 10);
  assert.equal(h.stats.last, 385); assert.equal(h.stats.min, 350); assert.equal(h.stats.cheapestVendor, 'v1');
  assert.equal(h.stats.avg, 362.33);
});

test('deliveries and supplier scores', () => {
  const d = itemDeliveries(po, grns, '2026-02-01');
  assert.deepEqual(d.map(x => [x.matId, x.late, !!x.open]), [['c', 22, true], ['s', 5, false]]);
  const po2 = { id: 'p2', poNo: 'PO-2', vendorId: 'v2', date: '2026-01-01', deliveryDate: '2026-01-10', items: [{ rawMatId: 'c', qty: 100, rate: 340 }] };
  const g3 = { id: 'g3', poId: 'p2', matId: 'c', supplierId: 'v2', qty: 100, date: '2026-01-09' };
  const sc = vendorScores(['v1', 'v2'], { pos: [po, po2], grns: [...grns, g3], today: '2026-02-01' });
  assert.equal(sc[0].vendorId, 'v2'); assert.equal(sc[0].onTimePct, 100); assert.equal(sc[0].rejectPct, 0);
  assert.ok(sc[0].priceIndex < 100 && sc[1].priceIndex > 100);
  const v1 = sc[1]; assert.equal(v1.onTimePct, 0); assert.equal(v1.rejectPct, 6.67); assert.equal(v1.openLate, 1);
  assert.equal(sc[0].grade, 'A'); assert.ok(['C', 'D'].includes(v1.grade));
});
