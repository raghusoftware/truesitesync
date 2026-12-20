/**
 * subconCalc.js — sub contractor running bills, deductions and settlement (pure, unit-tested).
 *
 *   Deductions on every bill come from the contractor's Work Order payment conditions:
 *     retention          % of the bill, capped at a % of the Work Order value (cumulative)
 *     advance recovery   % of the bill, until the mobilisation advance paid is fully recovered
 *     material recovery  material issued beyond the allowed quantity (+ wastage %) × rate
 *     TDS                % of the bill
 *   Mobilisation advances are payments whose reference starts with "MOB-ADV"; they are recovered
 *   through bill deductions, so they never also count as paying a bill.
 *   Final settlement: retention held is released, less anything still to recover.
 */
const N = v => parseFloat(v) || 0;
const r2 = v => Math.round(N(v) * 100) / 100;

export const MOB_REF = 'MOB-ADV';
export const isMobAdvance = e => String(e?.ref || '').trim().toUpperCase().startsWith(MOB_REF);

/** The contractor's governing Work Order on a project: agreed/issued first, then the newest draft. */
export function activeWo(wos, gangId, projectId) {
  const L = (wos || []).filter(w => w.gangId === gangId && (!projectId || w.projectId === projectId) && !['cancelled'].includes(w.status));
  const rank = w => ({ agreed: 0, issued: 1, draft: 2, closed: 3 }[w.status || 'draft'] ?? 4);
  return L.sort((a, b) => rank(a) - rank(b) || String(b.date).localeCompare(String(a.date)))[0] || null;
}
export const woValue = wo => N(wo?.total ?? wo?.subtotal);
/** Bills that count (approved or final), not cancelled. */
export const liveBills = (bills, gangId) => (bills || []).filter(b => b.gangId === gangId && b.status === 'approved');
const sumDed = (bills, k) => r2((bills || []).reduce((s, b) => s + N(b.deductions?.[k]), 0));

/** Mobilisation advance paid to a contractor (payments with a MOB-ADV reference). */
export const advancePaid = (expenses, gangId, amountOf = e => N(e.amount)) =>
  r2((expenses || []).filter(e => e.gangId === gangId && isMobAdvance(e)).reduce((s, e) => s + amountOf(e), 0));

/**
 * Suggested deductions for a new bill.
 * @param {{gross:number, wo:object|null, prior:Array, advanceGiven:number, materialPending:number, tdsPct?:number, other?:number}} o
 */
export function billDeductions(o) {
  const gross = r2(o.gross), p = o.wo?.payment || {}, val = woValue(o.wo);
  const retPct = N(p.retentionPct), capPct = N(p.retentionCapPct);
  let retention = r2(gross * retPct / 100);
  if (capPct > 0 && val > 0) retention = Math.max(0, Math.min(retention, r2(val * capPct / 100 - sumDed(o.prior, 'retention'))));
  const advOut = Math.max(0, r2(N(o.advanceGiven) - sumDed(o.prior, 'advance')));
  const recPct = N(p.advanceRecoveryPct) || N(p.advancePct);
  const advance = advOut > 0 ? Math.min(advOut, recPct > 0 ? r2(gross * recPct / 100) : gross) : 0;
  const tds = r2(gross * N(o.tdsPct) / 100);
  const room = Math.max(0, gross - retention - advance - tds);
  const material = Math.min(Math.max(0, r2(o.materialPending)), room);
  const d = { retention: r2(retention), advance: r2(advance), material: r2(material), tds, other: r2(o.other) };
  return { ...d, total: r2(d.retention + d.advance + d.material + d.tds + d.other), net: r2(gross - d.retention - d.advance - d.material - d.tds - d.other) };
}
/** Recompute net from edited deductions. */
export const netOf = (gross, d = {}) => r2(N(gross) - N(d.retention) - N(d.advance) - N(d.material) - N(d.tds) - N(d.other));
/** What a bill is worth to pay: net after deductions (older bills: gross). */
export const payableOf = b => N(b?.net ?? b?.gross);

/** Certified lines: claimed qty kept, amount from the certified qty. */
export function certifyLines(lines, certified = {}) {
  return (lines || []).map(l => {
    const cq = certified[l.key] != null ? Math.max(0, N(certified[l.key])) : N(l.qty);
    return { ...l, claimedQty: N(l.claimedQty ?? l.qty), qty: r2(cq), amount: r2(cq * N(l.rate)) };
  });
}

// ── Material issued & recovery ───────────────────────────────────────────────
/**
 * Per material: issued, returned, net with the contractor; allowed (theoretical) quantity with wastage;
 * excess and its value. issues: materialIssues records {type:'ISSUE'|'RETURN', gangId, items:[{matId, qty}]}.
 */
export function materialLedger(issues, gangId, projectId, { allow = {}, wastagePct = 0, rateOf = () => 0, nameOf = id => id, unitOf = () => '' } = {}) {
  const by = {};
  (issues || []).filter(i => i.gangId === gangId && (!projectId || i.projectId === projectId)).forEach(i => {
    const items = i.items || (i.matId ? [{ matId: i.matId, qty: i.qty }] : []);
    items.forEach(it => {
      const m = by[it.matId] || (by[it.matId] = { matId: it.matId, issued: 0, returned: 0 });
      if (i.type === 'RETURN') m.returned += N(it.qty); else m.issued += N(it.qty);
    });
  });
  return Object.values(by).map(m => {
    const net = r2(m.issued - m.returned), rate = N(rateOf(m.matId));
    const allowed = allow[m.matId] != null && allow[m.matId] !== '' ? N(allow[m.matId]) : null;
    const limit = allowed == null ? null : r2(allowed * (1 + N(wastagePct) / 100));
    const excess = limit == null ? 0 : Math.max(0, r2(net - limit));
    return { ...m, issued: r2(m.issued), returned: r2(m.returned), net, name: nameOf(m.matId), unit: unitOf(m.matId), rate, allowed, limit, excess, value: r2(net * rate), recoverable: r2(excess * rate) };
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
/** Material recovery still to deduct = total recoverable − already deducted in bills. */
export const materialPending = (ledger, bills) => Math.max(0, r2((ledger || []).reduce((s, m) => s + m.recoverable, 0) - sumDed(bills, 'material')));

// ── Account & final settlement ───────────────────────────────────────────────
/**
 * @param {{wo, bills, paid:number, advanceGiven:number, ledger:Array}} o  paid = what the contractor was paid against bills
 */
export function account(o) {
  const bills = o.bills || [];
  const running = bills.filter(b => b.type !== 'final');
  const gross = r2(running.reduce((s, b) => s + N(b.gross), 0));
  const ded = k => sumDed(running, k);
  const retentionHeld = r2(ded('retention') - bills.filter(b => b.type === 'final').reduce((s, b) => s + N(b.gross), 0));
  const advanceOut = Math.max(0, r2(N(o.advanceGiven) - ded('advance')));
  const matPending = materialPending(o.ledger, bills);
  const payable = r2(bills.reduce((s, b) => s + payableOf(b), 0));
  return {
    woValue: woValue(o.wo), gross, retention: ded('retention'), retentionHeld: Math.max(0, retentionHeld), advanceGiven: r2(o.advanceGiven), advanceRecovered: ded('advance'), advanceOut,
    material: ded('material'), materialPending: matPending, tds: ded('tds'), other: ded('other'), payable, paid: r2(o.paid), balance: r2(payable - N(o.paid)),
    progressPct: woValue(o.wo) > 0 ? Math.round(gross * 100 / woValue(o.wo)) : 0,
  };
}
/** Final settlement: release retention, recover what is left (advance, material). */
export function finalSettlement(acc, { otherDeduction = 0 } = {}) {
  const release = r2(acc.retentionHeld);
  const advance = Math.min(acc.advanceOut, release), rest = r2(release - advance);
  const material = Math.min(acc.materialPending, rest), rest2 = r2(rest - material);
  const other = Math.min(Math.max(0, N(otherDeduction)), rest2);
  const net = r2(rest2 - other);
  const stillOwedByContractor = r2(acc.advanceOut - advance + acc.materialPending - material);
  return { release, deductions: { retention: 0, advance: r2(advance), material: r2(material), tds: 0, other: r2(other) }, net,
    balanceBefore: acc.balance, totalPayable: r2(acc.balance + net), stillOwedByContractor };
}

// ── Compliance & performance ─────────────────────────────────────────────────
export const COMPLIANCE_TYPES = ['Labour licence (CLRA)', 'Workmen compensation / insurance', 'PF registration', 'ESIC registration', 'GST registration', 'PAN', 'Signed work order / agreement', 'Police verification', 'Other'];
export function complianceState(doc, today, soonDays = 30) {
  if (!doc?.expiry) return { state: 'ok', days: null };
  const days = Math.round((new Date(String(doc.expiry).slice(0, 10)) - new Date(String(today).slice(0, 10))) / 864e5);
  return { state: days < 0 ? 'expired' : days <= soonDays ? 'soon' : 'ok', days };
}
export const complianceAlerts = (docs, today) => (docs || []).filter(d => !d.deleted).map(d => ({ ...d, ...complianceState(d, today) })).filter(d => d.state !== 'ok');

export const RATING_KEYS = [['quality', 'Quality'], ['speed', 'Speed'], ['reliability', 'Reliability'], ['safety', 'Safety']];
/** Average of each rating (1–5) and overall, over all reviews. */
export function performance(reviews) {
  const L = (reviews || []).filter(r => !r.deleted);
  const avg = k => { const v = L.map(r => N(r[k])).filter(x => x > 0); return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length * 10) / 10 : 0; };
  const per = Object.fromEntries(RATING_KEYS.map(([k]) => [k, avg(k)]));
  const vals = Object.values(per).filter(x => x > 0);
  return { ...per, overall: vals.length ? Math.round(vals.reduce((s, x) => s + x, 0) / vals.length * 10) / 10 : 0, count: L.length };
}
