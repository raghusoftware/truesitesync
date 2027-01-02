/**
 * poControlCalc.js — rules for Purchase Order control (poControl.js): PO stages, the delivery
 * schedule per item with overdue tracking, and amendments with a revision history. Pure, no DOM;
 * unit-tested in tests/poControlCalc.test.js.
 *
 *   po.stage      'draft' | 'issued' | 'acknowledged' | 'closed' | 'cancelled'  (missing = 'issued')
 *   po.items[i].schedule  [{ date, qty }]  (missing = one line: po.deliveryDate, full qty)
 *   po.revNo      0, 1, 2 …   po.revisions [{ rev, date, by, reason, changes: [text], before }]
 *   po.pendingAmendment  { items, deliveryDate, terms, address, totalAmount, reason, by, at, changes }
 *   Receipts come from goods receipts (grnRecords) with poId + matId, as poFulfillment() reads them.
 */

export const STAGES = { draft: 'Draft', issued: 'Issued', acknowledged: 'Acknowledged', closed: 'Closed', cancelled: 'Cancelled' };
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r3 = x => Math.round(x * 1000) / 1000;
const r2 = x => Math.round(x * 100) / 100;

export const stageOf = po => (po && STAGES[po.stage]) ? po.stage : 'issued';
export const isOpenPo = po => !['closed', 'cancelled'].includes(stageOf(po));

/** Received quantity per material on a PO (from its goods receipts). */
export function receivedByMat(po, grns) {
  const out = {};
  (grns || []).filter(g => g && g.poId === po.id).forEach(g => { out[g.matId] = r3((out[g.matId] || 0) + N(g.qty) - N(g.rejectedQty) - N(g.returnedGoodQty)); });
  return out;
}

/** The status people see: Cancelled / Closed win; then what's been received; then the stage. */
export function displayStatus(po, grns) {
  const st = stageOf(po);
  if (st === 'cancelled' || st === 'closed') return { key: st, label: STAGES[st] };
  const rec = receivedByMat(po, grns);
  const items = po.items || [];
  const ordered = items.reduce((s, it) => s + N(it.qty), 0);
  const got = items.reduce((s, it) => s + Math.min(N(rec[it.rawMatId]), N(it.qty)), 0);
  if (ordered > 0 && got >= ordered - 1e-9) return { key: 'received', label: 'Received' };
  if (got > 0) return { key: 'partial', label: 'Partly received' };
  return { key: st, label: STAGES[st] };
}

/** Stage changes allowed from here. Cancel only while nothing has been received. */
export function nextStages(po, grns) {
  const st = stageOf(po), anyRec = Object.values(receivedByMat(po, grns)).some(q => q > 0);
  const m = { draft: ['issued', 'cancelled'], issued: ['acknowledged', 'closed', 'cancelled'], acknowledged: ['closed', 'cancelled'], closed: ['issued'], cancelled: [] };
  return (m[st] || []).filter(s => s !== 'cancelled' || !anyRec);
}

/** An item's schedule lines, defaulting to one line for the whole quantity on the PO delivery date. */
export function scheduleOf(po, item) {
  const s = Array.isArray(item.schedule) && item.schedule.length ? item.schedule : [{ date: po.deliveryDate || po.date || '', qty: N(item.qty) }];
  return s.map(l => ({ date: l.date || '', qty: N(l.qty) })).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** Problems with a schedule for an item of `qty` (empty = fine). */
export function scheduleErrors(lines, qty, name = 'item') {
  const out = [];
  if (!lines.length) out.push(`Add a delivery date for ${name}`);
  if (lines.some(l => !l.date)) out.push(`Every line for ${name} needs a date`);
  if (lines.some(l => !(N(l.qty) > 0))) out.push(`Every line for ${name} needs a quantity`);
  const sum = r3(lines.reduce((s, l) => s + N(l.qty), 0));
  if (Math.abs(sum - N(qty)) > 1e-6) out.push(`${name}: schedule adds up to ${sum}, ordered ${N(qty)}`);
  return out;
}

/**
 * Delivery position of a PO on `today`: per item and per schedule line whether it's received,
 * overdue or still due. Receipts fill the earliest lines first. Closed / cancelled POs owe nothing.
 */
export function deliveryStatus(po, grns, today) {
  const rec = receivedByMat(po, grns), open = isOpenPo(po);
  // Several lines of the same material share its receipts, earliest line first.
  const left = { ...rec };
  const items = (po.items || []).map((it, idx) => {
    let pool = N(left[it.rawMatId]);
    const lines = scheduleOf(po, it).map(l => {
      const got = Math.min(pool, l.qty); pool = r3(pool - got);
      const short = r3(l.qty - got);
      const state = short <= 1e-9 ? 'received' : !open ? 'closed' : (l.date && l.date < today ? 'overdue' : 'due');
      return { ...l, received: r3(got), short, state, daysLate: state === 'overdue' ? Math.round((new Date(today + 'T12:00:00') - new Date(l.date + 'T12:00:00')) / 864e5) : 0 };
    });
    left[it.rawMatId] = pool;
    const overdueQty = r3(lines.filter(l => l.state === 'overdue').reduce((s, l) => s + l.short, 0));
    const next = lines.find(l => l.state === 'due');
    return { idx, matId: it.rawMatId, ordered: N(it.qty), received: r3(N(rec[it.rawMatId]) - pool), lines, overdueQty, next: next || null };
  });
  const overdue = items.filter(i => i.overdueQty > 0);
  const firstLate = overdue.flatMap(i => i.lines.filter(l => l.state === 'overdue').map(l => l.date)).sort()[0] || '';
  const nextDue = items.map(i => i.next?.date).filter(Boolean).sort()[0] || '';
  return { items, overdueItems: overdue.length, firstLate, nextDue, maxDaysLate: Math.max(0, ...overdue.flatMap(i => i.lines.map(l => l.daysLate))) };
}

/** Deliveries across POs: overdue lines and lines due within `days` (default 7), soonest first. */
export function deliveriesDue(pos, grns, today, days = 7) {
  const until = new Date(new Date(today + 'T12:00:00').getTime() + days * 864e5).toISOString().slice(0, 10);
  const out = [];
  (pos || []).filter(isOpenPo).forEach(po => deliveryStatus(po, grns, today).items.forEach(it => it.lines.forEach(l => {
    if (l.state === 'overdue' || (l.state === 'due' && l.date && l.date <= until)) out.push({ poId: po.id, poNo: po.poNo, vendorId: po.vendorId, projectId: po.projectId || null, matId: it.matId, date: l.date, qty: l.short, state: l.state, daysLate: l.daysLate });
  })));
  return out.sort((a, b) => (a.state === b.state ? 0 : a.state === 'overdue' ? -1 : 1) || String(a.date).localeCompare(String(b.date)));
}

const lineTotal = items => r2((items || []).reduce((s, it) => s + N(it.qty) * N(it.rate), 0));

/** What changed between the PO and the amended version, in plain words. `name(matId)` names a material. */
export function amendmentChanges(po, next, name = id => id) {
  const out = [];
  const before = new Map((po.items || []).map(it => [it.rawMatId, it]));
  const after = new Map((next.items || []).map(it => [it.rawMatId, it]));
  after.forEach((it, id) => {
    const b = before.get(id);
    if (!b) { out.push(`Added ${name(id)}: ${N(it.qty)} @ ${N(it.rate)}`); return; }
    if (N(b.qty) !== N(it.qty)) out.push(`${name(id)} qty ${N(b.qty)} → ${N(it.qty)}`);
    if (N(b.rate) !== N(it.rate)) out.push(`${name(id)} rate ${N(b.rate)} → ${N(it.rate)}`);
  });
  before.forEach((it, id) => { if (!after.has(id)) out.push(`Removed ${name(id)} (${N(it.qty)})`); });
  if ((po.deliveryDate || '') !== (next.deliveryDate || '')) out.push(`Delivery date ${po.deliveryDate || '—'} → ${next.deliveryDate || '—'}`);
  if ((po.terms || '') !== (next.terms || '')) out.push('Terms changed');
  if ((po.address || '') !== (next.address || '')) out.push('Delivery address changed');
  const t0 = lineTotal(po.items), t1 = lineTotal(next.items);
  if (t0 !== t1) out.push(`Value ${t0} → ${t1}`);
  return out;
}

/** Why an amendment can't be saved (empty = fine). Quantities can't go below what's received. */
export function amendmentErrors(po, next, grns, reason, name = id => id) {
  const out = [];
  if (!String(reason || '').trim()) out.push('Give a reason for the amendment');
  if (!(next.items || []).length) out.push('Keep at least one item');
  const ids = (next.items || []).map(i => i.rawMatId);
  if (new Set(ids).size !== ids.length) out.push('A material is listed twice — combine it into one line');
  const rec = receivedByMat(po, grns);
  (next.items || []).forEach(it => {
    if (!(N(it.qty) > 0)) out.push(`Enter a quantity for ${name(it.rawMatId)}`);
    else if (N(it.qty) < N(rec[it.rawMatId]) - 1e-9) out.push(`${name(it.rawMatId)}: ${N(rec[it.rawMatId])} already received — can't order less`);
  });
  Object.entries(rec).forEach(([id, q]) => { if (q > 0 && !ids.includes(id)) out.push(`${name(id)} has deliveries — it can't be removed`); });
  if (!amendmentChanges(po, next, name).length) out.push('Nothing was changed');
  return out;
}

/** Does this amendment need an approver? Yes when it raises the PO value on an issued PO. */
export const needsApproval = (po, next) => stageOf(po) !== 'draft' && lineTotal(next.items) > lineTotal(po.items) + 0.005;

/**
 * Apply an amendment: returns the PO's new fields (items with schedules kept / rescaled, totals,
 * revNo + 1 and the revision record with a snapshot of what it was before).
 */
export function applyAmendment(po, next, { by, at, reason, name = id => id, approvedBy = '' }) {
  const prev = new Map((po.items || []).map(it => [it.rawMatId, it]));
  const items = (next.items || []).map(it => {
    const b = prev.get(it.rawMatId), qty = N(it.qty), rate = N(it.rate);
    const out = { ...(b || {}), rawMatId: it.rawMatId, qty, rate, amount: r2(qty * rate) };
    // A custom schedule survives when the quantity is unchanged; otherwise it goes back to one line.
    if (b && Array.isArray(b.schedule) && N(b.qty) !== qty) delete out.schedule;
    return out;
  });
  const changes = amendmentChanges(po, next, name);
  const rev = N(po.revNo) + 1;
  const revision = { rev, date: String(at || '').slice(0, 10), at, by, reason: String(reason || '').trim(), changes, approvedBy,
    before: { items: (po.items || []).map(i => ({ ...i })), totalAmount: N(po.totalAmount), deliveryDate: po.deliveryDate || '', terms: po.terms || '', address: po.address || '' } };
  const totalAmount = lineTotal(items);
  const gst = (po.items || []).some(i => i.gstPct != null) ? r2(items.reduce((s, i) => s + N(i.amount) * N(i.gstPct) / 100, 0)) : undefined;
  return {
    items, totalAmount, deliveryDate: next.deliveryDate || '', terms: next.terms ?? po.terms ?? '', address: next.address ?? po.address ?? '',
    ...(gst != null ? { gstAmount: gst, grandTotal: r2(totalAmount + gst + N(po.freight)) } : {}),
    revNo: rev, revisions: [...(po.revisions || []), revision], pendingAmendment: null,
  };
}

/** "PO-006" or "PO-006 Rev 2". */
export const poLabel = po => (po.poNo || 'PO') + (N(po.revNo) > 0 ? ` Rev ${N(po.revNo)}` : '');
