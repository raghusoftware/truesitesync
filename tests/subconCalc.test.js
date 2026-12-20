import test from 'node:test';
import assert from 'node:assert/strict';
import { activeWo, advancePaid, billDeductions, netOf, payableOf, certifyLines, materialLedger, materialPending, account, finalSettlement, complianceState, complianceAlerts, performance, isMobAdvance } from '../js/modules/subconCalc.js';

const wo = { id: 'w1', gangId: 'g1', projectId: 'p1', status: 'agreed', total: 100000, payment: { retentionPct: 5, retentionCapPct: 2, advancePct: 10, advanceRecoveryPct: 20 } };

test('governing work order', () => {
  const L = [{ id: 'd', gangId: 'g1', projectId: 'p1', status: 'draft', date: '2026-12-10' }, wo, { id: 'x', gangId: 'g2', status: 'agreed' }];
  assert.equal(activeWo(L, 'g1', 'p1').id, 'w1');
  assert.equal(activeWo(L.slice(0, 1), 'g1', 'p1').id, 'd');
  assert.equal(activeWo(L, 'g9', 'p1'), null);
});

test('mobilisation advance is found by reference', () => {
  const ex = [{ gangId: 'g1', ref: 'MOB-ADV WO-001', amount: 10000 }, { gangId: 'g1', ref: 'LB-001', amount: 500 }, { gangId: 'g2', ref: 'mob-adv', amount: 99 }];
  assert.equal(advancePaid(ex, 'g1'), 10000); assert.ok(isMobAdvance({ ref: ' mob-adv x' }));
});

test('deductions: retention capped, advance recovered until done, material limited', () => {
  const d1 = billDeductions({ gross: 30000, wo, prior: [], advanceGiven: 10000, materialPending: 2000, tdsPct: 1 });
  assert.deepEqual([d1.retention, d1.advance, d1.material, d1.tds], [1500, 6000, 2000, 300]);
  assert.equal(d1.net, 30000 - 1500 - 6000 - 2000 - 300);
  const prior = [{ deductions: d1 }];
  const d2 = billDeductions({ gross: 30000, wo, prior, advanceGiven: 10000, materialPending: 0, tdsPct: 0 });
  assert.equal(d2.retention, 500);      // cap 2% of 1,00,000 = 2,000; 1,500 already held
  assert.equal(d2.advance, 4000);       // only 4,000 of the 10,000 left
  const d3 = billDeductions({ gross: 1000, wo: null, prior: [], advanceGiven: 0, materialPending: 5000 });
  assert.deepEqual([d3.retention, d3.material, d3.net], [0, 1000, 0]);
  assert.equal(netOf(1000, { retention: 50, tds: 10 }), 940);
  assert.equal(payableOf({ gross: 100 }), 100); assert.equal(payableOf({ gross: 100, net: 80 }), 80);
});

test('certified quantity replaces claimed for the amount', () => {
  const L = certifyLines([{ key: 'a', qty: 100, rate: 20 }, { key: 'b', qty: 10, rate: 5 }], { a: 90 });
  assert.deepEqual(L.map(l => [l.claimedQty, l.qty, l.amount]), [[100, 90, 1800], [10, 10, 50]]);
});

test('material ledger and recovery', () => {
  const issues = [{ gangId: 'g1', projectId: 'p1', type: 'ISSUE', items: [{ matId: 'cem', qty: 100 }, { matId: 'sand', qty: 10 }] },
    { gangId: 'g1', projectId: 'p1', type: 'RETURN', items: [{ matId: 'cem', qty: 5 }] }, { gangId: 'g2', projectId: 'p1', type: 'ISSUE', items: [{ matId: 'cem', qty: 50 }] }];
  const L = materialLedger(issues, 'g1', 'p1', { allow: { cem: 80 }, wastagePct: 5, rateOf: id => ({ cem: 400, sand: 50 }[id]), nameOf: id => id });
  const cem = L.find(m => m.matId === 'cem');
  assert.deepEqual([cem.issued, cem.returned, cem.net, cem.limit, cem.excess, cem.recoverable], [100, 5, 95, 84, 11, 4400]);
  assert.equal(L.find(m => m.matId === 'sand').recoverable, 0);
  assert.equal(materialPending(L, [{ deductions: { material: 1400 } }]), 3000);
});

test('account and final settlement', () => {
  const bills = [{ gross: 30000, net: 20200, deductions: { retention: 1500, advance: 6000, material: 2000, tds: 300 } }, { gross: 30000, net: 25500, deductions: { retention: 500, advance: 4000 } }];
  const acc = account({ wo, bills, paid: 40000, advanceGiven: 10000, ledger: [{ recoverable: 3000 }] });
  assert.deepEqual([acc.gross, acc.retentionHeld, acc.advanceOut, acc.materialPending, acc.payable, acc.balance, acc.progressPct], [60000, 2000, 0, 1000, 45700, 5700, 60]);
  const fs = finalSettlement(acc);
  assert.deepEqual([fs.release, fs.deductions.material, fs.net, fs.totalPayable, fs.stillOwedByContractor], [2000, 1000, 1000, 6700, 0]);
  const fs2 = finalSettlement({ ...acc, advanceOut: 2500, materialPending: 0 });
  assert.deepEqual([fs2.deductions.advance, fs2.net, fs2.stillOwedByContractor], [2000, 0, 500]);
});

test('compliance expiry and performance', () => {
  assert.equal(complianceState({ expiry: '2026-12-01' }, '2026-12-10').state, 'expired');
  assert.equal(complianceState({ expiry: '2026-12-25' }, '2026-12-10').state, 'soon');
  assert.equal(complianceState({}, '2026-12-10').state, 'ok');
  assert.equal(complianceAlerts([{ expiry: '2027-06-01' }, { expiry: '2026-12-01' }], '2026-12-10').length, 1);
  assert.deepEqual(performance([{ quality: 4, speed: 3 }, { quality: 5, speed: 5, safety: 4 }]), { quality: 4.5, speed: 4, reliability: 0, safety: 4, overall: 4.2, count: 2 });
});
