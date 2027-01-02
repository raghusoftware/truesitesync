/**
 * vendorInsight.js — "Rates & Suppliers" (view `vendorInsightView`, root #viRoot).
 *
 *   Bill matching  every purchase bill checked against its PO and goods receipts (rate, qty billed vs
 *                  received / ordered, items not on the PO). Mismatches first, with the reason given
 *                  when someone saved it anyway.
 *   Rate history   pick a material: every PO and bill rate, newest first, with change %, last / lowest /
 *                  highest / average and the cheapest supplier.
 *   Suppliers      scorecard per supplier: on-time delivery %, average delay, rejection %, price vs other
 *                  suppliers of the same materials → score (0-100) and grade A-D.
 *
 * Rules: vendorInsightCalc.js (tested). Read-only — nothing is written.
 */
import { state } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal } from './formHelpers.js';
import { billMatch, rateHistory, vendorScores } from './vendorInsightCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const money = v => '₹' + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const arr = k => state[k] || [];
const mName = id => arr('rawMaterials').find(m => m.id === id)?.name || id || 'Material';
const unit = id => arr('rawMaterials').find(m => m.id === id)?.unit || '';
const vName = id => arr('vendors').find(v => v.id === id)?.name || 'Supplier';
const ctx = () => ({ pos: arr('purchaseOrders'), grns: arr('grnRecords'), bills: arr('vendorMaterials'), name: mName });

let _tab = 'match', _filter = 'mismatch', _mat = '', _q = '';
function _root() { return document.getElementById('viRoot'); }
function _re() { if (_root() && !document.getElementById('vendorInsightView')?.classList.contains('hide')) renderVendorInsight(); }
window._viRefresh = _re;
window._viOpen = (tab = 'match', mat = '') => { _tab = tab; if (mat) _mat = mat; window.switchView?.('vendorInsightView'); };
window._viTab = t => { _tab = t; _re(); };
window._viFilter = f => { _filter = f; _re(); };
window._viMat = m => { _mat = m; _re(); };

const _matches = () => arr('vendorMaterials').map(b => ({ b, m: billMatch(b, ctx()) })).sort((x, y) => String(y.b.date).localeCompare(String(x.b.date)));

export function renderVendorInsight() {
  const root = _root(); if (!root) return;
  const ms = _matches();
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._viTab('${k}')">${label}${n ? `<span>${n}</span>` : ''}</button>`;
  const body = _tab === 'rates' ? _rates() : _tab === 'vendors' ? _vendors() : _match(ms);
  root.innerHTML = `<div class="sp pr vi"><div class="sp-tabs" role="tablist">${tab('match', 'Bill matching', ms.filter(x => x.m.status === 'mismatch').length)}${tab('rates', 'Rate history', 0)}${tab('vendors', 'Suppliers', 0)}</div>${body}</div>`;
}
window.renderVendorInsight = renderVendorInsight;
const _seg = (cur, opts, fn) => `<div class="pr-seg" role="group">${opts.map(([k, l]) => `<button type="button" class="${cur === k ? 'on' : ''}" onclick="${fn}('${k}')">${l}</button>`).join('')}</div>`;
const ST = { matched: ['ok', '✓ Matched'], mismatch: ['bad', '⚠ Mismatch'], nopo: ['', 'No PO'] };

// ── Bill matching ─────────────────────────────────────────────────────────
function _match(ms) {
  const c = k => ms.filter(x => x.m.status === k).length;
  const list = _filter === 'all' ? ms : ms.filter(x => x.m.status === _filter);
  return `<header class="sp-head"><div><h2>Bill matching</h2><small>Purchase bill ↔ PO ↔ goods receipts · rates within ${'0.5'}% of the PO pass</small></div></header>
    ${_seg(_filter, [['mismatch', `Mismatch (${c('mismatch')})`], ['matched', `Matched (${c('matched')})`], ['nopo', `No PO (${c('nopo')})`], ['all', `All (${ms.length})`]], 'window._viFilter')}
    ${list.length ? `<div class="sp-list">${list.slice(0, 200).map(({ b, m }) => `<button type="button" class="sp-card pr-card" onclick="window._viBill('${b.id}')"><div class="sp-card-t">
      <b>${esc(b.billNo || 'Bill')} · ${esc(vName(b.vendorId))}</b><span class="sp-badge ${ST[m.status][0]}">${ST[m.status][1]}</span>
      <small>${nice(b.date)} · ${money(b.totalAmount)}${m.poNo ? ' · ' + esc(m.poNo) : ''}${b.match?.override ? ' · saved anyway: ' + esc(b.match.override.note) : ''}</small>
      ${m.issues.length ? `<small class="pr-late">${esc(m.issues[0])}${m.issues.length > 1 ? ` (+${m.issues.length - 1} more)` : ''}</small>` : ''}</div></button>`).join('')}</div>`
      : `<div class="sp-empty"><b>${_filter === 'mismatch' ? 'No mismatched bills' : 'No bills here'}</b><span>Bills are checked against their PO and goods receipts when saved.</span></div>`}`;
}
window._viBill = function (id) {
  const b = arr('vendorMaterials').find(x => x.id === id); if (!b) return;
  const m = billMatch(b, ctx());
  const row = L => `<tr><td>${esc(mName(L.matId))}</td><td>${L.ordered ?? '—'}</td><td>${L.received ?? '—'}${L.prevBilled ? ` <small>(${L.prevBilled} billed before)</small>` : ''}</td><td>${L.billed}</td><td>${L.poRate ?? '—'}</td><td class="${L.poRate && L.rate > L.poRate ? 'pr-late' : ''}">${L.rate}</td></tr>`;
  openFormModal(`${esc(b.billNo || 'Bill')} · ${esc(vName(b.vendorId))}`, `<div class="sp-form">
    <p><span class="sp-badge ${ST[m.status][0]}">${ST[m.status][1]}</span> ${m.poNo ? `against <b>${esc(m.poNo)}</b>` : 'not linked to a PO'} · ${money(b.totalAmount)} · ${nice(b.date)}</p>
    <div class="vi-tbl"><table><thead><tr><th>Material</th><th>Ordered</th><th>Received</th><th>Billed</th><th>PO rate</th><th>Bill rate</th></tr></thead><tbody>${m.lines.map(row).join('')}</tbody></table></div>
    ${m.issues.length ? `<ul class="vi-issues">${m.issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p class="sp-note">Quantities and rates agree with the PO and goods receipts.</p>'}
    ${b.match?.override ? `<p class="sp-note">Saved anyway by ${esc(b.match.override.by || '—')} on ${nice(b.match.override.at)}: ${esc(b.match.override.note)}</p>` : ''}
    <div class="pr-actions">${m.poId ? `<button type="button" class="sp-btn ghost sm" onclick="window.closeFormModal();window.switchView?.('purchaseOrderView');setTimeout(()=>window._pcManage?.('${m.poId}'),80)">Open ${esc(m.poNo)}</button>` : ''}<button type="button" class="sp-btn ghost sm" onclick="window.savePurchaseBillPDF?.('${b.id}')">📄 Bill PDF</button></div></div>`, { grid: 1, width: 640 });
};

// ── Rate history ──────────────────────────────────────────────────────────
function _rates() {
  const used = new Set([...arr('purchaseOrders').flatMap(p => (p.items || []).map(i => i.rawMatId)), ...arr('vendorMaterials').flatMap(b => (b.items || []).map(i => i.rawMatId))]);
  const mats = arr('rawMaterials').filter(m => used.has(m.id)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (!mats.length) return '<div class="sp-empty"><b>No purchases yet</b><span>Rates appear here from purchase orders and bills.</span></div>';
  if (!_mat || !mats.some(m => m.id === _mat)) _mat = mats[0].id;
  const h = rateHistory(_mat, ctx());
  const s = h.stats;
  const max = s ? s.max : 1;
  return `<header class="sp-head"><div><h2>Rate history</h2><small>From purchase orders and bills</small></div>${s ? `<button type="button" class="sp-btn ghost sm" onclick="window._viRatePdf()">📄 PDF</button>` : ''}</header>
    <label class="sp-f">Material<select onchange="window._viMat(this.value)">${mats.map(m => `<option value="${m.id}" ${m.id === _mat ? 'selected' : ''}>${esc(m.name)} (${esc(m.unit || '')})</option>`).join('')}</select></label>
    ${s ? `<div class="vi-kpis"><div><span>Last</span><b>${money(s.last)}</b><small>${nice(s.lastDate)}</small></div><div><span>Lowest</span><b>${money(s.min)}</b><small>${esc(vName(s.cheapestVendor))}</small></div><div><span>Highest</span><b>${money(s.max)}</b></div><div><span>Average</span><b>${money(s.avg)}</b><small>by quantity</small></div></div>
      <div class="sp-list">${h.rows.map(r => `<div class="vi-rate"><div class="vi-rate-t"><b>${money(r.rate)}<small>/${esc(unit(_mat))}</small></b>${r.changePct != null && r.changePct !== 0 ? `<span class="${r.changePct > 0 ? 'vi-up' : 'vi-down'}">${r.changePct > 0 ? '▲' : '▼'} ${Math.abs(r.changePct)}%</span>` : ''}</div>
        <small>${nice(r.date)} · ${r.source} ${esc(r.no)} · ${esc(vName(r.vendorId))} · ${r.qty} ${esc(unit(_mat))}</small><i class="vi-bar"><i style="width:${Math.round(r.rate / max * 100)}%"></i></i></div>`).join('')}</div>` : '<p class="sp-note">No rates for this material.</p>'}`;
}
window._viRatePdf = function () {
  const h = rateHistory(_mat, ctx()); if (!h.stats) return;
  const J = window.jspdf?.jsPDF; if (!J) return showToast('PDF library not loaded', 'error');
  const doc = new J(); const y = getCompanyHeaderForPDF(doc) || 20;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(`RATE HISTORY - ${mName(_mat)} (per ${unit(_mat)})`, 14, y + 4);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text(`Last ${h.stats.last} · Lowest ${h.stats.min} (${vName(h.stats.cheapestVendor)}) · Highest ${h.stats.max} · Average ${h.stats.avg}`, 14, y + 11);
  doc.autoTable({ startY: y + 15, theme: 'grid', head: [['Date', 'Source', 'No.', 'Supplier', 'Qty', 'Rate', 'Change %']],
    body: h.rows.map(r => [r.date, r.source, r.no, vName(r.vendorId), r.qty, r.rate.toFixed(2), r.changePct == null ? '' : r.changePct.toFixed(2)]),
    headStyles: { fillColor: [37, 99, 235], fontSize: 9 }, styles: { fontSize: 8.5 }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
  mobileSavePDF(doc, `Rate-history-${mName(_mat).replace(/[^\w]+/g, '-')}.pdf`);
};

// ── Suppliers ─────────────────────────────────────────────────────────────
function _vendors() {
  const ids = [...new Set([...arr('purchaseOrders').map(p => p.vendorId), ...arr('grnRecords').map(g => g.supplierId), ...arr('vendorMaterials').map(b => b.vendorId)].filter(Boolean))];
  const sc = vendorScores(ids, { ...ctx(), today: today() }).filter(v => v.enoughData);
  if (!sc.length) return '<div class="sp-empty"><b>No supplier data yet</b><span>Scores build up from POs, goods receipts and inspections.</span></div>';
  const pct = v => v == null ? '—' : v + '%';
  return `<header class="sp-head"><div><h2>Supplier performance</h2><small>Score = on-time 40% · quality 35% · price 25%</small></div><button type="button" class="sp-btn ghost sm" onclick="window._viVendorPdf()">📄 PDF</button></header>
    <div class="sp-list">${sc.map(v => `<div class="sp-card pr-card vi-v"><div class="vi-grade g${v.grade}">${v.grade}<small>${v.score}</small></div><div class="sp-card-t">
      <b>${esc(vName(v.vendorId))}</b>
      <small>${v.orders} PO${v.orders === 1 ? '' : 's'} · ${money(v.value)}</small>
      <small>On time ${pct(v.onTimePct)}${v.deliveries ? ` of ${v.deliveries} deliveries` : ''}${v.avgDelay ? ` · late by ${v.avgDelay}d on average` : ''}${v.openLate ? ` · <b class="pr-late">${v.openLate} overdue now</b>` : ''}</small>
      <small>Rejected ${pct(v.rejectPct)}${v.rejected ? ` (${v.rejected} of ${v.received})` : ''} · Price ${v.priceIndex == null ? 'no comparison yet' : v.priceIndex <= 100 ? `${(100 - v.priceIndex).toFixed(1)}% below others` : `${(v.priceIndex - 100).toFixed(1)}% above others`}</small></div></div>`).join('')}</div>`;
}
window._viVendorPdf = function () {
  const ids = [...new Set([...arr('purchaseOrders').map(p => p.vendorId), ...arr('grnRecords').map(g => g.supplierId), ...arr('vendorMaterials').map(b => b.vendorId)].filter(Boolean))];
  const sc = vendorScores(ids, { ...ctx(), today: today() }).filter(v => v.enoughData);
  const J = window.jspdf?.jsPDF; if (!J || !sc.length) return;
  const doc = new J({ orientation: 'landscape' }); const y = getCompanyHeaderForPDF(doc) || 20;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text('SUPPLIER PERFORMANCE', 14, y + 4);
  doc.autoTable({ startY: y + 9, theme: 'grid', head: [['Supplier', 'Grade', 'Score', 'POs', 'Value', 'On time %', 'Avg delay (d)', 'Overdue now', 'Rejected %', 'Price index']],
    body: sc.map(v => [vName(v.vendorId), v.grade, v.score, v.orders, v.value.toFixed(2), v.onTimePct ?? '', v.avgDelay || '', v.openLate || '', v.rejectPct ?? '', v.priceIndex ?? '']),
    headStyles: { fillColor: [37, 99, 235], fontSize: 9 }, styles: { fontSize: 9 } });
  doc.setFontSize(8); doc.text('Score = on-time delivery 40% + quality (100 - 5 x rejected %) 35% + price (100 - 5 x % above others) 25%. Price index 100 = average of all suppliers for the same materials.', 14, doc.lastAutoTable.finalY + 6, { maxWidth: 260 });
  mobileSavePDF(doc, 'Supplier-performance.pdf');
};
