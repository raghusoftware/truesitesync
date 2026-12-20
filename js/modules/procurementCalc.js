/**
 * procurementCalc.js — rules for the Material Request → RFQ → Quotes → Comparative Statement →
 * Selection → Approval → Purchase Order flow (procurement.js). Pure, no DOM; unit-tested in
 * tests/procurementCalc.test.js.
 *
 *   materialRequests  { id, mrNo, projectId, date, requiredBy, priority, requestedBy, purpose,
 *                       items: [{ id, matId, name, unit, qty, remarks }], status, rfqIds }
 *   rfqs              { id, rfqNo, projectId, date, dueDate, mrIds, deliveryTo, terms,
 *                       items: [{ id, matId, name, unit, qty, mrRefs: [{ mrId, itemId }] }],
 *                       vendorIds, quotes: { [vendorId]: { lines: { [itemId]: { rate, gstPct } },
 *                       freight, deliveryDays, paymentTerms, validTill, receivedOn, notes } },
 *                       award: { [itemId]: vendorId }, justification, status, approval, poIds }
 */

export const PRIORITIES = ['Urgent', 'Normal', 'Low'];
export const MR_STATUS = { submitted: 'Submitted', rfq: 'RFQ raised', ordered: 'Ordered', closed: 'Closed', rejected: 'Rejected', cancelled: 'Cancelled' };
export const RFQ_STATUS = { sent: 'Waiting for quotes', quoted: 'Quotes in', pending_approval: 'Pending approval', approved: 'Approved', rejected: 'Rejected', ordered: 'PO issued', cancelled: 'Cancelled' };
export const DEFAULT_GST = 18;

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = x => Math.round(x * 100) / 100;

/** Next running number like MR-007 from the highest one in the list (gaps and deletes are safe). */
export function nextNo(list, field, prefix, pad = 3) {
  let max = 0;
  (list || []).forEach(x => {
    const m = String(x?.[field] || '').match(/(\d+)\s*$/);
    if (m && String(x[field]).startsWith(prefix)) max = Math.max(max, parseInt(m[1], 10));
  });
  return prefix + String(max + 1).padStart(pad, '0');
}

/** A quote line for one RFQ item: rate × qty, GST on top. null when the vendor didn't quote it. */
export function quoteLine(quote, item) {
  const l = quote?.lines?.[item.id];
  if (!l || !(N(l.rate) > 0)) return null;
  const rate = N(l.rate), gstPct = l.gstPct === '' || l.gstPct == null ? DEFAULT_GST : N(l.gstPct);
  const amount = r2(rate * N(item.qty)), gst = r2(amount * gstPct / 100);
  return { rate, gstPct, amount, gst, total: r2(amount + gst), landedRate: r2(rate * (1 + gstPct / 100)) };
}

/** Has this vendor sent a quote (at least one rate)? */
export const hasQuote = (rfq, vendorId) => (rfq.items || []).some(it => quoteLine(rfq.quotes?.[vendorId], it));

/** A vendor's whole quote: subtotal, GST, freight, total, and how many items it left out. */
export function vendorTotal(rfq, vendorId) {
  const q = rfq.quotes?.[vendorId];
  let sub = 0, gst = 0, missing = 0;
  (rfq.items || []).forEach(it => { const l = quoteLine(q, it); if (l) { sub += l.amount; gst += l.gst; } else missing++; });
  const freight = N(q?.freight);
  return { subtotal: r2(sub), gst: r2(gst), freight: r2(freight), total: r2(sub + gst + freight), missing, quoted: missing < (rfq.items || []).length };
}

/**
 * Comparative statement. For each item: every vendor's line sorted cheapest first (by landed
 * rate incl. GST), with L1 = the cheapest. Vendors: totals, ranked; overallL1 = the cheapest
 * vendor among those who quoted every item.
 */
export function compare(rfq) {
  const vids = (rfq.vendorIds || []).filter(v => hasQuote(rfq, v));
  const items = (rfq.items || []).map(it => {
    const offers = vids.map(v => ({ vendorId: v, ...quoteLine(rfq.quotes?.[v], it) })).filter(o => o.rate > 0)
      .sort((a, b) => a.landedRate - b.landedRate || a.rate - b.rate);
    offers.forEach((o, i) => { o.rank = i + 1; });
    return { item: it, offers, l1: offers[0]?.vendorId || null };
  });
  const vendors = vids.map(v => ({ vendorId: v, ...vendorTotal(rfq, v) }));
  const full = vendors.filter(v => v.missing === 0).sort((a, b) => a.total - b.total);
  vendors.sort((a, b) => (a.missing - b.missing) || (a.total - b.total));
  return { items, vendors, overallL1: full[0]?.vendorId || null };
}

/** Default selection: each item to its own L1 vendor. */
export function defaultAward(rfq) {
  const out = {};
  compare(rfq).items.forEach(r => { if (r.l1) out[r.item.id] = r.l1; });
  return out;
}

/** Items awarded to a vendor that isn't the cheapest for that item (these need a reason). */
export function nonL1Items(rfq, award = rfq.award || {}) {
  return compare(rfq).items.filter(r => award[r.item.id] && r.l1 && award[r.item.id] !== r.l1 && r.offers.some(o => o.vendorId === award[r.item.id]))
    .map(r => ({ item: r.item, chosen: award[r.item.id], l1: r.l1,
      extra: r2((r.offers.find(o => o.vendorId === award[r.item.id])?.total || 0) - (r.offers[0]?.total || 0)) }));
}

/** Per vendor: the items awarded to them and the order value (with GST + that vendor's freight). */
export function awardSummary(rfq, award = rfq.award || {}) {
  const by = {};
  (rfq.items || []).forEach(it => {
    const v = award[it.id]; if (!v) return;
    const l = quoteLine(rfq.quotes?.[v], it); if (!l) return;
    const g = by[v] || (by[v] = { vendorId: v, items: [], subtotal: 0, gst: 0 });
    g.items.push({ item: it, ...l }); g.subtotal = r2(g.subtotal + l.amount); g.gst = r2(g.gst + l.gst);
  });
  const list = Object.values(by).map(g => { const freight = N(rfq.quotes?.[g.vendorId]?.freight); return { ...g, freight, total: r2(g.subtotal + g.gst + freight) }; });
  return { vendors: list, total: r2(list.reduce((s, g) => s + g.total, 0)) };
}

/** What stops this RFQ from going for approval (empty = ready). */
export function approvalBlockers(rfq, award = rfq.award || {}, justification = rfq.justification) {
  const out = [];
  if (!(rfq.items || []).length) out.push('Add at least one item');
  (rfq.items || []).forEach(it => {
    const v = award[it.id];
    if (!v) out.push(`Pick a supplier for ${it.name}`);
    else if (!quoteLine(rfq.quotes?.[v], it)) out.push(`The chosen supplier has no rate for ${it.name}`);
  });
  if (nonL1Items(rfq, award).length && !String(justification || '').trim()) out.push('Give a reason for choosing a supplier who is not the lowest (L1)');
  return out;
}

/** Last price paid for a material on any earlier PO (latest by date), or null. */
export function lastPurchaseRate(purchaseOrders, matId, beforeDate = '9999-12-31') {
  let best = null;
  (purchaseOrders || []).forEach(po => {
    if (!po || String(po.date || '') > beforeDate) return;
    (po.items || []).forEach(it => {
      if (it.rawMatId === matId && N(it.rate) > 0 && (!best || String(po.date || '') >= best.date)) best = { rate: N(it.rate), date: po.date || '', poNo: po.poNo || '', vendorId: po.vendorId };
    });
  });
  return best;
}

/**
 * Purchase orders for an approved RFQ: one per awarded vendor, in the shape the Purchase Orders
 * screen already uses (items: rawMatId / qty / rate / amount, totalAmount = before GST).
 * `nextPoNo(i)` gives the number for the i-th new PO.
 */
export function buildPOs(rfq, { nextPoNo, date, address = '' }) {
  return awardSummary(rfq).vendors.map((g, i) => {
    const q = rfq.quotes?.[g.vendorId] || {};
    const gstNote = [...new Set(g.items.map(x => x.gstPct))].map(p => `${p}%`).join(' / ');
    const days = N(q.deliveryDays);
    const deliveryDate = days > 0 && date ? new Date(new Date(date + 'T12:00:00').getTime() + days * 864e5).toISOString().slice(0, 10) : (rfq.requiredBy || '');
    return {
      poNo: nextPoNo(i), date, vendorId: g.vendorId, projectId: rfq.projectId || null,
      items: g.items.map(x => ({ rawMatId: x.item.matId, qty: N(x.item.qty), rate: x.rate, amount: x.amount, gstPct: x.gstPct })),
      totalAmount: g.subtotal, gstAmount: g.gst, freight: g.freight, grandTotal: g.total,
      deliveryDate, address,
      terms: [q.paymentTerms ? `Payment: ${q.paymentTerms}` : '', gstNote ? `GST ${gstNote} extra` : '', g.freight ? `Freight ${g.freight}` : '', `Ref ${rfq.rfqNo}`].filter(Boolean).join(' · '),
      rfqId: rfq.id, mrIds: [...(rfq.mrIds || [])], deliveryStatus: 'Pending', paymentStatus: 'Unpaid',
    };
  });
}

/** MR items not yet on any RFQ (by MR item id). */
export function pendingMrItems(mr, rfqs) {
  const used = new Set();
  (rfqs || []).filter(r => r.status !== 'cancelled').forEach(r => (r.items || []).forEach(it => (it.mrRefs || []).forEach(ref => { if (ref.mrId === mr.id) used.add(ref.itemId); })));
  return (mr.items || []).filter(it => !used.has(it.id));
}

/** RFQ items from one or more MRs: same material + unit merged, quantities added, refs kept. */
export function rfqItemsFromMrs(mrs, rfqs, makeId) {
  const out = [];
  (mrs || []).forEach(mr => pendingMrItems(mr, rfqs).forEach(it => {
    const key = (it.matId || it.name.toLowerCase()) + '|' + (it.unit || '');
    let row = out.find(r => r._key === key);
    if (!row) { row = { _key: key, id: makeId(), matId: it.matId || '', name: it.name, unit: it.unit || '', qty: 0, mrRefs: [] }; out.push(row); }
    row.qty = r2(row.qty + N(it.qty)); row.mrRefs.push({ mrId: mr.id, itemId: it.id });
  }));
  return out.map(({ _key, ...r }) => r);
}

/** RFQ status from its quotes (only moves between sent / quoted; later stages are set by actions). */
export function rfqQuoteStatus(rfq) {
  if (!['sent', 'quoted'].includes(rfq.status || 'sent')) return rfq.status;
  return (rfq.vendorIds || []).some(v => hasQuote(rfq, v)) ? 'quoted' : 'sent';
}

/** Days left until a date (negative = overdue), or null. */
export function daysLeft(dateIso, todayIso) {
  if (!dateIso || !todayIso) return null;
  return Math.round((new Date(dateIso + 'T12:00:00') - new Date(todayIso + 'T12:00:00')) / 864e5);
}

/** A phone number in WhatsApp form (India default: 10 digits get 91 in front), or ''. */
export function wa(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  return d.length === 10 ? '91' + d : d.replace(/^0+/, '');
}
