import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRef, impactLabel, filterItems, totals, linkToMeeting, applyDecision, lastDecision, isOpen } from '../js/modules/delayLogCalc.js';

const items = [
  { id: 'a', refNo: 'IDC-001', type: 'Delay', date: '2026-01-05', impactDays: 2, impactHours: 4, costImpact: 5000, reasonCat: 'Weather', initiator: 'External', status: 'Open', locationId: 'L1', title: 'Rain' },
  { id: 'b', refNo: 'IDC-002', type: 'Client Change', date: '2026-01-08', impactDays: 3, reasonCat: 'Client Request/Hold', initiator: 'Client', status: 'Closed', locationId: 'L2', title: 'Tile change', reference: 'DWG-A-102' },
  { id: 'c', refNo: 'IDC-010', type: 'Site Issue', date: '2026-01-10', impactHours: 6, reasonCat: 'Material', initiator: 'Site Team', status: 'Decision Taken', locationId: 'L1', title: 'Cement late' },
];

test('reference numbers and impact labels', () => {
  assert.equal(nextRef(items), 'IDC-011');
  assert.equal(nextRef([]), 'IDC-001');
  assert.equal(impactLabel(items[0]), '2d 4h');
  assert.equal(impactLabel(items[1]), '3 days');
  assert.equal(impactLabel(items[2]), '6h');
  assert.equal(impactLabel({}), '—');
});

test('filters by location, dates, type, reason, status and text', () => {
  assert.deepEqual(filterItems(items, { locationId: 'L1' }).map(x => x.id), ['c', 'a']);
  assert.deepEqual(filterItems(items, { from: '2026-01-06', to: '2026-01-09' }).map(x => x.id), ['b']);
  assert.deepEqual(filterItems(items, { type: 'Client Change' }).map(x => x.id), ['b']);
  assert.deepEqual(filterItems(items, { reasonCat: 'Material' }).map(x => x.id), ['c']);
  assert.deepEqual(filterItems(items, { status: 'open' }).map(x => x.id), ['c', 'a']);
  assert.deepEqual(filterItems(items, { status: 'Closed' }).map(x => x.id), ['b']);
  assert.deepEqual(filterItems(items, { q: 'dwg-a' }).map(x => x.id), ['b']);
});

test('totals: delay days, cost and days by initiator', () => {
  const t = totals(items, 8);
  assert.equal(t.count, 3); assert.equal(t.open, 2); assert.equal(t.cost, 5000);
  assert.equal(t.days, 6.25);
  assert.deepEqual(t.byInitiator, { External: 2.5, Client: 3, 'Site Team': 0.75 });
});

test('linking to a meeting marks it discussed once', () => {
  const it = { id: 'x', status: 'Open' }, mt = { id: 'm1', title: 'Weekly review', date: '2026-01-12' };
  linkToMeeting(it, mt, 'PM'); linkToMeeting(it, mt, 'PM');
  assert.equal(it.status, 'Discussed in Meeting');
  assert.deepEqual(mt.itemIds, ['x']);
  assert.equal(it.history.length, 1);
  const closed = { id: 'y', status: 'Closed' }; linkToMeeting(closed, mt, 'PM');
  assert.equal(closed.status, 'Closed');
});

test('decision is stored on the item, one per meeting, with history and status', () => {
  const it = { id: 'x', status: 'Open' };
  const m1 = { id: 'm1', title: 'Weekly review', date: '2026-01-12' }, m2 = { id: 'm2', title: 'Client meeting', date: '2026-01-19' };
  applyDecision(it, m1, { action: 'Extend Date / EOT', notes: '3 days EOT', owner: 'Ravi', due: '2026-01-15' }, 'PM', '2026-01-12T10:00:00Z');
  assert.equal(it.status, 'Decision Taken');
  applyDecision(it, m1, { action: 'Extend Date / EOT', notes: '4 days EOT', owner: 'Ravi', due: '2026-01-15', status: 'Closed' }, 'PM', '2026-01-12T11:00:00Z');
  assert.equal(it.decisions.length, 1);
  assert.equal(it.decisions[0].notes, '4 days EOT');
  assert.equal(it.status, 'Closed'); assert.equal(isOpen(it), false);
  applyDecision(it, m2, { action: 'Raise Variation' }, 'PM', '2026-01-19T09:00:00Z');
  assert.equal(it.decisions.length, 2);
  assert.equal(lastDecision(it).action, 'Raise Variation');
  assert.deepEqual(it.history.map(h => h.kind), ['meeting', 'decision', 'decision', 'meeting', 'decision']);
  assert.match(it.history[1].text, /2026-01-12 · Extend Date \/ EOT — 3 days EOT · Owner: Ravi · Due 2026-01-15 · Decision Taken/);
});
