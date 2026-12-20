/**
 * subconAccount.js — Sub Contractor → 📒 Accounts (one contractor at a time).
 *
 *   Summary       work order value, billed (% done), retention held, advance to recover,
 *                 material to recover, balance payable, rating, compliance alerts.
 *   Bills         every running bill with gross, each deduction and net.
 *   Material      issued / returned / net per material, allowed quantity + wastage % →
 *                 excess × rate is recovered from the next bill automatically.
 *   Compliance    labour licence, WC insurance, PF, ESIC, GST… with number, expiry and file.
 *   Performance   quality / speed / reliability / safety ratings (1–5) with notes.
 *   Settlement    mobilisation advance (paid via Payments with ref "MOB-ADV"), final settlement
 *                 (retention released less what is still to recover) and an account statement PDF.
 *
 * Rules: subconCalc.js (pure, tested). Settings live on the contractor record (labourContractors).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCurrencySymbol, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { activeWo, advancePaid, liveBills, materialLedger, materialPending, account, finalSettlement, complianceState, complianceAlerts,
  COMPLIANCE_TYPES, performance, RATING_KEYS, MOB_REF, payableOf } from './subconCalc.js?v=1.0.0';
import { billSettlement } from './pieceRateCalc.js?v=1.2.0';
import { uploadExecMedia, openExecMedia } from './execMedia.js';

const N = v => parseFloat(v) || 0;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => (N(v) < 0 ? '−' : '') + getCurrencySymbol() + Math.round(Math.abs(N(v))).toLocaleString('en-IN');
const qtyF = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const today = () => new Date().toISOString().slice(0, 10);
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const arr = k => (state[k] || (state[k] = []));
const gangs = () => (state.labourContractors || []).filter(c => !c.projectId || c.projectId === pid());
const gangOf = id => (state.labourContractors || []).find(g => g.id === id);
const who = () => { try { const u = window.getCurrentUser?.(); return u?.name || u?.email || 'User'; } catch { return 'User'; } };
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const rerender = () => setTimeout(() => window.__prRerender?.(), 0);   // after the change/blur event finishes
/** openFormModal takes the save handler as an onclick string — keep the function on window. */
const modal = (title, html, label, fn, extra = {}) => { window._scOk = fn; openFormModal(title, html, { grid: 1, width: 640, saveLabel: label, onSave: fn ? 'window._scOk()' : '', ...extra }); };

const matName = id => (state.rawMaterials || []).find(m => m.id === id)?.name || id;
const matUnit = id => (state.rawMaterials || []).find(m => m.id === id)?.unit || '';
function matRate(id) {
  let rate = 0, best = '';
  (state.inventoryTx || []).forEach(tx => { if (tx.rawMaterialId === id && tx.type === 'IN' && N(tx.rate) && (tx.date || '') >= best) { best = tx.date || ''; rate = N(tx.rate); } });
  return rate || N((state.rawMaterials || []).find(m => m.id === id)?.rate);
}
const projBills = gid => arr('labourBills').filter(b => b.projectId === pid() && b.gangId === gid);

/** Everything the bill form and the account need for one contractor on this project. */
export function contractorContext(gangId) {
  const g = gangOf(gangId) || {};
  const wo = activeWo(state.workOrders || [], gangId, pid());
  const allow = g.matAllow?.[pid()] || {};
  const wastagePct = g.matWastage?.[pid()] ?? 3;
  const ledger = materialLedger(state.materialIssues || [], gangId, pid(), { allow, wastagePct, rateOf: matRate, nameOf: matName, unitOf: matUnit });
  const bills = liveBills(projBills(gangId), gangId);
  const advanceGiven = advancePaid((state.expenses || []).filter(e => !e.projectId || e.projectId === pid()), gangId);
  return { g, wo, ledger, bills, advanceGiven, materialPending: materialPending(ledger, bills), tdsPct: N(g.tdsPct) };
}

let _gid = '';
export function accountsView() {
  const gs = gangs();
  if (!gs.length) return '<div class="prw-empty"><b>No sub contractors yet</b><span>Add one under Labour → Contractors.</span></div>';
  if (!gs.some(g => g.id === _gid)) _gid = (gs.find(g => (state.workOrders || []).some(w => w.gangId === g.id && w.projectId === pid())) || gs[0]).id;
  const c = contractorContext(_gid), g = c.g;
  const settled = billSettlement(c.bills, state);
  const paid = settled.reduce((s, b) => s + N(b.paid), 0);
  const acc = account({ wo: c.wo, bills: c.bills, paid, advanceGiven: c.advanceGiven, ledger: c.ledger });
  const perf = performance(g.reviews), alerts = complianceAlerts(g.compliance, today());
  const kpi = (l, val, sub = '') => `<div class="sc-kpi"><small>${l}</small><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  const stars = n => n ? `${n.toFixed(1)}★` : '—';
  return `<div class="sc">
    <div class="sc-pick"><label for="scGang">Sub contractor</label><select id="scGang" onchange="window._scPick(this.value)">${gs.map(x => `<option value="${x.id}" ${x.id === _gid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
    ${c.wo ? '' : '<p class="prw-hint warn">No work order for this contractor on this project — retention and advance terms come from the work order.</p>'}
    ${alerts.length ? `<p class="prw-hint warn" role="alert">⚠ ${alerts.map(a => `${esc(a.type)} ${a.state === 'expired' ? 'expired' : `expires in ${a.days}d`}`).join(' · ')}</p>` : ''}
    <div class="sc-kpis">${kpi('Work order', money(acc.woValue), c.wo ? esc(c.wo.woNo) : 'none')}${kpi('Billed', money(acc.gross), acc.woValue ? acc.progressPct + '% of WO' : '')}
      ${kpi('Retention held', money(acc.retentionHeld))}${kpi('Advance to recover', money(acc.advanceOut), acc.advanceGiven ? `of ${money(acc.advanceGiven)} paid` : '')}
      ${kpi('Material to recover', money(acc.materialPending))}${kpi('Balance payable', money(acc.balance), `paid ${money(acc.paid)}`)}
      ${kpi('Rating', stars(perf.overall), perf.count ? `${perf.count} review${perf.count === 1 ? '' : 's'}` : 'not rated')}</div>
    <div class="sc-acts">
      <button type="button" class="prw-btn sm" onclick="window._scAdvance()">Pay mobilisation advance</button>
      <button type="button" class="prw-btn sm ghost" onclick="window._scFinal()">Final settlement</button>
      <button type="button" class="prw-btn sm ghost" onclick="window._scPdf()">Statement PDF</button>
      <label class="sc-tds">TDS % <input type="number" min="0" max="20" step="0.1" value="${N(g.tdsPct)}" aria-label="TDS percent on bills" onchange="window._scTds(this.value)"></label></div>

    <details class="prw-card sc-sec" open><summary><b>Bills</b> <small>${c.bills.length}</small></summary>
      ${c.bills.length ? `<div class="sc-tw"><table class="prw-table sc-t"><thead><tr><th>Bill</th><th>Gross</th><th>Retention</th><th>Advance</th><th>Material</th><th>TDS/other</th><th>Net</th><th>Paid</th></tr></thead><tbody>
        ${settled.sort((a, b) => String(a.date).localeCompare(String(b.date))).map(b => { const d = b.deductions || {};
          return `<tr><td><b>${esc(b.billNo)}</b><small>${b.type === 'final' ? 'Final settlement' : `${esc(b.from)} → ${esc(b.to)}`}</small></td><td>${money(b.gross)}</td><td>${money(d.retention)}</td><td>${money(d.advance)}</td><td>${money(d.material)}</td><td>${money(N(d.tds) + N(d.other))}</td><td><b>${money(payableOf(b))}</b></td><td>${money(b.paid)}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="prw-hint">No approved bills yet.</p>'}</details>

    <details class="prw-card sc-sec" ${c.ledger.length ? 'open' : ''}><summary><b>Material issued</b> <small>${c.ledger.length}</small></summary>
      ${c.ledger.length ? `<p class="prw-hint">Set the quantity the work needed (allowed). Anything issued above it plus wastage is recovered from the next bill at the latest purchase rate.</p>
        <label class="sc-tds">Wastage allowance % <input type="number" min="0" max="50" step="0.5" value="${c.g.matWastage?.[pid()] ?? 3}" onchange="window._scWaste(this.value)" aria-label="Wastage allowance percent"></label>
        ${c.ledger.map(m => `<div class="prw-row sc-mat"><div class="prw-main"><b>${esc(m.name)}</b><small>Issued ${qtyF(m.issued)} · returned ${qtyF(m.returned)} · with contractor <b>${qtyF(m.net)} ${esc(m.unit)}</b>${m.rate ? ` · ${money(m.rate)}/${esc(m.unit)}` : ' · no rate'}</small></div>
          <label class="sc-allow">Allowed <input type="number" min="0" step="any" value="${m.allowed ?? ''}" placeholder="—" aria-label="Allowed quantity of ${esc(m.name)}" onchange="window._scAllow('${m.matId}', this.value)"></label>
          <div class="prw-num">${m.excess > 0 ? `<b class="sc-bad">${qtyF(m.excess)} over</b><small>${money(m.recoverable)}</small>` : `<small>${m.allowed == null ? 'not set' : 'within limit'}</small>`}</div></div>`).join('')}
        <p class="prw-hint">Recovered so far ${money(acc.material)} · still to recover <b>${money(acc.materialPending)}</b></p>`
      : '<p class="prw-hint">No material issued to this contractor. Issue it from Inventory → Material Issue with this contractor selected.</p>'}</details>

    <details class="prw-card sc-sec" ${alerts.length ? 'open' : ''}><summary><b>Compliance documents</b> <small>${(g.compliance || []).filter(d => !d.deleted).length}</small></summary>
      ${(g.compliance || []).filter(d => !d.deleted).map(d => { const s = complianceState(d, today());
        return `<div class="prw-row"><div class="prw-main"><b>${esc(d.type)}</b><small>${esc(d.number || '')}${d.expiry ? ` · valid till ${esc(d.expiry)}` : ''}</small></div>
          <span class="prw-chip ${s.state === 'ok' ? 'ok' : 'warn'}">${s.state === 'expired' ? 'Expired' : s.state === 'soon' ? `${s.days}d left` : 'Valid'}</span>
          ${d.file ? `<button type="button" class="prw-btn sm ghost" onclick="window._scDocFile('${d.id}')">Open</button>` : ''}
          <button type="button" class="prw-btn sm ghost" aria-label="Edit ${esc(d.type)}" onclick="window._scDoc('${d.id}')">Edit</button></div>`; }).join('') || '<p class="prw-hint">No documents yet.</p>'}
      <button type="button" class="prw-btn sm" onclick="window._scDoc()">+ Add document</button></details>

    <details class="prw-card sc-sec"><summary><b>Performance</b> <small>${stars(perf.overall)}</small></summary>
      ${perf.count ? `<div class="sc-perf">${RATING_KEYS.map(([k, l]) => `<div><small>${l}</small><b>${stars(perf[k])}</b></div>`).join('')}</div>
        ${(g.reviews || []).filter(r => !r.deleted).slice(-5).reverse().map(r => `<div class="prw-row"><div class="prw-main"><small>${esc(r.date)} · ${esc(r.by)}</small>${RATING_KEYS.map(([k, l]) => r[k] ? `${l} ${r[k]}★` : '').filter(Boolean).join(' · ')}${r.note ? `<small>${esc(r.note)}</small>` : ''}</div></div>`).join('')}` : '<p class="prw-hint">Not rated yet.</p>'}
      <button type="button" class="prw-btn sm" onclick="window._scRate()">+ Rate this contractor</button></details>
  </div>`;
}
window._scPick = id => { _gid = id; rerender(); };
const g = () => gangOf(_gid);
const touch = x => { x.updatedAt = new Date().toISOString(); };
window._scTds = val => { const x = g(); if (!x) return; x.tdsPct = Math.max(0, N(val)); touch(x); saveAllData(); rerender(); };
window._scWaste = val => { const x = g(); if (!x) return; x.matWastage = { ...(x.matWastage || {}), [pid()]: Math.max(0, N(val)) }; touch(x); saveAllData(); rerender(); };
window._scAllow = (matId, val) => {
  const x = g(); if (!x) return; const m = { ...(x.matAllow?.[pid()] || {}) };
  if (String(val).trim() === '') delete m[matId]; else m[matId] = Math.max(0, N(val));
  x.matAllow = { ...(x.matAllow || {}), [pid()]: m }; touch(x); saveAllData(); rerender();
};

// Mobilisation advance — paid through Payments so it reaches the bank/cash book; the MOB-ADV reference
// keeps it out of the bill settlement pool (it is recovered through deductions instead).
window._scAdvance = () => {
  const c = contractorContext(_gid);
  const sug = c.wo && N(c.wo.payment?.advancePct) ? Math.round((c.wo.total || 0) * N(c.wo.payment.advancePct) / 100) : 0;
  window._pmtStart?.('out', { payeeType: 'contractor', id: _gid });
  setTimeout(() => {
    const a = document.getElementById('pmtAmt'); if (a && sug) { a.value = Math.max(0, sug - c.advanceGiven); a.dispatchEvent(new Event('input', { bubbles: true })); }
    const r = document.getElementById('pmtRef'); if (r) r.value = `${MOB_REF} ${c.wo?.woNo || ''}`.trim();
  }, 80);
  showToast(`Keep the reference "${MOB_REF}…" — it is recovered from bills${c.wo ? ` at ${N(c.wo.payment?.advanceRecoveryPct) || N(c.wo.payment?.advancePct)}%` : ''}`, 'info');
};

window._scDoc = id => {
  const x = g(); const d = id ? (x.compliance || []).find(z => z.id === id) : null;
  modal(d ? 'Edit document' : 'Add compliance document', `<div class="sp-form">
    <div class="sp-f"><label for="scDt">Document</label><select id="scDt">${COMPLIANCE_TYPES.map(t => `<option ${d?.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
    <div class="sp-2"><div class="sp-f"><label for="scDn">Number</label><input id="scDn" value="${esc(d?.number || '')}"></div>
      <div class="sp-f"><label for="scDe">Valid till</label><input id="scDe" type="date" value="${esc(d?.expiry || '')}"></div></div>
    <div class="sp-f"><label for="scDw">Workers covered / note</label><input id="scDw" value="${esc(d?.note || '')}"></div>
    <div class="sp-f"><label for="scDf">Copy (PDF or photo)</label><input id="scDf" type="file" accept="application/pdf,image/*"></div>
    ${d ? `<button type="button" class="prw-btn sm ghost danger" onclick="window._scDocDel('${d.id}')">Remove</button>` : ''}</div>`, 'Save', async () => {
    const f = document.getElementById('scDf')?.files?.[0]; let file = d?.file || null;
    if (f) { const ref = await uploadExecMedia(f, 'compliance', 'subcon'); if (!ref) return; file = { path: ref.path, name: ref.name, type: ref.type }; }
    const data = { type: v('scDt'), number: v('scDn'), expiry: v('scDe'), note: v('scDw'), file };
    if (d) Object.assign(d, data); else (x.compliance = x.compliance || []).push({ id: 'cd_' + Date.now().toString(36), ...data, addedBy: who(), addedOn: today() });
    touch(x); saveAllData(); closeFormModal(); rerender(); showToast('Saved', 'success');
  });
};
window._scDocDel = id => { const x = g(); const d = (x.compliance || []).find(z => z.id === id); if (!d || !confirm(`Remove ${d.type}?`)) return; d.deleted = true; touch(x); saveAllData(); closeFormModal(); rerender(); };
window._scDocFile = id => { const d = (g()?.compliance || []).find(z => z.id === id); if (d?.file) openExecMedia(d.file); };

window._scRate = () => modal(`Rate ${esc(g()?.name || '')}`, `<div class="sp-form">${RATING_KEYS.map(([k, l]) => `<div class="sp-f"><span>${l}</span>
    <div class="sc-stars" role="radiogroup" aria-label="${l}">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="sc_${k}" value="${n}"><span>${n}★</span></label>`).join('')}</div></div>`).join('')}
  <div class="sp-f"><label for="scRn">Note</label><input id="scRn" placeholder="e.g. Good finish, slow on weekends"></div></div>`, 'Save rating', () => {
  const r = { id: 'rv_' + Date.now().toString(36), date: today(), by: who(), note: v('scRn') };
  RATING_KEYS.forEach(([k]) => { const s = document.querySelector(`#tssFormModal input[name=sc_${k}]:checked`); if (s) r[k] = N(s.value); });
  if (!RATING_KEYS.some(([k]) => r[k])) { showToast('Tap at least one rating', 'error'); return; }
  const x = g(); (x.reviews = x.reviews || []).push(r); touch(x); saveAllData(); closeFormModal(); rerender(); showToast('Rating saved', 'success');
});

// Final settlement: retention released, less advance / material still to recover → one final bill.
function _acc() {
  const c = contractorContext(_gid);
  const paid = billSettlement(c.bills, state).reduce((s, b) => s + N(b.paid), 0);
  return { c, acc: account({ wo: c.wo, bills: c.bills, paid, advanceGiven: c.advanceGiven, ledger: c.ledger }) };
}
window._scFinal = () => {
  const { c, acc } = _acc();
  if (c.bills.some(b => b.type === 'final')) { showToast('Final settlement already done for this contractor on this project', 'info'); return; }
  const fs = finalSettlement(acc);
  const row = (l, val, b) => `<tr><td>${l}</td><td style="text-align:right">${b ? `<b>${money(val)}</b>` : money(val)}</td></tr>`;
  modal(`Final settlement — ${esc(c.g.name)}`, `<table class="prw-table"><tbody>
      ${row('Work done (all bills)', acc.gross)}${row('Net payable on bills', acc.payable)}${row('Paid so far', acc.paid)}${row('Balance on bills', acc.balance, 1)}
      ${row('Retention held — released now', fs.release)}${row('Less advance still to recover', -fs.deductions.advance)}${row('Less material still to recover', -fs.deductions.material)}
      ${row('Final bill (net)', fs.net, 1)}${row('Total to pay to close the account', fs.totalPayable, 1)}</tbody></table>
    ${fs.stillOwedByContractor > 0 ? `<p class="prw-hint warn">Even after this, ${money(fs.stillOwedByContractor)} is still owed by the contractor (advance / material). Recover it before paying.</p>` : ''}
    <p class="prw-hint">Creates final bill FS on the Labour Bills list and closes ${c.wo ? esc(c.wo.woNo) : 'the account'}. Pay it from Labour Bills as usual.</p>`,
  'Create final bill', () => {
    const now = new Date().toISOString();
    const n = arr('labourBills').filter(b => b.type === 'final').length + 1;
    const bill = { id: 'lb_fs_' + Date.now(), billNo: 'FS-' + String(n).padStart(3, '0'), type: 'final', projectId: pid(), gangId: _gid, from: today(), to: today(), date: today(), status: 'approved',
      lines: [{ key: 'ret', boqCode: '', description: 'Retention release (final settlement)', qty: 1, uom: 'LS', rate: fs.release, amount: fs.release, logIds: [] }],
      gross: fs.release, deductions: fs.deductions, net: fs.net, approvedBy: who(), approvedAt: now, certifiedBy: who(), certifiedAt: now, dueDate: today(), createdAt: now, updatedAt: now };
    arr('labourBills').push(bill);
    if (c.wo) { c.wo.status = 'closed'; c.wo.closedOn = today(); c.wo.updatedAt = now; }
    saveAllData(); closeFormModal(); rerender(); showToast(`${bill.billNo} created — ${money(fs.net)} to release`, 'success');
  });
};

window._scPdf = () => {
  const { c, acc } = _acc();
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const m = x => 'Rs ' + Math.round(N(x)).toLocaleString('en-IN');
  let y = getCompanyHeaderForPDF(doc); doc.setFontSize(13); doc.text(`SUB CONTRACTOR ACCOUNT — ${c.g.name || ''}`, 14, y + 5);
  doc.setFontSize(9); doc.text(`Project: ${proj().name || ''}   Work order: ${c.wo?.woNo || '—'}   As on ${today()}`, 14, y + 11);
  doc.autoTable({ startY: y + 15, theme: 'grid', styles: { fontSize: 9 }, columnStyles: { 1: { halign: 'right' } }, body: [
    ['Work order value', m(acc.woValue)], ['Work billed', m(acc.gross)], ['Retention deducted / held', `${m(acc.retention)} / ${m(acc.retentionHeld)}`],
    ['Mobilisation advance paid / recovered', `${m(acc.advanceGiven)} / ${m(acc.advanceRecovered)}`], ['Material recovered / pending', `${m(acc.material)} / ${m(acc.materialPending)}`],
    ['TDS deducted', m(acc.tds)], ['Net payable', m(acc.payable)], ['Paid', m(acc.paid)], ['Balance payable', m(acc.balance)]] });
  const S = billSettlement(c.bills, state);
  if (S.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, head: [['Bill', 'Date', 'Gross', 'Retention', 'Advance', 'Material', 'TDS+other', 'Net', 'Paid']],
    body: S.map(b => { const d = b.deductions || {}; return [b.billNo, b.date, m(b.gross), m(d.retention), m(d.advance), m(d.material), m(N(d.tds) + N(d.other)), m(payableOf(b)), m(b.paid)]; }),
    styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, showHead: 'everyPage' });
  if (c.ledger.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, head: [['Material', 'Issued', 'Returned', 'With contractor', 'Allowed+wastage', 'Excess', 'Recoverable']],
    body: c.ledger.map(x => [x.name, qtyF(x.issued), qtyF(x.returned), `${qtyF(x.net)} ${x.unit}`, x.limit == null ? '—' : qtyF(x.limit), qtyF(x.excess), m(x.recoverable)]), styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] } });
  y = doc.lastAutoTable.finalY + 18; if (y > 270) { doc.addPage(); y = 30; }
  doc.text('For the company: ____________________', 14, y); doc.text('Sub contractor: ____________________', 110, y);
  mobileSavePDF(doc, `Account-${String(c.g.name || 'contractor').replace(/\W+/g, '-')}.pdf`);
};
