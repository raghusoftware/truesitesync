/**
 * contractChangeCalc.js — pure rules for Variations & Claims (contractChanges.js).
 *
 *   contractChanges [{ id, projectId, type: VO|CO|EI|CL|PV, no, title, date, reason, initiator,
 *                      delayId, lines:[{ code, description, uom, qty, rate }], amount (claims),
 *                      timeDays, status, approvedAmount, approvedDays, approvalRef, approvedOn,
 *                      boqAdded, history:[] }]
 *   pvSetup         { [projectId]: { baseDate, components:[{ name, share, baseIndex }] } }
 *   contractDeposits [{ id, projectId, kind, amount, date, ref, releaseDue, status, releasedOn }]
 */
const N = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;

export const TYPES = {
  VO: { label: 'Variation order', prefix: 'VO-', kind: 'change', hint: 'Change in quantity or specification of BOQ work' },
  CO: { label: 'Change order', prefix: 'CO-', kind: 'change', hint: 'Client’s written instruction to change the work' },
  EI: { label: 'Extra item', prefix: 'EI-', kind: 'change', hint: 'New item not in the BOQ, with your rate' },
  CL: { label: 'Claim', prefix: 'CL-', kind: 'claim', hint: 'Cost or time you claim — idle time, disruption, delay' },
  PV: { label: 'Price escalation', prefix: 'PV-', kind: 'claim', hint: 'Price variation on work done, from price indices' },
};
export const isChange = c => TYPES[c?.type]?.kind === 'change';
export const STATUS = {
  change: { draft: 'Draft', submitted: 'Submitted to client', approved: 'Approved', partly: 'Partly approved', rejected: 'Rejected' },
  claim: { draft: 'Draft', notified: 'Notice given', submitted: 'Submitted', negotiation: 'Under negotiation', settled: 'Settled', rejected: 'Rejected' },
};
export const statusLabel = c => STATUS[TYPES[c.type]?.kind || 'change'][c.status] || c.status;
export const isDecided = c => ['approved', 'partly', 'settled', 'rejected'].includes(c.status);
export const isWon = c => ['approved', 'partly', 'settled'].includes(c.status);
export const isPending = c => !isDecided(c) && c.status !== 'draft';
export const DEPOSIT_KINDS = ['EMD', 'Security deposit', 'Performance security (cash)', 'Retention (separately held)', 'Other'];

export function nextNo(list, type) {
  const pre = TYPES[type]?.prefix || 'VO-';
  const n = (list || []).filter(c => c.type === type).reduce((m, c) => Math.max(m, parseInt(String(c.no || '').replace(/\D/g, ''), 10) || 0), 0);
  return pre + String(n + 1).padStart(3, '0');
}

export const lineAmount = l => r2(N(l.qty) * N(l.rate));
export const linesTotal = lines => r2((lines || []).reduce((s, l) => s + lineAmount(l), 0));
/** What we asked for. */
export const claimed = c => (TYPES[c.type]?.kind === 'change' || (c.lines || []).length) ? linesTotal(c.lines) || N(c.amount) : N(c.amount);
/** What the client accepted (0 until decided). */
export const approvedValue = c => !isWon(c) ? 0 : (c.approvedAmount !== undefined && c.approvedAmount !== null && c.approvedAmount !== '' ? N(c.approvedAmount) : claimed(c));

/** Register totals and the revised contract value. */
export function summary(list, original = 0) {
  const by = {}; Object.keys(TYPES).forEach(k => { by[k] = { count: 0, claimed: 0, approved: 0, pending: 0, rejected: 0 }; });
  let days = 0, daysAsked = 0;
  (list || []).filter(c => !c.deleted).forEach(c => {
    const b = by[c.type]; if (!b) return;
    b.count++; b.claimed = r2(b.claimed + claimed(c)); b.approved = r2(b.approved + approvedValue(c));
    if (isPending(c)) b.pending = r2(b.pending + claimed(c));
    if (c.status === 'rejected') b.rejected = r2(b.rejected + claimed(c));
    daysAsked += N(c.timeDays); if (isWon(c)) days += N(c.approvedDays ?? c.timeDays);
  });
  const chg = ['VO', 'CO', 'EI'].reduce((s, k) => s + by[k].approved, 0);
  const clm = ['CL', 'PV'].reduce((s, k) => s + by[k].approved, 0);
  const pending = Object.values(by).reduce((s, b) => s + b.pending, 0);
  const asked = Object.values(by).reduce((s, b) => s + b.claimed, 0), won = chg + clm;
  return { by, original: r2(original), approvedChanges: r2(chg), approvedClaims: r2(clm), revised: r2(N(original) + chg + clm), pending: r2(pending),
    successPct: asked > 0 ? Math.round(won / asked * 100) : null, eotDays: r2(days), eotAsked: r2(daysAsked) };
}

/** BOQ items to add once a change is approved (qty × approved rate; partly approved scales qty). */
export function boqItemsFor(c) {
  const lines = (c.lines || []).filter(l => N(l.qty) || N(l.rate));
  const total = linesTotal(lines), ok = approvedValue(c);
  const factor = c.status === 'partly' && total > 0 ? ok / total : 1;
  return lines.map((l, i) => {
    const qty = Math.round(N(l.qty) * factor * 1000) / 1000;
    return { code: `${c.no}/${i + 1}`, description: `${l.description || c.title}${l.code ? ` (varies ${l.code})` : ''} [${c.no}]`, uom: l.uom || 'LS', qty, rate: N(l.rate), amount: r2(qty * N(l.rate)), gst: 0, variationId: c.id };
  });
}

/** Changes from Delays & Changes that should become a variation or a claim. */
export function delayCandidates(delayItems, changes, pid) {
  const linked = new Set((changes || []).filter(c => !c.deleted).map(c => c.delayId).filter(Boolean));
  return (delayItems || []).filter(d => d.projectId === pid && !d.deleted && !linked.has(d.id)).filter(d =>
    ['Change in Work', 'Client Change', 'Extra Work'].includes(d.type) || (d.decisions || []).some(x => ['Raise Variation', 'Extend Date / EOT'].includes(x.action)))
    .map(d => ({ ...d, suggest: d.type === 'Extra Work' ? 'EI' : d.type === 'Client Change' ? 'CO' : d.type === 'Change in Work' ? 'VO' : 'CL' }));
}

/**
 * Price variation (escalation clause): for each component,
 *   amount = W × share% × (current index − base index) / base index.
 * share is the % of the work value tied to that index (material, labour, fuel, steel, cement…).
 * The rest (100 − Σ shares) is the fixed portion that never escalates.
 */
export function priceVariation({ work, components = [], current = {} }) {
  const rows = components.map(c => {
    const base = N(c.baseIndex), cur = N(current[c.name] ?? c.currentIndex);
    const change = base > 0 && cur > 0 ? (cur - base) / base : 0;
    return { name: c.name, share: N(c.share), base, current: cur, changePct: Math.round(change * 10000) / 100, amount: r2(N(work) * N(c.share) / 100 * change) };
  });
  const shares = rows.reduce((s, r) => s + r.share, 0);
  return { rows, fixedPct: Math.max(0, r2(100 - shares)), total: r2(rows.reduce((s, r) => s + r.amount, 0)), valid: shares <= 100 && rows.every(r => r.base > 0) };
}
export const DEFAULT_PV = [{ name: 'Labour (CPI)', share: 25, baseIndex: 0 }, { name: 'Cement (WPI)', share: 15, baseIndex: 0 }, { name: 'Steel (WPI)', share: 20, baseIndex: 0 }, { name: 'Other materials (WPI)', share: 15, baseIndex: 0 }, { name: 'Fuel (WPI)', share: 10, baseIndex: 0 }];

/** Deposits held by the client. */
export function depositSummary(list, today) {
  const live = (list || []).filter(d => !d.deleted);
  const held = live.filter(d => d.status !== 'released'), released = live.filter(d => d.status === 'released');
  const due = held.filter(d => d.releaseDue && d.releaseDue <= today);
  return { held: r2(held.reduce((s, d) => s + N(d.amount), 0)), released: r2(released.reduce((s, d) => s + N(d.amount), 0)),
    dueNow: r2(due.reduce((s, d) => s + N(d.amount), 0)), dueCount: due.length };
}
