/**
 * workerProfileCalc.js — everything linked to one worker, for the Worker Profile (pure;
 * tests/workerProfileCalc.test.js). Nothing is stored twice: attendance, wages, payments,
 * advances and deductions come from Labour; tasks from the worker's own task list, Execution
 * assignments, Daily Report plan actuals and their crew's sub contractor logs; PPE from
 * labourPPE; tools from the Tools register.
 */
import { workerPeriod, todayISO } from './labourCalc.js';
import { settledAmount } from './deductions.js';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;
const d10 = v => String(v || '').slice(0, 10);
const inR = (iso, from, to) => { const d = d10(iso); return (!from || !d || d >= from) && (!to || !d || d <= to); };
const nameIn = (S, key, id) => (S[key] || []).find(x => x.id === id)?.name || '';

export const TASK_STATUS = ['Assigned', 'In progress', 'Done'];
export const PPE_ITEMS = ['Safety Helmet', 'Safety Shoes', 'Safety Vest', 'Safety Gloves', 'Safety Harness', 'Safety Goggles', 'Ear Plugs', 'Dust Mask', 'Raincoat'];

/** First day anything was recorded for the worker (for "All time"). */
export function workerStart(S, id) {
  const w = (S.labourMaster || []).find(x => x.id === id) || {};
  const dates = [w.joinedAt,
    ...(S.attendanceLogs || []).filter(a => a.labourId === id).map(a => a.date),
    ...(S.labourPayments || []).filter(a => a.labourId === id).map(a => a.date),
    ...(S.labourAdvances || []).filter(a => a.labourId === id).map(a => a.date)].map(d10).filter(Boolean).sort();
  return dates[0] || todayISO();
}

/** Tasks for the worker, newest first: [{ date, site, location, activity, given, done, unit, status, src, id, crew }] */
export function workerTasks(S, id, { from = '', to = '' } = {}) {
  const w = (S.labourMaster || []).find(x => x.id === id) || {};
  const rows = [];
  const loc = lid => (S.planLocations || []).find(l => l.id === lid)?.name || '';
  (S.workerTasks || []).filter(t => t.labourId === id && inR(t.date, from, to)).forEach(t => rows.push({
    date: d10(t.date), site: nameIn(S, 'projects', t.projectId), location: t.location || loc(t.locationId), activity: t.activity || nameIn(S, 'planActivities', t.activityId) || 'Task',
    given: N(t.qtyGiven), done: N(t.qtyDone), unit: t.unit || '', status: t.status || 'Assigned', src: 'Assigned', id: t.id, own: true,
  }));
  (S.execAssignments || []).filter(x => x.workerId === id && inR(x.date, from, to)).forEach(x => {
    const a = (S.execActivities || []).find(y => y.id === x.activityId) || {};
    rows.push({ date: d10(x.date), site: nameIn(S, 'projects', x.projectId), location: a.location || a.zone || '', activity: a.name || 'Activity', given: null, done: null, unit: a.unit || '', status: 'Assigned', src: 'Execution', id: x.id });
  });
  (S.planActuals || []).filter(x => inR(x.date, from, to) && (x.labour || []).some(r => (r.workerIds || []).includes(id))).forEach(x => {
    const a = (S.planActivities || []).find(y => y.id === x.activityId) || {};
    rows.push({ date: d10(x.date), site: nameIn(S, 'projects', x.projectId), location: loc(x.locationId), activity: a.name || 'Activity', given: null, done: N(x.qty), unit: a.unit || '', status: 'Logged', src: 'Daily Report', id: x.id, crew: true });
  });
  if (w.contractorId) {
    const present = new Set((S.attendanceLogs || []).filter(a => a.labourId === id && (a.status === 'P' || a.status === 'H')).map(a => d10(a.date)));
    (S.workMeasurements || []).filter(m => m.gangId === w.contractorId && present.has(d10(m.date)) && inR(m.date, from, to)).forEach(m => {
      const wo = (S.workOrders || []).find(x => x.id === m.woId);
      const line = (wo?.lines || []).find(l => l.id === m.woLineId);
      rows.push({ date: d10(m.date), site: nameIn(S, 'projects', m.projectId), location: m.location || '', activity: line?.description || m.description || 'Work', given: null, done: N(m.quantity), unit: line?.unit || m.unit || '', status: m.approved ? 'Approved' : 'Logged', src: 'Sub contractor log', id: m.id, crew: true });
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** PPE issued, one row per item: [{ recId, date, item, qty, size, condition, value, status, returnedDate }] */
export function workerPPE(S, id) {
  const out = [];
  (S.labourPPE || []).filter(p => p.labourId === id).forEach(p => (p.items || []).forEach(i => out.push({
    recId: p.id, date: d10(p.date), item: i.name, qty: N(i.qty) || 1, size: i.size || '', condition: i.condition || 'New', value: N(i.value),
    status: p.returned ? (p.replaced ? 'Replaced' : 'Returned') : 'Issued', returnedDate: d10(p.returnedDate),
  })));
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** Tools: what the worker holds now, and every issue / return in the register's history. */
export function workerTools(S, id) {
  const current = [], history = [];
  (S.toolRegister || []).forEach(t => {
    if (t.status === 'in_use' && t.holder?.labourId === id) current.push({ toolId: t.id, name: t.name, code: t.code || '', site: nameIn(S, 'projects', t.projectId), since: d10(t.holder.since), value: N(t.value) });
    let open = null;
    (t.history || []).forEach(h => {
      if (h.labourId !== id) return;
      if (h.type === 'checkout') { open = { toolId: t.id, name: t.name, code: t.code || '', site: nameIn(S, 'projects', t.projectId), issued: d10(h.at), returned: '', condition: '', status: 'Issued' }; history.push(open); }
      if (h.type === 'return' && open) { open.returned = d10(h.at); open.condition = h.condition === 'damaged' ? 'Damaged' : 'Good'; open.status = 'Returned'; open = null; }
    });
  });
  history.forEach(h => { if (h.status === 'Issued' && !current.some(c => c.toolId === h.toolId)) h.status = 'Returned'; });
  return { current, history: history.sort((a, b) => b.issued.localeCompare(a.issued)) };
}

/** Money + attendance for a period (Labour's own rules, labourCalc.workerPeriod). */
export function workerMoney(S, id, { from, to, settle } = {}) {
  const w = (S.labourMaster || []).find(x => x.id === id) || { id };
  const f = from || workerStart(S, id), t = to || todayISO();
  return workerPeriod({ worker: w, logs: S.attendanceLogs || [], payments: S.labourPayments || [], advances: S.labourAdvances || [], deductions: S.labourDeductions || [], from: f, to: t, settle: settle || settledAmount });
}

/** Summary cards. */
export function workerCards(S, id, range = {}, settle) {
  const m = workerMoney(S, id, { ...range, settle });
  const tasks = workerTasks(S, id, range);
  const own = tasks.filter(t => t.own);
  const ppe = workerPPE(S, id).filter(p => p.status === 'Issued');
  return {
    days: r2(m.present + m.half / 2), present: m.present, half: m.half, otHours: m.otHours,
    tasks: tasks.length, qtyGiven: r2(own.reduce((s, t) => s + t.given, 0)), qtyDone: r2(own.reduce((s, t) => s + t.done, 0)),
    earned: m.earned, paid: m.paid, advance: m.advance, deduction: m.deduction, given: r2(m.paid + m.advance), balance: m.balance,
    ppe: ppe.reduce((s, p) => s + p.qty, 0), tools: workerTools(S, id).current.length,
  };
}

/**
 * Worker statement for a period: wages earned per month (credit) and payments, advances and
 * deductions (debit), with running balance due (credit − debit). Ends at the period's balance.
 */
export function workerStatement(S, id, { from, to, settle } = {}) {
  const f = from || workerStart(S, id), t = to || todayISO();
  const rows = [];
  let y = +f.slice(0, 4), mo = +f.slice(5, 7);
  while (true) {
    const ms = `${y}-${String(mo).padStart(2, '0')}-01`;
    if (ms > t) break;
    const me = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    const a = ms < f ? f : ms, b = me > t ? t : me;
    const m = workerMoney(S, id, { from: a, to: b, settle });
    if (m.earned) rows.push({ date: a, particulars: `Wages ${new Date(ms + 'T12:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} · ${m.present} P${m.half ? ` + ${m.half} H` : ''}${m.otHours ? ` + ${m.otHours} h OT` : ''}`, earned: m.earned, paid: 0 });
    mo++; if (mo > 12) { mo = 1; y++; }
  }
  const m = workerMoney(S, id, { from: f, to: t, settle });
  m.payments.forEach(p => rows.push({ date: d10(p.date), particulars: 'Payment' + (p.mode ? ' · ' + p.mode : '') + (p.ref ? ' · ' + p.ref : ''), earned: 0, paid: N(p.paid) }));
  m.advances.forEach(p => rows.push({ date: d10(p.date), particulars: 'Advance' + (p.reason || p.note ? ' · ' + (p.reason || p.note) : ''), earned: 0, paid: N(p.amount) }));
  m.deductions.forEach(p => rows.push({ date: d10(p.date), particulars: 'Deduction · ' + (p.deductionType || p.type || '') + (p.note ? ' · ' + p.note : ''), earned: 0, paid: N(p.amount) }));
  rows.sort((a, b) => a.date.localeCompare(b.date) || (b.earned - a.earned));
  let bal = 0;
  rows.forEach(r => { bal += r.earned - r.paid; r.balance = r2(bal); });
  return { from: f, to: t, rows, earned: m.earned, paid: r2(m.paid + m.advance + m.deduction), balance: r2(bal) };
}

/** Labour Master list filter. */
export function filterWorkers(list, { q = '', trade = '', status = '', wage = '' } = {}) {
  const s = q.trim().toLowerCase();
  return (list || []).filter(w => {
    if (trade && (w.trade || '') !== trade) return false;
    const active = !w.status || w.status === 'Active';
    if (status === 'active' && !active) return false;
    if (status === 'inactive' && active) return false;
    if (wage && (w.compType || 'DAILY_WAGE') !== wage) return false;
    return !s || [w.name, w.phone, w.labourCode, w.trade].some(v => String(v || '').toLowerCase().includes(s));
  }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

/**
 * Full history of one worker, newest first — everything given to or recorded for them:
 * joining, site, rate set / changed / approved, PPE issued / returned / replaced,
 * tools issued / returned, payments, advances and deductions.
 * [{ date, at, kind ('join'|'rate'|'ppe'|'tool'|'money'), icon, title, detail, amount, by }]
 * `amount` is money given to the worker (+) or taken back (−); null when not money.
 */
export const HISTORY_KINDS = [['all', 'All'], ['ppe', 'PPE'], ['tool', 'Tools'], ['money', 'Money'], ['rate', 'Rate']];
export function workerHistory(S, id, { kind = 'all', settle = settledAmount } = {}) {
  const w = (S.labourMaster || []).find(x => x.id === id);
  if (!w) return [];
  const ev = [];
  const add = (at, k, icon, title, detail = '', amount = null, by = '') => ev.push({ date: d10(at), at: String(at || ''), kind: k, icon, title, detail, amount, by });
  const site = nameIn(S, 'projects', w.projectId);
  if (w.joinedAt) add(w.joinedAt, 'join', '🟢', 'Joined', [w.labourCode, w.trade, site].filter(Boolean).join(' · '));
  (w.rateHistory || []).forEach(h => add(h.at, 'rate', h.action === 'approved' ? '✅' : '💲',
    h.action === 'approved' ? 'Rate approved' : h.action === 'changed' ? 'Rate changed' : 'Rate set',
    `${r2(h.rate)} / day${h.note ? ' · ' + h.note : ''}`, null, h.byName || ''));
  (S.labourPPE || []).filter(p => p.labourId === id).forEach(p => {
    const items = (p.items || []).map(i => `${i.name}${N(i.qty) > 1 ? ' × ' + N(i.qty) : ''}${i.size ? ' (' + i.size + ')' : ''}`).join(', ');
    add(p.date, 'ppe', '🦺', 'PPE issued', items, null, p.createdByName || '');
    if (p.returned) add(p.returnedDate || p.date, 'ppe', '↩️', p.replaced ? 'PPE replaced' : (p.writtenOff ? 'PPE settled' : 'PPE returned'), items);
  });
  (S.toolRegister || []).forEach(t => (t.history || []).filter(h => h.labourId === id).forEach(h => {
    const name = `${t.name || 'Tool'}${t.code ? ' · ' + t.code : ''}`;
    if (h.type === 'checkout') add(h.at, 'tool', '🔧', 'Tool issued', name + (h.note ? ' · ' + h.note : ''), null, h.byName || '');
    else if (h.type === 'return') add(h.at, 'tool', '↩️', h.condition === 'damaged' ? 'Tool returned damaged' : 'Tool returned', name + (h.note ? ' · ' + h.note : ''), null, h.byName || '');
  }));
  (S.labourPayments || []).filter(p => p.labourId === id).forEach(p => add(p.date, 'money', '💸', 'Payment', [p.mode, p.ref].filter(Boolean).join(' · '), r2(settle(p)), p.createdByName || ''));
  (S.labourAdvances || []).filter(p => p.labourId === id).forEach(p => add(p.date, 'money', '🤝', 'Advance', p.reason || p.note || '', r2(p.amount), p.createdByName || ''));
  (S.labourDeductions || []).filter(p => p.labourId === id).forEach(p => add(p.date, 'money', '➖', 'Deduction', [p.deductionType || p.type, p.note].filter(Boolean).join(' · '), -r2(p.amount), p.createdByName || ''));
  return ev.filter(e => kind === 'all' || e.kind === kind || (kind === 'rate' && e.kind === 'join'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
}
