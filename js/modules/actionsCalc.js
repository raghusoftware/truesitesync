/**
 * actionsCalc.js — pure rules (unit-tested) for site instructions, meeting minutes and the
 * action tracker that pulls every open action into one list.
 *
 * Instruction { id, siNo, projectId, subject, details, to: [userId], priority, due, status:
 *               'Issued'|'Acknowledged'|'Done'|'Closed', acks: { [userId]: iso }, log: [] }
 * Minutes     { id, mnNo, projectId, title, date, attendees: [name], points: [{ id, text, decision,
 *               owner, due, status: 'Open'|'Done', doneAt }] }
 * Delay items (Delays & Changes) bring their latest decision with an owner / due date.
 */
export const SI_STATUS = ['Issued', 'Acknowledged', 'Done', 'Closed'];
export const PRIORITY = ['Urgent', 'High', 'Normal'];

/** Instruction status after one recipient acknowledges (all recipients → Acknowledged). */
export function acknowledge(si, userId, at = new Date().toISOString()) {
  const acks = { ...(si.acks || {}) };
  if (!acks[userId]) acks[userId] = at;
  const all = (si.to || []).length ? si.to.every(u => acks[u]) : true;
  const status = si.status === 'Issued' && all ? 'Acknowledged' : si.status;
  return { ...si, acks, status };
}

/** Who has not acknowledged yet. */
export const pendingAcks = si => (si.to || []).filter(u => !(si.acks || {})[u]);

/**
 * Every open action across minutes, instructions and delay decisions.
 * @returns [{ key, src: 'minutes'|'si'|'delay', ref, text, owner, ownerIds, due, status, overdue, days, link }]
 */
export function collectActions({ minutes = [], instructions = [], delayItems = [], today, userName = id => id, includeDone = false }) {
  const out = [];
  const od = due => !!due && due < today;
  const late = due => due && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 864e5) : 0;
  (minutes || []).filter(m => !m.deleted).forEach(m => (m.points || []).forEach(p => {
    if (!String(p.owner || '').trim() && !p.due) return;
    const open = p.status !== 'Done';
    if (!open && !includeDone) return;
    out.push({ key: `mn:${m.id}:${p.id}`, src: 'minutes', ref: `${m.mnNo || ''} ${m.title || 'Meeting'}`.trim(), refDate: m.date, text: p.decision || p.text, owner: p.owner || '', due: p.due || '', status: open ? 'Open' : 'Done', overdue: open && od(p.due), days: open ? late(p.due) : 0, link: { minutesId: m.id, pointId: p.id } });
  }));
  (instructions || []).filter(s => !s.deleted).forEach(s => {
    const open = s.status !== 'Closed' && s.status !== 'Done';
    if (!open && !includeDone) return;
    out.push({ key: `si:${s.id}`, src: 'si', ref: s.siNo, refDate: (s.at || '').slice(0, 10), text: s.subject, owner: (s.to || []).map(userName).join(', '), ownerIds: s.to || [], due: s.due || '', status: s.status, overdue: open && od(s.due), days: open ? late(s.due) : 0, link: { siId: s.id } });
  });
  (delayItems || []).filter(it => !it.deleted).forEach(it => {
    const d = (it.decisions || []).slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).pop();
    if (!d || (!d.owner && !d.due)) return;
    const open = (it.status || 'Open') !== 'Closed';
    if (!open && !includeDone) return;
    out.push({ key: `dl:${it.id}`, src: 'delay', ref: it.refNo || '', refDate: d.meetingDate || '', text: `${d.action || 'Decision'}${d.notes ? ' — ' + d.notes : ''} (${it.title || ''})`, owner: d.owner || '', due: d.due || '', status: open ? it.status : 'Closed', overdue: open && od(d.due), days: open ? late(d.due) : 0, link: { delayId: it.id } });
  });
  return out.sort((a, b) => (b.overdue - a.overdue) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
}

/** Is this action mine? Matches by user id (instructions) or by name (minutes / delay owners). */
export function isMine(a, me) {
  if (!me) return false;
  if ((a.ownerIds || []).includes(me.id)) return true;
  const n = String(me.name || '').trim().toLowerCase();
  const first = n.split(' ')[0];
  return !!n && String(a.owner || '').toLowerCase().split(/\s*[,/&]\s*/).map(o => o.trim()).some(o => o === n || o === first);
}
