/**
 * payroll.js — Business → People → 💼 Payroll & HR (site workers).
 *
 *   Payroll    monthly run per project (or all): pay days, OT, night allowance, PF / ESI / PT,
 *              other deductions, advance recovery, net pay. Draft → sent → approved → paid.
 *              Approving posts each worker's salary to their ledger and locks that month's
 *              attendance; paying books one labour payment per worker from the chosen account.
 *   Payslips   one PDF per worker per approved month, or all in one file.
 *   Leave      apply / approve casual, sick, earned and unpaid leave; balances for the year.
 *   Workers    HR details: wage type (daily / monthly / piece), monthly salary, skill level,
 *              shift, PF / ESI, UAN, ESIC no., bank, gender, date of birth, father's name.
 *   Registers  Workmen (XIII), Muster roll (XVI), Wages (XVII), Deductions (XX), Advances (XXII),
 *              Overtime (XXIII), PF and ESIC contribution sheets — PDF and Excel.
 *   Output     worker-wise productivity and labour by task, from logged task actuals.
 *   Settings   PF / ESI / PT rules, OT, minimum wages by skill, leave entitlement, shifts.
 *
 * Data (synced): payrollRuns, labourLeaves, hrSettings; posts to labourSalaries / labourPayments.
 * Rules: payrollCalc.js (pure, tested).
 */
import { state, saveAllData, keepOnly } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';
import { amountToWordsINR } from './format.js';
import * as PC from './payrollCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const thisMonth = () => today().slice(0, 7);
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const me = () => { try { return getCurrentUser() || {}; } catch { return {}; } };
const who = () => { const u = me(); return u.name || u.username || u.email || 'User'; };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const num = x => { const n = Math.round(N(x) * 100) / 100; return n ? String(n) : '0'; };
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const chk = id => !!document.getElementById(id)?.checked;
const canApprove = () => { try { return isCurrentUserAdmin() || hasAccess('payrollApproveAction'); } catch { return false; } };
const save = () => { saveAllData(); setTimeout(() => window.renderPayroll?.(), 0); };
const modal = (title, html, label, fn, width = 560) => { window._pyOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._pyOk()' : '' }); };
const hr = () => PC.hrOf(state.hrSettings || {});
const projName = id => id ? ((state.projects || []).find(p => p.id === id)?.name || 'Project') : 'All projects';
const worker = id => (state.labourMaster || []).find(w => w.id === id) || {};
const pdfDoc = (o = 'landscape') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const foot = doc => { const n = doc.internal.getNumberOfPages(); for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(120); doc.text(`Page ${i} of ${n}`, doc.internal.pageSize.getWidth() - 30, doc.internal.pageSize.getHeight() - 6); doc.setTextColor(0); } };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};
const STATUS = { draft: ['Draft', ''], submitted: ['Waiting approval', 'warn'], approved: ['Approved', 'ok'], paid: ['Paid', 'done'] };
const badge = s => `<span class="sp-badge ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || esc(s)}</span>`;

let _tab = 'run', _openRun = '', _proj = '', _month = thisMonth(), _year = String(new Date().getFullYear());

const runs = () => arr('payrollRuns').filter(r => !r.deleted);
const finalRuns = () => runs().filter(PC.isFinal);

/* ── Attendance lock (called from Labour attendance before a change) ─────── */
window._payLocked = (labourId, date) => { const r = PC.lockedBy(runs(), labourId, date); return r ? `${PC.monthLabel(r.month)} payroll is approved — attendance is locked. Reopen the payroll to change it.` : ''; };

export function renderPayroll() {
  const root = document.getElementById('pyRoot'); if (!root) return;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._pyTab('${k}')">${l}</button>`;
  const pend = arr('labourLeaves').filter(l => l.status === 'Pending' && !l.deleted).length;
  root.innerHTML = `<div class="sp py">
    <header class="sp-head"><div><h2>Payroll &amp; HR</h2><small>Salary, payslips, leave and registers for site workers</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('run', 'Payroll')}${tab('slips', 'Payslips')}${tab('leave', 'Leave' + (pend ? ` (${pend})` : ''))}${tab('workers', 'Workers')}${tab('reg', 'Registers')}${tab('out', 'Output')}${tab('set', 'Settings')}</div>
    <div id="pyBody">${({ run: runTab, slips: slipsTab, leave: leaveTab, workers: workersTab, reg: regTab, out: outTab, set: setTab }[_tab] || runTab)()}</div></div>`;
}
window.renderPayroll = renderPayroll;
window._pyTab = k => { _tab = k; _openRun = ''; renderPayroll(); };
window._pyBack = () => { if (_openRun) { _openRun = ''; renderPayroll(); return true; } return false; };

const projSelect = (id, val, all = true) => `<select id="${id}">${all ? `<option value="">All projects</option>` : ''}${(state.projects || []).filter(p => !p.deleted && !p.archived).map(p => `<option value="${p.id}"${p.id === val ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;

/* ── Payroll runs ─────────────────────────────────────────────────────────── */
function runTab() {
  if (_openRun) return runDetail(runs().find(r => r.id === _openRun));
  const list = runs().sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._pyNewRun()">+ New payroll run</button></div>
    ${list.length ? list.map(r => { const t = PC.totals(r.lines); return `<button type="button" class="sp-card py-run" onclick="window._pyOpen('${r.id}')">
      <div class="sp-card-t"><b>${PC.monthLabel(r.month)}</b>${badge(r.status)}</div>
      <small>${esc(projName(r.projectId))} · ${t.count} worker${t.count === 1 ? '' : 's'}</small>
      <div class="py-run-n"><span>Gross <b>${money(t.gross)}</b></span><span>Net pay <b>${money(t.net)}</b></span></div></button>`; }).join('')
    : `<div class="sp-empty"><b>No payroll runs yet</b><p>Start one for a month. It reads attendance, overtime, leave, advances and deductions for every daily and monthly worker.</p></div>`}
    <p class="sp-note">Piece-rate workers are paid through labour bills, so they aren't in payroll.</p>`;
}
window._pyOpen = id => { _openRun = id; renderPayroll(); };
window._pyNewRun = () => {
  modal('New payroll run', `<div class="sp-form"><label class="sp-f">Month<input type="month" id="pyM" value="${_month}"></label>
    <label class="sp-f">Project${projSelect('pyP', _proj)}</label>
    <p class="sp-note">Workers already paid for that month from the muster (Post Salary or gang payout) are left out so nobody is paid twice.</p></div>`, 'Create', () => {
    const month = v('pyM'), projectId = v('pyP');
    if (!/^\d{4}-\d{2}$/.test(month)) { showToast('Pick a month', 'error'); return false; }
    const clash = runs().find(r => r.month === month && (r.projectId || '') === projectId);
    if (clash) { showToast(`There's already a ${PC.monthLabel(month)} run for ${projName(projectId)}`, 'warning'); closeFormModal(); _openRun = clash.id; renderPayroll(); return true; }
    if (projectId && runs().some(r => r.month === month && !r.projectId)) { showToast(`${PC.monthLabel(month)} already has an all-projects run`, 'error'); return false; }
    if (!projectId && runs().some(r => r.month === month && r.projectId)) { showToast(`${PC.monthLabel(month)} already has project-wise runs`, 'error'); return false; }
    const r = { id: uid('pay'), month, projectId, status: 'draft', lines: [], createdBy: who(), createdAt: new Date().toISOString(), log: [{ at: new Date().toISOString(), by: who(), what: 'Created' }] };
    refresh(r);
    if (!r.lines.length) { showToast(`No attendance for ${PC.monthLabel(month)} in ${projName(projectId)}`, 'warning'); }
    arr('payrollRuns').push(r); _month = month; _proj = projectId; _openRun = r.id; closeFormModal(); save(); return true;
  }, 420);
};
function refresh(r) {
  const out = PC.buildRun({ run: r, master: state.labourMaster || [], logs: state.attendanceLogs || [], leaves: arr('labourLeaves').filter(l => !l.deleted), advances: state.labourAdvances || [], deductions: state.labourDeductions || [], runs: runs(), hr: state.hrSettings || {}, salaries: state.labourSalaries || [] });
  r.lines = out.lines; r.skipped = out.skipped; r.calcAt = new Date().toISOString();
}

function runDetail(r) {
  if (!r) { _openRun = ''; return runTab(); }
  const t = PC.totals(r.lines), edit = r.status === 'draft' || r.status === 'submitted';
  const warn = r.lines.filter(l => l.minShort > 0);
  const ded = t.pf + t.esi + t.pt + t.otherDed + t.advRec;
  const acts = [];
  if (edit) acts.push(`<button type="button" class="sp-btn ghost sm" onclick="window._pyRecalc()">↻ Recalculate</button>`);
  if (r.status === 'draft') acts.push(canApprove() ? `<button type="button" class="sp-btn sm" onclick="window._pyApprove()">✓ Approve</button>` : `<button type="button" class="sp-btn sm" onclick="window._pySubmit()">Send for approval</button>`);
  if (r.status === 'submitted' && canApprove()) acts.push(`<button type="button" class="sp-btn sm" onclick="window._pyApprove()">✓ Approve</button><button type="button" class="sp-btn ghost sm" onclick="window._pyReturn()">Send back</button>`);
  if (r.status === 'approved' && canApprove()) acts.push(`<button type="button" class="sp-btn sm" onclick="window._pyPay()">💸 Pay wages</button>`);
  if (r.status === 'approved' && canApprove() && PC.canReopen(r, state.labourPayments || [])) acts.push(`<button type="button" class="sp-btn ghost sm" onclick="window._pyReopen()">Reopen</button>`);
  if (r.status === 'draft') acts.push(`<button type="button" class="sp-btn ghost sm" onclick="window._pyDelete()">Delete</button>`);
  acts.push(`<button type="button" class="sp-btn ghost sm" onclick="window._pySheetPdf()">📄 Payroll sheet</button><button type="button" class="sp-btn ghost sm" onclick="window._pySheetXlsx()">📊 Excel</button>`);
  if (PC.isFinal(r)) acts.push(`<button type="button" class="sp-btn ghost sm" onclick="window._pySlipsPdf('${r.id}')">🧾 All payslips</button><button type="button" class="sp-btn ghost sm" onclick="window._pyBankXlsx()">🏦 Bank sheet</button>`);
  return `<button type="button" class="prw-link" onclick="window._pyBack()">‹ All payroll runs</button>
    <div class="sp-card-t py-h"><h3>${PC.monthLabel(r.month)} · ${esc(projName(r.projectId))}</h3>${badge(r.status)}</div>
    <div class="cc-kpis"><div class="cc-kpi"><small>Workers</small><b>${t.count}</b><span>${num(t.payDays)} pay days · ${num(t.otHours)} h OT</span></div>
      <div class="cc-kpi"><small>Gross wages</small><b>${money(t.gross)}</b></div>
      <div class="cc-kpi"><small>Deductions</small><b>${money(ded)}</b><span>PF ${money(t.pf)} · ESI ${money(t.esi)} · advance ${money(t.advRec)}</span></div>
      <div class="cc-kpi ok"><small>Net pay</small><b>${money(t.net)}</b></div>
      <div class="cc-kpi"><small>Employer cost</small><b>${money(t.ctc)}</b><span>incl. employer PF ${money(t.erPf)} · ESI ${money(t.erEsi)}</span></div></div>
    <div class="pr-actions">${acts.join('')}</div>
    ${warn.length ? `<div class="sp-warn">⚠ ${warn.length} worker${warn.length > 1 ? 's are' : ' is'} paid below the minimum wage for their skill: ${warn.map(l => `${esc(l.name)} (${money(l.minShort)}/day short)`).join(', ')}.</div>` : ''}
    ${(r.skipped || []).length ? `<p class="sp-note">Left out: ${r.skipped.map(s => `${esc(s.name)} — ${esc(s.why)}`).join('; ')}.</p>` : ''}
    ${r.lines.length ? `<div class="cc-table-wrap"><table class="cc-tbl py-tbl"><thead><tr><th>Worker</th><th>Pay days</th><th>OT h</th><th>Basic</th><th>OT</th><th>Allowance</th><th>Gross</th><th>PF</th><th>ESI</th><th>PT</th><th>Other ded.</th><th>Advance</th><th>Net pay</th></tr></thead><tbody>
    ${r.lines.map(l => `<tr class="${l.minShort ? 'over' : ''}"><td data-l="Worker"><b>${esc(l.name)}</b><small>${esc(l.trade || '')} · ${esc(l.skill)} · ${PC.WAGE_TYPES[l.wageType]}${l.shift ? ' · ' + esc(l.shift) : ''}</small></td>
      <td data-l="Pay days">${num(l.payDays)}<small class="py-sub">${l.present}P ${l.half}H${l.paidLeave ? ' ' + num(l.paidLeave) + 'L' : ''}${l.sundays ? ' ' + l.sundays + 'S' : ''}</small></td>
      <td data-l="OT h">${num(l.otHours)}</td><td data-l="Basic">${money(l.basic)}</td><td data-l="OT">${money(l.ot)}</td>
      <td data-l="Allowance">${edit ? `<input type="number" inputmode="decimal" min="0" class="py-in" value="${l.allowance || ''}" placeholder="0" onchange="window._pyEdit('${l.labourId}','allowance',this.value)">` : money(l.allowance + l.nightAllow)}${l.nightAllow && edit ? `<small class="py-sub">+ night ${money(l.nightAllow)}</small>` : ''}</td>
      <td data-l="Gross"><b>${money(l.gross)}</b></td><td data-l="PF">${money(l.pf)}</td><td data-l="ESI">${money(l.esi)}</td><td data-l="PT">${money(l.pt)}</td><td data-l="Other ded.">${money(l.otherDed)}</td>
      <td data-l="Advance">${edit && l.advOut > 0 ? `<input type="number" inputmode="decimal" min="0" max="${l.advOut}" class="py-in" value="${l.advRec}" onchange="window._pyEdit('${l.labourId}','advRec',this.value)"><small class="py-sub">of ${money(l.advOut)}</small>` : money(l.advRec)}</td>
      <td data-l="Net pay"><b>${money(l.net)}</b></td></tr>`).join('')}
    </tbody><tfoot><tr><td data-l="Total">Total</td><td data-l="Pay days">${num(t.payDays)}</td><td data-l="OT h">${num(t.otHours)}</td><td data-l="Basic">${money(t.basic)}</td><td data-l="OT">${money(t.ot)}</td><td data-l="Allowance">${money(t.allowance + t.nightAllow)}</td><td data-l="Gross">${money(t.gross)}</td><td data-l="PF">${money(t.pf)}</td><td data-l="ESI">${money(t.esi)}</td><td data-l="PT">${money(t.pt)}</td><td data-l="Other ded.">${money(t.otherDed)}</td><td data-l="Advance">${money(t.advRec)}</td><td data-l="Net pay">${money(t.net)}</td></tr></tfoot></table></div>`
    : `<div class="sp-empty"><b>No workers with attendance this month</b><p>Mark attendance in Labour, then tap Recalculate.</p></div>`}
    <details class="pk-det"><summary>History</summary>${(r.log || []).map(x => `<div class="py-log">${nice(x.at)} · ${esc(x.by)} — ${esc(x.what)}</div>`).join('')}</details>`;
}
const openRun = () => runs().find(r => r.id === _openRun);
const logRun = (r, what) => (r.log || (r.log = [])).push({ at: new Date().toISOString(), by: who(), what });
window._pyRecalc = () => { const r = openRun(); if (!r) return; refresh(r); save(); showToast('Recalculated from the latest attendance', 'success'); };
window._pyEdit = (labourId, key, val) => {
  const r = openRun(); if (!r) return;
  const l = r.lines.find(x => x.labourId === labourId); if (!l) return;
  l[key] = Math.max(0, N(val)); if (key === 'advRec') l.advRecEdited = true;
  refresh(r); save();
};
window._pySubmit = () => {
  const r = openRun(); if (!r || !r.lines.length) return showToast('Nothing to send — no workers in this run', 'warning');
  refresh(r); r.status = 'submitted'; logRun(r, 'Sent for approval'); save();
  try { window.notifyOwners?.({ type: 'approval', title: `${PC.monthLabel(r.month)} payroll for approval`, body: `${projName(r.projectId)} · ${money(PC.totals(r.lines).net)} net`, data: { view: 'payrollView' } }); } catch {}
  showToast('Sent for approval', 'success');
};
window._pyReturn = () => modal('Send back', `<label class="sp-f">What needs fixing?<textarea id="pyNote" rows="3"></textarea></label>`, 'Send back', () => {
  const r = openRun(); if (!r) return true; if (!v('pyNote')) { showToast('Add a note', 'error'); return false; }
  r.status = 'draft'; logRun(r, 'Sent back: ' + v('pyNote')); closeFormModal(); save(); return true;
}, 420);
window._pyApprove = () => {
  const r = openRun(); if (!r || !canApprove()) return;
  refresh(r);
  if (!r.lines.length) return showToast('Nothing to approve — no workers in this run', 'warning');
  const t = PC.totals(r.lines);
  modal(`Approve ${PC.monthLabel(r.month)} payroll`, `<div class="sp-form"><p>${t.count} workers · gross <b>${money(t.gross)}</b> · net pay <b>${money(t.net)}</b>.</p>
    <p class="sp-note">Approving posts each worker's salary to their ledger and locks ${PC.monthLabel(r.month)} attendance for them. You can reopen it until wages are paid.</p></div>`, 'Approve', () => {
    const date = today();
    keepOnly('labourSalaries', s => s.runId !== r.id);
    arr('labourSalaries').push(...PC.salaryRows(r, date).map(x => (window.stampCreate ? window.stampCreate(x) : x)));
    r.status = 'approved'; r.approvedBy = who(); r.approvedAt = new Date().toISOString(); logRun(r, 'Approved');
    closeFormModal(); save(); window.renderPartiesList?.(); window.renderMonthlyMuster?.();
    showToast('Payroll approved — salaries posted', 'success'); return true;
  }, 460);
};
window._pyReopen = () => {
  const r = openRun(); if (!r || !PC.canReopen(r, state.labourPayments || [])) return showToast('Wages already paid — it can’t be reopened', 'error');
  keepOnly('labourSalaries', s => s.runId !== r.id);
  r.status = 'draft'; logRun(r, 'Reopened'); save(); window.renderPartiesList?.();
  showToast('Reopened — salaries taken back and attendance unlocked', 'success');
};
window._pyDelete = () => {
  const r = openRun(); if (!r || r.status !== 'draft') return;
  if (!confirm(`Delete the ${PC.monthLabel(r.month)} draft payroll?`)) return;
  keepOnly('payrollRuns', x => x.id !== r.id); _openRun = ''; save();
};
window._pyPay = () => {
  const r = openRun(); if (!r || r.status !== 'approved') return;
  const lines = r.lines.filter(l => l.net > 0), t = lines.reduce((s, l) => s + l.net, 0);
  const acc = (state.accounts || []).filter(a => !a.deleted).map(a => `<option value="${a.id}">${esc(a.name)}${a.type ? ' (' + esc(a.type) + ')' : ''}</option>`).join('');
  modal('Pay wages', `<div class="sp-form"><p>${lines.length} workers · <b>${money(t)}</b> net pay for ${PC.monthLabel(r.month)}.</p>
    <label class="sp-f">Pay from<select id="pyAcc">${acc || '<option value="">Cash</option>'}</select></label>
    <label class="sp-f">Date<input type="date" id="pyDate" value="${today()}"></label>
    <p class="sp-note">Books one labour payment per worker, so each worker's ledger shows the month as paid.</p></div>`, 'Pay', () => {
    const accountId = v('pyAcc'), date = v('pyDate') || today(), ref = `Payroll ${PC.monthLabel(r.month)}`;
    lines.forEach(l => arr('labourPayments').push({ id: uid('lpay'), labourId: l.labourId, date, accountId, amount: l.net, ref, runId: r.id, wageMonth: r.month, projectId: r.projectId || worker(l.labourId).projectId || '' }));
    r.status = 'paid'; r.paidAt = new Date().toISOString(); r.paidFrom = accountId; logRun(r, `Paid ${money(t)}`);
    closeFormModal(); save(); window.renderPartiesList?.(); window.renderAccounts?.();
    showToast(`Paid ${money(t)} to ${lines.length} workers`, 'success'); return true;
  }, 440);
};

const SHEET_HEAD = ['Worker', 'Code', 'Trade', 'Skill', 'Pay days', 'Present', 'Half', 'Leave', 'OT h', 'Basic', 'OT', 'Allowance', 'Gross', 'PF', 'ESI', 'PT', 'Other ded.', 'Advance', 'Net pay'];
const sheetRows = r => r.lines.map(l => [l.name, l.code, l.trade, l.skill, l.payDays, l.present, l.half, l.paidLeave, l.otHours, l.basic, l.ot, l.allowance + l.nightAllow, l.gross, l.pf, l.esi, l.pt, l.otherDed, l.advRec, l.net]);
const sheetTotal = r => { const t = PC.totals(r.lines); return ['Total', '', '', '', t.payDays, '', '', '', t.otHours, t.basic, t.ot, t.allowance + t.nightAllow, t.gross, t.pf, t.esi, t.pt, t.otherDed, t.advRec, t.net]; };
window._pySheetXlsx = () => { const r = openRun(); if (!r) return; xlsx([[`Payroll — ${PC.monthLabel(r.month)} — ${projName(r.projectId)}`], [], SHEET_HEAD, ...sheetRows(r), sheetTotal(r)], 'Payroll', `Payroll-${r.month}.xlsx`, [22, 9, 14, 12, 8, 7, 6, 6, 6, 10, 9, 9, 10, 8, 8, 6, 9, 9, 10]); };
window._pySheetPdf = () => {
  const r = openRun(); if (!r) return;
  try {
    const doc = pdfDoc(); const y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(12); doc.text(`Payroll sheet — ${PC.monthLabel(r.month)} — ${projName(r.projectId)} (${STATUS[r.status][0]})`, 14, y + 6);
    const fmt = row => row.map((x, i) => i >= 9 ? plain(x) : (typeof x === 'number' ? num(x) : x));
    doc.autoTable({ startY: y + 10, theme: 'grid', styles: { fontSize: 7, cellPadding: 1.2 }, headStyles: { fillColor: [30, 41, 59], fontSize: 7 }, head: [SHEET_HEAD.filter((_, i) => i !== 1)], body: sheetRows(r).map(fmt).map(x => x.filter((_, i) => i !== 1)), foot: [fmt(sheetTotal(r)).filter((_, i) => i !== 1)], showFoot: 'lastPage', footStyles: { fillColor: [241, 245, 249], textColor: 20 } });
    let fy = doc.lastAutoTable.finalY + 16; if (fy > 185) { doc.addPage(); fy = 30; }
    doc.setFontSize(8.5); [['Prepared by', r.createdBy], ['Approved by', r.approvedBy || ''], ['Paid on', r.paidAt ? nice(r.paidAt) : '']].forEach(([k, val], i) => { const x = 14 + i * 90; doc.line(x, fy, x + 70, fy); doc.text(`${k}${val ? ': ' + val : ''}`, x, fy + 4); });
    foot(doc); mobileSavePDF(doc, `Payroll-${r.month}.pdf`);
  } catch (e) { showToast('PDF error: ' + e.message, 'error'); }
};
window._pyBankXlsx = () => {
  const r = openRun(); if (!r) return;
  const rows = r.lines.filter(l => l.net > 0).map(l => { const w = worker(l.labourId); return [l.name, w.bankName || '', w.bankAcc || '', w.ifsc || '', l.net, `Wages ${PC.monthLabel(r.month)}`]; });
  const miss = rows.filter(x => !x[2]).length;
  xlsx([['Name', 'Bank', 'Account no.', 'IFSC', 'Amount', 'Narration'], ...rows], 'Bank transfer', `Bank-transfer-${r.month}.xlsx`, [22, 16, 18, 12, 10, 20]);
  if (miss) showToast(`${miss} worker${miss > 1 ? 's have' : ' has'} no bank account — add it in Workers`, 'warning');
};

/* ── Payslips ─────────────────────────────────────────────────────────────── */
function slipsTab() {
  const list = finalRuns().sort((a, b) => (a.month < b.month ? 1 : -1));
  if (!list.length) return `<div class="sp-empty"><b>No approved payroll yet</b><p>Payslips appear once a month's payroll is approved.</p></div>`;
  return list.map(r => `<details class="pk-det py-slips"${r === list[0] ? ' open' : ''}><summary><b>${PC.monthLabel(r.month)}</b> · ${esc(projName(r.projectId))} ${badge(r.status)}</summary>
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._pySlipsPdf('${r.id}')">🧾 All payslips (${r.lines.length})</button></div>
    ${r.lines.map(l => `<div class="py-slip"><div><b>${esc(l.name)}</b><small>${num(l.payDays)} days · net ${money(l.net)}</small></div><button type="button" class="sp-btn ghost sm" onclick="window._pySlipsPdf('${r.id}','${l.labourId}')">⬇ Payslip</button></div>`).join('')}</details>`).join('');
}
function slipPage(doc, r, l) {
  const w = worker(l.labourId), H = hr(), W = doc.internal.pageSize.getWidth();
  let y = getCompanyHeaderForPDF(doc) + 4;
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`Payslip — ${PC.monthLabel(r.month)}`, W / 2, y, { align: 'center' }); doc.setFont(undefined, 'normal');
  const info = [['Name', l.name], ['Worker code', l.code || '-'], ['Trade / skill', `${l.trade || '-'} / ${l.skill}`], ['Wage', l.wageType === 'MONTHLY' ? `${plain(l.rate)} per month` : `${plain(l.rate)} per day`],
    ['Project', projName(r.projectId || w.projectId)], ['UAN', w.uan || '-'], ['ESIC no.', w.esicNo || '-'], ['Bank a/c', w.bankAcc ? 'xxxx' + String(w.bankAcc).slice(-4) : '-']];
  doc.autoTable({ startY: y + 4, theme: 'plain', styles: { fontSize: 8.5, cellPadding: 1 }, columnStyles: { 0: { textColor: 110, cellWidth: 30 }, 2: { textColor: 110, cellWidth: 30 } },
    body: [0, 2, 4, 6].map(i => [info[i][0], info[i][1], info[i + 1][0], info[i + 1][1]]) });
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 3, theme: 'grid', styles: { fontSize: 8.5, halign: 'center' }, headStyles: { fillColor: [241, 245, 249], textColor: 30 },
    head: [['Days in month', 'Present', 'Half days', 'Paid leave', 'Sundays paid', 'Pay days', 'OT hours', 'Night shifts']],
    body: [[PC.monthDays(r.month).length, l.present, l.half, num(l.paidLeave), l.sundays, num(l.payDays), num(l.otHours), l.nights]] });
  const earn = [['Basic wages', l.basic], ['Overtime', l.ot], ['Night allowance', l.nightAllow], ['Other allowance', l.allowance]].filter(x => x[1] || x[0] === 'Basic wages');
  const ded = [['Provident fund (PF)', l.pf], ['ESI', l.esi], ['Professional tax', l.pt], ['Other deductions', l.otherDed], ['Advance recovered', l.advRec]].filter(x => x[1]);
  const rows = Math.max(earn.length, ded.length, 1);
  const body = Array.from({ length: rows }, (_, i) => [earn[i]?.[0] || '', earn[i] ? plain(earn[i][1]) : '', ded[i]?.[0] || '', ded[i] ? plain(ded[i][1]) : '']);
  const td = ded.reduce((s, x) => s + x[1], 0);
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 3, theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] }, columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } },
    head: [['Earnings', 'Amount', 'Deductions', 'Amount']], body, foot: [['Gross earnings', plain(l.gross), 'Total deductions', plain(td)]], footStyles: { fillColor: [241, 245, 249], textColor: 20 } });
  y = doc.lastAutoTable.finalY + 8;
  doc.setFillColor(226, 232, 240); doc.setDrawColor(148, 163, 184); doc.rect(14, y - 5, W - 28, 11, 'FD'); doc.setTextColor(15, 23, 42); doc.setFontSize(11); doc.setFont(undefined, 'bold');
  doc.text('Net pay', 18, y + 2); doc.text(`Rs. ${plain(l.net)}`, W - 18, y + 2, { align: 'right' }); doc.setFont(undefined, 'normal'); doc.setTextColor(0);
  let words = ''; try { words = amountToWordsINR(l.net); } catch {}
  doc.setFontSize(8.5); if (words) doc.text(words, 14, y + 12);
  doc.setFontSize(7.5); doc.setTextColor(110);
  if (l.erPf || l.erEsi) doc.text(`Employer contribution (not deducted from pay): PF ${plain(l.erPf)} · ESI ${plain(l.erEsi)}`, 14, y + 18);
  if (l.advOut - l.advRec > 0) doc.text(`Advance still to recover after this month: ${plain(l.advOut - l.advRec)}`, 14, y + 22);
  doc.setTextColor(0); doc.setFontSize(8.5);
  const sy = y + 42; doc.line(14, sy, 74, sy); doc.line(W - 74, sy, W - 14, sy);
  doc.text('Employer signature', 14, sy + 4); doc.text('Received — worker signature / thumb', W - 74, sy + 4);
  doc.setFontSize(7); doc.setTextColor(140); doc.text(`Payroll ${STATUS[r.status][0].toLowerCase()} by ${r.approvedBy || '-'} on ${nice(r.approvedAt)} · OT at ${H.otMult}x`, 14, sy + 12); doc.setTextColor(0);
}
window._pySlipsPdf = (runId, labourId) => {
  const r = runs().find(x => x.id === runId); if (!r) return;
  const lines = labourId ? r.lines.filter(l => l.labourId === labourId) : r.lines;
  if (!lines.length) return;
  try {
    const doc = pdfDoc('portrait');
    lines.forEach((l, i) => { if (i) doc.addPage(); slipPage(doc, r, l); });
    mobileSavePDF(doc, labourId ? `Payslip-${(lines[0].name || 'worker').replace(/\W+/g, '-')}-${r.month}.pdf` : `Payslips-${r.month}.pdf`);
  } catch (e) { showToast('PDF error: ' + e.message, 'error'); }
};

/* ── Leave ────────────────────────────────────────────────────────────────── */
const activeWorkers = () => (state.labourMaster || []).filter(w => (w.status || 'Active') !== 'Inactive' && !w.deleted);
function leaveTab() {
  const L = arr('labourLeaves').filter(l => !l.deleted).sort((a, b) => (a.status === 'Pending' ? -1 : 0) - (b.status === 'Pending' ? -1 : 0) || (a.from < b.from ? 1 : -1));
  const ws = activeWorkers().filter(w => PC.wageTypeOf(w) !== 'PIECE_RATE');
  const bal = ws.map(w => ({ w, b: PC.leaveBalance({ worker: w, leaves: arr('labourLeaves').filter(l => !l.deleted), logs: state.attendanceLogs || [], year: _year, hr: state.hrSettings || {} }) }));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._pyLeave()">+ Add leave</button></div>
    ${L.length ? L.map(l => { const w = worker(l.labourId), d = PC.leaveDates(l); return `<div class="sp-card py-leave"><div class="sp-card-t"><b>${esc(w.name || 'Worker')}</b><span class="sp-badge ${l.status === 'Approved' ? 'ok' : l.status === 'Rejected' ? 'bad' : 'warn'}">${esc(l.status)}</span></div>
      <small>${PC.LEAVE_TYPES[l.type] || esc(l.type)} · ${nice(l.from)}${l.to && l.to !== l.from ? ' – ' + nice(l.to) : ''} · ${l.half ? 'half day' : d.length + ' day' + (d.length > 1 ? 's' : '')}${l.reason ? ' · ' + esc(l.reason) : ''}</small>
      ${l.status === 'Pending' && canApprove() ? `<div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._pyLeaveSet('${l.id}','Approved')">Approve</button><button type="button" class="sp-btn ghost sm" onclick="window._pyLeaveSet('${l.id}','Rejected')">Reject</button></div>` : ''}
      ${l.status !== 'Approved' || canApprove() ? `<button type="button" class="prw-link" onclick="window._pyLeaveDel('${l.id}')">Remove</button>` : ''}</div>`; }).join('')
    : `<div class="sp-empty"><b>No leave recorded</b><p>Approved paid leave counts as pay days in payroll.</p></div>`}
    <h3 class="py-h3">Leave balance ${esc(_year)}</h3>
    ${bal.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Worker</th><th>CL left</th><th>SL left</th><th>EL earned</th><th>EL left</th></tr></thead><tbody>
    ${bal.map(({ w, b }) => `<tr><td data-l="Worker"><b>${esc(w.name)}</b><small>${esc(w.trade || '')}</small></td><td data-l="CL left">${num(b.CL.left)} / ${num(b.CL.entitled)}</td><td data-l="SL left">${num(b.SL.left)} / ${num(b.SL.entitled)}</td><td data-l="EL earned">${num(b.EL.entitled)}</td><td data-l="EL left" class="${b.EL.left < 0 ? 'neg' : ''}">${num(b.EL.left)}</td></tr>`).join('')}
    </tbody></table></div><p class="sp-note">Earned leave: 1 day for every ${hr().leave.elEvery} days worked this year.</p>` : ''}`;
}
window._pyLeave = () => {
  const ws = activeWorkers().filter(w => PC.wageTypeOf(w) !== 'PIECE_RATE');
  if (!ws.length) return showToast('Add workers in Labour Master first', 'warning');
  modal('Add leave', `<div class="sp-form"><label class="sp-f">Worker<select id="pyLw">${ws.map(w => `<option value="${w.id}">${esc(w.name)}${w.trade ? ' · ' + esc(w.trade) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Type<select id="pyLt">${Object.entries(PC.LEAVE_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f">From<input type="date" id="pyLf" value="${today()}"></label><label class="sp-f">To<input type="date" id="pyLto" value="${today()}"></label></div>
    <label class="pk-chk"><input type="checkbox" id="pyLh"> Half day</label>
    <label class="sp-f">Reason<input id="pyLr" placeholder="Optional"></label></div>`, canApprove() ? 'Save & approve' : 'Send for approval', () => {
    const l = { id: uid('lv'), labourId: v('pyLw'), type: v('pyLt'), from: v('pyLf'), to: chk('pyLh') ? v('pyLf') : (v('pyLto') || v('pyLf')), half: chk('pyLh'), reason: v('pyLr'), by: who(), at: new Date().toISOString(), status: canApprove() ? 'Approved' : 'Pending' };
    if (!l.from || l.to < l.from) { showToast('Check the dates', 'error'); return false; }
    const locked = PC.leaveDates(l).map(d => PC.lockedBy(runs(), l.labourId, d)).find(Boolean);
    if (locked) { showToast(`${PC.monthLabel(locked.month)} payroll is approved for this worker — reopen it first`, 'error'); return false; }
    if (canApprove()) l.decidedBy = who();
    arr('labourLeaves').push(l); closeFormModal(); save();
    if (!canApprove()) try { window.notifyOwners?.({ type: 'approval', title: 'Leave request', body: `${worker(l.labourId).name || ''} · ${PC.LEAVE_TYPES[l.type]}`, data: { view: 'payrollView' } }); } catch {}
    return true;
  }, 440);
};
window._pyLeaveSet = (id, status) => { const l = arr('labourLeaves').find(x => x.id === id); if (!l || !canApprove()) return; l.status = status; l.decidedBy = who(); l.decidedAt = new Date().toISOString(); save(); };
window._pyLeaveDel = id => {
  const l = arr('labourLeaves').find(x => x.id === id); if (!l) return;
  if (l.status === 'Approved' && PC.leaveDates(l).some(d => PC.lockedBy(runs(), l.labourId, d))) return showToast('That month’s payroll is approved — reopen it first', 'error');
  keepOnly('labourLeaves', x => x.id !== id); save();
};

/* ── Workers (HR details) ─────────────────────────────────────────────────── */
function workersTab() {
  const H = hr(), ws = activeWorkers();
  if (!ws.length) return `<div class="sp-empty"><b>No workers yet</b><p>Add workers in Labour → Labour Master.</p></div>`;
  return `<p class="sp-note">Tap a worker to set wage type, skill, shift, PF / ESI and bank details. Day rates are changed in Labour Master, where rate approval applies.</p>
    ${ws.map(w => { const sk = PC.skillOf(w), mw = N(H.minWages[sk]), t = PC.wageTypeOf(w), low = t === 'DAILY_WAGE' && mw > 0 && N(w.dayRate) < mw, sh = H.shifts.find(s => s.id === w.shiftId);
      return `<button type="button" class="sp-card py-w" onclick="window._pyWorker('${w.id}')"><div class="sp-card-t"><b>${esc(w.name)}</b><span class="sp-badge">${PC.WAGE_TYPES[t]}</span></div>
      <small>${esc(w.trade || '')} · ${sk}${w.skill ? '' : ' (from trade)'} · ${t === 'MONTHLY' ? money(w.monthlySalary) + '/month' : t === 'PIECE_RATE' ? 'piece rate' : money(w.dayRate) + '/day'}${sh ? ' · ' + esc(sh.name) + ' shift' : ''}</small>
      <div class="py-tags">${w.pf ? '<span class="sp-chip">PF</span>' : ''}${w.esi ? '<span class="sp-chip">ESI</span>' : ''}${w.bankAcc ? '<span class="sp-chip">Bank ✓</span>' : ''}${low ? `<span class="sp-badge bad">Below minimum wage ${money(mw)}</span>` : ''}</div></button>`; }).join('')}`;
}
window._pyWorker = id => {
  const w = worker(id); if (!w.id) return;
  const H = hr(), t = PC.wageTypeOf(w);
  const opt = (list, val) => list.map(([k, l]) => `<option value="${esc(k)}"${k === val ? ' selected' : ''}>${esc(l)}</option>`).join('');
  modal(`HR details — ${w.name}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f">Wage type<select id="pyWt">${opt(Object.entries(PC.WAGE_TYPES), t)}</select></label>
      <label class="sp-f">Monthly salary<input type="number" inputmode="decimal" id="pyWm" value="${w.monthlySalary || ''}" placeholder="For monthly wage type"></label></div>
    <div class="sp-2"><label class="sp-f">Skill level<select id="pyWs"><option value="">Auto (${PC.skillOf({ trade: w.trade })})</option>${opt(PC.SKILLS.map(s => [s, s]), w.skill || '')}</select></label>
      <label class="sp-f">Shift<select id="pyWsh"><option value="">—</option>${opt(H.shifts.map(s => [s.id, `${s.name} ${s.start}–${s.end}`]), w.shiftId || '')}</select></label></div>
    <div class="sp-2"><label class="pk-chk"><input type="checkbox" id="pyWpf"${w.pf ? ' checked' : ''}> PF applies</label><label class="pk-chk"><input type="checkbox" id="pyWesi"${w.esi ? ' checked' : ''}> ESI applies</label></div>
    <div class="sp-2"><label class="sp-f">UAN<input id="pyWuan" value="${esc(w.uan || '')}" inputmode="numeric"></label><label class="sp-f">ESIC no.<input id="pyWesic" value="${esc(w.esicNo || '')}" inputmode="numeric"></label></div>
    <div class="sp-2"><label class="sp-f">Bank<input id="pyWbn" value="${esc(w.bankName || '')}"></label><label class="sp-f">Account no.<input id="pyWba" value="${esc(w.bankAcc || '')}" inputmode="numeric"></label></div>
    <div class="sp-2"><label class="sp-f">IFSC<input id="pyWifsc" value="${esc(w.ifsc || '')}" style="text-transform:uppercase"></label><label class="sp-f">Gender<select id="pyWg"><option value="">—</option>${opt([['M', 'Male'], ['F', 'Female'], ['O', 'Other']], w.gender || '')}</select></label></div>
    <div class="sp-2"><label class="sp-f">Date of birth<input type="date" id="pyWdob" value="${esc(w.dob || '')}"></label><label class="sp-f">Father's / husband's name<input id="pyWfa" value="${esc(w.fatherName || '')}"></label></div>
  </div>`, 'Save', () => {
    const wt = v('pyWt');
    if (wt === 'MONTHLY' && !N(v('pyWm'))) { showToast('Enter the monthly salary', 'error'); return false; }
    const ifsc = v('pyWifsc').toUpperCase();
    if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) { showToast('IFSC looks wrong (e.g. HDFC0001234)', 'error'); return false; }
    Object.assign(w, { compType: wt, monthlySalary: N(v('pyWm')) || '', skill: v('pyWs'), shiftId: v('pyWsh'), pf: chk('pyWpf'), esi: chk('pyWesi'), uan: v('pyWuan'), esicNo: v('pyWesic'), bankName: v('pyWbn'), bankAcc: v('pyWba'), ifsc, gender: v('pyWg'), dob: v('pyWdob'), fatherName: v('pyWfa') });
    closeFormModal(); saveAllData(); window.renderLabourMasterList?.(); renderPayroll(); showToast('Saved', 'success'); return true;
  }, 560);
};

/* ── Statutory registers ──────────────────────────────────────────────────── */
const REGS = [
  ['workmen', 'Register of workmen', 'Form XIII'], ['muster', 'Muster roll', 'Form XVI'], ['wages', 'Register of wages', 'Form XVII'],
  ['deductions', 'Register of deductions', 'Form XX'], ['advances', 'Register of advances', 'Form XXII'], ['ot', 'Register of overtime', 'Form XXIII'],
  ['pf', 'PF contribution (ECR)', 'EPFO'], ['esic', 'ESIC contribution', 'ESIC'],
];
function regTab() {
  const months = [...new Set(finalRuns().map(r => r.month))].sort().reverse();
  if (!_month || (!months.includes(_month) && months.length)) _month = months[0] || thisMonth();
  return `<div class="sp-form py-filter"><div class="sp-2"><label class="sp-f">Month<input type="month" id="pyRm" value="${_month}" onchange="window._pyRegM(this.value)"></label><label class="sp-f">Project${projSelect('pyRp', _proj).replace('<select', '<select onchange="window._pyRegP(this.value)"')}</label></div></div>
    ${months.length ? '' : '<p class="sp-warn">No approved payroll yet. Wage, deduction, advance and overtime registers fill in once a month is approved; workmen and muster roll work from attendance.</p>'}
    ${REGS.map(([k, l, f]) => `<div class="sp-card py-reg"><div><b>${l}</b><small>${f}</small></div><div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._pyReg('${k}','pdf')">📄 PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._pyReg('${k}','xlsx')">📊 Excel</button></div></div>`).join('')}
    <p class="sp-note">Formats follow the Contract Labour (R&amp;A) Central Rules registers. Check your state's rules for any extra columns.</p>`;
}
window._pyRegM = m => { _month = m; renderPayroll(); };
window._pyRegP = p => { _proj = p; renderPayroll(); };
const regLines = () => finalRuns().filter(r => r.month === _month).flatMap(r => r.lines.filter(l => !_proj || (r.projectId ? r.projectId === _proj : worker(l.labourId).projectId === _proj)));
const age = dob => { if (!dob) return ''; const d = new Date(dob), n = new Date(); return n.getFullYear() - d.getFullYear() - (n < new Date(n.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0); };
function regData(k) {
  const m = _month, days = PC.monthDays(m), L = regLines();
  const ws = activeWorkers().filter(w => !_proj || w.projectId === _proj);
  if (k === 'workmen') return { head: ['Sl', 'Name', 'Code', 'Age / sex', "Father's / husband's name", 'Trade', 'Address', 'Joined', 'Aadhaar', 'Wage'], rows: ws.map((w, i) => [i + 1, w.name, w.labourCode || '', `${age(w.dob)}${w.gender ? ' / ' + w.gender : ''}`, w.fatherName || '', w.trade || '', w.address || '', w.joinedAt || '', w.aadhar ? 'xxxx' + String(w.aadhar).slice(-4) : '', PC.wageTypeOf(w) === 'MONTHLY' ? `${w.monthlySalary}/month` : `${w.dayRate || ''}/day`]), widths: [4, 20, 9, 9, 18, 12, 24, 10, 10, 11] };
  if (k === 'muster') {
    const logs = state.attendanceLogs || [];
    const rows = ws.map((w, i) => { const by = {}; logs.forEach(a => { if (a.labourId === w.id && a.date?.startsWith(m)) by[a.date] = a; }); let tot = 0;
      const cells = days.map(d => { const a = by[d]; if (!a) return ''; if (a.status === 'P') tot += 1; if (a.status === 'H') tot += 0.5; return a.status === 'H' ? '½' : a.status; });
      return tot || cells.some(Boolean) ? [i + 1, w.name, ...cells, num(tot)] : null; }).filter(Boolean).map((r, i) => (r[0] = i + 1, r));
    return { head: ['Sl', 'Name', ...days.map(d => String(+d.slice(8))), 'Days'], rows, widths: [4, 18, ...days.map(() => 3), 6], small: true };
  }
  if (k === 'wages') return { head: ['Sl', 'Name', 'Trade', 'Days worked', 'Rate', 'Basic', 'OT', 'Allowances', 'Gross', 'PF', 'ESI', 'PT', 'Other ded.', 'Advance', 'Net paid', 'Signature'], rows: L.map((l, i) => [i + 1, l.name, l.trade, num(l.payDays), l.rate, l.basic, l.ot, l.allowance + l.nightAllow, l.gross, l.pf, l.esi, l.pt, l.otherDed, l.advRec, l.net, '']), money: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], widths: [4, 18, 11, 7, 8, 9, 8, 8, 9, 7, 7, 6, 8, 8, 9, 14] };
  if (k === 'deductions') { const D = (state.labourDeductions || []).filter(d => d.date?.startsWith(m) && ws.some(w => w.id === d.labourId)); return { head: ['Sl', 'Name', 'Date', 'Reason', 'Amount', 'Shown cause?', 'Recovered in'], rows: D.map((d, i) => [i + 1, worker(d.labourId).name || '', d.date, [d.deductionType, d.note].filter(Boolean).join(' — '), N(d.amount), 'Yes', PC.monthLabel(m)]), money: [4], widths: [4, 20, 11, 30, 10, 10, 12] }; }
  if (k === 'advances') { const A = (state.labourAdvances || []).filter(a => a.date?.startsWith(m) && ws.some(w => w.id === a.labourId)); const rec = L.filter(l => l.advRec > 0);
    return { head: ['Sl', 'Name', 'Date given', 'Advance given', 'Purpose', 'Recovered this month', 'Still to recover'], rows: [...A.map(a => [worker(a.labourId).name || '', a.date, N(a.amount), a.note || '', '', '']), ...rec.map(l => [l.name, '', '', '', l.advRec, Math.max(0, l.advOut - l.advRec)])].map((r, i) => [i + 1, ...r]), money: [3, 5, 6], widths: [4, 20, 11, 11, 22, 12, 12] }; }
  if (k === 'ot') return { head: ['Sl', 'Name', 'Trade', 'OT hours', 'Normal rate / hour', 'OT rate / hour', 'OT earnings', 'Date paid'], rows: L.filter(l => l.otHours > 0).map((l, i) => { const h = (l.wageType === 'MONTHLY' ? l.rate / days.length : l.rate) / (hr().hoursPerDay || 8); return [i + 1, l.name, l.trade, num(l.otHours), Math.round(h * 100) / 100, Math.round(h * hr().otMult * 100) / 100, l.ot, '']; }), money: [6], widths: [4, 20, 12, 8, 10, 10, 10, 12] };
  if (k === 'pf') { const P = L.filter(l => l.pfWage > 0); return { head: ['UAN', 'Name', 'Gross wages', 'EPF wages', 'EPS wages', 'EDLI wages', 'EE share', 'ER EPF', 'ER EPS', 'NCP days'], rows: P.map(l => { const eps = Math.round(Math.min(l.pfWage, 15000) * 0.0833); return [worker(l.labourId).uan || '', l.name, l.gross, l.pfWage, Math.min(l.pfWage, 15000), Math.min(l.pfWage, 15000), l.pf, l.erPf - eps, eps, Math.max(0, days.length - l.payDays)]; }), money: [2, 3, 4, 5, 6, 7, 8], widths: [14, 20, 10, 10, 10, 10, 9, 9, 9, 8] }; }
  if (k === 'esic') { const E = L.filter(l => l.esi > 0 || l.erEsi > 0); return { head: ['IP number', 'Name', 'Days paid', 'Gross wages', 'Employee 0.75%', 'Employer 3.25%', 'Total'], rows: E.map(l => [worker(l.labourId).esicNo || '', l.name, num(l.payDays), l.gross, l.esi, l.erEsi, l.esi + l.erEsi]), money: [3, 4, 5, 6], widths: [14, 20, 8, 11, 11, 11, 10] }; }
  return { head: [], rows: [] };
}
window._pyReg = (k, kind) => {
  const [, title, form] = REGS.find(x => x[0] === k) || [];
  const d = regData(k);
  if (!d.rows.length) return showToast(`Nothing to show for ${PC.monthLabel(_month)}${['wages', 'ot', 'pf', 'esic'].includes(k) ? ' — approve that month’s payroll first' : ''}`, 'warning');
  const name = `${title.replace(/\W+/g, '-')}-${_month}`;
  const company = state.companyProfile?.CompanyName || '';
  if (kind === 'xlsx') return xlsx([[`${title} (${form}) — ${PC.monthLabel(_month)}`], [`${company} · ${projName(_proj)}`], [], d.head, ...d.rows], title, name + '.xlsx', d.widths);
  try {
    const doc = pdfDoc(); const y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(12); doc.text(`${title} — ${form}`, 14, y + 6); doc.setFontSize(9); doc.text(`${PC.monthLabel(_month)} · ${projName(_proj)}`, 14, y + 11);
    const mset = new Set(d.money || []);
    doc.autoTable({ startY: y + 14, theme: 'grid', styles: { fontSize: d.small ? 6 : 7.5, cellPadding: d.small ? 0.6 : 1.2, halign: d.small ? 'center' : 'left' }, headStyles: { fillColor: [30, 41, 59], fontSize: d.small ? 6 : 7.5 },
      columnStyles: d.small ? { 1: { halign: 'left', cellWidth: 30 } } : Object.fromEntries([...mset].map(i => [i, { halign: 'right' }])), head: [d.head], body: d.rows.map(r => r.map((x, i) => mset.has(i) && x !== '' ? plain(x) : x)) });
    let fy = doc.lastAutoTable.finalY + 14; if (fy > 190) { doc.addPage(); fy = 30; }
    doc.setFontSize(8.5); doc.line(14, fy, 80, fy); doc.text('Signature of contractor / employer', 14, fy + 4); doc.line(200, fy, 280, fy); doc.text('Verified by', 200, fy + 4);
    foot(doc); mobileSavePDF(doc, name + '.pdf');
  } catch (e) { showToast('PDF error: ' + e.message, 'error'); }
};

/* ── Output (productivity) ────────────────────────────────────────────────── */
function outTab() {
  const [from, to] = [PC.monthDays(_month)[0], PC.monthDays(_month).slice(-1)[0]];
  const p = PC.productivity({ actuals: state.planActuals || [], activities: state.planActivities || [], master: state.labourMaster || [], from, to, projectId: _proj });
  return `<div class="sp-form py-filter"><div class="sp-2"><label class="sp-f">Month<input type="month" value="${_month}" onchange="window._pyRegM(this.value)"></label><label class="sp-f">Project${projSelect('pyOp', _proj).replace('<select', '<select onchange="window._pyRegP(this.value)"')}</label></div></div>
    ${!p.workers.length && !p.tasks.length ? `<div class="sp-empty"><b>No task work logged with named workers</b><p>In Scheduling, open a task's “Log today”, tap ⇣ Pull from Attendance and save. Output per worker and labour cost per task then show here.</p></div>` : `
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._pyOutXlsx()">📊 Excel</button></div>
    <h3 class="py-h3">By worker</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Worker</th><th>Days on tasks</th><th>Tasks</th><th>Output</th><th>Per day</th></tr></thead><tbody>
    ${p.workers.map(w => `<tr><td data-l="Worker"><b>${esc(w.name)}</b><small>${esc(w.trade)}</small></td><td data-l="Days on tasks">${w.manDays}</td><td data-l="Tasks">${w.tasks}</td><td data-l="Output">${w.output.map(o => `${num(o.qty)} ${esc(o.unit)}`).join('<br>') || '—'}</td><td data-l="Per day">${w.output.map(o => `${num(o.perDay)} ${esc(o.unit)}`).join('<br>') || '—'}</td></tr>`).join('')}
    </tbody></table></div>
    <h3 class="py-h3">Labour by task</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Task</th><th>Done</th><th>Man-days</th><th>Workers</th><th>Per man-day</th><th>Labour cost</th><th>Cost / unit</th></tr></thead><tbody>
    ${p.tasks.map(t => `<tr><td data-l="Task"><b>${esc(t.name)}</b></td><td data-l="Done">${num(t.qty)} ${esc(t.unit)}</td><td data-l="Man-days">${num(t.manDays)}</td><td data-l="Workers">${t.workers}</td><td data-l="Per man-day">${num(t.perManDay)} ${esc(t.unit)}</td><td data-l="Labour cost">${money(t.cost)}</td><td data-l="Cost / unit">${t.qty ? money(t.costPerUnit) : '—'}</td></tr>`).join('')}
    </tbody></table></div><p class="sp-note">A day's quantity is shared equally between the workers recorded on it. Labour cost uses each worker's day rate.</p>`}`;
}
window._pyOutXlsx = () => {
  const [from, to] = [PC.monthDays(_month)[0], PC.monthDays(_month).slice(-1)[0]];
  const p = PC.productivity({ actuals: state.planActuals || [], activities: state.planActivities || [], master: state.labourMaster || [], from, to, projectId: _proj });
  xlsx([[`Labour output — ${PC.monthLabel(_month)} — ${projName(_proj)}`], [], ['Worker', 'Trade', 'Days on tasks', 'Tasks', 'Output', 'Unit', 'Per day'],
    ...p.workers.flatMap(w => (w.output.length ? w.output : [{ qty: '', unit: '', perDay: '' }]).map(o => [w.name, w.trade, w.manDays, w.tasks, o.qty, o.unit, o.perDay])), [],
    ['Task', 'Done', 'Unit', 'Man-days', 'Workers', 'Per man-day', 'Labour cost', 'Cost / unit'], ...p.tasks.map(t => [t.name, t.qty, t.unit, t.manDays, t.workers, t.perManDay, t.cost, t.costPerUnit])], 'Output', `Labour-output-${_month}.xlsx`, [22, 12, 12, 9, 10, 8, 10, 10]);
};

/* ── Settings ─────────────────────────────────────────────────────────────── */
function setTab() {
  const H = hr(), ro = canApprove() ? '' : ' disabled';
  const f = (id, label, val, extra = '') => `<label class="sp-f">${label}<input type="number" inputmode="decimal" id="${id}" value="${val}"${ro}${extra}></label>`;
  const pt = H.ptSlabs;
  return `${canApprove() ? '' : '<p class="sp-warn">Only the owner, an admin or a payroll approver can change these.</p>'}
    <div class="sp-form py-set">
    <h3 class="py-h3">Overtime &amp; shifts</h3>
    <div class="sp-2">${f('pySh', 'Hours in a working day', H.hoursPerDay)}${f('pySot', 'OT rate (× normal)', H.otMult, ' step="0.25"')}</div>
    <div class="sp-2">${f('pySna', 'Night shift allowance (₹/night)', H.nightAllowance)}<label class="pk-chk"><input type="checkbox" id="pySsun"${H.sundayPaid ? ' checked' : ''}${ro}> Monthly staff: pay Sundays not marked absent</label></div>
    <div id="pyShifts">${H.shifts.map((s, i) => `<div class="py-shift" data-i="${i}"><input class="pys-n" value="${esc(s.name)}" placeholder="Shift"${ro}><input type="time" class="pys-s" value="${esc(s.start)}"${ro}><input type="time" class="pys-e" value="${esc(s.end)}"${ro}><input type="number" class="pys-h" value="${s.hours}" title="Hours"${ro}><label class="pk-chk"><input type="checkbox" class="pys-ni"${s.night ? ' checked' : ''}${ro}> Night</label><input type="hidden" class="pys-id" value="${esc(s.id)}"></div>`).join('')}</div>
    ${canApprove() ? '<button type="button" class="sp-btn ghost sm" onclick="window._pyAddShift()">+ Shift</button>' : ''}
    <h3 class="py-h3">PF &amp; ESI</h3>
    <div class="sp-2">${f('pySpf', 'Employee PF %', H.pfRate)}${f('pySerpf', 'Employer PF %', H.erPfRate)}</div>
    <div class="sp-2">${f('pySpfc', 'PF wage ceiling (₹)', H.pfCeiling)}${f('pySesic', 'ESI wage ceiling (₹/month)', H.esiCeiling)}</div>
    <div class="sp-2">${f('pySesi', 'Employee ESI %', H.esiEe, ' step="0.01"')}${f('pySeser', 'Employer ESI %', H.esiEr, ' step="0.01"')}</div>
    <h3 class="py-h3">Professional tax</h3>
    <label class="pk-chk"><input type="checkbox" id="pySpt"${H.ptOn ? ' checked' : ''}${ro}> Deduct professional tax</label>
    <div class="sp-2">${f('pySpt1', 'No PT up to gross of (₹)', N(pt[0]?.upto))}${f('pySpt2', 'PT above that (₹/month)', N(pt[pt.length - 1]?.amt))}</div>
    <h3 class="py-h3">Minimum wages (₹/day)</h3>
    <div class="sp-2">${PC.SKILLS.map((s, i) => f('pySmw' + i, s, H.minWages[s] || '')).join('')}</div>
    <h3 class="py-h3">Leave per year</h3>
    <div class="sp-2">${f('pyScl', 'Casual leave days', H.leave.CL)}${f('pySsl', 'Sick leave days', H.leave.SL)}</div>
    <div class="sp-2">${f('pySel', 'Earned leave: 1 day per N days worked', H.leave.elEvery)}</div>
    ${canApprove() ? '<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._pySaveSet()">Save settings</button></div>' : ''}</div>`;
}
window._pyAddShift = () => { const box = document.getElementById('pyShifts'); if (!box) return; const i = box.children.length; box.insertAdjacentHTML('beforeend', `<div class="py-shift" data-i="${i}"><input class="pys-n" placeholder="Shift"><input type="time" class="pys-s" value="08:00"><input type="time" class="pys-e" value="16:00"><input type="number" class="pys-h" value="8" title="Hours"><label class="pk-chk"><input type="checkbox" class="pys-ni"> Night</label><input type="hidden" class="pys-id" value="${uid('sh')}"></div>`); };
window._pySaveSet = () => {
  if (!canApprove()) return;
  const shifts = [...document.querySelectorAll('#pyShifts .py-shift')].map(r => ({ id: r.querySelector('.pys-id').value, name: r.querySelector('.pys-n').value.trim(), start: r.querySelector('.pys-s').value, end: r.querySelector('.pys-e').value, hours: N(r.querySelector('.pys-h').value) || 8, night: r.querySelector('.pys-ni').checked })).filter(s => s.name);
  state.hrSettings = {
    hoursPerDay: N(v('pySh')) || 8, otMult: N(v('pySot')) || 1.5, nightAllowance: N(v('pySna')), sundayPaid: chk('pySsun'),
    pfRate: N(v('pySpf')), erPfRate: N(v('pySerpf')), pfCeiling: N(v('pySpfc')), esiCeiling: N(v('pySesic')), esiEe: N(v('pySesi')), esiEr: N(v('pySeser')),
    ptOn: chk('pySpt'), ptSlabs: [{ upto: N(v('pySpt1')), amt: 0 }, { upto: 0, amt: N(v('pySpt2')) }],
    minWages: Object.fromEntries(PC.SKILLS.map((s, i) => [s, N(v('pySmw' + i))])),
    leave: { CL: N(v('pyScl')), SL: N(v('pySsl')), elEvery: N(v('pySel')) || 20 }, shifts,
  };
  save(); showToast('Payroll settings saved — recalculate open drafts to apply', 'success');
};
