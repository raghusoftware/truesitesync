/**
 * certCalc.js — pure rules for contractor bill certification (Builder mode).
 *
 * A contractor raises an RA (running-account) bill on the builder claiming a gross
 * amount. The builder reviews it against measurement, certifies an amount (≤ claimed),
 * then applies deductions — retention, TDS, advance recovery, penalty, other — to reach
 * the net payable. Payments are recorded against the net payable until it is cleared.
 * No DOM, no state — unit-tested.
 *
 *   Received → Under review → Certified → Paid   (or Rejected)
 */
export const CERT_STATUS = ['Received', 'Under review', 'Certified', 'Paid', 'Rejected'];
export const PAYABLE_STATUSES = ['Certified', 'Paid']; // net payable is owed once certified
export const PAY_MODES = ['Bank transfer', 'Cheque', 'UPI', 'RTGS / NEFT', 'Cash', 'Other'];

const num = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const r0 = x => Math.round(num(x));

/** The gross amount the builder stands behind: certified value once set, else the claim. */
export function certifiedBase(b = {}) {
  return num(b.certified) > 0 ? num(b.certified) : num(b.claimed);
}

/** Itemised deductions on the certified base. A percentage field drives the amount;
 *  an explicit *Amt override wins when provided. */
export function deductionBreakdown(b = {}) {
  const base = certifiedBase(b);
  const retention = num(b.retentionAmt) > 0 ? num(b.retentionAmt) : r0(base * num(b.retentionPct) / 100);
  const tds = num(b.tdsAmt) > 0 ? num(b.tdsAmt) : r0(base * num(b.tdsPct) / 100);
  const advance = r0(b.advanceRecovery);
  const penalty = r0(b.penalty);
  const other = r0(b.otherDeduction);
  return { retention, tds, advance, penalty, other, total: retention + tds + advance + penalty + other };
}

/** Net payable to the contractor after deductions (never negative). */
export function netPayable(b = {}) {
  return Math.max(0, certifiedBase(b) - deductionBreakdown(b).total);
}

/** Total already paid against this bill. */
export function paidTotal(b = {}) {
  return (b.payments || []).reduce((s, p) => s + num(p.amount), 0);
}

/** Balance still payable on a certified/paid bill (0 before it is certified). */
export function balancePayable(b = {}) {
  return PAYABLE_STATUSES.includes(b.status) ? Math.max(0, netPayable(b) - paidTotal(b)) : 0;
}

/** Portfolio summary across all bills (rejected excluded from money totals). */
export function certSummary(bills = []) {
  const B = bills.filter(b => b && !b.deleted);
  const byStatus = {};
  CERT_STATUS.forEach(s => (byStatus[s] = 0));
  let claimed = 0, certified = 0, net = 0, paid = 0, outstanding = 0;
  B.forEach(b => {
    byStatus[b.status] = (byStatus[b.status] || 0) + 1;
    if (b.status === 'Rejected') return;
    claimed += num(b.claimed);
    if (PAYABLE_STATUSES.includes(b.status)) {
      certified += certifiedBase(b);
      net += netPayable(b);
      paid += paidTotal(b);
      outstanding += balancePayable(b);
    }
  });
  const toReview = (byStatus['Received'] || 0) + (byStatus['Under review'] || 0);
  return { total: B.length, byStatus, toReview, claimed, certified, net, paid, outstanding };
}
