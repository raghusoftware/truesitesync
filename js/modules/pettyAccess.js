/**
 * pettyAccess.js — who sees which petty-cash wallet (no DOM, unit-tested).
 *
 * Petty cash lives at business level: one wallet per person across every project. A wallet is
 * private to its holder (and whoever created it). Also allowed:
 *   - owners / admins (full-access roles): every wallet
 *   - a Supervisor: wallets of people on the same site(s) (project.teamMembers)
 *   - a user given "View others' petty cash" (rbac flag `can_view_others_petty_cash`): every wallet
 * Everyone else sees only their own. scopePetty() applies this to the data itself, so a restricted
 * device never stores other people's petty cash (memory, localStorage, IndexedDB).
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
export const isSupervisorRole = role => /supervisor/i.test(String(role || ''));

/** Users & Roles ids on the same site(s) as this user (project.teamMembers). */
export function siteMateIds(userId, projects) {
  const out = new Set();
  if (!userId) return out;
  (projects || []).forEach(p => {
    const tm = Array.isArray(p.teamMembers) ? p.teamMembers : [];
    if (tm.includes(userId)) tm.forEach(id => out.add(id));
  });
  return out;
}

/** May this user see this wallet? ctx = { isFull, projects } */
export function canSeeWallet(c, user, ctx = {}) {
  if (!c) return false;
  if (canViewAllPetty(user, ctx.isFull)) return true;
  if (isOwnWallet(c, user)) return true;
  if (user.id && (c.createdById === user.id)) return true;
  if (isSupervisorRole(user.role) && c.userId && siteMateIds(user.id, ctx.projects).has(c.userId)) return true;
  return false;
}

const _full = (user, isFull) => !!(typeof isFull === 'function' ? isFull(user.role) : isFull);
/** Log an expense / return cash from this wallet: its holder, or an owner / admin entering vouchers. */
export function canUseWallet(c, user, isFull) {
  if (!c) return false;
  if (!user) return true;
  return _full(user, isFull) || isOwnWallet(c, user);
}
/** Confirm or dispute money received: only the holder. An admin may do it only for a wallet with no login attached. */
export function canConfirmTransfer(c, user, isFull) {
  if (!c) return false;
  if (!user) return true;
  if (isOwnWallet(c, user)) return true;
  return _full(user, isFull) && !c.userId && !c.email;
}
/** Delete a petty-cash entry: admins any; the holder only their own expense / return (never money sent to them). */
export function canDeleteTxn(t, c, user, isFull) {
  if (!t || !c) return false;
  if (!user || _full(user, isFull)) return true;
  if (t.type === 'TRANSFER') return false;
  return isOwnWallet(c, user) && (!t.createdById || t.createdById === user.id);
}

/** `isFull` may be the ctx object { isFull, projects } or the legacy boolean / function. */
export function visibleWallets(custs, user, isFull, projects) {
  const ctx = isFull && typeof isFull === 'object' ? isFull : { isFull, projects };
  return (custs || []).filter(c => canSeeWallet(c, user, ctx));
}

/**
 * The petty-cash data this user may hold. Txns follow their wallet; a txn the user entered
 * themselves stays visible. Returns null when nothing needs hiding (sees everything).
 */
export function scopePetty(custs, txns, user, ctx = {}) {
  if (canViewAllPetty(user, ctx.isFull)) return null;
  const vis = (custs || []).filter(c => canSeeWallet(c, user, ctx));
  const ids = new Set(vis.map(c => c.id));
  return { custodians: vis, txns: (txns || []).filter(t => ids.has(t.custodianId) || (user.id && t.createdById === user.id)), ids };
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
