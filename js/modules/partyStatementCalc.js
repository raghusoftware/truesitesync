/**
 * partyStatementCalc.js — Party Statement of account (pure; tests/partyStatementCalc.test.js).
 *
 * One row per voucher, in the party's account as kept in our books:
 *   Debit  — what the party owes us more / what we paid them
 *            (client: invoices, RA / work bills, retention release bills;
 *             supplier / labour / contractor: payments, advances, deductions we kept, debit notes)
 *   Credit — what we owe them more / what they paid us
 *            (client: receipts, TDS / retention / other deductions they kept, credit notes;
 *             supplier / labour / contractor: bills, wages, piece-rate work)
 * Balance = Debit − Credit: Dr = they owe us (receivable), Cr = we owe them (payable).
 * A receipt or payment with deductions is split: the cash row plus one row per deduction,
 * so the statement's closing balance equals the balance on the Parties screen.
 */
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;
const join = (...a) => a.filter(Boolean).join(' · ');

function row(o) {
  return { date: String(o.date || '').slice(0, 10), ref: o.ref || '', type: o.type, desc: o.desc || '', dr: r2(o.dr), cr: r2(o.cr), projectId: o.projectId || '', src: o.src || '', id: o.id || '' };
}

/** Cash row + one row per deduction for a receipt / payment record. */
function money(t, p, { src, type, ref, desc, side }) {
  const pid = p.projectId || p.siteId || '';
  const cash = N(p.amount);
  t.push(row({ date: p.date, ref, type, desc, [side]: cash, projectId: pid, src, id: p.id }));
  (Array.isArray(p.deductions) ? p.deductions : []).forEach(d => {
    if (!N(d.amount)) return;
    t.push(row({ date: p.date, ref, type: d.label || d.type || 'Deduction', desc: join(d.remark, d.rate ? d.rate + '%' : ''), [side]: N(d.amount), projectId: pid, src, id: p.id }));
  });
}

/** Every ledger row for one party. type: Client | Vendor | Labour | Contractor. Oldest first. */
export function statementEntries(S, type, id) {
  const t = [];
  if (type === 'Client') {
    (S.abstracts || []).filter(a => a.clientId === id && a.status !== 'invoiced').forEach(a => t.push(row({ date: a.date, ref: a.abstractNum, type: a._raBillId ? 'RA Bill' : 'Work Bill (Abstract)', desc: a.area, dr: a.totalAmount, projectId: a.projectId, src: 'abstracts', id: a.id })));
    (S.invoices || []).filter(i => i.clientId === id && i.status !== 'Cancelled').forEach(i => t.push(row({ date: i.date, ref: i.invoiceNum, type: 'Tax Invoice', desc: '', dr: i.taxAmount, projectId: i.projectId, src: 'invoices', id: i.id })));
    (S.saleInvoices || []).filter(i => i.clientId === id && i.status !== 'Cancelled').forEach(i => t.push(row({ date: i.date, ref: i.invoiceNo, type: 'Sale Invoice', desc: i.poNo ? 'PO ' + i.poNo : '', dr: i.total, projectId: i.projectId, src: 'saleInvoices', id: i.id })));
    (S.retentionBills || []).filter(b => b.clientId === id && b.status !== 'Cancelled').forEach(b => t.push(row({ date: b.date, ref: b.billNo, type: 'Retention Release Bill', desc: '', dr: b.amount, projectId: b.projectId, src: 'retentionBills', id: b.id })));
    (S.paymentsIn || []).filter(p => p.clientId === id).forEach(p => money(t, p, { src: 'paymentsIn', type: 'Receipt', ref: p.receiptNo || p.ref, desc: join(p.mode, p.invoiceRef && 'Against ' + p.invoiceRef), side: 'cr' }));
    (S.saleReturns || []).filter(r => r.clientId === id && r.status !== 'Cancelled').forEach(r => t.push(row({ date: r.date, ref: r.returnNo, type: 'Credit Note', desc: join(r.invoiceRef && 'Against ' + r.invoiceRef, r.reason), cr: r.amount, projectId: r.projectId, src: 'saleReturns', id: r.id })));
  } else if (type === 'Vendor') {
    (S.vendorMaterials || []).filter(m => m.vendorId === id).forEach(m => t.push(row({ date: m.date, ref: m.billNo, type: 'Purchase Bill', desc: m.materialName || m.itemName, cr: N(m.totalAmount) || N(m.amount), projectId: m.projectId || m.siteId, src: 'vendorMaterials', id: m.id })));
    (S.vendorPayments || []).filter(p => p.vendorId === id).forEach(p => money(t, p, { src: 'vendorPayments', type: 'Payment', ref: p.voucherNo || p.ref, desc: join(p.mode, p.billRef && 'Against ' + p.billRef), side: 'dr' }));
    (S.purchaseReturns || []).filter(r => r.vendorId === id && r.status !== 'Cancelled').forEach(r => t.push(row({ date: r.date, ref: r.returnNo, type: 'Debit Note', desc: join(r.invoiceRef && 'Against ' + r.invoiceRef, r.reason), dr: r.amount, projectId: r.projectId, src: 'purchaseReturns', id: r.id })));
  } else if (type === 'Labour') {
    (S.labourSalaries || []).filter(s => s.labourId === id).forEach(s => t.push(row({ date: s.date, ref: s.month, type: 'Wages', desc: s.month ? 'Wages for ' + s.month : '', cr: s.amount, projectId: s.projectId || s.siteId, src: 'labourSalaries', id: s.id })));
    (S.labourPayments || []).filter(p => p.labourId === id).forEach(p => money(t, p, { src: 'labourPayments', type: 'Payment', ref: p.ref, desc: join(p.mode, p.wageMonth), side: 'dr' }));
  } else if (type === 'Contractor') {
    (S.workMeasurements || []).filter(m => m.gangId === id && m.approved).forEach(m => {
      const r = (S.workItemRates || []).find(x => x.id === m.rateId);
      t.push(row({ date: m.date, ref: m.woNo || '', type: 'Work Done', desc: join(r?.workCategory || 'Work', `${N(m.quantity)} ${r?.uom || ''} @ ${N(r?.rate)}`), cr: N(r?.rate) * N(m.quantity), projectId: m.projectId, src: 'workMeasurements', id: m.id }));
    });
    (S.expenses || []).filter(e => e.gangId === id && e.category === 'Piece-Rate Gang Payout').forEach(e => money(t, e, { src: 'expenses', type: 'Payment', ref: e.voucherNo || e.ref, desc: 'Gang payout', side: 'dr' }));
    (S.labourAdvances || []).filter(a => a.labourId === id).forEach(a => t.push(row({ date: a.date, ref: a.ref, type: 'Advance', desc: a.reason || a.note, dr: a.amount, projectId: a.projectId, src: 'labourAdvances', id: a.id })));
    const wIds = new Set((S.labourMaster || []).filter(w => w.contractorId === id).map(w => w.id));
    const wName = wid => (S.labourMaster || []).find(w => w.id === wid)?.name || '';
    (S.labourSalaries || []).filter(s => wIds.has(s.labourId)).forEach(s => t.push(row({ date: s.date, ref: s.month, type: 'Wages', desc: wName(s.labourId), cr: s.amount, projectId: s.projectId || s.siteId, src: 'labourSalaries', id: s.id })));
    (S.labourPayments || []).filter(p => wIds.has(p.labourId)).forEach(p => money(t, p, { src: 'labourPayments', type: 'Payment', ref: p.ref, desc: wName(p.labourId), side: 'dr' }));
  }
  return t.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Statement for a period: { opening, rows (each with bal), totalDr, totalCr, closing }.
 * Rows before `from` roll into the opening balance; rows after `to` are left out.
 * projectId: only rows of that project (rows with no project are left out too).
 */
export function buildStatement(entries, { from = '', to = '', projectId = '' } = {}) {
  let opening = 0;
  const rows = [];
  (entries || []).forEach(e => {
    if (projectId && e.projectId !== projectId) return;
    if (from && e.date && e.date < from) { opening += e.dr - e.cr; return; }
    if (to && e.date && e.date > to) return;
    rows.push({ ...e });
  });
  let bal = opening, totalDr = 0, totalCr = 0;
  rows.forEach(e => { totalDr += e.dr; totalCr += e.cr; bal += e.dr - e.cr; e.bal = r2(bal); });
  return { opening: r2(opening), rows, totalDr: r2(totalDr), totalCr: r2(totalCr), closing: r2(bal) };
}

/** "1,234.00 Dr" style side of a balance. */
export const drCr = b => Math.abs(N(b)) < 0.005 ? '' : (N(b) < 0 ? 'Cr' : 'Dr');

/** Plain-words reading of a balance for a party type. */
export function balanceWords(b, type) {
  if (Math.abs(N(b)) < 0.005) return 'Settled';
  if (type === 'Client') return N(b) > 0 ? 'Receivable from client' : 'Advance from client';
  return N(b) < 0 ? 'Payable to party' : 'Advance paid to party';
}
