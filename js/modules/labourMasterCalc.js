/**
 * labourMasterCalc.js — pure rules for Business → Labour Master (labourMasterBiz.js):
 * every worker across all sites, with rate-approval and PPE status, and filters.
 * No DOM; unit-tested in tests/labourMasterCalc.test.js.
 *
 * Worker records are state.labourMaster; PPE issues are state.labourPPE.
 */

const _n = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** 'approved' | 'pending' — a worker with no rate status yet counts as pending. */
export const rateState = (w) => (w && w.rateStatus === 'Approved' ? 'approved' : 'pending');

/** 'out' (PPE with the worker now) | 'returned' (all given back) | 'none' (never issued). */
export function ppeState(ppe, labourId) {
  const recs = (ppe || []).filter(p => p.labourId === labourId);
  if (!recs.length) return 'none';
  return recs.some(p => !p.returned) ? 'out' : 'returned';
}

/** Value of PPE still with the worker (deducted at final settlement). */
export function ppeOutValue(ppe, labourId) {
  return (ppe || []).filter(p => p.labourId === labourId && !p.returned).reduce((s, p) => s + _n(p.totalValue), 0);
}

/** Still working: not settled out (final settlement sets status 'Settled'). */
/** Tools the worker holds right now (Tools register, status in_use). */
export function toolsHeld(tools, labourId) {
  return (tools || []).filter(t => !t.deleted && t.status === 'in_use' && t.holder && t.holder.labourId === labourId).map(t => t.name || 'Tool');
}

const _active = (w) => (w.status || 'Active') === 'Active';

/**
 * One row per worker: { w, id, name, code, trade, siteId, site, contractorId, contractor,
 * dayRate, rate ('pending'|'approved'), ppe, ppeValue, tools (names held now), active }. Sorted pending first, then by name.
 */
export function masterRows(S) {
  const sites = new Map((S.projects || []).map(p => [p.id, p.name || 'Site']));
  const gangs = new Map((S.labourContractors || []).map(g => [g.id, g.name || 'Contractor']));
  return (S.labourMaster || []).filter(w => w && !w.deleted).map(w => ({
    w, id: w.id, name: w.name || '', code: w.labourCode || '', trade: w.trade || '', phone: w.phone || '',
    siteId: w.projectId || '', site: sites.get(w.projectId) || (w.projectId ? 'Site' : 'No site'),
    contractorId: w.contractorId || '', contractor: gangs.get(w.contractorId) || '',
    dayRate: _n(w.dayRate), rate: rateState(w),
    ppe: ppeState(S.labourPPE, w.id), ppeValue: ppeOutValue(S.labourPPE, w.id), tools: toolsHeld(S.toolRegister, w.id),
    active: _active(w),
  })).sort((a, b) => (a.rate === b.rate ? 0 : a.rate === 'pending' ? -1 : 1) || a.name.localeCompare(b.name));
}

/**
 * Filter rows. f = { q, site, trade, contractor, rate ('all'|'pending'|'approved'),
 * ppe ('all'|'out'|'returned'|'none'), tools ('all'|'with'|'none'), status ('active'|'left'|'all') }.
 * contractor: '' = any, '-' = direct workers (no contractor), else a contractor id.
 */
export function filterMaster(rows, f = {}) {
  const q = String(f.q || '').trim().toLowerCase();
  const status = f.status || 'active';
  return (rows || []).filter(r =>
    (!f.site || r.siteId === f.site)
    && (!f.trade || r.trade === f.trade)
    && (!f.contractor || (f.contractor === '-' ? !r.contractorId : r.contractorId === f.contractor))
    && (!f.rate || f.rate === 'all' || r.rate === f.rate)
    && (!f.ppe || f.ppe === 'all' || r.ppe === f.ppe)
    && (!f.tools || f.tools === 'all' || (f.tools === 'with' ? r.tools.length > 0 : !r.tools.length))
    && (status === 'all' || (status === 'active' ? r.active : !r.active))
    && (!q || [r.name, r.code, r.trade, r.phone, r.site, r.contractor].some(v => String(v || '').toLowerCase().includes(q))));
}

/** Counts for the summary strip over the given rows. */
export function masterSummary(rows) {
  const s = { total: 0, pending: 0, approved: 0, ppeOut: 0, noPpe: 0, ppeValue: 0, tools: 0, dayBill: 0 };
  (rows || []).forEach(r => {
    s.total++;
    s[r.rate]++;
    if (r.ppe === 'out') s.ppeOut++;
    if (r.ppe === 'none') s.noPpe++;
    s.ppeValue += r.ppeValue;
    s.tools += r.tools.length;
    if (r.active) s.dayBill += r.dayRate;
  });
  return s;
}

/** Distinct, sorted filter options present in the rows. */
export function filterOptions(rows) {
  const uniq = (pairs) => [...new Map(pairs.filter(([k]) => k)).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  return {
    sites: uniq((rows || []).map(r => [r.siteId, r.site])),
    trades: uniq((rows || []).map(r => [r.trade, r.trade])),
    contractors: uniq((rows || []).map(r => [r.contractorId, r.contractor])),
  };
}
