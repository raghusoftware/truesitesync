/**
 * labourMasterBiz.js — Business → Labour Master (view `labourMasterView`, root #lmRoot).
 *
 * Every worker across all sites in one list, filtered by site, trade, contractor,
 * rate approval, PPE and status, with search. From here a rate is approved (one or
 * all shown), PPE issued, a worker edited or their profile opened. Adding a worker
 * still happens inside a site (the worker belongs to that site).
 *
 * Rules: labourMasterCalc.js (tested). Writes go through the existing Labour
 * functions (approveLabourRate(s), openLabourModal, worker profile PPE) — nothing new is stored.
 */
import { state } from './state.js';
import { showToast, mobileSaveXLSX } from './utils.js';
import { masterRows, filterMaster, masterSummary, filterOptions } from './labourMasterCalc.js?v=1.0.1';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cur = () => { try { return window.getCurrencySymbol?.() || '₹'; } catch { return '₹'; } };
const money = v => cur() + (Math.round((+v || 0) * 100) / 100).toLocaleString('en-IN');
const canApprove = () => (window.getCurrentUser?.()?.role === 'Admin') || !!window.rbacCan?.('edit', 'labourView');

const EMPTY = { q: '', site: '', trade: '', contractor: '', rate: 'all', ppe: 'all', tools: 'all', status: 'active' };
const F = { ...EMPTY };
function _root() { return document.getElementById('lmRoot'); }
function _re() { if (_root() && !document.getElementById('labourMasterView')?.classList.contains('hide')) renderLabourMasterBiz(); }
window._lmRefresh = _re;
/** Open Labour Master, optionally pre-filtered (e.g. { rate: 'pending' } from a notification). */
window._lmOpen = (f = {}) => { Object.assign(F, EMPTY, f); window.switchView?.('labourMasterView'); };
window._lmSet = (k, v) => { F[k] = v; _re(); };
window._lmSearch = (v) => {
  F.q = v; _re();
  const i = document.getElementById('lmQ');
  if (i) { i.focus(); i.setSelectionRange(v.length, v.length); }
};
window._lmReset = () => { Object.assign(F, EMPTY); _re(); };

const _shown = () => filterMaster(masterRows(state), F);

export function renderLabourMasterBiz() {
  const root = _root(); if (!root) return;
  const all = masterRows(state);
  const shown = filterMaster(all, F);
  const sum = masterSummary(filterMaster(all, { status: F.status }));
  const o = filterOptions(all);
  const sel = (k, label, opts, anyLabel) => `<label class="sp-f">${label}<select onchange="window._lmSet('${k}',this.value)">
      <option value="">${anyLabel}</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${F[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const seg = (k, opts) => `<div class="pr-seg" role="group">${opts.map(([v, t]) => `<button type="button" class="${F[k] === v ? 'on' : ''}" onclick="window._lmSet('${k}','${v}')">${t}</button>`).join('')}</div>`;
  const kpi = (n, label, k, v, warn) => `<button type="button" class="lm-kpi${warn && n ? ' warn' : ''}${F[k] === v ? ' on' : ''}" onclick="window._lmSet('${k}','${F[k] === v ? 'all' : v}')"><b>${n}</b><span>${label}</span></button>`;
  const pendingShown = shown.filter(r => r.rate === 'pending').length;
  const filtered = F.q || F.site || F.trade || F.contractor || F.rate !== 'all' || F.ppe !== 'all' || F.tools !== 'all';
  const ppeOpts = [['all', 'Any'], ['out', 'With worker'], ['returned', 'All returned'], ['none', 'Not given']];
  const opt = (k, opts) => opts.map(([v, t]) => `<option value="${v}" ${F[k] === v ? 'selected' : ''}>${t}</option>`).join('');

  root.innerHTML = `<div class="sp lm">
    <header class="sp-head"><div><h2>Labour Master</h2><small>All workers across your sites · ${sum.total} ${F.status === 'left' ? 'settled' : F.status === 'all' ? 'in total' : 'working'}${F.status === 'left' ? '' : ' · ' + money(sum.dayBill) + ' / day'}</small></div>
      <button type="button" class="sp-btn ghost sm" onclick="window._lmExcel()">⬇ Excel</button></header>
    <div class="lm-kpis">
      ${kpi(sum.pending, 'Rate pending', 'rate', 'pending', true)}
      ${kpi(sum.approved, 'Rate approved', 'rate', 'approved')}
      ${kpi(sum.ppeOut, 'PPE with worker', 'ppe', 'out')}
      ${kpi(sum.noPpe, 'No PPE given', 'ppe', 'none', true)}
    </div>
    <label class="sp-f"><input id="lmQ" type="search" placeholder="Search name, code, trade, phone, site…" value="${esc(F.q)}" oninput="window._lmSearch(this.value)"></label>
    <div class="lm-filters">
      ${sel('site', 'Site', o.sites, 'All sites')}
      ${sel('trade', 'Trade', o.trades, 'All trades')}
      ${sel('contractor', 'Contractor', [['-', 'Direct (no contractor)'], ...o.contractors], 'Any')}
      <label class="sp-f">PPE<select onchange="window._lmSet('ppe',this.value)">${opt('ppe', ppeOpts)}</select></label>
      <label class="sp-f">Tools<select onchange="window._lmSet('tools',this.value)">${opt('tools', [['all', 'Any'], ['with', 'Has tools now'], ['none', 'No tools']])}</select></label>
    </div>
    <div class="lm-bar">${seg('rate', [['all', 'All rates'], ['pending', '⏳ Pending'], ['approved', '✓ Approved']])}${seg('status', [['active', 'Working'], ['left', 'Settled'], ['all', 'All']])}</div>
    ${(pendingShown > 1 && canApprove()) ? `<button type="button" class="sp-btn wide" onclick="window._lmApproveAll()">✓ Approve all ${pendingShown} pending rates shown</button>` : ''}
    ${shown.length ? `<div class="sp-list">${shown.slice(0, 300).map(_card).join('')}</div>${shown.length > 300 ? `<p class="sp-note">Showing 300 of ${shown.length} — narrow the filters to see the rest.</p>` : ''}`
      : `<div class="sp-empty"><b>${all.length ? 'No workers match' : 'No labour added yet'}</b><span>${all.length ? 'Change or clear the filters.' : 'Add workers from a site: Sites → open a site → Attendance → Add.'}</span>${filtered ? '<button type="button" class="sp-btn ghost sm" onclick="window._lmReset()">Clear filters</button>' : ''}</div>`}
  </div>`;
}
window.renderLabourMasterBiz = renderLabourMasterBiz;

function _card(r) {
  const w = r.w;
  const avatar = w.photo ? `<img src="${esc(w.photo)}" alt="">` : `<span>${esc((r.name || '?').charAt(0).toUpperCase())}</span>`;
  const rateBadge = r.rate === 'approved' ? '<span class="sp-badge ok">✓ Rate approved</span>' : '<span class="sp-badge warn">⏳ Rate pending</span>';
  const ppeBadge = r.ppe === 'out' ? `<span class="sp-badge done">🦺 PPE ${money(r.ppeValue)}</span>` : r.ppe === 'returned' ? '<span class="sp-badge">PPE returned</span>' : '<span class="sp-badge bad">No PPE</span>';
  const toolBadge = r.tools.length ? `<span class="sp-badge done" title="${esc(r.tools.join(', '))}">🔧 ${r.tools.length} tool${r.tools.length === 1 ? '' : 's'}</span>` : '';
  const meta = [r.code, r.trade, r.site, r.contractor && '🧑‍🔧 ' + r.contractor, !r.active && (w.status || 'Settled')].filter(Boolean).map(esc).join(' · ');
  const who = r.rate === 'approved'
    ? (w.rateApprovedByName ? `Approved by ${esc(w.rateApprovedByName)}` : '')
    : (w.rateEnteredByName ? `Entered by ${esc(w.rateEnteredByName)}` : '');
  return `<div class="sp-card lm-card">
    <button type="button" class="lm-main" onclick="window._lmProfile('${r.id}')">
      <div class="lm-av">${avatar}</div>
      <div class="lm-txt"><b>${esc(r.name || 'Worker')}</b><small>${meta}</small></div>
      <div class="lm-rate"><b>${money(r.dayRate)}</b><small>/ day</small></div>
    </button>
    <div class="lm-badges">${rateBadge}${ppeBadge}${toolBadge}${who ? `<small>${who}</small>` : ''}</div>
    <div class="lm-acts">
      ${r.rate === 'pending' && canApprove() ? `<button type="button" class="sp-btn sm" onclick="window._lmApprove('${r.id}')">✓ Approve rate</button>` : ''}
      ${r.active ? `<button type="button" class="sp-btn ghost sm" onclick="window._lmPpe('${r.id}')">🦺 Issue PPE</button>` : ''}
      <button type="button" class="sp-btn ghost sm" onclick="window._lmHistory('${r.id}')">🕑 History</button>
      <button type="button" class="sp-btn ghost sm" onclick="window.openLabourModal?.('${r.id}')">✏️ Edit</button>
    </div>
  </div>`;
}

window._lmProfile = (id) => window.openWorkerProfile?.(id);
/** Profile scrolled to its History timeline. */
window._lmHistory = (id) => {
  window.openWorkerProfile?.(id);
  setTimeout(() => document.getElementById('wpHistory')?.scrollIntoView({ block: 'start' }), 60);
};
window._lmPpe = (id) => { window.openWorkerProfile?.(id); setTimeout(() => window._wpPpeIssue?.(), 60); };
window._lmApprove = (id) => window.approveLabourRate?.(id);
window._lmApproveAll = function () {
  if (!canApprove()) return showToast('You do not have permission to approve rates', 'error');
  const ids = _shown().filter(r => r.rate === 'pending').map(r => r.id);
  if (!ids.length) return;
  if (!confirm(`Approve the day rate of ${ids.length} worker${ids.length === 1 ? '' : 's'}?`)) return;
  window.approveLabourRates?.(ids);
};

window._lmExcel = function () {
  if (!window.XLSX) { showToast('Excel library still loading — try again in a moment', 'warning'); return; }
  const aoa = [['Code', 'Name', 'Trade', 'Phone', 'Site', 'Contractor', 'Day rate', 'Rate status', 'Entered by', 'Approved by', 'PPE', 'PPE value with worker', 'Tools in hand', 'Status']];
  _shown().forEach(r => aoa.push([r.code, r.name, r.trade, r.phone, r.site, r.contractor, r.dayRate, r.rate === 'approved' ? 'Approved' : 'Pending',
    r.w.rateEnteredByName || '', r.w.rateApprovedByName || '', { out: 'With worker', returned: 'Returned', none: 'Not given' }[r.ppe], r.ppeValue, r.tools.join(', '), r.w.status || 'Active']));
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet(aoa), 'Labour Master');
  mobileSaveXLSX(wb, `Labour_Master_${new Date().toISOString().slice(0, 10)}.xlsx`);
};
