import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateState, ppeState, ppeOutValue, masterRows, filterMaster, masterSummary, filterOptions } from '../js/modules/labourMasterCalc.js';

const S = {
  projects: [{ id: 'P1', name: 'Nexcel Tower' }, { id: 'P2', name: 'Poicha Villa' }],
  labourContractors: [{ id: 'g1', name: 'Ramesh Gang' }],
  labourMaster: [
    { id: 'l1', name: 'Dharmendrasinh', labourCode: 'LAB-001', trade: 'Carpenter', projectId: 'P1', dayRate: 800, rateStatus: 'Approved', status: 'Active' },
    { id: 'l2', name: 'Arjun', labourCode: 'LAB-002', trade: 'Mason', projectId: 'P2', dayRate: '900', rateStatus: 'Pending', contractorId: 'g1' },
    { id: 'l3', name: 'Bhavesh', trade: 'Mason', projectId: 'P1', dayRate: 700, status: 'Settled', rateStatus: 'Approved' },
    { id: 'l4', name: 'Zed', trade: 'Helper', dayRate: 500 },
    { id: 'l5', name: 'Gone', deleted: true },
  ],
  toolRegister: [{ id: 't1', name: 'Drill', status: 'in_use', holder: { labourId: 'l2' } }, { id: 't2', name: 'Grinder', status: 'available' }],
  labourPPE: [
    { id: 'a', labourId: 'l1', totalValue: 250, returned: false },
    { id: 'b', labourId: 'l1', totalValue: 100, returned: true },
    { id: 'c', labourId: 'l3', totalValue: 300, returned: true },
  ],
};

test('rate and PPE state', () => {
  assert.equal(rateState({ rateStatus: 'Approved' }), 'approved');
  assert.equal(rateState({}), 'pending');
  assert.equal(ppeState(S.labourPPE, 'l1'), 'out');
  assert.equal(ppeState(S.labourPPE, 'l3'), 'returned');
  assert.equal(ppeState(S.labourPPE, 'l2'), 'none');
  assert.equal(ppeOutValue(S.labourPPE, 'l1'), 250);
});

test('masterRows: all sites, pending first, deleted dropped', () => {
  const rows = masterRows(S);
  assert.deepEqual(rows.map(r => r.id), ['l2', 'l4', 'l3', 'l1']);
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.equal(by.l2.site, 'Poicha Villa');
  assert.equal(by.l2.contractor, 'Ramesh Gang');
  assert.equal(by.l2.dayRate, 900);
  assert.equal(by.l4.site, 'No site');
  assert.equal(by.l3.active, false);
  assert.equal(by.l4.active, true);
});

test('filterMaster by site, trade, contractor, rate, PPE, status and text', () => {
  const rows = masterRows(S);
  const ids = (f) => filterMaster(rows, f).map(r => r.id);
  assert.deepEqual(ids({}), ['l2', 'l4', 'l1']);                 // active only by default
  assert.deepEqual(ids({ status: 'left' }), ['l3']);
  assert.deepEqual(ids({ status: 'all', site: 'P1' }), ['l3', 'l1']);
  assert.deepEqual(ids({ trade: 'Mason', status: 'all' }), ['l2', 'l3']);
  assert.deepEqual(ids({ contractor: 'g1' }), ['l2']);
  assert.deepEqual(ids({ contractor: '-' }), ['l4', 'l1']);
  assert.deepEqual(ids({ rate: 'pending' }), ['l2', 'l4']);
  assert.deepEqual(ids({ rate: 'approved' }), ['l1']);
  assert.deepEqual(ids({ ppe: 'none' }), ['l2', 'l4']);
  assert.deepEqual(ids({ ppe: 'out' }), ['l1']);
  assert.deepEqual(ids({ q: 'lab-002' }), ['l2']);
  assert.deepEqual(ids({ tools: 'with' }), ['l2']);
  assert.deepEqual(ids({ tools: 'none' }), ['l4', 'l1']);
  assert.deepEqual(ids({ q: 'ramesh' }), ['l2']);
});

test('masterSummary and filterOptions', () => {
  const rows = masterRows(S);
  assert.deepEqual(masterSummary(filterMaster(rows, {})), { total: 3, pending: 2, approved: 1, ppeOut: 1, noPpe: 2, ppeValue: 250, tools: 1, dayBill: 2200 });
  const o = filterOptions(rows);
  assert.deepEqual(o.sites, [['', 'No site'], ['P1', 'Nexcel Tower'], ['P2', 'Poicha Villa']].filter(([k]) => k));
  assert.deepEqual(o.trades.map(t => t[0]), ['Carpenter', 'Helper', 'Mason']);
  assert.deepEqual(o.contractors, [['g1', 'Ramesh Gang']]);
});
