/**
 * inventoryDeskCalc.js — pure rules for Inventory → Stock Control.
 *
 * Reads the existing stock ledger (inventoryTx) and adds:
 *   reservations, reorder suggestions, FIFO ageing, dead stock, batches/lots
 *   with expiry, valuation (weighted average or FIFO) as of a date,
 *   material reconciliation per store, BOQ consumption (theoretical vs actual)
 *   and gate passes (returnable / non-returnable).
 *
 * inventoryTx { id, date, siteId, rawMaterialId, type 'IN'|'OUT'|'CONSUME'|'RETURN', qty, rate, ref, batch?, expiry?, kind? }
 * The movement kind is read from `t.kind` when present, otherwise from the id
 * prefix the existing screens already use (tx_itf_ transfer out, tx_mi_ issue…).
 */
const n = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r3 = v => Math.round(v * 1000) / 1000;
const r2 = v => Math.round(v * 100) / 100;
const dOf = t => String(t?.date || '').slice(0, 10);

export function daysBetween(a, b) {
  const A = Date.parse(String(a).slice(0, 10) + 'T00:00:00Z'), B = Date.parse(String(b).slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(A) && Number.isFinite(B) ? Math.round((B - A) / 86400000) : 0;
}

/** What a ledger line is, for reconciliation. */
export function txKind(t) {
  if (t.kind) return t.kind;
  const id = String(t.id || ''), IN = t.type === 'IN';
  if (t.type === 'CONSUME') return 'consume';
  if (t.type === 'RETURN') return 'vendor_return';
  if (id.startsWith('tx_itf_')) return 'transfer_out';
  if (id.startsWith('tx_itr_')) return 'transfer_in';
  if (id.startsWith('tx_aud_')) return IN ? 'audit_plus' : 'audit_minus';
  if (id.startsWith('tx_wst_')) return 'wastage';
  if (id.startsWith('tx_gp_')) return IN ? 'gate_in' : 'gate_out';
  if (id.startsWith('tx_mi_')) return IN ? 'return' : 'issue';
  if (/^tx_(sale|finout|bom)_/.test(id)) return 'sale';
  return IN ? 'receipt' : 'issue';
}
export const ADDS = new Set(['receipt', 'transfer_in', 'return', 'audit_plus', 'gate_in']);
/** Signed quantity of a line (+ in, − out). */
export const signed = t => (t.type === 'IN' ? 1 : -1) * n(t.qty);

const inStore = (t, store) => !store || t.siteId === store;
const upTo = (t, asOf) => !asOf || dOf(t) <= asOf;

/** Book stock of one material in one store (or all stores) up to a date. */
export function bookStock(tx, matId, store = '', asOf = '') {
  return r3(tx.filter(t => t.rawMaterialId === matId && inStore(t, store) && upTo(t, asOf)).reduce((s, t) => s + signed(t), 0));
}

// ── Reservations ────────────────────────────────────────────────────────────
export const isLiveRes = r => r && r.status === 'active';
export function reserved(reservations, matId, store = '', exceptId = '') {
  return r3(reservations.filter(r => isLiveRes(r) && r.matId === matId && (!store || r.storeId === store) && r.id !== exceptId).reduce((s, r) => s + n(r.qty) - n(r.issuedQty), 0));
}
/** Can this reservation be made without promising stock twice? */
export function checkReservation(res, { tx, reservations }) {
  if (!(n(res.qty) > 0)) return 'Enter the quantity to reserve';
  const book = bookStock(tx, res.matId, res.storeId), held = reserved(reservations, res.matId, res.storeId, res.id);
  const free = r3(book - held);
  if (n(res.qty) > free + 1e-9) return `Only ${free} free in this store (${book} in stock, ${held} already reserved)`;
  return '';
}
/** Draw issued quantity off a reservation; closes it when fully drawn. */
export function drawReservation(res, qty) {
  res.issuedQty = r3(n(res.issuedQty) + n(qty));
  if (res.issuedQty >= n(res.qty) - 1e-9) res.status = 'issued';
  return res;
}

// ── Reorder ─────────────────────────────────────────────────────────────────
/** Reorder point: reorderLevel, else minStock. */
export const reorderPoint = m => n(m.reorderLevel) || n(m.minStock);
/**
 * Materials whose free stock (book − reserved + already on order) is at or
 * below the reorder point. Suggest reorderQty, else enough to reach 2× the point.
 */
export function reorderList({ materials, tx, reservations = [], onOrder = {}, store = '' }) {
  const out = [];
  materials.forEach(m => {
    const rp = reorderPoint(m);
    if (!(rp > 0)) return;
    const book = bookStock(tx, m.id, store), res = reserved(reservations, m.id, store), ord = n(onOrder[m.id]);
    const avail = r3(book - res + ord);
    if (avail > rp) return;
    const qty = n(m.reorderQty) || r3(Math.max(rp * 2 - avail, rp));
    out.push({ m, book, res, onOrder: ord, avail, rp, qty, urgent: book - res <= 0 });
  });
  return out.sort((a, b) => (b.urgent - a.urgent) || (a.avail / a.rp - b.avail / b.rp));
}
/** Quantity already asked for in open material requests, per material. */
export function openRequestQty(mrs = []) {
  const o = {};
  mrs.filter(m => ['submitted', 'rfq'].includes(m.status)).forEach(m => (m.items || []).forEach(i => { if (i.matId) o[i.matId] = (o[i.matId] || 0) + n(i.qty); }));
  return o;
}

// ── FIFO layers: ageing, valuation, dead stock ──────────────────────────────
/**
 * Remaining receipt layers for one material in a store, FIFO.
 * Every addition opens a layer (date, qty, rate); every removal eats the oldest.
 * Additions with no rate take the last known rate.
 */
export function fifoLayers(tx, matId, store = '', asOf = '') {
  const rows = tx.filter(t => t.rawMaterialId === matId && inStore(t, store) && upTo(t, asOf))
    .sort((a, b) => dOf(a).localeCompare(dOf(b)) || (a.type === 'IN' ? -1 : 1) - (b.type === 'IN' ? -1 : 1));
  const layers = []; let last = 0;
  rows.forEach(t => {
    if (t.type === 'IN') {
      const rate = n(t.rate) || last; if (n(t.rate)) last = n(t.rate);
      layers.push({ date: dOf(t), qty: n(t.qty), rate, batch: t.batch || '', expiry: t.expiry || '', txId: t.id });
    } else {
      let q = n(t.qty);
      while (q > 1e-9 && layers.length) { const L = layers[0]; const take = Math.min(L.qty, q); L.qty -= take; q -= take; if (L.qty <= 1e-9) layers.shift(); }
      if (q > 1e-9) layers.unshift({ date: dOf(t), qty: -q, rate: last, negative: true });
    }
  });
  return layers.map(L => ({ ...L, qty: r3(L.qty) })).filter(L => Math.abs(L.qty) > 1e-9);
}

/** Weighted (moving) average rate and value up to a date. */
export function weightedAvg(tx, matId, store = '', asOf = '') {
  const rows = tx.filter(t => t.rawMaterialId === matId && inStore(t, store) && upTo(t, asOf)).sort((a, b) => dOf(a).localeCompare(dOf(b)) || (a.type === 'IN' ? -1 : 1));
  let q = 0, v = 0, rate = 0;
  rows.forEach(t => {
    if (t.type === 'IN') { const rt = n(t.rate) || rate; q += n(t.qty); v += n(t.qty) * rt; rate = q > 0 ? v / q : rt; }
    else { q -= n(t.qty); v = q * rate; }
  });
  return { qty: r3(q), rate: r2(rate), value: r2(Math.max(q, 0) * rate) };
}

export const AGE_BUCKETS = [[0, 30, '0–30 days'], [31, 60, '31–60'], [61, 90, '61–90'], [91, 180, '91–180'], [181, Infinity, 'Over 180']];
/** Value of remaining stock split by how long it has sat (FIFO). */
export function ageing(tx, matId, store, asOf) {
  const b = AGE_BUCKETS.map(() => ({ qty: 0, value: 0 }));
  fifoLayers(tx, matId, store, asOf).filter(L => L.qty > 0).forEach(L => {
    const age = daysBetween(L.date, asOf), i = AGE_BUCKETS.findIndex(([lo, hi]) => age >= lo && age <= hi);
    const k = i < 0 ? 0 : i; b[k].qty = r3(b[k].qty + L.qty); b[k].value = r2(b[k].value + L.qty * L.rate);
  });
  return b;
}

/** Valuation rows for every material with stock in a store, as of a date. */
export function valuation({ materials, tx, store = '', asOf, method = 'wavg' }) {
  const rows = [];
  materials.forEach(m => {
    let qty, value;
    if (method === 'fifo') { const L = fifoLayers(tx, m.id, store, asOf); qty = r3(L.reduce((s, x) => s + x.qty, 0)); value = r2(L.reduce((s, x) => s + Math.max(x.qty, 0) * x.rate, 0)); }
    else ({ qty, value } = weightedAvg(tx, m.id, store, asOf));
    if (Math.abs(qty) < 1e-9) return;
    rows.push({ m, qty, value, rate: qty > 0 ? r2(value / qty) : 0 });
  });
  return rows.sort((a, b) => b.value - a.value);
}

/** Last date stock actually left (issue, consumption, sale, transfer, wastage). */
export function lastMovement(tx, matId, store = '', kinds = ['issue', 'consume', 'sale', 'transfer_out', 'wastage', 'gate_out']) {
  let last = '';
  tx.forEach(t => { if (t.rawMaterialId === matId && inStore(t, store) && kinds.includes(txKind(t)) && dOf(t) > last) last = dOf(t); });
  return last;
}
/** Materials with stock but no outward movement for `days` (or never). */
export function deadStock({ materials, tx, store = '', asOf, days = 90 }) {
  const out = [];
  materials.forEach(m => {
    const w = weightedAvg(tx, m.id, store, asOf);
    if (!(w.qty > 0)) return;
    const last = lastMovement(tx, m.id, store);
    const firstIn = tx.filter(t => t.rawMaterialId === m.id && inStore(t, store) && t.type === 'IN').map(dOf).sort()[0] || asOf;
    const idle = daysBetween(last || firstIn, asOf);
    if (idle >= days) out.push({ m, qty: w.qty, value: w.value, last, idle });
  });
  return out.sort((a, b) => b.value - a.value);
}

// ── Batches / lots ──────────────────────────────────────────────────────────
/**
 * Balance per batch for one material and store. Removals take the lot that
 * expires first; a lot with no expiry counts from its receipt date (so older
 * untagged stock goes before a newer lot), unless the line names its own batch.
 */
export function batchBalances(tx, matId, store = '', asOf = '') {
  const rows = tx.filter(t => t.rawMaterialId === matId && inStore(t, store) && upTo(t, asOf)).sort((a, b) => dOf(a).localeCompare(dOf(b)) || (a.type === 'IN' ? -1 : 1));
  const lots = new Map(); // key → { batch, expiry, received, qty, date }
  const order = () => [...lots.values()].filter(l => l.qty > 1e-9).sort((a, b) => (a.expiry || a.date).localeCompare(b.expiry || b.date) || a.date.localeCompare(b.date));
  rows.forEach(t => {
    if (t.type === 'IN') {
      const key = t.batch || '(no batch)';
      const l = lots.get(key) || { batch: t.batch || '', expiry: t.expiry || '', received: 0, qty: 0, date: dOf(t) };
      l.received += n(t.qty); l.qty += n(t.qty); if (t.expiry && (!l.expiry || t.expiry < l.expiry)) l.expiry = t.expiry;
      lots.set(key, l);
    } else {
      let q = n(t.qty);
      if (t.batch && lots.get(t.batch)) { const l = lots.get(t.batch); const k = Math.min(l.qty, q); l.qty -= k; q -= k; }
      for (const l of order()) { if (q <= 1e-9) break; const k = Math.min(l.qty, q); l.qty -= k; q -= k; }
    }
  });
  return [...lots.values()].map(l => ({ ...l, qty: r3(l.qty), received: r3(l.received) })).filter(l => l.qty > 1e-9);
}
/** Expiry state of a lot. */
export function expiryState(expiry, asOf, warnDays = 30) {
  if (!expiry) return 'none';
  const d = daysBetween(asOf, expiry);
  return d < 0 ? 'expired' : d <= warnDays ? 'soon' : 'ok';
}

// ── Reconciliation ──────────────────────────────────────────────────────────
/**
 * Opening + receipts + transfers in + returns − issues − transfers out −
 * consumption − wastage − sales − returns to supplier ± audit = book closing.
 * `physical` (latest count in the period) gives the unexplained difference.
 */
export function reconcile({ tx, matId, store = '', from, to, audits = [] }) {
  const R = { opening: bookStock(tx, matId, store, prevDay(from)), receipt: 0, transfer_in: 0, return: 0, gate_in: 0, issue: 0, transfer_out: 0, consume: 0, wastage: 0, sale: 0, vendor_return: 0, gate_out: 0, audit: 0 };
  tx.filter(t => t.rawMaterialId === matId && inStore(t, store) && dOf(t) >= from && dOf(t) <= to).forEach(t => {
    const k = txKind(t);
    if (k === 'audit_plus') R.audit += n(t.qty); else if (k === 'audit_minus') R.audit -= n(t.qty);
    else if (k in R) R[k] += n(t.qty);
  });
  Object.keys(R).forEach(k => { R[k] = r3(R[k]); });
  R.inward = r3(R.receipt + R.transfer_in + R.return + R.gate_in);
  R.outward = r3(R.issue + R.transfer_out + R.consume + R.wastage + R.sale + R.vendor_return + R.gate_out);
  R.closing = r3(R.opening + R.inward - R.outward + R.audit);
  const a = audits.filter(x => x.matId === matId && inStore({ siteId: x.siteId }, store) && x.date >= from && x.date <= to).sort((x, y) => String(y.date).localeCompare(String(x.date)))[0];
  if (a) { R.physical = n(a.actual); R.physicalDate = a.date; R.variance = r3(R.physical - n(a.book)); }
  return R;
}
export function prevDay(d) {
  const t = Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
  return Number.isFinite(t) ? new Date(t - 86400000).toISOString().slice(0, 10) : '';
}

// ── BOQ consumption: theoretical vs actual ──────────────────────────────────
/** Measured quantity per BOQ code for a project in a date range. */
export function measuredByCode(sheets, pid, from = '', to = '') {
  const map = {};
  sheets.filter(s => s.projectId === pid && (!from || dOf(s) >= from) && (!to || dOf(s) <= to)).forEach(s => (s.entries || []).forEach(e => {
    if (!e.code) return; map[e.code] = r3((map[e.code] || 0) + n(e.qty));
  }));
  return map;
}
/**
 * Per material: theoretical use = Σ measured qty × recipe qty × (1 + wastage%),
 * actual = issues + wastage − returns at the project's store in the range.
 * Auto-consumption lines (CONSUME, written from the same recipes) are left out
 * of "actual" so the comparison is with what really left the store.
 */
export function consumption({ measured, recipeFor, tx, store, from = '', to = '', materials = [] }) {
  const M = {}, get = id => (M[id] ||= { matId: id, theo: 0, actual: 0, codes: new Set() });
  Object.entries(measured).forEach(([code, q]) => {
    const r = recipeFor(code); if (!r) return;
    (r.ingredients || []).forEach(ing => { if (!ing.rawMatId) return; const x = get(ing.rawMatId); x.theo += q * n(ing.qty) * (1 + n(ing.wastage) / 100); x.codes.add(code); });
  });
  tx.filter(t => t.siteId === store && (!from || dOf(t) >= from) && (!to || dOf(t) <= to)).forEach(t => {
    const k = txKind(t);
    if (k === 'issue' || k === 'wastage' || k === 'gate_out') get(t.rawMaterialId).actual += n(t.qty);
    else if (k === 'return' || k === 'gate_in') get(t.rawMaterialId).actual -= n(t.qty);
  });
  const name = id => materials.find(m => m.id === id);
  return Object.values(M).filter(x => x.theo > 1e-9 || x.actual > 1e-9).map(x => {
    const theo = r3(x.theo), actual = r3(x.actual), diff = r3(actual - theo);
    return { m: name(x.matId) || { id: x.matId, name: 'Material', unit: '' }, theo, actual, diff, pct: theo > 0 ? Math.round(diff / theo * 1000) / 10 : null, codes: [...x.codes], status: theo <= 0 ? 'no_recipe' : Math.abs(diff / theo) <= 0.03 ? 'ok' : diff > 0 ? 'over' : 'under' };
  }).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

// ── Gate passes ─────────────────────────────────────────────────────────────
export const GP_KINDS = { RGP: 'Returnable', NRGP: 'Non-returnable' };
export function nextGpNo(list, kind) {
  const pre = kind === 'RGP' ? 'RGP-' : 'NRGP-';
  const max = list.filter(g => String(g.gpNo || '').startsWith(pre)).reduce((m, g) => Math.max(m, parseInt(String(g.gpNo).slice(pre.length), 10) || 0), 0);
  return pre + String(max + 1).padStart(4, '0');
}
/** Status of a returnable pass from its items' returned quantities. */
export function gpStatus(gp, asOf = '') {
  if (gp.status === 'cancelled') return 'cancelled';
  if (gp.kind !== 'RGP') return 'out';
  const items = gp.items || [];
  const all = items.every(i => n(i.returnedQty) >= n(i.qty) - 1e-9), any = items.some(i => n(i.returnedQty) > 0);
  if (all) return 'closed';
  if (asOf && gp.expectedReturn && gp.expectedReturn < asOf) return 'overdue';
  return any ? 'partial' : 'open';
}
/** Check a return against what is still out on the pass. */
export function checkGpReturn(gp, lines) {
  for (const l of lines) {
    const it = (gp.items || []).find(i => i.id === l.id); if (!it) return 'Unknown item';
    const left = r3(n(it.qty) - n(it.returnedQty));
    if (n(l.qty) < 0) return 'Quantity can’t be negative';
    if (n(l.qty) > left + 1e-9) return `${it.name}: only ${left} still out`;
  }
  return lines.some(l => n(l.qty) > 0) ? '' : 'Enter what came back';
}
