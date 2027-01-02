/**
 * certDesk.js — 🧾 Contractor Bills (Builder mode, money-out side).
 *
 *   Bills     RA bills contractors raise on the builder: claimed amount, project, RA no.
 *   Certify   review claimed vs certified amount, apply retention / TDS / advance recovery
 *             / penalty / other deductions → net payable.
 *   Pay       record payments against the net payable until the balance clears.
 *   Payable   everything certified and still owed, largest balance first.
 *
 * Shares the Builder-mode flag (window.builderNavVisible). Data (synced):
 * state.contractorBills. Rules: certCalc.js. Additive — no contractor-flow change.
 */
import { state, saveAllData } from './state.js';
import { showToast, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import * as C from './certCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const save = () => { saveAllData(); setTimeout(() => window.renderContractorBills?.(), 0); };
const touch = r => { r.updatedAt = new Date().toISOString(); try { window.stampUpdate?.(r); } catch {} return r; };
const modal = (title, html, label, fn, width = 560) => { window._cbOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._cbOk()' : '' }); };
const opts = (list, sel) => list.map(x => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
const bills = () => arr('contractorBills').filter(b => !b.deleted);
const billBy = id => arr('contractorBills').find(b => b.id === id);
const isFull = () => { try { return ['Admin', 'CEO', 'Owner'].includes(getCurrentUser()?.role); } catch { return false; } };
const contractors = () => [...new Set(bills().map(b => b.contractor?.name).filter(Boolean))];
const projectsOf = () => [...new Set(bills().map(b => b.project).filter(Boolean))];
const STATUS_BADGE = { Received: '', 'Under review': 'warn', Certified: 'ok', Paid: 'ok', Rejected: 'bad' };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};

let _tab = 'bills', _bill = '', _status = 'all', _ctr = 'all', _q = '';

export function renderContractorBills() {
  const root = document.getElementById('contractorBillsRoot'); if (!root) return;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._cbTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp cr">
    <header class="sp-head"><div><h2>Contractor Bills</h2><small>Certify RA bills you receive — claimed vs certified, deductions, net payable</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('bills', 'Bills')}${tab('payable', 'Payable')}</div>
    <div>${({ bills: billsTab, payable: payableTab }[_tab] || billsTab)()}</div></div>`;
}
window.renderContractorBills = renderContractorBills;
window._cbTab = k => { _tab = k; _bill = ''; renderContractorBills(); };
window._cbBack = () => { if (_bill) { _bill = ''; renderContractorBills(); return true; } return false; };
window._cbSet = (k, val) => { if (k === 'status') _status = val; if (k === 'ctr') _ctr = val; if (k === 'q') _q = val; renderContractorBills(); };
window._cbOpen = id => { _tab = 'bills'; _bill = id; renderContractorBills(); window.scrollTo?.(0, 0); };

/* ── Bills ────────────────────────────────────────────────────────────────── */
function billsTab() {
  if (_bill) return billDetail(billBy(_bill));
  const S = C.certSummary(bills());
  const q = _q.toLowerCase();
  const L = bills().filter(b => (_status === 'all' || b.status === _status) && (_ctr === 'all' || b.contractor?.name === _ctr)
    && (!q || `${b.contractor?.name || ''} ${b.project || ''} ${b.billNo || ''} ${b.raNumber || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => String(b.billDate || '').localeCompare(String(a.billDate || '')));
  return `<div class="cc-kpis"><div class="cc-kpi ${S.toReview ? 'warn' : ''}"><small>Bills</small><b>${S.total}</b><span>${S.toReview} to review</span></div>
      <div class="cc-kpi"><small>Claimed</small><b>${money(S.claimed)}</b></div>
      <div class="cc-kpi ok"><small>Net payable (certified)</small><b>${money(S.net)}</b></div>
      <div class="cc-kpi ${S.outstanding ? 'warn' : ''}"><small>Outstanding</small><b>${money(S.outstanding)}</b><span>${money(S.paid)} paid</span></div></div>
    <div class="iv-bar"><label class="sp-f"><span>Status</span><select onchange="window._cbSet('status', this.value)"><option value="all"${_status === 'all' ? ' selected' : ''}>All</option>${C.CERT_STATUS.map(s => `<option${_status === s ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      ${contractors().length ? `<label class="sp-f"><span>Contractor</span><select onchange="window._cbSet('ctr', this.value)"><option value="all"${_ctr === 'all' ? ' selected' : ''}>All</option>${contractors().map(c => `<option${_ctr === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
      <label class="sp-f"><span>Search</span><input type="search" value="${esc(_q)}" placeholder="Contractor, RA no, project" onchange="window._cbSet('q', this.value)"></label></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._cbBill()">+ New bill</button><button type="button" class="sp-btn ghost" onclick="window._cbXls()">⬇ Excel</button></div>
    ${L.length ? L.map(b => { const cert = C.PAYABLE_STATUSES.includes(b.status), bal = C.balancePayable(b);
      return `<button type="button" class="sp-card md-m" onclick="window._cbOpen('${b.id}')"><div class="sp-card-t"><b>${esc(b.contractor?.name || 'Contractor')}${b.raNumber ? ' · RA ' + esc(b.raNumber) : ''}${b.billNo ? ' · ' + esc(b.billNo) : ''}</b><span class="sp-badge ${STATUS_BADGE[b.status] || ''}">${esc(b.status)}</span></div>
      <small>${esc(b.project || '')}${b.billDate ? ' · ' + nice(b.billDate) : ''} · claimed <b>${money(b.claimed)}</b></small>
      ${cert ? `<small>Net payable ${money(C.netPayable(b))} · paid ${money(C.paidTotal(b))}${bal > 0 ? ` · <b class="iv-warn">due ${money(bal)}</b>` : ' · <b class="iv-ok">cleared</b>'}</small>` : ''}</button>`; }).join('')
    : `<div class="sp-empty"><b>No bills yet</b><p>Add the RA bills your contractors raise — claimed amount, RA number and project — then certify the payable amount and record payments.</p></div>`}`;
}
window._cbBill = id => {
  const b = id ? billBy(id) : null;
  modal(b ? 'Edit bill' : 'New contractor bill', `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Contractor *</span><input id="cbCn" list="cbCtrs" value="${esc(b?.contractor?.name || '')}" placeholder="M/s Sharma Constructions"><datalist id="cbCtrs">${contractors().map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      <label class="sp-f"><span>Phone</span><input id="cbCp" type="tel" inputmode="tel" value="${esc(b?.contractor?.phone || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Project / work</span><input id="cbPr" list="cbProjs" value="${esc(b?.project || '')}" placeholder="Tower A — civil"><datalist id="cbProjs">${projectsOf().map(p => `<option>${esc(p)}</option>`).join('')}</datalist></label>
      <label class="sp-f"><span>RA number</span><input id="cbRa" value="${esc(b?.raNumber || '')}" placeholder="3"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Bill no.</span><input id="cbBn" value="${esc(b?.billNo || '')}"></label>
      <label class="sp-f"><span>Bill date</span><input id="cbBd" type="date" value="${esc(b?.billDate || today())}"></label></div>
    <label class="sp-f"><span>Claimed amount *</span><input id="cbCl" type="number" inputmode="decimal" min="0" value="${esc(b?.claimed ?? '')}"></label>
    <label class="sp-f"><span>Note</span><input id="cbNo" value="${esc(b?.notes || '')}"></label></div>`, b ? 'Save' : 'Add bill', () => {
    const name = v('cbCn'); if (!name) return showToast('Enter the contractor name', 'warning');
    if (N(v('cbCl')) <= 0) return showToast('Enter the claimed amount', 'warning');
    const f = { contractor: { name, phone: v('cbCp') }, project: v('cbPr'), raNumber: v('cbRa'), billNo: v('cbBn'), billDate: v('cbBd') || today(), claimed: N(v('cbCl')), notes: v('cbNo') };
    if (b) { Object.assign(b, f); touch(b); }
    else { const r = { id: uid('cbill'), ...f, status: 'Received', payments: [], createdAt: new Date().toISOString() }; window.stampCreate?.(r); arr('contractorBills').push(r); _bill = r.id; }
    closeFormModal(); save(); showToast('Saved', 'success');
  }, 600);
};
function billDetail(b) {
  if (!b) { _bill = ''; return billsTab(); }
  const d = C.deductionBreakdown(b), net = C.netPayable(b), paid = C.paidTotal(b), bal = C.balancePayable(b);
  const cert = C.PAYABLE_STATUSES.includes(b.status);
  const row = (l, val, neg) => `<div class="iv-row"><span>${l}</span><b>${neg && val ? '− ' : ''}${money(val)}</b></div>`;
  return `<button type="button" class="prw-link" onclick="window._cbBack()">‹ All bills</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(b.contractor?.name || 'Contractor')}${b.raNumber ? ' · RA ' + esc(b.raNumber) : ''}</b><span class="sp-badge ${STATUS_BADGE[b.status] || ''}">${esc(b.status)}</span></div>
      <small>${esc(b.project || '')}${b.billNo ? ' · ' + esc(b.billNo) : ''}${b.billDate ? ' · ' + nice(b.billDate) : ''}${b.contractor?.phone ? ` · <a class="prw-link" href="tel:${esc(b.contractor.phone)}">${esc(b.contractor.phone)}</a>` : ''}</small>
      ${b.certifiedBy ? `<small>Certified by ${esc(b.certifiedBy)}${b.certifiedDate ? ' · ' + nice(b.certifiedDate) : ''}</small>` : ''}${b.notes ? `<small>📝 ${esc(b.notes)}</small>` : ''}</div>
    <div class="sp-card"><h3 class="py-h3" style="margin-top:0">Certification</h3>
      ${row('Claimed', b.claimed)}
      ${row('Certified', C.certifiedBase(b))}
      ${d.retention ? row('Retention', d.retention, true) : ''}
      ${d.tds ? row('TDS', d.tds, true) : ''}
      ${d.advance ? row('Advance recovery', d.advance, true) : ''}
      ${d.penalty ? row('Penalty', d.penalty, true) : ''}
      ${d.other ? row('Other deduction', d.other, true) : ''}
      <div class="iv-row" style="border-top:1px solid #e2e8f0"><span><b>Net payable</b></span><b>${money(net)}</b></div>
      ${cert ? `<div class="iv-row"><span>Paid</span><b>${money(paid)}</b></div><div class="iv-row"><span><b>Balance payable</b></span><b class="${bal ? 'iv-warn' : 'iv-ok'}">${money(bal)}</b></div>` : ''}</div>
    <div class="pr-actions">
      ${b.status !== 'Rejected' ? `<button type="button" class="sp-btn" onclick="window._cbCertify('${b.id}')">${cert ? 'Revise certification' : 'Review &amp; certify'}</button>` : ''}
      ${cert ? `<button type="button" class="sp-btn" onclick="window._cbPay('${b.id}')">+ Record payment</button>` : ''}
      ${b.status === 'Received' ? `<button type="button" class="sp-btn ghost" onclick="window._cbStatus('${b.id}','Under review')">Mark under review</button>` : ''}
      ${b.status !== 'Rejected' && !cert && isFull() ? `<button type="button" class="sp-btn ghost" onclick="window._cbStatus('${b.id}','Rejected')">Reject</button>` : ''}
      ${b.status === 'Rejected' ? `<button type="button" class="sp-btn ghost" onclick="window._cbStatus('${b.id}','Received')">Reopen</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._cbBill('${b.id}')">Edit</button>${isFull() ? `<button type="button" class="sp-btn ghost" onclick="window._cbDel('${b.id}')">Delete</button>` : ''}</div>
    ${cert ? `<h3 class="py-h3">Payments</h3>
    ${(b.payments || []).length ? [...b.payments].sort((a, c) => String(c.date).localeCompare(String(a.date))).map(p => `<div class="iv-row"><span><b>${money(p.amount)}</b> · ${nice(p.date)}<br><small>${esc(p.mode || '')}${p.ref ? ' · ' + esc(p.ref) : ''}${p.by ? ' · ' + esc(p.by) : ''}</small></span><button type="button" class="sp-btn sm ghost" onclick="window._cbPayDel('${b.id}','${p.id}')">Remove</button></div>`).join('') : '<p class="sp-note">No payments recorded yet.</p>'}` : ''}`;
}
window._cbCertify = id => {
  if (!isFull()) return showToast('Only an owner/admin can certify a bill', 'warning');
  const b = billBy(id); if (!b) return;
  modal(`Certify · ${b.contractor?.name || 'bill'}`, `<div class="sp-form">
    <label class="sp-f"><span>Certified amount *</span><input id="cbcA" type="number" inputmode="decimal" min="0" value="${esc(b.certified || b.claimed || '')}"><small class="sp-note">Claimed: ${money(b.claimed)}</small></label>
    <div class="sp-2"><label class="sp-f"><span>Retention %</span><input id="cbcR" type="number" inputmode="decimal" min="0" value="${esc(b.retentionPct ?? '')}" placeholder="5"></label>
      <label class="sp-f"><span>TDS %</span><input id="cbcT" type="number" inputmode="decimal" min="0" value="${esc(b.tdsPct ?? '')}" placeholder="2"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Advance recovery</span><input id="cbcAd" type="number" inputmode="decimal" min="0" value="${esc(b.advanceRecovery ?? '')}"></label>
      <label class="sp-f"><span>Penalty</span><input id="cbcP" type="number" inputmode="decimal" min="0" value="${esc(b.penalty ?? '')}"></label></div>
    <label class="sp-f"><span>Other deduction</span><input id="cbcO" type="number" inputmode="decimal" min="0" value="${esc(b.otherDeduction ?? '')}"></label></div>`, 'Certify', () => {
    const c = N(v('cbcA')); if (c <= 0) return showToast('Enter the certified amount', 'warning');
    b.certified = c; b.retentionPct = N(v('cbcR')); b.tdsPct = N(v('cbcT')); b.advanceRecovery = N(v('cbcAd')); b.penalty = N(v('cbcP')); b.otherDeduction = N(v('cbcO'));
    if (!C.PAYABLE_STATUSES.includes(b.status)) { b.status = 'Certified'; b.certifiedBy = who(); b.certifiedDate = today(); }
    touch(b); closeFormModal(); save(); showToast(`Certified — net payable ${money(C.netPayable(b))}`, 'success');
  }, 600);
};
window._cbPay = id => {
  const b = billBy(id); if (!b) return;
  const bal = C.balancePayable(b);
  modal(`Payment · ${b.contractor?.name || 'bill'}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Amount *</span><input id="cbpA" type="number" inputmode="decimal" min="0" value="${esc(bal || '')}"></label><label class="sp-f"><span>Date</span><input id="cbpD" type="date" value="${today()}" max="${today()}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Mode</span><select id="cbpM">${opts(C.PAY_MODES, 'Bank transfer')}</select></label><label class="sp-f"><span>Reference</span><input id="cbpR" placeholder="UTR / cheque no."></label></div>
    <p class="sp-note">Balance payable: <b>${money(bal)}</b></p></div>`, 'Record', () => {
    const amt = N(v('cbpA')); if (amt <= 0) return showToast('Enter the amount paid', 'warning');
    (b.payments ||= []).push({ id: uid('cpay'), date: v('cbpD') || today(), amount: amt, mode: v('cbpM'), ref: v('cbpR'), by: who() });
    if (C.balancePayable(b) <= 0 && b.status === 'Certified') b.status = 'Paid';
    touch(b); closeFormModal(); save(); showToast('Payment recorded', 'success');
  });
};
window._cbStatus = (id, s) => {
  const b = billBy(id); if (!b) return;
  if (s === 'Rejected' && !isFull()) return showToast('Only an owner/admin can reject a bill', 'warning');
  if (s === 'Rejected' && !confirm('Reject this bill? It stays on record but is excluded from payable totals.')) return;
  b.status = s; touch(b); save();
};
window._cbPayDel = (id, pid) => { const b = billBy(id); if (!b || !confirm('Remove this payment?')) return; b.payments = (b.payments || []).filter(p => p.id !== pid); if (b.status === 'Paid' && C.balancePayable({ ...b, status: 'Certified' }) > 0) b.status = 'Certified'; touch(b); save(); };
window._cbDel = id => { if (!isFull()) return showToast('Only an owner/admin can delete a bill', 'warning'); const b = billBy(id); if (!b || !confirm('Delete this bill?')) return; b.deleted = true; touch(b); _bill = ''; save(); };

/* ── Payable (certified & still owed) ─────────────────────────────────────── */
function payableTab() {
  const L = bills().filter(b => C.balancePayable(b) > 0).sort((a, b) => C.balancePayable(b) - C.balancePayable(a));
  const tot = L.reduce((s, b) => s + C.balancePayable(b), 0);
  return `<div class="cc-kpis"><div class="cc-kpi ${tot ? 'warn' : 'ok'}"><small>Total payable</small><b>${money(tot)}</b><span>${L.length} bill${L.length === 1 ? '' : 's'} owed</span></div></div>
    ${L.length ? L.map(b => `<div class="sp-card md-m"><div class="sp-card-t"><b>${esc(b.contractor?.name || 'Contractor')}${b.raNumber ? ' · RA ' + esc(b.raNumber) : ''}</b><span class="sp-badge warn">${money(C.balancePayable(b))}</span></div>
      <small>${esc(b.project || '')} · net ${money(C.netPayable(b))} · paid ${money(C.paidTotal(b))}${b.contractor?.phone ? ` · <a class="prw-link" href="tel:${esc(b.contractor.phone)}">${esc(b.contractor.phone)}</a>` : ''}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._cbPay('${b.id}')">+ Record payment</button><button type="button" class="sp-btn sm ghost" onclick="window._cbOpen('${b.id}')">Open</button></div></div>`).join('')
    : `<div class="sp-empty"><b>Nothing payable</b><p>Certified bills with a balance show here, largest first. Certify a received bill to start tracking what you owe.</p></div>`}`;
}

window._cbXls = () => xlsx([['Contractor', 'Project', 'RA', 'Bill no', 'Date', 'Claimed', 'Certified', 'Retention', 'TDS', 'Advance', 'Penalty', 'Other', 'Net payable', 'Paid', 'Balance', 'Status'],
  ...bills().map(b => { const d = C.deductionBreakdown(b); return [b.contractor?.name || '', b.project || '', b.raNumber || '', b.billNo || '', b.billDate || '', N(b.claimed), C.certifiedBase(b), d.retention, d.tds, d.advance, d.penalty, d.other, C.netPayable(b), C.paidTotal(b), C.balancePayable(b), b.status]; })], 'Contractor bills', `Contractor_bills_${today()}.xlsx`, [22, 16, 5, 12, 11, 12, 12, 10, 9, 10, 9, 9, 13, 12, 12, 12]);
