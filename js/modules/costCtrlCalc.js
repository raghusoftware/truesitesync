/**
 * costCtrlCalc.js — pure rules for project cost control (costControl.js).
 *
 *   costCodes      [{ code, name }]                         (empty → DEFAULT_CODES)
 *   projectBudgets [{ id, projectId, version, status, lines:[{code, amount, note}],
 *                     forecast:{code: etc}, note, submittedBy/At, approvedBy/At, rejectNote }]
 *   costEntries    [{ id, projectId, code, date, amount, note }]   manual cost bookings
 *
 * Budget status: draft → submitted → approved | rejected. Approving a version marks the
 * earlier approved version 'superseded'. A revision is a new draft copied from the latest.
 */
import { receivedByMat, isOpenPo } from './poControlCalc.js?v=1.0.1';

const N = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;

export const DEFAULT_CODES = [
  { code: 'MAT', name: 'Materials' },
  { code: 'LAB', name: 'Own labour' },
  { code: 'SUB', name: 'Sub contractors' },
  { code: 'EQP', name: 'Equipment & fuel' },
  { code: 'OVH', name: 'Site overheads' },
  { code: 'STF', name: 'Staff & admin' },
  { code: 'OTH', name: 'Others' },
];
export const codesOf = list => (Array.isArray(list) && list.length ? list : DEFAULT_CODES);

export const BUDGET_STATUS = { draft: 'Draft', submitted: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected', superseded: 'Superseded' };

export const budgetTotal = b => r2((b?.lines || []).reduce((s, l) => s + N(l.amount), 0));
export const lineOf = (b, code) => N((b?.lines || []).find(l => l.code === code)?.amount);

const mine = (budgets, pid) => (budgets || []).filter(b => b.projectId === pid);
/** The approved budget in force (highest approved version). */
export const approvedBudget = (budgets, pid) => mine(budgets, pid).filter(b => b.status === 'approved').sort((a, b) => b.version - a.version)[0] || null;
/** The newest version of any status. */
export const latestBudget = (budgets, pid) => mine(budgets, pid).sort((a, b) => b.version - a.version)[0] || null;
export const nextVersion = (budgets, pid) => mine(budgets, pid).reduce((m, b) => Math.max(m, N(b.version)), 0) + 1;
export const canEdit = b => !!b && ['draft', 'rejected'].includes(b.status);
/** A version can be revised only when nothing newer is already in draft / waiting. */
export const canRevise = (budgets, pid) => { const l = latestBudget(budgets, pid); return !l || ['approved', 'superseded'].includes(l.status); };

/** New draft version: copies the latest version's lines and forecast. */
export function reviseBudget(budgets, pid, codes) {
  const prev = latestBudget(budgets, pid);
  const lines = codesOf(codes).map(c => ({ code: c.code, amount: lineOf(prev, c.code), note: (prev?.lines || []).find(l => l.code === c.code)?.note || '' }));
  return { projectId: pid, version: nextVersion(budgets, pid), status: 'draft', lines, forecast: { ...(prev?.forecast || {}) }, note: '', basedOn: prev?.version || null };
}

/** Approve: the version becomes the budget in force; the old approved one is superseded. Mutates. */
export function approve(budgets, b, by, at) {
  mine(budgets, b.projectId).forEach(x => { if (x !== b && x.status === 'approved') x.status = 'superseded'; });
  b.status = 'approved'; b.approvedBy = by; b.approvedAt = at; b.rejectNote = '';
  return b;
}

/**
 * Actual cost booked to each code.
 * pnl: computeProjectPnL(pid) output (matPurchased, labour, equipment, pettyCash, overhead).
 * Sub contractor cost = certified (approved) labour bills, gross, excluding final-settlement
 * bills (they only release retention already counted). Expenses count as overheads unless
 * they carry a costCode; gang payouts are skipped (paid against bills already counted).
 */
export function actualByCode({ pid, pnl = {}, bills = [], expenses = [], entries = [], vendorBills = [], codes }) {
  const out = {}; codesOf(codes).forEach(c => { out[c.code] = 0; });
  const add = (code, v) => { const k = code in out ? code : ('OTH' in out ? 'OTH' : Object.keys(out)[0]); out[k] = r2(out[k] + N(v)); };
  const grn = N(pnl.matPurchased);
  add('MAT', grn > 0 ? grn : vendorBills.filter(v => v.siteId === pid).reduce((s, v) => s + N(v.taxableAmount ?? v.totalAmount ?? v.amount), 0));
  add('LAB', pnl.labour);
  add('SUB', bills.filter(b => b.projectId === pid && b.status === 'approved' && b.type !== 'final').reduce((s, b) => s + N(b.gross), 0));
  add('EQP', pnl.equipment);
  add('OVH', N(pnl.pettyCash) + N(pnl.overhead));
  expenses.filter(e => (e.projectId === pid || e.siteId === pid) && e.category !== 'Piece-Rate Gang Payout')
    .forEach(e => add(e.costCode || 'OVH', e.amount));
  entries.filter(e => e.projectId === pid).forEach(e => add(e.code, e.amount));
  return out;
}

/**
 * Committed (ordered but not yet received / certified).
 * Materials: open POs for the project — (ordered − received) × rate per line.
 * Sub contractors: issued / agreed work orders — WO value before tax − certified bills on it.
 */
export function committedByCode({ pid, pos = [], grns = [], wos = [], bills = [] }) {
  let mat = 0, sub = 0;
  pos.filter(p => p.projectId === pid && isOpenPo(p) && p.stage !== 'draft').forEach(p => {
    const rec = receivedByMat(p, grns);
    (p.items || []).forEach(it => { mat += Math.max(0, N(it.qty) - N(rec[it.rawMatId ?? it.matId])) * N(it.rate); });
  });
  wos.filter(w => w.projectId === pid && ['issued', 'agreed'].includes(w.status)).forEach(w => {
    const val = N(w.subtotal ?? w.total);
    const done = bills.filter(b => b.woId === w.id && b.status === 'approved' && b.type !== 'final').reduce((s, b) => s + N(b.gross), 0);
    sub += Math.max(0, val - done);
  });
  return { MAT: r2(mat), SUB: r2(sub) };
}

/**
 * Budget vs actual vs committed, cost to complete, estimate at completion.
 * ETC = forecast[code] if the user entered one, else max(0, budget − actual − committed).
 * EAC = actual + committed + ETC.  Variance = budget − EAC (negative = overrun).
 */
export function costReport({ codes, budget, actual = {}, committed = {}, forecast = {} }) {
  const rows = codesOf(codes).map(c => {
    const bud = lineOf(budget, c.code), act = N(actual[c.code]), com = N(committed[c.code]);
    const manual = forecast[c.code] !== undefined && forecast[c.code] !== null && forecast[c.code] !== '';
    const etc = manual ? N(forecast[c.code]) : Math.max(0, bud - act - com);
    const eac = r2(act + com + etc), variance = r2(bud - eac), spent = act + com;
    const status = (bud === 0 && eac > 0) ? 'unbudgeted' : eac > bud + 0.005 ? 'over' : (bud > 0 && spent >= bud * 0.9) ? 'risk' : 'ok';
    return { code: c.code, name: c.name, budget: bud, actual: r2(act), committed: r2(com), etc: r2(etc), eac, variance, manual, status, usedPct: bud > 0 ? Math.round(spent / bud * 100) : null };
  });
  const sum = k => r2(rows.reduce((s, r) => s + r[k], 0));
  const totals = { budget: sum('budget'), actual: sum('actual'), committed: sum('committed'), etc: sum('etc'), eac: sum('eac'), variance: sum('variance') };
  totals.usedPct = totals.budget > 0 ? Math.round((totals.actual + totals.committed) / totals.budget * 100) : null;
  return { rows, totals, alerts: rows.filter(r => r.status === 'over' || r.status === 'unbudgeted') };
}

/**
 * Estimate vs actual profitability.
 * contract: BOQ value; earned: value of work measured so far; billed: RA bills raised.
 */
export function profitView({ contract, budget, eac, earned, actual }) {
  const pct = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 10 : null);
  const estMargin = r2(contract - budget), fcMargin = r2(contract - eac), toDate = r2(earned - actual);
  return {
    contract: r2(contract), budget: r2(budget), eac: r2(eac), earned: r2(earned), actual: r2(actual),
    estMargin, estMarginPct: pct(estMargin, contract),
    fcMargin, fcMarginPct: pct(fcMargin, contract),
    marginToDate: toDate, marginToDatePct: pct(toDate, earned),
    erosion: r2(estMargin - fcMargin),
    progressPct: pct(earned, contract), spentPct: pct(actual, eac),
  };
}

/** Contract value from the project's BOQs (qty × rate). */
export const contractValue = p => r2((p?.boqs || []).reduce((s, b) => s + (b.items || []).reduce((t, i) => t + N(i.qty) * N(i.rate), 0), 0));
