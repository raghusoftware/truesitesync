/**
 * inventoryDesk.js — 📦 Stock Control (Business → Store, and Inventory).
 *
 *   Stock       stock by store with free (= book − reserved) quantity, reorder level / quantity
 *               and barcode per material; record wastage; scan a QR / barcode to find a material.
 *   Reorder     materials at or below their reorder point (after reservations and open
 *               requests) → one tap raises a Material Request in Purchasing.
 *   Reserve     hold stock for a project / task so another site can't take it; issue against it.
 *   Batches     tag receipts with batch / lot and expiry; balance per batch (first-expiry-first-out)
 *               and expiry alerts.
 *   Ageing      FIFO age buckets of what's on the shelf, and dead stock (no outward movement
 *               for N days), with value.
 *   Valuation   stock value as of any date per store, weighted average or FIFO; PDF / Excel.
 *   Reconcile   opening + in − out ± audit = book, against the latest physical count, per material;
 *               and BOQ consumption — theoretical (measured qty × recipe) vs actual issues.
 *   Gate pass   returnable (RGP) and non-returnable (NRGP) passes for material, tools or machines
 *               leaving a store; returns against an RGP; overdue alerts; printable pass.
 *
 * Data (synced): stockReservations, gatePasses; new fields on rawMaterials (reorderLevel,
 * reorderQty, barcode) and inventoryTx (batch, expiry, kind). Rules: inventoryDeskCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol, getAllLocations } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import * as IV from './inventoryDeskCalc.js?v=1.0.0';
import { nextNo } from './procurementCalc.js?v=1.0.0';
import { parseQr } from './mediaCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const myId = () => { try { return getCurrentUser()?.userId || getCurrentUser()?.id || ''; } catch { return ''; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const num = x => (Math.round(N(x) * 1000) / 1000).toLocaleString('en-IN');
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const save = () => { saveAllData(); setTimeout(() => window.renderInventoryDesk?.(), 0); };
const modal = (title, html, label, fn, width = 540) => { window._ivOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._ivOk()' : '' }); };
const mats = () => (state.rawMaterials || []).filter(m => !m.deleted);
const matBy = id => mats().find(m => m.id === id) || (state.rawMaterials || []).find(m => m.id === id);
const stores = () => { try { return getAllLocations(); } catch { return []; } };
const storeName = id => { const l = stores().find(x => x.id === id); return l ? (l.projectName || l.name) : (id ? 'Store' : 'All stores'); };
const tx = () => state.inventoryTx || (state.inventoryTx = []);
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';
const pdfDoc = (o = 'portrait') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};
const storeOpts = (sel, all = false) => (all ? `<option value="">All stores</option>` : '') + stores().map(l => `<option value="${esc(l.id)}"${l.id === sel ? ' selected' : ''}>${esc(l.projectName || l.name)}${l.type === 'Project' ? '' : ' (store)'}</option>`).join('');
const matOpts = sel => `<option value="">Pick material…</option>` + mats().map(m => `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}${m.unit ? ` (${esc(m.unit)})` : ''}</option>`).join('');

let _tab = 'stock', _store = '', _asOf = today(), _method = 'wavg', _deadDays = 90, _q = '', _gp = '';
let _from = today().slice(0, 8) + '01', _to = today(), _recMat = '';
const _storeDefault = () => _store || state.currentProjectId || stores()[0]?.id || '';

/* ── Reminders: expiring batches and overdue returnable passes ──────────────── */
function checkReminders() {
  let changed = false; const d = today();
  arr('gatePasses').forEach(g => {
    if (g.deleted || IV.gpStatus(g, d) !== 'overdue' || g.notifiedOverdue) return;
    g.notifiedOverdue = d; changed = true;
    try { window.notifyOwners?.({ type: 'alert', title: `${g.gpNo} not returned`, body: `${g.party || ''} · was due ${nice(g.expectedReturn)}`, data: { view: 'invDeskView' } }); } catch {}
  });
  tx().forEach(t => {
    if (t.type !== 'IN' || !t.expiry || t.expiryNotified) return;
    if (IV.expiryState(t.expiry, d) === 'ok') return;
    const left = IV.batchBalances(tx(), t.rawMaterialId, t.siteId).find(b => b.batch === t.batch);
    if (!left) return;
    t.expiryNotified = d; changed = true;
    try { window.notifyOwners?.({ type: 'alert', title: `${matBy(t.rawMaterialId)?.name || 'Material'} batch ${t.batch || ''} ${t.expiry < d ? 'expired' : 'expiring'}`, body: `${num(left.qty)} left at ${storeName(t.siteId)} · expiry ${nice(t.expiry)}`, data: { view: 'invDeskView' } }); } catch {}
  });
  if (changed) saveAllData();
}
setTimeout(() => { try { checkReminders(); } catch {} }, 9000);

export function renderInventoryDesk() {
  const root = document.getElementById('ivRoot'); if (!root) return;
  try { checkReminders(); } catch {}
  const reo = reorderRows().length, gpOut = arr('gatePasses').filter(g => !g.deleted && ['open', 'partial', 'overdue'].includes(IV.gpStatus(g, today()))).length;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._ivTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp iv">
    <header class="sp-head"><div><h2>Stock Control</h2><small>Reorder, reservations, batches, ageing, valuation, reconciliation and gate passes</small></div>
      <button type="button" class="sp-btn ghost" onclick="window._ivScan()">⌗ Scan</button></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('stock', 'Stock')}${tab('reorder', 'Reorder' + (reo ? ` (${reo})` : ''))}${tab('res', 'Reserve')}${tab('batch', 'Batches')}${tab('age', 'Ageing')}${tab('val', 'Valuation')}${tab('rec', 'Reconcile')}${tab('gp', 'Gate pass' + (gpOut ? ` (${gpOut})` : ''))}</div>
    <div>${({ stock: stockTab, reorder: reorderTab, res: resTab, batch: batchTab, age: ageTab, val: valTab, rec: recTab, gp: gpTab }[_tab] || stockTab)()}</div></div>`;
}
window.renderInventoryDesk = renderInventoryDesk;
window._ivTab = k => { _tab = k; _gp = ''; renderInventoryDesk(); };
window._ivBack = () => { if (_gp) { _gp = ''; renderInventoryDesk(); return true; } if (_recMat) { _recMat = ''; renderInventoryDesk(); return true; } return false; };
window._ivSet = (k, val) => { ({ store: () => { _store = val; }, asOf: () => { _asOf = val || today(); }, method: () => { _method = val; }, dead: () => { _deadDays = Math.max(1, N(val) || 90); }, q: () => { _q = val; }, from: () => { _from = val; }, to: () => { _to = val; } }[k] || (() => {}))(); renderInventoryDesk(); };

const storeBar = (all = true) => `<div class="iv-bar"><label class="sp-f"><span>Store</span><select onchange="window._ivSet('store', this.value)">${storeOpts(_store, all)}</select></label></div>`;

/* ── Stock ────────────────────────────────────────────────────────────────── */
function stockTab() {
  const q = _q.toLowerCase(), S = _store, res = arr('stockReservations');
  const rows = mats().filter(m => !q || `${m.name} ${m.barcode || ''} ${m.code || ''}`.toLowerCase().includes(q)).map(m => {
    const book = IV.bookStock(tx(), m.id, S), held = IV.reserved(res, m.id, S);
    return { m, book, held, free: Math.round((book - held) * 1000) / 1000, rp: IV.reorderPoint(m) };
  }).filter(r => r.book || r.held || r.rp || q);
  return `${storeBar()}
    <label class="sp-f"><span>Search material or barcode</span><input type="search" value="${esc(_q)}" placeholder="Cement, TMT 12, 8901…" onchange="window._ivSet('q', this.value)"></label>
    ${rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>In stock</th><th>Reserved</th><th>Free</th><th>Reorder at</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td data-l="Material"><b>${esc(r.m.name)}</b>${r.m.barcode ? `<br><small>⌗ ${esc(r.m.barcode)}</small>` : ''}</td>
        <td data-l="In stock">${num(r.book)} ${esc(r.m.unit || '')}</td><td data-l="Reserved">${r.held ? num(r.held) : '—'}</td>
        <td data-l="Free"><b class="${r.free <= 0 ? 'iv-bad' : r.rp && r.free <= r.rp ? 'iv-warn' : ''}">${num(r.free)}</b></td>
        <td data-l="Reorder at">${r.rp ? num(r.rp) + (N(r.m.reorderQty) ? ` → order ${num(r.m.reorderQty)}` : '') : '—'}</td>
        <td data-l=""><div class="iv-acts"><button type="button" class="sp-btn sm ghost" onclick="window._ivMat('${r.m.id}')">Settings</button>${S ? `<button type="button" class="sp-btn sm ghost" onclick="window._ivWaste('${r.m.id}')">Wastage</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div>` : `<div class="sp-empty"><b>No stock${S ? ' in this store' : ''}</b><p>Receive material with a goods receipt, or set a reorder level on a material.</p></div>`}
    ${S ? '' : '<p class="sp-note">Pick a store to record wastage.</p>'}`;
}
window._ivMat = id => {
  const m = matBy(id); if (!m) return;
  modal(`⚙ ${m.name}`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Reorder level (${esc(m.unit || 'qty')})</span><input id="ivRl" type="number" inputmode="decimal" min="0" value="${esc(m.reorderLevel ?? '')}" placeholder="${esc(m.minStock || '')}"></label>
    <label class="sp-f"><span>Reorder quantity</span><input id="ivRq" type="number" inputmode="decimal" min="0" value="${esc(m.reorderQty ?? '')}"></label></div>
    <label class="sp-f"><span>Minimum stock (alert)</span><input id="ivMin" type="number" inputmode="decimal" min="0" value="${esc(m.minStock ?? '')}"></label>
    <label class="sp-f"><span>Barcode / item code</span><input id="ivBc" value="${esc(m.barcode || '')}" placeholder="Scan or type"></label>
    <p class="sp-note">When free stock (in stock − reserved + on order) falls to the reorder level, it shows under Reorder. Leave the level blank to use the minimum stock.</p></div>`, 'Save', () => {
    const bc = v('ivBc');
    if (bc && mats().some(x => x.id !== m.id && String(x.barcode || '') === bc)) return showToast('Another material already has this barcode', 'error');
    Object.assign(m, { reorderLevel: N(v('ivRl')) || '', reorderQty: N(v('ivRq')) || '', minStock: N(v('ivMin')) || 0, barcode: bc, updatedAt: new Date().toISOString() });
    closeFormModal(); save(); showToast('Saved', 'success');
  });
};
window._ivWaste = id => {
  const m = matBy(id), S = _store; if (!m || !S) return;
  const book = IV.bookStock(tx(), id, S);
  modal(`🗑 Wastage · ${m.name}`, `<div class="sp-form"><p class="sp-note">${num(book)} ${esc(m.unit || '')} in ${esc(storeName(S))}.</p>
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="ivWd" type="date" value="${today()}" max="${today()}"></label>
    <label class="sp-f"><span>Quantity (${esc(m.unit || '')})</span><input id="ivWq" type="number" inputmode="decimal" min="0"></label></div>
    <label class="sp-f"><span>Reason</span><select id="ivWr"><option>Damaged</option><option>Spilt / broken</option><option>Expired</option><option>Cutting / offcuts</option><option>Theft / lost</option><option>Other</option></select></label>
    <label class="sp-f"><span>Note</span><input id="ivWn" placeholder="Optional"></label></div>`, 'Record wastage', () => {
    const q = N(v('ivWq')); if (!(q > 0)) return showToast('Enter the quantity', 'warning');
    if (q > IV.bookStock(tx(), id, S, v('ivWd')) + 1e-9) return showToast('More than the stock in this store on that date', 'error');
    tx().push({ id: uid('tx_wst'), kind: 'wastage', date: v('ivWd') || today(), siteId: S, rawMaterialId: id, type: 'OUT', qty: q, rate: IV.weightedAvg(tx(), id, S).rate, ref: `Wastage · ${v('ivWr')}${v('ivWn') ? ' · ' + v('ivWn') : ''}`, by: who() });
    closeFormModal(); save(); showToast('Wastage recorded', 'success');
  });
};

/* ── Scan (QR from Site Photos & QR, or a product barcode) ──────────────────── */
let _scanStream = null, _scanTimer = null;
const _stopScan = () => { try { clearInterval(_scanTimer); _scanStream?.getTracks().forEach(t => t.stop()); } catch {} _scanStream = null; };
window._ivScan = async () => {
  modal('⌗ Scan material', `<div class="sp-form"><video id="ivCam" playsinline muted class="iv-cam"></video>
    <label class="sp-f"><span>Or type the code</span><input id="ivCode" placeholder="TSS:MAT:… or barcode"></label></div>`, 'Find', () => { _stopScan(); window._ivFound(v('ivCode')); });
  try {
    if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) throw 0;
    const det = new window.BarcodeDetector();
    _scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const vid = document.getElementById('ivCam'); vid.srcObject = _scanStream; await vid.play();
    _scanTimer = setInterval(async () => { try { const r = await det.detect(vid); if (r[0]?.rawValue) { const t = r[0].rawValue; _stopScan(); window._ivFound(t); } } catch {} }, 350);
  } catch { const c = document.getElementById('ivCam'); if (c) c.style.display = 'none'; }
};
window._ivFound = code => {
  code = String(code || '').trim(); if (!code) return showToast('Scan or type a code', 'warning');
  const q = parseQr(code);
  const m = q?.kind === 'MAT' ? matBy(q.id) : mats().find(x => String(x.barcode || '') === code || String(x.code || '') === code);
  closeFormModal();
  if (!m) return showToast('No material with this code', 'error');
  window._ivShowMat(m.id);
};
window._ivShowMat = id => {
  const m = matBy(id); if (!m) return;
  const res = arr('stockReservations');
  const rows = stores().map(l => ({ l, book: IV.bookStock(tx(), id, l.id), held: IV.reserved(res, id, l.id) })).filter(r => r.book || r.held);
  modal(`📦 ${m.name}`, `<div class="sp-form">${rows.length ? rows.map(r => `<div class="iv-row"><b>${esc(r.l.projectName || r.l.name)}</b><span>${num(r.book)} ${esc(m.unit || '')}${r.held ? ` · ${num(r.held)} reserved` : ''}</span></div>`).join('') : '<p class="sp-note">No stock in any store.</p>'}
    ${IV.reorderPoint(m) ? `<p class="sp-note">Reorder at ${num(IV.reorderPoint(m))}.</p>` : ''}</div>`, 'Open stock', () => { closeFormModal(); _tab = 'stock'; _q = m.name; _store = ''; window.switchView?.('invDeskView'); renderInventoryDesk(); });
};

/* ── Reorder ──────────────────────────────────────────────────────────────── */
function reorderRows() {
  const onOrder = IV.openRequestQty(arr('materialRequests'));
  (state.purchaseOrders || []).forEach(po => { if (po.deleted || ['closed', 'cancelled', 'received'].includes(String(po.stage || po.status || '').toLowerCase())) return; (po.items || []).forEach(i => { const id = i.rawMatId || i.matId; if (!id) return; const got = (state.grnRecords || []).filter(g => g.poId === po.id && g.matId === id).reduce((s, g) => s + N(g.qty), 0); onOrder[id] = (onOrder[id] || 0) + Math.max(0, N(i.qty) - got); }); });
  return IV.reorderList({ materials: mats(), tx: tx(), reservations: arr('stockReservations'), onOrder, store: _store });
}
function reorderTab() {
  const L = reorderRows();
  return `${storeBar()}
    ${L.length ? `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._ivReorder()">Raise material request for ${L.length} item${L.length > 1 ? 's' : ''}</button></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>In stock</th><th>Reserved</th><th>On order</th><th>Reorder at</th><th>Order</th></tr></thead><tbody>
      ${L.map(r => `<tr><td data-l="Material"><b>${esc(r.m.name)}</b>${r.urgent ? ' <span class="sp-badge bad">Out</span>' : ''}</td><td data-l="In stock">${num(r.book)} ${esc(r.m.unit || '')}</td><td data-l="Reserved">${r.res ? num(r.res) : '—'}</td><td data-l="On order">${r.onOrder ? num(r.onOrder) : '—'}</td><td data-l="Reorder at">${num(r.rp)}</td><td data-l="Order"><b>${num(r.qty)}</b></td></tr>`).join('')}
    </tbody></table></div>
    <p class="sp-note">“On order” counts open material requests and purchase orders not yet received, so nothing is ordered twice.</p>`
    : `<div class="sp-empty"><b>Nothing to reorder</b><p>Set a reorder level on materials under Stock → Settings.</p></div>`}`;
}
window._ivReorder = () => {
  const L = reorderRows(); if (!L.length) return;
  const pid = (state.projects || []).some(p => p.id === _store) ? _store : (state.currentProjectId || (state.projects || [])[0]?.id || '');
  modal('Raise material request', `<div class="sp-form">
    <label class="sp-f"><span>Project</span><select id="ivMrP">${(state.projects || []).map(p => `<option value="${esc(p.id)}"${p.id === pid ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Need by</span><input id="ivMrBy" type="date" value="${new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)}"></label>
    <label class="sp-f"><span>Priority</span><select id="ivMrPri"><option>Normal</option><option>Urgent</option><option>Low</option></select></label></div>
    ${L.map((r, i) => `<label class="sp-f"><span>${esc(r.m.name)} (${esc(r.m.unit || '')})</span><input id="ivMrQ${i}" type="number" inputmode="decimal" min="0" value="${r.qty}"></label>`).join('')}</div>`, 'Submit request', () => {
    const projectId = v('ivMrP'); if (!projectId) return showToast('Pick the project', 'warning');
    const items = L.map((r, i) => ({ id: uid('mri'), matId: r.m.id, name: r.m.name, unit: r.m.unit || '', qty: N(v('ivMrQ' + i)), remarks: 'Reorder' })).filter(i => i.qty > 0);
    if (!items.length) return showToast('Enter at least one quantity', 'warning');
    const m = window.stampCreate ? window.stampCreate({}) : {};
    Object.assign(m, { id: uid('mr'), mrNo: nextNo(arr('materialRequests'), 'mrNo', 'MR-'), date: today(), requestedBy: who(), requestedById: myId(), status: 'submitted', rfqIds: [], projectId, requiredBy: v('ivMrBy'), priority: v('ivMrPri'), purpose: 'Reorder — stock at reorder level', items, source: 'reorder' });
    arr('materialRequests').push(m);
    try { window.notifyOwners?.({ type: 'purchase', title: `Material request ${m.mrNo}`, body: `Reorder · ${items.length} item(s)`, data: { view: 'procurementView' } }); } catch {}
    closeFormModal(); save(); showToast(`${m.mrNo} raised — see Purchasing`, 'success');
  }, 560);
};

/* ── Reservations ─────────────────────────────────────────────────────────── */
function resTab() {
  const L = arr('stockReservations').filter(r => !r.deleted && (!_store || r.storeId === _store)).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || String(a.needBy || '').localeCompare(String(b.needBy || '')));
  const task = id => (state.planActivities || []).find(a => a.id === id)?.name || '';
  return `${storeBar()}<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._ivRes()">+ Reserve stock</button></div>
    ${L.length ? L.map(r => { const m = matBy(r.matId), left = N(r.qty) - N(r.issuedQty);
      return `<div class="sp-card"><div class="sp-card-t"><b>${esc(m?.name || 'Material')} · ${num(r.qty)} ${esc(m?.unit || '')}</b><span class="sp-badge ${r.status === 'active' ? 'warn' : r.status === 'issued' ? 'done' : ''}">${r.status === 'active' ? 'Reserved' : r.status === 'issued' ? 'Issued' : 'Released'}</span></div>
      <small>${esc(storeName(r.storeId))} → ${esc(projName(r.projectId) || '—')}${r.taskId ? ' · ' + esc(task(r.taskId)) : ''} · need by ${nice(r.needBy)} · ${esc(r.by || '')}</small>
      ${N(r.issuedQty) ? `<small>Issued ${num(r.issuedQty)} · ${num(left)} still held</small>` : ''}
      ${r.status === 'active' ? `<div class="iv-acts"><button type="button" class="sp-btn sm" onclick="window._ivResIssue('${r.id}')">Issue</button><button type="button" class="sp-btn sm ghost" onclick="window._ivResRel('${r.id}')">Release</button></div>` : ''}</div>`; }).join('')
    : `<div class="sp-empty"><b>No reservations</b><p>Hold stock for a project or task so another site can’t use it.</p></div>`}`;
}
window._ivRes = () => {
  const S = _storeDefault();
  const tasks = (state.planActivities || []).filter(a => !a.deleted);
  modal('Reserve stock', `<div class="sp-form">
    <label class="sp-f"><span>Material</span><select id="ivRm">${matOpts('')}</select></label>
    <label class="sp-f"><span>From store</span><select id="ivRs">${storeOpts(S)}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Quantity</span><input id="ivRq2" type="number" inputmode="decimal" min="0"></label>
    <label class="sp-f"><span>Need by</span><input id="ivRb" type="date" value="${today()}"></label></div>
    <label class="sp-f"><span>For project</span><select id="ivRp">${(state.projects || []).map(p => `<option value="${esc(p.id)}"${p.id === (state.currentProjectId || '') ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label class="sp-f"><span>Task (optional)</span><select id="ivRt"><option value="">—</option>${tasks.map(a => `<option value="${esc(a.id)}">${esc(projName(a.projectId))} · ${esc(a.name)}</option>`).join('')}</select></label>
    <label class="sp-f"><span>Note</span><input id="ivRn" placeholder="Optional"></label></div>`, 'Reserve', () => {
    const r = { id: uid('res'), matId: v('ivRm'), storeId: v('ivRs'), qty: N(v('ivRq2')), needBy: v('ivRb'), projectId: v('ivRp'), taskId: v('ivRt'), note: v('ivRn'), status: 'active', issuedQty: 0, by: who(), at: new Date().toISOString() };
    if (!r.matId) return showToast('Pick the material', 'warning');
    const err = IV.checkReservation(r, { tx: tx(), reservations: arr('stockReservations') }); if (err) return showToast(err, 'error');
    arr('stockReservations').push(r); closeFormModal(); save(); showToast('Stock reserved', 'success');
  });
};
window._ivResRel = id => { const r = arr('stockReservations').find(x => x.id === id); if (!r) return; r.status = 'released'; r.releasedBy = who(); r.releasedAt = new Date().toISOString(); save(); showToast('Released', 'success'); };
window._ivResIssue = id => {
  const r = arr('stockReservations').find(x => x.id === id); if (!r) return; const m = matBy(r.matId), left = N(r.qty) - N(r.issuedQty);
  modal(`Issue reserved ${m?.name || ''}`, `<div class="sp-form"><div class="sp-2"><label class="sp-f"><span>Quantity</span><input id="ivIq" type="number" inputmode="decimal" min="0" value="${left}"></label>
    <label class="sp-f"><span>Date</span><input id="ivId" type="date" value="${today()}" max="${today()}"></label></div>
    <label class="sp-f"><span>Received by</span><input id="ivIr" placeholder="Name"></label></div>`, 'Issue', () => {
    const q = N(v('ivIq')); if (!(q > 0) || q > left + 1e-9) return showToast(`Enter up to ${num(left)}`, 'warning');
    if (q > IV.bookStock(tx(), r.matId, r.storeId) + 1e-9) return showToast('Not enough stock in the store', 'error');
    tx().push({ id: uid('tx_mi'), kind: 'issue', date: v('ivId') || today(), siteId: r.storeId, rawMaterialId: r.matId, type: 'OUT', qty: q, ref: `Reserved issue → ${projName(r.projectId)}${v('ivIr') ? ' · ' + v('ivIr') : ''}`, reservationId: r.id, projectId: r.projectId });
    IV.drawReservation(r, q); closeFormModal(); save(); showToast('Issued', 'success');
  });
};

/* ── Batches ──────────────────────────────────────────────────────────────── */
function batchTab() {
  const S = _store, d = today();
  const lots = mats().flatMap(m => (S ? [S] : [...new Set(tx().filter(t => t.rawMaterialId === m.id).map(t => t.siteId))]).flatMap(s => IV.batchBalances(tx(), m.id, s).filter(b => b.batch).map(b => ({ ...b, m, s, st: IV.expiryState(b.expiry, d) }))))
    .sort((a, b) => ({ expired: 0, soon: 1, ok: 2, none: 3 }[a.st] - { expired: 0, soon: 1, ok: 2, none: 3 }[b.st]) || String(a.expiry || '9').localeCompare(String(b.expiry || '9')));
  const untagged = tx().filter(t => t.type === 'IN' && !t.batch && (!S || t.siteId === S) && !String(t.id || '').startsWith('tx_mi_') && !String(t.id || '').startsWith('tx_itr_')).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
  const ST = { expired: ['Expired', 'bad'], soon: ['Expiring', 'warn'], ok: ['OK', 'ok'], none: ['No expiry', ''] };
  return `${storeBar()}
    <h3 class="py-h3">Batches in stock</h3>
    ${lots.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>Batch / lot</th><th>Store</th><th>Left</th><th>Expiry</th></tr></thead><tbody>
      ${lots.map(b => `<tr><td data-l="Material">${esc(b.m.name)}</td><td data-l="Batch"><b>${esc(b.batch)}</b></td><td data-l="Store">${esc(storeName(b.s))}</td><td data-l="Left">${num(b.qty)} / ${num(b.received)} ${esc(b.m.unit || '')}</td><td data-l="Expiry">${b.expiry ? nice(b.expiry) : '—'} <span class="sp-badge ${ST[b.st][1]}">${ST[b.st][0]}</span></td></tr>`).join('')}</tbody></table></div>
      <p class="sp-note">Issues use the batch that expires first unless the issue names its own batch.</p>`
    : `<div class="sp-empty"><b>No batches tagged</b><p>Tag receipts below with their batch / lot number and expiry.</p></div>`}
    <h3 class="py-h3">Receipts without a batch</h3>
    ${untagged.length ? untagged.map(t => `<div class="iv-row"><span><b>${esc(matBy(t.rawMaterialId)?.name || 'Material')}</b> · ${num(t.qty)} · ${nice(t.date)}<br><small>${esc(storeName(t.siteId))} · ${esc(t.ref || '')}</small></span><button type="button" class="sp-btn sm ghost" onclick="window._ivTag('${t.id}')">Tag batch</button></div>`).join('') : '<p class="sp-note">All receipts are tagged.</p>'}`;
}
window._ivTag = id => {
  const t = tx().find(x => x.id === id); if (!t) return;
  modal(`Batch · ${matBy(t.rawMaterialId)?.name || ''}`, `<div class="sp-form"><p class="sp-note">${num(t.qty)} received ${nice(t.date)} · ${esc(t.ref || '')}</p>
    <label class="sp-f"><span>Batch / lot no.</span><input id="ivBn" value="${esc(t.batch || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Manufactured</span><input id="ivBm" type="date" value="${esc(t.mfgDate || '')}"></label>
    <label class="sp-f"><span>Expiry / use by</span><input id="ivBe" type="date" value="${esc(t.expiry || '')}"></label></div></div>`, 'Save', () => {
    if (!v('ivBn')) return showToast('Enter the batch number', 'warning');
    if (v('ivBe') && v('ivBm') && v('ivBe') < v('ivBm')) return showToast('Expiry is before manufacture', 'error');
    Object.assign(t, { batch: v('ivBn'), mfgDate: v('ivBm'), expiry: v('ivBe') }); delete t.expiryNotified;
    closeFormModal(); save(); showToast('Batch saved', 'success');
  });
};

/* ── Ageing & dead stock ──────────────────────────────────────────────────── */
function ageTab() {
  const S = _store;
  const rows = mats().map(m => ({ m, b: IV.ageing(tx(), m.id, S, _asOf) })).filter(r => r.b.some(x => x.qty > 0));
  const tot = IV.AGE_BUCKETS.map((_, i) => rows.reduce((s, r) => s + r.b[i].value, 0));
  const dead = IV.deadStock({ materials: mats(), tx: tx(), store: S, asOf: _asOf, days: _deadDays });
  return `<div class="iv-bar">${storeBar().replace(/^<div class="iv-bar">|<\/div>$/g, '')}<label class="sp-f"><span>As of</span><input type="date" value="${_asOf}" onchange="window._ivSet('asOf', this.value)"></label></div>
    <div class="cc-kpis">${IV.AGE_BUCKETS.map((b, i) => `<div class="cc-kpi${i >= 3 && tot[i] > 0 ? ' bad' : ''}"><small>${b[2]}${i ? '' : ''}</small><b>${money(tot[i])}</b></div>`).join('')}</div>
    ${rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th>${IV.AGE_BUCKETS.map(b => `<th>${b[2]}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(r => `<tr><td data-l="Material"><b>${esc(r.m.name)}</b></td>${r.b.map((x, i) => `<td data-l="${IV.AGE_BUCKETS[i][2]}">${x.qty ? `${num(x.qty)}<br><small>${money(x.value)}</small>` : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="sp-empty"><b>No stock on that date</b></div>'}
    <h3 class="py-h3">Dead stock</h3>
    <label class="sp-f iv-inline"><span>No issue for</span><input type="number" min="1" value="${_deadDays}" onchange="window._ivSet('dead', this.value)"><span>days</span></label>
    ${dead.length ? `<div class="sp-warn">${dead.length} item${dead.length > 1 ? 's' : ''} worth ${money(dead.reduce((s, d) => s + d.value, 0))} haven’t moved in ${_deadDays}+ days.</div>
      <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>Qty</th><th>Value</th><th>Last issue</th><th>Idle</th></tr></thead><tbody>
      ${dead.map(d => `<tr><td data-l="Material"><b>${esc(d.m.name)}</b></td><td data-l="Qty">${num(d.qty)} ${esc(d.m.unit || '')}</td><td data-l="Value">${money(d.value)}</td><td data-l="Last issue">${d.last ? nice(d.last) : 'Never'}</td><td data-l="Idle">${d.idle} days</td></tr>`).join('')}</tbody></table></div>
      <p class="sp-note">Move it to a site that needs it (Inventory → Transfer) or sell it off.</p>`
    : `<p class="sp-note">No dead stock — everything moved within ${_deadDays} days.</p>`}
    <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._ivAgeXls()">⬇ Excel</button></div>`;
}
window._ivAgeXls = () => {
  const S = _store, rows = [['Stock ageing', storeName(S), 'As of ' + _asOf], [], ['Material', 'Unit', ...IV.AGE_BUCKETS.flatMap(b => [b[2] + ' qty', b[2] + ' value'])]];
  mats().forEach(m => { const b = IV.ageing(tx(), m.id, S, _asOf); if (b.some(x => x.qty > 0)) rows.push([m.name, m.unit || '', ...b.flatMap(x => [x.qty, Math.round(x.value)])]); });
  rows.push([], ['Dead stock (' + _deadDays + '+ days)'], ['Material', 'Qty', 'Value', 'Last issue', 'Idle days']);
  IV.deadStock({ materials: mats(), tx: tx(), store: S, asOf: _asOf, days: _deadDays }).forEach(d => rows.push([d.m.name, d.qty, Math.round(d.value), d.last || 'Never', d.idle]));
  xlsx(rows, 'Ageing', `Stock_Ageing_${_asOf}.xlsx`, [28, 8, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12]);
};

/* ── Valuation ────────────────────────────────────────────────────────────── */
function valRows() { return IV.valuation({ materials: mats(), tx: tx(), store: _store, asOf: _asOf, method: _method }); }
function valTab() {
  const rows = valRows(), total = rows.reduce((s, r) => s + r.value, 0);
  const perStore = _store ? [] : stores().map(l => ({ l, v: IV.valuation({ materials: mats(), tx: tx(), store: l.id, asOf: _asOf, method: _method }).reduce((s, r) => s + r.value, 0) })).filter(x => Math.abs(x.v) > 0.5);
  return `<div class="iv-bar">${storeBar().replace(/^<div class="iv-bar">|<\/div>$/g, '')}<label class="sp-f"><span>As of</span><input type="date" value="${_asOf}" onchange="window._ivSet('asOf', this.value)"></label>
    <label class="sp-f"><span>Method</span><select onchange="window._ivSet('method', this.value)"><option value="wavg"${_method === 'wavg' ? ' selected' : ''}>Weighted average</option><option value="fifo"${_method === 'fifo' ? ' selected' : ''}>FIFO</option></select></label></div>
    <div class="cc-kpis"><div class="cc-kpi"><small>Stock value</small><b>${money(total)}</b><span>${rows.length} items · ${esc(storeName(_store))}</span></div>
      ${perStore.slice(0, 5).map(x => `<div class="cc-kpi"><small>${esc(x.l.projectName || x.l.name)}</small><b>${money(x.v)}</b></div>`).join('')}</div>
    ${rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>Qty</th><th>Rate</th><th>Value</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td data-l="Material"><b>${esc(r.m.name)}</b></td><td data-l="Qty">${num(r.qty)} ${esc(r.m.unit || '')}</td><td data-l="Rate">${money(r.rate)}</td><td data-l="Value"><b>${money(r.value)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td></td><td></td><td>${money(total)}</td></tr></tfoot></table></div>` : '<div class="sp-empty"><b>No stock on that date</b></div>'}
    <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._ivValPdf()">📄 PDF</button><button type="button" class="sp-btn ghost" onclick="window._ivValXls()">⬇ Excel</button></div>
    <p class="sp-note">Receipts with no rate take the last known rate. Weighted average updates the rate on every receipt; FIFO values what's left at the latest receipt prices.</p>`;
}
window._ivValPdf = () => {
  const rows = valRows(), total = rows.reduce((s, r) => s + r.value, 0), doc = pdfDoc();
  let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Stock Valuation', 14, y + 6); doc.setFont(undefined, 'normal'); doc.setFontSize(9);
  doc.text(`${storeName(_store)} · as of ${nice(_asOf)} · ${_method === 'fifo' ? 'FIFO' : 'Weighted average'}`, 14, y + 12);
  doc.autoTable({ startY: y + 16, head: [['#', 'Material', 'Unit', 'Qty', 'Rate', 'Value']], body: rows.map((r, i) => [i + 1, r.m.name, r.m.unit || '', num(r.qty), plain(r.rate), plain(r.value)]),
    foot: [['', 'Total', '', '', '', plain(total)]], theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [226, 232, 240], textColor: 20 }, footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 10 }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }, showHead: 'everyPage',
    didDrawPage: () => { doc.setFontSize(8); doc.text(`Page ${doc.internal.getNumberOfPages()}`, 196, 290, { align: 'right' }); } });
  mobileSavePDF(doc, `Stock_Valuation_${_asOf}.pdf`);
};
window._ivValXls = () => { const rows = valRows(); xlsx([['Stock valuation', storeName(_store), 'As of ' + _asOf, _method === 'fifo' ? 'FIFO' : 'Weighted average'], [], ['Material', 'Unit', 'Qty', 'Rate', 'Value'], ...rows.map(r => [r.m.name, r.m.unit || '', r.qty, r.rate, Math.round(r.value * 100) / 100]), [], ['Total', '', '', '', Math.round(rows.reduce((s, r) => s + r.value, 0))]], 'Valuation', `Stock_Valuation_${_asOf}.xlsx`, [30, 8, 12, 12, 14]); };

/* ── Reconcile + BOQ consumption ──────────────────────────────────────────── */
function recipeFor(pid) {
  const keys = [(state.clients || []).find(c => c.projectId === pid)?.id, pid].filter(Boolean);
  return code => { for (const k of keys) { const r = state.recipes?.[k]?.[code]; if (r?.ingredients?.length) return r; } return null; };
}
function recTab() {
  const S = _storeDefault();
  const R = mats().map(m => ({ m, r: IV.reconcile({ tx: tx(), matId: m.id, store: S, from: _from, to: _to, audits: state.stockAudits || [] }) })).filter(x => x.r.opening || x.r.inward || x.r.outward || x.r.audit);
  const isProj = (state.projects || []).some(p => p.id === S);
  const C = isProj ? IV.consumption({ measured: IV.measuredByCode(state.sheets || [], S, _from, _to), recipeFor: recipeFor(S), tx: tx(), store: S, from: _from, to: _to, materials: mats() }) : [];
  const STC = { ok: ['On target', 'ok'], over: ['Over-used', 'bad'], under: ['Under-used', 'warn'], no_recipe: ['No recipe', ''] };
  return `<div class="iv-bar"><label class="sp-f"><span>Store</span><select onchange="window._ivSet('store', this.value)">${storeOpts(S)}</select></label>
    <label class="sp-f"><span>From</span><input type="date" value="${_from}" onchange="window._ivSet('from', this.value)"></label><label class="sp-f"><span>To</span><input type="date" value="${_to}" onchange="window._ivSet('to', this.value)"></label></div>
    <h3 class="py-h3">Material reconciliation</h3>
    ${R.length ? `<div class="cc-table-wrap"><table class="cc-tbl iv-rec"><thead><tr><th>Material</th><th>Opening</th><th>In</th><th>Out</th><th>Wastage</th><th>Audit ±</th><th>Book closing</th><th>Physical</th></tr></thead><tbody>
      ${R.map(({ m, r }) => `<tr><td data-l="Material"><b>${esc(m.name)}</b> <small>${esc(m.unit || '')}</small></td><td data-l="Opening">${num(r.opening)}</td>
        <td data-l="In" title="Receipts ${num(r.receipt)} · transfers ${num(r.transfer_in)} · returns ${num(r.return)}">${num(r.inward)}</td>
        <td data-l="Out" title="Issues ${num(r.issue)} · transfers ${num(r.transfer_out)} · auto-consumed ${num(r.consume)}">${num(r.outward - r.wastage)}</td>
        <td data-l="Wastage">${r.wastage ? num(r.wastage) : '—'}</td><td data-l="Audit ±">${r.audit ? num(r.audit) : '—'}</td><td data-l="Book closing"><b>${num(r.closing)}</b></td>
        <td data-l="Physical">${r.physical != null ? `${num(r.physical)} <small>${nice(r.physicalDate)}</small>${r.variance ? ` <span class="sp-badge ${r.variance < 0 ? 'bad' : 'warn'}">${r.variance > 0 ? '+' : ''}${num(r.variance)}</span>` : ''}` : '<small>No count</small>'}</td></tr>`).join('')}</tbody></table></div>
      <p class="sp-note">Book closing = opening + in − out − wastage ± audit adjustments. Physical is the latest count in the period (Inventory → Physical Audit).</p>`
    : '<div class="sp-empty"><b>No movement in this period</b></div>'}
    <h3 class="py-h3">Consumption against BOQ</h3>
    ${!isProj ? '<p class="sp-note">Pick a project store to compare with measured BOQ work.</p>'
      : C.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Material</th><th>Theoretical</th><th>Actual</th><th>Difference</th><th></th></tr></thead><tbody>
      ${C.map(c => `<tr><td data-l="Material"><b>${esc(c.m.name)}</b><br><small>${esc(c.codes.join(', ') || '—')}</small></td><td data-l="Theoretical">${num(c.theo)} ${esc(c.m.unit || '')}</td><td data-l="Actual">${num(c.actual)}</td>
        <td data-l="Difference">${c.diff > 0 ? '+' : ''}${num(c.diff)}${c.pct != null ? ` <small>(${c.pct > 0 ? '+' : ''}${c.pct}%)</small>` : ''}</td><td data-l=""><span class="sp-badge ${STC[c.status][1]}">${STC[c.status][0]}</span></td></tr>`).join('')}</tbody></table></div>
      <p class="sp-note">Theoretical = measured BOQ quantity × the item's recipe (with its wastage %). Actual = issued + wastage − returned at this store. Within ±3% counts as on target.</p>
      <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._ivRecXls()">⬇ Excel</button></div>`
      : '<p class="sp-note">No measured BOQ work with recipes, and no issues, in this period. Add recipes in Estimation → Rate analysis.</p>'}`;
}
window._ivRecXls = () => {
  const S = _storeDefault(), rows = [['Material reconciliation', storeName(S), `${_from} to ${_to}`], [], ['Material', 'Unit', 'Opening', 'Receipts', 'Transfers in', 'Returns', 'Issues', 'Transfers out', 'Auto-consumed', 'Wastage', 'Sales', 'Supplier returns', 'Audit ±', 'Book closing', 'Physical', 'Variance']];
  mats().forEach(m => { const r = IV.reconcile({ tx: tx(), matId: m.id, store: S, from: _from, to: _to, audits: state.stockAudits || [] }); if (r.opening || r.inward || r.outward || r.audit) rows.push([m.name, m.unit || '', r.opening, r.receipt, r.transfer_in, r.return, r.issue, r.transfer_out, r.consume, r.wastage, r.sale, r.vendor_return, r.audit, r.closing, r.physical ?? '', r.variance ?? '']); });
  if ((state.projects || []).some(p => p.id === S)) {
    rows.push([], ['Consumption against BOQ'], ['Material', 'Unit', 'Theoretical', 'Actual', 'Difference', '%', 'BOQ items']);
    IV.consumption({ measured: IV.measuredByCode(state.sheets || [], S, _from, _to), recipeFor: recipeFor(S), tx: tx(), store: S, from: _from, to: _to, materials: mats() }).forEach(c => rows.push([c.m.name, c.m.unit || '', c.theo, c.actual, c.diff, c.pct ?? '', c.codes.join(', ')]));
  }
  xlsx(rows, 'Reconciliation', `Reconciliation_${_from}_${_to}.xlsx`, [28, 8, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 12, 10, 10]);
};

/* ── Gate passes ──────────────────────────────────────────────────────────── */
const GPS = { open: ['Out', 'warn'], partial: ['Part returned', 'warn'], overdue: ['Overdue', 'bad'], closed: ['Returned', 'done'], out: ['Gone out', 'done'], cancelled: ['Cancelled', ''] };
function gpTab() {
  if (_gp) return gpDetail(arr('gatePasses').find(g => g.id === _gp));
  const L = arr('gatePasses').filter(g => !g.deleted && (!_store || g.fromStoreId === _store)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.gpNo).localeCompare(String(a.gpNo)));
  return `${storeBar()}<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._ivGpNew('RGP')">+ Returnable pass</button><button type="button" class="sp-btn ghost" onclick="window._ivGpNew('NRGP')">+ Non-returnable</button></div>
    ${L.length ? L.map(g => { const s = GPS[IV.gpStatus(g, today())]; return `<button type="button" class="sp-card md-m" onclick="window._ivGpOpen('${g.id}')"><div class="sp-card-t"><b>${esc(g.gpNo)} · ${esc(g.party || '')}</b><span class="sp-badge ${s[1]}">${s[0]}</span></div>
      <small>${nice(g.date)} · ${esc(storeName(g.fromStoreId))} · ${(g.items || []).length} item${(g.items || []).length === 1 ? '' : 's'}${g.kind === 'RGP' && g.expectedReturn ? ` · back by ${nice(g.expectedReturn)}` : ''}</small><small>${esc(g.purpose || '')}${g.vehicleNo ? ' · 🚚 ' + esc(g.vehicleNo) : ''}</small></button>`; }).join('')
    : `<div class="sp-empty"><b>No gate passes</b><p>Every material, tool or machine leaving a store should carry one. Returnable passes stay open until it comes back.</p></div>`}`;
}
window._ivGpOpen = id => { _gp = id; renderInventoryDesk(); window.scrollTo?.(0, 0); };
let _gpLines = 0;
const gpLine = i => `<div class="iv-gpl" data-i="${i}"><select class="iv-gm" onchange="this.closest('.iv-gpl').querySelector('.iv-gn').value=this.selectedOptions[0]?.dataset.n||'';this.closest('.iv-gpl').querySelector('.iv-gu').value=this.selectedOptions[0]?.dataset.u||''"><option value="">Other item (type)</option>${mats().map(m => `<option value="${esc(m.id)}" data-n="${esc(m.name)}" data-u="${esc(m.unit || '')}">${esc(m.name)}</option>`).join('')}${(state.toolRegister || []).filter(t => !t.deleted).map(t => `<option value="tool:${esc(t.id)}" data-n="${esc(t.name)}" data-u="nos">🔧 ${esc(t.name)}</option>`).join('')}${(state.equipmentList || []).filter(e => !e.deleted).map(e => `<option value="eq:${esc(e.id)}" data-n="${esc(e.name)}" data-u="nos">🚜 ${esc(e.name)}</option>`).join('')}</select>
  <input class="iv-gn" placeholder="Item"><input class="iv-gq" type="number" inputmode="decimal" min="0" placeholder="Qty"><input class="iv-gu" placeholder="Unit"></div>`;
window._ivGpAdd = () => { document.getElementById('ivGpLines')?.insertAdjacentHTML('beforeend', gpLine(_gpLines++)); };
window._ivGpNew = kind => {
  _gpLines = 1; const S = _storeDefault();
  modal(`${kind === 'RGP' ? 'Returnable' : 'Non-returnable'} gate pass`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="ivGd" type="date" value="${today()}"></label><label class="sp-f"><span>From store</span><select id="ivGs">${storeOpts(S)}</select></label></div>
    <label class="sp-f"><span>To (party / site / person)</span><input id="ivGp" placeholder="e.g. Sharma Engineering, Site B"></label>
    <label class="sp-f"><span>Purpose</span><select id="ivGpu">${(kind === 'RGP' ? ['Repair', 'Testing / calibration', 'Loan to site', 'Job work', 'Hire', 'Other'] : ['Return to supplier', 'Sale / scrap', 'Transfer to site', 'Consumed at another site', 'Other']).map(x => `<option>${x}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Vehicle no.</span><input id="ivGv"></label><label class="sp-f"><span>Driver / carried by</span><input id="ivGdr"></label></div>
    ${kind === 'RGP' ? `<label class="sp-f"><span>Expected back by</span><input id="ivGe" type="date" value="${new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)}"></label>` : ''}
    <label class="sp-f"><span>Ref (challan / PO / return no.)</span><input id="ivGr"></label>
    <label class="iv-chk"><input id="ivGst" type="checkbox"${kind === 'NRGP' ? ' checked' : ''}> Take materials out of this store's stock</label>
    <div id="ivGpLines">${gpLine(0)}</div><button type="button" class="prw-link" onclick="window._ivGpAdd()">+ Add item</button>
    <label class="sp-f"><span>Authorised by</span><input id="ivGa" value="${esc(who())}"></label></div>`, 'Create pass', () => {
    const items = [...document.querySelectorAll('#ivGpLines .iv-gpl')].map(r => { const sel = r.querySelector('.iv-gm').value; return { id: uid('gpi'), ref: sel, matId: sel && !sel.includes(':') ? sel : '', name: r.querySelector('.iv-gn').value.trim(), qty: N(r.querySelector('.iv-gq').value), unit: r.querySelector('.iv-gu').value.trim(), returnedQty: 0 }; }).filter(i => i.name || i.qty);
    if (!v('ivGp')) return showToast('Who is it going to?', 'warning');
    if (!items.length) return showToast('Add at least one item', 'warning');
    const bad = items.find(i => !i.name || !(i.qty > 0)); if (bad) return showToast('Each item needs a name and quantity', 'warning');
    const store = v('ivGs'), date = v('ivGd') || today(), fromStock = !!document.getElementById('ivGst')?.checked;
    if (kind === 'RGP' && v('ivGe') && v('ivGe') < date) return showToast('Return date is before the pass date', 'error');
    if (fromStock) { const short = items.find(i => i.matId && i.qty > IV.bookStock(tx(), i.matId, store) + 1e-9); if (short) return showToast(`${short.name}: only ${num(IV.bookStock(tx(), short.matId, store))} in stock`, 'error'); }
    const g = { id: uid('gp'), gpNo: IV.nextGpNo(arr('gatePasses'), kind), kind, date, fromStoreId: store, party: v('ivGp'), purpose: v('ivGpu'), vehicleNo: v('ivGv'), driver: v('ivGdr'), expectedReturn: kind === 'RGP' ? v('ivGe') : '', ref: v('ivGr'), authorisedBy: v('ivGa'), fromStock, items, returns: [], by: who(), at: new Date().toISOString() };
    if (fromStock) items.filter(i => i.matId).forEach(i => tx().push({ id: uid('tx_gp'), kind: 'gate_out', date, siteId: store, rawMaterialId: i.matId, type: 'OUT', qty: i.qty, rate: IV.weightedAvg(tx(), i.matId, store).rate, ref: `${g.gpNo} → ${g.party}`, gatePassId: g.id }));
    arr('gatePasses').push(g); closeFormModal(); save(); _gp = g.id; showToast(`${g.gpNo} created`, 'success');
  }, 600);
};
function gpDetail(g) {
  if (!g) { _gp = ''; return gpTab(); }
  const st = IV.gpStatus(g, today()), s = GPS[st];
  return `<button type="button" class="prw-link" onclick="window._ivBack()">‹ All gate passes</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(g.gpNo)} · ${IV.GP_KINDS[g.kind]}</b><span class="sp-badge ${s[1]}">${s[0]}</span></div>
      <small>${nice(g.date)} · ${esc(storeName(g.fromStoreId))} → ${esc(g.party)}</small><small>${esc(g.purpose || '')}${g.vehicleNo ? ' · 🚚 ' + esc(g.vehicleNo) : ''}${g.driver ? ' · ' + esc(g.driver) : ''}${g.ref ? ' · Ref ' + esc(g.ref) : ''}</small>
      ${g.kind === 'RGP' ? `<small>Back by ${nice(g.expectedReturn)}</small>` : ''}<small>Authorised by ${esc(g.authorisedBy || g.by || '')}${g.fromStock ? ' · taken out of stock' : ''}</small></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Item</th><th>Qty out</th>${g.kind === 'RGP' ? '<th>Returned</th><th>Still out</th>' : ''}</tr></thead><tbody>
      ${(g.items || []).map(i => `<tr><td data-l="Item"><b>${esc(i.name)}</b></td><td data-l="Qty out">${num(i.qty)} ${esc(i.unit || '')}</td>${g.kind === 'RGP' ? `<td data-l="Returned">${num(i.returnedQty)}</td><td data-l="Still out">${num(N(i.qty) - N(i.returnedQty))}</td>` : ''}</tr>`).join('')}</tbody></table></div>
    ${(g.returns || []).length ? `<h3 class="py-h3">Returns</h3>${g.returns.map(r => `<div class="iv-row"><span>${nice(r.date)} · ${esc(r.by || '')}${r.note ? ' · ' + esc(r.note) : ''}</span><span>${r.lines.map(l => `${esc((g.items || []).find(i => i.id === l.id)?.name || '')} ${num(l.qty)}`).join(', ')}</span></div>`).join('')}` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._ivGpPdf('${g.id}')">🖨 Print pass</button>
      ${g.kind === 'RGP' && ['open', 'partial', 'overdue'].includes(st) ? `<button type="button" class="sp-btn" onclick="window._ivGpRet('${g.id}')">Record return</button>` : ''}
      ${st !== 'cancelled' && !(g.returns || []).length ? `<button type="button" class="sp-btn ghost" onclick="window._ivGpCancel('${g.id}')">Cancel pass</button>` : ''}</div>`;
}
window._ivGpRet = id => {
  const g = arr('gatePasses').find(x => x.id === id); if (!g) return;
  modal(`Return · ${g.gpNo}`, `<div class="sp-form"><label class="sp-f"><span>Date</span><input id="ivRd" type="date" value="${today()}" max="${today()}"></label>
    ${(g.items || []).filter(i => N(i.qty) > N(i.returnedQty)).map(i => `<label class="sp-f"><span>${esc(i.name)} (${num(N(i.qty) - N(i.returnedQty))} out)</span><input data-gpr="${i.id}" type="number" inputmode="decimal" min="0" value="${N(i.qty) - N(i.returnedQty)}"></label>`).join('')}
    <label class="sp-f"><span>Condition / note</span><input id="ivRnote" placeholder="e.g. repaired, 1 damaged"></label></div>`, 'Save return', () => {
    const lines = [...document.querySelectorAll('[data-gpr]')].map(b => ({ id: b.dataset.gpr, qty: N(b.value) }));
    const err = IV.checkGpReturn(g, lines); if (err) return showToast(err, 'error');
    const date = v('ivRd') || today();
    if (date < g.date) return showToast('Return date is before the pass date', 'error');
    lines.forEach(l => { const it = g.items.find(i => i.id === l.id); it.returnedQty = N(it.returnedQty) + l.qty;
      if (g.fromStock && it.matId && l.qty > 0) tx().push({ id: uid('tx_gp'), kind: 'gate_in', date, siteId: g.fromStoreId, rawMaterialId: it.matId, type: 'IN', qty: l.qty, rate: IV.weightedAvg(tx(), it.matId, g.fromStoreId).rate, ref: `${g.gpNo} returned`, gatePassId: g.id }); });
    (g.returns ||= []).push({ date, lines: lines.filter(l => l.qty > 0), note: v('ivRnote'), by: who() });
    closeFormModal(); save(); showToast(IV.gpStatus(g) === 'closed' ? `${g.gpNo} fully returned` : 'Return saved', 'success');
  });
};
window._ivGpCancel = id => {
  const g = arr('gatePasses').find(x => x.id === id); if (!g) return;
  modal(`Cancel ${g.gpNo}?`, `<div class="sp-form"><label class="sp-f"><span>Reason</span><input id="ivCr"></label><p class="sp-note">${g.fromStock ? 'Stock taken out by this pass goes back into the store.' : ''}</p></div>`, 'Cancel pass', () => {
    if (!v('ivCr')) return showToast('Give a reason', 'warning');
    state.inventoryTx = tx().filter(t => t.gatePassId !== g.id);
    Object.assign(g, { status: 'cancelled', cancelReason: v('ivCr'), cancelledBy: who(), cancelledAt: new Date().toISOString() });
    closeFormModal(); save(); showToast('Cancelled', 'success');
  });
};
window._ivGpPdf = id => {
  const g = arr('gatePasses').find(x => x.id === id); if (!g) return;
  const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc);
  doc.setFillColor(226, 232, 240); doc.rect(14, y + 2, 182, 10, 'FD'); doc.setFontSize(13); doc.setFont(undefined, 'bold');
  doc.text(`${g.kind === 'RGP' ? 'RETURNABLE' : 'NON-RETURNABLE'} GATE PASS`, 105, y + 9, { align: 'center' }); doc.setFont(undefined, 'normal'); doc.setFontSize(9.5);
  const kv = [['Pass no.', g.gpNo], ['Date', nice(g.date)], ['From', storeName(g.fromStoreId)], ['To', g.party], ['Purpose', g.purpose || ''], ['Vehicle', g.vehicleNo || '-'], ['Driver / carried by', g.driver || '-'], ['Ref', g.ref || '-']];
  if (g.kind === 'RGP') kv.push(['Expected back by', nice(g.expectedReturn)]);
  doc.autoTable({ startY: y + 15, body: kv, theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1.2 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42 } } });
  const head = g.kind === 'RGP' ? [['#', 'Item', 'Qty', 'Unit', 'Returned', 'Returned on']] : [['#', 'Item', 'Qty', 'Unit']];
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 3, head, body: (g.items || []).map((i, k) => g.kind === 'RGP' ? [k + 1, i.name, num(i.qty), i.unit || '', N(i.returnedQty) ? num(i.returnedQty) : '', ''] : [k + 1, i.name, num(i.qty), i.unit || '']),
    theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: [226, 232, 240], textColor: 20 }, columnStyles: { 0: { cellWidth: 10 }, 2: { halign: 'right' } } });
  let yy = doc.lastAutoTable.finalY + 8;
  if (g.status === 'cancelled') { doc.setTextColor(185, 28, 28); doc.text(`CANCELLED: ${g.cancelReason || ''}`, 14, yy); doc.setTextColor(0); yy += 6; }
  doc.setFontSize(8.5); doc.text(g.kind === 'RGP' ? 'The above items are sent on a returnable basis and must be returned by the date shown.' : 'The above items are not to be returned.', 14, yy);
  yy = Math.max(yy + 26, 250);
  [['Prepared by', g.by], ['Authorised by', g.authorisedBy], ['Security / gate', ''], ['Received by', '']].forEach(([l, n], i) => { const x = 14 + i * 46; doc.line(x, yy, x + 40, yy); doc.text(l, x, yy + 4); if (n) doc.text(String(n), x, yy - 2); });
  mobileSavePDF(doc, `${g.gpNo}.pdf`);
};
