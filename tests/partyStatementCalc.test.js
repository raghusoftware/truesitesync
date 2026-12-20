import test from 'node:test';
import assert from 'node:assert/strict';
import { statementEntries, buildStatement, drCr, balanceWords } from '../js/modules/partyStatementCalc.js';
import { partyRows } from '../js/modules/partyCalc.js';

const S = {
  projects: [{ id: 'p1', name: 'Tower' }, { id: 'p2', name: 'Villa' }],
  clients: [{ id: 'c1', name: 'Acme' }],
  vendors: [{ id: 'v1', name: 'Steel Co' }],
  saleInvoices: [
    { id: 's1', clientId: 'c1', projectId: 'p1', date: '2026-03-20', invoiceNo: 'INV-1', total: 100000 },
    { id: 's2', clientId: 'c1', projectId: 'p1', date: '2026-04-10', invoiceNo: 'INV-2', total: 50000 },
    { id: 's3', clientId: 'c1', projectId: 'p2', date: '2026-04-12', invoiceNo: 'INV-3', total: 20000, status: 'Cancelled' },
  ],
  abstracts: [{ id: 'a1', clientId: 'c1', projectId: 'p2', date: '2026-04-15', abstractNum: 'RA-01', totalAmount: 30000, _raBillId: 'ra1' }],
  paymentsIn: [{ id: 'r1', clientId: 'c1', projectId: 'p1', date: '2026-04-05', receiptNo: 'RCT-1', amount: 88000, deductions: [{ label: 'TDS', amount: 2000 }, { label: 'Retention', amount: 10000 }] }],
  saleReturns: [{ id: 'cn1', clientId: 'c1', date: '2026-04-20', returnNo: 'CN-1', amount: 5000, projectId: 'p1' }],
  vendorMaterials: [{ id: 'b1', vendorId: 'v1', date: '2026-04-02', billNo: 'B-1', totalAmount: 40000 }],
  vendorPayments: [{ id: 'vp1', vendorId: 'v1', date: '2026-04-08', amount: 29600, deductions: [{ label: 'TDS', amount: 400 }] }],
  purchaseReturns: [{ id: 'dn1', vendorId: 'v1', date: '2026-04-09', returnNo: 'DN-1', amount: 1000 }],
};

test('client statement: opening, running balance, deduction rows, closing', () => {
  const st = buildStatement(statementEntries(S, 'Client', 'c1'), { from: '2026-04-01', to: '2026-04-30' });
  assert.equal(st.opening, 100000);                   // INV-1 before the period
  assert.deepEqual(st.rows.map(r => r.type), ['Receipt', 'TDS', 'Retention', 'Sale Invoice', 'RA Bill', 'Credit Note']);
  assert.deepEqual(st.rows.map(r => r.bal), [12000, 10000, 0, 50000, 80000, 75000]);
  assert.equal(st.totalDr, 80000); assert.equal(st.totalCr, 105000);
  assert.equal(st.closing, 75000);
  assert.equal(st.opening + st.totalDr - st.totalCr, st.closing);
  assert.equal(drCr(st.closing), 'Dr'); assert.equal(balanceWords(st.closing, 'Client'), 'Receivable from client');
});

test('closing balance matches the Parties screen (returns and deductions included)', () => {
  const st = buildStatement(statementEntries(S, 'Client', 'c1'));
  const pr = partyRows(S).find(r => r.id === 'c1');
  assert.equal(st.closing, pr.balance);
  const vs = buildStatement(statementEntries(S, 'Vendor', 'v1'));
  const vr = partyRows(S).find(r => r.id === 'v1');
  assert.equal(vs.closing, -vr.balance);              // Cr balance = we owe them
  assert.equal(vs.closing, -9000); assert.equal(drCr(vs.closing), 'Cr');
  assert.equal(balanceWords(vs.closing, 'Vendor'), 'Payable to party');
});

test('site filter keeps only that project; to-date cuts later rows', () => {
  const st = buildStatement(statementEntries(S, 'Client', 'c1'), { projectId: 'p2' });
  assert.deepEqual(st.rows.map(r => r.ref), ['RA-01']);
  const cut = buildStatement(statementEntries(S, 'Client', 'c1'), { to: '2026-04-05' });
  assert.equal(cut.closing, 0);
});
