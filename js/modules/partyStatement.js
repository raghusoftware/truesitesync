/**
 * partyStatement.js — "Generate Statement" for a Client, Supplier, Labour or Sub Contractor.
 *
 *   window.openPartyStatement(type, id)   date range (From / To) + optional site → preview
 *   preview: party block, summary cards (Opening · Debit · Credit · Closing), the voucher table
 *            with running balance (stacked rows on a phone), then Export PDF / Excel.
 *   PDF:     A4 portrait, company letterhead + logo, party details & GSTIN, summary, table with
 *            repeated header and totals, closing balance in words, signature block, page footer.
 *   Excel:   the same table as an .xlsx (numbers stay numbers).
 *
 * The rows come from partyStatementCalc.js (tested), so the closing balance always equals the
 * balance on the Parties screen.
 */
import { state } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getPdfCurrency } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { formatNumber2, amountToWordsINR } from './format.js?v=1.0.1';
import { statementEntries, buildStatement, drCr, balanceWords } from './partyStatementCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n2 = v => formatNumber2(v || 0, (state.currencySettings || {}).locale || 'en-IN');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fyStart = () => { const d = new Date(); return (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1) + '-04-01'; };
const nice = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const bal = b => Math.abs(b) < 0.005 ? '0.00' : `${n2(Math.abs(b))} ${drCr(b)}`;
const LABEL = { Client: 'Client', Vendor: 'Supplier', Labour: 'Labour', Contractor: 'Sub Contractor' };
const LIST = { Client: 'clients', Vendor: 'vendors', Labour: 'labourMaster', Contractor: 'labourContractors' };

let _ctx = null;  // { type, id, from, to, projectId }

function _party(type, id) { return (state[LIST[type]] || []).find(x => x.id === id) || {}; }
function _partyLines(p) {
  return [
    p.address || p.billingAddress || '',
    [p.phone || p.contact, p.email].filter(Boolean).join(' · '),
    [p.gst || p.gstin ? 'GSTIN: ' + String(p.gst || p.gstin).toUpperCase() : '', p.pan ? 'PAN: ' + String(p.pan).toUpperCase() : ''].filter(Boolean).join('   '),
  ].filter(Boolean);
}
function _calc() {
  const c = _ctx;
  return buildStatement(statementEntries(state, c.type, c.id), { from: c.from, to: c.to, projectId: c.projectId });
}
const _projName = id => (state.projects || []).find(p => p.id === id)?.name || '';

/** Step 1 — date range + site. */
window.openPartyStatement = function (type, id) {
  if (!type || !id) return;
  const p = _party(type, id);
  const prev = _ctx && _ctx.id === id ? _ctx : {};
  const projs = (state.projects || []).filter(x => !x.archived);
  openFormModal(`Statement · ${esc(p.name || LABEL[type])}`, `<div class="sp-form">
    <div class="pst-quick">${[['fy', 'This FY'], ['m', 'This month'], ['pm', 'Last month'], ['all', 'All time']].map(([k, l]) => `<button type="button" class="dl-chip" onclick="window._pstQuick('${k}')">${l}</button>`).join('')}</div>
    <div class="sp-2"><label class="sp-f">From<input id="pstFrom" type="date" value="${esc(prev.from ?? fyStart())}"></label>
      <label class="sp-f">To<input id="pstTo" type="date" value="${esc(prev.to ?? today())}"></label></div>
    <label class="sp-f">Site / project (optional)<select id="pstProj"><option value="">All sites</option>${projs.map(x => `<option value="${x.id}" ${x.id === prev.projectId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <p class="sp-note">Everything before the From date is carried in as the opening balance.</p></div>`,
    { grid: 1, width: 440, onSave: `window._pstGo('${type}','${id}')`, saveLabel: 'Generate Statement' });
};
window._pstQuick = function (k) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const iso = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const r = { fy: [fyStart(), today()], m: [iso(new Date(y, m, 1)), today()], pm: [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))], all: ['', today()] }[k];
  document.getElementById('pstFrom').value = r[0]; document.getElementById('pstTo').value = r[1];
};
window._pstGo = function (type, id) {
  const from = document.getElementById('pstFrom').value, to = document.getElementById('pstTo').value;
  if (from && to && from > to) { showToast('From date is after To date', 'error'); return; }
  _ctx = { type, id, from, to, projectId: document.getElementById('pstProj').value };
  closeFormModal(); _render();
};

/** Step 2 — the preview (full-screen sheet). */
function _render() {
  const c = _ctx, p = _party(c.type, c.id), st = _calc();
  const period = `${c.from ? nice(c.from) : 'Beginning'} – ${nice(c.to || today())}`;
  const body = st.rows.map(r => `<tr><td data-l="Date">${nice(r.date)}</td><td data-l="Ref / Vch No.">${esc(r.ref || '—')}</td><td data-l="Type">${esc(r.type)}</td><td data-l="Description">${esc(r.desc || '')}${!c.projectId && r.projectId ? `<small>${esc(_projName(r.projectId))}</small>` : ''}</td>
      <td class="n" data-l="Debit">${r.dr ? n2(r.dr) : ''}</td><td class="n" data-l="Credit">${r.cr ? n2(r.cr) : ''}</td><td class="n b" data-l="Balance">${bal(r.bal)}</td></tr>`).join('');
  let host = document.getElementById('pstSheet');
  if (!host) { host = document.createElement('div'); host.id = 'pstSheet'; host.className = 'pst-sheet'; host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true'); document.body.appendChild(host); }
  host.innerHTML = `<header class="pst-bar"><button type="button" class="pst-x" aria-label="Close statement" onclick="window._pstClose()">←</button>
      <div><b>Statement of Account</b><small>${esc(p.name || '')}</small></div>
      <button type="button" class="pst-edit" onclick="window.openPartyStatement('${c.type}','${c.id}')">Change</button></header>
    <div class="pst-body">
      <section class="pst-party"><div><b>${esc(p.name || '')}</b><span class="pst-tag">${LABEL[c.type]}</span>${_partyLines(p).map(l => `<small>${esc(l)}</small>`).join('')}</div>
        <div class="pst-per"><small>Period</small><b>${period}</b>${c.projectId ? `<small>Site: ${esc(_projName(c.projectId))}</small>` : ''}</div></section>
      <section class="pst-cards">
        <div><small>Opening balance</small><b>${bal(st.opening)}</b></div>
        <div><small>Total debit</small><b>${n2(st.totalDr)}</b></div>
        <div><small>Total credit</small><b>${n2(st.totalCr)}</b></div>
        <div class="pst-close"><small>Closing balance</small><b>${bal(st.closing)}</b><i>${balanceWords(st.closing, c.type)}</i></div></section>
      <div class="pst-tw"><table class="pst-t"><thead><tr><th>Date</th><th>Ref / Vch No.</th><th>Type</th><th>Description</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
        <tbody><tr class="pst-ob"><td data-l="Date">${c.from ? nice(c.from) : ''}</td><td></td><td colspan="2" data-l="">Opening balance</td><td></td><td></td><td class="n b" data-l="Balance">${bal(st.opening)}</td></tr>
          ${body || `<tr class="pst-none"><td colspan="7">No entries in this period.</td></tr>`}</tbody>
        <tfoot><tr><td colspan="4">Total</td><td class="n" data-l="Total debit">${n2(st.totalDr)}</td><td class="n" data-l="Total credit">${n2(st.totalCr)}</td><td></td></tr>
          <tr><td colspan="6">Closing balance</td><td class="n b" data-l="Closing balance">${bal(st.closing)}</td></tr></tfoot></table></div>
      <p class="pst-hint">Dr = ${c.type === 'Client' ? 'the client owes us' : 'advance with the party'} · Cr = ${c.type === 'Client' ? 'advance from the client' : 'we owe the party'}.</p>
    </div>
    <footer class="pst-foot"><button type="button" class="sp-btn" onclick="window._pstPdf()">Export PDF</button><button type="button" class="sp-btn ghost" onclick="window._pstExcel()">Export Excel</button></footer>`;
  document.body.classList.add('pst-open');
}
window._pstClose = function () {
  const h = document.getElementById('pstSheet'); if (!h) return false;
  h.remove(); document.body.classList.remove('pst-open'); return true;
};
window._pstIsOpen = () => !!document.getElementById('pstSheet');

const _file = ext => {
  const p = _party(_ctx.type, _ctx.id);
  return `Statement-${(p.name || 'Party')}-${_ctx.from || 'start'}-to-${_ctx.to || today()}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') + '.' + ext;
};

window._pstPdf = function () {
  if (!window.jspdf?.jsPDF) { showToast('PDF library not loaded — refresh', 'error'); return; }
  try {
    const c = _ctx, p = _party(c.type, c.id), st = _calc(), cur = getPdfCurrency();
    const doc = new window.jspdf.jsPDF('p', 'mm', 'a4');
    const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight(), ml = 12;
    let y = getCompanyHeaderForPDF(doc) + 2;
    doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text('STATEMENT OF ACCOUNT', pw / 2, y, { align: 'center' }); y += 6;
    // Party block (left) + period (right)
    doc.setDrawColor(203, 213, 225); doc.setLineWidth(0.2);
    const lines = _partyLines(p);
    const bh = 8 + lines.length * 4.2 + 2;
    doc.rect(ml, y, pw - 2 * ml, bh);
    doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 116, 139); doc.text(LABEL[c.type].toUpperCase(), ml + 3, y + 4.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(15, 23, 42); doc.text(String(p.name || ''), ml + 3, y + 9);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    lines.forEach((l, i) => doc.text(doc.splitTextToSize(l, 110)[0], ml + 3, y + 13.2 + i * 4.2));
    const rx = pw - ml - 3;
    doc.setFontSize(8); doc.setTextColor(100, 116, 139); doc.text('PERIOD', rx, y + 4.5, { align: 'right' });
    doc.setFontSize(9.5); doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold');
    doc.text(`${c.from ? nice(c.from) : 'Beginning'} to ${nice(c.to || today())}`, rx, y + 9, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    if (c.projectId) doc.text('Site: ' + _projName(c.projectId), rx, y + 13.2, { align: 'right' });
    doc.text('Printed ' + nice(today()), rx, y + (c.projectId ? 17.4 : 13.2), { align: 'right' });
    y += bh + 4;
    // Summary cards
    const cards = [['Opening Balance', bal(st.opening)], ['Total Debit', n2(st.totalDr)], ['Total Credit', n2(st.totalCr)], ['Closing Balance', bal(st.closing)]];
    const cw = (pw - 2 * ml - 3 * 3) / 4;
    cards.forEach(([k, v], i) => {
      const x = ml + i * (cw + 3);
      doc.setDrawColor(203, 213, 225); doc.setLineWidth(i === 3 ? 0.5 : 0.2); doc.rect(x, y, cw, 13);
      doc.setFontSize(7.5); doc.setTextColor(100, 116, 139); doc.setFont('helvetica', 'normal'); doc.text(k.toUpperCase(), x + 2.5, y + 4.6);
      doc.setFontSize(10); doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.text(cur + v, x + 2.5, y + 10.2);
    });
    y += 17;
    const body = [[c.from ? nice(c.from) : '', '', { content: 'Opening Balance', colSpan: 2, styles: { fontStyle: 'bold' } }, '', '', { content: bal(st.opening), styles: { fontStyle: 'bold' } }]];
    st.rows.forEach(r => body.push([nice(r.date), r.ref || '', r.type, [r.desc, !c.projectId && r.projectId ? _projName(r.projectId) : ''].filter(Boolean).join('\n'), r.dr ? n2(r.dr) : '', r.cr ? n2(r.cr) : '', bal(r.bal)]));
    doc.autoTable({
      startY: y, margin: { left: ml, right: ml, bottom: 16 }, theme: 'grid', showHead: 'everyPage', showFoot: 'lastPage',
      head: [['Date', 'Ref / Vch No.', 'Type', 'Description', 'Debit', 'Credit', 'Balance']], body,
      foot: [[{ content: 'Total', colSpan: 4, styles: { halign: 'right' } }, n2(st.totalDr), n2(st.totalCr), ''],
             [{ content: 'Closing Balance', colSpan: 6, styles: { halign: 'right' } }, bal(st.closing)]],
      styles: { fontSize: 8, cellPadding: 1.6, textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.1, valign: 'top' },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 24 }, 2: { cellWidth: 24 }, 3: { cellWidth: 'auto' }, 4: { cellWidth: 23, halign: 'right' }, 5: { cellWidth: 23, halign: 'right' }, 6: { cellWidth: 27, halign: 'right' } },
      didParseCell: d => { if (d.section !== 'body' && d.column.index >= 4) d.cell.styles.halign = 'right'; },
    });
    y = doc.lastAutoTable.finalY + 6;
    if (y + 40 > ph - 16) { doc.addPage(); y = 18; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
    doc.text(`Closing balance: ${cur}${bal(st.closing)} — ${balanceWords(st.closing, c.type)}`, ml, y); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    try { doc.text(doc.splitTextToSize('In words: ' + amountToWordsINR(Math.abs(st.closing)), pw - 2 * ml), ml, y); y += 5; } catch {}
    doc.setTextColor(100, 116, 139); doc.setFontSize(8);
    doc.text(doc.splitTextToSize('Please check this statement and let us know of any difference within 15 days; otherwise it will be taken as confirmed.', pw - 2 * ml), ml, y); y += 12;
    doc.setTextColor(15, 23, 42); doc.setDrawColor(100, 116, 139);
    const cp = state.companyProfile || {};
    doc.line(ml, y + 10, ml + 62, y + 10); doc.line(pw - ml - 62, y + 10, pw - ml, y + 10);
    doc.setFontSize(8.5); doc.text('For ' + (cp.CompanyName || 'the company'), ml, y + 14); doc.text('Authorised signatory', ml, y + 18);
    doc.text('Confirmed by ' + (p.name || LABEL[c.type]), pw - ml, y + 14, { align: 'right' }); doc.text('Signature, seal & date', pw - ml, y + 18, { align: 'right' });
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(148, 163, 184);
      doc.text(`${p.name || ''} · Statement ${c.from ? nice(c.from) : ''} – ${nice(c.to || today())}`, ml, ph - 7);
      doc.text(`Page ${i} of ${pages}`, pw - ml, ph - 7, { align: 'right' });
    }
    mobileSavePDF(doc, _file('pdf'));
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};

window._pstExcel = function () {
  if (!window.XLSX) { showToast('Excel library still loading — try again in a moment', 'warning'); return; }
  try {
    const c = _ctx, p = _party(c.type, c.id), st = _calc(), cp = state.companyProfile || {};
    const num = v => Math.round((v || 0) * 100) / 100;
    const aoa = [[cp.CompanyName || ''], [cp.Address || ''], ['Statement of Account'], [],
      [LABEL[c.type] + ':', p.name || ''], ...(_partyLines(p).map(l => ['', l])),
      ['Period:', `${c.from || 'Beginning'} to ${c.to || today()}`], ...(c.projectId ? [['Site:', _projName(c.projectId)]] : []), [],
      ['Opening balance', num(Math.abs(st.opening)), drCr(st.opening)], ['Total debit', num(st.totalDr)], ['Total credit', num(st.totalCr)], ['Closing balance', num(Math.abs(st.closing)), drCr(st.closing)], [],
      ['Date', 'Ref / Vch No.', 'Type', 'Description', 'Site', 'Debit', 'Credit', 'Balance', 'Dr/Cr'],
      [c.from || '', '', 'Opening balance', '', '', '', '', num(Math.abs(st.opening)), drCr(st.opening)]];
    st.rows.forEach(r => aoa.push([r.date, r.ref, r.type, r.desc, _projName(r.projectId), r.dr || '', r.cr || '', num(Math.abs(r.bal)), drCr(r.bal)]));
    aoa.push(['', '', 'Total', '', '', num(st.totalDr), num(st.totalCr), '', ''], ['', '', 'Closing balance', '', '', '', '', num(Math.abs(st.closing)), drCr(st.closing)]);
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [12, 16, 18, 36, 18, 14, 14, 14, 6].map(w => ({ wch: w }));
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'Statement');
    mobileSaveXLSX(wb, _file('xlsx'));
  } catch (e) { console.error(e); showToast('Excel error: ' + e.message, 'error'); }
};
