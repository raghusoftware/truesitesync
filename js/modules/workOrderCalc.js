/**
 * workOrderCalc.js — pure rules for sub contractor Work Orders (no DOM, no state).
 *
 * A Work Order (WO) is the agreement with a sub contractor for one project: line items at agreed
 * rates, tax, schedule, payment conditions and terms. Each WO line is mirrored as a piece-rate
 * line (state.workItemRates, id 'rate_<lineId>') so Daily Logs, labour bills and the BOQ cost
 * report keep working off the same rates.
 */
const N = v => parseFloat(v) || 0;
const r2 = v => Math.round(N(v) * 100) / 100;

export const WO_STATUSES = { draft: 'Draft', issued: 'Issued', agreed: 'Agreed', closed: 'Closed', cancelled: 'Cancelled' };
export const WORK_TYPES = { labour: 'Labour only', material: 'With material', lumpsum: 'Lump sum' };
/** Statuses whose lines can still take daily work. */
export const isLoggable = wo => !!wo && ['draft', 'issued', 'agreed'].includes(wo.status || 'draft');

/** Line amount = qty × rate (lump-sum lines may carry a typed amount with no qty). */
export function lineAmount(l) {
  if (N(l.qty) > 0 || N(l.rate) > 0) return r2(N(l.qty) * N(l.rate));
  return r2(l.amount);
}

/**
 * Subtotal, tax and grand total. 'extra' adds tax on top; 'inclusive' means the line amounts
 * already include tax, so the grand total equals the subtotal and tax is backed out of it.
 */
export function woTotals(lines, taxPct, taxMode = 'extra') {
  const gross = r2((lines || []).reduce((s, l) => s + lineAmount(l), 0));
  const pct = Math.max(0, N(taxPct));
  if (taxMode === 'inclusive') {
    const tax = r2(gross - gross / (1 + pct / 100));
    return { subtotal: r2(gross - tax), tax, total: gross };
  }
  const tax = r2(gross * pct / 100);
  return { subtotal: gross, tax, total: r2(gross + tax) };
}

/** Next WO number across all projects: WO-001, WO-002 … (ignores other prefixes' digits gracefully). */
export function nextWoNo(wos, prefix = 'WO-') {
  const max = (wos || []).reduce((m, w) => Math.max(m, parseInt(String(w.woNo || '').replace(/\D/g, ''), 10) || 0), 0);
  return prefix + String(max + 1).padStart(3, '0');
}

/** The rate-line id that mirrors a WO line. */
export const rateIdFor = lineId => 'rate_' + lineId;

/** Lines a sub contractor may log against on a project: from loggable WOs only. */
export function loggableLines(wos, gangId, projectId) {
  const out = [];
  (wos || []).filter(w => w.gangId === gangId && (w.projectId || null) === (projectId || null) && isLoggable(w))
    .forEach(w => (w.lines || []).forEach(l => { if (l.code) out.push({ wo: w, line: l }); }));
  return out;
}

/**
 * Progress per line from logs (each log carries woLineId, or a rateId 'rate_<lineId>').
 * @param {object} wo @param {Array} logs  @param {(m:object)=>number} qtyOf
 */
export function woProgress(wo, logs, qtyOf = m => N(m.quantity)) {
  const ids = new Set((wo.lines || []).map(l => l.id));
  const done = {};
  (logs || []).forEach(m => {
    const lid = m.woLineId || (String(m.rateId || '').startsWith('rate_') ? m.rateId.slice(5) : '');
    if (ids.has(lid)) done[lid] = (done[lid] || 0) + qtyOf(m);
  });
  let value = 0, scope = 0;
  const lines = (wo.lines || []).map(l => {
    const d = r2(done[l.id] || 0), amt = lineAmount(l);
    value += d * N(l.rate); scope += amt;
    return { id: l.id, done: d, qty: N(l.qty), pct: N(l.qty) > 0 ? Math.min(100, Math.round(d / N(l.qty) * 100)) : 0, value: r2(d * N(l.rate)) };
  });
  return { lines, doneValue: r2(value), pct: scope > 0 ? Math.min(100, Math.round(value / scope * 100)) : 0 };
}

/** Default payment conditions — every value editable in the form. */
export function defaultPayment() {
  return {
    cycle: 'Monthly RA bill on joint measurement',
    days: 15,
    advancePct: 0, advanceRecoveryPct: 0,
    retentionPct: 5, retentionCapPct: 5,
    retentionRelease: 'Released after the defect liability period, on certification of no pending defects',
    tdsNote: 'TDS deducted at the applicable rate under Section 393 of the Income-tax Act, 2025 (formerly Section 194C)',
    custom: [],
  };
}

/** Default agreement clauses ({key, on, text}); {months}/{days}/{city} placeholders are filled by termText. */
export function defaultTerms() {
  return [
    { key: 'measure', on: true, text: 'All work will be measured jointly by the site engineer and the sub contractor; only jointly signed measurements are billable.' },
    { key: 'extra', on: true, text: 'No extra or variation work will be paid unless approved in writing before it starts, with the rate agreed.' },
    { key: 'wastage', on: true, text: 'Material issued by the company is accounted for; wastage beyond the agreed allowance is recovered from the bills at cost.' },
    { key: 'dlp', on: true, months: 12, text: 'The sub contractor will rectify defects found within {months} months of completion at their own cost.' },
    { key: 'safety', on: true, text: 'The sub contractor will follow site safety rules, provide PPE to their workers and comply with all labour laws (wages, PF/ESI, insurance) at their own cost.' },
    { key: 'termination', on: true, days: 7, text: 'Either party may terminate this work order with {days} days written notice; work done till then is paid as per measurement.' },
    { key: 'jurisdiction', on: true, city: '', text: 'Disputes are subject to the jurisdiction of the courts at {city}.' },
  ];
}

/** Clause text with its placeholders filled. */
export function termText(t) {
  return String(t.text || '')
    .replace('{months}', N(t.months) || 12)
    .replace('{days}', N(t.days) || 7)
    .replace('{city}', String(t.city || '').trim() || 'the company\'s registered office');
}

/** Payment conditions as plain sentences (for the PDF and previews). Empty values are skipped. */
export function paymentLines(p = {}) {
  const out = [];
  if (p.cycle) out.push(`Billing: ${p.cycle}.`);
  if (N(p.days) > 0) out.push(`Payment within ${N(p.days)} days of bill certification.`);
  if (N(p.advancePct) > 0) out.push(`Mobilisation advance of ${N(p.advancePct)}% of the work order value, recovered at ${N(p.advanceRecoveryPct) || N(p.advancePct)}% from each running bill.`);
  if (N(p.retentionPct) > 0) out.push(`Retention of ${N(p.retentionPct)}% from each bill${N(p.retentionCapPct) > 0 ? `, capped at ${N(p.retentionCapPct)}% of the work order value` : ''}${p.retentionRelease ? `. ${p.retentionRelease}` : ''}.`);
  if (p.tdsNote) out.push(String(p.tdsNote).replace(/\.?$/, '.'));
  (p.custom || []).map(s => String(s || '').trim()).filter(Boolean).forEach(s => out.push(s.replace(/\.?$/, '.')));
  return out;
}

/** Delay clause sentence, or '' when no damages were set. */
export function delayLine(s = {}) {
  if (!(N(s.delayPct) > 0)) return '';
  return `Delay beyond the completion date attracts deduction of ${N(s.delayPct)}% of the work order value per week of delay${N(s.delayCapPct) > 0 ? `, capped at ${N(s.delayCapPct)}%` : ''}, unless the delay is caused by the company.`;
}

/** Who provides what — sentence for scope section. */
export function providesLine(pv = {}) {
  const who = v => (v === 'sub' ? 'Sub contractor' : 'Company');
  return ['material', 'water', 'power', 'tools'].map(k => `${k[0].toUpperCase() + k.slice(1)}: ${who(pv[k])}`).join(' · ');
}
