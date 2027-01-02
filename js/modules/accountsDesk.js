/**
 * accountsDesk.js — Business → Finance → 🧾 Accounts Desk.
 *
 *   Projects P&L   every project side by side: revised contract, work done, billed, received,
 *                  cost to date, margin on work done, approved budget, forecast cost and margin.
 *   Payables       supplier bills and sub contractor bills by age (not due, 0–30 … 90+ days late).
 *   Bank recon     import a bank statement (CSV / Excel), auto-match to the app's entries for that
 *                  account, book bank charges / interest, manual match, reconciliation statement.
 *   GSTR-2B        import the portal’s 2B (JSON or Excel) for a month and match purchase bills:
 *                  matched, value differs, number differs, missing bills, ITC at risk.
 *   Tally export   sales, purchases, receipts and payments as Tally Prime import XML (with ledgers).
 *
 * Data (synced): bankRecons. Rules: accountsDeskCalc.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, mobileDownloadBlob, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import { settledAmount } from './deductions.js';
import { movements, accountKind } from './bankCashCalc.js';
import { billSettlement } from './pieceRateCalc.js?v=1.2.0';
import { BUCKETS, ageing, parseStatement, bankMatch, reconStatement, parse2B, gstMatch, normGstin, tallyXml, balanceVoucher, gstSplit } from './accountsDeskCalc.js?v=1.0.0';
import { contractValue } from './costCtrlCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const pct = v => v == null || !Number.isFinite(v) ? '—' : (Math.round(v * 10) / 10) + '%';
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const save = () => { saveAllData(); setTimeout(() => window.renderAccountsDesk?.(), 0); };
const nameOf = (k, id) => (state[k] || []).find(x => x.id === id)?.name || '';
const modal = (title, html, label, fn, width = 620) => { window._adOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._adOk()' : '' }); };
const pdfDoc = (o = 'landscape') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const foot = doc => { const n = doc.internal.getNumberOfPages(); for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.text(`Page ${i} of ${n}`, doc.internal.pageSize.getWidth() - 30, doc.internal.pageSize.getHeight() - 6); } };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet); mobileSaveXLSX(wb, file);
};

let _tab = 'pnl', _payKind = '', _openParty = '', _bank = null, _gst = null, _gstMonth = '';

export function renderAccountsDesk() {
  const root = document.getElementById('adRoot'); if (!root) return;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._adTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp ad">
    <header class="sp-head"><div><h2>Accounts Desk</h2><small>Reconcile, age and export — all projects</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('pnl', 'Projects P&amp;L')}${tab('pay', 'Payables ageing')}${tab('bank', 'Bank reconciliation')}${tab('gst', 'GSTR-2B match')}${tab('tally', 'Tally export')}</div>
    <div id="adBody">${_tab === 'pay' ? payTab() : _tab === 'bank' ? bankTab() : _tab === 'gst' ? gstTab() : _tab === 'tally' ? tallyTab() : pnlTab()}</div></div>`;
}
window.renderAccountsDesk = renderAccountsDesk;
window._adTab = k => { _tab = k; renderAccountsDesk(); };

/* ── Projects P&L ───────────────────────────────────────────────────────────── */
function pnlRows() {
  return (state.projects || []).filter(p => !p.deleted && !p.archived).map(p => {
    let d = null; try { d = window.costData?.(p.id); } catch {}
    const pnl = d?.pnl || (window.computeProjectPnL?.(p.id) || {});
    const contract = contractValue(p), earned = N(pnl.earned), billed = N(pnl.billed);
    const received = (state.paymentsIn || []).filter(x => x.projectId === p.id).reduce((s, x) => s + settledAmount(x), 0);
    const cost = d ? d.report.totals.actual : N(pnl.totalCost);
    const budget = d ? d.report.totals.budget : 0, eac = d ? d.report.totals.eac : 0;
    const margin = earned - cost;
    return { id: p.id, name: p.name || 'Project', contract, earned, billed, received, cost, margin, marginPct: earned > 0 ? margin / earned * 100 : null,
      budget, eac, fcMargin: eac > 0 ? contract - eac : null, fcPct: eac > 0 && contract > 0 ? (contract - eac) / contract * 100 : null, progress: contract > 0 ? earned / contract * 100 : null };
  }).sort((a, b) => (a.marginPct ?? 999) - (b.marginPct ?? 999));
}
function pnlTab() {
  const R = pnlRows();
  if (!R.length) return '<div class="sp-empty"><b>No projects yet</b></div>';
  const T = k => R.reduce((s, r) => s + N(r[k]), 0);
  const tm = T('earned') - T('cost');
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Work done (all projects)</small><b>${money(T('earned'))}</b></div><div class="cc-kpi"><small>Cost to date</small><b>${money(T('cost'))}</b></div>
      <div class="cc-kpi ${tm < 0 ? 'bad' : 'ok'}"><small>Margin on work done</small><b>${money(tm)}</b><span>${pct(T('earned') ? tm / T('earned') * 100 : null)}</span></div>
      <div class="cc-kpi"><small>Billed · received</small><b>${money(T('billed'))}</b><span>${money(T('received'))} received</span></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._adPnlPdf()">📄 PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._adPnlXlsx()">📊 Excel</button></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Project</th><th>Contract</th><th>Work done</th><th>Billed</th><th>Received</th><th>Cost to date</th><th>Margin</th><th>Budget</th><th>Forecast cost</th><th>Forecast margin</th></tr></thead><tbody>
    ${R.map(r => `<tr class="${r.margin < 0 ? 'over' : ''}"><td data-l="Project"><b>${esc(r.name)}</b><small>${r.progress == null ? '' : pct(r.progress) + ' done'}</small></td>
      <td data-l="Contract">${money(r.contract)}</td><td data-l="Work done">${money(r.earned)}</td><td data-l="Billed">${money(r.billed)}</td><td data-l="Received">${money(r.received)}</td>
      <td data-l="Cost to date">${money(r.cost)}</td><td data-l="Margin" class="${r.margin < 0 ? 'neg' : ''}"><b>${money(r.margin)}</b> <small>${pct(r.marginPct)}</small></td>
      <td data-l="Budget">${r.budget ? money(r.budget) : '—'}</td><td data-l="Forecast cost">${r.eac ? money(r.eac) : '—'}</td><td data-l="Forecast margin" class="${N(r.fcMargin) < 0 ? 'neg' : ''}">${r.fcMargin == null ? '—' : money(r.fcMargin) + ' <small>' + pct(r.fcPct) + '</small>'}</td></tr>`).join('')}
    </tbody></table></div><p class="sp-note">Sorted weakest margin first. Cost to date and forecast come from each project’s Budget &amp; Cost.</p>`;
}
const _pnlAoa = () => [['Project', 'Contract', 'Work done', 'Billed', 'Received', 'Cost to date', 'Margin', 'Margin %', 'Budget', 'Forecast cost', 'Forecast margin', 'Forecast margin %'],
  ...pnlRows().map(r => [r.name, Math.round(r.contract), Math.round(r.earned), Math.round(r.billed), Math.round(r.received), Math.round(r.cost), Math.round(r.margin), r.marginPct == null ? '' : Math.round(r.marginPct * 10) / 10, Math.round(r.budget), Math.round(r.eac), r.fcMargin == null ? '' : Math.round(r.fcMargin), r.fcPct == null ? '' : Math.round(r.fcPct * 10) / 10])];
window._adPnlXlsx = () => { try { xlsx(_pnlAoa(), 'Projects P&L', `Projects-PnL-${today()}.xlsx`, [26, 13, 13, 13, 13, 13, 13, 9, 13, 13, 13, 9]); } catch (e) { showToast('Excel error: ' + e.message, 'error'); } };
window._adPnlPdf = () => {
  try {
    const doc = pdfDoc(); const y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Projects P&L', 14, y + 4); doc.setFont(undefined, 'normal'); doc.setFontSize(8.5); doc.text(`As of ${nice(today())} · amounts in Rs`, 14, y + 9);
    const A = _pnlAoa();
    doc.autoTable({ startY: y + 12, theme: 'grid', styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, head: [A[0]], body: A.slice(1).map(r => r.map((x, i) => i && typeof x === 'number' && ![7, 11].includes(i) ? plain(x) : x)) });
    foot(doc); mobileSavePDF(doc, `Projects-PnL-${today()}.pdf`);
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};

/* ── Payables ageing ─────────────────────────────────────────────────────────── */
function payData() {
  const t = today(), bills = [], pays = [];
  const termsOf = vid => N((state.vendors || []).find(x => x.id === vid)?.paymentTermsDays) || N(state.cashFlowSettings?.creditDays) || 30;
  const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  if (_payKind !== 'sub') {
    (state.vendorMaterials || []).filter(b => !b.deleted).forEach(b => bills.push({ kind: 'Supplier', partyId: 'v:' + b.vendorId, partyName: nameOf('vendors', b.vendorId) || 'Supplier', id: b.id, no: b.billNo || 'Bill', date: (b.date || '').slice(0, 10), dueDate: b.dueDate || (b.date ? add(b.date.slice(0, 10), termsOf(b.vendorId)) : ''), amount: N(b.totalAmount) || N(b.amount) }));
    (state.vendorPayments || []).forEach(p => pays.push({ partyId: 'v:' + p.vendorId, amount: settledAmount(p) }));
  }
  if (_payKind !== 'sup') {
    billSettlement(state.labourBills || [], state).filter(b => b.open > 0.005).forEach(b => bills.push({ kind: 'Sub contractor', partyId: 'g:' + b.gangId, partyName: nameOf('labourContractors', b.gangId) || 'Sub contractor', id: b.id, no: b.billNo || 'Bill', date: b.date || '', dueDate: b.dueDate || b.date || '', amount: b.open }));
  }
  return ageing(bills, pays, t);
}
function payTab() {
  const a = payData();
  const seg = (k, l) => `<button type="button" class="sp-chip${_payKind === k ? ' on' : ''}" onclick="window._adPayKind('${k}')">${l}</button>`;
  return `<div class="vo-chips" style="margin:10px 0">${seg('', 'All')}${seg('sup', 'Suppliers')}${seg('sub', 'Sub contractors')}</div>
    <div class="cc-kpis">${BUCKETS.map((b, i) => `<div class="cc-kpi ${i >= 3 && a.totals[i] ? 'bad' : ''}"><small>${b === 'Not due' ? 'Not yet due' : b + ' days late'}</small><b>${money(a.totals[i])}</b></div>`).join('')}
      <div class="cc-kpi"><small>Total payable</small><b>${money(a.total)}</b><span>${money(a.overdue)} overdue</span></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._adPayPdf()">📄 PDF</button><button type="button" class="sp-btn ghost sm" onclick="window._adPayXlsx()">📊 Excel</button></div>
    ${a.rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Party</th>${BUCKETS.map(b => `<th>${b}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${a.rows.map(r => `<tr class="${r.buckets[4] ? 'over' : ''}"><td data-l="Party"><button type="button" class="prw-link" onclick="window._adParty('${esc(r.partyId)}')"><b>${esc(r.name)}</b></button><small>${esc(r.bills[0]?.kind || '')} · ${r.bills.length} bill${r.bills.length === 1 ? '' : 's'}${r.oldestDays > 0 ? ` · oldest ${r.oldestDays}d late` : ''}</small>
        ${_openParty === r.partyId ? `<div class="ad-bills">${r.bills.map(b => `<div><span>${esc(b.no)} · ${nice(b.date)}</span><span>${b.late > 0 ? b.late + 'd late' : 'due ' + nice(b.dueDate)}</span><b>${money(b.open)}</b></div>`).join('')}</div>` : ''}</td>
        ${r.buckets.map((x, i) => `<td data-l="${BUCKETS[i]}">${x ? money(x) : '—'}</td>`).join('')}<td data-l="Total"><b>${money(r.total)}</b></td></tr>`).join('')}
    </tbody></table></div>` : '<div class="sp-empty"><b>Nothing payable</b><span>All supplier and sub contractor bills are paid.</span></div>'}
    ${a.advances.length ? `<p class="sp-note">Paid in advance (more paid than billed): ${a.advances.map(x => esc(x.partyId.startsWith('v:') ? nameOf('vendors', x.partyId.slice(2)) : nameOf('labourContractors', x.partyId.slice(2))) + ' ' + money(x.amount)).join(', ')}</p>` : ''}`;
}
window._adPayKind = k => { _payKind = k; renderAccountsDesk(); };
window._adParty = id => { _openParty = _openParty === id ? '' : id; renderAccountsDesk(); };
const _payAoa = () => { const a = payData(); return [['Party', 'Type', ...BUCKETS, 'Total', 'Oldest days late'], ...a.rows.map(r => [r.name, r.bills[0]?.kind || '', ...r.buckets, r.total, r.oldestDays]), ['Total', '', ...a.totals, a.total, '']]; };
window._adPayXlsx = () => { try { xlsx(_payAoa(), 'Payables ageing', `Payables-ageing-${today()}.xlsx`, [28, 14, 12, 12, 12, 12, 12, 13, 10]); } catch (e) { showToast('Excel error: ' + e.message, 'error'); } };
window._adPayPdf = () => {
  try {
    const doc = pdfDoc(); const y = getCompanyHeaderForPDF(doc); const A = _payAoa();
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Payables Ageing', 14, y + 4); doc.setFont(undefined, 'normal'); doc.setFontSize(8.5); doc.text(`As of ${nice(today())} · days past due date · Rs`, 14, y + 9);
    doc.autoTable({ startY: y + 12, theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [30, 41, 59] }, head: [A[0]], body: A.slice(1, -1).map(r => r.map((x, i) => i >= 2 && i <= 7 ? plain(x) : x)), foot: [A.at(-1).map((x, i) => i >= 2 && i <= 7 ? plain(x) : x)] });
    foot(doc); mobileSavePDF(doc, `Payables-ageing-${today()}.pdf`);
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};

/* ── Bank reconciliation ─────────────────────────────────────────────────────── */
const bankAccounts = () => (state.accounts || []).filter(a => accountKind(a) !== 'cash' && !a.deleted);
const mvKey = m => `${m.src}:${m.id}:${m.leg || ''}`;
function bookFor(accountId, from, to) {
  return movements(state).filter(m => m.accountId === accountId && m.date >= from && m.date <= to).map(m => ({ key: mvKey(m), date: m.date, amount: m.amount, party: m.party, note: m.note, type: m.type }));
}
function bookBalanceAt(accountId, date) {
  const a = (state.accounts || []).find(x => x.id === accountId);
  return N(a?.openingBalance) + movements(state).filter(m => m.accountId === accountId && m.date <= date).reduce((s, m) => s + m.amount, 0);
}
function bankTab() {
  const accs = bankAccounts();
  if (!accs.length) return '<div class="sp-empty"><b>No bank account</b><span>Add your bank account in Bank &amp; Cash first.</span></div>';
  const past = arr('bankRecons').filter(r => !r.deleted).sort((a, b) => (b.to || '').localeCompare(a.to || ''));
  const head = `<div class="sp-card"><div class="sp-form"><div class="sp-2">
      <label class="sp-f"><span>Bank account</span><select id="adBankAcc">${accs.map(a => `<option value="${a.id}" ${_bank?.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="sp-f"><span>Bank statement (CSV / Excel)</span><input id="adBankFile" type="file" accept=".csv,.xls,.xlsx" onchange="window._adBankFile(this)"></label></div>
      <p class="sp-note">Download the statement from net banking as Excel or CSV. Lines are matched to receipts, payments, expenses and transfers you entered for this account (same amount, within 4 days).</p></div></div>`;
  if (!_bank) return head + (past.length ? `<div class="sp-card"><div class="sp-card-t"><b>Saved reconciliations</b></div>${past.map(r => `<div class="cc-entry"><div><b>${esc(nameOf('accounts', r.accountId) || 'Account')}</b> · ${nice(r.from)} – ${nice(r.to)}<small>${r.matched} matched · difference ${r.difference == null ? '—' : money(r.difference)} · ${esc(r.by || '')}</small></div><button type="button" class="prw-btn sm ghost" onclick="window._adBankOpen('${r.id}')">Open</button></div>`).join('')}</div>` : '');
  // Book entries a few days before the statement starts can clear inside it; unmatched ones that early
  // belong to the previous statement, so only entries inside the period count as 'only in books'.
  const B = _bank, early = (() => { const d = new Date(B.from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10); })();
  const m0 = bankMatch(bookFor(B.accountId, early, B.to), B.rows, { keep: B.keep || {} });
  const m = { ...m0, unBook: m0.unBook.filter(b => b.date >= B.from) };
  const bookBal = bookBalanceAt(B.accountId, B.to), lastBal = [...B.rows].reverse().find(r => r.balance != null)?.balance ?? null;
  const rs = reconStatement({ bookBalance: bookBal, bankBalance: B.closing ?? lastBal, unBook: m.unBook, unBank: m.unBank });
  _bank._last = { m, rs };
  const row = (l, val, cls = '') => `<div class="cc-prow ${cls}"><span>${l}</span><b>${val}</b></div>`;
  return head + `<div class="cc-kpis"><div class="cc-kpi ok"><small>Matched</small><b>${m.pairs.length}</b><span>of ${B.rows.length} statement lines</span></div>
      <div class="cc-kpi ${m.unBank.length ? 'bad' : ''}"><small>Only in bank</small><b>${m.unBank.length}</b><span>charges, interest, unknown</span></div>
      <div class="cc-kpi"><small>Only in books</small><b>${m.unBook.length}</b><span>cheques not cleared yet</span></div>
      <div class="cc-kpi ${rs.difference ? 'bad' : 'ok'}"><small>Difference</small><b>${rs.difference == null ? '—' : money(rs.difference)}</b><span>${rs.difference ? 'find before closing' : 'reconciled'}</span></div></div>
    <div class="sp-card"><div class="sp-card-t"><b>Reconciliation statement · ${nice(B.to)}</b></div>
      ${row('Balance as per books', money(rs.bookBalance))}${row('Add: payments not yet in bank', money(rs.notPresented))}${row('Less: receipts not yet in bank', money(rs.notCleared))}
      ${row('Add: credits only in bank (interest, direct deposits)', money(rs.bankCredits))}${row('Less: debits only in bank (charges)', money(rs.bankDebits))}
      ${row('Balance as per bank (worked out)', money(rs.derivedBank), 'pos')}
      <div class="cc-prow"><span>Closing balance on the statement</span><input id="adBankClose" type="number" inputmode="decimal" step="any" value="${rs.bankBalance ?? ''}" onchange="window._adBankClose(this.value)" aria-label="Closing balance on statement"></div>
      <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._adBankSave()">Save reconciliation</button><button type="button" class="sp-btn ghost" onclick="window._adBankPdf()">📄 PDF</button><button type="button" class="sp-btn ghost" onclick="window._adBankClear()">Close</button></div></div>
    ${m.unBank.length ? `<div class="sp-card"><div class="sp-card-t"><b>Only in bank (${m.unBank.length})</b></div>${m.unBank.map(r => {
      const cands = m.unBook.filter(b => Math.abs(b.amount - r.amount) < 0.01);
      return `<div class="cc-entry ad-line"><div><b class="${r.amount < 0 ? 'neg' : 'pos'}">${money(r.amount)}</b> · ${nice(r.date)}<small>${esc(r.desc)}${r.ref ? ' · ' + esc(r.ref) : ''}</small></div>
        <div class="pr-actions">${cands.length ? `<select aria-label="Match to book entry" onchange="window._adBankKeep(${r.idx}, this.value)"><option value="">Match to…</option>${cands.map(c => `<option value="${esc(c.key)}">${nice(c.date)} ${esc(c.party)}</option>`).join('')}</select>` : ''}
          <button type="button" class="prw-btn sm" onclick="window._adBankBook(${r.idx})">${r.amount < 0 ? 'Book as bank charge' : 'Book as income'}</button></div></div>`;
    }).join('')}</div>` : ''}
    ${m.unBook.length ? `<div class="sp-card"><div class="sp-card-t"><b>Only in books (${m.unBook.length})</b></div>${m.unBook.map(b => `<div class="cc-entry"><div><b>${money(b.amount)}</b> · ${nice(b.date)}<small>${esc(b.party)}${b.note ? ' · ' + esc(b.note) : ''}</small></div><small>${b.amount < 0 ? 'not presented' : 'not credited'}</small></div>`).join('')}</div>` : ''}`;
}
window._adBankFile = inp => {
  const f = inp.files?.[0]; if (!f) return;
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const r = new FileReader();
  r.onload = e => {
    try {
      const wb = window.XLSX.read(e.target.result, { type: 'array', cellDates: false, raw: false });
      const aoa = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const s = parseStatement(aoa);
      if (s.error) return showToast(s.error, 'error');
      const dates = s.rows.map(x => x.date).sort();
      _bank = { accountId: v('adBankAcc'), file: f.name, rows: s.rows, from: dates[0], to: dates.at(-1), keep: {} };
      renderAccountsDesk(); showToast(`${s.rows.length} statement lines read`, 'success');
    } catch (err) { console.error(err); showToast('Could not read the file: ' + err.message, 'error'); }
  };
  r.readAsArrayBuffer(f);
};
window._adBankKeep = (idx, key) => { if (!_bank) return; _bank.keep = _bank.keep || {}; if (key) _bank.keep[idx] = key; else delete _bank.keep[idx]; renderAccountsDesk(); };
window._adBankClose = val => { if (_bank) { _bank.closing = val === '' ? null : N(val); renderAccountsDesk(); } };
window._adBankClear = () => { _bank = null; renderAccountsDesk(); };
window._adBankBook = idx => {
  const r = _bank?.rows.find(x => x.idx === idx); if (!r) return;
  const rec = { id: uid(r.amount < 0 ? 'exp' : 'oi'), date: r.date, amount: Math.abs(r.amount), accountId: _bank.accountId, ref: r.ref || r.desc.slice(0, 40), createdAt: new Date().toISOString() };
  if (r.amount < 0) arr('expenses').push(window.stampCreate ? window.stampCreate({ ...rec, category: 'Bank Charges', head: 'Bank Charges', remarks: r.desc, party: 'Bank' }) : { ...rec, category: 'Bank Charges', remarks: r.desc });
  else arr('otherIncome').push(window.stampCreate ? window.stampCreate({ ...rec, source: /int/i.test(r.desc) ? 'Bank interest' : 'Bank credit', note: r.desc }) : { ...rec, source: 'Bank credit' });
  saveAllData(); renderAccountsDesk(); showToast(r.amount < 0 ? 'Booked as bank charge' : 'Booked as income', 'success');
};
window._adBankSave = () => {
  if (!_bank?._last) return;
  const { m, rs } = _bank._last, keep = {}; m.pairs.forEach(p => { keep[p.bankIdx] = p.key; });
  const rec = { id: _bank.id || uid('brs'), accountId: _bank.accountId, file: _bank.file, from: _bank.from, to: _bank.to, rows: _bank.rows, keep, closing: rs.bankBalance, matched: m.pairs.length, difference: rs.difference, by: who(), savedAt: new Date().toISOString() };
  const L = arr('bankRecons'), i = L.findIndex(x => x.id === rec.id);
  if (i >= 0) L[i] = { ...L[i], ...rec }; else L.push(window.stampCreate ? window.stampCreate(rec) : rec);
  _bank.id = rec.id; save(); showToast('Reconciliation saved', 'success');
};
window._adBankOpen = id => { const r = arr('bankRecons').find(x => x.id === id); if (!r) return; _bank = { id: r.id, accountId: r.accountId, file: r.file, rows: r.rows, from: r.from, to: r.to, keep: { ...(r.keep || {}) }, closing: r.closing }; renderAccountsDesk(); };
window._adBankPdf = () => {
  try {
    if (!_bank?._last) return; const { m, rs } = _bank._last;
    const doc = pdfDoc('portrait'); const y = getCompanyHeaderForPDF(doc);
    doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Bank Reconciliation Statement', 14, y + 4); doc.setFont(undefined, 'normal'); doc.setFontSize(9);
    doc.text(`${nameOf('accounts', _bank.accountId)} · ${nice(_bank.from)} to ${nice(_bank.to)}`, 14, y + 10);
    doc.autoTable({ startY: y + 14, theme: 'plain', styles: { fontSize: 9.5 }, columnStyles: { 1: { halign: 'right' } }, body: [['Balance as per books', plain(rs.bookBalance)], ['Add: payments not yet presented', plain(rs.notPresented)], ['Less: receipts not yet credited', plain(rs.notCleared)], ['Add: credits only in bank', plain(rs.bankCredits)], ['Less: debits only in bank', plain(rs.bankDebits)], ['Balance as per bank (worked out)', plain(rs.derivedBank)], ['Closing balance on statement', rs.bankBalance == null ? '—' : plain(rs.bankBalance)], ['Difference', rs.difference == null ? '—' : plain(rs.difference)]] });
    const L = [...m.unBook.map(b => [nice(b.date), 'In books only', b.party + (b.note ? ' · ' + b.note : ''), plain(b.amount)]), ...m.unBank.map(r => [nice(r.date), 'In bank only', r.desc, plain(r.amount)])];
    if (L.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [30, 41, 59] }, head: [['Date', 'Item', 'Details', 'Amount']], body: L, columnStyles: { 3: { halign: 'right' } } });
    foot(doc); mobileSavePDF(doc, `BRS-${(nameOf('accounts', _bank.accountId) || 'bank').replace(/\W+/g, '-')}-${_bank.to}.pdf`);
  } catch (e) { console.error(e); showToast('PDF error: ' + e.message, 'error'); }
};

/* ── GSTR-2B ─────────────────────────────────────────────────────────────────── */
function booksForMonth(ym) {
  return (state.vendorMaterials || []).filter(b => !b.deleted && (b.date || '').slice(0, 7) === ym).map(b => {
    const vd = (state.vendors || []).find(x => x.id === b.vendorId) || {};
    const tax = N(b.cgst) + N(b.sgst) + N(b.igst) || N(b.gstAmount) || N(b.extras?.gst);
    return { id: b.id, gstin: vd.gst || vd.gstin || '', name: vd.name || 'Supplier', invNo: b.billNo || '', date: (b.date || '').slice(0, 10), taxable: N(b.taxableAmount), tax };
  });
}
function gstTab() {
  if (!_gstMonth) { const d = new Date(); d.setMonth(d.getMonth() - 1); _gstMonth = d.toISOString().slice(0, 7); }
  const head = `<div class="sp-card"><div class="sp-form"><div class="sp-2">
    <label class="sp-f"><span>Return period</span><input id="adGstMonth" type="month" value="${_gstMonth}" onchange="window._adGstMonth(this.value)"></label>
    <label class="sp-f"><span>GSTR-2B file (JSON or Excel from the GST portal)</span><input type="file" accept=".json,.xls,.xlsx" onchange="window._adGstFile(this)"></label></div>
    <p class="sp-note">GST portal → Returns → GSTR-2B → Download (JSON or Excel). Your purchase bills dated in ${esc(_gstMonth)} are matched by supplier GSTIN and invoice number.</p></div></div>`;
  if (!_gst || _gst.month !== _gstMonth) return head + `<p class="sp-note">${booksForMonth(_gstMonth).length} purchase bills in your books for this month.</p>`;
  const r = _gst.res, t = r.totals;
  const sec = (title, list, fn, cls = '') => list.length ? `<details class="pk-det" ${cls === 'bad' ? 'open' : ''}><summary><b>${title}</b> (${list.length})</summary><div class="cc-table-wrap"><table class="cc-tbl ad-gst"><tbody>${list.map(fn).join('')}</tbody></table></div></details>` : '';
  const bk = b => `<td data-l="Supplier"><b>${esc(b.name)}</b><small>${esc(b.gstin || 'no GSTIN')}</small></td><td data-l="Bill">${esc(b.invNo)} · ${nice(b.date)}</td>`;
  return head + `<div class="cc-kpis"><div class="cc-kpi ok"><small>Matched</small><b>${r.matched.length}</b></div>
      <div class="cc-kpi ${r.onlyBooks.length ? 'bad' : ''}"><small>ITC at risk</small><b>${money(t.atRisk)}</b><span>${r.onlyBooks.length} bills not in 2B — supplier hasn’t filed</span></div>
      <div class="cc-kpi ${r.only2B.length ? 'bad' : ''}"><small>Missing in books</small><b>${money(t.missingBills)}</b><span>${r.only2B.length} invoices in 2B only</span></div>
      <div class="cc-kpi ${r.valueDiff.length ? 'bad' : ''}"><small>Tax differs</small><b>${money(t.diff)}</b><span>${r.valueDiff.length} invoices</span></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn ghost sm" onclick="window._adGstXlsx()">📊 Excel</button></div>
    ${sec('Not in 2B — ITC at risk', r.onlyBooks, b => `<tr>${bk(b)}<td data-l="Tax">${money(b.tax)}</td></tr>`, 'bad')}
    ${sec('In 2B but not in your books', r.only2B, p => `<tr><td data-l="Supplier"><b>${esc(p.name)}</b><small>${esc(p.gstin)}</small></td><td data-l="Invoice">${esc(p.invNo)} · ${nice(p.date)}</td><td data-l="Tax">${money(p.tax)}</td></tr>`, 'bad')}
    ${sec('Tax amount differs', r.valueDiff, x => `<tr>${bk(x.book)}<td data-l="Books">${money(x.book.tax)}</td><td data-l="2B">${money(x.portal.tax)}</td><td data-l="Difference" class="neg">${money(x.diff)}</td></tr>`, 'bad')}
    ${sec('Invoice number written differently', r.numberDiff, x => `<tr>${bk(x.book)}<td data-l="In 2B">${esc(x.portal.invNo)}</td><td data-l="Tax">${money(x.book.tax)}</td></tr>`)}
    ${sec('No supplier GSTIN in your books', r.noGstin, b => `<tr>${bk(b)}<td data-l="Tax">${money(b.tax)}</td></tr>`)}
    ${sec('Matched', r.matched, x => `<tr>${bk(x.book)}<td data-l="Tax">${money(x.book.tax)}</td></tr>`)}`;
}
window._adGstMonth = m => { _gstMonth = m; renderAccountsDesk(); };
window._adGstFile = inp => {
  const f = inp.files?.[0]; if (!f) return;
  const r = new FileReader();
  const done = portal => {
    if (!portal.length) return showToast('No B2B invoices found in that file', 'error');
    _gst = { month: _gstMonth, file: f.name, res: gstMatch(booksForMonth(_gstMonth), portal) };
    renderAccountsDesk(); showToast(`${portal.length} invoices read from 2B`, 'success');
  };
  if (/\.json$/i.test(f.name)) { r.onload = e => done(parse2B(String(e.target.result))); r.readAsText(f); }
  else {
    if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
    r.onload = e => {
      try {
        const wb = window.XLSX.read(e.target.result, { type: 'array' });
        const sh = wb.SheetNames.find(n => /^b2b$/i.test(n.trim())) || wb.SheetNames.find(n => /b2b/i.test(n)) || wb.SheetNames[0];
        done(parse2B(window.XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, raw: false, defval: '' })));
      } catch (err) { showToast('Could not read the file: ' + err.message, 'error'); }
    };
    r.readAsArrayBuffer(f);
  }
};
window._adGstXlsx = () => {
  if (!_gst) return; const r = _gst.res;
  const rows = [['Status', 'Supplier', 'GSTIN', 'Bill no. (books)', 'Invoice no. (2B)', 'Date', 'Tax (books)', 'Tax (2B)', 'Difference']];
  r.matched.forEach(x => rows.push(['Matched', x.book.name, x.book.gstin, x.book.invNo, x.portal.invNo, x.book.date, x.book.tax, x.portal.tax, x.diff]));
  r.valueDiff.forEach(x => rows.push(['Tax differs', x.book.name, x.book.gstin, x.book.invNo, x.portal.invNo, x.book.date, x.book.tax, x.portal.tax, x.diff]));
  r.numberDiff.forEach(x => rows.push(['Number differs', x.book.name, x.book.gstin, x.book.invNo, x.portal.invNo, x.book.date, x.book.tax, x.portal.tax, 0]));
  r.onlyBooks.forEach(b => rows.push(['Not in 2B (ITC at risk)', b.name, b.gstin, b.invNo, '', b.date, b.tax, '', '']));
  r.only2B.forEach(p => rows.push(['Not in books', p.name, p.gstin, '', p.invNo, p.date, '', p.tax, '']));
  r.noGstin.forEach(b => rows.push(['No GSTIN in books', b.name, '', b.invNo, '', b.date, b.tax, '', '']));
  xlsx(rows, 'GSTR-2B match', `GSTR-2B-match-${_gst.month}.xlsx`, [22, 26, 17, 14, 14, 11, 11, 11, 10]);
};

/* ── Tally export ────────────────────────────────────────────────────────────── */
const TL = () => ({ sales: 'Sales', purchase: 'Purchase', ocgst: 'Output CGST', osgst: 'Output SGST', oigst: 'Output IGST', icgst: 'Input CGST', isgst: 'Input SGST', iigst: 'Input IGST', tds: 'TDS Receivable', freight: 'Freight Inward', ...(state.tallyLedgers || {}) });
function buildTally(from, to, kinds) {
  const L = TL(), inR = d => (d || '').slice(0, 10) >= from && (d || '').slice(0, 10) <= to;
  const ledgers = new Map(), vouchers = [];
  const led = (name, group, extra = {}) => { if (name && !ledgers.has(name)) ledgers.set(name, { name, group, ...extra }); return name; };
  const myState = String(state.companyProfile?.GST || '').slice(0, 2);
  const accLedger = id => { const a = (state.accounts || []).find(x => x.id === id); return a ? led(a.name || 'Bank', accountKind(a) === 'cash' ? 'Cash-in-Hand' : accountKind(a) === 'credit' ? 'Bank OD A/c' : 'Bank Accounts') : led('Cash', 'Cash-in-Hand'); };
  if (kinds.sales) (state.saleInvoices || []).filter(i => !i.deleted && i.status !== 'Cancelled' && inR(i.date)).forEach(i => {
    const c = (state.clients || []).find(x => x.id === i.clientId) || {};
    const party = led(c.name || i.clientName || 'Cash Sales', 'Sundry Debtors', { gstin: c.gst || '', billwise: true });
    const taxable = N(i.taxableAmount ?? i.subtotal), total = N(i.total), tax = N(i.itemTax) + N(i.gstAmount);
    const inter = !!(myState && String(c.gst || '').slice(0, 2) && String(c.gst).slice(0, 2) !== myState);
    const g = gstSplit({ tax, interState: inter });
    vouchers.push({ type: 'Sales', date: i.date, no: i.invoiceNo || i.id, party, narration: `Invoice ${i.invoiceNo || ''}${i.poNo ? ' · PO ' + i.poNo : ''}`, lines: [
      { ledger: party, dr: total, party: true, billRef: i.invoiceNo }, { ledger: led(L.sales, 'Sales Accounts'), cr: taxable },
      ...(g.cgst ? [{ ledger: led(L.ocgst, 'Duties & Taxes', { taxType: 'CGST' }), cr: g.cgst }, { ledger: led(L.osgst, 'Duties & Taxes', { taxType: 'SGST/UTGST' }), cr: g.sgst }] : []),
      ...(g.igst ? [{ ledger: led(L.oigst, 'Duties & Taxes', { taxType: 'IGST' }), cr: g.igst }] : []),
      ...(N(i.tcsAmount) ? [{ ledger: led('TCS Payable', 'Duties & Taxes'), cr: N(i.tcsAmount) }] : [])] });
  });
  if (kinds.purchase) (state.vendorMaterials || []).filter(b => !b.deleted && inR(b.date)).forEach(b => {
    const vd = (state.vendors || []).find(x => x.id === b.vendorId) || {};
    const party = led(vd.name || 'Supplier', 'Sundry Creditors', { gstin: vd.gst || '', billwise: true });
    const total = N(b.totalAmount) || N(b.amount), freight = N(b.extras?.transport) + N(b.extras?.loading);
    const g = gstSplit({ tax: N(b.gstAmount) || N(b.extras?.gst), igst: b.igst, cgst: b.cgst, sgst: b.sgst, interState: !!(myState && String(vd.gst || '').slice(0, 2) && String(vd.gst).slice(0, 2) !== myState) });
    const taxable = N(b.taxableAmount) || Math.max(0, total - g.cgst - g.sgst - g.igst - freight);
    vouchers.push({ type: 'Purchase', date: b.date, no: b.billNo || b.id, ref: b.billNo, party, narration: `Bill ${b.billNo || ''}${b.poNo ? ' · ' + b.poNo : ''}`, lines: [
      { ledger: led(L.purchase, 'Purchase Accounts'), dr: taxable },
      ...(g.cgst ? [{ ledger: led(L.icgst, 'Duties & Taxes', { taxType: 'CGST' }), dr: g.cgst }, { ledger: led(L.isgst, 'Duties & Taxes', { taxType: 'SGST/UTGST' }), dr: g.sgst }] : []),
      ...(g.igst ? [{ ledger: led(L.iigst, 'Duties & Taxes', { taxType: 'IGST' }), dr: g.igst }] : []),
      ...(freight ? [{ ledger: led(L.freight, 'Direct Expenses'), dr: freight }] : []),
      { ledger: party, cr: total, party: true, billRef: b.billNo }] });
  });
  if (kinds.receipt) (state.paymentsIn || []).filter(p => !p.deleted && inR(p.date) && p.clientId).forEach(p => {
    const c = (state.clients || []).find(x => x.id === p.clientId) || {};
    const party = led(c.name || 'Client', 'Sundry Debtors', { gstin: c.gst || '', billwise: true });
    const amt = N(p.amount), tds = N(p.tdsAmt ?? p.tds);
    vouchers.push({ type: 'Receipt', date: p.date, no: p.ref || p.id, party, narration: p.ref || 'Receipt', lines: [
      { ledger: accLedger(p.accountId), dr: amt }, ...(tds ? [{ ledger: led(L.tds, 'Current Assets'), dr: tds }] : []), { ledger: party, cr: amt + tds, party: true }] });
  });
  if (kinds.payment) {
    (state.vendorPayments || []).filter(p => !p.deleted && inR(p.date)).forEach(p => {
      const vd = (state.vendors || []).find(x => x.id === p.vendorId) || {};
      const party = led(vd.name || 'Supplier', 'Sundry Creditors', { gstin: vd.gst || '', billwise: true });
      vouchers.push({ type: 'Payment', date: p.date, no: p.ref || p.id, party, narration: p.ref || 'Payment', lines: [{ ledger: party, dr: N(p.amount), party: true }, { ledger: accLedger(p.accountId), cr: N(p.amount) }] });
    });
    (state.expenses || []).filter(e => !e.deleted && inR(e.date) && N(e.amount) > 0).forEach(e => {
      const isGang = e.category === 'Piece-Rate Gang Payout' && e.gangId;
      const dr = isGang ? led(nameOf('labourContractors', e.gangId) || 'Sub contractor', 'Sundry Creditors', { billwise: true }) : led(e.category || e.head || 'Site Expenses', 'Indirect Expenses');
      vouchers.push({ type: 'Payment', date: e.date, no: e.ref || e.id, party: isGang ? dr : '', narration: [e.subHead, e.remarks, e.ref].filter(Boolean).join(' · ') || e.category || 'Expense', lines: [{ ledger: dr, dr: N(e.amount), party: !!isGang }, { ledger: accLedger(e.accountId), cr: N(e.amount) }] });
    });
  }
  const checked = vouchers.map(x => balanceVoucher(x));
  return { ledgers: [...ledgers.values()], vouchers: checked, bad: checked.filter(x => !x.balanced) };
}
function tallyTab() {
  const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7), fyFrom = `${m >= 4 ? y : y - 1}-04-01`;
  const L = TL();
  return `<div class="sp-card"><div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>From</span><input id="adTFrom" type="date" value="${fyFrom}"></label><label class="sp-f"><span>To</span><input id="adTTo" type="date" value="${t}"></label></div>
    <div class="pk-chks">${[['sales', 'Sales invoices'], ['purchase', 'Purchase bills'], ['receipt', 'Receipts'], ['payment', 'Payments & expenses']].map(([k, l]) => `<label class="pk-chk"><input type="checkbox" id="adT_${k}" checked> ${l}</label>`).join('')}</div>
    <details class="pk-det"><summary>Ledger names in Tally (${esc(L.sales)}, ${esc(L.purchase)}, ${esc(L.ocgst)}…)</summary>
      <div class="sp-2">${Object.entries(L).map(([k, x]) => `<label class="sp-f"><span>${esc(k)}</span><input data-tl="${k}" type="text" value="${esc(x)}"></label>`).join('')}</div>
      <button type="button" class="sp-btn ghost sm" onclick="window._adTLSave()">Save ledger names</button></details>
    <button type="button" class="sp-btn wide" onclick="window._adTally()">⬇ Download Tally XML</button>
    <p class="sp-note">In Tally Prime: Gateway → Import → Masters and Vouchers → choose this file. Party ledgers are created under Sundry Debtors / Creditors; GST ledgers under Duties &amp; Taxes. Import into a test company first.</p>
    <div id="adTOut"></div></div></div>`;
}
window._adTLSave = () => { const o = {}; document.querySelectorAll('[data-tl]').forEach(i => { if (i.value.trim()) o[i.dataset.tl] = i.value.trim(); }); state.tallyLedgers = o; saveAllData(); showToast('Ledger names saved', 'success'); };
window._adTally = () => {
  const from = v('adTFrom'), to = v('adTTo'); if (!from || !to || from > to) return showToast('Pick a valid date range', 'error');
  const kinds = {}; ['sales', 'purchase', 'receipt', 'payment'].forEach(k => { kinds[k] = !!document.getElementById('adT_' + k)?.checked; });
  const r = buildTally(from, to, kinds);
  const out = document.getElementById('adTOut');
  if (!r.vouchers.length) { if (out) out.innerHTML = '<p class="sp-warn">No entries in this date range.</p>'; return; }
  const count = t => r.vouchers.filter(x => x.type === t).length;
  if (out) out.innerHTML = `<p class="sp-note ok">✓ ${r.vouchers.length} vouchers (${count('Sales')} sales, ${count('Purchase')} purchase, ${count('Receipt')} receipts, ${count('Payment')} payments) and ${r.ledgers.length} ledgers.</p>${r.bad.length ? `<p class="sp-warn">${r.bad.length} voucher(s) don’t balance and may be refused by Tally: ${r.bad.slice(0, 5).map(x => esc(x.type + ' ' + x.no)).join(', ')}</p>` : ''}`;
  const xml = tallyXml({ company: state.companyProfile?.CompanyName || '', ledgers: r.ledgers, vouchers: r.vouchers });
  mobileDownloadBlob(new Blob([xml], { type: 'application/xml' }), `Tally-${from}-to-${to}.xml`, 'application/xml');
};
