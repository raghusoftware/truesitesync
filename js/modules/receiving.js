/**
 * receiving.js — Receiving & Returns (view `receivingView`, root #rcvRoot).
 *
 *   Inspection    every goods receipt waiting for QC: accept all, part, or reject — accepted + rejected
 *                 = received, with a reason. Rejected quantity leaves usable stock at once (a stock-out
 *                 entry linked to the GRN) and waits to go back to the supplier.
 *   Short/Excess  PO items where what the site kept differs from what was ordered, plus challans that
 *                 said more than what arrived. Excess → return it or amend the PO; short → open the PO.
 *   Returns       item-wise Return to Vendor (RTV-001…) from goods receipts: rejected quantity (no further
 *                 stock change) or good stock (stock goes down). Optional debit note (lands in Purchase
 *                 Returns, so the supplier's payable drops). A gate-pass style PDF. Cancel reverses it.
 *
 * Rules: receivingCalc.js. Records: grnRecords (inspection fields), purchaseReturns (rtv: true), inventoryTx.
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';
import {
  RETURN_REASONS, QC, grnNetQty, returnable, inspectionErrors, applyInspection, shortExcess, challanShorts,
  rtvErrors, rtvValue, nextRtvNo,
} from './receivingCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const money = v => '₹' + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const qtyS = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const arr = k => (state[k] || (state[k] = []));
const mat = id => arr('rawMaterials').find(m => m.id === id);
const mName = id => mat(id)?.name || id || 'Material';
const unit = id => mat(id)?.unit || '';
const vName = id => arr('vendors').find(v => v.id === id)?.name || 'Supplier';
const projName = id => arr('projects').find(p => p.id === id)?.name || '';
const grnById = id => arr('grnRecords').find(g => g.id === id);
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || 'User'; } catch { return 'User'; } };
const canBuy = () => { try { return isCurrentUserAdmin() || hasAccess('purchaseOrderView') || hasAccess('purchaseReturnView'); } catch { return true; } };
const stageOf = p => p.stage || 'issued';
const INSPECT_REASONS = ['Damaged / broken', 'Wet / moisture', 'Wrong spec / grade', 'Failed test', 'Short weight / count', 'Expired / old stock', 'Other'];

let _scope = '', _tab = 'inspect', _filter = 'pending';
const inScope = r => !_scope || r.projectId === _scope;
const grns = () => arr('grnRecords').filter(inScope);
const rtvs = () => arr('purchaseReturns').filter(r => r.rtv && inScope(r));

function _root() { return document.getElementById('rcvRoot'); }
function _re() { if (_root() && !document.getElementById('receivingView')?.classList.contains('hide')) renderReceiving(); }
window._rvRefresh = _re;
const _refreshAll = () => { _re(); try { window.renderLiveInventory?.(); } catch {} try { window.renderPurchaseOrders?.(); } catch {} try { window.renderPurchaseReturns?.(); } catch {} try { window._renderGRN?.(); } catch {} };

/** Open Receiving & Returns. scope = project id, or '' for all projects. */
window._rvOpen = function (scope = '', tab = 'inspect') { _scope = scope || ''; _tab = tab; window.switchView?.('receivingView'); };
window._rvTab = t => { _tab = t; _re(); };
window._rvFilter = f => { _filter = f; _re(); };

export function renderReceiving() {
  const root = _root(); if (!root) return;
  const pend = grns().filter(g => g.qcStatus === QC.pending).length;
  const se = shortExcess(arr('purchaseOrders').filter(inScope), arr('grnRecords'), { stageOf }).filter(r => !r.closed).length;
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._rvTab('${k}')">${label}${n ? `<span>${n}</span>` : ''}</button>`;
  const body = _tab === 'diff' ? _diffList() : _tab === 'returns' ? _returnList() : _inspectList();
  root.innerHTML = `<div class="sp pr rv"><div class="sp-tabs" role="tablist">${tab('inspect', 'Inspection', pend)}${tab('diff', 'Short / Excess', se)}${tab('returns', 'Returns', 0)}</div>${body}</div>`;
}
window.renderReceiving = renderReceiving;

const _scopeLine = () => _scope ? esc(projName(_scope)) : 'All projects';
const _seg = (cur, opts, fn) => `<div class="pr-seg" role="group">${opts.map(([k, l]) => `<button type="button" class="${cur === k ? 'on' : ''}" onclick="${fn}('${k}')">${l}</button>`).join('')}</div>`;
const QC_CLS = { [QC.pending]: '', [QC.accepted]: 'ok', [QC.partial]: 'bad', [QC.rejected]: 'bad' };

// ── Inspection ────────────────────────────────────────────────────────────
function _inspectList() {
  const all = grns().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const pending = all.filter(g => g.qcStatus === QC.pending);
  const done = all.filter(g => g.inspectedAt || g.rejectedQty > 0);
  const list = _filter === 'done' ? done : _filter === 'all' ? all : pending;
  const card = g => {
    const rt = returnable(g);
    return `<div class="sp-card pr-card"><div class="sp-card-t"><b>${esc(g.grnNo || 'GRN')} · ${esc(mName(g.matId))}</b>
      <span class="sp-badge ${QC_CLS[g.qcStatus] ?? 'ok'}">${esc(g.qcStatus === QC.partial ? `Rejected ${qtyS(g.rejectedQty)}` : g.qcStatus || QC.accepted)}</span>
      <small>${qtyS(g.qty)} ${esc(unit(g.matId))} received ${nice(g.date)} · ${esc(vName(g.supplierId))}${g.poNo ? ' · ' + esc(g.poNo) : ''}${!_scope && g.projectId ? ' · ' + esc(projName(g.projectId)) : ''}</small>
      ${g.rejectedQty > 0 ? `<small>Accepted ${qtyS(grnNetQty({ qty: g.qty, rejectedQty: g.rejectedQty }))} · rejected ${qtyS(g.rejectedQty)} — ${esc(g.rejectReason || '')}${rt.rejected ? ` · <b class="pr-late">${qtyS(rt.rejected)} still at site</b>` : ' · returned'}</small>` : ''}
      ${g.inspectedBy ? `<small>Inspected by ${esc(g.inspectedBy)} · ${nice(g.inspectedAt)}</small>` : ''}</div>
      <div class="pr-actions">${`<button type="button" class="sp-btn ${g.qcStatus === QC.pending ? '' : 'ghost'} sm" onclick="window._rvInspect('${g.id}')">${g.qcStatus === QC.pending ? 'Inspect' : 'Re-inspect'}</button>`}
        ${rt.rejected > 0 && canBuy() ? `<button type="button" class="sp-btn ghost sm" onclick="window._rvNew('${g.supplierId || ''}','${g.id}','r')">Return rejected</button>` : ''}</div></div>`;
  };
  return `<header class="sp-head"><div><h2>Inspection</h2><small>${_scopeLine()}</small></div></header>
    ${_seg(_filter, [['pending', `Waiting (${pending.length})`], ['done', `Inspected (${done.length})`], ['all', `All (${all.length})`]], 'window._rvFilter')}
    ${list.length ? `<div class="sp-list">${list.slice(0, 200).map(card).join('')}</div>` : `<div class="sp-empty"><b>${_filter === 'pending' ? 'Nothing waiting for inspection' : 'No goods receipts here'}</b><span>Receipts land here when QC approval is on in Inventory settings, or when a testable material arrives.</span></div>`}`;
}

window._rvInspect = function (id) {
  const g = grnById(id); if (!g) return showToast('Goods receipt not found', 'error');
  const acc = g.rejectedQty != null ? N(g.qty) - N(g.rejectedQty) : N(g.qty);
  openFormModal(`Inspect ${esc(g.grnNo || 'GRN')} · ${esc(mName(g.matId))}`, `<div class="sp-form" id="rvIns" data-id="${g.id}">
    <p class="sp-note">${qtyS(g.qty)} ${esc(unit(g.matId))} received ${nice(g.date)} from ${esc(vName(g.supplierId))}${N(g.expectedQty) > N(g.qty) ? ` — challan said ${qtyS(g.expectedQty)}` : ''}.</p>
    <div class="pr-seg" role="group"><button type="button" onclick="window._rvAcc(${N(g.qty)})">Accept all</button><button type="button" onclick="window._rvAcc(0)">Reject all</button></div>
    <div class="sp-2"><label class="sp-f">Accepted (${esc(unit(g.matId))})<input id="rvAcc" type="number" inputmode="decimal" min="0" max="${N(g.qty)}" step="any" value="${esc(acc)}" oninput="window._rvAccNote()"></label>
      <label class="sp-f">Rejected<input id="rvRej" readonly tabindex="-1" value="${esc(Math.round((N(g.qty) - acc) * 1000) / 1000)}"></label></div>
    <label class="sp-f">Reason for rejection<select id="rvWhy"><option value="">—</option>${INSPECT_REASONS.map(r => `<option ${(g.rejectReason || '').startsWith(r) ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    <label class="sp-f">Notes<input id="rvNote" placeholder="e.g. 6 bags torn, 4 wet at the bottom of the stack" value="${esc((g.rejectReason || '').split(' — ')[1] || '')}"></label>
    <p class="sp-note">Rejected quantity is taken out of usable stock and waits to be returned to the supplier.</p></div>`,
    { grid: 1, width: 520, onSave: 'window._rvInspectSave()', saveLabel: 'Save inspection' });
};
window._rvAcc = v => { const i = document.getElementById('rvAcc'); if (i) { i.value = v; window._rvAccNote(); } };
window._rvAccNote = () => {
  const f = document.getElementById('rvIns'); const g = f && grnById(f.dataset.id); if (!g) return;
  document.getElementById('rvRej').value = Math.max(0, Math.round((N(g.qty) - N(document.getElementById('rvAcc').value)) * 1000) / 1000);
};
window._rvInspectSave = function () {
  const f = document.getElementById('rvIns'); const g = f && grnById(f.dataset.id); if (!g) return;
  const accepted = document.getElementById('rvAcc').value;
  const why = document.getElementById('rvWhy').value, note = document.getElementById('rvNote').value.trim();
  const reason = [why, note].filter(Boolean).join(' — ');
  const errs = inspectionErrors(g, accepted === '' ? NaN : accepted, reason);
  if (accepted === '') return showToast('Enter the accepted quantity', 'warning');
  if (errs.length) return showToast(errs[0], 'warning');
  Object.assign(g, applyInspection(g, { accepted, reason, by: who(), at: new Date().toISOString() }));
  // Rejected stock leaves usable inventory (one linked stock-out per GRN, updated on re-inspection).
  const txs = arr('inventoryTx'); const tx = txs.find(t => t.rejGrnId === g.id);
  if (g.rejectedQty > 0) {
    const rec = { date: today(), siteId: g.siteId || '', rawMaterialId: g.matId, type: 'OUT', qty: g.rejectedQty, rate: N(g.rate), rejGrnId: g.id, ref: `${g.grnNo || 'GRN'} rejected in inspection` };
    if (tx) Object.assign(tx, rec); else txs.push({ id: 'tx_rej_' + g.id, ...rec });
  } else if (tx) state.inventoryTx = txs.filter(t => t !== tx);
  const qc = arr('qualityChecks').find(q => q.grnId === g.id);
  if (qc) Object.assign(qc, { status: g.rejectedQty > 0 ? (g.qcStatus === QC.rejected ? 'Fail' : 'Partial') : 'Pass', result: `${g.qcStatus}: accepted ${grnNetQty({ qty: g.qty, rejectedQty: g.rejectedQty })}, rejected ${g.rejectedQty}${reason ? ' — ' + reason : ''}` });
  saveAllData(); closeFormModal(); _refreshAll();
  showToast(`${g.grnNo || 'GRN'} · ${g.qcStatus}`, g.rejectedQty > 0 ? 'warning' : 'success');
};

// ── Short / Excess ────────────────────────────────────────────────────────
function _diffList() {
  const rows = shortExcess(arr('purchaseOrders').filter(inScope), arr('grnRecords'), { stageOf });
  const open = rows.filter(r => !r.closed);
  const ch = challanShorts(grns());
  const card = r => `<div class="sp-card pr-card"><div class="sp-card-t"><b>${esc(r.poNo || 'PO')} · ${esc(mName(r.matId))}</b>
      <span class="sp-badge ${r.kind === 'excess' ? 'bad' : r.kind === 'short' ? '' : 'ok'}">${r.kind === 'excess' ? `Excess ${qtyS(r.diff)}` : r.kind === 'short' ? `Short ${qtyS(-r.diff)}` : 'Rejected'}</span>
      <small>${esc(vName(r.vendorId))} · ordered ${qtyS(r.ordered)} · received ${qtyS(r.received)}${r.rejected ? ` · rejected ${qtyS(r.rejected)}` : ''} · kept ${qtyS(r.net)} ${esc(unit(r.matId))}${r.value ? ` · ${money(r.value)}` : ''}</small></div>
      ${canBuy() ? `<div class="pr-actions">${r.kind === 'excess' ? `<button type="button" class="sp-btn sm" onclick="window._rvReturnExcess('${r.poId}','${r.matId}',${r.diff})">Return excess</button><button type="button" class="sp-btn ghost sm" onclick="window._pcAmend?.('${r.poId}')">Keep · amend PO</button>` : ''}
        <button type="button" class="sp-btn ghost sm" onclick="window._pcManage?.('${r.poId}')">Open PO</button></div>` : ''}</div>`;
  return `<header class="sp-head"><div><h2>Short / excess deliveries</h2><small>${_scopeLine()} · compares what was ordered with what the site kept (after rejections and returns)</small></div></header>
    ${open.length ? `<div class="sp-list">${open.map(card).join('')}</div>` : '<div class="sp-empty"><b>No short or excess deliveries</b><span>Every delivered PO item matches its order.</span></div>'}
    ${ch.length ? `<h3 class="pr-sec">Challan vs received</h3><div class="sp-list">${ch.slice(0, 100).map(c => `<div class="sp-card pr-card"><div class="sp-card-t"><b>${esc(c.grnNo || 'GRN')} · ${esc(mName(c.matId))}</b><span class="sp-badge">Short ${qtyS(c.short)}</span><small>${esc(vName(c.vendorId))} · challan ${qtyS(c.challan)} · received ${qtyS(c.received)} ${esc(unit(c.matId))}</small></div></div>`).join('')}</div>` : ''}
    ${rows.some(r => r.closed) ? `<p class="sp-note">${rows.filter(r => r.closed).length} difference${rows.filter(r => r.closed).length === 1 ? '' : 's'} on closed POs are not shown.</p>` : ''}`;
}
window._rvReturnExcess = function (poId, matId, qty) {
  const po = arr('purchaseOrders').find(p => p.id === poId); if (!po) return;
  const g = arr('grnRecords').filter(x => x.poId === poId && x.matId === matId && returnable(x).good > 0).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  if (!g) return showToast('No goods receipt with stock to return', 'info');
  window._rvNew(po.vendorId, g.id, 'g', qty, 'Excess delivery');
};

// ── Returns to vendor ─────────────────────────────────────────────────────
function _returnList() {
  const list = rtvs().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const sites = new Set(grns().filter(g => returnable(g).rejected > 0).map(g => g.id)).size;
  return `<header class="sp-head"><div><h2>Returns to vendor</h2><small>${_scopeLine()}</small></div>${canBuy() ? '<button type="button" class="sp-btn" onclick="window._rvNew()">+ New return</button>' : ''}</header>
    ${sites ? `<p class="sp-note">${sites} goods receipt${sites === 1 ? ' has' : 's have'} rejected material still at site.</p>` : ''}
    ${list.length ? `<div class="sp-list">${list.map(r => `<div class="sp-card pr-card"><div class="sp-card-t"><b>${esc(r.returnNo)} · ${esc(vName(r.vendorId))}</b>
      <span class="sp-badge ${r.status === 'Cancelled' ? 'bad' : 'done'}">${esc(r.status === 'Cancelled' ? 'Cancelled' : r.debitNote ? 'Debit note' : 'Goods returned')}</span>
      <small>${nice(r.date)} · ${esc(r.reason)} · ${(r.items || []).map(i => `${esc(mName(i.matId))} ${qtyS(i.qty)} ${esc(unit(i.matId))}`).join(', ')}</small>
      <small>Value ${money(r.goodsValue)}${r.debitNote ? ` · debit note ${money(r.amount)}` : ''}${r.vehicleNo ? ' · vehicle ' + esc(r.vehicleNo) : ''}</small></div>
      <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._rvPdf('${r.id}')">📄 Return note PDF</button>${r.status !== 'Cancelled' && canBuy() ? `<button type="button" class="sp-btn ghost danger sm" onclick="window._rvCancel('${r.id}')">Cancel return</button>` : ''}</div></div>`).join('')}</div>`
      : '<div class="sp-empty"><b>No returns yet</b><span>Return rejected or excess material to the supplier, item by item.</span></div>'}`;
}

/** New return: pick supplier, then quantities per goods receipt line (rejected / good stock). */
window._rvNew = function (vendorId = '', focusGrn = '', kind = '', qty = '', reason = '') {
  const vids = [...new Set(grns().filter(g => { const r = returnable(g); return g.supplierId && (r.rejected > 0 || r.good > 0); }).map(g => g.supplierId))];
  if (!vids.length) return showToast('No goods receipts to return from', 'info');
  const vid = vendorId && vids.includes(vendorId) ? vendorId : vids[0];
  const lines = grns().filter(g => g.supplierId === vid).filter(g => { const r = returnable(g); return r.rejected > 0 || r.good > 0; })
    .sort((a, b) => (b.id === focusGrn) - (a.id === focusGrn) || returnable(b).rejected - returnable(a).rejected || String(b.date).localeCompare(String(a.date))).slice(0, 40);
  const anyBilled = lines.some(g => window._grnIsBilled?.(g));
  const row = g => {
    const r = returnable(g), focus = g.id === focusGrn;
    const pre = (k) => focus && kind === k ? esc(qty || (k === 'r' ? r.rejected : '')) : '';
    return `<div class="rv-line" data-grn="${g.id}"><div class="rv-line-h"><b>${esc(g.grnNo || 'GRN')} · ${esc(mName(g.matId))}</b><small>${nice(g.date)} · rate ${money(g.rate)}/${esc(unit(g.matId))}${window._grnIsBilled?.(g) ? ' · billed' : ''}</small></div>
      <div class="sp-2">${r.rejected > 0 ? `<label class="sp-f">Rejected (max ${qtyS(r.rejected)})<input type="number" inputmode="decimal" min="0" max="${r.rejected}" step="any" class="rv-qr" value="${pre('r')}"></label>` : '<span></span>'}
        ${r.good > 0 ? `<label class="sp-f">From stock (max ${qtyS(r.good)})<input type="number" inputmode="decimal" min="0" max="${r.good}" step="any" class="rv-qg" value="${pre('g')}"></label>` : '<span></span>'}</div></div>`;
  };
  openFormModal('Return to vendor', `<div class="sp-form" id="rvNew">
    <label class="sp-f">Supplier<select id="rvV" onchange="window.closeFormModal();window._rvNew(this.value)">${vids.map(v => `<option value="${v}" ${v === vid ? 'selected' : ''}>${esc(vName(v))}</option>`).join('')}</select></label>
    <div class="sp-2"><label class="sp-f">Date<input id="rvD" type="date" value="${today()}"></label>
      <label class="sp-f">Reason<select id="rvR"><option value="">—</option>${RETURN_REASONS.map(x => `<option ${x === (reason || (kind === 'r' ? 'Rejected in inspection' : '')) ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
    <fieldset class="sp-rows"><legend>Quantities to return</legend>${lines.map(row).join('')}</fieldset>
    <div class="sp-2"><label class="sp-f">Vehicle no.<input id="rvVeh" placeholder="GJ05 AB 1234"></label><label class="sp-f">Notes<input id="rvNote"></label></div>
    <label class="rv-chk"><input type="checkbox" id="rvDn" ${anyBilled ? 'checked' : ''}> Raise a debit note on the supplier (reduces what we owe)</label>
    <p class="sp-note">Rejected quantity is already out of stock. Quantity "from stock" reduces stock now.</p></div>`,
    { grid: 1, width: 600, onSave: 'window._rvSave()', saveLabel: 'Save return' });
};
window._rvSave = function () {
  const vid = document.getElementById('rvV')?.value; if (!vid) return;
  const lines = [];
  document.querySelectorAll('#rvNew .rv-line').forEach(el => {
    const id = el.dataset.grn;
    const qr = N(el.querySelector('.rv-qr')?.value), qg = N(el.querySelector('.rv-qg')?.value);
    if (qr > 0) lines.push({ grnId: id, qty: qr, fromRejected: true });
    if (qg > 0) lines.push({ grnId: id, qty: qg, fromRejected: false });
  });
  const reason = document.getElementById('rvR').value;
  const errs = rtvErrors(lines, grnById, reason);
  if (errs.length) return showToast(errs[0], 'warning');
  const date = document.getElementById('rvD').value || today();
  const all = arr('purchaseReturns');
  const returnNo = nextRtvNo(all), id = 'rtv_' + Date.now();
  const value = rtvValue(lines, grnById), debit = document.getElementById('rvDn').checked;
  const items = lines.map(l => { const g = grnById(l.grnId); return { grnId: l.grnId, grnNo: g.grnNo || '', poId: g.poId || '', matId: g.matId, siteId: g.siteId || '', qty: N(l.qty), fromRejected: !!l.fromRejected, rate: N(g.rate), amount: Math.round(N(l.qty) * N(g.rate) * 100) / 100 }; });
  const first = grnById(lines[0].grnId);
  all.push({ id, rtv: true, returnNo, date, vendorId: vid, projectId: first.projectId || _scope || '', items, reason, note: document.getElementById('rvNote').value.trim(),
    vehicleNo: document.getElementById('rvVeh').value.trim(), invoiceRef: [...new Set(items.map(i => i.grnNo))].join(', '),
    goodsValue: value, debitNote: debit, amount: debit ? value : 0, status: debit ? 'Processed' : 'Goods returned', createdBy: who(), createdAt: new Date().toISOString() });
  items.forEach((it, i) => {
    const g = grnById(it.grnId);
    if (it.fromRejected) g.returnedRejQty = Math.round((N(g.returnedRejQty) + it.qty) * 1000) / 1000;
    else {
      g.returnedGoodQty = Math.round((N(g.returnedGoodQty) + it.qty) * 1000) / 1000;
      arr('inventoryTx').push({ id: `tx_rtv_${id}_${i}`, rtvId: id, date, siteId: it.siteId, rawMaterialId: it.matId, type: 'OUT', qty: it.qty, rate: it.rate, ref: `${returnNo} return to ${vName(vid)}` });
    }
  });
  saveAllData(); closeFormModal(); _tab = 'returns'; _refreshAll();
  showToast(`${returnNo} saved${debit ? ' · debit note ' + money(value) : ''}`, 'success');
};
window._rvCancel = function (id) {
  const r = arr('purchaseReturns').find(x => x.id === id); if (!r || r.status === 'Cancelled') return;
  if (!confirm(`Cancel ${r.returnNo}? The quantities go back on the goods receipts${(r.items || []).some(i => !i.fromRejected) ? ' and stock comes back' : ''}${r.debitNote ? ', and the debit note is cancelled' : ''}.`)) return;
  (r.items || []).forEach(it => {
    const g = grnById(it.grnId); if (!g) return;
    const k = it.fromRejected ? 'returnedRejQty' : 'returnedGoodQty';
    g[k] = Math.max(0, Math.round((N(g[k]) - N(it.qty)) * 1000) / 1000);
  });
  state.inventoryTx = arr('inventoryTx').filter(t => t.rtvId !== id);
  r.status = 'Cancelled'; r.cancelledBy = who(); r.cancelledAt = new Date().toISOString();
  saveAllData(); _refreshAll(); showToast(`${r.returnNo} cancelled`, 'info');
};

/** Return note PDF (goes with the vehicle; signatures for site and supplier). */
window._rvPdf = function (id) {
  const r = arr('purchaseReturns').find(x => x.id === id); if (!r) return;
  const J = window.jspdf?.jsPDF; if (!J) return showToast('PDF library not loaded', 'error');
  const doc = new J();
  let y = getCompanyHeaderForPDF(doc) || 20;
  const v = arr('vendors').find(x => x.id === r.vendorId) || {};
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text('RETURN TO VENDOR NOTE', 105, y + 4, { align: 'center' });
  doc.setFontSize(10); doc.setFont('helvetica', 'normal');
  doc.text(`No: ${r.returnNo}${r.status === 'Cancelled' ? '  (CANCELLED)' : ''}`, 14, y + 14); doc.text(`Date: ${nice(r.date)}`, 140, y + 14);
  doc.text(`Supplier: ${v.name || ''}`, 14, y + 20); if (r.vehicleNo) doc.text(`Vehicle: ${r.vehicleNo}`, 140, y + 20);
  if (r.projectId) doc.text(`Project: ${projName(r.projectId)}`, 14, y + 26);
  doc.text(`Reason: ${r.reason}${r.note ? ' - ' + r.note : ''}`, 14, y + 32, { maxWidth: 180 });
  doc.autoTable({ startY: y + 38, theme: 'grid', head: [['#', 'Material', 'GRN', 'Type', 'Qty', 'Rate', 'Amount']],
    body: (r.items || []).map((it, i) => [i + 1, mName(it.matId), it.grnNo || '', it.fromRejected ? 'Rejected' : 'From stock', `${qtyS(it.qty)} ${unit(it.matId)}`, N(it.rate).toFixed(2), N(it.amount).toFixed(2)]),
    foot: [['', '', '', '', '', 'Total', N(r.goodsValue).toFixed(2)]],
    headStyles: { fillColor: [37, 99, 235], fontSize: 9 }, footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' }, styles: { fontSize: 9, cellPadding: 2 },
    columnStyles: { 0: { cellWidth: 10 }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
  let ty = doc.lastAutoTable.finalY + 8;
  if (r.debitNote) { doc.text(`Debit note raised for Rs. ${N(r.amount).toFixed(2)}.`, 14, ty); ty += 6; }
  ty = Math.max(ty + 18, 250);
  if (ty > 280) { doc.addPage(); ty = 40; }
  doc.line(14, ty, 74, ty); doc.line(130, ty, 196, ty);
  doc.text('Sent by (site / store)', 14, ty + 5); doc.text('Received by (supplier)', 130, ty + 5);
  mobileSavePDF(doc, `${r.returnNo}.pdf`);
};
