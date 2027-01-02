/**
 * docExcel.js — one-tap Excel for a Sale Invoice or a Purchase Bill (the swipe "Excel" action).
 * Same style as the Estimate sheet: header block, line table with live formulas, totals.
 * Needs SheetJS (window.XLSX), loaded by the app.
 */
import { state } from './state.js';
import { showToast, mobileSaveXLSX } from './utils.js';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

function sheet({ title, no, date, partyLabel, party, partyTax, extra, lines, totals, sheetName }) {
  const X = window.XLSX, cp = state.companyProfile || {};
  const A = [], row = r => A.push(r);
  row([cp.CompanyName || 'Company']); row([cp.Address || '']); row([cp.GST ? 'GSTIN: ' + cp.GST : '']); row([]);
  row([title]); row([`${title} No: ${no || '—'}`, '', '', '', 'Date:', date || '']);
  row([`${partyLabel}: ${party || '—'}`]); if (partyTax) row([`GSTIN: ${partyTax}`]);
  (extra || []).forEach(e => row([e]));
  row([]);
  row(['#', 'Description', 'HSN/SAC', 'Qty', 'Unit', 'Rate', 'Tax %', 'Tax', 'Amount']);
  const first = A.length;
  lines.forEach((l, i) => row([i + 1, l.desc, l.hsn || '', N(l.qty), l.unit || '', N(l.rate), N(l.taxPct), N(l.tax), N(l.amount)]));
  const last = A.length - 1;
  row([]);
  const tot = totals.map(([label, v]) => { const r = A.length; row(['', '', '', '', '', '', '', label, N(v)]); return r; });
  const ws = X.utils.aoa_to_sheet(A);
  const cell = (r, c) => X.utils.encode_cell({ r, c }), fmt = '#,##0.00';
  for (let r = first; r <= last; r++) [5, 7, 8].forEach(c => { if (ws[cell(r, c)]) ws[cell(r, c)].z = fmt; });
  if (last >= first) {
    // Amount column total is a live SUM; other total rows keep their values.
    ws[cell(tot[tot.length - 1], 8)] = { t: 'n', v: N(totals[totals.length - 1][1]), z: fmt };
    tot.slice(0, -1).forEach(r => { if (ws[cell(r, 8)]) ws[cell(r, 8)].z = fmt; });
    ws[cell(last + 1, 8)] = { t: 'n', v: lines.reduce((s, l) => s + N(l.amount), 0), f: `SUM(${cell(first, 8)}:${cell(last, 8)})`, z: fmt };
    ws[cell(last + 1, 7)] = { t: 's', v: 'Lines total' };
  }
  ws['!cols'] = [{ wch: 5 }, { wch: 44 }, { wch: 10 }, { wch: 9 }, { wch: 8 }, { wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 15 }];
  const wb = X.utils.book_new();
  wb.Props = { Title: `${title} ${no || ''}`, Company: cp.CompanyName || '' };
  X.utils.book_append_sheet(wb, ws, sheetName);
  return wb;
}
const safe = s => String(s || 'Document').replace(/[^\w.-]+/g, '_');

export function exportSaleInvoiceExcel(id) {
  const inv = (state.saleInvoices || []).find(i => i.id === id);
  if (!inv) return showToast('Invoice not found', 'error');
  if (!window.XLSX) return showToast('Excel engine not ready — try again in a moment', 'error');
  const c = (state.clients || []).find(x => x.id === inv.clientId) || {};
  const proj = (state.projects || []).find(p => p.id === inv.projectId);
  const lines = (inv.items || []).map(it => ({ desc: it.desc || it.description, hsn: it.hsn, qty: it.qty, unit: it.unit, rate: it.rate, taxPct: it.taxPct, tax: it.taxAmount, amount: it.amount }));
  const totals = [['Taxable', inv.taxableAmount ?? inv.subtotal], ['Tax', inv.gstAmount ?? inv.itemTax], ...(N(inv.tcsAmount) ? [['TCS', inv.tcsAmount]] : []), ...(N(inv.roundAmt) ? [['Round off', inv.roundAmt]] : []), ['TOTAL', inv.total]];
  if (N(inv.tdsAmt) || N(inv.retentionAmt)) totals.push(['Less TDS', -N(inv.tdsAmt)], ['Less Retention', -N(inv.retentionAmt)], ['Net receivable', inv.netReceivable]);
  const wb = sheet({ title: inv.status === 'Cancelled' ? 'Tax Invoice (CANCELLED)' : 'Tax Invoice', no: inv.invoiceNo, date: inv.date, partyLabel: 'Bill to', party: c.name || inv.clientName,
    partyTax: c.gst, extra: [proj ? 'Project: ' + proj.name : '', inv.poNo ? 'WO/PO: ' + inv.poNo : '', inv.dueDate ? 'Due: ' + inv.dueDate : ''].filter(Boolean), lines, totals, sheetName: 'Invoice' });
  mobileSaveXLSX(wb, `${safe(inv.invoiceNo || 'Invoice')}.xlsx`);
}

export function exportPurchaseBillExcel(id) {
  const b = (state.vendorMaterials || []).find(x => x.id === id);
  if (!b) return showToast('Bill not found', 'error');
  if (!window.XLSX) return showToast('Excel engine not ready — try again in a moment', 'error');
  const v = (state.vendors || []).find(x => x.id === b.vendorId) || {};
  const mat = id => (state.rawMaterials || []).find(m => m.id === id)?.name || 'Item';
  const lines = (b.items || []).map(it => ({ desc: it.desc || mat(it.rawMatId), hsn: it.hsn, qty: it.qty, unit: it.unit, rate: it.rate, taxPct: it.taxPct, tax: it.taxAmount, amount: it.amount ?? N(it.qty) * N(it.rate) }));
  const ex = b.extras || {};
  const totals = [...(N(ex.transport) ? [['Transport', ex.transport]] : []), ...(N(ex.loading) ? [['Loading', ex.loading]] : []), ...(N(b.roundAmt) ? [['Round off', b.roundAmt]] : []), ['TOTAL', b.totalAmount]];
  const wb = sheet({ title: 'Purchase Bill', no: b.billNo, date: b.date, partyLabel: 'Supplier', party: v.name, partyTax: v.gst, extra: [b.dueDate ? 'Due: ' + b.dueDate : ''].filter(Boolean), lines, totals, sheetName: 'Bill' });
  mobileSaveXLSX(wb, `Purchase_${safe(b.billNo || 'Bill')}.xlsx`);
}

if (typeof window !== 'undefined') { window.exportSaleInvoiceExcel = exportSaleInvoiceExcel; window.exportPurchaseBillExcel = exportPurchaseBillExcel; }
