/**
 * crmCalc.js — pure rules for Business → Sales & Tenders.
 *
 * leads     { id, leadNo, date, name, contactPerson, phone, email, source, projectType, location,
 *             estimatedValue, owner, status (stage), probability, followUpDate, comms[], followups[],
 *             lostReason, lostTo, lostPrice, clientId, estimateIds[] }
 * tenders   { id, tenderNo, title, client, category, refNo, portal, publishDate, preBidDate,
 *             submitDeadline, openingDate, estimatedValue, emd, emdMode, emdStatus, tenderFee,
 *             status, checklist[], docs[], bidders[], ourBid, estimateId, lostReason, winner, winnerPrice }
 * contracts { id, contractNo, projectId, clientId, title, type, value, signedDate, startDate, endDate,
 *             dlpMonths, retentionPct, ldPct, ldCapPct, escalation, insurance[], clauses, status }
 * Field names match what the Lead Register / Sales Pipeline / Tender Register reports already read.
 */
const n = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const d10 = v => String(v || '').slice(0, 10);

export function daysBetween(a, b) {
  const A = Date.parse(d10(a) + 'T00:00:00Z'), B = Date.parse(d10(b) + 'T00:00:00Z');
  return Number.isFinite(A) && Number.isFinite(B) ? Math.round((B - A) / 86400000) : null;
}
export function addMonths(iso, m) {
  const t = Date.parse(d10(iso) + 'T00:00:00Z'); if (!Number.isFinite(t)) return '';
  const d = new Date(t); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n(m));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export function nextNo(list, field, prefix, pad = 4) {
  const max = list.reduce((m, x) => { const s = String(x[field] || ''); return s.startsWith(prefix) ? Math.max(m, parseInt(s.slice(prefix.length), 10) || 0) : m; }, 0);
  return prefix + String(max + 1).padStart(pad, '0');
}

// ── Leads & pipeline ────────────────────────────────────────────────────────
export const STAGES = ['New', 'Contacted', 'Qualified', 'Site visit', 'Quoted', 'Negotiation', 'Won', 'Lost'];
export const STAGE_PROB = { New: 10, Contacted: 20, Qualified: 40, 'Site visit': 50, Quoted: 60, Negotiation: 75, Won: 100, Lost: 0 };
export const SOURCES = ['Referral', 'Walk-in', 'Website', 'WhatsApp', 'Phone', 'Social media', 'Instagram / ad', 'Architect / consultant', 'Repeat client', 'Tender portal', 'Other'];
// Marketing campaign keywords. These mirror the WhatsApp click-to-chat keywords
// on the ad creatives, so a lead can be attributed to the campaign that pulled
// it (the basis for cost-per-lead / cost-per-booking reporting later). Free text
// is allowed too — this list only prefills the picker.
export const CAMPAIGNS = ['PROFIT', 'SCAN', 'LABOUR', 'MATERIAL', 'GST', 'COST', 'CHAOS', 'DUES', 'TRUST'];
export const LOSS_REASONS = ['Price too high', 'Lost to competitor', 'Timeline', 'Scope / design changed', 'Client dropped the project', 'Budget not approved', 'No response', 'Technical / eligibility', 'Other'];
export const isOpen = l => !['Won', 'Lost'].includes(l.status);
export const probOf = l => (l.probability !== '' && l.probability != null && Number.isFinite(parseFloat(l.probability))) ? n(l.probability) : (STAGE_PROB[l.status] ?? 10);

/** Count, value and weighted value per stage. */
export function pipeline(leads) {
  const by = Object.fromEntries(STAGES.map(s => [s, { stage: s, count: 0, value: 0, weighted: 0 }]));
  leads.forEach(l => { const s = by[l.status] || by.New; s.count++; s.value += n(l.estimatedValue); s.weighted += n(l.estimatedValue) * probOf(l) / 100; });
  const open = leads.filter(isOpen);
  return { stages: STAGES.map(s => by[s]), openCount: open.length, openValue: open.reduce((s, l) => s + n(l.estimatedValue), 0), weighted: open.reduce((s, l) => s + n(l.estimatedValue) * probOf(l) / 100, 0) };
}
/** Can a lead move to this stage? Lost needs a reason. */
export function checkStage(lead, stage, extra = {}) {
  if (!STAGES.includes(stage)) return 'Unknown stage';
  if (stage === 'Lost' && !extra.lostReason) return 'Pick why it was lost';
  return '';
}

/**
 * Follow-ups due: every open lead's next follow-up, plus open tenders' deadlines.
 * bucket: overdue | today | week | later
 */
export function followUps({ leads = [], tenders = [] }, today) {
  const out = [];
  const bucket = d => { const k = daysBetween(today, d); return k == null ? 'later' : k < 0 ? 'overdue' : k === 0 ? 'today' : k <= 7 ? 'week' : 'later'; };
  leads.filter(l => isOpen(l) && !l.deleted && l.followUpDate).forEach(l => out.push({ kind: 'lead', id: l.id, date: d10(l.followUpDate), title: l.name, what: l.nextAction || 'Follow up', bucket: bucket(l.followUpDate) }));
  tenders.filter(t => !t.deleted && TENDER_OPEN.includes(t.status)).forEach(t => {
    [['preBidDate', 'Pre-bid meeting'], ['submitDeadline', 'Submission deadline'], ['openingDate', 'Bid opening']].forEach(([k, lbl]) => {
      if (!t[k]) return; const dd = daysBetween(today, t[k]);
      if (dd == null || dd < -1 || (k === 'openingDate' && t.status !== 'Submitted')) return;
      if (k !== 'openingDate' && t.status === 'Submitted') return;
      out.push({ kind: 'tender', id: t.id, date: d10(t[k]), title: t.title, what: lbl, bucket: bucket(t[k]) });
    });
  });
  const ord = { overdue: 0, today: 1, week: 2, later: 3 };
  return out.sort((a, b) => ord[a.bucket] - ord[b.bucket] || a.date.localeCompare(b.date));
}

/** Win rate and average cycle over closed leads, by source. */
export function conversion(leads) {
  const closed = leads.filter(l => !isOpen(l) && !l.deleted), won = closed.filter(l => l.status === 'Won');
  const bySrc = {};
  closed.forEach(l => { const s = l.source || 'Other'; const r = (bySrc[s] ||= { source: s, won: 0, lost: 0, value: 0 }); if (l.status === 'Won') { r.won++; r.value += n(l.estimatedValue); } else r.lost++; });
  const cycles = won.map(l => daysBetween(l.date, l.closedAt || l.updatedAt)).filter(x => x != null && x >= 0);
  return { closed: closed.length, won: won.length, rate: closed.length ? Math.round(won.length / closed.length * 100) : null, avgDays: cycles.length ? Math.round(cycles.reduce((s, x) => s + x, 0) / cycles.length) : null, bySource: Object.values(bySrc).sort((a, b) => (b.won + b.lost) - (a.won + a.lost)) };
}

/** Losses across leads, tenders and rejected quotes, grouped by reason. */
export function lossAnalysis({ leads = [], tenders = [], estimates = [] }) {
  const rows = [];
  leads.filter(l => l.status === 'Lost' && !l.deleted).forEach(l => rows.push({ kind: 'Lead', ref: l.leadNo, name: l.name, value: n(l.estimatedValue), reason: l.lostReason || 'Not recorded', to: l.lostTo || '', theirPrice: n(l.lostPrice), ours: n(l.estimatedValue), date: d10(l.closedAt || l.date) }));
  tenders.filter(t => t.status === 'Lost' && !t.deleted).forEach(t => rows.push({ kind: 'Tender', ref: t.tenderNo, name: t.title, value: n(t.ourBid || t.estimatedValue), reason: t.lostReason || 'Not recorded', to: t.winner || '', theirPrice: n(t.winnerPrice), ours: n(t.ourBid), date: d10(t.decisionDate || t.submitDeadline) }));
  estimates.filter(e => e.status === 'rejected' && !e.deleted).forEach(e => rows.push({ kind: 'Quote', ref: e.estNum, name: e.clientName || '', clientId: e.clientId, value: n(e.total), reason: e.lostReason || 'Not recorded', to: e.lostTo || '', theirPrice: n(e.lostPrice), ours: n(e.total), date: d10(e.date) }));
  rows.forEach(r => { r.gapPct = r.theirPrice > 0 && r.ours > 0 ? Math.round((r.ours - r.theirPrice) / r.theirPrice * 1000) / 10 : null; });
  const by = {};
  rows.forEach(r => { const g = (by[r.reason] ||= { reason: r.reason, count: 0, value: 0 }); g.count++; g.value += r.value; });
  const gaps = rows.map(r => r.gapPct).filter(x => x != null);
  return { rows: rows.sort((a, b) => b.date.localeCompare(a.date)), byReason: Object.values(by).sort((a, b) => b.count - a.count || b.value - a.value), avgGapPct: gaps.length ? Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length * 10) / 10 : null };
}

// ── Sales commission / incentive ────────────────────────────────────────────
// A salesperson earns a commission when their lead is Won. The rate is a
// percentage of the won order value, set per salesperson (owner) or by a
// workspace default. Records move Pending → Approved → Paid; the per-owner
// summary is what feeds the payroll payout.
export const COMMISSION_DEFAULT_RATE = 1; // % of won value
export const COMMISSION_STATUSES = ['Pending', 'Approved', 'Paid'];

/** Resolve the commission % for an owner: per-owner override, else default. */
export function commissionRate(settings = {}, owner = '') {
  const c = settings.commission || {};
  const byOwner = c.byOwner || {};
  if (owner && byOwner[owner] != null && byOwner[owner] !== '') return n(byOwner[owner]);
  return (c.defaultRate != null && c.defaultRate !== '') ? n(c.defaultRate) : COMMISSION_DEFAULT_RATE;
}

/** Commission for a won lead: { base, rate, amount } (amount rounded to ₹). */
export function commissionFor(lead = {}, settings = {}) {
  const base = n(lead.estimatedValue);
  const rate = commissionRate(settings, lead.owner);
  return { base, rate, amount: Math.max(0, Math.round(base * rate / 100)) };
}

/** Per-owner commission totals, optionally for one YYYY-MM month. */
export function commissionSummary(commissions = [], { month } = {}) {
  const C = commissions.filter(c => c && !c.deleted && (!month || c.month === month));
  const byOwner = {};
  C.forEach(c => {
    const o = (byOwner[c.owner || '—'] ||= { owner: c.owner || '—', count: 0, pending: 0, approved: 0, paid: 0, total: 0 });
    o.count++; o.total += n(c.amount);
    if (c.status === 'Paid') o.paid += n(c.amount);
    else if (c.status === 'Approved') o.approved += n(c.amount);
    else o.pending += n(c.amount);
  });
  const rows = Object.values(byOwner).sort((a, b) => b.total - a.total);
  const tot = rows.reduce((s, o) => ({ count: s.count + o.count, pending: s.pending + o.pending, approved: s.approved + o.approved, paid: s.paid + o.paid, total: s.total + o.total }), { count: 0, pending: 0, approved: 0, paid: 0, total: 0 });
  return { rows, tot };
}

// ── Marketing campaigns & ROI ────────────────────────────────────────────────
// A campaign has a keyword (the one people message on the ad, e.g. PROFIT) and a
// spend. Leads carry that same keyword (captured on the lead form), so we can
// roll spend → leads → won revenue into cost-per-lead and cost-per-booking.
export const CAMPAIGN_CHANNELS = ['Instagram', 'WhatsApp', 'Facebook', 'Google', 'YouTube', 'Referral program', 'Print / hoarding', 'Field / exhibition', 'Other'];

export function campaignROI({ campaigns = [], leads = [] }) {
  const L = leads.filter(l => l && !l.deleted);
  const byKw = {};
  L.forEach(l => { const k = String(l.campaign || '').toUpperCase(); if (k) (byKw[k] ||= []).push(l); });
  const rows = campaigns.filter(c => c && !c.deleted).map(c => {
    const kw = String(c.keyword || '').toUpperCase();
    const ls = byKw[kw] || [];
    const won = ls.filter(l => l.status === 'Won');
    const wonValue = won.reduce((s, l) => s + n(l.estimatedValue), 0);
    const spend = n(c.spend);
    return {
      id: c.id, name: c.name || kw, keyword: kw, channel: c.channel || '',
      spend, leads: ls.length, won: won.length, wonValue,
      costPerLead: ls.length ? Math.round(spend / ls.length) : null,
      costPerWon: won.length ? Math.round(spend / won.length) : null,
      roas: spend > 0 ? Math.round(wonValue / spend * 10) / 10 : null,
      convPct: ls.length ? Math.round(won.length / ls.length * 100) : null,
    };
  }).sort((a, b) => b.wonValue - a.wonValue || b.leads - a.leads);
  const tracked = new Set(campaigns.filter(c => c && !c.deleted).map(c => String(c.keyword || '').toUpperCase()).filter(Boolean));
  const untracked = L.filter(l => { const k = String(l.campaign || '').toUpperCase(); return !k || !tracked.has(k); }).length;
  const tot = rows.reduce((s, r) => ({ spend: s.spend + r.spend, leads: s.leads + r.leads, won: s.won + r.won, wonValue: s.wonValue + r.wonValue }), { spend: 0, leads: 0, won: 0, wonValue: 0 });
  const totals = { ...tot, untracked, costPerLead: tot.leads ? Math.round(tot.spend / tot.leads) : null, costPerWon: tot.won ? Math.round(tot.spend / tot.won) : null, roas: tot.spend > 0 ? Math.round(tot.wonValue / tot.spend * 10) / 10 : null };
  return { rows, totals };
}

// ── Tenders ─────────────────────────────────────────────────────────────────
export const TENDER_STATUS = ['Identified', 'Documents bought', 'Preparing bid', 'Submitted', 'Opened', 'Won', 'Lost', 'Dropped'];
export const TENDER_OPEN = ['Identified', 'Documents bought', 'Preparing bid', 'Submitted', 'Opened'];
export const DEFAULT_CHECKLIST = ['Tender document downloaded / bought', 'Site visit done', 'Pre-bid queries sent', 'BOQ priced (estimate)', 'Technical bid / eligibility documents', 'EMD arranged', 'Tender fee paid', 'Company documents (PAN, GST, registration, experience, turnover)', 'Authorised signatory / DSC ready', 'Management approval of bid price', 'Bid uploaded / submitted', 'Acknowledgement saved'];
export const TENDER_DOC_KINDS = ['Tender notice (NIT)', 'Tender document', 'BOQ', 'Drawings', 'Corrigendum / addendum', 'Pre-bid minutes', 'Technical bid', 'Financial bid', 'EMD proof', 'Submission receipt', 'LOA / work order', 'Other'];

export const checklistProgress = t => { const c = t.checklist || []; const done = c.filter(x => x.done).length; return { done, total: c.length, pct: c.length ? Math.round(done / c.length * 100) : 0 }; };
/** Days to submission and urgency. */
export function deadline(t, today) {
  if (!t.submitDeadline || !['Identified', 'Documents bought', 'Preparing bid'].includes(t.status)) return null;
  const d = daysBetween(today, t.submitDeadline);
  return { days: d, state: d < 0 ? 'missed' : d <= 2 ? 'urgent' : d <= 7 ? 'soon' : 'ok' };
}
/** Submitting needs the checklist done (or an explicit override) and a bid amount. */
export function checkSubmit(t, { override = false } = {}) {
  if (!(n(t.ourBid) > 0)) return 'Enter our bid amount';
  const p = checklistProgress(t);
  if (p.total && p.done < p.total && !override) return `${p.total - p.done} checklist item(s) not done`;
  return '';
}
/** Bid comparison: rank all bidders (including us) low to high. */
export function compareBids(t, ourName = 'Our bid') {
  const rows = (t.bidders || []).filter(b => n(b.amount) > 0).map(b => ({ name: b.name, amount: n(b.amount), us: false }));
  if (n(t.ourBid) > 0) rows.push({ name: ourName, amount: n(t.ourBid), us: true });
  rows.sort((a, b) => a.amount - b.amount);
  const l1 = rows[0]?.amount || 0, est = n(t.estimatedValue);
  rows.forEach((r, i) => { r.rank = 'L' + (i + 1); r.overL1Pct = l1 ? Math.round((r.amount - l1) / l1 * 1000) / 10 : 0; r.vsEstPct = est ? Math.round((r.amount - est) / est * 1000) / 10 : null; });
  const us = rows.find(r => r.us);
  return { rows, ourRank: us?.rank || '', l1, gapToL1: us ? us.amount - l1 : 0 };
}
/** EMD money still out (paid and not refunded / converted). */
export const emdOutstanding = tenders => tenders.filter(t => !t.deleted && n(t.emd) > 0 && t.emdStatus === 'Paid').reduce((s, t) => s + n(t.emd), 0);
export function tenderStats(tenders) {
  const dec = tenders.filter(t => ['Won', 'Lost'].includes(t.status) && !t.deleted), won = dec.filter(t => t.status === 'Won');
  return { submitted: tenders.filter(t => ['Submitted', 'Opened', 'Won', 'Lost'].includes(t.status)).length, won: won.length, lost: dec.length - won.length, rate: dec.length ? Math.round(won.length / dec.length * 100) : null, wonValue: won.reduce((s, t) => s + n(t.ourBid), 0) };
}

// ── Quotation revisions ─────────────────────────────────────────────────────
/** Line-by-line differences between two versions of an estimate. */
export function diffRevision(a, b) {
  const key = it => (it.code || '') + '|' + String(it.desc || '').trim().toLowerCase();
  const A = new Map((a.items || []).map(i => [key(i), i])), B = new Map((b.items || []).map(i => [key(i), i]));
  const rows = [];
  B.forEach((it, k) => { const o = A.get(k); if (!o) rows.push({ change: 'added', desc: it.desc, to: it }); else if (n(o.qty) !== n(it.qty) || n(o.rate) !== n(it.rate)) rows.push({ change: 'changed', desc: it.desc, from: o, to: it }); });
  A.forEach((it, k) => { if (!B.has(k)) rows.push({ change: 'removed', desc: it.desc, from: it }); });
  return { rows, totalFrom: n(a.total), totalTo: n(b.total), delta: n(b.total) - n(a.total), termsChanged: String(a.terms || '') !== String(b.terms || '') };
}
/** Snapshot an estimate before it is changed (once it has been sent). */
export function snapshot(e, by, at = new Date().toISOString()) {
  return { rev: (e.revisions || []).length, at, by, date: e.date, items: JSON.parse(JSON.stringify(e.items || [])), subTotal: e.subTotal, discountType: e.discountType, discountValue: e.discountValue, discountAmount: e.discountAmount, total: e.total, terms: e.terms, status: e.status };
}
export function contentChanged(a, b) {
  const s = x => JSON.stringify({ i: (x.items || []).map(i => [i.code || '', i.desc, n(i.qty), n(i.rate), i.unit || '']), t: n(x.total), d: [x.discountType, n(x.discountValue)], terms: x.terms || '' });
  return s(a) !== s(b);
}

// ── Contracts ───────────────────────────────────────────────────────────────
export const CONTRACT_TYPES = ['Item rate (BOQ)', 'Lump sum', 'EPC / turnkey', 'Percentage rate', 'Cost plus', 'Labour only', 'Other'];
export const INSURANCE_TYPES = ['Contractor’s all risk (CAR)', 'Workmen’s compensation', 'Third-party liability', 'Plant & machinery', 'Marine / transit', 'Other'];
export const dlpEnd = c => c.completedOn || c.endDate ? addMonths(c.completedOn || c.endDate, n(c.dlpMonths)) : '';
/** Every dated obligation on a contract with its state. */
export function contractDates(c, today, warnDays = 30) {
  const st = d => { const k = daysBetween(today, d); return k == null ? null : { days: k, state: k < 0 ? 'past' : k <= warnDays ? 'soon' : 'ok' }; };
  const out = [];
  if (c.endDate && c.status !== 'Closed' && !c.completedOn) out.push({ what: 'Completion date', date: c.endDate, ...st(c.endDate) });
  const dl = dlpEnd(c); if (n(c.dlpMonths) > 0 && dl && c.status !== 'Closed') out.push({ what: 'Defect liability ends', date: dl, ...st(dl) });
  (c.insurance || []).filter(i => i.to).forEach(i => out.push({ what: `${i.type || 'Insurance'}${i.policyNo ? ' ' + i.policyNo : ''} expires`, date: i.to, ...st(i.to) }));
  return out.filter(x => x.state).sort((a, b) => a.date.localeCompare(b.date));
}
/** Contract alerts across all contracts: past and due-soon items only. */
export function contractAlerts(contracts, today, warnDays = 30) {
  return contracts.filter(c => !c.deleted && c.status !== 'Closed').flatMap(c => contractDates(c, today, warnDays).filter(x => x.state !== 'ok').map(x => ({ ...x, c })));
}
/** Liquidated damages for a delay, capped. */
export function ldAmount(c, delayDays) {
  const v = n(c.value), per = n(c.ldPct), cap = n(c.ldCapPct);
  if (!(v > 0) || !(per > 0) || !(delayDays > 0)) return 0;
  const basis = c.ldBasis === 'week' ? Math.ceil(delayDays / 7) : delayDays;
  const amt = v * per / 100 * basis;
  return Math.round(cap > 0 ? Math.min(amt, v * cap / 100) : amt);
}
