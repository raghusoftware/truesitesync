import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCal, dayN, isoN, dayInfo, shiftHours, calendarErrors } from '../js/modules/workCalendar.js';

test('plain calendar = calendar days', () => {
  const C = makeCal();
  const s = dayN('2026-12-21');
  assert.equal(isoN(C.add(s, 5)), '2026-12-25');
  assert.equal(C.count(s, dayN('2026-12-25')), 5);
});

test('Sundays off + a holiday', () => {
  const C = makeCal({ weekOff: [0], holidays: [{ date: '2026-12-25', name: 'Christmas' }] });
  // Mon 21 Dec: 5 working days = 21,22,23,24,26 (25 holiday) → Sat 26
  assert.equal(isoN(C.add(dayN('2026-12-21'), 5)), '2026-12-26');
  // 6 working days → skips Sun 27 → Mon 28
  assert.equal(isoN(C.add(dayN('2026-12-21'), 6)), '2026-12-28');
  // start on a Sunday moves to Monday
  assert.equal(isoN(C.next(dayN('2026-12-27'))), '2026-12-28');
  assert.equal(C.count(dayN('2026-12-21'), dayN('2026-12-31')), 9);
  assert.equal(isoN(C.sub(dayN('2026-12-28'), 2)), '2026-12-26');
  assert.deepEqual(dayInfo('2026-12-27', { weekOff: [0] }), { work: false, reason: 'Sun (weekly off)' });
  assert.equal(dayInfo('2026-12-25', { holidays: [{ date: '2026-12-25', name: 'Christmas' }] }).reason, 'Christmas');
});

test('shifts and checks', () => {
  assert.equal(shiftHours([{ start: '08:00', end: '17:00', breakMin: 60 }]), 8);
  assert.equal(shiftHours([{ start: '20:00', end: '04:00', breakMin: 30 }]), 7.5);
  assert.deepEqual(calendarErrors({ weekOff: [0, 1, 2, 3, 4, 5, 6] }), ['At least one day of the week has to be a working day']);
  assert.equal(calendarErrors({ holidays: [{ date: '2026-01-26' }, { date: '2026-01-26' }] }).length, 1);
});
