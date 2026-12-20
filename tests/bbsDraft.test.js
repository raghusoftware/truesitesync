import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bbsRowHasData, bbsCalcRow, bbsFromSaved, bbsToSaved, pickBbs, guardSheetsBbs, mergeBbsData, bbsForItem, bbsTotals } from '../js/modules/bbsDraft.js';

test('a bar with only lengths typed (no mark, no dia yet) is kept', () => {
  assert.ok(bbsRowHasData({ nobar: '4', a: '1.2' }));
  assert.ok(!bbsRowHasData({ id: 'x', item: 'g1', mark: '', dia: '' }));
  const saved = bbsToSaved({ id: 'r1', item: 'g1', nobar: '4', no: '3', a: '1.2', b: '0.3' });
  assert.deepEqual([saved.id, saved.item, saved.totalBars, saved.cutLen, saved.totalLen], ['r1', 'g1', 12, 1.5, 18]);
});

test('older saved rows get an id and their noBar / sets names map back', () => {
  const r = bbsFromSaved({ mark: 'B1', dia: 12, noBar: 4, no: 2, a: 1.5, totalLen: 12 });
  assert.match(r.id, /^bbs_/); assert.equal(r.nobar, '4'); assert.equal(r.dia, '12'); assert.equal(r.b, '');
  assert.deepEqual(bbsCalcRow(r), { totalBars: 8, cutLen: 1.5, totalLen: 12 });
});

test('open with the newest copy: draft only when newer than the sheet', () => {
  const sheet = { bbs: [{ id: 's' }], bbsUpdatedAt: 100 };
  assert.equal(pickBbs({ sheet, draft: { rows: [{ id: 'd' }], ts: 200 } }).source, 'draft');
  assert.equal(pickBbs({ sheet, draft: { rows: [{ id: 'd' }], ts: 50 } }).source, 'sheet');
  assert.equal(pickBbs({ sheet: {}, legacy: [{ mark: 'x' }] }).source, 'legacy');
  assert.equal(pickBbs({ sheet: { bbs: [], bbsUpdatedAt: 5 }, legacy: [{ mark: 'x' }] }).rows.length, 0); // deleted on purpose stays deleted
});

test('an older cloud sheet never overwrites newer local BBS', () => {
  const local = [{ id: 'a', bbs: [{ id: 'new' }], bbsUpdatedAt: 300 }, { id: 'b', bbs: [{ id: 'b1' }], bbsUpdatedAt: 10 }];
  const incoming = [{ id: 'a', entries: [1], bbs: [{ id: 'old' }], bbsUpdatedAt: 200 }, { id: 'b', bbs: [{ id: 'b2' }], bbsUpdatedAt: 20 }, { id: 'c' }];
  const g = guardSheetsBbs(incoming, local);
  assert.equal(g.kept, 1);
  assert.deepEqual(g.data.map(s => s.bbs?.[0]?.id), ['new', 'b2', undefined]);
  assert.deepEqual(g.data[0].entries, [1]);   // the rest of the cloud record is adopted
});

test('bbsData: a stale device copy cannot drop another sheet; the sheet record wins', () => {
  const m = mergeBbsData({ s2: [{ id: 'x' }] }, { s1: [{ id: 'keep' }], s2: [{ id: 'old' }] }, [{ id: 's3', bbs: [{ id: 'z' }] }, { id: 's1', bbs: [] }]);
  assert.deepEqual(Object.keys(m).sort(), ['s2', 's3']);
  assert.equal(m.s2[0].id, 'x');
  assert.ok(mergeBbsData({}, { s9: [1] }, []).s9);
});

test('Group View item shows its own rows; the linked steel item also shows sheet-level rows', () => {
  const rows = [{ id: 1, item: 'g1' }, { id: 2, item: 'g2' }, { id: 3, item: '' }];
  assert.deepEqual(bbsForItem(rows, 'g1').map(r => r.id), [1]);
  assert.deepEqual(bbsForItem(rows, 'g2', { linkedRef: '5', itemRef: '5' }).map(r => r.id), [2, 3]);
  const t = bbsTotals([{ dia: '12', nobar: 2, no: 5, a: 3 }], d => ({ 12: 0.888 })[d]);
  assert.deepEqual(t, { bars: 10, len: 30, kg: 26.64 });
});
