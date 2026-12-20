/**
 * delayLogCalc.js — pure rules for the Issue, Change & Delay register and its meetings
 * (delayLog.js). No DOM, no state.
 *
 *   Item     { id, refNo, projectId, type, title, date, impactDays, impactHours, costImpact,
 *              reasonCat, reason, initiator, discussed, discussion:{ with[], date, mode, summary },
 *              remarks, reference, attachNote, status, locationId, activityId,
 *              decisions:[{ meetingId, meetingDate, meetingTitle, action, notes, owner, due, at, by }],
 *              history:[{ at, by, text, meetingId? }] }
 *   Meeting  { id, projectId, title, date, locationId, attendees, itemIds[] }
 */
export const TYPES = ['Delay', 'Change in Work', 'Client Change', 'Site Issue', 'Extra Work'];
export const REASONS = ['Client Request/Hold', 'Drawing/Design Change', 'Approval Pending', 'Material', 'Labour', 'Machinery', 'Subcontractor', 'Weather', 'Rework', 'Other'];
export const INITIATORS = ['Client', 'Consultant', 'Management', 'Site Team', 'Subcontractor', 'External'];
export const DISCUSSED_WITH = ['Client', 'Consultant', 'PM', 'Management', 'Subcontractor', 'Site Engineer', 'Supplier'];
export const MODES = ['Site Meeting', 'Call', 'WhatsApp', 'Email'];
export const STATUSES = ['Open', 'Discussed in Meeting', 'Decision Taken', 'Closed'];
export const ACTIONS = ['Approve Change', 'Extend Date / EOT', 'Raise Variation', 'Re-schedule', 'Hold', 'Escalate', 'Reject', 'Note Only'];

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** Next reference number: IDC-001, IDC-002 … (per project list). */
export function nextRef(items, prefix = 'IDC-') {
  const max = (items || []).reduce((m, x) => Math.max(m, parseInt(String(x.refNo || '').replace(/\D/g, ''), 10) || 0), 0);
  return prefix + String(max + 1).padStart(3, '0');
}
/** "3d 4h" · "3 days" · "—". */
export function impactLabel(it) {
  const d = N(it?.impactDays), h = N(it?.impactHours);
  if (d && h) return `${d}d ${h}h`;
  if (d) return `${d} day${d === 1 ? '' : 's'}`;
  if (h) return `${h}h`;
  return '—';
}
/** Delay in days (hours / hours-per-day added). */
export const impactInDays = (it, hpd = 8) => N(it?.impactDays) + N(it?.impactHours) / (N(hpd) || 8);
export const isOpen = it => (it?.status || 'Open') !== 'Closed';
/** The item's latest management decision, or null. */
export function lastDecision(it) {
  const d = (it?.decisions || []).slice().sort((a, b) => String(a.meetingDate || a.at || '').localeCompare(String(b.meetingDate || b.at || '')) || String(a.at || '').localeCompare(String(b.at || '')));
  return d[d.length - 1] || null;
}

/**
 * Filter for the register / report.
 * @param {{ locationId?, from?, to?, type?, reasonCat?, status?, initiator?, q? }} f
 */
export function filterItems(items, f = {}) {
  const q = String(f.q || '').toLowerCase().trim();
  return (items || []).filter(it =>
    (!f.locationId || it.locationId === f.locationId) &&
    (!f.from || String(it.date) >= f.from) && (!f.to || String(it.date) <= f.to) &&
    (!f.type || it.type === f.type) && (!f.reasonCat || it.reasonCat === f.reasonCat) &&
    (!f.status || (f.status === 'open' ? isOpen(it) : (it.status || 'Open') === f.status)) &&
    (!f.initiator || it.initiator === f.initiator) &&
    (!q || [it.refNo, it.title, it.reason, it.remarks, it.reference].some(s => String(s || '').toLowerCase().includes(q))))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.refNo).localeCompare(String(a.refNo)));
}

/** Totals for a set of items: count, open, delay days, cost, delay days by initiator. */
export function totals(items, hpd = 8) {
  const byInit = {};
  let days = 0, cost = 0, open = 0;
  (items || []).forEach(it => {
    const d = impactInDays(it, hpd); days += d; cost += N(it.costImpact); if (isOpen(it)) open++;
    const k = it.initiator || 'Not set'; byInit[k] = Math.round(((byInit[k] || 0) + d) * 100) / 100;
  });
  return { count: (items || []).length, open, days: Math.round(days * 100) / 100, cost, byInitiator: byInit };
}

/**
 * Link an item to a meeting: it shows on the meeting, gets a history line, and an Open item
 * becomes "Discussed in Meeting". Returns the item (mutated).
 */
export function linkToMeeting(it, mt, by, at = new Date().toISOString()) {
  if (!mt.itemIds) mt.itemIds = [];
  if (!mt.itemIds.includes(it.id)) mt.itemIds.push(it.id);
  if ((it.status || 'Open') === 'Open') it.status = 'Discussed in Meeting';
  const seen = (it.history || []).some(h => h.meetingId === mt.id && h.kind === 'meeting');
  if (!seen) (it.history = it.history || []).push({ at, by, kind: 'meeting', meetingId: mt.id, text: `Taken up in meeting “${mt.title}” on ${mt.date}` });
  return it;
}

/**
 * Record (or update) the management decision from one meeting on an item. One decision per
 * meeting per item; the item's status follows (default Decision Taken) and a history line is added.
 */
export function applyDecision(it, mt, { action, notes, owner, due, status }, by, at = new Date().toISOString()) {
  linkToMeeting(it, mt, by, at);
  const decisions = it.decisions || (it.decisions = []);
  let d = decisions.find(x => x.meetingId === mt.id);
  if (!d) { d = { meetingId: mt.id }; decisions.push(d); }
  Object.assign(d, { meetingDate: mt.date, meetingTitle: mt.title, action: action || '', notes: notes || '', owner: owner || '', due: due || '', at, by });
  it.status = STATUSES.includes(status) ? status : 'Decision Taken';
  (it.history = it.history || []).push({ at, by, kind: 'decision', meetingId: mt.id,
    text: `${mt.date} · ${action || 'Decision'}${notes ? ' — ' + notes : ''}${owner ? ` · Owner: ${owner}` : ''}${due ? ` · Due ${due}` : ''} · ${it.status}` });
  return it;
}
