/**
 * accountsDeskCalc.js — pure rules for the Accounts Desk (accountsDesk.js).
 *
 *   ageing(bills, payments, today)        supplier / sub contractor payables by age bucket (FIFO)
 *   parseDate(x) / parseAmount(x)         tolerant parsers for bank and GST portal files
 *   parseStatement(aoa)                   bank statement rows from a CSV / Excel sheet
 *   bankMatch(book, bank, {days})         match statement lines to book entries (amount + date window)
 *   reconStatement(...)                   bank reconciliation statement (bank ↔ books)
 *   parse2B(input)                        GSTR-2B (portal JSON or Excel B2B sheet) → invoices
 *   gstMatch(books, portal)               matched / value differs / number differs / only in 2B / only in books
 *   tallyXml({ company, ledgers, vouchers }) Tally Prime import XML (masters + vouchers)
 */
const N = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* ── Ageing ─────────────────────────────────────────────────────────────────── */
export const BUCKETS = ['Not due', '0–30', '31–60', '61–90', '90+'];
/**
 * bills: [{ partyId, partyName, id, no, date, dueDate, amount }]; payments: [{ partyId, amount }].
 * Payments clear each party's oldest bills first. Age = days past the due date.
 */
export function ageing(bills, payments, today) {
  const paid = {}; (payments || []).forEach(p => { paid[p.partyId] = (paid[p.partyId] || 0) + N(p.amount); });
  const parties = {};
  [...(bills || [])].filter(b => N(b.amount) > 0).sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(b => {
    const P = parties[b.partyId] || (parties[b.partyId] = { partyId: b.partyId, name: b.partyName || '—', kind: b.kind || '', buckets: [0, 0, 0, 0, 0], total: 0, oldestDays: 0, bills: [] });
    const use = Math.min(paid[b.partyId] || 0, N(b.amount)); paid[b.partyId] = (paid[b.partyId] || 0) - use;
    const open = r2(N(b.amount) - use); if (open <= 0.005) return;
    const due = b.dueDate || b.date || today, late = daysBetween(due, today);
    const k = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
    P.buckets[k] = r2(P.buckets[k] + open); P.total = r2(P.total + open); P.oldestDays = Math.max(P.oldestDays, late);
    P.bills.push({ ...b, open, late, bucket: k });
  });
  const rows = Object.values(parties).filter(p => p.total > 0).sort((a, b) => b.total - a.total);
  const totals = [0, 1, 2, 3, 4].map(i => r2(rows.reduce((s, r) => s + r.buckets[i], 0)));
  const advances = Object.entries(paid).filter(([, v]) => v > 0.005).map(([partyId, v]) => ({ partyId, amount: r2(v) }));
  return { rows, totals, total: r2(totals.reduce((s, x) => s + x, 0)), overdue: r2(totals.slice(1).reduce((s, x) => s + x, 0)), advances };
}

/* ── Parsers ────────────────────────────────────────────────────────────────── */
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function parseDate(x) {
  if (x == null || x === '') return '';
  if (x instanceof Date && !isNaN(x)) return x.toISOString().slice(0, 10);
  if (typeof x === 'number' && x > 20000 && x < 80000) return addDays('1899-12-30', Math.floor(x)); // Excel serial
  const s = String(x).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[\/\-. ]([A-Za-z]{3})[A-Za-z]*[\/\-. ,]+(\d{2,4})/);
  if (m && MON[m[2].toLowerCase()]) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; } // Indian dd/mm/yyyy
  return '';
}
export function parseAmount(x) {
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim(); if (!s) return 0;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDr\.?$/i.test(s);
  const n = parseFloat(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}

/** Bank statement → [{ idx, date, desc, ref, amount (+ credit / − debit), balance }]. */
export function parseStatement(aoa) {
  const rows = (aoa || []).map(r => (r || []).map(c => (c == null ? '' : c)));
  const low = r => r.map(c => String(c).toLowerCase().trim());
  const find = (h, ...keys) => h.findIndex(c => keys.some(k => c.includes(k)));
  let hi = -1, H = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const h = low(rows[i]);
    if (find(h, 'date') >= 0 && (find(h, 'withdraw', 'debit', 'dr') >= 0 || find(h, 'amount') >= 0)) { hi = i; H = h; break; }
  }
  if (hi < 0) return { rows: [], error: 'Could not find the header row (Date, Withdrawal / Debit, Deposit / Credit)' };
  const cDate = H.findIndex(c => c.includes('date') && !c.includes('value')) >= 0 ? H.findIndex(c => c.includes('date') && !c.includes('value')) : find(H, 'date');
  const cDesc = find(H, 'narration', 'description', 'particular', 'details', 'remarks');
  const cRef = find(H, 'ref', 'chq', 'cheque', 'utr');
  const cDr = find(H, 'withdraw', 'debit');
  const cCr = find(H, 'deposit', 'credit');
  const cAmt = cDr < 0 && cCr < 0 ? find(H, 'amount') : -1;
  const cType = cAmt >= 0 ? find(H, 'cr/dr', 'dr/cr', 'type') : -1;
  const cBal = find(H, 'balance');
  const out = [];
  rows.slice(hi + 1).forEach((r, i) => {
    const date = parseDate(r[cDate]); if (!date) return;
    let amount = 0;
    if (cAmt >= 0) { amount = Math.abs(parseAmount(r[cAmt])); const t = String(r[cType] ?? '').toLowerCase(); if (t.startsWith('d') || parseAmount(r[cAmt]) < 0) amount = -amount; }
    else amount = Math.abs(parseAmount(r[cCr])) - Math.abs(parseAmount(r[cDr]));
    if (!amount) return;
    out.push({ idx: out.length, date, desc: String(cDesc >= 0 ? r[cDesc] : '').trim(), ref: String(cRef >= 0 ? r[cRef] : '').trim(), amount: r2(amount), balance: cBal >= 0 && r[cBal] !== '' ? r2(parseAmount(r[cBal])) : null });
  });
  return { rows: out, error: out.length ? '' : 'No transactions found under the header row' };
}

/* ── Bank matching ─────────────────────────────────────────────────────────── */
const words = s => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 3));
/**
 * book: [{ key, date, amount (signed), party, note }]; bank: parseStatement rows.
 * Same signed amount, date within ±days; nearest date wins, then words in common.
 * keep: { bankIdx: key } earlier manual matches (kept as they are).
 */
export function bankMatch(book, bank, { days = 4, keep = {} } = {}) {
  const used = new Set(Object.values(keep)), pairs = [];
  Object.entries(keep).forEach(([bi, key]) => { if (book.some(b => b.key === key) && bank[bi]) pairs.push({ bankIdx: +bi, key, manual: true }); });
  const doneBank = new Set(pairs.map(p => p.bankIdx));
  bank.forEach(r => {
    if (doneBank.has(r.idx)) return;
    const W = words(r.desc + ' ' + r.ref);
    const c = book.filter(b => !used.has(b.key) && Math.abs(b.amount - r.amount) < 0.01 && Math.abs(daysBetween(b.date, r.date)) <= days)
      .map(b => ({ b, dd: Math.abs(daysBetween(b.date, r.date)), w: [...words(b.party + ' ' + b.note)].filter(x => W.has(x)).length }))
      .sort((x, y) => x.dd - y.dd || y.w - x.w);
    if (c.length) { used.add(c[0].b.key); pairs.push({ bankIdx: r.idx, key: c[0].b.key, dd: c[0].dd }); doneBank.add(r.idx); }
  });
  return { pairs, unBank: bank.filter(r => !doneBank.has(r.idx)), unBook: book.filter(b => !used.has(b.key)) };
}
/**
 * Bank reconciliation statement for the statement period.
 * Balance as per books + payments not yet in bank (book out, unmatched) − receipts not yet in bank
 * (book in, unmatched) + credits only in bank − debits only in bank = balance as per bank.
 */
export function reconStatement({ bookBalance, bankBalance, unBook = [], unBank = [] }) {
  const notPresented = r2(-unBook.filter(b => b.amount < 0).reduce((s, b) => s + b.amount, 0));
  const notCleared = r2(unBook.filter(b => b.amount > 0).reduce((s, b) => s + b.amount, 0));
  const bankCredits = r2(unBank.filter(b => b.amount > 0).reduce((s, b) => s + b.amount, 0));
  const bankDebits = r2(-unBank.filter(b => b.amount < 0).reduce((s, b) => s + b.amount, 0));
  const derived = r2(N(bookBalance) + notPresented - notCleared + bankCredits - bankDebits);
  return { bookBalance: r2(bookBalance), notPresented, notCleared, bankCredits, bankDebits, derivedBank: derived,
    bankBalance: bankBalance == null ? null : r2(bankBalance), difference: bankBalance == null ? null : r2(N(bankBalance) - derived) };
}

/* ── GSTR-2B ───────────────────────────────────────────────────────────────── */
export const normGstin = g => String(g || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
export const normInv = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
/** Portal JSON ({data:{docdata:{b2b:[…]}}}) or Excel sheet rows (array of arrays). */
export function parse2B(input) {
  const out = [];
  const json = typeof input === 'string' ? (() => { try { return JSON.parse(input); } catch { return null; } })() : (!Array.isArray(input) ? input : null);
  if (json) {
    const b2b = json?.data?.docdata?.b2b || json?.docdata?.b2b || json?.b2b || [];
    b2b.forEach(s => (s.inv || []).forEach(i => {
      const igst = N(i.igst), cgst = N(i.cgst), sgst = N(i.sgst), cess = N(i.cess);
      out.push({ gstin: normGstin(s.ctin), name: s.trdnm || '', invNo: String(i.inum || ''), date: parseDate(i.dt), value: N(i.val), taxable: N(i.txval), igst, cgst, sgst, tax: r2(igst + cgst + sgst + cess), itc: i.itcavl || '' });
    }));
    return out;
  }
  const rows = (input || []).map(r => (r || []).map(c => String(c ?? '').toLowerCase()));
  let hi = rows.findIndex(r => r.some(c => c.includes('gstin')) && r.some(c => c.includes('invoice')));
  if (hi < 0) return out;
  // Portal Excel has a two-row header: merge the row below into blank / generic cells.
  const H = rows[hi].map((c, i) => (c + ' ' + (rows[hi + 1]?.[i] || '')).trim());
  const col = (...k) => H.findIndex(c => k.every(x => c.includes(x)));
  const cG = col('gstin'), cN = col('trade') >= 0 ? col('trade') : col('name'), cI = col('invoice', 'number') >= 0 ? col('invoice', 'number') : col('invoice', 'no'),
    cD = col('invoice', 'date'), cV = col('invoice', 'value'), cT = col('taxable'), cIg = col('integrated'), cC = col('central'), cS = col('state');
  const raw = input;
  raw.slice(hi + 1).forEach(r => {
    const g = normGstin(r?.[cG]); if (g.length !== 15) return;
    const igst = N(parseAmount(r[cIg])), cgst = N(parseAmount(r[cC])), sgst = N(parseAmount(r[cS]));
    out.push({ gstin: g, name: String(r[cN] ?? ''), invNo: String(r[cI] ?? ''), date: parseDate(r[cD]), value: parseAmount(r[cV]), taxable: parseAmount(r[cT]), igst, cgst, sgst, tax: r2(igst + cgst + sgst) });
  });
  return out;
}
/**
 * books: [{ id, gstin, name, invNo, date, taxable, tax }]; portal: parse2B output.
 * matched — same GSTIN + invoice no., tax within ₹tol; valueDiff — same invoice, tax differs;
 * numberDiff — same GSTIN and tax, dates within 3 days, invoice no. written differently;
 * only2B — in the portal, not in your books (missing bill); onlyBooks — ITC at risk (supplier hasn't filed).
 */
export function gstMatch(books, portal, { tol = 1 } = {}) {
  const res = { matched: [], valueDiff: [], numberDiff: [], only2B: [], onlyBooks: [], noGstin: [] };
  const P = (portal || []).map((p, i) => ({ ...p, _i: i })), used = new Set();
  const B = [];
  (books || []).forEach(b => { if (normGstin(b.gstin).length !== 15) res.noGstin.push(b); else B.push({ ...b, gstin: normGstin(b.gstin) }); });
  const left = [];
  B.forEach(b => {
    const p = P.find(x => !used.has(x._i) && x.gstin === b.gstin && normInv(x.invNo) === normInv(b.invNo));
    if (!p) { left.push(b); return; }
    used.add(p._i);
    (Math.abs(N(p.tax) - N(b.tax)) <= tol ? res.matched : res.valueDiff).push({ book: b, portal: p, diff: r2(N(p.tax) - N(b.tax)) });
  });
  left.forEach(b => {
    const p = P.find(x => !used.has(x._i) && x.gstin === b.gstin && Math.abs(N(x.tax) - N(b.tax)) <= tol && (!x.date || !b.date || Math.abs(daysBetween(x.date, b.date)) <= 3));
    if (p) { used.add(p._i); res.numberDiff.push({ book: b, portal: p, diff: 0 }); } else res.onlyBooks.push(b);
  });
  res.only2B = P.filter(p => !used.has(p._i));
  const sum = (L, f) => r2(L.reduce((s, x) => s + N(f(x)), 0));
  res.totals = { portalTax: sum(P, x => x.tax), bookTax: sum(B, x => x.tax), atRisk: sum(res.onlyBooks, x => x.tax), missingBills: sum(res.only2B, x => x.tax), diff: sum(res.valueDiff, x => x.diff) };
  return res;
}

/* ── Tally XML ─────────────────────────────────────────────────────────────── */
export const xmlEsc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tDate = iso => String(iso || '').slice(0, 10).replace(/-/g, '');
/**
 * Voucher lines are { ledger, dr } or { ledger, cr } (positive amounts). A difference under ₹1
 * goes to the round-off ledger. Tally convention: debit = ISDEEMEDPOSITIVE Yes, negative AMOUNT.
 */
export function balanceVoucher(v, roundLedger = 'Round Off') {
  const lines = v.lines.filter(l => N(l.dr) || N(l.cr)).map(l => ({ ...l, dr: r2(l.dr), cr: r2(l.cr) }));
  const d = r2(lines.reduce((s, l) => s + l.dr - l.cr, 0));
  if (Math.abs(d) >= 0.005 && Math.abs(d) < 1) lines.push(d > 0 ? { ledger: roundLedger, dr: 0, cr: Math.abs(d) } : { ledger: roundLedger, dr: Math.abs(d), cr: 0 });
  const d2 = r2(lines.reduce((s, l) => s + l.dr - l.cr, 0));
  return { ...v, lines, balanced: Math.abs(d2) < 0.005, diff: d2 };
}
export function tallyXml({ company = '', ledgers = [], vouchers = [] }) {
  const L = ledgers.map(l => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xmlEsc(l.name)}" ACTION="Create"><NAME.LIST><NAME>${xmlEsc(l.name)}</NAME></NAME.LIST><PARENT>${xmlEsc(l.group)}</PARENT>${l.gstin ? `<PARTYGSTIN>${xmlEsc(l.gstin)}</PARTYGSTIN>` : ''}${l.taxType ? `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${xmlEsc(l.taxType)}</GSTDUTYHEAD>` : ''}<ISBILLWISEON>${l.billwise ? 'Yes' : 'No'}</ISBILLWISEON></LEDGER></TALLYMESSAGE>`);
  const V = vouchers.map(v0 => {
    const v = balanceVoucher(v0);
    const e = v.lines.map(l => {
      const dr = l.dr > 0, amt = dr ? -l.dr : l.cr;
      const bill = l.billRef ? `<BILLALLOCATIONS.LIST><NAME>${xmlEsc(l.billRef)}</NAME><BILLTYPE>${xmlEsc(l.billType || 'New Ref')}</BILLTYPE><AMOUNT>${amt.toFixed(2)}</AMOUNT></BILLALLOCATIONS.LIST>` : '';
      return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xmlEsc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>${l.party ? 'Yes' : 'No'}</ISPARTYLEDGER><AMOUNT>${amt.toFixed(2)}</AMOUNT>${bill}</ALLLEDGERENTRIES.LIST>`;
    }).join('');
    return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${xmlEsc(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${tDate(v.date)}</DATE><EFFECTIVEDATE>${tDate(v.date)}</EFFECTIVEDATE><VOUCHERTYPENAME>${xmlEsc(v.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${xmlEsc(v.no)}</VOUCHERNUMBER>${v.ref ? `<REFERENCE>${xmlEsc(v.ref)}</REFERENCE>` : ''}${v.party ? `<PARTYLEDGERNAME>${xmlEsc(v.party)}</PARTYLEDGERNAME>` : ''}<NARRATION>${xmlEsc(v.narration || '')}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${e}</VOUCHER></TALLYMESSAGE>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xmlEsc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>\n${L.join('\n')}\n${V.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}
/** Split GST into CGST/SGST (same state) or IGST (other state). */
export function gstSplit({ tax, igst, cgst, sgst, interState }) {
  if (N(igst) || N(cgst) || N(sgst)) return { igst: r2(igst), cgst: r2(cgst), sgst: r2(sgst) };
  if (interState) return { igst: r2(tax), cgst: 0, sgst: 0 };
  const h = r2(N(tax) / 2); return { igst: 0, cgst: h, sgst: r2(N(tax) - h) };
}
