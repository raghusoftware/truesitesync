/**
 * costControl.js — Project → 💰 Budget & Cost.
 *
 *   Cost report  budget vs actual vs committed per cost code, cost to complete (auto or your
 *                forecast), estimate at completion, variance, overrun alerts, PDF / Excel.
 *   Budget       versions: Draft → Submitted → Approved / Rejected. Revising makes the next
 *                version, which needs approval again. History of every version.
 *   Profit       estimate vs actual: contract value, budgeted margin, forecast margin, margin
 *                eroded, earned value vs cost to date.
 *   Cost codes   the company's cost codes (defaults: Materials, Own labour, Sub contractors…).
 *   Book a cost  manual cost entries for costs no other module records (e.g. staff allocation).
 *
 * Actual cost reuses computeProjectPnL (microPlanning.js) plus certified sub contractor bills.
 * Data (synced): costCodes, projectBudgets, costEntries. Rules: costCtrlCalc.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';
import {
  DEFAULT_CODES, codesOf, BUDGET_STATUS, budgetTotal, lineOf, approvedBudget, latestBudget, canEdit, canRevise, reviseBudget, approve,
  actualByCode, committedByCode, costReport, profitView, contractValue,
} from './costCtrlCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => Math.round(N(x)).toLocaleString('en-IN');
const canApprove = () => { try { return isCurrentUserAdmin() || hasAccess('budgetApproveAction'); } catch { return false; } };
const codes = () => codesOf(state.costCodes);
const budgets = () => arr('projectBudgets').filter(b => !b.deleted);
const touch = x => { x.updatedAt = new Date().toISOString(); };
const save = () => { saveAllData(); setTimeout(() => window.renderCostControl?.(), 0); };
const modal = (title, html, label, fn) => { window._ccOk = fn; openFormModal(title, html, { grid: 1, width: 560, saveLabel: label, onSave: fn ? 'window._ccOk()' : '' }); };
const STATUS_TXT = { ok: 'On budget', risk: '90%+ used', over: 'Over budget', unbudgeted: 'No budget' };
const STATUS_CLS = { ok: 'ok', risk: '', over: 'bad', unbudgeted: 'bad' };

let _tab = 'report';

/** Everything the screens need for the current project. */
export function costData(p = pid()) {
  const project = (state.projects || []).find(x => x.id === p) || {};
  let pnl = {};
  try { pnl = window.computeProjectPnL?.(p) || {}; } catch (e) { console.warn('P&L', e); }
  // Monthly-salaried staff aren't in the attendance wage cost (no day rate) — their approved payroll goes to Staff & admin.
  const monthly = new Set((state.labourMaster || []).filter(w => w.compType === 'MONTHLY' && !(parseFloat(w.dayRate) > 0)).map(w => w.id));
  const staffRows = (state.labourSalaries || []).filter(x => !x.deleted && x.projectId === p && monthly.has(x.labourId))
    .map(x => ({ projectId: p, code: 'STF', amount: Number(x.grossWage ?? x.amount) || 0 }));
  const actual = actualByCode({ pid: p, pnl, bills: state.labourBills || [], expenses: state.expenses || [], entries: [...(state.costEntries || []).filter(e => !e.deleted), ...staffRows], vendorBills: state.vendorMaterials || [], codes: state.costCodes });
  const committed = committedByCode({ pid: p, pos: state.purchaseOrders || [], grns: state.grnRecords || [], wos: state.workOrders || [], bills: state.labourBills || [] });
  const approved = approvedBudget(budgets(), p), latest = latestBudget(budgets(), p);
  const report = costReport({ codes: state.costCodes, budget: approved, actual, committed, forecast: approved?.forecast || {} });
  const profit = profitView({ contract: contractValue(project), budget: budgetTotal(approved), eac: report.totals.eac, earned: N(pnl.earned), actual: report.totals.actual });
  return { project, pnl, actual, committed, approved, latest, report, profit };
}
window.costData = costData;

export function renderCostControl() {
  const root = document.getElementById('ccRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  const d = costData(), t = d.report.totals;
  const waiting = budgets().filter(b => b.projectId === pid() && b.status === 'submitted').length;
  const tab = (k, l, n) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._ccTab('${k}')">${l}${n ? ` <span class="sp-chip warn">${n}</span>` : ''}</button>`;
  const kpi = (l, val, sub, cls = '') => `<div class="cc-kpi ${cls}"><small>${l}</small><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  root.innerHTML = `<div class="sp cc">
    <header class="sp-head"><div><h2>Budget &amp; Cost</h2><small>${esc(d.project.name || '')} · ${d.approved ? `budget v${d.approved.version} approved ${nice(d.approved.approvedAt)}` : 'no approved budget yet'}</small></div>
      <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._ccPdf()">📄 PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._ccXlsx()">📊 Excel</button></div></header>
    <div class="cc-kpis">
      ${kpi('Approved budget', money(t.budget), d.approved ? 'v' + d.approved.version : 'not set')}
      ${kpi('Actual cost', money(t.actual), t.budget ? Math.round(t.actual / t.budget * 100) + '% of budget' : '')}
      ${kpi('Committed', money(t.committed), 'open POs & work orders')}
      ${kpi('Cost to complete', money(t.etc), '')}
      ${kpi('Forecast at completion', money(t.eac), '', t.eac > t.budget && t.budget ? 'bad' : '')}
      ${kpi('Variance', money(t.variance), t.variance < 0 ? 'overrun' : 'saving', t.variance < 0 ? 'bad' : 'ok')}
    </div>
    ${d.report.alerts.length && d.approved ? `<div class="sp-warn">⚠ ${d.report.alerts.map(a => `<b>${esc(a.name)}</b> ${a.status === 'unbudgeted' ? 'has cost but no budget' : `forecast ${money(a.eac)} vs budget ${money(a.budget)}`}`).join(' · ')}</div>` : ''}
    <div class="sp-tabs cc-tabs" role="tablist">${tab('report', 'Cost report')}${tab('budget', 'Budget', waiting)}${tab('profit', 'Profit')}${tab('codes', 'Cost codes')}</div>
    <div id="ccBody">${_tab === 'budget' ? budgetTab(d) : _tab === 'profit' ? profitTab(d) : _tab === 'codes' ? codesTab() : reportTab(d)}</div>
  </div>`;
}
window.renderCostControl = renderCostControl;
window._ccTab = k => { _tab = k; renderCostControl(); };

/* ── Cost report ─────────────────────────────────────────────────────────────── */
function reportTab(d) {
  const { rows, totals } = d.report;
  if (!d.approved && !totals.actual && !totals.committed) {
    return `<div class="sp-empty"><b>No budget yet</b><span>Set the project budget by cost code, get it approved, and this report tracks actual and committed cost against it.</span><button type="button" class="sp-btn" onclick="window._ccTab('budget')">Set budget</button></div>`;
  }
  const bar = r => {
    const max = Math.max(r.budget, r.eac, 1), w = v => Math.min(100, Math.round(v / max * 100));
    return `<div class="cc-bar" title="Actual ${money(r.actual)} · committed ${money(r.committed)} · to complete ${money(r.etc)}"><i class="a" style="width:${w(r.actual)}%"></i><i class="c" style="width:${w(r.committed)}%"></i><i class="e" style="width:${w(r.etc)}%"></i>${r.budget ? `<em style="left:${w(r.budget)}%"></em>` : ''}</div>`;
  };
  const entries = (state.costEntries || []).filter(e => e.projectId === pid() && !e.deleted).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const name = c => codes().find(x => x.code === c)?.name || c;
  return `${!d.approved ? `<p class="sp-note">No approved budget yet — budget columns show 0. <button type="button" class="prw-link" onclick="window._ccTab('budget')">Set budget</button></p>` : ''}
    <div class="cc-legend"><span><i class="a"></i>Actual</span><span><i class="c"></i>Committed</span><span><i class="e"></i>To complete</span><span><em></em>Budget</span></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Cost code</th><th>Budget</th><th>Actual</th><th>Committed</th><th>To complete</th><th>Forecast (EAC)</th><th>Variance</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr class="${r.status}"><td data-l="Cost code"><b>${esc(r.name)}</b><small>${esc(r.code)}</small>${bar(r)}</td>
      <td data-l="Budget">${money(r.budget)}</td><td data-l="Actual">${money(r.actual)}</td><td data-l="Committed">${money(r.committed)}</td>
      <td data-l="To complete">${money(r.etc)}${r.manual ? ' <small>(forecast)</small>' : ''}</td><td data-l="Forecast (EAC)"><b>${money(r.eac)}</b></td>
      <td data-l="Variance" class="${r.variance < 0 ? 'neg' : ''}">${money(r.variance)}</td>
      <td><span class="sp-badge ${STATUS_CLS[r.status]}">${STATUS_TXT[r.status]}</span>${d.approved ? ` <button type="button" class="prw-link" onclick="window._ccForecast('${esc(r.code)}')">Forecast</button>` : ''}</td></tr>`).join('')}
    </tbody><tfoot><tr><td><b>Total</b></td><td data-l="Budget">${money(totals.budget)}</td><td data-l="Actual">${money(totals.actual)}</td><td data-l="Committed">${money(totals.committed)}</td><td data-l="To complete">${money(totals.etc)}</td><td data-l="Forecast (EAC)"><b>${money(totals.eac)}</b></td><td data-l="Variance" class="${totals.variance < 0 ? 'neg' : ''}"><b>${money(totals.variance)}</b></td><td></td></tr></tfoot></table></div>
    <p class="sp-note">Actual: materials received (goods receipts), own labour from attendance, certified sub contractor bills, equipment logs, petty cash and expenses, plus costs booked here. Committed: open purchase orders not yet received and work orders not yet billed. To complete = budget − actual − committed unless you enter a forecast.</p>
    <div class="sp-card"><div class="sp-card-t"><b>Costs booked here</b><button type="button" class="sp-btn sm" onclick="window._ccEntry()">＋ Book a cost</button></div>
      ${entries.length ? entries.map(e => `<div class="cc-entry"><div><b>${money(e.amount)}</b> · ${esc(name(e.code))}<small>${nice(e.date)}${e.note ? ' · ' + esc(e.note) : ''}${e.by ? ' · ' + esc(e.by) : ''}</small></div><button type="button" class="prw-btn sm ghost" onclick="window._ccEntry('${e.id}')">Edit</button></div>`).join('') : '<p class="sp-note">For costs no other screen records — e.g. share of office staff, insurance, site setup.</p>'}</div>`;
}

window._ccForecast = code => {
  const d = costData(), b = d.approved; if (!b) return;
  const r = d.report.rows.find(x => x.code === code); if (!r) return;
  const has = b.forecast && b.forecast[code] !== undefined && b.forecast[code] !== '';
  modal(`Cost to complete · ${r.name}`, `<div class="sp-form">
    <p class="sp-note">Budget ${money(r.budget)} · actual ${money(r.actual)} · committed ${money(r.committed)}. Automatic cost to complete: ${money(Math.max(0, r.budget - r.actual - r.committed))}.</p>
    <label class="sp-f"><span>Your forecast of cost still to spend (${cur()})</span><input id="ccFc" type="number" inputmode="decimal" min="0" step="any" value="${has ? esc(b.forecast[code]) : ''}" placeholder="Leave blank for automatic"></label></div>`,
  'Save forecast', () => {
    const raw = document.getElementById('ccFc').value.trim();
    b.forecast = b.forecast || {};
    if (raw === '') delete b.forecast[code]; else { if (N(raw) < 0) return showToast('Forecast can’t be negative', 'error'); b.forecast[code] = N(raw); }
    b.forecastBy = who(); b.forecastAt = new Date().toISOString(); touch(b);
    closeFormModal(); save(); showToast('Forecast saved', 'success');
  });
};

window._ccEntry = id => {
  const e = id ? arr('costEntries').find(x => x.id === id) : null;
  modal(e ? 'Edit cost' : 'Book a cost', `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Cost code</span><select id="ccEnCode">${codes().map(c => `<option value="${esc(c.code)}" ${e?.code === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label class="sp-f"><span>Date</span><input id="ccEnDate" type="date" value="${esc(e?.date || today())}"></label></div>
    <label class="sp-f"><span>Amount (${cur()})</span><input id="ccEnAmt" type="number" inputmode="decimal" min="0" step="any" value="${e ? esc(e.amount) : ''}"></label>
    <label class="sp-f"><span>What is it for</span><input id="ccEnNote" type="text" maxlength="120" value="${esc(e?.note || '')}" placeholder="e.g. Site office staff — Dec share"></label>
    ${e ? `<button type="button" class="prw-link" style="color:#b91c1c" onclick="window._ccEntryDel('${e.id}')">Delete this cost</button>` : ''}</div>`,
  e ? 'Save' : 'Book cost', () => {
    const amount = N(document.getElementById('ccEnAmt').value);
    if (amount <= 0) return showToast('Enter the amount', 'error');
    const f = { code: document.getElementById('ccEnCode').value, date: document.getElementById('ccEnDate').value || today(), amount, note: document.getElementById('ccEnNote').value.trim() };
    if (e) { Object.assign(e, f); touch(e); }
    else arr('costEntries').push(window.stampCreate ? window.stampCreate({ id: uid('ce'), projectId: pid(), by: who(), ...f }) : { id: uid('ce'), projectId: pid(), by: who(), createdAt: new Date().toISOString(), ...f });
    closeFormModal(); save(); showToast('Cost booked', 'success');
  });
};
window._ccEntryDel = id => {
  const e = arr('costEntries').find(x => x.id === id); if (!e) return;
  if (!confirm('Delete this cost?')) return;
  e.deleted = true; touch(e); closeFormModal(); save();
};

/* ── Budget ──────────────────────────────────────────────────────────────────── */
function budgetTab(d) {
  const L = d.latest, mineAll = budgets().filter(b => b.projectId === pid()).sort((a, b) => b.version - a.version);
  const contract = d.profit.contract;
  if (!L) {
    return `<div class="sp-empty"><b>No budget yet</b><span>${contract ? `Contract value from the BOQ: <b>${money(contract)}</b>. ` : ''}Split the cost you expect by cost code, then send it for approval.</span><button type="button" class="sp-btn" onclick="window._ccNew()">＋ Create budget</button></div>`;
  }
  const editable = canEdit(L);
  const actual = d.actual;
  const lines = codes().map(c => {
    const l = (L.lines || []).find(x => x.code === c.code) || { code: c.code, amount: 0, note: '' };
    return `<div class="cc-bline"><div><b>${esc(c.name)}</b><small>${esc(c.code)} · actual so far ${money(actual[c.code])}</small></div>
      ${editable ? `<input type="number" inputmode="decimal" min="0" step="any" data-cc-amt="${esc(c.code)}" value="${N(l.amount) || ''}" placeholder="0" oninput="window._ccSum()" aria-label="Budget for ${esc(c.name)}">
        <input type="text" maxlength="80" data-cc-note="${esc(c.code)}" value="${esc(l.note || '')}" placeholder="Note (optional)" aria-label="Note for ${esc(c.name)}">`
      : `<span class="cc-bamt">${money(l.amount)}</span>${l.note ? `<small class="cc-bnote">${esc(l.note)}</small>` : ''}`}</div>`;
  }).join('');
  const total = budgetTotal(L);
  const margin = contract ? `Contract ${money(contract)} · margin <b id="ccMargin">${money(contract - total)} (${Math.round((contract - total) / contract * 1000) / 10}%)</b>` : 'No BOQ contract value on this project';
  const actions = [];
  if (editable) actions.push(`<button type="button" class="sp-btn ghost" onclick="window._ccSaveDraft()">Save draft</button>`, `<button type="button" class="sp-btn" onclick="window._ccSubmit()">Send for approval</button>`);
  if (L.status === 'submitted' && canApprove()) actions.push(`<button type="button" class="sp-btn" onclick="window._ccApprove('${L.id}')">✓ Approve v${L.version}</button>`, `<button type="button" class="sp-btn ghost" onclick="window._ccReject('${L.id}')">Reject</button>`);
  if (L.status === 'submitted' && !canApprove()) actions.push(`<span class="sp-note">Waiting for the owner, an admin or someone with “Approve Project Budgets”.</span>`);
  if (L.status === 'submitted') actions.push(`<button type="button" class="sp-btn ghost" onclick="window._ccRecall('${L.id}')">Take back to draft</button>`);
  if (canRevise(budgets(), pid())) actions.push(`<button type="button" class="sp-btn ghost" onclick="window._ccNew()">✎ Revise budget (v${L.version + 1})</button>`);
  const STB = { draft: '', submitted: 'warn', approved: 'ok', rejected: 'bad', superseded: 'done' };
  return `<div class="sp-card"><div class="sp-card-t"><b>Budget v${L.version}</b><span class="sp-badge ${STB[L.status] || ''}">${BUDGET_STATUS[L.status]}</span></div>
      <small class="cc-meta">${L.basedOn ? `Revised from v${L.basedOn}. ` : ''}${L.submittedBy ? `Sent by ${esc(L.submittedBy)} ${nice(L.submittedAt)}. ` : ''}${L.approvedBy ? `Approved by ${esc(L.approvedBy)} ${nice(L.approvedAt)}. ` : ''}${L.status === 'rejected' && L.rejectNote ? `<b>Rejected:</b> ${esc(L.rejectNote)}` : ''}</small>
      <div class="cc-blines">${lines}</div>
      <div class="cc-btotal"><span>Total budget</span><b id="ccTotal">${money(total)}</b></div><p class="sp-note">${margin}</p>
      ${editable ? `<label class="sp-f"><span>Reason / note for the approver</span><input id="ccBNote" type="text" maxlength="160" value="${esc(L.note || '')}" placeholder="${L.version > 1 ? 'Why the budget changed' : 'Basis of the budget'}"></label>` : (L.note ? `<p class="sp-note"><b>Note:</b> ${esc(L.note)}</p>` : '')}
      <div class="pr-actions">${actions.join('')}</div></div>
    ${mineAll.length > 1 ? `<div class="sp-card"><div class="sp-card-t"><b>Budget history</b></div>${mineAll.map(b => `<div class="cc-entry"><div><b>v${b.version}</b> · ${money(budgetTotal(b))}<small>${BUDGET_STATUS[b.status]}${b.approvedBy ? ' · ' + esc(b.approvedBy) + ' ' + nice(b.approvedAt) : ''}${b.note ? ' · ' + esc(b.note) : ''}</small></div>${b.version > 1 ? `<small>${(() => { const prev = mineAll.find(x => x.version === b.version - 1); const dd = budgetTotal(b) - budgetTotal(prev); return prev ? (dd >= 0 ? '+' : '') + money(dd) : ''; })()}</small>` : ''}</div>`).join('')}</div>` : ''}`;
}

const _readLines = () => codes().map(c => ({ code: c.code, amount: N(document.querySelector(`[data-cc-amt="${CSS.escape(c.code)}"]`)?.value), note: document.querySelector(`[data-cc-note="${CSS.escape(c.code)}"]`)?.value?.trim() || '' }));
window._ccSum = () => {
  const total = _readLines().reduce((s, l) => s + l.amount, 0), contract = contractValue(proj());
  const t = document.getElementById('ccTotal'); if (t) t.textContent = money(total);
  const m = document.getElementById('ccMargin'); if (m && contract) m.textContent = `${money(contract - total)} (${Math.round((contract - total) / contract * 1000) / 10}%)`;
};
window._ccNew = () => {
  if (!canRevise(budgets(), pid())) return showToast('Finish the version in progress first', 'warning');
  const b = reviseBudget(budgets(), pid(), state.costCodes);
  arr('projectBudgets').push(window.stampCreate ? window.stampCreate({ id: uid('bud'), createdBy: who(), ...b }) : { id: uid('bud'), createdBy: who(), createdAt: new Date().toISOString(), ...b });
  _tab = 'budget'; save();
};
function _storeDraft() {
  const L = latestBudget(budgets(), pid()); if (!L || !canEdit(L)) return null;
  L.lines = _readLines(); L.note = document.getElementById('ccBNote')?.value?.trim() || ''; touch(L);
  return L;
}
window._ccSaveDraft = () => { if (_storeDraft()) { save(); showToast('Draft saved', 'success'); } };
window._ccSubmit = () => {
  const L = _storeDraft(); if (!L) return;
  if (budgetTotal(L) <= 0) return showToast('Enter at least one budget amount', 'error');
  if (L.version > 1 && !L.note) return showToast('Say why the budget changed', 'error');
  if (canApprove()) { approve(budgets(), L, who(), new Date().toISOString()); L.submittedBy = who(); L.submittedAt = L.approvedAt; save(); showToast(`Budget v${L.version} approved`, 'success'); return; }
  L.status = 'submitted'; L.submittedBy = who(); L.submittedAt = new Date().toISOString();
  try { window.notifyOwners?.({ type: 'approval', title: `Budget v${L.version} for approval`, body: `${proj().name || ''} · ${money(budgetTotal(L))}`, data: { view: 'costCtrlView' } }); } catch {}
  save(); showToast('Sent for approval', 'success');
};
window._ccApprove = id => {
  const b = arr('projectBudgets').find(x => x.id === id); if (!b || !canApprove()) return;
  approve(budgets(), b, who(), new Date().toISOString()); touch(b); save(); showToast(`Budget v${b.version} approved`, 'success');
};
window._ccReject = id => {
  const b = arr('projectBudgets').find(x => x.id === id); if (!b || !canApprove()) return;
  modal(`Reject budget v${b.version}`, `<label class="sp-f"><span>Reason (the sender sees this)</span><input id="ccRej" type="text" maxlength="160"></label>`, 'Reject', () => {
    const note = document.getElementById('ccRej').value.trim(); if (!note) return showToast('Give a reason', 'error');
    b.status = 'rejected'; b.rejectNote = note; b.rejectedBy = who(); b.rejectedAt = new Date().toISOString(); touch(b);
    closeFormModal(); save();
  });
};
window._ccRecall = id => { const b = arr('projectBudgets').find(x => x.id === id); if (!b) return; b.status = 'draft'; touch(b); save(); };

/* ── Profit (estimate vs actual) ──────────────────────────────────────────────── */
function profitTab(d) {
  const p = d.profit;
  const pct = v => v == null ? '—' : v + '%';
  const row = (l, val, sub, cls = '') => `<div class="cc-prow ${cls}"><span>${l}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  if (!p.contract && !p.budget) return `<div class="sp-empty"><b>Nothing to compare yet</b><span>Add the BOQ (contract value) and an approved budget to see estimated vs forecast profit.</span></div>`;
  return `<div class="cc-profit">
    <div class="sp-card"><div class="sp-card-t"><b>At tender / budget</b></div>
      ${row('Contract value (BOQ)', money(p.contract))}${row('Approved budget cost', money(p.budget))}
      ${row('Estimated margin', money(p.estMargin), pct(p.estMarginPct), p.estMargin < 0 ? 'neg' : 'pos')}</div>
    <div class="sp-card"><div class="sp-card-t"><b>Forecast at completion</b></div>
      ${row('Forecast cost (EAC)', money(p.eac))}
      ${row('Forecast margin', money(p.fcMargin), pct(p.fcMarginPct), p.fcMargin < 0 ? 'neg' : 'pos')}
      ${row('Margin eroded', money(p.erosion), p.erosion > 0 ? 'less than budgeted' : p.erosion < 0 ? 'better than budgeted' : '', p.erosion > 0 ? 'neg' : '')}</div>
    <div class="sp-card"><div class="sp-card-t"><b>To date</b></div>
      ${row('Work done (measured value)', money(p.earned), pct(p.progressPct) + ' of contract')}
      ${row('Cost to date', money(p.actual), pct(p.spentPct) + ' of forecast cost')}
      ${row('Margin on work done', money(p.marginToDate), pct(p.marginToDatePct), p.marginToDate < 0 ? 'neg' : 'pos')}</div>
    <p class="sp-note">Work done is the value of measured quantities at BOQ rates. If cost to date is running ahead of work done, the job is consuming margin faster than it earns it.</p></div>`;
}

/* ── Cost codes ──────────────────────────────────────────────────────────────── */
function codesTab() {
  const list = codes(), used = new Set();
  budgets().forEach(b => (b.lines || []).forEach(l => { if (N(l.amount)) used.add(l.code); }));
  (state.costEntries || []).forEach(e => { if (!e.deleted) used.add(e.code); });
  return `<div class="sp-card"><div class="sp-card-t"><b>Cost codes</b><button type="button" class="sp-btn sm" onclick="window._ccCode()">＋ Add code</button></div>
    <p class="sp-note">Used across all projects for budgets and costs. Expenses can also carry a cost code; untagged expenses count as site overheads.</p>
    ${list.map((c, i) => `<div class="cc-entry"><div><b>${esc(c.name)}</b><small>${esc(c.code)}${DEFAULT_CODES.some(x => x.code === c.code) ? ' · built in' : ''}${used.has(c.code) ? ' · in use' : ''}</small></div>
      <div><button type="button" class="prw-btn sm ghost" onclick="window._ccCode(${i})">Rename</button>${!used.has(c.code) && !['MAT', 'LAB', 'SUB', 'EQP', 'OVH'].includes(c.code) ? `<button type="button" class="prw-btn sm ghost danger" onclick="window._ccCodeDel(${i})">Delete</button>` : ''}</div></div>`).join('')}</div>`;
}
const _ensureCodes = () => { if (!Array.isArray(state.costCodes) || !state.costCodes.length) state.costCodes = DEFAULT_CODES.map(c => ({ ...c })); return state.costCodes; };
window._ccCode = i => {
  const list = codes(), c = i === undefined ? null : list[i];
  modal(c ? 'Rename cost code' : 'Add cost code', `<div class="sp-form"><div class="sp-2">
    <label class="sp-f"><span>Code</span><input id="ccCdCode" type="text" maxlength="8" value="${esc(c?.code || '')}" ${c ? 'disabled' : ''} placeholder="e.g. PRL" style="text-transform:uppercase"></label>
    <label class="sp-f"><span>Name</span><input id="ccCdName" type="text" maxlength="40" value="${esc(c?.name || '')}" placeholder="e.g. Preliminaries"></label></div></div>`,
  'Save', () => {
    const name = document.getElementById('ccCdName').value.trim(); if (!name) return showToast('Enter a name', 'error');
    const L = _ensureCodes();
    if (c) L[i].name = name;
    else {
      const code = document.getElementById('ccCdCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!code) return showToast('Enter a short code', 'error');
      if (L.some(x => x.code === code)) return showToast('That code already exists', 'error');
      L.push({ code, name });
    }
    closeFormModal(); save();
  });
};
window._ccCodeDel = i => { const L = _ensureCodes(); if (!L[i] || !confirm(`Delete cost code ${L[i].name}?`)) return; L.splice(i, 1); save(); };

/* ── Exports ─────────────────────────────────────────────────────────────────── */
const _file = ext => `Cost-report-${(proj().name || 'project').replace(/[^\w-]+/g, '-')}-${today()}.${ext}`;
window._ccPdf = () => {
  try {
    const d = costData(), { rows, totals } = d.report, p = d.profit;
    const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    let y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Project Cost Report', 14, y + 4);
    doc.setFontSize(9); doc.setFont(undefined, 'normal');
    doc.text(`${d.project.name || ''} · ${d.approved ? `Budget v${d.approved.version} approved by ${d.approved.approvedBy || '—'} on ${nice(d.approved.approvedAt)}` : 'No approved budget'} · as of ${nice(today())}`, 14, y + 10);
    const R = v => plain(v);
    doc.autoTable({ startY: y + 14, theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [30, 41, 59] },
      head: [['Code', 'Cost code', 'Budget', 'Actual', 'Committed', 'To complete', 'Forecast (EAC)', 'Variance', 'Status']],
      body: rows.map(r => [r.code, r.name, R(r.budget), R(r.actual), R(r.committed), R(r.etc) + (r.manual ? ' *' : ''), R(r.eac), R(r.variance), STATUS_TXT[r.status]]),
      foot: [['', 'Total', R(totals.budget), R(totals.actual), R(totals.committed), R(totals.etc), R(totals.eac), R(totals.variance), '']],
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
      didParseCell: h => { if (h.section === 'body' && h.column.index === 7 && N(String(h.cell.raw).replace(/,/g, '')) < 0) h.cell.styles.textColor = [185, 28, 28]; } });
    let y2 = doc.lastAutoTable.finalY + 6;
    doc.autoTable({ startY: y2, theme: 'plain', styles: { fontSize: 9 }, tableWidth: 140, columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
      body: [['Contract value (BOQ)', R(p.contract)], ['Estimated margin (contract - budget)', `${R(p.estMargin)}  (${p.estMarginPct ?? '—'}%)`], ['Forecast margin (contract - EAC)', `${R(p.fcMargin)}  (${p.fcMarginPct ?? '—'}%)`], ['Work done to date', R(p.earned)], ['Margin on work done', `${R(p.marginToDate)}  (${p.marginToDatePct ?? '—'}%)`]] });
    doc.setFontSize(7.5); doc.text('Amounts in ' + cur().replace('₹', 'Rs') + '. * forecast entered by user. Committed = open purchase orders not received + work orders not billed.', 14, doc.lastAutoTable.finalY + 5);
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.text(`Page ${i} of ${pages}`, doc.internal.pageSize.getWidth() - 30, doc.internal.pageSize.getHeight() - 6); }
    mobileSavePDF(doc, _file('pdf'));
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};
window._ccXlsx = () => {
  try {
    if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
    const d = costData(), { rows, totals } = d.report, p = d.profit;
    const aoa = [['Project Cost Report'], ['Project', d.project.name || ''], ['Budget', d.approved ? `v${d.approved.version} approved ${d.approved.approvedAt?.slice(0, 10) || ''}` : 'Not approved'], ['As of', today()], [],
      ['Code', 'Cost code', 'Budget', 'Actual', 'Committed', 'To complete', 'Forecast (EAC)', 'Variance', 'Status'],
      ...rows.map(r => [r.code, r.name, r.budget, r.actual, r.committed, r.etc, r.eac, r.variance, STATUS_TXT[r.status]]),
      ['', 'Total', totals.budget, totals.actual, totals.committed, totals.etc, totals.eac, totals.variance, ''], [],
      ['Contract value', p.contract], ['Estimated margin', p.estMargin], ['Forecast margin', p.fcMargin], ['Work done to date', p.earned], ['Margin on work done', p.marginToDate]];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [8, 22, 14, 14, 14, 14, 16, 14, 14].map(w => ({ wch: w }));
    const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'Cost report');
    mobileSaveXLSX(wb, _file('xlsx'));
  } catch (e) { console.error(e); showToast('Excel error: ' + e.message, 'error'); }
};
