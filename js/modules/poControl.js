/**
 * poControl.js — Purchase Order control on top of the existing Purchase Orders screen
 * (purchaseDocs.js): one "Manage PO" sheet per order with
 *
 *   Stage        Draft → Issued → Acknowledged → (received, from goods receipts) → Closed, or Cancelled
 *                (cancel only while nothing has been received; close / cancel need a reason).
 *   Schedule     a delivery schedule per item (split into several dates), with each line shown as
 *                Received / Due / Overdue from the goods receipts. Overdue POs are flagged in the list,
 *                and "Deliveries due" lists every overdue line and what's due in the next 7 days.
 *   Amendments   change quantities, rates, items, delivery date or terms with a reason. Each one is a
 *                new revision (PO-006 Rev 1) with what changed and a copy of the order before it.
 *                An amendment that raises the value of an issued PO waits for an approver
 *                ('Approve Purchases' / owner / admin) unless the person making it is one.
 *
 * Rules: poControlCalc.js (tested). Data stays on the purchaseOrders records.
 */
import { state, saveAllData } from './state.js';
import { showToast } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';
import {
  STAGES, stageOf, displayStatus, nextStages, scheduleOf, scheduleErrors, deliveryStatus, deliveriesDue,
  amendmentErrors, needsApproval, applyAmendment, poLabel, receivedByMat, isOpenPo,
} from './poControlCalc.js?v=1.0.1';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const money = v => '₹' + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const qtyS = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const poById = id => (state.purchaseOrders || []).find(p => p.id === id);
const mat = id => (state.rawMaterials || []).find(m => m.id === id);
const mName = id => mat(id)?.name || id;
const unit = id => mat(id)?.unit || '';
const vName = id => (state.vendors || []).find(v => v.id === id)?.name || 'Supplier';
const grns = () => state.grnRecords || [];
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const canBuy = () => { try { return isCurrentUserAdmin() || hasAccess('purchaseOrderView'); } catch { return true; } };
const canApprove = () => { try { return isCurrentUserAdmin() || hasAccess('procurementApproveAction'); } catch { return false; } };
const refresh = () => { try { window.renderPurchaseOrders?.(); } catch {} try { window._prRefresh?.(); } catch {} };
const ST_CLS = { draft: '', issued: '', acknowledged: 'ok', partial: 'ok', received: 'done', closed: 'done', cancelled: 'bad' };
const LINE = { received: ['done', 'Received'], due: ['', 'Due'], overdue: ['bad', 'Overdue'], closed: ['', 'Not needed'] };

/** For the PO list card: status label, overdue note and revision. */
export function poCardInfo(po) {
  const st = displayStatus(po, grns()), ds = deliveryStatus(po, grns(), today());
  return { status: st, overdue: ds.overdueItems, daysLate: ds.maxDaysLate, nextDue: ds.nextDue, label: poLabel(po), pendingAmend: !!po.pendingAmendment };
}
window.poCardInfo = poCardInfo;
/** Overdue / due-soon counts across all open POs (for the list summary and tiles). */
export function poDueCounts() {
  const list = deliveriesDue(state.purchaseOrders || [], grns(), today(), 7);
  return { overduePos: new Set(list.filter(x => x.state === 'overdue').map(x => x.poId)).size, dueSoon: list.filter(x => x.state === 'due').length };
}
window.poDueCounts = poDueCounts;

// ── Manage PO sheet ───────────────────────────────────────────────────────
window._pcManage = function (id) {
  const po = poById(id); if (!po) return showToast('Purchase order not found', 'error');
  const st = displayStatus(po, grns()), ds = deliveryStatus(po, grns(), today());
  const stageBtns = canBuy() ? nextStages(po, grns()).map(s => {
    const label = { issued: stageOf(po) === 'closed' ? 'Reopen' : 'Mark issued to supplier', acknowledged: 'Supplier acknowledged', closed: 'Close PO', cancelled: 'Cancel PO' }[s];
    return `<button type="button" class="sp-btn ${s === 'cancelled' ? 'ghost danger' : s === 'closed' ? 'ghost' : ''} sm" onclick="window._pcStage('${po.id}','${s}')">${label}</button>`;
  }).join('') : '';
  const items = ds.items.map(it => `<div class="poc-item"><div class="poc-item-h"><b>${esc(mName(it.matId))}</b><span>${qtyS(it.received)} / ${qtyS(it.ordered)} ${esc(unit(it.matId))} received</span></div>
    ${it.lines.map(l => `<div class="poc-line"><span>${nice(l.date)}</span><span>${qtyS(l.qty)} ${esc(unit(it.matId))}</span>
      <span class="sp-badge ${LINE[l.state][0]}">${LINE[l.state][1]}${l.state === 'overdue' ? ` ${l.daysLate}d · ${qtyS(l.short)} short` : l.state === 'due' && l.received ? ` · ${qtyS(l.short)} to come` : ''}</span></div>`).join('')}</div>`).join('');
  const pa = po.pendingAmendment;
  const revs = [...(po.revisions || [])].reverse();
  openFormModal(`${esc(poLabel(po))} · ${esc(vName(po.vendorId))}`, `<div class="sp-form pc">
    <div class="poc-top"><span class="sp-badge ${ST_CLS[st.key] || ''}">${esc(st.label)}</span><b>${money(po.grandTotal || po.totalAmount)}</b><small>${nice(po.date)}${po.projectId ? ' · ' + esc((state.projects || []).find(p => p.id === po.projectId)?.name || '') : ''}</small></div>
    ${po.stageNote ? `<p class="sp-note">${esc(STAGES[stageOf(po)])}: ${esc(po.stageNote)}</p>` : ''}
    ${stageBtns ? `<div class="pr-actions">${stageBtns}</div>` : ''}
    ${ds.overdueItems ? `<p class="sp-note poc-late">⚠ ${ds.overdueItems} item${ds.overdueItems === 1 ? '' : 's'} overdue — up to ${ds.maxDaysLate} day${ds.maxDaysLate === 1 ? '' : 's'} late</p>` : ''}
    <section class="poc-sec"><div class="pr-sec-h"><h3>Delivery schedule</h3>${canBuy() && isOpenPo(po) ? `<button type="button" class="sp-btn ghost sm" onclick="window._pcSchedule('${po.id}')">Edit schedule</button>` : ''}</div>${items || '<p class="sp-note">No items</p>'}</section>
    ${pa ? `<section class="poc-sec poc-pend"><h3>Amendment waiting for approval</h3><p class="sp-note">${esc(pa.by)} · ${nice(pa.at)} — ${esc(pa.reason)}</p><ul>${(pa.changes || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>
      ${canApprove() ? `<div class="pr-actions"><button type="button" class="sp-btn sm" onclick="window._pcAmendDecide('${po.id}',true)">✓ Approve amendment</button><button type="button" class="sp-btn ghost danger sm" onclick="window._pcAmendDecide('${po.id}',false)">Reject</button></div>` : '<p class="sp-note">Waiting for the owner or an approver.</p>'}</section>` : ''}
    <section class="poc-sec"><div class="pr-sec-h"><h3>Revisions</h3>${canBuy() && isOpenPo(po) && !pa ? `<button type="button" class="sp-btn ghost sm" onclick="window._pcAmend('${po.id}')">Amend PO</button>` : ''}</div>
      ${revs.length ? revs.map(r => `<div class="poc-rev"><b>Rev ${r.rev} · ${nice(r.date)} · ${esc(r.by)}${r.approvedBy ? ` · approved by ${esc(r.approvedBy)}` : ''}</b><small>${esc(r.reason)}</small><ul>${(r.changes || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>`).join('') : '<p class="sp-note">Original order — no amendments.</p>'}</section>
    ${(po.stageLog || []).length ? `<section class="poc-sec"><h3>History</h3>${[...po.stageLog].reverse().map(l => `<div class="poc-hist">${nice(l.at)} · ${esc(STAGES[l.to] || l.to)} · ${esc(l.by)}${l.note ? ' — ' + esc(l.note) : ''}</div>`).join('')}</section>` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window.closeFormModal();window.viewPurchaseOrderReport?.('${po.id}')">📊 Receipts & bills</button><button type="button" class="sp-btn ghost sm" onclick="window.exportPurchaseOrderPDF?.('${po.id}')">📄 PO PDF</button></div>
  </div>`, { grid: 1, width: 620 });
};

window._pcStage = function (id, to) {
  const po = poById(id); if (!po || !canBuy()) return;
  if (!nextStages(po, grns()).includes(to)) return showToast('That step is not allowed now', 'warning');
  let note = '';
  if (to === 'closed' || to === 'cancelled') {
    const rec = receivedByMat(po, grns());
    const short = (po.items || []).filter(i => N(rec[i.rawMatId]) < N(i.qty)).map(i => `${mName(i.rawMatId)} ${qtyS(N(i.qty) - N(rec[i.rawMatId]))} ${unit(i.rawMatId)}`);
    note = prompt(`${to === 'closed' ? 'Close' : 'Cancel'} ${poLabel(po)}?${short.length && to === 'closed' ? `\nNot delivered (will be dropped): ${short.join(', ')}` : ''}\nReason:`);
    if (note == null) return;
    if (!note.trim()) return showToast('A reason is needed', 'warning');
  } else if (to === 'acknowledged') {
    note = prompt('Supplier acknowledged the PO. Note (optional, e.g. confirmed by phone, dispatch date):') ?? null;
    if (note == null) return;
  }
  const from = stageOf(po);
  po.stage = to; po.stageNote = note.trim(); po.stageAt = new Date().toISOString();
  po.stageLog = [...(po.stageLog || []), { from, to, at: po.stageAt, by: who(), note: note.trim() }];
  if (to === 'issued' && !po.issuedAt) po.issuedAt = po.stageAt;
  saveAllData(); refresh(); showToast(`${poLabel(po)} → ${STAGES[to]}`, 'success'); window._pcManage(id);
};

// ── Delivery schedule ─────────────────────────────────────────────────────
const _schRow = (l = {}) => `<div class="poc-srow"><label class="sp-f">Date<input type="date" class="poc-sd" value="${esc(l.date || '')}"></label>
  <label class="sp-f">Qty<input type="number" inputmode="decimal" min="0" step="any" class="poc-sq" value="${esc(l.qty ?? '')}"></label>
  <button type="button" class="sp-x" aria-label="Remove line" onclick="this.closest('.poc-srow').remove()">✕</button></div>`;
window._pcSchRow = () => _schRow();
window._pcSchedule = function (id) {
  const po = poById(id); if (!po) return;
  openFormModal(`Delivery schedule · ${esc(poLabel(po))}`, `<div class="sp-form" id="pcSch" data-id="${po.id}">
    <p class="sp-note">Split an item over several dates. Each item's lines must add up to the ordered quantity.</p>
    ${(po.items || []).map((it, i) => `<fieldset class="sp-rows poc-sitem" data-i="${i}"><legend>${esc(mName(it.rawMatId))} · ${qtyS(it.qty)} ${esc(unit(it.rawMatId))}</legend>
      <div class="poc-slines">${scheduleOf(po, it).map(_schRow).join('')}</div>
      <button type="button" class="sp-btn ghost sm" onclick="this.previousElementSibling.insertAdjacentHTML('beforeend', window._pcSchRow())">+ Split / add date</button></fieldset>`).join('')}</div>`,
    { grid: 1, width: 560, onSave: 'window._pcScheduleSave()' });
};
window._pcScheduleSave = function () {
  const form = document.getElementById('pcSch'); const po = form && poById(form.dataset.id); if (!po) return;
  const all = [], errs = [];
  form.querySelectorAll('.poc-sitem').forEach(fs => {
    const it = po.items[+fs.dataset.i];
    const lines = [...fs.querySelectorAll('.poc-srow')].map(r => ({ date: r.querySelector('.poc-sd').value, qty: N(r.querySelector('.poc-sq').value) })).filter(l => l.date || l.qty);
    errs.push(...scheduleErrors(lines, it.qty, mName(it.rawMatId)));
    all.push(lines.sort((a, b) => a.date.localeCompare(b.date)));
  });
  if (errs.length) return showToast(errs[0], 'warning');
  po.items.forEach((it, i) => { it.schedule = all[i]; });
  const last = all.flat().map(l => l.date).sort().pop(); if (last) po.deliveryDate = last;
  saveAllData(); refresh(); closeFormModal(); showToast('Schedule saved', 'success'); window._pcManage(po.id);
};

// ── Amendments ────────────────────────────────────────────────────────────
const _amRow = (it = {}) => `<div class="poc-arow"><label class="sp-f poc-am">Material<select class="poc-am-m">${(state.rawMaterials || []).map(m => `<option value="${m.id}" ${m.id === it.rawMatId ? 'selected' : ''}>${esc(m.name)} (${esc(m.unit || '')})</option>`).join('')}</select></label>
  <label class="sp-f">Qty<input type="number" inputmode="decimal" min="0" step="any" class="poc-am-q" value="${esc(it.qty ?? '')}"></label>
  <label class="sp-f">Rate<input type="number" inputmode="decimal" min="0" step="any" class="poc-am-r" value="${esc(it.rate ?? '')}"></label>
  <button type="button" class="sp-x" aria-label="Remove item" onclick="this.closest('.poc-arow').remove()">✕</button></div>`;
window._pcAmRow = () => _amRow();
window._pcAmend = function (id) {
  const po = poById(id); if (!po || !canBuy()) return;
  const rec = receivedByMat(po, grns());
  openFormModal(`Amend ${esc(poLabel(po))} → Rev ${N(po.revNo) + 1}`, `<div class="sp-form" id="pcAm" data-id="${po.id}">
    <p class="sp-note">Received so far: ${(po.items || []).map(i => `${esc(mName(i.rawMatId))} ${qtyS(rec[i.rawMatId] || 0)}`).join(' · ')}. Quantities can't go below what's received.${stageOf(po) !== 'draft' && !canApprove() ? ' If the value goes up, the amendment waits for an approver.' : ''}</p>
    <fieldset class="sp-rows"><legend>Items</legend><div id="pcAmRows">${(po.items || []).map(_amRow).join('')}</div>
      <button type="button" class="sp-btn ghost sm" onclick="document.getElementById('pcAmRows').insertAdjacentHTML('beforeend', window._pcAmRow())">+ Add item</button></fieldset>
    <div class="sp-2"><label class="sp-f">Delivery date<input id="pcAmDd" type="date" value="${esc(po.deliveryDate || '')}"></label>
      <label class="sp-f">Deliver to<input id="pcAmAddr" value="${esc(po.address || '')}"></label></div>
    <label class="sp-f">Terms<input id="pcAmTerms" value="${esc(po.terms || '')}"></label>
    <label class="sp-f">Reason for the amendment<textarea id="pcAmWhy" rows="2" placeholder="e.g. Extra 20 bags for column casting; rate revised after negotiation"></textarea></label></div>`,
    { grid: 1, width: 620, onSave: 'window._pcAmendSave()', saveLabel: 'Save amendment' });
};
window._pcAmendSave = function () {
  const form = document.getElementById('pcAm'); const po = form && poById(form.dataset.id); if (!po) return;
  const next = {
    items: [...form.querySelectorAll('.poc-arow')].map(r => ({ rawMatId: r.querySelector('.poc-am-m').value, qty: N(r.querySelector('.poc-am-q').value), rate: N(r.querySelector('.poc-am-r').value) })).filter(i => i.rawMatId && (i.qty || i.rate)),
    deliveryDate: document.getElementById('pcAmDd').value, address: document.getElementById('pcAmAddr').value.trim(), terms: document.getElementById('pcAmTerms').value.trim(),
  };
  const reason = document.getElementById('pcAmWhy').value.trim();
  const errs = amendmentErrors(po, next, grns(), reason, mName);
  if (errs.length) return showToast(errs[0], 'warning');
  if (needsApproval(po, next) && !canApprove()) {
    const preview = applyAmendment(po, next, { by: who(), at: new Date().toISOString(), reason, name: mName });
    po.pendingAmendment = { ...next, reason, by: who(), at: new Date().toISOString(), changes: preview.revisions[preview.revisions.length - 1].changes, totalAmount: preview.totalAmount };
    saveAllData(); refresh(); closeFormModal();
    try { window.notifyOwners?.({ type: 'purchase', title: `PO amendment · ${poLabel(po)}`, body: `${vName(po.vendorId)} · ${money(po.totalAmount)} → ${money(preview.totalAmount)} · ${reason}`, data: { view: 'procurementView' } }); } catch {}
    showToast('Amendment sent for approval', 'success'); window._pcManage(po.id); return;
  }
  Object.assign(po, applyAmendment(po, next, { by: who(), at: new Date().toISOString(), reason, name: mName, approvedBy: needsApproval(po, next) ? who() : '' }));
  saveAllData(); refresh(); closeFormModal(); showToast(`${poLabel(po)} saved`, 'success'); window._pcManage(po.id);
};
window._pcAmendDecide = function (id, ok) {
  const po = poById(id); const pa = po?.pendingAmendment; if (!pa || !canApprove()) return;
  if (!ok) {
    const note = prompt('Reject this amendment? Reason:'); if (note == null) return;
    if (!note.trim()) return showToast('A reason is needed', 'warning');
    po.stageLog = [...(po.stageLog || []), { from: stageOf(po), to: stageOf(po), at: new Date().toISOString(), by: who(), note: `Amendment rejected: ${note.trim()} (asked: ${pa.reason})` }];
    po.pendingAmendment = null;
  } else {
    const errs = amendmentErrors(po, pa, grns(), pa.reason, mName);
    if (errs.length) { showToast(errs[0], 'warning'); return; }
    Object.assign(po, applyAmendment(po, pa, { by: pa.by, at: pa.at, reason: pa.reason, name: mName, approvedBy: who() }));
  }
  saveAllData(); refresh(); showToast(ok ? `${poLabel(po)} approved` : 'Amendment rejected', ok ? 'success' : 'info'); window._pcManage(po.id);
};
/** POs with an amendment waiting (for the Purchasing → Approvals tab). */
window._pcPendingAmendments = () => (state.purchaseOrders || []).filter(p => p.pendingAmendment);

// ── Deliveries due ────────────────────────────────────────────────────────
window._pcDue = function () {
  const list = deliveriesDue(state.purchaseOrders || [], grns(), today(), 7);
  const row = x => `<button type="button" class="poc-due" onclick="window._pcManage('${x.poId}')"><span class="sp-badge ${x.state === 'overdue' ? 'bad' : ''}">${x.state === 'overdue' ? `${x.daysLate}d late` : nice(x.date)}</span>
    <span class="poc-due-t"><b>${esc(mName(x.matId))} · ${qtyS(x.qty)} ${esc(unit(x.matId))}</b><small>${esc(poLabel(poById(x.poId) || { poNo: x.poNo }))} · ${esc(vName(x.vendorId))}${x.state === 'overdue' ? ' · was due ' + nice(x.date) : ''}</small></span></button>`;
  const late = list.filter(x => x.state === 'overdue'), soon = list.filter(x => x.state === 'due');
  openFormModal('Deliveries due', `<div class="sp-form pc">
    <h3 class="poc-h">Overdue (${late.length})</h3>${late.map(row).join('') || '<p class="sp-note">Nothing overdue.</p>'}
    <h3 class="poc-h">Next 7 days (${soon.length})</h3>${soon.map(row).join('') || '<p class="sp-note">Nothing due this week.</p>'}</div>`, { grid: 1, width: 560 });
};
