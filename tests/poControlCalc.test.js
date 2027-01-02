import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stageOf, displayStatus, nextStages, scheduleOf, scheduleErrors, deliveryStatus, deliveriesDue,
  amendmentChanges, amendmentErrors, needsApproval, applyAmendment, poLabel, receivedByMat,
} from '../js/modules/poControlCalc.js';

const po = () => ({
  id: 'po1', poNo: 'PO-006', date: '2026-03-01', deliveryDate: '2026-03-05', vendorId: 'v', totalAmount: 41000,
  items: [
    { rawMatId: 'cem', qty: 100, rate: 370, amount: 37000, schedule: [{ date: '2026-03-03', qty: 40 }, { date: '2026-03-10', qty: 60 }] },
    { rawMatId: 'wire', qty: 50, rate: 80, amount: 4000 },
  ],
});
const grn = (matId, qty, date = '2026-03-04') => ({ poId: 'po1', matId, qty, date });
const name = id => ({ cem: 'Cement', wire: 'Wire', sand: 'Sand' }[id] || id);

test('stages default to Issued; status follows receipts; cancel blocked once received', () => {
  assert.equal(stageOf({}), 'issued');
  assert.equal(displayStatus(po(), []).label, 'Issued');
  assert.equal(displayStatus({ ...po(), stage: 'acknowledged' }, []).label, 'Acknowledged');
  assert.equal(displayStatus(po(), [grn('cem', 10)]).label, 'Partly received');
  assert.equal(displayStatus(po(), [grn('cem', 100), grn('wire', 60)]).label, 'Received');
  assert.equal(displayStatus({ ...po(), stage: 'closed' }, [grn('cem', 10)]).label, 'Closed');
  assert.deepEqual(nextStages({ ...po(), stage: 'draft' }, []), ['issued', 'cancelled']);
  assert.deepEqual(nextStages(po(), []), ['acknowledged', 'closed', 'cancelled']);
  assert.deepEqual(nextStages(po(), [grn('cem', 1)]), ['acknowledged', 'closed']);
  assert.deepEqual(receivedByMat(po(), [grn('cem', 10), grn('cem', 5.5), { poId: 'x', matId: 'cem', qty: 9 }]), { cem: 15.5 });
});

test('schedule defaults to one line on the delivery date and must add up', () => {
  assert.deepEqual(scheduleOf(po(), po().items[1]), [{ date: '2026-03-05', qty: 50 }]);
  assert.deepEqual(scheduleErrors([{ date: '2026-03-03', qty: 40 }, { date: '2026-03-10', qty: 60 }], 100, 'Cement'), []);
  assert.deepEqual(scheduleErrors([{ date: '2026-03-03', qty: 40 }], 100, 'Cement'), ['Cement: schedule adds up to 40, ordered 100']);
  assert.equal(scheduleErrors([{ date: '', qty: 0 }], 0, 'X').length, 2);
});

test('overdue lines: receipts fill the earliest line first', () => {
  const s = deliveryStatus(po(), [grn('cem', 25)], '2026-03-06');
  const c = s.items[0];
  assert.deepEqual(c.lines.map(l => [l.state, l.received, l.short]), [['overdue', 25, 15], ['due', 0, 60]]);
  assert.equal(c.overdueQty, 15);
  assert.equal(c.lines[0].daysLate, 3);
  assert.equal(s.items[1].overdueQty, 50);            // wire due 5 Mar, nothing came
  assert.equal(s.overdueItems, 2);
  assert.equal(s.firstLate, '2026-03-03');
  assert.equal(s.nextDue, '2026-03-10');
  assert.equal(s.maxDaysLate, 3);
  assert.equal(deliveryStatus({ ...po(), stage: 'closed' }, [], '2026-03-20').overdueItems, 0);
  assert.equal(deliveryStatus(po(), [grn('cem', 100), grn('wire', 50)], '2026-03-20').overdueItems, 0);
});

test('deliveries due list: overdue first, then due within the window', () => {
  const list = deliveriesDue([po(), { ...po(), id: 'po2', stage: 'cancelled' }], [], '2026-03-04', 7);
  assert.deepEqual(list.map(x => [x.matId, x.state, x.date]), [['cem', 'overdue', '2026-03-03'], ['wire', 'due', '2026-03-05'], ['cem', 'due', '2026-03-10']]);
  assert.equal(deliveriesDue([po()], [], '2026-03-01', 2).length, 1);
});

test('amendment changes, errors and approval need', () => {
  const next = { items: [{ rawMatId: 'cem', qty: 120, rate: 365 }, { rawMatId: 'sand', qty: 10, rate: 900 }], deliveryDate: '2026-03-08', terms: '' };
  assert.deepEqual(amendmentChanges(po(), next, name), ['Cement qty 100 → 120', 'Cement rate 370 → 365', 'Added Sand: 10 @ 900', 'Removed Wire (50)', 'Delivery date 2026-03-05 → 2026-03-08', 'Value 41000 → 52800']);
  assert.deepEqual(amendmentErrors(po(), next, [], 'Client added slab', name), []);
  assert.deepEqual(amendmentErrors(po(), next, [grn('wire', 5)], '', name), ['Give a reason for the amendment', 'Wire has deliveries — it can\'t be removed']);
  assert.deepEqual(amendmentErrors(po(), { ...next, items: [{ rawMatId: 'cem', qty: 20, rate: 370 }, { rawMatId: 'wire', qty: 50, rate: 80 }] }, [grn('cem', 30)], 'x', name), ['Cement: 30 already received — can\'t order less']);
  assert.deepEqual(amendmentErrors(po(), { items: po().items, deliveryDate: '2026-03-05' }, [], 'x', name), ['Nothing was changed']);
  assert.equal(needsApproval(po(), next), true);
  assert.equal(needsApproval(po(), { items: [{ rawMatId: 'cem', qty: 100, rate: 360 }] }), false);
  assert.equal(needsApproval({ ...po(), stage: 'draft' }, next), false);
});

test('applying an amendment bumps the revision and keeps history', () => {
  const p = po();
  const r = applyAmendment(p, { items: [{ rawMatId: 'cem', qty: 100, rate: 360 }, { rawMatId: 'wire', qty: 60, rate: 80 }], deliveryDate: '2026-03-07', terms: 'Net 30' },
    { by: 'Asha', at: '2026-03-02T10:00:00Z', reason: 'Rate negotiated', name });
  assert.equal(r.revNo, 1);
  assert.equal(r.totalAmount, 36000 + 4800);
  assert.deepEqual(r.items[0].schedule, p.items[0].schedule);   // same qty → schedule kept
  assert.equal(r.items[1].schedule, undefined);
  assert.equal(r.revisions[0].before.totalAmount, 41000);
  assert.equal(r.revisions[0].reason, 'Rate negotiated');
  assert.match(r.revisions[0].changes.join('|'), /Cement rate 370 → 360/);
  assert.equal(poLabel({ ...p, ...r }), 'PO-006 Rev 1');
  assert.equal(poLabel(p), 'PO-006');
  const g = applyAmendment({ ...p, freight: 500, items: p.items.map(i => ({ ...i, gstPct: 18 })) }, { items: [{ rawMatId: 'cem', qty: 100, rate: 370 }] }, { by: 'A', at: '2026-03-02', reason: 'drop wire', name });
  assert.equal(g.gstAmount, 6660);
  assert.equal(g.grandTotal, 37000 + 6660 + 500);
});
