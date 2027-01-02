import { state, saveAllData, saveLabourData, saveEquipmentData } from './state.js';
import { keepOnly } from './state.js';
import { settledAmount, deductionNote, deductionTotal } from './deductions.js';
import { mountDeductions, applyDeductionsTo, refreshBills, clientBills, vendorBills } from './deductionsUI.js';
import { showToast, getAllLocations, populateDropdowns, refreshPurchaseDropdowns, formatINR, formatINR2, getCompanyHeaderForPDF, getCurrencySymbol, getPdfCurrency, pdfMoney, mobileSavePDF, getTerm } from './utils.js';
import { computeGst } from './gstCalc.js';
import { estimateTotals } from './estimateCalc.js';
import { computePurchaseTotal } from './purchaseCalc.js';

export function calcPurchaseTotal() {
  let subtotal = 0;
  document.querySelectorAll('#purTableBody tr').forEach(tr => {
    const qty = parseFloat(tr.querySelector('.pur-qty').value) || 0;
    const rate = parseFloat(tr.querySelector('.pur-rate').value) || 0;
    const amt = qty * rate;
    tr.querySelector('.pur-amt').value = amt > 0 ? amt.toFixed(2) : '';
    subtotal += amt;
  });
  const { extras, totalAmount: grandTotal } = computePurchaseTotal(subtotal, {
    transport: parseFloat(document.getElementById('purTransport').value) || 0,
    loading: parseFloat(document.getElementById('purLoading').value) || 0,
    gst: parseFloat(document.getElementById('purGst').value) || 0
  });
  document.getElementById('purSubtotal').textContent = getCurrencySymbol() + subtotal.toFixed(2);
  document.getElementById('purExtras').textContent = getCurrencySymbol() + extras.toFixed(2);
  document.getElementById('purGrandTotal').textContent = getCurrencySymbol() + grandTotal.toFixed(2);
}

export function calcQty(input) {
  if (!input) return;
  const tr = input.closest('tr');
  const n = parseFloat(tr.querySelector('.nos-input').value) || (tr.querySelector('.nos-input').value === '0' ? 0 : 1);
  const l = parseFloat(tr.querySelector('.l-input').value) || (tr.querySelector('.l-input').value === '0' ? 0 : 1);
  const b = parseFloat(tr.querySelector('.b-input').value) || (tr.querySelector('.b-input').value === '0' ? 0 : 1);
  const h = parseFloat(tr.querySelector('.h-input').value) || (tr.querySelector('.h-input').value === '0' ? 0 : 1);
  let customDimProduct = 1;
  tr.querySelectorAll('.custom-dim-input').forEach(inp => {
    const v = parseFloat(inp.value);
    if (v || inp.value === '0') customDimProduct *= v;
  });
  const hasVal = tr.querySelector('.nos-input').value || tr.querySelector('.l-input').value || tr.querySelector('.b-input').value || tr.querySelector('.h-input').value;
  const hasCustomDim = tr.querySelector('.custom-dim-input')?.value;
  // Decimal places for measured quantity (Settings → Print Config). Default 2.
  // Round to N decimals then trim trailing zeros so 5.20 shows 5.2, 5.22 stays 5.22.
  const dec = (state.printSettings?.measurementDecimals ?? 2);
  const raw = n * l * b * h * customDimProduct;
  tr.querySelector('.qty-input').value = (hasVal || hasCustomDim) ? String(parseFloat(raw.toFixed(dec))) : '';
}

export function calcEstimateRow(input) {
  const tr = input.closest('tr');
  const q = parseFloat(tr.querySelector('.est-qty').value) || 0;
  const r = parseFloat(tr.querySelector('.est-rate').value) || 0;
  tr.querySelector('.est-amount').value = (q * r).toFixed(2);
  calcEstimateTotal();
}

export function calcEstimateTotal() {
  const items = [...document.querySelectorAll('#estTableBody tr')].map(tr => ({
    qty: tr.querySelector('.est-qty')?.value, rate: tr.querySelector('.est-rate')?.value
  }));
  const { subTotal, discountAmount, total } = estimateTotals(items,
    document.getElementById('estDiscountType')?.value, document.getElementById('estDiscount')?.value);
  const money = (n) => getCurrencySymbol() + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
  set('estSubTotalVal', money(subTotal));
  set('estDiscountVal', '− ' + money(discountAmount));
  set('estTotalVal', money(total));
}

export function calculateLiveBill() {
  let subtotal = 0;
  document.querySelectorAll('.billing-checkbox:checked').forEach(chk => {
    const a = state.abstracts.find(x => x.id === chk.value);
    if (a) subtotal += a.totalAmount;
  });
  const type = document.querySelector('input[name="gstType"]:checked').value;
  const rates = {
    type,
    cgst: parseFloat(document.getElementById('billCgst').value) || 0,
    sgst: parseFloat(document.getElementById('billSgst').value) || 0,
    igst: parseFloat(document.getElementById('billIgst').value) || 0
  };
  const { taxAmount: tax, total } = computeGst(subtotal, rates);

  // ── Deductions & recovery → Net Payable (retention & TDS on work value) ──
  const num = id => parseFloat(document.getElementById(id)?.value) || 0;
  const retentionPct = num('billRetention');
  const tdsPct = num('billTds');
  const advanceRec = num('billAdvanceRec');
  const ld = num('billLD');
  const retentionAmt = subtotal * retentionPct / 100;
  const tdsAmt = subtotal * tdsPct / 100;
  const totalDeductions = retentionAmt + tdsAmt + advanceRec + ld;
  const gross = total;                       // work value + GST
  const netPayable = gross - totalDeductions;

  const sym = getCurrencySymbol();
  const money = v => sym + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('billPreviewSub', money(subtotal));
  setTxt('billPreviewTax', money(tax));
  setTxt('billPreviewGross', money(gross));
  setTxt('billPreviewRetention', '-' + money(retentionAmt));
  setTxt('billPreviewAdvance', '-' + money(advanceRec));
  setTxt('billPreviewLd', '-' + money(ld));
  setTxt('billPreviewTds', '-' + money(tdsAmt));
  setTxt('billPreviewNet', money(netPayable));
  setTxt('billPreviewTotal', money(total));
  // Dim deduction rows that are zero so the summary stays clean.
  const dim = (rowId, on) => { const el = document.getElementById(rowId); if (el) el.style.opacity = on ? '1' : '.35'; };
  dim('rowRetention', retentionAmt > 0); dim('rowAdvance', advanceRec > 0);
  dim('rowLd', ld > 0); dim('rowTds', tdsAmt > 0);

  return { subtotal, tax, total, type, retentionPct, retentionAmt, tdsPct, tdsAmt, advanceRec, ld, totalDeductions, gross, netPayable };
}

export function buildClientLedger(cId) {
  let stmt = [];
  state.abstracts.filter(a => a.clientId === cId).forEach(a => stmt.push({
    date: a.date,
    desc: `Work Done / RA Bill <span class="text-blue-600 cursor-pointer underline">(${a.abstractNum})</span>`,
    debit: a.totalAmount, credit: 0
  }));
  state.invoices.filter(i => i.clientId === cId).forEach(i => {
    if (i.status === 'Cancelled') stmt.push({
      date: i.date,
      desc: `<span class="line-through text-red-500">${getTerm('tax')} Applied (Cancelled Invoice ${i.invoiceNum})</span>`,
      debit: 0, credit: 0
    });
    else stmt.push({
      date: i.date,
      desc: `GST Tax Applied <span class="text-blue-600 cursor-pointer underline" onclick="openInvoiceInfo('${i.id}')">(${i.invoiceNum})</span>`,
      debit: i.taxAmount, credit: 0
    });
  });
  state.paymentsIn.filter(p => p.clientId === cId).forEach(p => {
    const acc = state.accounts.find(x => x.id === p.accountId);
    stmt.push({
      date: p.date,
      desc: `Payment Received (${p.ref || 'No Ref'}) via ${acc ? acc.name : 'Unknown'}${deductionNote(p)}`,
      debit: 0, credit: settledAmount(p)
    });
  });
  stmt.sort((a, b) => new Date(a.date) - new Date(b.date));
  return stmt;
}

export function savePaymentIn() {
  const clientId = document.getElementById('accInClient').value;
  const amount = document.getElementById('accInAmount').value;
  const accountId = document.getElementById('accInAccount').value;
  const rec = {
    id: 'in_' + Date.now(), clientId, accountId,
    date: document.getElementById('accInDate').value,
    amount: parseFloat(amount) || 0, ref: document.getElementById('accInRef').value
  };
  const dr = applyDeductionsTo(rec, 'accinded');
  if (!dr.ok) return showToast(dr.error, 'error');
  if (!clientId || !accountId || rec.amount < 0 || (!(rec.amount > 0) && !(deductionTotal(rec) > 0))) return showToast('Client, Account and Amount required', 'error');
  state.paymentsIn.push(window.stampCreate(rec));
  saveAllData();
  ensureQuickDeductions();
  showToast('Payment Saved');
  document.getElementById('accInAmount').value = '';
  updateDashboard();
  renderMasterClientList();
}

/** (Re)mount the deductions section on the quick Payment-In and vendor-payment forms. */
export function ensureQuickDeductions() {
  const inAmt = document.getElementById('accInAmount');
  if (inAmt) {
    mountDeductions('accinded', inAmt, { cashInputId: 'accInAmount', direction: 'in', getState: () => state,
      bills: () => clientBills(state, document.getElementById('accInClient')?.value) });
    const c = document.getElementById('accInClient');
    if (c && !c.dataset.dedBound) { c.dataset.dedBound = '1'; c.addEventListener('change', () => refreshBills('accinded')); }
  }
  const vAmt = document.getElementById('venPayAmount');
  if (vAmt) {
    mountDeductions('venpded', vAmt, { cashInputId: 'venPayAmount', direction: 'out', getState: () => state,
      bills: () => vendorBills(state, document.getElementById('venPayVendor')?.value) });
    const v = document.getElementById('venPayVendor');
    if (v && !v.dataset.dedBound) { v.dataset.dedBound = '1'; v.addEventListener('change', () => refreshBills('venpded')); }
  }
}

export function saveExpense() {
  const amount = document.getElementById('accExpAmount').value;
  const accountId = document.getElementById('accExpAccount').value;
  if (!amount || !accountId) return showToast('Account and Amount required', 'error');
  state.expenses.push(window.stampCreate({
    id: 'exp_' + Date.now(),
    clientId: document.getElementById('accExpClient').value,
    accountId,
    date: document.getElementById('accExpDate').value,
    category: document.getElementById('accExpCat').value,
    amount,
    remarks: document.getElementById('accExpRemarks').value
  }));
  saveAllData();
  showToast('Expense Saved');
  document.getElementById('accExpAmount').value = '';
  updateDashboard();
}

export function saveVendorPayment() {
  const vId = document.getElementById('venPayVendor').value;
  const amt = document.getElementById('venPayAmount').value;
  const accountId = document.getElementById('venPayAccount').value;
  const rec = {
    id: 'vp_' + Date.now(), vendorId: vId, accountId,
    date: document.getElementById('venPayDate').value,
    amount: parseFloat(amt) || 0, ref: document.getElementById('venPayRef').value
  };
  const dr = applyDeductionsTo(rec, 'venpded');
  if (!dr.ok) return showToast(dr.error, 'error');
  if (!vId || !accountId || rec.amount < 0 || (!(rec.amount > 0) && !(deductionTotal(rec) > 0))) return showToast('Required fields missing', 'error');
  state.vendorPayments.push(window.stampCreate(rec));
  saveAllData();
  ensureQuickDeductions();
  showToast('Payment Saved');
  renderVendorLedger();
  document.getElementById('venPayAmount').value = '';
  document.getElementById('venPayRef').value = '';
  updateDashboard();
}

export function savePurchaseBill() {
  const vendorId = document.getElementById('purVendor').value;
  const siteId = document.getElementById('purSite').value;
  const billNo = document.getElementById('purBillNo').value;
  const date = document.getElementById('purDate').value;
  if (!vendorId || !siteId || !billNo) return showToast('Vendor, Bill No, and Site/Location are required!', 'error');
  const purItems = [];
  let subtotal = 0;
  document.querySelectorAll('#purTableBody tr').forEach(tr => {
    const rmId = tr.querySelector('.pur-mat').value;
    const qty = parseFloat(tr.querySelector('.pur-qty').value) || 0;
    const rate = parseFloat(tr.querySelector('.pur-rate').value) || 0;
    if (rmId && qty > 0) {
      const amt = qty * rate;
      purItems.push({ rawMatId: rmId, qty, rate, amount: amt });
      subtotal += amt;
    }
  });
  if (purItems.length === 0) return showToast('Add at least one item!', 'error');
  const transport = parseFloat(document.getElementById('purTransport').value) || 0;
  const loading = parseFloat(document.getElementById('purLoading').value) || 0;
  const gst = parseFloat(document.getElementById('purGst').value) || 0;
  const { totalAmount } = computePurchaseTotal(subtotal, { transport, loading, gst });
  const billId = 'pb_' + Date.now();
  state.vendorMaterials.push(window.stampCreate({ id: billId, vendorId, siteId, billNo, date, items: purItems, extras: { transport, loading, gst }, totalAmount }));
  purItems.forEach(it => {
    state.inventoryTx.push({
      id: 'tx_in_' + Date.now() + Math.random().toString(36).substr(2, 5),
      date, siteId, type: 'IN', rawMaterialId: it.rawMatId,
      qty: it.qty, rate: it.rate, ref: `Purchase Bill: ${billNo}`, refBillId: billId
    });
  });
  saveAllData();
  showToast('Purchase Bill Saved & Inventory Updated!', 'success');
  document.getElementById('purBillNo').value = '';
  document.getElementById('purTableBody').innerHTML = '';
  window.addPurchaseRow(3);
  document.getElementById('purTransport').value = '0';
  document.getElementById('purLoading').value = '0';
  document.getElementById('purGst').value = '0';
  calcPurchaseTotal();
  renderVendorLedger();
  updateDashboard();
}

export function renderVendorLedger() {
  const vId = document.getElementById('purVendor').value || document.getElementById('venPayVendor').value;
  if (!vId) return;
  document.getElementById('purVendor').value = vId;
  document.getElementById('venPayVendor').value = vId;
  const v = state.vendors.find(x => x.id === vId);
  document.getElementById('venLedgerTitle').textContent = `Ledger Statement: ${v.name}`;
  let ledger = [];
  state.vendorMaterials.filter(m => m.vendorId === vId).forEach(m => {
    if (m.items) ledger.push({ id: m.id, type: 'bill', date: m.date, desc: `Purchase Bill: <span class="font-bold text-blue-700">${m.billNo}</span> (${m.items.length} items. Extras: ${getCurrencySymbol()}${(m.extras.transport + m.extras.loading + m.extras.gst).toFixed(2)})`, debit: m.totalAmount, credit: 0 });
    else ledger.push({ id: m.id, type: 'mat', date: m.date, desc: `Legacy Material: ${m.name}`, debit: m.amount, credit: 0 });
  });
  state.vendorPayments.filter(p => p.vendorId === vId).forEach(p => ledger.push({ id: p.id, type: 'pay', date: p.date, desc: `Payment Out: Ref - ${p.ref || 'N/A'}${deductionNote(p)}`, debit: 0, credit: settledAmount(p) }));
  ledger.sort((a, b) => new Date(a.date) - new Date(b.date));
  const tbody = document.getElementById('vendorLedgerBody');
  tbody.innerHTML = '';
  let bal = 0;
  ledger.forEach(l => {
    bal += (l.debit - l.credit);
    const actionBtns = `<button onclick="deleteVendorRecord('${l.id}', '${l.type}')" class="text-red-500 hover:underline text-[10px] font-bold uppercase ml-2">Delete</button>`;
    tbody.innerHTML += `<tr><td class="p-2 border align-top font-medium">${l.date}</td><td class="p-2 border align-top">${l.desc} ${actionBtns}</td><td class="p-2 border text-right text-blue-800 font-bold align-top">${l.debit ? l.debit.toFixed(2) : '-'}</td><td class="p-2 border text-right text-green-700 font-bold align-top">${l.credit ? l.credit.toFixed(2) : '-'}</td><td class="p-2 border text-right font-extrabold ${bal > 0 ? 'text-orange-600' : 'text-slate-800'} align-top">${getCurrencySymbol()}${bal.toFixed(2)}</td></tr>`;
  });
  document.getElementById('venLedgerBal').textContent = getCurrencySymbol() + bal.toFixed(2);
}

export function deleteVendorRecord(id, type) {
  if (!confirm("Are you sure you want to delete this record?")) return;
  if (type === 'bill' || type === 'mat') {
    window.recycleDelete && window.recycleDelete('vendorMaterials', id, 'Purchase Bill');
    keepOnly('inventoryTx', tx => tx.refBillId !== id);
  } else {
    keepOnly('vendorPayments', p => p.id !== id);
  }
  saveAllData();
  renderVendorLedger();
  updateDashboard();
  renderMasterVendorList();
  showToast("Record deleted successfully");
}

let _selectedAccountId = null;

export function renderAccounts() {
  const container = document.getElementById('accountsCardsContainer');
  if (!container) return;
  const term = (document.getElementById('acctSearch')?.value || '').toLowerCase();
  container.innerHTML = '';
  if (state.accounts.length === 0) {
    container.innerHTML = '<p class="text-slate-500 text-sm p-4 text-center">No accounts yet. Click "+ Add Account".</p>';
    return;
  }
  const _ICON = { Current:'🏦', Savings:'🏦', Project:'🏗️', Cash:'💵', Wallet:'📱', CC:'💳', OD:'🔻', Loan:'🏷️', CreditCard:'💳', Bank:'🏦' };
  const cur = getCurrencySymbol();
  state.accounts.filter(a => !term || a.name.toLowerCase().includes(term)).forEach(acc => {
    const bal = _getAccountBalance(acc.id);
    const icon = _ICON[acc.type] || '💵';
    const sel = _selectedAccountId === acc.id ? 'background:#eff6ff;border-left:3px solid #2563eb;' : 'border-left:3px solid transparent;';
    // Type-specific one-line detail.
    let detail = _accTypeLabel(acc.type);
    if ((acc.type === 'CC' || acc.type === 'OD') && acc.sanctionedLimit) {
      const used = Math.max(0, -bal); const avail = Math.max(0, (acc.sanctionedLimit || 0) - used);
      detail += ` · Limit ${cur}${(acc.sanctionedLimit||0).toLocaleString('en-IN',{maximumFractionDigits:0})} · Avail ${cur}${avail.toLocaleString('en-IN',{maximumFractionDigits:0})}`;
    } else if (acc.type === 'Loan') {
      if (acc.loanRate) detail += ` · ${acc.loanRate}% p.a.`;
      if (acc.emi) detail += ` · EMI ${cur}${(acc.emi||0).toLocaleString('en-IN',{maximumFractionDigits:0})}`;
    } else if (acc.accountNo) { detail += ` · ${acc.accountNo}`; }
    const isLiab = acc.type === 'Loan' || acc.type === 'CC' || acc.type === 'OD' || acc.type === 'CreditCard';
    const balColor = bal < 0 ? '#dc2626' : (isLiab && bal === 0 ? '#64748b' : '#d6402c');
    container.innerHTML += `<div onclick="_selectAccount('${acc.id}')" style="${sel}cursor:pointer;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:10px;" onmouseover="if('${_selectedAccountId}'!=='${acc.id}')this.style.background='#f8fafc'" onmouseout="if('${_selectedAccountId}'!=='${acc.id}')this.style.background=''">
      <div style="min-width:0;"><div style="font-weight:600;color:#1e293b;font-size:13px;">${icon} ${acc.name}</div><div style="font-size:10px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${detail}</div></div>
      <div style="font-weight:700;font-size:14px;color:${balColor};white-space:nowrap;">${cur}${Math.abs(bal).toLocaleString('en-IN', { maximumFractionDigits: 0 })}${bal < 0 ? ' Dr' : ''}</div>
    </div>`;
  });
  if (_selectedAccountId) _renderAccountTxns();
}

window._selectAccount = function(id) {
  _selectedAccountId = id;
  window._selAcct = id;
  renderAccounts();
  _renderAccountTxns();
};

function _renderAccountTxns() {
  const acc = state.accounts.find(a => a.id === _selectedAccountId);
  if (!acc) return;
  const empty = document.getElementById('acctEmptyState');
  if (empty) empty.style.display = 'none';
  const cur = getCurrencySymbol();
  document.getElementById('acctSelName').textContent = acc.name;
  document.getElementById('acctSelType').textContent = acc.type || 'Cash';

  // Gather all transactions touching this account
  let txns = [];
  state.paymentsIn.filter(p => p.accountId === acc.id).forEach(p => txns.push({ date: p.date, desc: 'Receipt: ' + (p.ref || 'Client payment'), credit: parseFloat(p.amount) || 0, debit: 0, type: 'paymentsIn', id: p.id }));
  state.expenses.filter(e => e.accountId === acc.id).forEach(e => txns.push({ date: e.date, desc: (e.category || 'Expense') + (e.remarks ? ' — ' + e.remarks : ''), credit: 0, debit: parseFloat(e.amount) || 0, type: 'expenses', id: e.id }));
  state.vendorPayments.filter(v => v.accountId === acc.id).forEach(v => txns.push({ date: v.date, desc: 'Vendor: ' + (v.ref || 'Payment'), credit: 0, debit: parseFloat(v.amount) || 0, type: 'vendorPayments', id: v.id }));
  state.labourPayments.filter(l => l.accountId === acc.id).forEach(l => txns.push({ date: l.date, desc: 'Labour: ' + (l.ref || 'Wage'), credit: 0, debit: parseFloat(l.amount) || 0, type: 'labourPayments', id: l.id }));
  (state.accountTransfers || []).forEach(t => {
    if (t.fromAccountId === acc.id) txns.push({ date: t.date, desc: 'Transfer to ' + (state.accounts.find(a => a.id === t.toAccountId)?.name || '?'), credit: 0, debit: parseFloat(t.amount) || 0, type: 'accountTransfers', id: t.id });
    if (t.toAccountId === acc.id) txns.push({ date: t.date, desc: 'Transfer from ' + (state.accounts.find(a => a.id === t.fromAccountId)?.name || '?'), credit: parseFloat(t.amount) || 0, debit: 0, type: 'accountTransfers', id: t.id });
  });
  txns.sort((a, b) => new Date(a.date) - new Date(b.date));

  let bal = 0;
  let html = `<table style="width:100%;border-collapse:collapse;font-size:13px;"><thead style="position:sticky;top:0;background:#f8fafc;"><tr>
    <th style="text-align:left;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Date</th>
    <th style="text-align:left;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Description</th>
    <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#d6402c;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Deposit</th>
    <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#dc2626;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Withdraw</th>
    <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Balance</th>
    <th style="border-bottom:1px solid #e2e8f0;"></th></tr></thead><tbody>`;
  txns.forEach(t => {
    bal += t.credit - t.debit;
    html += `<tr style="border-bottom:1px solid #f1f5f9;">
      <td style="padding:9px 14px;color:#64748b;white-space:nowrap;">${t.date || '—'}</td>
      <td style="padding:9px 14px;font-weight:500;color:#1e293b;">${t.desc}</td>
      <td style="padding:9px 14px;text-align:right;color:#d6402c;font-weight:600;">${t.credit ? cur + t.credit.toLocaleString('en-IN') : ''}</td>
      <td style="padding:9px 14px;text-align:right;color:#dc2626;font-weight:600;">${t.debit ? cur + t.debit.toLocaleString('en-IN') : ''}</td>
      <td style="padding:9px 14px;text-align:right;font-weight:700;color:${bal < 0 ? '#dc2626' : '#1e293b'};">${cur}${Math.abs(bal).toLocaleString('en-IN')}</td>
      <td style="padding:9px 8px;text-align:center;"><button onclick="_deleteAccountTx('${t.type}','${t.id}')" style="font-size:10px;color:#dc2626;background:#fef2f2;border:1px solid #fecaca;border-radius:4px;padding:2px 6px;cursor:pointer;">✕</button></td>
    </tr>`;
  });
  if (!txns.length) html += '<tr><td colspan="6" style="padding:40px;text-align:center;color:#94a3b8;">No transactions yet</td></tr>';
  html += '</tbody></table>';
  document.getElementById('acctTxnsContainer').innerHTML = html;
  const cb = document.getElementById('acctClosingBal');
  cb.textContent = `${cur}${Math.abs(bal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${bal < 0 ? ' (Dr)' : ''}`;
  cb.className = `text-xl font-extrabold ${bal < 0 ? 'text-red-400' : 'text-green-400'}`;
}

// Deposit / Withdraw quick entries
window._acctDeposit = function() {
  const acc = state.accounts.find(a => a.id === _selectedAccountId);
  if (!acc) { showToast('Select an account first', 'error'); return; }
  const amt = parseFloat(prompt(`Deposit to ${acc.name} (${getCurrencySymbol().trim()}):`)); if (!amt || amt <= 0) return;
  const ref = prompt('Note:', 'Manual deposit') || 'Deposit';
  state.paymentsIn.push({ id: 'in_' + Date.now(), clientId: '', accountId: acc.id, date: new Date().toISOString().split('T')[0], amount: amt, ref });
  saveAllData(); renderAccounts();
  showToast('Deposit recorded', 'success');
};
window._acctWithdraw = function() {
  const acc = state.accounts.find(a => a.id === _selectedAccountId);
  if (!acc) { showToast('Select an account first', 'error'); return; }
  const amt = parseFloat(prompt(`Withdraw from ${acc.name} (${getCurrencySymbol().trim()}):`)); if (!amt || amt <= 0) return;
  const ref = prompt('Note:', 'Manual withdrawal') || 'Withdrawal';
  state.expenses.push({ id: 'exp_' + Date.now(), accountId: acc.id, date: new Date().toISOString().split('T')[0], category: 'Withdrawal', amount: amt, remarks: ref });
  saveAllData(); renderAccounts();
  showToast('Withdrawal recorded', 'success');
};
// Transfer between accounts (toolbar)
window._acctTransfer = function() {
  if (state.accounts.length < 2) { showToast('Need at least 2 accounts', 'error'); return; }
  const id = _selectedAccountId || state.accounts[0].id;
  if (typeof window._transferFromAccount === 'function') window._transferFromAccount(id);
};

function _getAccountBalance(accId) {
  const acc0 = state.accounts.find(a => a.id === accId);
  let bal = parseFloat(acc0?.openingBalance) || 0;
  state.paymentsIn.filter(p => p.accountId === accId).forEach(p => bal += (parseFloat(p.amount) || 0));
  (state.otherIncome || []).filter(o => o.accountId === accId).forEach(o => bal += (parseFloat(o.amount) || 0));   // loans, capital, other receipts
  state.expenses.filter(e => e.accountId === accId).forEach(e => bal -= (parseFloat(e.amount) || 0));
  state.vendorPayments.filter(v => v.accountId === accId).forEach(v => bal -= (parseFloat(v.amount) || 0));
  state.labourPayments.filter(l => l.accountId === accId).forEach(l => bal -= (parseFloat(l.amount) || 0));
  state.equipmentLogs.filter(e => e.accountId === accId).forEach(e => bal -= (parseFloat(e.amount) || 0));
  // Inter-account transfers
  (state.accountTransfers || []).forEach(t => {
    if (t.fromAccountId === accId) bal -= (parseFloat(t.amount) || 0);
    if (t.toAccountId === accId) bal += (parseFloat(t.amount) || 0);
  });
  // Petty cash: top-ups issued from this account (debit) and unspent cash returned to it (credit)
  (state.pettyCashTxns || []).forEach(t => {
    if (t.type === 'TRANSFER' && t.fromAccountId === accId) bal -= (parseFloat(t.amount) || 0);
    if (t.type === 'RETURN' && t.toAccountId === accId) bal += (parseFloat(t.amount) || 0);
  });
  return bal;
}
// Expose for cross-module use (e.g. petty cash transfer validation)
if (typeof window !== 'undefined') window._getAccountBalancePublic = _getAccountBalance;

window._viewAccountLedger = function(accId) {
  const acc = state.accounts.find(a => a.id === accId);
  if (!acc) return;
  let txs = [];
  state.paymentsIn.filter(p => p.accountId === accId).forEach(p => txs.push({ date: p.date, desc: 'Receipt: ' + (p.ref || 'Client Payment'), credit: parseFloat(p.amount) || 0, debit: 0, id: p.id, type: 'paymentsIn' }));
  state.expenses.filter(e => e.accountId === accId).forEach(e => txs.push({ date: e.date, desc: 'Expense: ' + (e.category || e.ref || 'Misc'), credit: 0, debit: parseFloat(e.amount) || 0, id: e.id, type: 'expenses' }));
  state.vendorPayments.filter(v => v.accountId === accId).forEach(v => txs.push({ date: v.date, desc: 'Vendor: ' + (v.ref || 'Payment'), credit: 0, debit: parseFloat(v.amount) || 0, id: v.id, type: 'vendorPayments' }));
  state.labourPayments.filter(l => l.accountId === accId).forEach(l => txs.push({ date: l.date, desc: 'Labour: ' + (l.ref || 'Wage'), credit: 0, debit: parseFloat(l.amount) || 0, id: l.id, type: 'labourPayments' }));
  (state.accountTransfers || []).filter(t => t.fromAccountId === accId).forEach(t => txs.push({ date: t.date, desc: 'Transfer to ' + (state.accounts.find(a => a.id === t.toAccountId)?.name || '?'), credit: 0, debit: parseFloat(t.amount) || 0, id: t.id, type: 'accountTransfers' }));
  (state.accountTransfers || []).filter(t => t.toAccountId === accId).forEach(t => txs.push({ date: t.date, desc: 'Transfer from ' + (state.accounts.find(a => a.id === t.fromAccountId)?.name || '?'), credit: parseFloat(t.amount) || 0, debit: 0, id: t.id, type: 'accountTransfers' }));
  (state.pettyCashTxns || []).filter(t => t.type === 'TRANSFER' && t.fromAccountId === accId).forEach(t => {
    const cn = (state.pettyCashCustodians || []).find(c => c.id === t.custodianId)?.name || 'custodian';
    txs.push({ date: t.date, desc: 'Petty Cash → ' + cn, credit: 0, debit: parseFloat(t.amount) || 0, id: t.id, type: 'pettyCashTxns' });
  });
  (state.pettyCashTxns || []).filter(t => t.type === 'RETURN' && t.toAccountId === accId).forEach(t => {
    const cn = (state.pettyCashCustodians || []).find(c => c.id === t.custodianId)?.name || 'custodian';
    txs.push({ date: t.date, desc: 'Petty Cash Return ← ' + cn, credit: parseFloat(t.amount) || 0, debit: 0, id: t.id, type: 'pettyCashTxns' });
  });
  txs.sort((a, b) => new Date(a.date) - new Date(b.date));

  let bal = 0;
  let html = `<div style="position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;" onclick="if(event.target===this)this.remove()">
    <div style="background:#fff;border-radius:16px;width:90%;max-width:800px;max-height:85vh;overflow:hidden;box-shadow:0 25px 60px rgba(0,0,0,.2);display:flex;flex-direction:column;">
      <div style="padding:16px 20px;border-bottom:1px solid #e5e7eb;display:flex;justify-content:space-between;align-items:center;">
        <div><h3 style="font-size:16px;font-weight:800;color:#0f172a;">${acc.name} — Ledger</h3><p style="font-size:11px;color:#94a3b8;">All transactions for this account</p></div>
        <button onclick="this.closest('[style]').remove()" style="width:28px;height:28px;border-radius:8px;background:#f1f5f9;border:none;font-size:16px;cursor:pointer;color:#64748b;">×</button>
      </div>
      <div style="overflow-y:auto;flex:1;">
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead><tr style="background:#f8fafc;position:sticky;top:0;">
            <th style="text-align:left;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Date</th>
            <th style="text-align:left;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Description</th>
            <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#d6402c;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Credit</th>
            <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#dc2626;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Debit</th>
            <th style="text-align:right;padding:10px 14px;font-size:10px;font-weight:600;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Balance</th>
            <th style="text-align:center;padding:10px;border-bottom:1px solid #e5e7eb;"></th>
          </tr></thead><tbody>`;
  txs.forEach(t => {
    bal += t.credit - t.debit;
    html += `<tr style="border-bottom:1px solid #f3f4f6;">
      <td style="padding:8px 14px;color:#64748b;white-space:nowrap;">${t.date || '—'}</td>
      <td style="padding:8px 14px;font-weight:500;color:#1e293b;">${t.desc}</td>
      <td style="padding:8px 14px;text-align:right;color:#d6402c;font-weight:600;">${t.credit ? getCurrencySymbol() + t.credit.toLocaleString('en-IN', {minimumFractionDigits:2}) : ''}</td>
      <td style="padding:8px 14px;text-align:right;color:#dc2626;font-weight:600;">${t.debit ? getCurrencySymbol() + t.debit.toLocaleString('en-IN', {minimumFractionDigits:2}) : ''}</td>
      <td style="padding:8px 14px;text-align:right;font-weight:700;color:${bal >= 0 ? '#d6402c' : '#dc2626'};">${getCurrencySymbol()}${Math.abs(bal).toLocaleString('en-IN', {minimumFractionDigits:2})}</td>
      <td style="padding:8px 10px;text-align:center;"><button onclick="_deleteAccountTx('${t.type}','${t.id}');this.closest('[style*=fixed]').remove()" style="font-size:10px;color:#dc2626;background:#fef2f2;border:1px solid #fecaca;border-radius:4px;padding:2px 6px;cursor:pointer;">Del</button></td>
    </tr>`;
  });
  if (!txs.length) html += '<tr><td colspan="6" style="padding:30px;text-align:center;color:#94a3b8;">No transactions</td></tr>';
  html += `</tbody></table></div>
    <div style="padding:12px 20px;background:#0f172a;color:#fff;display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;border-radius:0 0 16px 16px;">
      <span>Closing Balance</span>
      <span style="font-size:18px;color:${bal >= 0 ? '#ef8420' : '#f87171'};">${getCurrencySymbol()}${Math.abs(bal).toLocaleString('en-IN', {minimumFractionDigits:2})}${bal < 0 ? ' (Dr)' : ''}</span>
    </div></div></div>`;
  document.body.insertAdjacentHTML('beforeend', html);
};

window._editAccount = function(accId) {
  if (typeof openAccountModal === 'function') openAccountModal(accId);
};

window._deleteAccount = function(accId) {
  const acc = state.accounts.find(a => a.id === accId);
  if (!acc) return;
  if (!confirm(`Delete account "${acc.name}"? Transactions linked to it will remain but the account will be removed.`)) return;
  window.recycleDelete && window.recycleDelete('accounts', accId, 'Account');
  saveAllData(); populateDropdowns(); renderAccounts();
  showToast('Account deleted', 'error');
};

/** Open the transfer modal (bank↔bank, bank↔cash, cash↔account — any pair). */
window._openTransferModal = function (fromId) {
  const accts = state.accounts || [];
  if (accts.length < 2) { showToast('Add at least 2 accounts to transfer', 'error'); return; }
  const g = id => document.getElementById(id);
  const opts = accts.map(a => `<option value="${a.id}">${a.name} · ${_accTypeLabel(a.type)}</option>`).join('');
  g('xferFrom').innerHTML = opts; g('xferTo').innerHTML = opts;
  g('xferFrom').value = fromId || accts[0].id;
  const alt = accts.find(a => a.id !== g('xferFrom').value);
  if (alt) g('xferTo').value = alt.id;
  g('xferAmount').value = ''; g('xferNote').value = '';
  g('xferDate').value = new Date().toISOString().split('T')[0];
  g('accountTransferModal').classList.remove('hidden');
};
// Back-compat alias — older buttons call _transferFromAccount.
window._transferFromAccount = function (fromId) { window._openTransferModal(fromId); };

window._saveTransfer = function () {
  const g = id => document.getElementById(id);
  const from = g('xferFrom')?.value, to = g('xferTo')?.value;
  const amt = parseFloat(g('xferAmount')?.value) || 0;
  if (!from || !to) return showToast('Select both accounts', 'error');
  if (from === to) return showToast('From and To must be different accounts', 'error');
  if (amt <= 0) return showToast('Enter a valid amount', 'error');
  const fromAcc = state.accounts.find(a => a.id === from), toAcc = state.accounts.find(a => a.id === to);
  if (!state.accountTransfers) state.accountTransfers = [];
  state.accountTransfers.push({
    id: 'txf_' + Date.now(), fromAccountId: from, toAccountId: to, amount: amt,
    date: g('xferDate')?.value || new Date().toISOString().split('T')[0],
    ref: (g('xferNote')?.value || '').trim() || `Transfer: ${fromAcc?.name} → ${toAcc?.name}`
  });
  saveAllData();
  g('accountTransferModal').classList.add('hidden');
  renderAccounts();
  showToast(`Transferred ${getCurrencySymbol()}${amt.toLocaleString('en-IN')} to ${toAcc?.name}`, 'success');
};

window._deleteAccountTx = function(type, id) {
  if (!confirm('Delete this transaction?')) return;
  if (Array.isArray(state[type])) {
    state[type] = state[type].filter(t => t.id !== id);
    saveAllData(); renderAccounts();
    showToast('Transaction deleted', 'error');
  }
};

/** Friendly label for an account type code. */
export function _accTypeLabel(t) {
  return ({ Current: 'Current A/c', Savings: 'Savings A/c', Project: 'Project A/c', Cash: 'Cash',
    Wallet: 'Wallet / UPI', CC: 'Cash Credit', OD: 'Overdraft', Loan: 'Term Loan',
    CreditCard: 'Credit Card', Bank: 'Bank A/c' })[t] || (t || 'Account');
}
if (typeof window !== 'undefined') window._accTypeLabel = _accTypeLabel;

/** Show only the field groups relevant to the selected account type. */
window._accTypeChanged = function () {
  const t = document.getElementById('modalAccType')?.value;
  const show = (id, on) => { const e = document.getElementById(id); if (e) e.style.display = on ? '' : 'none'; };
  const isBank = t === 'Current' || t === 'Savings' || t === 'Project' || t === 'CC' || t === 'OD';
  show('accGrpBank', isBank);
  show('accGrpProject', t === 'Project');
  show('accGrpCredit', t === 'CC' || t === 'OD');
  show('accGrpLoan', t === 'Loan');
  show('accGrpCard', t === 'CreditCard');
};

export function openAccountModal(editId) {
  const g = id => document.getElementById(id);
  const modal = g('accountModal'); if (!modal) return;
  const projSel = g('modalAccProject');
  if (projSel) projSel.innerHTML = '<option value="">— Select project —</option>' +
    (state.projects || []).map(p => `<option value="${p.id}">${p.name}</option>`).join('');
  const acc = (editId && typeof editId === 'string') ? state.accounts.find(a => a.id === editId) : null;
  g('accModalTitle').textContent = acc ? 'Edit Account' : 'Add Account';
  g('modalAccId').value = acc ? acc.id : '';
  const set = (id, v) => { const e = g(id); if (e) e.value = (v == null ? '' : v); };
  set('modalAccName', acc?.name);
  set('modalAccType', acc ? (acc.type === 'Bank' ? 'Current' : acc.type) : 'Current');
  set('modalAccOpening', acc?.openingBalance || 0);
  set('modalAccBank', acc?.bankName); set('modalAccNo', acc?.accountNo); set('modalAccIfsc', acc?.ifsc); set('modalAccBranch', acc?.branch);
  set('modalAccProject', acc?.projectId);
  set('modalAccLimit', acc?.sanctionedLimit); set('modalAccIntRate', acc?.interestRate);
  set('modalAccLender', acc?.lender); set('modalAccLoanAmt', acc?.loanAmount); set('modalAccLoanRate', acc?.loanRate);
  set('modalAccIntType', acc?.interestType || 'Reducing'); set('modalAccTenure', acc?.tenureMonths); set('modalAccEmi', acc?.emi); set('modalAccEmiDay', acc?.emiDay); set('modalAccDisb', acc?.disbursementDate);
  set('modalAccCardLimit', acc?.cardLimit); set('modalAccCardDue', acc?.cardDueDay);
  set('modalAccNotes', acc?.notes);
  window._accTypeChanged();
  modal.classList.remove('hidden');
}

export function saveAccount() {
  const g = id => document.getElementById(id);
  const name = (g('modalAccName')?.value || '').trim();
  if (!name) return showToast('Account Name Required', 'error');
  const num = id => parseFloat(g(id)?.value) || 0;
  const val = id => (g(id)?.value || '').trim();
  const data = {
    name, type: g('modalAccType').value,
    openingBalance: num('modalAccOpening'),
    bankName: val('modalAccBank'), accountNo: val('modalAccNo'), ifsc: val('modalAccIfsc'), branch: val('modalAccBranch'),
    projectId: val('modalAccProject'),
    sanctionedLimit: num('modalAccLimit'), interestRate: num('modalAccIntRate'),
    lender: val('modalAccLender'), loanAmount: num('modalAccLoanAmt'), loanRate: num('modalAccLoanRate'),
    interestType: val('modalAccIntType'), tenureMonths: num('modalAccTenure'), emi: num('modalAccEmi'), emiDay: num('modalAccEmiDay'), disbursementDate: val('modalAccDisb'),
    cardLimit: num('modalAccCardLimit'), cardDueDay: num('modalAccCardDue'),
    notes: val('modalAccNotes')
  };
  const editId = g('modalAccId')?.value;
  if (editId) { const acc = state.accounts.find(a => a.id === editId); if (acc) Object.assign(acc, data); }
  else state.accounts.push({ id: 'acc_' + Date.now(), ...data });
  saveAllData();
  populateDropdowns();
  g('accountModal').classList.add('hidden');
  renderAccounts();
  showToast(editId ? 'Account updated' : 'Account created', 'success');
}

export function renderReports() {
  const profBody = document.getElementById('reportProfitBody');
  profBody.innerHTML = '';
  state.clients.forEach(c => {
    const billed = state.abstracts.filter(a => a.clientId === c.id).reduce((s, a) => s + a.totalAmount, 0) + state.invoices.filter(i => i.clientId === c.id && i.status !== 'Cancelled').reduce((s, i) => s + i.taxAmount, 0);
    let matCost = 0;
    state.inventoryTx.filter(tx => tx.siteId === c.id && tx.type === 'CONSUME').forEach(tx => {
      if (tx.rate > 0) { matCost += (tx.qty * tx.rate); }
      else {
        const pTx = state.inventoryTx.filter(t => t.rawMaterialId === tx.rawMaterialId && t.type === 'IN' && t.rate > 0).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
        matCost += (tx.qty * (pTx ? pTx.rate : 0));
      }
    });
    if (billed > 0 || matCost > 0) profBody.innerHTML += `<tr><td class="px-3 py-2 font-bold">${c.name}</td><td class="px-3 py-2 text-right font-bold text-blue-700">${getCurrencySymbol()}${billed.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right font-bold text-red-600">${getCurrencySymbol()}${matCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right font-extrabold text-green-700">${getCurrencySymbol()}${(billed - matCost).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
  });
  const cSiteId = document.getElementById('repConsSite').value;
  const consBody = document.getElementById('reportConsBody');
  consBody.innerHTML = '';
  let consMap = {};
  state.inventoryTx.filter(tx => tx.type === 'CONSUME' && (!cSiteId || tx.siteId === cSiteId)).forEach(tx => {
    if (!consMap[tx.rawMaterialId]) consMap[tx.rawMaterialId] = { qty: 0, val: 0 };
    consMap[tx.rawMaterialId].qty += tx.qty;
    const r = tx.rate > 0 ? tx.rate : (state.inventoryTx.filter(t => t.rawMaterialId === tx.rawMaterialId && t.type === 'IN' && t.rate > 0).sort((a, b) => new Date(b.date) - new Date(a.date))[0]?.rate || 0);
    consMap[tx.rawMaterialId].val += (tx.qty * r);
  });
  for (const k in consMap) {
    const rm = state.rawMaterials.find(x => x.id === k);
    if (rm) consBody.innerHTML += `<tr><td class="px-3 py-2 font-bold">${rm.name}</td><td class="px-3 py-2 text-center">${rm.unit}</td><td class="px-3 py-2 text-right font-bold text-slate-700">${consMap[k].qty.toFixed(2)}</td><td class="px-3 py-2 text-right font-bold text-orange-700">${getCurrencySymbol()}${consMap[k].val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
  }
  const purBody = document.getElementById('reportPurBody');
  purBody.innerHTML = '';
  const allBills = state.vendorMaterials.filter(m => m.items).sort((a, b) => new Date(b.date) - new Date(a.date));
  const allLocs = getAllLocations();
  allBills.forEach(b => {
    const v = state.vendors.find(x => x.id === b.vendorId);
    const c = allLocs.find(x => x.id === b.siteId);
    purBody.innerHTML += `<tr><td class="px-3 py-2">${b.date}</td><td class="px-3 py-2 font-bold text-blue-700">${b.billNo}</td><td class="px-3 py-2 font-bold">${v ? v.name : '-'}</td><td class="px-3 py-2">${c ? c.name : '-'}</td><td class="px-3 py-2 text-right font-extrabold text-slate-800">${getCurrencySymbol()}${b.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
  });
}

export function renderMasterClientList() {
  const tbody = document.getElementById('masterClientListBody');
  tbody.innerHTML = '';
  let totalBilled = 0, totalReceived = 0, totalBal = 0;
  state.clients.forEach(c => {
    const billed = state.abstracts.filter(a => a.clientId === c.id).reduce((s, a) => s + a.totalAmount, 0) + state.invoices.filter(i => i.clientId === c.id && i.status !== 'Cancelled').reduce((s, i) => s + i.taxAmount, 0);
    const paid = state.paymentsIn.filter(p => p.clientId === c.id).reduce((s, p) => s + settledAmount(p), 0);
    totalBilled += billed; totalReceived += paid; totalBal += (billed - paid);
    tbody.innerHTML += `<tr><td class="px-3 py-2 font-bold">${c.name}</td><td class="px-3 py-2 text-right">${getCurrencySymbol()}${billed.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right text-green-600">${getCurrencySymbol()}${paid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right font-bold text-blue-700">${getCurrencySymbol()}${(billed - paid).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
  });
  tbody.innerHTML += `<tr class="bg-slate-100 border-t-2 border-slate-300"><td class="px-3 py-3 font-extrabold text-right">GRAND TOTAL:</td><td class="px-3 py-3 text-right font-extrabold">${getCurrencySymbol()}${totalBilled.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-3 text-right font-extrabold text-green-700">${getCurrencySymbol()}${totalReceived.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-3 text-right font-extrabold text-blue-800">${getCurrencySymbol()}${totalBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
}

export function renderMasterVendorList() {
  const tbody = document.getElementById('masterVendorListBody');
  tbody.innerHTML = '';
  let totalSup = 0, totalPaid = 0, totalBal = 0;
  state.vendors.forEach(v => {
    let sup = 0;
    state.vendorMaterials.filter(m => m.vendorId === v.id).forEach(m => { sup += (m.totalAmount || parseFloat(m.amount) || 0); });
    const paid = state.vendorPayments.filter(p => p.vendorId === v.id).reduce((s, p) => s + settledAmount(p), 0);
    totalSup += sup; totalPaid += paid; totalBal += (sup - paid);
    tbody.innerHTML += `<tr><td class="px-3 py-2 font-bold">${v.name}</td><td class="px-3 py-2 text-right text-red-600">${getCurrencySymbol()}${sup.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right text-green-600">${getCurrencySymbol()}${paid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-2 text-right font-bold text-orange-700">${getCurrencySymbol()}${(sup - paid).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
  });
  tbody.innerHTML += `<tr class="bg-slate-100 border-t-2 border-slate-300"><td class="px-3 py-3 font-extrabold text-right">GRAND TOTAL:</td><td class="px-3 py-3 text-right font-extrabold text-red-700">${getCurrencySymbol()}${totalSup.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-3 text-right font-extrabold text-green-700">${getCurrencySymbol()}${totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td class="px-3 py-3 text-right font-extrabold text-orange-800">${getCurrencySymbol()}${totalBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
}

export function exportMasterList(type) {
  const doc = new window.jspdf.jsPDF();
  let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(14); doc.setTextColor(0);
  let rows = [];
  if (type === 'client') {
    doc.text("CLIENT FINANCIAL SUMMARY", 105, y + 5, null, null, "center");
    state.clients.forEach(c => {
      const billed = state.abstracts.filter(a => a.clientId === c.id).reduce((s, a) => s + a.totalAmount, 0) + state.invoices.filter(i => i.clientId === c.id && i.status !== 'Cancelled').reduce((s, i) => s + i.taxAmount, 0);
      const paid = state.paymentsIn.filter(p => p.clientId === c.id).reduce((s, p) => s + settledAmount(p), 0);
      rows.push([c.name, pdfMoney(billed), pdfMoney(paid), pdfMoney(billed - paid)]);
    });
    const cur = getPdfCurrency().trim();
    doc.autoTable({ startY: y + 15, head: [['Client Name', 'Total Billed ('+cur+')', 'Total Received ('+cur+')', 'Balance Receivable ('+cur+')']], body: rows, theme: 'grid', headStyles: { fillColor: [30, 58, 138], fontSize: 9 }, styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' }, columnStyles: { 0: { cellWidth: 55 }, 1: { halign: 'right', cellWidth: 40 }, 2: { halign: 'right', cellWidth: 40 }, 3: { halign: 'right', cellWidth: 45 } } });
  } else {
    doc.text("VENDOR FINANCIAL SUMMARY", 105, y + 5, null, null, "center");
    state.vendors.forEach(v => {
      let sup = 0;
      state.vendorMaterials.filter(m => m.vendorId === v.id).forEach(m => { sup += (m.totalAmount || parseFloat(m.amount) || 0); });
      const paid = state.vendorPayments.filter(p => p.vendorId === v.id).reduce((s, p) => s + settledAmount(p), 0);
      rows.push([v.name, pdfMoney(sup), pdfMoney(paid), pdfMoney(sup - paid)]);
    });
    const cur = getPdfCurrency().trim();
    doc.autoTable({ startY: y + 15, head: [['Vendor Name', 'Total Supplied ('+cur+')', 'Total Paid ('+cur+')', 'Balance Payable ('+cur+')']], body: rows, theme: 'grid', headStyles: { fillColor: [249, 115, 22], fontSize: 9 }, styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' }, columnStyles: { 0: { cellWidth: 55 }, 1: { halign: 'right', cellWidth: 40 }, 2: { halign: 'right', cellWidth: 40 }, 3: { halign: 'right', cellWidth: 45 } } });
  }
  mobileSavePDF(doc, `${type}_MasterList.pdf`);
}

export function exportVendorLedgerPDF() {
  const vId = document.getElementById('purVendor').value;
  if (!vId) return showToast("Select vendor first", "error");
  const v = state.vendors.find(x => x.id === vId);
  const doc = new window.jspdf.jsPDF();
  let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(14); doc.setTextColor(0);
  doc.text("VENDOR ACCOUNT STATEMENT", 105, y + 5, null, null, "center");
  doc.setFontSize(10); doc.setFont("helvetica", "normal");
  doc.text(`Vendor: ${v.name} | As of: ${new Date().toISOString().split('T')[0]}`, 14, y + 15);
  let ledger = [];
  state.vendorMaterials.filter(m => m.vendorId === vId).forEach(m => {
    if (m.items) ledger.push({ date: m.date, desc: `Purchase Bill: ${m.billNo}`, debit: m.totalAmount, credit: 0 });
    else ledger.push({ date: m.date, desc: `Material: ${m.name}`, debit: m.amount, credit: 0 });
  });
  state.vendorPayments.filter(p => p.vendorId === vId).forEach(p => ledger.push({ date: p.date, desc: `Payment Out: ${p.ref || 'No ref'}${deductionNote(p)}`, debit: 0, credit: settledAmount(p) }));
  ledger.sort((a, b) => new Date(a.date) - new Date(b.date));
  let rows = []; let bal = 0;
  ledger.forEach(l => {
    bal += (l.debit - l.credit);
    rows.push([l.date, l.desc, l.debit ? pdfMoney(l.debit) : '', l.credit ? pdfMoney(l.credit) : '', pdfMoney(bal)]);
  });
  const cur = getPdfCurrency().trim();
  doc.autoTable({ startY: y + 21, head: [['Date', 'Particulars', 'Debit ('+cur+')', 'Credit ('+cur+')', 'Balance ('+cur+')']], body: rows, theme: 'grid', headStyles: { fillColor: [249, 115, 22], fontSize: 9 }, styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' }, columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 60, overflow: 'linebreak' }, 2: { halign: 'right', cellWidth: 30 }, 3: { halign: 'right', cellWidth: 30 }, 4: { halign: 'right', cellWidth: 30 } } });
  mobileSavePDF(doc, `VendorLedger_${v.name}.pdf`);
}

export function exportClientStatementPDF() {
  const cId = document.getElementById('hubClientSelect').value;
  if (!cId) return;
  const c = state.clients.find(x => x.id === cId);
  const stmt = buildClientLedger(cId);
  const doc = new window.jspdf.jsPDF();
  let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(14); doc.setTextColor(0);
  doc.text("CLIENT ACCOUNT STATEMENT (LEDGER)", 105, y + 5, null, null, "center");
  doc.setFontSize(10); doc.setFont("helvetica", "normal");
  doc.text(`Client: ${c.name} | Project: ${c.projectName} | As of: ${new Date().toISOString().split('T')[0]}`, 14, y + 15);
  let rows = []; let bal = 0;
  stmt.forEach(s => {
    bal += (s.debit - s.credit);
    let cleanDesc = s.desc.replace(/<[^>]*>?/gm, '');
    rows.push([s.date, cleanDesc, s.debit ? pdfMoney(s.debit) : '', s.credit ? pdfMoney(s.credit) : '', pdfMoney(bal)]);
  });
  const cur = getPdfCurrency().trim();
  doc.autoTable({ startY: y + 21, head: [['Date', 'Particulars', 'Debit ('+cur+')', 'Credit ('+cur+')', 'Balance ('+cur+')']], body: rows, theme: 'grid', headStyles: { fillColor: [30, 58, 138], fontSize: 9 }, styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' }, columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 60, overflow: 'linebreak' }, 2: { halign: 'right', cellWidth: 30 }, 3: { halign: 'right', cellWidth: 30 }, 4: { halign: 'right', cellWidth: 30 } } });
  mobileSavePDF(doc, `Ledger_${c.name}.pdf`);
}

function updateDashboard() {
  if (!document.getElementById('dashboard').classList.contains('hide')) window.renderGlobalDashboard();
}

if (typeof window !== 'undefined') window.ensureQuickDeductions = ensureQuickDeductions;
