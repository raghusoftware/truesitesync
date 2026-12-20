import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nextNo, quoteLine, vendorTotal, compare, defaultAward, nonL1Items, awardSummary, approvalBlockers,
  lastPurchaseRate, buildPOs, pendingMrItems, rfqItemsFromMrs, rfqQuoteStatus, hasQuote, wa, daysLeft,
} from '../js/modules/procurementCalc.js';

const rfq = () => ({
  id: 'r1', rfqNo: 'RFQ-004', projectId: 'p1', mrIds: ['m1'], status: 'quoted',
  items: [
    { id: 'i1', matId: 'cem', name: 'Cement', unit: 'Bag', qty: 100 },
    { id: 'i2', matId: 'stl', name: 'Steel 12mm', unit: 'Kg', qty: 1000 },
  ],
  vendorIds: ['A', 'B', 'C'],
  quotes: {
    A: { lines: { i1: { rate: 380, gstPct: 28 }, i2: { rate: 62, gstPct: 18 } }, freight: 2000, deliveryDays: 3, paymentTerms: '30 days' },
    B: { lines: { i1: { rate: 370, gstPct: 28 }, i2: { rate: 64, gstPct: 18 } }, freight: 0, deliveryDays: 5 },
    C: { lines: { i2: { rate: 60 } } },
  },
});

test('running numbers skip gaps and other prefixes', () => {
  assert.equal(nextNo([], 'mrNo', 'MR-'), 'MR-001');
  assert.equal(nextNo([{ mrNo: 'MR-002' }, { mrNo: 'MR-009' }, { mrNo: 'X-050' }], 'mrNo', 'MR-'), 'MR-010');
});

test('quote lines add GST; missing or zero rates are not quotes', () => {
  const r = rfq();
  assert.deepEqual(quoteLine(r.quotes.A, r.items[0]), { rate: 380, gstPct: 28, amount: 38000, gst: 10640, total: 48640, landedRate: 486.4 });
  assert.equal(quoteLine(r.quotes.C, r.items[0]), null);
  assert.equal(quoteLine(r.quotes.C, r.items[1]).gstPct, 18);   // blank GST → default 18 %
  assert.equal(quoteLine({ lines: { i1: { rate: 0 } } }, r.items[0]), null);
  assert.equal(hasQuote(r, 'C'), true);
  assert.equal(hasQuote({ ...r, quotes: {} }, 'A'), false);
});

test('vendor totals include freight and count missing items', () => {
  const r = rfq();
  const a = vendorTotal(r, 'A');
  assert.equal(a.subtotal, 38000 + 62000);
  assert.equal(a.total, 38000 + 10640 + 62000 + 11160 + 2000);
  assert.equal(a.missing, 0);
  assert.equal(vendorTotal(r, 'C').missing, 1);
});

test('comparative statement ranks per item and finds overall L1 among full quotes', () => {
  const c = compare(rfq());
  assert.equal(c.items[0].l1, 'B');                  // cement: B 370 < A 380
  assert.equal(c.items[1].l1, 'C');                  // steel: C 60 < A 62 < B 64
  assert.deepEqual(c.items[1].offers.map(o => [o.vendorId, o.rank]), [['C', 1], ['A', 2], ['B', 3]]);
  assert.equal(c.overallL1, 'B');                    // C left cement out; B total < A total
  assert.deepEqual(defaultAward(rfq()), { i1: 'B', i2: 'C' });
});

test('choosing a non-L1 supplier needs a reason; blockers list what is missing', () => {
  const r = rfq();
  const award = { i1: 'A', i2: 'C' };
  const n = nonL1Items(r, award);
  assert.equal(n.length, 1);
  assert.equal(n[0].item.id, 'i1');
  assert.equal(n[0].extra, 48640 - 47360);
  assert.deepEqual(approvalBlockers(r, award, ''), ['Give a reason for choosing a supplier who is not the lowest (L1)']);
  assert.deepEqual(approvalBlockers(r, award, 'A delivers in 3 days'), []);
  assert.deepEqual(approvalBlockers(r, { i1: 'C' }, ''), ['The chosen supplier has no rate for Cement', 'Pick a supplier for Steel 12mm']);
});

test('award summary groups by vendor with that vendor freight', () => {
  const s = awardSummary(rfq(), { i1: 'A', i2: 'A' });
  assert.equal(s.vendors.length, 1);
  assert.equal(s.vendors[0].total, vendorTotal(rfq(), 'A').total);
  const split = awardSummary(rfq(), { i1: 'B', i2: 'C' });
  assert.equal(split.vendors.length, 2);
  assert.equal(split.total, 47360 + 70800);
});

test('POs: one per awarded vendor in the Purchase Orders shape', () => {
  const r = { ...rfq(), award: { i1: 'A', i2: 'C' } };
  const pos = buildPOs(r, { nextPoNo: i => 'PO-' + (10 + i), date: '2026-03-01', address: 'Site A' });
  assert.equal(pos.length, 2);
  const a = pos.find(p => p.vendorId === 'A');
  assert.equal(a.poNo, 'PO-10');
  assert.deepEqual(a.items, [{ rawMatId: 'cem', qty: 100, rate: 380, amount: 38000, gstPct: 28 }]);
  assert.equal(a.totalAmount, 38000);
  assert.equal(a.grandTotal, 38000 + 10640 + 2000);
  assert.equal(a.deliveryDate, '2026-03-04');
  assert.equal(a.projectId, 'p1');
  assert.equal(a.rfqId, 'r1');
  assert.match(a.terms, /Payment: 30 days/);
  assert.match(a.terms, /GST 28% extra/);
  assert.equal(a.deliveryStatus, 'Pending');
});

test('MR items move to RFQs once, merged by material', () => {
  const m1 = { id: 'm1', items: [{ id: 'x', matId: 'cem', name: 'Cement', unit: 'Bag', qty: 50 }, { id: 'y', matId: '', name: 'Binding wire', unit: 'Kg', qty: 20 }] };
  const m2 = { id: 'm2', items: [{ id: 'z', matId: 'cem', name: 'Cement', unit: 'Bag', qty: 30 }] };
  let n = 0;
  const items = rfqItemsFromMrs([m1, m2], [], () => 'it' + (++n));
  assert.equal(items.length, 2);
  assert.equal(items[0].qty, 80);
  assert.deepEqual(items[0].mrRefs, [{ mrId: 'm1', itemId: 'x' }, { mrId: 'm2', itemId: 'z' }]);
  const rfqs = [{ status: 'sent', items }];
  assert.equal(pendingMrItems(m1, rfqs).length, 0);
  assert.equal(pendingMrItems(m1, [{ status: 'cancelled', items }]).length, 2);   // a cancelled RFQ frees them
});

test('RFQ status follows quotes until approval stages', () => {
  assert.equal(rfqQuoteStatus({ ...rfq(), status: 'sent' }), 'quoted');
  assert.equal(rfqQuoteStatus({ ...rfq(), quotes: {}, status: 'quoted' }), 'sent');
  assert.equal(rfqQuoteStatus({ ...rfq(), status: 'approved' }), 'approved');
});

test('last purchase rate, phone format and days left', () => {
  const pos = [{ date: '2026-01-02', poNo: 'PO-1', items: [{ rawMatId: 'cem', rate: 360 }] }, { date: '2026-02-01', poNo: 'PO-2', items: [{ rawMatId: 'cem', rate: 372 }] }];
  assert.deepEqual(lastPurchaseRate(pos, 'cem'), { rate: 372, date: '2026-02-01', poNo: 'PO-2', vendorId: undefined });
  assert.equal(lastPurchaseRate(pos, 'cem', '2026-01-15').rate, 360);
  assert.equal(lastPurchaseRate(pos, 'stl'), null);
  assert.equal(wa('98765 43210'), '919876543210');
  assert.equal(wa('+971 50 123 4567'), '971501234567');
  assert.equal(wa(''), '');
  assert.equal(daysLeft('2026-03-05', '2026-03-01'), 4);
  assert.equal(daysLeft('2026-02-27', '2026-03-01'), -2);
});
