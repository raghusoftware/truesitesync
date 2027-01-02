import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/modules/payrollCalc.js';

const mkLogs = (id, month, spec) => Object.entries(spec).map(([d, s]) => ({ labourId: id, date: `${month}-${d}`, ...(typeof s === 'string' ? { status: s } : s) }));

test('daily wage: present, half day, OT, paid leave, deductions and advance', () => {
  const w = { id: 'w1', name: 'Ramesh', trade: 'Mason', dayRate: 800, pf: true, esi: true };
  const logs = mkLogs('w1', '2026-03', { '02': 'P', '03': 'P', '04': { status: 'P', ot: 4 }, '05': 'H', '06': 'A' });
  const leaves = [{ labourId: 'w1', type: 'CL', from: '2026-03-07', to: '2026-03-08', status: 'Approved' }];
  const adv = [{ labourId: 'w1', date: '2026-02-20', amount: 1000 }];
  const ded = [{ labourId: 'w1', date: '2026-03-10', amount: 150 }];
  const l = P.payLine({ worker: w, month: '2026-03', logs, leaves, advances: adv, deductions: ded });
  assert.equal(l.present, 3); assert.equal(l.half, 1); assert.equal(l.paidLeave, 2);
  assert.equal(l.payDays, 5.5);
  assert.equal(l.basic, 4400);              // 5.5 × 800
  assert.equal(l.ot, 600);                  // 4h × 100 × 1.5
  assert.equal(l.gross, 5000);
  assert.equal(l.pf, 528);                  // 12% of 4400
  assert.equal(l.esi, 38);                  // ceil(0.75% of 5000)
  assert.equal(l.amount, 5000 - 528 - 38);
  assert.equal(l.advRec, 1000);
  assert.equal(l.net, 5000 - 528 - 38 - 150 - 1000);
  assert.equal(l.skill, 'Skilled');
});

test('monthly salary pays Sundays and caps at the salary', () => {
  const w = { id: 's1', name: 'Store keeper', compType: 'MONTHLY', monthlySalary: 31000 };
  const days = P.monthDays('2026-03');
  const spec = {}; days.forEach(d => { if (!P.isSunday(d)) spec[d.slice(8)] = 'P'; });
  const l = P.payLine({ worker: w, month: '2026-03', logs: mkLogs('s1', '2026-03', spec) });
  assert.equal(l.sundays, 5);
  assert.equal(l.basic, 31000);
  const spec2 = { ...spec, '10': 'A', '11': 'A' };
  const l2 = P.payLine({ worker: w, month: '2026-03', logs: mkLogs('s1', '2026-03', spec2) });
  assert.equal(l2.basic, 29000);            // 2 absent days × 1000 off
});

test('advance recovery respects earlier runs and user edits', () => {
  const adv = [{ labourId: 'w1', date: '2026-01-05', amount: 3000 }];
  const runs = [{ id: 'r1', month: '2026-02', status: 'approved', lines: [{ labourId: 'w1', advRec: 2000 }] }];
  assert.equal(P.advanceOutstanding({ labourId: 'w1', advances: adv, runs, month: '2026-03' }), 1000);
  const w = { id: 'w1', dayRate: 500 };
  const l = P.payLine({ worker: w, month: '2026-03', logs: mkLogs('w1', '2026-03', { '02': 'P', '03': 'P' }), advances: adv, runs, edits: { advRec: 400 } });
  assert.equal(l.advRec, 400); assert.equal(l.net, 600);
});

test('PT slabs, ESI ceiling and minimum wage warning', () => {
  const hr = { ptOn: true, minWages: { Unskilled: 450 } };
  const w = { id: 'h', trade: 'Helper', dayRate: 400, esi: true };
  const spec = {}; for (let d = 1; d <= 31; d++) spec[String(d).padStart(2, '0')] = 'P';
  const l = P.payLine({ worker: w, month: '2026-03', logs: mkLogs('h', '2026-03', spec), hr });
  assert.equal(l.gross, 12400); assert.equal(l.pt, 200); assert.equal(l.minShort, 50); assert.equal(l.skill, 'Unskilled');
  const rich = P.payLine({ worker: { ...w, dayRate: 900 }, month: '2026-03', logs: mkLogs('h', '2026-03', spec), hr });
  assert.equal(rich.esi, 0);                // 27,900 is above the ESI ceiling
});

test('run build skips muster-posted workers, approval rows and attendance lock', () => {
  const master = [{ id: 'a', name: 'A', dayRate: 500, projectId: 'p1' }, { id: 'b', name: 'B', dayRate: 500, projectId: 'p1' }, { id: 'c', name: 'C', compType: 'PIECE_RATE', projectId: 'p1' }, { id: 'd', name: 'D', dayRate: 500, projectId: 'p2' }];
  const logs = [...mkLogs('a', '2026-03', { '02': 'P' }), ...mkLogs('b', '2026-03', { '02': 'P' }), ...mkLogs('d', '2026-03', { '02': 'P' })];
  const run = { id: 'r9', month: '2026-03', projectId: 'p1', lines: [] };
  const { lines, skipped } = P.buildRun({ run, master, logs, salaries: [{ labourId: 'b', month: '2026-03' }] });
  assert.deepEqual(lines.map(l => l.labourId), ['a']);
  assert.equal(skipped[0].labourId, 'b');
  run.lines = lines; run.status = 'approved';
  const rows = P.salaryRows(run, '2026-04-01');
  assert.equal(rows[0].amount, 500); assert.equal(rows[0].runId, 'r9');
  assert.ok(P.lockedBy([run], 'a', '2026-03-15'));
  assert.equal(P.lockedBy([run], 'a', '2026-04-01'), null);
  assert.equal(P.canReopen(run, []), true);
  assert.equal(P.canReopen(run, [{ runId: 'r9' }]), false);
});

test('leave balance earns EL from days worked', () => {
  const spec = {}; for (let d = 1; d <= 25; d++) spec[String(d).padStart(2, '0')] = 'P';
  const bal = P.leaveBalance({ worker: { id: 'w' }, year: 2026, logs: mkLogs('w', '2026-03', spec), leaves: [{ labourId: 'w', type: 'CL', from: '2026-04-01', to: '2026-04-02', status: 'Approved' }] });
  assert.equal(bal.EL.entitled, 1); assert.equal(bal.CL.taken, 2); assert.equal(bal.CL.left, 5);
});

test('productivity shares quantity between the crew', () => {
  const r = P.productivity({
    from: '2026-03-01', to: '2026-03-31',
    activities: [{ id: 't1', name: 'Brickwork', unit: 'Cum' }],
    master: [{ id: 'a', name: 'A', dayRate: 800 }, { id: 'b', name: 'B', dayRate: 600 }],
    actuals: [{ activityId: 't1', date: '2026-03-02', qty: 10, labour: [{ type: 'Mason', count: 2, workerIds: ['a', 'b'] }] },
              { activityId: 't1', date: '2026-03-03', qty: 6, labour: [{ type: 'Mason', count: 1, workerIds: ['a'] }] }],
  });
  const a = r.workers.find(x => x.labourId === 'a');
  assert.equal(a.manDays, 2); assert.equal(a.output[0].qty, 11); assert.equal(a.output[0].perDay, 5.5);
  assert.equal(r.tasks[0].manDays, 3); assert.equal(r.tasks[0].cost, 2200); assert.equal(r.tasks[0].perManDay, 5.33);
});

test('night shift allowance from the worker shift, and only approved runs lock', () => {
  const w = { id: 'n', dayRate: 800, shiftId: 'N' };
  const l = P.payLine({ worker: w, month: '2026-03', hr: { nightAllowance: 50 }, logs: mkLogs('n', '2026-03', { '02': 'P', '03': { status: 'P', shift: 'Day' }, '04': 'A' }) });
  assert.equal(l.nights, 1); assert.equal(l.nightAllow, 50); assert.equal(l.shift, 'Night');
  const sub = { id: 'r', month: '2026-03', status: 'submitted', lines: [{ labourId: 'n', advRec: 100 }] };
  assert.equal(P.lockedBy([sub], 'n', '2026-03-02'), null);
  assert.equal(P.advanceOutstanding({ labourId: 'n', advances: [{ labourId: 'n', date: '2026-03-01', amount: 300 }], runs: [sub], month: '2026-04' }), 300);
});
