/**
 * docControlCalc.js — pure rules for Document Control (unit-tested).
 *
 *   Register     documents with revisions; one current revision, older ones Superseded.
 *   Distribution who holds which revision → "holds an old revision" alerts.
 *   RFI / TQ     questions with due date, answer, overdue.
 *   Submittals   material approvals, datasheets, method statements, shop drawings, ITPs, samples:
 *                Draft → Submitted → A/B/C/D review; C/D resubmit as the next revision.
 *   Transmittals numbered sets of documents sent to a party, with acknowledgement.
 *   Handover     checklist of handover documents with progress.
 */
const d10 = v => String(v || '').slice(0, 10);

export const DISCIPLINES = ['Architectural', 'Structural', 'Civil', 'Mechanical', 'Electrical', 'Plumbing', 'Process', 'Instrumentation', 'Fire', 'General'];
export const DOC_TYPES = ['Drawing', 'Specification', 'Report', 'Calculation', 'Manual', 'Certificate', 'Schedule', 'Other'];
export const REV_STATUS = ['For Review', 'Approved', 'For Construction', 'As-built', 'Superseded', 'Void'];
export const LIVE = s => s !== 'Superseded' && s !== 'Void';

/** Next revision code: '' → 'A' (or '0' for construction), 'A' → 'B', 'Z' → 'AA', '0' → '1', 'P3' → 'P4', 'C1' → 'C2'. */
export function nextRev(cur, construction = false) {
  const c = String(cur || '').trim().toUpperCase();
  if (!c) return construction ? '0' : 'A';
  const m = c.match(/^(.*?)(\d+)$/);
  if (m) return m[1] + (Number(m[2]) + 1);
  if (/^[A-Z]+$/.test(c)) {
    const a = c.split(''); let i = a.length - 1;
    while (i >= 0) { if (a[i] === 'Z') { a[i] = 'A'; i--; } else { a[i] = String.fromCharCode(a[i].charCodeAt(0) + 1); return a.join(''); } }
    return 'A' + a.join('');
  }
  return c + '1';
}

/** The current revision (last one that is not void). */
export const currentRev = doc => [...(doc?.revisions || [])].reverse().find(r => r.status !== 'Void') || null;

/** Add a revision: older live revisions become Superseded. Returns the new revision. */
export function addRevision(doc, { rev, status = 'For Review', date, file = null, note = '', by = '' }) {
  doc.revisions = doc.revisions || [];
  const r = { rev: String(rev || nextRev(currentRev(doc)?.rev)).toUpperCase(), status, date: d10(date), file, note, by, markups: [] };
  doc.revisions.forEach(x => { if (LIVE(x.status)) x.status = 'Superseded'; });
  doc.revisions.push(r);
  return r;
}

/** People / parties holding an older revision than the current one. */
export function staleHolders(doc) {
  const cur = currentRev(doc)?.rev; if (!cur) return [];
  return (doc.distribution || []).filter(h => h.rev !== cur);
}
/** Documents where this user holds an old revision. */
export const myStale = (docs, userId) => (docs || []).filter(d => !d.deleted && userId && staleHolders(d).some(h => h.userId === userId));

/** Record that a holder now has a revision (one entry per holder). */
export function distribute(doc, holder, rev, at) {
  doc.distribution = doc.distribution || [];
  const key = h => h.userId || `ext:${String(h.name || '').toLowerCase()}`;
  const ex = doc.distribution.find(h => key(h) === key(holder));
  if (ex) Object.assign(ex, { rev, at, ackAt: null }); else doc.distribution.push({ ...holder, rev, at, ackAt: null });
}

export function filterDocs(docs, { q = '', discipline = '', status = '' } = {}) {
  const s = q.trim().toLowerCase();
  return (docs || []).filter(d => !d.deleted)
    .filter(d => !discipline || d.discipline === discipline)
    .filter(d => !status || currentRev(d)?.status === status)
    .filter(d => !s || `${d.docNo} ${d.title}`.toLowerCase().includes(s))
    .sort((a, b) => String(a.docNo).localeCompare(String(b.docNo), undefined, { numeric: true }));
}

// ── Numbering ───────────────────────────────────────────────────────────────
export function nextNumber(list, prefix) {
  const n = (list || []).map(x => String(x.no || '')).filter(x => x.startsWith(prefix)).map(x => Number(x.slice(prefix.length)) || 0);
  return prefix + String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0');
}

// ── RFI / TQ ────────────────────────────────────────────────────────────────
export const RFI_TYPES = { RFI: 'Request for Information', TQ: 'Technical Query' };
export const RFI_STATUS = ['Open', 'Answered', 'Closed'];
export function rfiState(r, today) {
  const open = r.status === 'Open';
  const overdue = open && r.due && d10(r.due) < d10(today);
  const daysOpen = Math.max(0, Math.round((new Date(d10(r.answeredAt || today)) - new Date(d10(r.raisedOn || today))) / 864e5));
  return { open, overdue: !!overdue, daysOpen };
}
export function rfiStats(list, today) {
  const L = (list || []).filter(r => !r.deleted);
  const st = L.map(r => rfiState(r, today));
  const answered = L.filter(r => r.answeredAt);
  const avg = answered.length ? Math.round(answered.reduce((s, r) => s + rfiState(r, today).daysOpen, 0) / answered.length) : 0;
  return { total: L.length, open: st.filter(s => s.open).length, overdue: st.filter(s => s.overdue).length, avgDays: avg };
}

// ── Submittals ──────────────────────────────────────────────────────────────
export const SUB_TYPES = ['Material Approval', 'Technical Datasheet', 'Method Statement', 'Shop Drawing', 'Inspection & Test Plan', 'Sample'];
export const REVIEW_CODES = { A: 'Approved', B: 'Approved with Comments', C: 'Revise & Resubmit', D: 'Rejected' };
export const subStatus = s => s.result ? REVIEW_CODES[s.result] : s.submittedOn ? 'Under Review' : 'Draft';
export const canProceed = s => s.result === 'A' || s.result === 'B';
export const needsResubmit = s => s.result === 'C' || s.result === 'D';
/** Resubmission: a copy with the next revision number, review cleared, linked to the earlier one. */
export function resubmit(s, id, today) {
  return { ...JSON.parse(JSON.stringify(s)), id, rev: (Number(s.rev) || 0) + 1, prevId: s.id, result: '', reviewNote: '', reviewedBy: '', reviewedOn: '', submittedOn: '', createdOn: d10(today) };
}
/** Submittals that block work: submitted or draft, past the required-by date. */
export const lateSubmittals = (list, today) => (list || []).filter(s => !s.deleted && !s.superseded && !canProceed(s) && s.requiredBy && d10(s.requiredBy) < d10(today));

// ── Transmittals ────────────────────────────────────────────────────────────
export const PURPOSES = ['For Information', 'For Review / Approval', 'For Construction', 'As-built', 'For Tender'];

// ── Handover ────────────────────────────────────────────────────────────────
export const HANDOVER_DEFAULTS = [
  ['As-built drawings', 'As-built drawing set (all disciplines)'],
  ['O&M manuals', 'Operation & maintenance manuals'],
  ['Warranties', 'Warranty certificates (waterproofing, equipment, paint)'],
  ['Test certificates', 'Test & commissioning certificates'],
  ['Test certificates', 'Material test reports and cube test register'],
  ['Statutory approvals', 'Occupancy / completion certificate'],
  ['Statutory approvals', 'Fire NOC and lift licence'],
  ['Spares & keys', 'Keys, spares and tools handed over'],
  ['Training', 'Operator training record'],
];
export const HO_STATUS = ['Pending', 'Received', 'Submitted', 'Accepted'];
export function handoverProgress(items) {
  const L = (items || []).filter(i => !i.deleted && i.status !== 'N/A');
  const done = L.filter(i => i.status === 'Submitted' || i.status === 'Accepted').length;
  return { total: L.length, done, pct: L.length ? Math.round(done * 100 / L.length) : 0 };
}
