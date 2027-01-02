import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nbCode, isNonBoq, itemKey, lineQty, measureQty, rateFor, fieldLedger, unbilledLogs, draftBillLines } from '../js/modules/pieceRateCalc.js';

test('non-BOQ codes: same code as the DPR, matched ignoring case and spacing', () => {
  assert.equal(nbCode('  Debris   removal '), 'NB:Debris removal');
  assert.ok(isNonBoq('NB:x')); assert.ok(!isNonBoq('1.1'));
  assert.equal(itemKey('NB:Debris  Removal'), itemKey('NB:debris removal'));
  assert.equal(itemKey('1.1'), '1.1');
});

test('lineQty multiplies whatever dimensions are filled', () => {
  assert.equal(lineQty({ nos: 2, l: 3, b: 0.5 }), 3);
  assert.equal(lineQty({ l: 4, h: '' }), 4);
  assert.equal(lineQty({}), 0);
  assert.equal(measureQty({ quantity: 0, nos: 2, l: 5 }), 10);
  assert.equal(measureQty({ quantity: 7, nos: 2, l: 5 }), 7);
});

const rates = [
  { id: 'r1', gangId: 'gA', boqCode: '1.1', workCategory: 'Plaster', uom: 'Sqft', rate: 20 },
  { id: 'r2', gangId: 'gA', boqCode: 'NB:Debris removal', workCategory: 'Debris removal', uom: 'Trip', rate: 500 },
];

test('rateFor finds a non-BOQ work-order line from the DPR wording', () => {
  assert.equal(rateFor(rates, 'gA', 'NB:debris  REMOVAL')?.id, 'r2');
  assert.equal(rateFor(rates, 'gB', 'NB:Debris removal'), null);
});

test('fieldLedger: unbilled DPR work per sub contractor, priced and unpriced', () => {
  const logs = [
    { id: 'a', src: 'dpr', date: '2026-12-01', gangId: 'gA', boqCode: '1.1', rateId: 'r1', quantity: 100 },
    { id: 'b', src: 'dpr', date: '2026-12-02', gangId: 'gA', boqCode: 'NB:debris removal', rateId: '', quantity: 3 },
    { id: 'c', src: 'dpr', date: '2026-12-02', gangId: 'gA', boqCode: 'NB:Shuttering clean', description: 'Shuttering clean', uom: 'Sqm', quantity: 0, nos: 2, l: 5 },
    { id: 'd', src: 'dpr', date: '2026-12-02', gangId: 'gA', boqCode: '1.1', rateId: 'r1', quantity: 50, billId: 'LB1' },
    { id: 'e', src: 'manual', date: '2026-12-02', gangId: 'gA', boqCode: '1.1', rateId: 'r1', quantity: 9 },
  ];
  const [g] = fieldLedger(logs, rates);
  assert.equal(g.gangId, 'gA');
  assert.equal(g.amount, 100 * 20 + 3 * 500);
  assert.equal(g.unpriced, 1);
  const un = g.lines.find(l => !l.priced);
  assert.equal(un.qty, 10); assert.equal(un.description, 'Shuttering clean'); assert.equal(un.uom, 'Sqm');
});

test('bills use the dimensions when a log has no typed quantity', () => {
  const logs = [{ id: 'x', gangId: 'gA', rateId: 'r1', boqCode: '1.1', quantity: 0, nos: 2, l: 10, h: 3 }];
  assert.equal(unbilledLogs(logs, 'gA').length, 1);
  assert.equal(draftBillLines(logs, rates)[0].amount, 60 * 20);
});
