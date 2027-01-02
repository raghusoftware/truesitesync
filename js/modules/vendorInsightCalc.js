/**
 * vendorInsightCalc.js — pure rules (unit-tested) for
 *   • three-way matching of a purchase bill against its PO and goods receipts,
 *   • rate history per material (POs + bills),
 *   • supplier performance: delivery on time, rejections, price vs other suppliers → score and grade.
 *
 * Bills: state.vendorMaterials {id, vendorId, poId, date, billNo, items:[{rawMatId, qty, rate, netRate, grnId}]}
 * POs:   state.purchaseOrders {id, vendorId, poNo, date, deliveryDate, stage, items:[{rawMatId, qty, rate, schedule?}]}
 * GRNs:  state.grnRecords {poId, matId, supplierId, qty, rejectedQty, returnedGoodQty, date}
 */
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = x => Math.round(x * 100) / 100;
const r3 = x => Math.round(x * 1000) / 1000;
const kept = g => Math.max(0, N(g.qty) - N(g.rejectedQty) - N(g.returnedGoodQty));
const lineRate = it => N(it.netRate ?? it.rate);
const days = (a, b) => Math.round((new Date(String(b).slice(0, 10) + 'T00:00:00Z') - new Date(String(a).slice(0, 10) + 'T00:00:00Z')) / 864e5);
export const RATE_TOLERANCE_PCT = 0.5;

/**
 * Three-way match for one bill. Returns { status: 'matched'|'mismatch'|'nopo', issues:[text], lines:[...] }.
 * Received = what the site kept on the linked GRNs (or, without links, on the PO's GRNs for that material),
 * less what other bills already billed against the same PO / GRNs.
 */
export function billMatch(bill, { pos = [], grns: allGrns = [], bills = [], name = id => id } = {}) {
  const grns = allGrns.filter(g => !g.refBillId);   // receipts a bill created for itself are not proof of delivery
  const items = bill.items || [];
  const grnPo = items.map(it => grns.find(g => g.id === it.grnId)?.poId).find(Boolean);
  const po = pos.find(p => p.id === (bill.poId || grnPo));
  const others = bills.filter(b => b.id !== bill.id);
  const byMat = new Map();
  items.forEach(it => {
    const m = it.rawMatId; if (!m) return;
    const row = byMat.get(m) || { matId: m, billed: 0, value: 0, grnIds: new Set() };
    row.billed = r3(row.billed + N(it.qty)); row.value += N(it.qty) * lineRate(it);
    if (it.grnId) row.grnIds.add(it.grnId);
    byMat.set(m, row);
  });
  const lines = [], issues = [];
  byMat.forEach(row => {
    const rate = row.billed ? r2(row.value / row.billed) : 0;
    const pi = po && (po.items || []).find(i => i.rawMatId === row.matId);
    const L = { matId: row.matId, billed: row.billed, rate, poRate: pi ? N(pi.rate) : null, ordered: pi ? N(pi.qty) : null, received: null, prevBilled: 0, issues: [] };
    let recGrns = [...row.grnIds].map(id => grns.find(g => g.id === id)).filter(Boolean);
    if (!recGrns.length && po) recGrns = grns.filter(g => g.poId === po.id && g.matId === row.matId);
    if (recGrns.length) {
      L.received = r3(recGrns.reduce((s, g) => s + kept(g), 0));
      const ids = new Set(recGrns.map(g => g.id));
      L.prevBilled = r3(others.reduce((s, b) => s + (b.items || []).filter(it => it.rawMatId === row.matId && (ids.has(it.grnId) || (!it.grnId && po && b.poId === po.id))).reduce((a, it) => a + N(it.qty), 0), 0));
    }
    const n = name(row.matId);
    if (po && !pi) L.issues.push(`${n} is not on ${po.poNo || 'the PO'}`);
    if (pi && L.poRate > 0 && rate > L.poRate * (1 + RATE_TOLERANCE_PCT / 100) + 0.005) L.issues.push(`${n}: rate ${rate} is above the PO rate ${L.poRate} (+${r2((rate / L.poRate - 1) * 100)}%)`);
    if (L.received != null && row.billed > L.received - L.prevBilled + 1e-9) L.issues.push(`${n}: billing ${row.billed} but only ${r3(Math.max(0, L.received - L.prevBilled))} received and not yet billed`);
    if (L.received == null && po) L.issues.push(`${n}: nothing received against ${po.poNo || 'the PO'} yet`);
    if (pi && L.ordered != null) {
      const billedOnPo = r3(others.filter(b => b.poId === po.id).reduce((s, b) => s + (b.items || []).filter(it => it.rawMatId === row.matId).reduce((a, it) => a + N(it.qty), 0), 0) + row.billed);
      if (billedOnPo > L.ordered + 1e-9) L.issues.push(`${n}: ${billedOnPo} billed on ${po.poNo || 'the PO'} against ${L.ordered} ordered`);
    }
    issues.push(...L.issues); lines.push(L);
  });
  if (po && bill.vendorId && po.vendorId && po.vendorId !== bill.vendorId) issues.unshift(`${po.poNo || 'The PO'} is for a different supplier`);
  const status = !po && !items.some(i => i.grnId) ? 'nopo' : issues.length ? 'mismatch' : 'matched';
  return { status, poId: po?.id || '', poNo: po?.poNo || '', issues, lines };
}

/** Rate history of one material from POs and bills (newest first) + stats. */
export function rateHistory(matId, { pos = [], bills = [] } = {}) {
  const rows = [];
  pos.forEach(p => { if (p.stage === 'cancelled') return; (p.items || []).forEach(it => { if (it.rawMatId === matId && N(it.rate) > 0) rows.push({ date: p.date || '', source: 'PO', no: p.poNo || '', vendorId: p.vendorId, rate: N(it.rate), qty: N(it.qty) }); }); });
  bills.forEach(b => (b.items || []).forEach(it => { if (it.rawMatId === matId && lineRate(it) > 0) rows.push({ date: b.date || '', source: 'Bill', no: b.billNo || '', vendorId: b.vendorId, rate: lineRate(it), qty: N(it.qty) }); }));
  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || (a.source === 'Bill' ? -1 : 1));
  rows.forEach((r, i) => { const prev = rows.slice(i + 1).find(x => x.source === r.source); r.changePct = prev ? r2((r.rate / prev.rate - 1) * 100) : null; });
  const q = rows.reduce((s, r) => s + r.qty, 0);
  const stats = rows.length ? {
    last: rows[0].rate, lastDate: rows[0].date, min: Math.min(...rows.map(r => r.rate)), max: Math.max(...rows.map(r => r.rate)),
    avg: q ? r2(rows.reduce((s, r) => s + r.rate * r.qty, 0) / q) : r2(rows.reduce((s, r) => s + r.rate, 0) / rows.length),
    cheapestVendor: rows.slice().sort((a, b) => a.rate - b.rate)[0].vendorId,
  } : null;
  return { rows, stats };
}

/** Delivery result per PO item: on time / late (with days) / not due yet. */
export function itemDeliveries(po, grns, today) {
  const out = [];
  (po.items || []).forEach(it => {
    const sch = Array.isArray(it.schedule) && it.schedule.length ? it.schedule : [{ date: po.deliveryDate || po.date, qty: N(it.qty) }];
    const due = sch.map(l => l.date).filter(Boolean).sort().pop() || po.deliveryDate || '';
    if (!due) return;
    const mine = grns.filter(g => g.poId === po.id && g.matId === it.rawMatId).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    let cum = 0, done = '';
    for (const g of mine) { cum += kept(g); if (cum >= N(it.qty) - 1e-9) { done = g.date; break; } }
    if (done) out.push({ matId: it.rawMatId, due, done, late: Math.max(0, days(due, done)) });
    else if (po.stage !== 'closed' && po.stage !== 'cancelled' && today > due) out.push({ matId: it.rawMatId, due, done: '', late: days(due, today), open: true });
  });
  return out;
}

/** Score and grade per supplier from deliveries, rejections and price. */
export function vendorScores(vendorIds, { pos = [], grns = [], bills = [], today = '' } = {}) {
  // Market average rate per material across all suppliers (PO lines + bill lines, qty-weighted).
  const mk = {};
  const add = (m, v, rate, qty) => { if (!m || !(rate > 0)) return; const o = (mk[m] = mk[m] || { q: 0, val: 0, by: {} }); const w = qty > 0 ? qty : 1; o.q += w; o.val += rate * w; const b = (o.by[v] = o.by[v] || { q: 0, val: 0 }); b.q += w; b.val += rate * w; };
  pos.forEach(p => p.stage !== 'cancelled' && (p.items || []).forEach(it => add(it.rawMatId, p.vendorId, N(it.rate), N(it.qty))));
  bills.forEach(b => (b.items || []).forEach(it => add(it.rawMatId, b.vendorId, lineRate(it), N(it.qty))));
  return vendorIds.map(v => {
    const vpos = pos.filter(p => p.vendorId === v && p.stage !== 'cancelled' && p.stage !== 'draft');
    const dl = vpos.flatMap(p => itemDeliveries(p, grns, today));
    const onTime = dl.filter(d => !d.late).length;
    const vg = grns.filter(g => g.supplierId === v || vpos.some(p => p.id === g.poId));
    const recQ = vg.reduce((s, g) => s + N(g.qty), 0), rejQ = vg.reduce((s, g) => s + N(g.rejectedQty), 0);
    const ratios = Object.values(mk).filter(o => o.by[v] && Object.keys(o.by).length > 1).map(o => (o.by[v].val / o.by[v].q) / (o.val / o.q));
    const priceIndex = ratios.length ? r2(ratios.reduce((s, x) => s + x, 0) / ratios.length * 100) : null;
    const onTimePct = dl.length ? Math.round(onTime / dl.length * 100) : null;
    const rejectPct = recQ ? r2(rejQ / recQ * 100) : null;
    const dS = onTimePct ?? 70, qS = rejectPct == null ? 80 : Math.max(0, 100 - rejectPct * 5), pS = priceIndex == null ? 75 : Math.max(0, Math.min(100, 100 - (priceIndex - 100) * 5));
    const score = Math.round(dS * 0.4 + qS * 0.35 + pS * 0.25);
    const lateDl = dl.filter(d => d.late);
    return {
      vendorId: v, orders: vpos.length, value: r2(vpos.reduce((s, p) => s + N(p.totalAmount), 0)),
      deliveries: dl.length, onTime, onTimePct, avgDelay: lateDl.length ? r2(lateDl.reduce((s, d) => s + d.late, 0) / lateDl.length) : 0, openLate: dl.filter(d => d.open).length,
      received: r3(recQ), rejected: r3(rejQ), rejectPct, priceIndex, score,
      grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D', enoughData: dl.length + vg.length > 0,
    };
  }).sort((a, b) => b.score - a.score);
}
