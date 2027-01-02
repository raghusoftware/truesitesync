/**
 * builderCalc.js — pure rules for Builder mode (Units & Bookings).
 *
 * A builder/developer sells units (flats, shops, plots). Each unit moves
 * Available → Booked → Sold → Registered (or Cancelled), carries a buyer and an
 * agreement value, and collects money in instalments (receipts). These helpers
 * derive a unit's value, what has been collected and the balance due, plus a
 * project-wide inventory + collection summary. No DOM, no state — unit-tested.
 */
export const UNIT_STATUS = ['Available', 'Booked', 'Sold', 'Registered', 'Cancelled'];
export const SOLD_STATUSES = ['Booked', 'Sold', 'Registered']; // counts as inventory sold / money owed
export const UNIT_TYPES = ['1 BHK', '2 BHK', '3 BHK', '4 BHK', 'Studio', 'Shop', 'Office', 'Plot', 'Villa', 'Penthouse', 'Other'];
export const PAY_MODES = ['Bank transfer', 'Cheque', 'UPI', 'Cash', 'Loan disbursement', 'Other'];
export const MILESTONES = ['Booking', 'Agreement', 'On slab', 'On completion', 'On possession', 'Registration', 'Other'];

const num = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };

/** Agreement value of a unit: explicit agreement value, else price, else area × rate. */
export function unitValue(u = {}) {
  if (num(u.agreementValue) > 0) return num(u.agreementValue);
  if (num(u.price) > 0) return num(u.price);
  return Math.round(num(u.area) * num(u.rate));
}

/** Total collected against a unit (sum of its receipts). */
export function collected(u = {}) {
  return (u.receipts || []).reduce((s, r) => s + num(r.amount), 0);
}

/** Balance still due on a booked/sold/registered unit (never negative). */
export function balanceDue(u = {}) {
  return SOLD_STATUSES.includes(u.status) ? Math.max(0, unitValue(u) - collected(u)) : 0;
}

/** % of the agreement value collected (0–100), or null when there is no value. */
export function collectedPct(u = {}) {
  const v = unitValue(u);
  return v > 0 ? Math.min(100, Math.round(collected(u) / v * 100)) : null;
}

/** Project-wide inventory + money summary. */
export function builderSummary(units = []) {
  const U = units.filter(u => u && !u.deleted);
  const byStatus = {};
  UNIT_STATUS.forEach(s => (byStatus[s] = 0));
  let soldValue = 0, collectedTot = 0, outstanding = 0;
  U.forEach(u => {
    byStatus[u.status] = (byStatus[u.status] || 0) + 1;
    if (SOLD_STATUSES.includes(u.status)) {
      soldValue += unitValue(u);
      collectedTot += collected(u);
      outstanding += balanceDue(u);
    }
  });
  const soldCount = SOLD_STATUSES.reduce((s, st) => s + (byStatus[st] || 0), 0);
  return {
    total: U.length,
    byStatus,
    available: byStatus['Available'] || 0,
    soldCount,
    soldValue,
    collected: collectedTot,
    outstanding,
    inventoryValue: U.filter(u => u.status === 'Available').reduce((s, u) => s + unitValue(u), 0),
  };
}

/** Per-project roll-up (tower/scheme grouping by `project`). */
export function byProject(units = []) {
  const U = units.filter(u => u && !u.deleted);
  const m = {};
  U.forEach(u => {
    const k = u.project || 'Unassigned';
    const g = (m[k] ||= { project: k, total: 0, available: 0, sold: 0, soldValue: 0, collected: 0, outstanding: 0 });
    g.total++;
    if (u.status === 'Available') g.available++;
    if (SOLD_STATUSES.includes(u.status)) { g.sold++; g.soldValue += unitValue(u); g.collected += collected(u); g.outstanding += balanceDue(u); }
  });
  return Object.values(m).sort((a, b) => b.soldValue - a.soldValue || b.total - a.total);
}
