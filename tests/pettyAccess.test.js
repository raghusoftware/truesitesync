import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canViewAllPetty, canFundPetty, isOwnWallet, visibleWallets, mergeWallets, walletKey } from '../js/modules/pettyAccess.js';

const isFull = r => ['Admin', 'Owner', 'CEO'].includes(r);
const custs = [
  { id: 'c1', name: 'Ravi', userId: 'u1', projectId: 'p1', createdAt: 1 },
  { id: 'c2', name: 'Ravi', userId: 'u1', projectId: 'p2', createdAt: 5 },
  { id: 'c3', name: 'Sunil', email: 'Sunil@x.com', projectId: 'p1', createdAt: 2 },
  { id: 'c4', name: 'Field Cash', projectId: null, createdAt: 3 },
];

test('owners and admins see every wallet; a supervisor sees only their own', () => {
  assert.ok(canViewAllPetty(null, isFull));
  assert.ok(canViewAllPetty({ id: 'u9', role: 'Owner' }, isFull));
  const sup = { id: 'u1', role: 'Supervisor' };
  assert.ok(!canViewAllPetty(sup, isFull));
  assert.deepEqual(visibleWallets(custs, sup, isFull).map(c => c.id), ['c1', 'c2']);
  assert.deepEqual(visibleWallets(custs, { id: 'u7', email: 'sunil@X.com', role: 'Engineer' }, isFull).map(c => c.id), ['c3']);
});

test('"Can view others\' petty cash" opens every wallet but not funding', () => {
  const acc = { id: 'u5', role: 'Accountant', can_view_others_petty_cash: true };
  assert.equal(visibleWallets(custs, acc, isFull).length, 4);
  assert.ok(!canFundPetty(acc, isFull));
  assert.ok(canFundPetty({ role: 'Admin' }, isFull));
  assert.ok(!isOwnWallet(custs[0], acc));
});

test('per-project wallets of one person merge into the oldest one', () => {
  const txns = [{ id: 't1', custodianId: 'c2', projectId: 'p2' }, { id: 't2', custodianId: 'c1' }];
  const m = mergeWallets(custs, txns);
  assert.equal(m.merged, 1); assert.equal(m.moved, 1);
  assert.deepEqual(m.remap, { c2: 'c1' });
  assert.deepEqual(m.custodians.map(c => c.id).sort(), ['c1', 'c3', 'c4']);
  assert.ok(m.custodians.every(c => c.projectId == null));
  assert.equal(walletKey({ email: 'A@b.com' }), walletKey({ email: 'a@B.com ' }));
  assert.equal(mergeWallets(m.custodians, []).changed, false);
});
