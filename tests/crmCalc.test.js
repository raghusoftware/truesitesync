import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/modules/crmCalc.js';

test('numbering and dates', () => {
  assert.equal(C.nextNo([{ leadNo: 'LEAD-0007' }, { leadNo: 'X' }], 'leadNo', 'LEAD-'), 'LEAD-0008');
  assert.equal(C.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(C.addMonths('2026-06-15', 12), '2027-06-15');
});

test('pipeline weights open leads by stage', () => {
  const L = [{ status: 'New', estimatedValue: 100 }, { status: 'Quoted', estimatedValue: 1000 }, { status: 'Won', estimatedValue: 500 }, { status: 'Negotiation', estimatedValue: 200, probability: 90 }];
  const p = C.pipeline(L);
  assert.equal(p.openCount, 3); assert.equal(p.openValue, 1300);
  assert.equal(p.weighted, 10 + 600 + 180);
  assert.equal(p.stages.find(s => s.stage === 'Won').count, 1);
  assert.equal(C.checkStage({}, 'Lost'), 'Pick why it was lost');
  assert.equal(C.checkStage({}, 'Lost', { lostReason: 'Price too high' }), '');
});

test('follow-ups bucket leads and tender dates', () => {
  const F = C.followUps({
    leads: [{ id: 'a', name: 'A', status: 'Contacted', followUpDate: '2026-12-18' }, { id: 'b', name: 'B', status: 'Won', followUpDate: '2026-12-18' }, { id: 'c', name: 'C', status: 'New', followUpDate: '2026-12-20' }],
    tenders: [{ id: 't', title: 'T', status: 'Preparing bid', submitDeadline: '2026-12-24', preBidDate: '2026-12-10' }, { id: 's', title: 'S', status: 'Submitted', submitDeadline: '2026-12-01', openingDate: '2026-12-22' }],
  }, '2026-12-20');
  assert.deepEqual(F.map(x => [x.id, x.bucket, x.what]), [['a', 'overdue', 'Follow up'], ['c', 'today', 'Follow up'], ['s', 'week', 'Bid opening'], ['t', 'week', 'Submission deadline']]);
});

test('conversion and loss analysis', () => {
  const leads = [
    { status: 'Won', source: 'Referral', estimatedValue: 100, date: '2026-01-01', closedAt: '2026-01-31' },
    { status: 'Lost', source: 'Referral', lostReason: 'Price too high', estimatedValue: 50, lostPrice: 40, leadNo: 'L2', date: '2026-02-01' },
    { status: 'Lost', source: 'Website', lostReason: 'Price too high', estimatedValue: 80, leadNo: 'L3', date: '2026-03-01' },
    { status: 'New' },
  ];
  const c = C.conversion(leads);
  assert.equal(c.rate, 33); assert.equal(c.avgDays, 30); assert.equal(c.bySource[0].source, 'Referral');
  const a = C.lossAnalysis({ leads, tenders: [{ status: 'Lost', tenderNo: 'T1', ourBid: 110, winnerPrice: 100, lostReason: 'Lost to competitor', winner: 'ABC' }], estimates: [{ status: 'rejected', estNum: 'E1', total: 30 }] });
  assert.equal(a.rows.length, 4);
  assert.equal(a.byReason[0].reason, 'Price too high'); assert.equal(a.byReason[0].count, 2);
  assert.equal(a.avgGapPct, 17.5); // (50-40)/40 = 25, (110-100)/100 = 10
});

test('tender deadline, submit check and bid comparison', () => {
  const t = { status: 'Preparing bid', submitDeadline: '2026-12-22', checklist: [{ done: true }, { done: false }], ourBid: 0, estimatedValue: 1000, bidders: [{ name: 'A', amount: 950 }, { name: 'B', amount: 1020 }] };
  assert.equal(C.deadline(t, '2026-12-20').state, 'urgent');
  assert.equal(C.checkSubmit(t), 'Enter our bid amount');
  t.ourBid = 980;
  assert.equal(C.checkSubmit(t), '1 checklist item(s) not done');
  assert.equal(C.checkSubmit(t, { override: true }), '');
  const b = C.compareBids(t);
  assert.equal(b.ourRank, 'L2'); assert.equal(b.gapToL1, 30);
  assert.equal(b.rows[1].overL1Pct, 3.2); assert.equal(b.rows[0].vsEstPct, -5);
  assert.equal(C.emdOutstanding([{ emd: 10000, emdStatus: 'Paid' }, { emd: 5000, emdStatus: 'Refunded' }]), 10000);
  assert.deepEqual(C.tenderStats([{ status: 'Won', ourBid: 5 }, { status: 'Lost' }, { status: 'Submitted' }]), { submitted: 3, won: 1, lost: 1, rate: 50, wonValue: 5 });
});

test('quotation revision diff and snapshot', () => {
  const a = { items: [{ desc: 'PCC', qty: 10, rate: 5000 }, { desc: 'Brick', qty: 100, rate: 60 }], total: 56000, terms: 'x' };
  const b = { items: [{ desc: 'PCC', qty: 10, rate: 4800 }, { desc: 'Plaster', qty: 50, rate: 300 }], total: 63000, terms: 'x' };
  const d = C.diffRevision(a, b);
  assert.deepEqual(d.rows.map(r => r.change).sort(), ['added', 'changed', 'removed']);
  assert.equal(d.delta, 7000); assert.equal(d.termsChanged, false);
  assert.equal(C.contentChanged(a, { ...a }), false); assert.equal(C.contentChanged(a, b), true);
  assert.equal(C.snapshot({ ...a, revisions: [{}, {}] }, 'me').rev, 2);
});

test('contract dates, alerts and LD', () => {
  const c = { endDate: '2027-01-10', dlpMonths: 12, insurance: [{ type: 'CAR', policyNo: 'P1', to: '2026-12-15' }], value: 1000000, ldPct: 0.5, ldCapPct: 5, ldBasis: 'week' };
  const D = C.contractDates(c, '2026-12-20');
  assert.deepEqual(D.map(x => [x.what, x.state]), [['CAR P1 expires', 'past'], ['Completion date', 'soon'], ['Defect liability ends', 'ok']]);
  assert.equal(C.contractAlerts([c], '2026-12-20').length, 2);
  assert.equal(C.ldAmount(c, 10), 10000);   // 2 weeks × 0.5% of 10 lakh
  assert.equal(C.ldAmount(c, 200), 50000);  // capped at 5%
});
