import test from 'node:test';
import assert from 'node:assert/strict';
import { nextRev, addRevision, currentRev, staleHolders, myStale, distribute, filterDocs, nextNumber, rfiState, rfiStats, subStatus, resubmit, lateSubmittals, handoverProgress } from '../js/modules/docControlCalc.js';

test('revision codes', () => {
  assert.equal(nextRev(''), 'A'); assert.equal(nextRev('', true), '0');
  assert.equal(nextRev('A'), 'B'); assert.equal(nextRev('z'), 'AA'); assert.equal(nextRev('AZ'), 'BA');
  assert.equal(nextRev('0'), '1'); assert.equal(nextRev('P3'), 'P4'); assert.equal(nextRev('C9'), 'C10');
});

test('new revision supersedes older ones and flags old holders', () => {
  const d = { docNo: 'S-101', title: 'Slab', revisions: [] };
  addRevision(d, { rev: 'A', status: 'For Review', date: '2026-12-01' });
  distribute(d, { userId: 'u1', name: 'Ravi' }, 'A', '2026-12-01');
  distribute(d, { name: 'ABC Consultants' }, 'A', '2026-12-01');
  assert.equal(staleHolders(d).length, 0);
  const r = addRevision(d, { status: 'For Construction', date: '2026-12-05' });
  assert.equal(r.rev, 'B'); assert.equal(d.revisions[0].status, 'Superseded'); assert.equal(currentRev(d).rev, 'B');
  assert.equal(staleHolders(d).length, 2);
  assert.deepEqual(myStale([d], 'u1').map(x => x.docNo), ['S-101']);
  distribute(d, { userId: 'u1', name: 'Ravi' }, 'B', '2026-12-06');
  assert.equal(d.distribution.length, 2); assert.equal(myStale([d], 'u1').length, 0);
  d.revisions[1].status = 'Void'; assert.equal(currentRev(d).rev, 'A');
});

test('register filter and numbering', () => {
  const docs = [{ docNo: 'S-10', title: 'Beam', discipline: 'Structural', revisions: [{ rev: 'A', status: 'Approved' }] },
    { docNo: 'S-9', title: 'Footing', discipline: 'Structural', revisions: [{ rev: '0', status: 'As-built' }] },
    { docNo: 'A-1', title: 'Plan', discipline: 'Architectural', revisions: [], deleted: true }];
  assert.deepEqual(filterDocs(docs, { discipline: 'Structural' }).map(d => d.docNo), ['S-9', 'S-10']);
  assert.deepEqual(filterDocs(docs, { status: 'As-built' }).map(d => d.docNo), ['S-9']);
  assert.deepEqual(filterDocs(docs, { q: 'beam' }).map(d => d.docNo), ['S-10']);
  assert.equal(nextNumber([{ no: 'RFI-002' }, { no: 'TQ-007' }], 'RFI-'), 'RFI-003');
  assert.equal(nextNumber([], 'TR-'), 'TR-001');
});

test('RFI overdue and stats', () => {
  const L = [{ status: 'Open', raisedOn: '2026-12-01', due: '2026-12-05' }, { status: 'Answered', raisedOn: '2026-12-01', answeredAt: '2026-12-04' }, { status: 'Open', raisedOn: '2026-12-10', due: '2026-12-30' }];
  assert.equal(rfiState(L[0], '2026-12-10').overdue, true); assert.equal(rfiState(L[0], '2026-12-10').daysOpen, 9);
  assert.deepEqual(rfiStats(L, '2026-12-10'), { total: 3, open: 2, overdue: 1, avgDays: 3 });
});

test('submittal review and resubmission', () => {
  const s = { id: 's1', rev: 0, title: 'Tiles', submittedOn: '2026-12-01', result: 'C', requiredBy: '2026-12-05' };
  assert.equal(subStatus(s), 'Revise & Resubmit'); assert.equal(subStatus({}), 'Draft'); assert.equal(subStatus({ submittedOn: 'x' }), 'Under Review');
  const r = resubmit(s, 's2', '2026-12-06');
  assert.equal(r.rev, 1); assert.equal(r.prevId, 's1'); assert.equal(r.result, ''); assert.equal(subStatus(r), 'Draft');
  assert.equal(lateSubmittals([s, { ...s, id: 's3', result: 'A' }], '2026-12-06').length, 1);
});

test('handover progress', () => {
  assert.deepEqual(handoverProgress([{ status: 'Submitted' }, { status: 'Pending' }, { status: 'N/A' }, { status: 'Accepted' }]), { total: 3, done: 2, pct: 67 });
});
