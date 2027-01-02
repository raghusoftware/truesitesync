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

test('supervisor sees wallets of people on the same site; others only their own', async () => {
  const { canSeeWallet, scopePetty } = await import('../js/modules/pettyAccess.js');
  const projects = [{ id: 'p1', teamMembers: ['sup', 'u1'] }, { id: 'p2', teamMembers: ['u7'] }];
  const ws = [{ id: 'w1', userId: 'u1' }, { id: 'w7', userId: 'u7' }, { id: 'ws', userId: 'sup' }, { id: 'wc', name: 'Site cash', createdById: 'eng' }];
  const sup = { id: 'sup', role: 'Site Supervisor' };
  assert.deepEqual(ws.filter(c => canSeeWallet(c, sup, { isFull, projects })).map(c => c.id), ['w1', 'ws']);
  const eng = { id: 'eng', role: 'Engineer' };
  assert.deepEqual(ws.filter(c => canSeeWallet(c, eng, { isFull, projects })).map(c => c.id), ['wc']);
  const txns = [{ id: 't1', custodianId: 'w1' }, { id: 't7', custodianId: 'w7' }, { id: 'tx', custodianId: 'w7', createdById: 'sup' }];
  const s = scopePetty(ws, txns, sup, { isFull, projects });
  assert.deepEqual(s.txns.map(t => t.id), ['t1', 'tx']);
  assert.equal(scopePetty(ws, txns, { id: 'a', role: 'Admin' }, { isFull, projects }), null);
  assert.equal(scopePetty(ws, txns, { id: 'x', role: 'Engineer', can_view_others_petty_cash: true }, { isFull, projects }), null);
});

import { canUseWallet, canConfirmTransfer, canDeleteTxn } from '../js/modules/pettyAccess.js';
test('wallet actions: holder and admin use it; only the holder confirms; delete rules', () => {
  const full = r => ['Admin', 'Owner', 'CEO'].includes(r);
  const w = { id: 'c1', userId: 'e1', name: 'Ravi' };
  const noLogin = { id: 'c2', name: 'Site cash box' };
  const admin = { id: 'a1', role: 'Admin' }, holder = { id: 'e1', role: 'Engineer' }, sup = { id: 's1', role: 'Supervisor' }, other = { id: 'e2', role: 'Engineer' };
  assert.equal(canUseWallet(w, holder, full), true);
  assert.equal(canUseWallet(w, admin, full), true);
  assert.equal(canUseWallet(w, sup, full), false);
  assert.equal(canUseWallet(w, other, full), false);
  assert.equal(canConfirmTransfer(w, holder, full), true);
  assert.equal(canConfirmTransfer(w, admin, full), false, 'admin cannot confirm for someone who has a login');
  assert.equal(canConfirmTransfer(noLogin, admin, full), true, 'admin confirms for a wallet with no login');
  const tr = { type: 'TRANSFER', custodianId: 'c1', createdById: 'a1' }, ex = { type: 'EXPENSE', custodianId: 'c1', createdById: 'e1' }, exByAdmin = { type: 'EXPENSE', custodianId: 'c1', createdById: 'a1' };
  assert.equal(canDeleteTxn(tr, w, admin, full), true);
  assert.equal(canDeleteTxn(tr, w, holder, full), false, 'holder cannot delete money sent to them');
  assert.equal(canDeleteTxn(ex, w, holder, full), true);
  assert.equal(canDeleteTxn(exByAdmin, w, holder, full), false);
  assert.equal(canDeleteTxn(ex, w, sup, full), false);
});
