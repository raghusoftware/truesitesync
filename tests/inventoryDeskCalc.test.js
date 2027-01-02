import test from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../js/modules/inventoryDeskCalc.js';

const T = (id, date, type, qty, rate = 0, extra = {}) => ({ id, date, siteId: 's1', rawMaterialId: 'cem', type, qty, rate, ...extra });
const tx = [
  T('tx_in_1', '2026-01-01', 'IN', 100, 400),
  T('tx_in_2', '2026-03-01', 'IN', 100, 420),
  T('tx_mi_1', '2026-03-10', 'OUT', 120),
  T('tx_mi_2', '2026-03-12', 'IN', 10),          // issue return
  T('tx_itf_1', '2026-03-15', 'OUT', 20),        // transfer out
  T('tx_wst_1', '2026-03-20', 'OUT', 5, 0, { kind: 'wastage' }),
  T('tx_aud_1', '2026-03-25', 'OUT', 2),         // audit shortage
];

test('movement kinds from ids', () => {
  assert.deepEqual(tx.map(I.txKind), ['receipt', 'receipt', 'issue', 'return', 'transfer_out', 'wastage', 'audit_minus']);
  assert.equal(I.txKind({ type: 'CONSUME' }), 'consume');
});

test('book stock and FIFO layers', () => {
  assert.equal(I.bookStock(tx, 'cem', 's1'), 63);
  assert.equal(I.bookStock(tx, 'cem', 's1', '2026-03-10'), 80);
  const L = I.fifoLayers(tx, 'cem', 's1');
  // 100@400 + 100@420, out 120 → 80@420, +10 return (rate 420) → out 20+5+2 eats 27 of the 80
  assert.equal(L.reduce((s, x) => s + x.qty, 0), 63);
  assert.equal(L[0].rate, 420);
});

test('weighted average and FIFO valuation', () => {
  const w = I.weightedAvg(tx, 'cem', 's1', '2026-03-05');
  assert.equal(w.qty, 200); assert.equal(w.rate, 410); assert.equal(w.value, 82000);
  const v = I.valuation({ materials: [{ id: 'cem' }], tx, store: 's1', asOf: '2026-12-31', method: 'fifo' });
  assert.equal(v[0].qty, 63); assert.equal(v[0].value, 63 * 420);
});

test('ageing buckets and dead stock', () => {
  const a = I.ageing(tx, 'cem', 's1', '2026-04-15');
  assert.equal(a[1].qty + a[0].qty + a[2].qty, 63); // all received ≤ 90 days ago
  const dead = I.deadStock({ materials: [{ id: 'cem' }], tx, store: 's1', asOf: '2026-08-01', days: 90 });
  assert.equal(dead.length, 1); assert.equal(dead[0].last, '2026-03-20');
  assert.equal(I.deadStock({ materials: [{ id: 'cem' }], tx, store: 's1', asOf: '2026-04-01', days: 90 }).length, 0);
});

test('reservations stop double promising', () => {
  const res = [{ id: 'r1', status: 'active', matId: 'cem', storeId: 's1', qty: 50 }];
  assert.equal(I.reserved(res, 'cem', 's1'), 50);
  assert.match(I.checkReservation({ id: 'r2', matId: 'cem', storeId: 's1', qty: 20 }, { tx, reservations: res }), /Only 13 free/);
  assert.equal(I.checkReservation({ id: 'r2', matId: 'cem', storeId: 's1', qty: 13 }, { tx, reservations: res }), '');
  I.drawReservation(res[0], 50); assert.equal(res[0].status, 'issued');
});

test('reorder list uses reserved and on-order stock', () => {
  const mats = [{ id: 'cem', reorderLevel: 80, reorderQty: 200 }, { id: 'x', minStock: 0 }];
  let L = I.reorderList({ materials: mats, tx, reservations: [], store: 's1' });
  assert.equal(L.length, 1); assert.equal(L[0].qty, 200);
  L = I.reorderList({ materials: mats, tx, onOrder: { cem: 50 }, store: 's1' });
  assert.equal(L.length, 0);
  assert.deepEqual(I.openRequestQty([{ status: 'submitted', items: [{ matId: 'cem', qty: 5 }] }, { status: 'ordered', items: [{ matId: 'cem', qty: 9 }] }]), { cem: 5 });
});

test('batches with FEFO and expiry', () => {
  const b = [
    T('a', '2026-01-01', 'IN', 50, 1, { batch: 'L1', expiry: '2026-06-30' }),
    T('b', '2026-01-05', 'IN', 50, 1, { batch: 'L2', expiry: '2026-03-31' }),
    T('c', '2026-01-10', 'OUT', 60),
  ];
  const bal = I.batchBalances(b, 'cem', 's1');
  assert.deepEqual(bal.map(x => [x.batch, x.qty]), [['L1', 40]]);
  assert.equal(I.expiryState('2026-06-30', '2026-06-10'), 'soon');
  assert.equal(I.expiryState('2026-06-30', '2026-07-01'), 'expired');
});

test('reconciliation adds up', () => {
  const R = I.reconcile({ tx, matId: 'cem', store: 's1', from: '2026-03-01', to: '2026-03-31', audits: [{ matId: 'cem', siteId: 's1', date: '2026-03-25', book: 65, actual: 63 }] });
  assert.equal(R.opening, 100); assert.equal(R.receipt, 100); assert.equal(R.return, 10);
  assert.equal(R.issue, 120); assert.equal(R.transfer_out, 20); assert.equal(R.wastage, 5); assert.equal(R.audit, -2);
  assert.equal(R.closing, 63); assert.equal(R.variance, -2);
});

test('BOQ consumption theoretical vs actual', () => {
  const measured = I.measuredByCode([{ projectId: 'p', date: '2026-03-05', entries: [{ code: 'C1', qty: 10 }] }, { projectId: 'q', entries: [{ code: 'C1', qty: 99 }] }], 'p');
  assert.deepEqual(measured, { C1: 10 });
  const recipeFor = c => c === 'C1' ? { ingredients: [{ rawMatId: 'cem', qty: 8, wastage: 2.5 }] } : null;
  const ptx = tx.map(t => ({ ...t, siteId: 'p' })).concat({ id: 'tx_c_1', siteId: 'p', rawMaterialId: 'cem', type: 'CONSUME', qty: 500, date: '2026-03-05' });
  const C = I.consumption({ measured, recipeFor, tx: ptx, store: 'p', materials: [{ id: 'cem', name: 'Cement' }] });
  assert.equal(C[0].theo, 82); assert.equal(C[0].actual, 115); // 120 issued + 5 wastage − 10 back
  assert.equal(C[0].status, 'over');
});

test('gate pass numbering, status and returns', () => {
  assert.equal(I.nextGpNo([{ gpNo: 'RGP-0004' }, { gpNo: 'NRGP-0009' }], 'RGP'), 'RGP-0005');
  const gp = { kind: 'RGP', expectedReturn: '2026-03-10', items: [{ id: 'i1', name: 'Pump', qty: 2, returnedQty: 0 }] };
  assert.equal(I.gpStatus(gp, '2026-03-01'), 'open');
  assert.equal(I.gpStatus(gp, '2026-03-11'), 'overdue');
  assert.match(I.checkGpReturn(gp, [{ id: 'i1', qty: 3 }]), /only 2 still out/);
  gp.items[0].returnedQty = 2; assert.equal(I.gpStatus(gp, '2026-03-11'), 'closed');
  assert.equal(I.gpStatus({ kind: 'NRGP', items: [] }), 'out');
});
