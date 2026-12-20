import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectPhotos, byDate, qrText, parseQr } from '../js/modules/mediaCalc.js';

test('collects photos from every source of a project', () => {
  const S = {
    sitePhotos: [{ id: 's1', projectId: 'p', date: '2026-01-03', photo: 'data:a', caption: 'Slab' }, { id: 's2', projectId: 'q', photo: 'data:x' }],
    dailyProgress: [{ id: 'd1', projectId: 'p', date: '2026-01-02', measurements: [{ description: 'Plaster', photoPath: 'p/1.jpg' }, { description: 'No pic' }] }],
    incidents: [{ id: 'i1', projectId: 'p', date: '2026-01-01', type: 'Near miss', photos: ['p/2.jpg', 'p/3.jpg'] }],
    checklistRuns: [{ id: 'c1', projectId: 'p', date: '2026-01-04', templateName: 'RCC', answers: [{ text: 'Cover', photo: 'data:c' }, { text: 'x' }] }],
    siteInstructions: [{ id: 'si', projectId: 'p', at: '2026-01-05T10:00:00Z', siNo: 'SI-001', subject: 'Fix', photo: 'data:s' }],
    issues: [{ id: 'n1', projectId: 'p', createdAt: '2026-01-01', title: 'Crack', photo: 'data:n' }, { id: 'n2', projectId: 'p', deleted: true, photo: 'data:z' }],
  };
  const all = collectPhotos(S, 'p');
  assert.equal(all.length, 7);
  assert.equal(all[0].source, 'instruction');
  assert.deepEqual(all.filter(p => p.src === 'path').map(p => p.data).sort(), ['p/1.jpg', 'p/2.jpg', 'p/3.jpg']);
  assert.deepEqual(byDate(all).map(([d, l]) => [d, l.length]), [['2026-01-05', 1], ['2026-01-04', 1], ['2026-01-03', 1], ['2026-01-02', 1], ['2026-01-01', 3]]);
});

test('QR payload round trip', () => {
  assert.equal(qrText('EQ', 'eq_1'), 'TSS:EQ:eq_1');
  assert.deepEqual(parseQr('TSS:EQ:eq_1'), { kind: 'EQ', id: 'eq_1' });
  assert.deepEqual(parseQr('https://truesitesync.com/app.html?tss=TSS%3ALOC%3AL1'), { kind: 'LOC', id: 'L1' });
  assert.equal(parseQr('hello'), null); assert.equal(parseQr('TSS:ZZ:1'), null);
});
