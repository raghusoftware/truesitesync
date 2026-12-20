/**
 * receivingCalc.js — pure rules for receiving and returns (unit-tested).
 *
 * A goods receipt (GRN line) can be inspected: accepted + rejected = received. Rejected quantity
 * leaves usable stock straight away and waits to go back to the supplier. A return to vendor (RTV)
 * sends back rejected quantity, or good quantity (excess, damaged later, wrong item), item-wise.
 *
 * GRN fields used: qty, rejectedQty, returnedRejQty, returnedGoodQty, expectedQty, qcStatus, poId, matId.
 * "Net received" for a PO = qty − rejectedQty − returnedGoodQty (what the site actually kept).
 */
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r3 = x => Math.round(x * 1000) / 1000;
const r2 = x => Math.round(x * 100) / 100;

export const RETURN_REASONS = ['Rejected in inspection', 'Excess delivery', 'Damaged', 'Wrong item / spec', 'Other'];
export const QC = { pending: 'Pending Inspection', accepted: 'Accepted', partial: 'Partly accepted', rejected: 'Rejected' };

/** Quantity the site kept from this GRN line. */
export const grnNetQty = g => r3(Math.max(0, N(g?.qty) - N(g?.rejectedQty) - N(g?.returnedGoodQty)));
/** Quantity that passed inspection (before any good-stock returns). */
export const grnAccepted = g => r3(Math.max(0, N(g?.qty) - N(g?.rejectedQty)));

/** What can still go back to the supplier from this GRN line. */
export function returnable(g) {
  return {
    rejected: r3(Math.max(0, N(g.rejectedQty) - N(g.returnedRejQty))),
    good: r3(Math.max(0, N(g.qty) - N(g.rejectedQty) - N(g.returnedGoodQty))),
  };
}

/** Problems with an inspection result (empty = fine). */
export function inspectionErrors(g, accepted, reason) {
  const q = N(g.qty), a = N(accepted);
  if (!(a >= 0)) return ['Accepted quantity is needed'];
  if (a > q + 1e-9) return [`Accepted can't be more than received (${q})`];
  const rej = r3(q - a);
  if (rej < N(g.returnedRejQty) - 1e-9) return [`${N(g.returnedRejQty)} already returned as rejected — reject at least that much`];
  if (rej > 0 && !String(reason || '').trim()) return ['Say why part of it was rejected'];
  return [];
}

/** New GRN fields after inspection. */
export function applyInspection(g, { accepted, reason = '', by = '', at = '' }) {
  const q = N(g.qty), a = r3(Math.min(q, Math.max(0, N(accepted)))), rej = r3(q - a);
  return {
    acceptedQty: a, rejectedQty: rej,
    qcStatus: rej <= 0 ? QC.accepted : a <= 0 ? QC.rejected : QC.partial,
    rejectReason: rej > 0 ? String(reason).trim() : '',
    inspectedBy: by, inspectedAt: at, qcApprovedAt: at,
  };
}

/** PO item rows with ordered vs net received: short / excess / ok. Skips cancelled POs. */
export function shortExcess(pos = [], grns = [], { stageOf = p => p.stage || 'issued' } = {}) {
  const out = [];
  pos.forEach(po => {
    const st = stageOf(po);
    if (st === 'cancelled' || st === 'draft') return;
    const mine = grns.filter(g => g.poId === po.id);
    if (!mine.length) return;
    const net = {}, gross = {}, rej = {};
    mine.forEach(g => { net[g.matId] = r3((net[g.matId] || 0) + grnNetQty(g)); gross[g.matId] = r3((gross[g.matId] || 0) + N(g.qty)); rej[g.matId] = r3((rej[g.matId] || 0) + N(g.rejectedQty)); });
    const mats = new Set([...(po.items || []).map(i => i.rawMatId), ...Object.keys(net)]);
    mats.forEach(m => {
      const it = (po.items || []).find(i => i.rawMatId === m);
      const ordered = N(it?.qty), got = N(net[m]);
      const diff = r3(got - ordered);
      if (Math.abs(diff) < 1e-9 && !rej[m]) return;
      const kind = diff > 1e-9 ? 'excess' : diff < -1e-9 ? 'short' : 'ok';
      if (kind === 'ok' && !rej[m]) return;
      if (kind === 'short' && !got && !rej[m]) return; // nothing delivered yet — that's the delivery schedule, not a short
      out.push({ poId: po.id, poNo: po.poNo, vendorId: po.vendorId, projectId: po.projectId, matId: m, rate: N(it?.rate),
        ordered, received: N(gross[m]), rejected: N(rej[m]), net: got, diff, kind, closed: st === 'closed',
        value: r2(Math.abs(diff) * N(it?.rate)) });
    });
  });
  return out.sort((a, b) => (a.kind === 'excess' ? 0 : 1) - (b.kind === 'excess' ? 0 : 1) || b.value - a.value);
}

/** GRN lines where the challan said more than what arrived (expectedQty vs qty). */
export function challanShorts(grns = []) {
  return grns.filter(g => N(g.expectedQty) > N(g.qty) + 1e-9).map(g => ({ grnId: g.id, grnNo: g.grnNo, matId: g.matId, vendorId: g.supplierId, challan: N(g.expectedQty), received: N(g.qty), short: r3(N(g.expectedQty) - N(g.qty)) }));
}

/** Problems with a return: lines [{grnId, qty, fromRejected}] against the GRN records. */
export function rtvErrors(lines, grnById, reason) {
  const errs = [];
  const use = lines.filter(l => N(l.qty) > 0);
  if (!use.length) return ['Enter a quantity to return'];
  if (!String(reason || '').trim()) errs.push('Pick a reason for the return');
  const want = {};
  use.forEach(l => { const k = l.grnId + (l.fromRejected ? ':r' : ':g'); want[k] = r3((want[k] || 0) + N(l.qty)); });
  Object.entries(want).forEach(([k, q]) => {
    const [id, kind] = k.split(':'); const g = grnById(id);
    if (!g) { errs.push('Goods receipt not found'); return; }
    const can = returnable(g)[kind === 'r' ? 'rejected' : 'good'];
    if (q > can + 1e-9) errs.push(`${g.grnNo || 'GRN'}: only ${can} ${kind === 'r' ? 'rejected' : 'in stock'} can go back`);
  });
  return errs;
}

/** Return value from the GRN rates. */
export const rtvValue = (lines, grnById) => r2(lines.reduce((s, l) => s + N(l.qty) * N(grnById(l.grnId)?.rate), 0));

/** Next RTV number. */
export function nextRtvNo(returns = []) {
  const max = returns.reduce((m, r) => { const k = /^RTV-(\d+)$/.exec(r.returnNo || ''); return k ? Math.max(m, +k[1]) : m; }, 0);
  return 'RTV-' + String(max + 1).padStart(3, '0');
}
