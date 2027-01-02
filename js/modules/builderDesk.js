/**
 * builderDesk.js — 🏢 Units & Bookings (Builder mode).
 *
 *   Units        inventory of flats / shops / plots: tower, number, type, area, rate,
 *                agreement value and status (Available → Booked → Sold → Registered).
 *   Bookings     assign a buyer to a unit, record the booking amount and agreement value.
 *   Collections  instalment receipts against a booked/sold unit, with balance due and
 *                a collection ledger; a Collections tab lists everything still owed.
 *   Projects     inventory + money roll-up per scheme / tower.
 *
 * Builder mode is a workspace toggle (state.builderMode). It is additive — it does
 * not change the contractor flow. Data (synced): state.units. Rules: builderCalc.js.
 */
import { state, saveAllData } from './state.js';
import { showToast, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import * as B from './builderCalc.js?v=1.0.0';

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
const save = () => { saveAllData(); setTimeout(() => window.renderBuilderDesk?.(), 0); };
const touch = r => { r.updatedAt = new Date().toISOString(); try { window.stampUpdate?.(r); } catch {} return r; };
const modal = (title, html, label, fn, width = 560) => { window._bdOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._bdOk()' : '' }); };
const opts = (list, sel) => list.map(x => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
const units = () => arr('units').filter(u => !u.deleted);
const unitBy = id => arr('units').find(u => u.id === id);
const isFull = () => { try { return ['Admin', 'CEO', 'Owner'].includes(getCurrentUser()?.role); } catch { return false; } };
const projects = () => [...new Set(units().map(u => u.project).filter(Boolean))];
const STATUS_BADGE = { Available: '', Booked: 'warn', Sold: 'ok', Registered: 'ok', Cancelled: 'bad' };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};

let _tab = 'units', _unit = '', _status = 'all', _proj = 'all', _q = '';

// Builder mode shows in the Business menu when the workspace flag is on, or for a
// full-access admin/owner (so they can find and enable it).
if (typeof window !== 'undefined') window.builderNavVisible = () => { try { return state.builderMode === true || isFull(); } catch { return false; } };

export function renderBuilderDesk() {
  const root = document.getElementById('unitsRoot'); if (!root) return;
  const on = state.builderMode === true;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._bdTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp cr">
    <header class="sp-head"><div><h2>Units &amp; Bookings</h2><small>Flats, shops &amp; plots — inventory, buyers and collections</small></div>
      <label class="sp-f" style="flex:0 0 auto"><span>Builder mode</span><button type="button" class="sp-btn ${on ? '' : 'ghost'} sm" onclick="window._bdToggleMode(${on ? 'false' : 'true'})">${on ? 'On' : 'Off'} — ${on ? 'visible to the team' : 'tap to enable'}</button></label></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('units', 'Units')}${tab('collections', 'Collections')}${tab('projects', 'Projects')}</div>
    <div>${({ units: unitsTab, collections: collectionsTab, projects: projectsTab }[_tab] || unitsTab)()}</div></div>`;
}
window.renderBuilderDesk = renderBuilderDesk;
window._bdTab = k => { _tab = k; _unit = ''; renderBuilderDesk(); };
window._bdBack = () => { if (_unit) { _unit = ''; renderBuilderDesk(); return true; } return false; };
window._bdSet = (k, val) => { if (k === 'status') _status = val; if (k === 'proj') _proj = val; if (k === 'q') _q = val; renderBuilderDesk(); };
window._bdOpen = id => { _tab = 'units'; _unit = id; renderBuilderDesk(); window.scrollTo?.(0, 0); };
window._bdToggleMode = on => {
  if (!isFull()) return showToast('Only an owner/admin can switch Builder mode', 'warning');
  state.builderMode = !!on; saveAllData(); renderBuilderDesk();
  showToast(on ? 'Builder mode on — Units & Bookings is now in the Business menu for the team' : 'Builder mode off', 'success');
};

/* ── Units ────────────────────────────────────────────────────────────────── */
function unitsTab() {
  if (_unit) return unitDetail(unitBy(_unit));
  const S = B.builderSummary(units());
  const q = _q.toLowerCase();
  const L = units().filter(u => (_status === 'all' || u.status === _status) && (_proj === 'all' || u.project === _proj)
    && (!q || `${u.project || ''} ${u.tower || ''} ${u.unitNo || ''} ${u.type || ''} ${u.buyer?.name || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => String(a.project || '').localeCompare(String(b.project || '')) || String(a.tower || '').localeCompare(String(b.tower || '')) || String(a.unitNo || '').localeCompare(String(b.unitNo || ''), undefined, { numeric: true }));
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Units</small><b>${S.total}</b><span>${S.available} available · ${S.soldCount} sold</span></div>
      <div class="cc-kpi ok"><small>Sold value</small><b>${money(S.soldValue)}</b></div>
      <div class="cc-kpi"><small>Collected</small><b>${money(S.collected)}</b></div>
      <div class="cc-kpi ${S.outstanding ? 'warn' : ''}"><small>Outstanding</small><b>${money(S.outstanding)}</b></div></div>
    <div class="iv-bar"><label class="sp-f"><span>Status</span><select onchange="window._bdSet('status', this.value)"><option value="all"${_status === 'all' ? ' selected' : ''}>All</option>${B.UNIT_STATUS.map(s => `<option${_status === s ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      ${projects().length ? `<label class="sp-f"><span>Project</span><select onchange="window._bdSet('proj', this.value)"><option value="all"${_proj === 'all' ? ' selected' : ''}>All</option>${projects().map(p => `<option${_proj === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>` : ''}
      <label class="sp-f"><span>Search</span><input type="search" value="${esc(_q)}" placeholder="Unit, tower, buyer" onchange="window._bdSet('q', this.value)"></label></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._bdUnit()">+ Add unit</button><button type="button" class="sp-btn ghost" onclick="window._bdXls()">⬇ Excel</button></div>
    ${L.length ? L.map(u => { const bal = B.balanceDue(u), pct = B.collectedPct(u);
      return `<button type="button" class="sp-card md-m" onclick="window._bdOpen('${u.id}')"><div class="sp-card-t"><b>${esc(u.project ? u.project + ' · ' : '')}${esc(u.tower ? u.tower + '-' : '')}${esc(u.unitNo || 'Unit')}</b><span class="sp-badge ${STATUS_BADGE[u.status] || ''}">${esc(u.status)}</span></div>
      <small>${esc(u.type || '')}${u.area ? ' · ' + esc(u.area) + ' ' + esc(u.areaUnit || 'sq.ft') : ''} · ${money(B.unitValue(u))}${B.SOLD_STATUSES.includes(u.status) && u.buyer?.name ? ' · 👤 ' + esc(u.buyer.name) : ''}</small>
      ${B.SOLD_STATUSES.includes(u.status) ? `<small>Collected ${money(B.collected(u))}${pct != null ? ` (${pct}%)` : ''}${bal > 0 ? ` · <b class="iv-warn">due ${money(bal)}</b>` : ' · <b class="iv-ok">fully paid</b>'}</small>` : ''}</button>`; }).join('')
    : `<div class="sp-empty"><b>No units here</b><p>Add your flats, shops or plots — tower, number, type, area and price — then book buyers and record their payments.</p></div>`}`;
}
window._bdUnit = id => {
  const u = id ? unitBy(id) : null;
  modal(u ? 'Edit unit' : 'Add unit', `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Project / scheme</span><input id="bdPr" list="bdProjs" value="${esc(u?.project || '')}" placeholder="Skyline Residency"><datalist id="bdProjs">${projects().map(p => `<option>${esc(p)}</option>`).join('')}</datalist></label>
      <label class="sp-f"><span>Tower / block</span><input id="bdTw" value="${esc(u?.tower || '')}" placeholder="A"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Unit no. *</span><input id="bdNo" value="${esc(u?.unitNo || '')}" placeholder="A-1203"></label>
      <label class="sp-f"><span>Type</span><input id="bdTy" list="bdTypes" value="${esc(u?.type || '')}" placeholder="2 BHK"><datalist id="bdTypes">${B.UNIT_TYPES.map(t => `<option>${esc(t)}</option>`).join('')}</datalist></label></div>
    <div class="sp-2"><label class="sp-f"><span>Area</span><input id="bdAr" type="number" inputmode="decimal" min="0" value="${esc(u?.area ?? '')}"></label>
      <label class="sp-f"><span>Unit</span><select id="bdAu">${opts(['sq.ft', 'sq.m', 'sq.yd'], u?.areaUnit || 'sq.ft')}</select></label></div>
    <div class="sp-2"><label class="sp-f"><span>Rate (per area unit)</span><input id="bdRt" type="number" inputmode="decimal" min="0" value="${esc(u?.rate ?? '')}"></label>
      <label class="sp-f"><span>Price / agreement value</span><input id="bdPx" type="number" inputmode="decimal" min="0" value="${esc(u?.price ?? '')}" placeholder="blank = area × rate"></label></div>
    <label class="sp-f"><span>Status</span><select id="bdSt">${opts(B.UNIT_STATUS, u?.status || 'Available')}</select></label></div>`, u ? 'Save' : 'Add unit', () => {
    const no = v('bdNo'); if (!no) return showToast('Enter the unit number', 'warning');
    const f = { project: v('bdPr'), tower: v('bdTw'), unitNo: no, type: v('bdTy'), area: N(v('bdAr')), areaUnit: v('bdAu'), rate: N(v('bdRt')), price: N(v('bdPx')), status: v('bdSt') };
    if (u) { Object.assign(u, f); touch(u); }
    else { const r = { id: uid('unit'), ...f, receipts: [], createdAt: new Date().toISOString() }; window.stampCreate?.(r); arr('units').push(r); _unit = r.id; }
    closeFormModal(); save(); showToast('Saved', 'success');
  }, 600);
};
function unitDetail(u) {
  if (!u) { _unit = ''; return unitsTab(); }
  const val = B.unitValue(u), col = B.collected(u), bal = B.balanceDue(u), pct = B.collectedPct(u);
  const sold = B.SOLD_STATUSES.includes(u.status);
  return `<button type="button" class="prw-link" onclick="window._bdBack()">‹ All units</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(u.project ? u.project + ' · ' : '')}${esc(u.tower ? u.tower + '-' : '')}${esc(u.unitNo || 'Unit')}</b><span class="sp-badge ${STATUS_BADGE[u.status] || ''}">${esc(u.status)}</span></div>
      <small>${esc(u.type || '')}${u.area ? ' · ' + esc(u.area) + ' ' + esc(u.areaUnit || 'sq.ft') : ''}${N(u.rate) ? ' @ ' + money(u.rate) : ''} · value <b>${money(val)}</b></small>
      ${u.buyer?.name ? `<small>👤 ${esc(u.buyer.name)}${u.buyer.phone ? ` · <a class="prw-link" href="tel:${esc(u.buyer.phone)}">${esc(u.buyer.phone)}</a> · <a class="prw-link" href="https://wa.me/${esc(String(u.buyer.phone).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1'))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${u.bookingDate ? ' · booked ' + nice(u.bookingDate) : ''}</small>` : ''}
      ${sold ? `<small>Collected <b>${money(col)}</b>${pct != null ? ` (${pct}%)` : ''} of ${money(val)} · ${bal > 0 ? `<b class="iv-warn">balance ${money(bal)}</b>` : '<b class="iv-ok">fully paid</b>'}</small>` : ''}</div>
    <div class="pr-actions">
      ${u.status === 'Available' ? `<button type="button" class="sp-btn" onclick="window._bdBook('${u.id}')">Book buyer</button>` : ''}
      ${sold ? `<button type="button" class="sp-btn" onclick="window._bdPay('${u.id}')">+ Record payment</button>` : ''}
      ${u.status === 'Booked' ? `<button type="button" class="sp-btn ghost" onclick="window._bdStatus('${u.id}','Sold')">Mark sold</button>` : ''}
      ${u.status === 'Sold' ? `<button type="button" class="sp-btn ghost" onclick="window._bdStatus('${u.id}','Registered')">Mark registered</button>` : ''}
      ${sold ? `<button type="button" class="sp-btn ghost" onclick="window._bdStatus('${u.id}','Cancelled')">Cancel booking</button>` : ''}
      ${u.status === 'Cancelled' ? `<button type="button" class="sp-btn ghost" onclick="window._bdStatus('${u.id}','Available')">Reopen</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._bdUnit('${u.id}')">Edit</button>${isFull() ? `<button type="button" class="sp-btn ghost" onclick="window._bdDelUnit('${u.id}')">Delete</button>` : ''}</div>
    ${sold ? `<h3 class="py-h3">Collection ledger</h3>
    ${(u.receipts || []).length ? [...u.receipts].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(r => `<div class="iv-row"><span><b>${money(r.amount)}</b> · ${nice(r.date)}<br><small>${esc(r.mode || '')}${r.milestone ? ' · ' + esc(r.milestone) : ''}${r.ref ? ' · ' + esc(r.ref) : ''}${r.by ? ' · ' + esc(r.by) : ''}</small></span><button type="button" class="sp-btn sm ghost" onclick="window._bdReceiptDel('${u.id}','${r.id}')">Remove</button></div>`).join('') : '<p class="sp-note">No payments recorded yet.</p>'}` : ''}`;
}
window._bdBook = id => {
  const u = unitBy(id); if (!u) return;
  modal(`Book · ${u.unitNo || 'unit'}`, `<div class="sp-form">
    <label class="sp-f"><span>Buyer name *</span><input id="bdBn" value="${esc(u.buyer?.name || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Phone</span><input id="bdBp" type="tel" inputmode="tel" value="${esc(u.buyer?.phone || '')}"></label><label class="sp-f"><span>Email</span><input id="bdBe" type="email" value="${esc(u.buyer?.email || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Booking date</span><input id="bdBd" type="date" value="${esc(u.bookingDate || today())}"></label><label class="sp-f"><span>Agreement value</span><input id="bdBv" type="number" inputmode="decimal" value="${esc(u.agreementValue || B.unitValue(u) || '')}"></label></div>
    <label class="sp-f"><span>Booking amount received now (optional)</span><input id="bdBa" type="number" inputmode="decimal" min="0" placeholder="0"></label></div>`, 'Book', () => {
    const name = v('bdBn'); if (!name) return showToast('Enter the buyer name', 'warning');
    u.buyer = { name, phone: v('bdBp'), email: v('bdBe') }; u.bookingDate = v('bdBd') || today();
    if (N(v('bdBv'))) u.agreementValue = N(v('bdBv'));
    if (u.status === 'Available') u.status = 'Booked';
    const amt = N(v('bdBa'));
    if (amt > 0) { (u.receipts ||= []).push({ id: uid('rcpt'), date: today(), amount: amt, mode: 'Other', milestone: 'Booking', by: who() }); }
    touch(u); closeFormModal(); save(); showToast('Booked', 'success');
  });
};
window._bdPay = id => {
  const u = unitBy(id); if (!u) return;
  const bal = B.balanceDue(u);
  modal(`Payment · ${u.unitNo || 'unit'}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Amount *</span><input id="bdRa" type="number" inputmode="decimal" min="0" value="${esc(bal || '')}"></label><label class="sp-f"><span>Date</span><input id="bdRd" type="date" value="${today()}" max="${today()}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Mode</span><select id="bdRm">${opts(B.PAY_MODES, 'Bank transfer')}</select></label><label class="sp-f"><span>Milestone</span><select id="bdRms">${opts(B.MILESTONES, 'Agreement')}</select></label></div>
    <label class="sp-f"><span>Reference / note</span><input id="bdRr" placeholder="UTR / cheque no."></label>
    <p class="sp-note">Balance before this: <b>${money(bal)}</b></p></div>`, 'Record', () => {
    const amt = N(v('bdRa')); if (amt <= 0) return showToast('Enter the amount received', 'warning');
    (u.receipts ||= []).push({ id: uid('rcpt'), date: v('bdRd') || today(), amount: amt, mode: v('bdRm'), milestone: v('bdRms'), ref: v('bdRr'), by: who() });
    touch(u); closeFormModal(); save(); showToast('Payment recorded', 'success');
  });
};
window._bdStatus = (id, s) => {
  const u = unitBy(id); if (!u) return;
  if (s === 'Cancelled' && !confirm('Cancel this booking? The unit becomes Cancelled (collections stay on record).')) return;
  if (s === 'Available' && u.status === 'Cancelled') { u.buyer = undefined; u.bookingDate = ''; }
  u.status = s; touch(u); save();
};
window._bdReceiptDel = (id, rid) => { const u = unitBy(id); if (!u || !confirm('Remove this payment from the ledger?')) return; u.receipts = (u.receipts || []).filter(r => r.id !== rid); touch(u); save(); };
window._bdDelUnit = id => { if (!isFull()) return showToast('Only an owner/admin can delete a unit', 'warning'); const u = unitBy(id); if (!u || !confirm('Delete this unit? It is removed from inventory.')) return; u.deleted = true; touch(u); _unit = ''; save(); };

/* ── Collections (everything still due) ───────────────────────────────────── */
function collectionsTab() {
  const L = units().filter(u => B.balanceDue(u) > 0).sort((a, b) => B.balanceDue(b) - B.balanceDue(a));
  const totDue = L.reduce((s, u) => s + B.balanceDue(u), 0);
  return `<div class="cc-kpis"><div class="cc-kpi ${totDue ? 'warn' : 'ok'}"><small>Total outstanding</small><b>${money(totDue)}</b><span>${L.length} unit${L.length === 1 ? '' : 's'} with a balance</span></div></div>
    ${L.length ? L.map(u => { const pct = B.collectedPct(u);
      return `<div class="sp-card md-m"><div class="sp-card-t"><b>${esc(u.project ? u.project + ' · ' : '')}${esc(u.tower ? u.tower + '-' : '')}${esc(u.unitNo || 'Unit')}${u.buyer?.name ? ' · ' + esc(u.buyer.name) : ''}</b><span class="sp-badge warn">${money(B.balanceDue(u))}</span></div>
      <small>Value ${money(B.unitValue(u))} · collected ${money(B.collected(u))}${pct != null ? ` (${pct}%)` : ''}${u.buyer?.phone ? ` · <a class="prw-link" href="tel:${esc(u.buyer.phone)}">${esc(u.buyer.phone)}</a>` : ''}</small>
      <div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._bdPay('${u.id}')">+ Record payment</button><button type="button" class="sp-btn sm ghost" onclick="window._bdOpen('${u.id}')">Open</button></div></div>`; }).join('')
    : `<div class="sp-empty"><b>Nothing outstanding</b><p>Every booked unit is fully collected. Amounts due on booked/sold units show up here, largest first.</p></div>`}`;
}

/* ── Projects (inventory + money per scheme) ──────────────────────────────── */
function projectsTab() {
  const rows = B.byProject(units());
  return `<div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._bdXls()">⬇ Excel</button></div>
    ${rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Project</th><th>Units</th><th>Available</th><th>Sold</th><th>Sold value</th><th>Collected</th><th>Outstanding</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td data-l="Project"><b>${esc(r.project)}</b></td><td data-l="Units">${r.total}</td><td data-l="Available">${r.available}</td><td data-l="Sold">${r.sold}</td><td data-l="Sold value">${money(r.soldValue)}</td><td data-l="Collected">${money(r.collected)}</td><td data-l="Outstanding"><b class="${r.outstanding ? 'iv-warn' : ''}">${money(r.outstanding)}</b></td></tr>`).join('')}</tbody></table></div>`
    : `<div class="sp-empty"><b>No projects yet</b><p>Add units under a project / scheme name and the inventory and collection roll-up appears here.</p></div>`}`;
}

window._bdXls = () => xlsx([['Project', 'Tower', 'Unit', 'Type', 'Area', 'Unit', 'Rate', 'Value', 'Status', 'Buyer', 'Phone', 'Booked', 'Collected', 'Balance due'],
  ...units().map(u => [u.project || '', u.tower || '', u.unitNo || '', u.type || '', N(u.area), u.areaUnit || '', N(u.rate), B.unitValue(u), u.status, u.buyer?.name || '', u.buyer?.phone || '', u.bookingDate || '', B.collected(u), B.balanceDue(u)])], 'Units', `Units_${today()}.xlsx`, [18, 8, 12, 10, 9, 7, 11, 14, 11, 18, 13, 11, 13, 13]);
