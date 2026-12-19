/**
 * pettyAccess.js — who sees which petty-cash wallet (no DOM, unit-tested).
 *
 * Petty cash lives at business level: one wallet per person across every project. A wallet is
 * private to its holder; owners / admins (full-access roles) see every wallet, and so does a user
 * given "Can view others' petty cash" (rbac user flag `can_view_others_petty_cash`).
 *
 *   canViewAllPetty(user, isFull)     → sees every wallet
 *   canFundPetty(user, isFull)        → may add supervisors and send funds (full-access only)
 *   isOwnWallet(c, user)              → the wallet belongs to this user
 *   visibleWallets(custs, user, isFull)
 *   walletKey(c)                      → identity used to merge per-project wallets of one person
 *   mergeWallets(custs, txns)         → { custodians, remap, merged } — one wallet per person,
 *                                       projectId cleared; txns keep their projectId as allocation
 */

const low = s => String(s || '').trim().toLowerCase();

/** `isFull` = isFullAccessRole(role). No logged-in RBAC user (solo owner) sees everything. */
export function canViewAllPetty(user, isFull) {
  if (!user) return true;
  if (typeof isFull === 'function' ? isFull(user.role) : isFull) return true;
  return !!(user.can_view_others_petty_cash || user.canViewOthersPettyCash);
}
export function canFundPetty(user, isFull) {
  if (!user) return true;
  return !!(typeof isFull === 'function' ? isFull(user.role) : isFull);
}
export function isOwnWallet(c, user) {
  if (!c || !user) return false;
  return (!!c.userId && c.userId === user.id) || (!!c.email && !!user.email && low(c.email) === low(user.email));
}
export function visibleWallets(custs, user, isFull) {
  const all = canViewAllPetty(user, isFull);
  return (custs || []).filter(c => all || isOwnWallet(c, user));
}

export const walletKey = c => (c.userId ? 'u:' + c.userId : c.email ? 'e:' + low(c.email) : 'n:' + low(c.name));

/**
 * One wallet per person. The oldest wallet of a person is kept (deterministic, so every device
 * merges the same way); the others' txns move onto it.
 */
export function mergeWallets(custs, txns) {
  const groups = {};
  (custs || []).forEach(c => { (groups[walletKey(c)] = groups[walletKey(c)] || []).push(c); });
  const remap = {}, keep = [];
  let merged = 0;
  Object.values(groups).forEach(list => {
    list.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0) || String(a.id).localeCompare(String(b.id)));
    const head = list[0];
    keep.push(head.projectId ? { ...head, projectId: null } : head);
    list.slice(1).forEach(c => { remap[c.id] = head.id; merged++; });
  });
  const moved = (txns || []).filter(t => remap[t.custodianId]).length;
  return { custodians: keep, remap, merged, moved, changed: merged > 0 || (custs || []).some(c => c.projectId) };
}
