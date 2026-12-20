import test from 'node:test';
import assert from 'node:assert/strict';
import { ageing, parseDate, parseAmount, parseStatement, bankMatch, reconStatement, parse2B, gstMatch, tallyXml, balanceVoucher, gstSplit } from '../js/modules/accountsDeskCalc.js';

test('payables ageing, oldest bills cleared first', () => {
  const bills = [
    { partyId: 'v1', partyName: 'Ambika', id: 'b1', date: '2026-08-01', dueDate: '2026-08-31', amount: 100000 },
    { partyId: 'v1', partyName: 'Ambika', id: 'b2', date: '2026-10-01', dueDate: '2026-10-31', amount: 50000 },
    { partyId: 'v1', partyName: 'Ambika', id: 'b3', date: '2026-12-10', dueDate: '2027-01-09', amount: 20000 },
    { partyId: 'v2', partyName: 'Steel Co', id: 'b4', date: '2026-11-01', dueDate: '2026-12-01', amount: 30000 },
  ];
  const a = ageing(bills, [{ partyId: 'v1', amount: 120000 }, { partyId: 'v3', amount: 5000 }], '2026-12-20');
  const v1 = a.rows.find(r => r.partyId === 'v1');
  assert.deepEqual(v1.buckets, [20000, 0, 30000, 0, 0]); // b1 paid, b2 30k left (50 days late), b3 not due
  assert.equal(v1.total, 50000); assert.equal(v1.oldestDays, 50);
  assert.deepEqual(a.rows.find(r => r.partyId === 'v2').buckets, [0, 30000, 0, 0, 0]);
  assert.equal(a.total, 80000); assert.equal(a.overdue, 60000);
  assert.deepEqual(a.advances, [{ partyId: 'v3', amount: 5000 }]);
});

test('date and amount parsing', () => {
  assert.equal(parseDate('05/04/2026'), '2026-04-05');
  assert.equal(parseDate('5-Apr-26'), '2026-04-05');
  assert.equal(parseDate('05 Apr 2026'), '2026-04-05');
  assert.equal(parseDate('2026-04-05T10:00'), '2026-04-05');
  assert.equal(parseDate(46117), '2026-04-05');
  assert.equal(parseAmount('1,23,456.50'), 123456.5);
  assert.equal(parseAmount('(500)'), -500);
  assert.equal(parseAmount('2,000.00 Dr'), -2000);
});

const aoa = [['HDFC BANK'], ['Statement of account'], ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
  ['01/12/26', 'NEFT-AMBIKA TRADERS-PO5', 'N123', '01/12/26', '50,000.00', '', '4,50,000.00'],
  ['03/12/26', 'RTGS GREENPOWER LTD RA2', 'R77', '03/12/26', '', '2,00,000.00', '6,50,000.00'],
  ['05/12/26', 'CHG SMS ALERT', '', '05/12/26', '59.00', '', '6,49,941.00'],
  ['', 'opening balance carried', '', '', '', '', '']];

test('bank statement parsing', () => {
  const s = parseStatement(aoa);
  assert.equal(s.error, '');
  assert.equal(s.rows.length, 3);
  assert.deepEqual(s.rows[0], { idx: 0, date: '2026-12-01', desc: 'NEFT-AMBIKA TRADERS-PO5', ref: 'N123', amount: -50000, balance: 450000 });
  assert.equal(s.rows[1].amount, 200000);
  const one = parseStatement([['Txn Date', 'Description', 'Amount', 'Cr/Dr', 'Balance'], ['2026-12-02', 'Interest', '120', 'CR', '10']]);
  assert.equal(one.rows[0].amount, 120);
  assert.match(parseStatement([['x']]).error, /header/);
});

test('bank matching and reconciliation statement', () => {
  const bank = parseStatement(aoa).rows;
  const book = [
    { key: 'vp:1', date: '2026-11-30', amount: -50000, party: 'Ambika Traders', note: '' },
    { key: 'vp:2', date: '2026-12-01', amount: -50000, party: 'Other supplier', note: '' },
    { key: 'pi:1', date: '2026-12-03', amount: 200000, party: 'GreenPower Ltd', note: 'RA2' },
    { key: 'ex:1', date: '2026-12-06', amount: -15000, party: 'Cheque to contractor', note: '' },
  ];
  const m = bankMatch(book, bank);
  assert.deepEqual(m.pairs.map(p => [p.bankIdx, p.key]), [[0, 'vp:2'], [1, 'pi:1']]); // nearest date wins
  const m2 = bankMatch(book, bank, { keep: { 0: 'vp:1' } });
  assert.deepEqual(m2.pairs.map(p => [p.bankIdx, p.key]).sort(), [[0, 'vp:1'], [1, 'pi:1']]);
  assert.deepEqual(m2.unBank.map(r => r.idx), [2]);
  assert.deepEqual(m2.unBook.map(b => b.key), ['vp:2', 'ex:1']);
  const r = reconStatement({ bookBalance: 584941 - 50000 - 15000 + 59, bankBalance: 649941, unBook: m2.unBook, unBank: m2.unBank });
  assert.equal(r.notPresented, 65000); assert.equal(r.bankDebits, 59);
  assert.equal(r.derivedBank, 584941 - 50000 - 15000 + 59 + 65000 - 59);
});

test('GSTR-2B parsing and matching', () => {
  const json = { data: { docdata: { b2b: [{ ctin: '24AAACA1234A1Z5', trdnm: 'Ambika Traders', inv: [
    { inum: 'AT/0042', dt: '02-12-2026', val: 11800, txval: 10000, cgst: 900, sgst: 900 },
    { inum: 'AT-43', dt: '05-12-2026', val: 5900, txval: 5000, cgst: 450, sgst: 450 },
    { inum: 'AT/44', dt: '06-12-2026', val: 1180, txval: 1000, cgst: 90, sgst: 90 }] },
    { ctin: '27BBBBB1111B1Z1', trdnm: 'Steel Co', inv: [{ inum: '9001', dt: '01-12-2026', val: 59000, txval: 50000, igst: 9000 }] }] } } };
  const P = parse2B(json);
  assert.equal(P.length, 4); assert.equal(P[0].tax, 1800); assert.equal(P[0].date, '2026-12-02');
  const books = [
    { id: 'a', gstin: '24aaaca1234a1z5', invNo: 'AT-0042', date: '2026-12-02', tax: 1800 },
    { id: 'b', gstin: '24AAACA1234A1Z5', invNo: '43', date: '2026-12-05', tax: 900 },
    { id: 'c', gstin: '27BBBBB1111B1Z1', invNo: '9001', date: '2026-12-01', tax: 9500 },
    { id: 'd', gstin: '24AAACA1234A1Z5', invNo: 'AT/77', date: '2026-12-09', tax: 300 },
    { id: 'e', gstin: '', invNo: 'x', tax: 10 },
  ];
  const r = gstMatch(books, P);
  assert.deepEqual(r.matched.map(x => x.book.id), ['a']);
  assert.deepEqual(r.valueDiff.map(x => [x.book.id, x.diff]), [['c', -500]]);
  assert.deepEqual(r.numberDiff.map(x => x.book.id), ['b']);
  assert.deepEqual(r.onlyBooks.map(x => x.id), ['d']);
  assert.deepEqual(r.only2B.map(x => x.invNo), ['AT/44']);
  assert.equal(r.noGstin.length, 1);
  assert.equal(r.totals.atRisk, 300); assert.equal(r.totals.missingBills, 180);
  // Excel two-row header
  const xl = parse2B([['GSTIN of supplier', 'Trade/Legal name', 'Invoice details', '', '', 'Taxable Value (₹)', 'Tax Amount', '', ''], ['', '', 'Invoice number', 'Invoice Date', 'Invoice Value(₹)', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)'],
    ['24AAACA1234A1Z5', 'Ambika', 'AT/0042', '02/12/2026', '11,800.00', '10,000.00', '0', '900', '900']]);
  assert.equal(xl.length, 1); assert.equal(xl[0].tax, 1800); assert.equal(xl[0].invNo, 'AT/0042');
});

test('Tally XML vouchers balance', () => {
  const v = balanceVoucher({ type: 'Sales', lines: [{ ledger: 'Client', dr: 118000.4 }, { ledger: 'Sales', cr: 100000 }, { ledger: 'CGST', cr: 9000 }, { ledger: 'SGST', cr: 9000 }] });
  assert.equal(v.balanced, true); assert.equal(v.lines.at(-1).ledger, 'Round Off'); assert.equal(v.lines.at(-1).cr, 0.4);
  assert.equal(balanceVoucher({ type: 'X', lines: [{ ledger: 'a', dr: 10 }, { ledger: 'b', cr: 5 }] }).balanced, false);
  const x = tallyXml({ company: 'Raghu & Co', ledgers: [{ name: 'Ambika <Traders>', group: 'Sundry Creditors', gstin: '24AAACA1234A1Z5', billwise: true }],
    vouchers: [{ type: 'Purchase', date: '2026-12-02', no: 'AT/42', party: 'Ambika <Traders>', lines: [{ ledger: 'Purchase', dr: 10000 }, { ledger: 'Input CGST', dr: 900 }, { ledger: 'Input SGST', dr: 900 }, { ledger: 'Ambika <Traders>', cr: 11800, party: true, billRef: 'AT/42' }] }] });
  assert.match(x, /<SVCURRENTCOMPANY>Raghu &amp; Co<\/SVCURRENTCOMPANY>/);
  assert.match(x, /<LEDGER NAME="Ambika &lt;Traders&gt;" ACTION="Create">/);
  assert.match(x, /<DATE>20261202<\/DATE>/);
  assert.match(x, /<LEDGERNAME>Purchase<\/LEDGERNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE><ISPARTYLEDGER>No<\/ISPARTYLEDGER><AMOUNT>-10000.00<\/AMOUNT>/);
  assert.match(x, /<AMOUNT>11800.00<\/AMOUNT><BILLALLOCATIONS.LIST><NAME>AT\/42<\/NAME>/);
  assert.deepEqual(gstSplit({ tax: 1801, interState: false }), { igst: 0, cgst: 900.5, sgst: 900.5 });
  assert.deepEqual(gstSplit({ tax: 1800, interState: true }), { igst: 1800, cgst: 0, sgst: 0 });
});
