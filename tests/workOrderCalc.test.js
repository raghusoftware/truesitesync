import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineAmount, woTotals, nextWoNo, loggableLines, woProgress, isLoggable, paymentLines, termText, defaultTerms, delayLine, rateIdFor } from '../js/modules/workOrderCalc.js';

test('line amount is qty × rate; lump-sum line keeps its typed amount', () => {
  assert.equal(lineAmount({ qty: 120, rate: 25 }), 3000);
  assert.equal(lineAmount({ qty: 0, rate: 0, amount: 50000 }), 50000);
});

test('tax extra vs inclusive', () => {
  const lines = [{ qty: 100, rate: 10 }, { qty: 1, rate: 1000 }];
  assert.deepEqual(woTotals(lines, 18, 'extra'), { subtotal: 2000, tax: 360, total: 2360 });
  const inc = woTotals(lines, 18, 'inclusive');
  assert.equal(inc.total, 2000); assert.equal(inc.subtotal + inc.tax, 2000); assert.equal(inc.tax, 305.08);
  assert.deepEqual(woTotals(lines, 0), { subtotal: 2000, tax: 0, total: 2000 });
});

test('WO numbering continues from the highest number', () => {
  assert.equal(nextWoNo([]), 'WO-001');
  assert.equal(nextWoNo([{ woNo: 'WO-009' }, { woNo: 'WO-002' }]), 'WO-010');
});

test('only lines of loggable WOs for that sub contractor and project', () => {
  const wos = [
    { id: 'a', gangId: 'g1', projectId: 'p1', status: 'issued', lines: [{ id: 'l1', code: '1.1' }] },
    { id: 'b', gangId: 'g1', projectId: 'p1', status: 'cancelled', lines: [{ id: 'l2', code: '1.2' }] },
    { id: 'c', gangId: 'g2', projectId: 'p1', status: 'draft', lines: [{ id: 'l3', code: '1.3' }] },
    { id: 'd', gangId: 'g1', projectId: 'p2', status: 'agreed', lines: [{ id: 'l4', code: '1.4' }] },
  ];
  assert.deepEqual(loggableLines(wos, 'g1', 'p1').map(x => x.line.id), ['l1']);
  assert.ok(isLoggable({ status: 'draft' })); assert.ok(!isLoggable({ status: 'closed' }));
});

test('progress per line from logs linked by woLineId or mirrored rate id', () => {
  const wo = { lines: [{ id: 'l1', qty: 100, rate: 20 }, { id: 'l2', qty: 10, rate: 100 }] };
  const p = woProgress(wo, [{ woLineId: 'l1', quantity: 40 }, { rateId: rateIdFor('l2'), quantity: 5 }, { rateId: 'rate_other', quantity: 9 }]);
  assert.deepEqual(p.lines.map(l => [l.done, l.pct]), [[40, 40], [5, 50]]);
  assert.equal(p.doneValue, 1300); assert.equal(p.pct, 43);
});

test('payment and term sentences', () => {
  const s = paymentLines({ cycle: 'Fortnightly', days: 10, advancePct: 10, advanceRecoveryPct: 20, retentionPct: 5, retentionCapPct: 3, tdsNote: 'TDS 1%', custom: ['Bills in duplicate', ''] });
  assert.equal(s.length, 6);
  assert.match(s[2], /10% .* recovered at 20%/);
  assert.match(s[3], /capped at 3%/);
  const dlp = defaultTerms().find(t => t.key === 'dlp');
  assert.match(termText({ ...dlp, months: 6 }), /within 6 months/);
  assert.match(termText({ key: 'jurisdiction', text: 'Courts at {city}.', city: 'Pune' }), /Pune/);
  assert.equal(delayLine({}), '');
  assert.match(delayLine({ delayPct: 0.5, delayCapPct: 5 }), /0.5% .* capped at 5%/);
});
