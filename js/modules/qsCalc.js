/**
 * qsCalc.js — pure rules for Project → Quality & Safety and Business → Compliance.
 *
 * labTests      { id, testNo, projectId, kind, material, sampleDate, sampleRef, grnId, supplier, batch,
 *                 lab, sentOn, dueOn, resultOn, params:[{ name, value, min, max, unit }], certNo, result, remarks }
 * capas         { id, capaNo, projectId, source:{ kind, id, ref }, issue, rootCause, correction, corrective,
 *                 preventive, owner, dueOn, status, verifiedBy, verifiedOn, effective }
 * permits       { id, permitNo, projectId, kind, location, work, from, to, issuer, receiver, workers[],
 *                 precautions:[{ item, done }], gasTest, status, closedAt, extensions[] }
 * toolboxTalks  { id, projectId, date, topic, conductor, attendees:[{ id, name }], minutes, points }
 * ppeInspections{ id, projectId, date, area, rows:[{ workerId, name, items:{ helmet:'Y'|'N'|'NA' … }, action }] }
 * jsas          { id, jsaNo, projectId, activity, steps:[{ step, hazard, l, s, controls, rl, rs }], status, approvedBy }
 * safetyAudits  { id, auditNo, projectId, date, auditor, sections:[{ name, weight, items:[{ q, score(0-2|null) }] }], findings }
 * compliance    { id, kind, name, ref, holder, projectId, assetId, labourId, issuedOn, expiry, remindDays, renewals[] }
 */
const n = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const d10 = v => String(v || '').slice(0, 10);
export function daysBetween(a, b) {
  const A = Date.parse(d10(a) + 'T00:00:00Z'), B = Date.parse(d10(b) + 'T00:00:00Z');
  return Number.isFinite(A) && Number.isFinite(B) ? Math.round((B - A) / 86400000) : null;
}
export function addDays(iso, k) { const t = Date.parse(d10(iso) + 'T00:00:00Z'); return Number.isFinite(t) ? new Date(t + k * 86400000).toISOString().slice(0, 10) : ''; }
export function nextNo(list, field, prefix, pad = 3) {
  const max = list.reduce((m, x) => { const s = String(x[field] || ''); return s.startsWith(prefix) ? Math.max(m, parseInt(s.slice(prefix.length), 10) || 0) : m; }, 0);
  return prefix + String(max + 1).padStart(pad, '0');
}

// ── Lab / material tests ────────────────────────────────────────────────────
/** Built-in test types with their usual parameters and limits (editable per test). */
export const TEST_KINDS = {
  'Concrete slump': { days: 0, params: [{ name: 'Slump', unit: 'mm', min: 75, max: 125 }] },
  'Concrete cube': { days: 28, params: [{ name: '7-day strength', unit: 'N/mm²', min: null, max: null }, { name: '28-day strength', unit: 'N/mm²', min: 25, max: null }] },
  'Cement': { days: 7, params: [{ name: 'Initial setting time', unit: 'min', min: 30, max: null }, { name: 'Final setting time', unit: 'min', min: null, max: 600 }, { name: 'Compressive strength 28d', unit: 'N/mm²', min: 53, max: null }, { name: 'Fineness', unit: 'm²/kg', min: 225, max: null }] },
  'Reinforcement steel': { days: 5, params: [{ name: 'Yield stress (0.2%)', unit: 'N/mm²', min: 500, max: null }, { name: 'UTS / YS ratio', unit: '', min: 1.08, max: null }, { name: 'Elongation', unit: '%', min: 14.5, max: null }, { name: 'Unit weight deviation', unit: '%', min: -7, max: 7 }] },
  'Coarse aggregate': { days: 5, params: [{ name: 'Crushing value', unit: '%', min: null, max: 30 }, { name: 'Impact value', unit: '%', min: null, max: 30 }, { name: 'Flakiness index', unit: '%', min: null, max: 25 }] },
  'Fine aggregate / sand': { days: 3, params: [{ name: 'Silt content', unit: '%', min: null, max: 3 }, { name: 'Fineness modulus', unit: '', min: 2.2, max: 3.2 }] },
  'Bricks / blocks': { days: 7, params: [{ name: 'Compressive strength', unit: 'N/mm²', min: 3.5, max: null }, { name: 'Water absorption', unit: '%', min: null, max: 20 }] },
  'Soil compaction': { days: 2, params: [{ name: 'Field dry density / MDD', unit: '%', min: 95, max: null }] },
  'Water': { days: 3, params: [{ name: 'pH', unit: '', min: 6, max: 8.5 }, { name: 'Chlorides', unit: 'mg/l', min: null, max: 2000 }] },
  'Other': { days: 7, params: [] },
};
/** One parameter passes when within its limits (blank limits are ignored). */
export function paramPass(p) {
  if (p.value === '' || p.value == null || !Number.isFinite(parseFloat(p.value))) return null;
  const x = n(p.value);
  if (p.min != null && p.min !== '' && x < n(p.min)) return false;
  if (p.max != null && p.max !== '' && x > n(p.max)) return false;
  return true;
}
/** Test result from its parameters: Pass / Fail / Pending, and Overdue while the lab is late. */
export function testResult(t, today) {
  const R = (t.params || []).map(paramPass);
  if (R.some(r => r === false)) return 'Fail';
  if (R.length && R.every(r => r === true)) return 'Pass';
  if (t.result === 'Pass' || t.result === 'Fail') return t.result;  // certificate-only tests
  if (today && t.dueOn && t.dueOn < today) return 'Overdue';
  return 'Pending';
}
/** Slump register summary for a project. */
export function slumpStats(tests) {
  const S = tests.filter(t => t.kind === 'Concrete slump').map(t => ({ t, v: n((t.params || [])[0]?.value), ok: paramPass((t.params || [])[0] || {}) })).filter(x => x.ok !== null);
  return { count: S.length, fail: S.filter(x => !x.ok).length, avg: S.length ? Math.round(S.reduce((s, x) => s + x.v, 0) / S.length) : null };
}

// ── CAPA ────────────────────────────────────────────────────────────────────
export const CAPA_STATUS = ['Open', 'Action done', 'Verified', 'Closed', 'Not effective'];
/** Move through the CAPA: Action done needs corrective action; Verified needs a different verifier. */
export function checkCapa(c, to, { by } = {}) {
  if (to === 'Action done' && !String(c.corrective || '').trim()) return 'Write the corrective action taken';
  if (to === 'Verified') {
    if (c.status !== 'Action done') return 'Mark the action done first';
    if (by && c.owner && by === c.owner) return 'Someone other than the action owner must verify';
  }
  if (to === 'Closed' && !['Verified'].includes(c.status)) return 'Verify the action before closing';
  if (to === 'Closed' && !String(c.preventive || '').trim()) return 'Write the preventive action before closing';
  return '';
}
export const capaOverdue = (c, today) => !['Closed', 'Verified'].includes(c.status) && c.dueOn && c.dueOn < today;

// ── Permits to work ─────────────────────────────────────────────────────────
export const PERMIT_KINDS = {
  'Hot work': ['Area cleared of combustibles (11 m)', 'Fire extinguisher at spot', 'Fire watcher posted', 'Gas cylinders with flashback arrestors', 'Welding screens in place'],
  'Work at height': ['Full-body harness, double lanyard', 'Anchor point checked', 'Scaffold tagged green', 'Edge protection / safety net', 'Tools tied off', 'Area below barricaded'],
  'Confined space': ['Gas test done (O₂ 19.5–23.5%, LEL < 10%)', 'Forced ventilation running', 'Attendant posted at entry', 'Rescue plan & tripod ready', 'Entry log maintained'],
  'Excavation': ['Underground services checked', 'Shoring / benching as required', 'Barricade and signs', 'Safe access ladder', 'Spoil kept 1 m away from edge'],
  'Electrical': ['Isolation done and LOTO applied', 'Tested dead', 'Insulated tools and gloves', 'Earthing checked', 'Authorised electrician'],
  'Lifting': ['Lifting plan / load chart checked', 'Crane & tackles certified', 'Ground bearing checked', 'Rigger and signalman assigned', 'Exclusion zone barricaded'],
  'General': ['Toolbox talk done', 'PPE checked', 'Area barricaded'],
};
/** Live state of a permit at a moment. */
export function permitState(p, nowIso) {
  if (p.status === 'Cancelled') return 'cancelled';
  if (p.status === 'Closed') return 'closed';
  if (p.status !== 'Active') return 'draft';
  const to = p.extensions?.length ? p.extensions[p.extensions.length - 1].to : p.to;
  if (nowIso < p.from) return 'scheduled';
  return nowIso > to ? 'expired' : 'active';
}
/** Issue needs every precaution ticked (and a passing gas test for confined space). */
export function checkIssue(p) {
  if (!p.issuer) return 'Who is issuing the permit?';
  if (!p.receiver) return 'Who is receiving the permit?';
  if (!p.from || !p.to || p.to <= p.from) return 'Set a valid time window';
  const hrs = (Date.parse(p.to) - Date.parse(p.from)) / 3600000;
  if (hrs > 12) return 'A permit can be valid for at most 12 hours — extend it if needed';
  const open = (p.precautions || []).filter(x => !x.done);
  if (open.length) return `${open.length} precaution(s) not ticked`;
  if (p.kind === 'Confined space') { const g = p.gasTest || {}; if (!(n(g.o2) >= 19.5 && n(g.o2) <= 23.5) || n(g.lel) >= 10) return 'Gas test not safe (O₂ 19.5–23.5%, LEL under 10%)'; }
  return '';
}
/** Two hot-work / lifting permits in the same location at overlapping times. */
export function permitClashes(permits, p) {
  const end = x => (x.extensions?.length ? x.extensions[x.extensions.length - 1].to : x.to);
  return permits.filter(x => x.id !== p.id && x.status === 'Active' && x.location && p.location && x.location.trim().toLowerCase() === p.location.trim().toLowerCase() && x.from < end(p) && p.from < end(x));
}

// ── PPE inspection ──────────────────────────────────────────────────────────
export const PPE_ITEMS = [['helmet', 'Helmet'], ['safetyShoes', 'Shoes'], ['vest', 'Vest'], ['gloves', 'Gloves'], ['goggles', 'Goggles'], ['harness', 'Harness'], ['earPlugs', 'Ear plugs']];
export function ppeRow(r) {
  const vals = PPE_ITEMS.map(([k]) => r.items?.[k]).filter(v => v === 'Y' || v === 'N');
  const ok = vals.filter(v => v === 'Y').length;
  return { applicable: vals.length, ok, pct: vals.length ? Math.round(ok / vals.length * 100) : 100, missing: PPE_ITEMS.filter(([k]) => r.items?.[k] === 'N').map(([, l]) => l) };
}
export function ppeSummary(insp) {
  const rows = (insp.rows || []).map(r => ({ ...r, ...ppeRow(r) }));
  const non = rows.filter(r => r.missing.length);
  const app = rows.reduce((s, r) => s + r.applicable, 0), ok = rows.reduce((s, r) => s + r.ok, 0);
  return { workers: rows.length, nonCompliant: non.length, pct: app ? Math.round(ok / app * 100) : 100, open: non.filter(r => !r.action).length };
}
/** Flatten inspections into the rows the PPE Compliance report reads (Yes / No / N/A). */
export function ppeReportRows(insp) {
  const map = { Y: 'Yes', N: 'No', NA: 'N/A' };
  return (insp.rows || []).map(r => ({ id: `${insp.id}_${r.workerId || r.name}`, projectId: insp.projectId, date: insp.date, workerName: r.name, area: insp.area || '', ...Object.fromEntries(PPE_ITEMS.map(([k]) => [k, map[r.items?.[k]] || 'N/A'])), remarks: r.action || '', inspectionId: insp.id }));
}

// ── Risk assessment / JSA ───────────────────────────────────────────────────
export const riskScore = (l, s) => n(l) * n(s);
export function riskLevel(score) { return score >= 15 ? 'High' : score >= 8 ? 'Medium' : score > 0 ? 'Low' : '—'; }
/** A JSA can be approved when every step has a hazard, controls, and no residual High risk. */
export function checkJsa(j) {
  const S = j.steps || [];
  if (!S.length) return 'Add the job steps';
  for (const [i, s] of S.entries()) {
    if (!String(s.step || '').trim() || !String(s.hazard || '').trim()) return `Step ${i + 1}: describe the step and hazard`;
    if (!(n(s.l) >= 1 && n(s.l) <= 5 && n(s.s) >= 1 && n(s.s) <= 5)) return `Step ${i + 1}: rate likelihood and severity 1–5`;
    if (!String(s.controls || '').trim()) return `Step ${i + 1}: add control measures`;
    if (riskLevel(riskScore(s.rl || s.l, s.rs || s.s)) === 'High') return `Step ${i + 1}: risk is still High after controls`;
  }
  return '';
}
export function jsaMax(j) { return (j.steps || []).reduce((m, s) => Math.max(m, riskScore(s.l, s.s)), 0); }

// ── Safety audit ────────────────────────────────────────────────────────────
export const AUDIT_TEMPLATE = [
  { name: 'Housekeeping', weight: 10, items: ['Access ways clear', 'Material stacked safely', 'Waste removed daily', 'Lighting adequate'] },
  { name: 'Work at height', weight: 20, items: ['Scaffolds tagged and complete', 'Edge protection in place', 'Harness used and anchored', 'Ladders secured'] },
  { name: 'Electrical', weight: 15, items: ['ELCB / RCCB on DBs', 'No loose or taped joints', 'Cables off the ground / protected', 'DBs closed and labelled'] },
  { name: 'PPE', weight: 15, items: ['Helmets worn', 'Safety shoes worn', 'Vests / high-vis worn', 'Task PPE (goggles, gloves) used'] },
  { name: 'Excavation & lifting', weight: 15, items: ['Excavations barricaded', 'Shoring where needed', 'Lifting gear certified', 'Exclusion zones kept'] },
  { name: 'Fire & emergency', weight: 10, items: ['Extinguishers charged and accessible', 'Emergency numbers displayed', 'First-aid box stocked', 'Assembly point marked'] },
  { name: 'Welfare & documents', weight: 15, items: ['Drinking water and toilets', 'Permits displayed at work', 'Toolbox talk held today', 'Machine operators licensed'] },
];
/** Score 0–2 per item (null = N/A). Section % × weight → audit %. */
export function auditScore(a) {
  let tw = 0, ts = 0;
  const sections = (a.sections || []).map(s => {
    const it = (s.items || []).filter(i => i.score != null && i.score !== '');
    const pct = it.length ? it.reduce((x, i) => x + n(i.score), 0) / (it.length * 2) * 100 : null;
    if (pct != null) { tw += n(s.weight); ts += pct * n(s.weight); }
    return { name: s.name, pct: pct == null ? null : Math.round(pct), weight: n(s.weight), fails: (s.items || []).filter(i => i.score === 0 || i.score === '0').map(i => i.q) };
  });
  const pct = tw ? Math.round(ts / tw) : null;
  return { pct, grade: pct == null ? '—' : pct >= 85 ? 'Good' : pct >= 70 ? 'Fair' : 'Poor', sections, fails: sections.flatMap(s => s.fails.map(q => `${s.name}: ${q}`)) };
}

// ── Compliance register ─────────────────────────────────────────────────────
export const COMPLIANCE_KINDS = ['CLRA labour licence', 'BOCW registration', 'Workmen’s compensation policy', 'Contractor’s all risk policy', 'Third-party insurance', 'Machine fitness certificate', 'Vehicle insurance / PUC', 'Crane / lifting gear test certificate', 'Operator / driver licence', 'Calibration (instrument)', 'Fire extinguisher refill', 'First-aid box check', 'PF / ESI registration', 'Trade licence', 'Other'];
export function complianceState(c, today) {
  if (!c.expiry) return { state: 'none', days: null };
  const d = daysBetween(today, c.expiry), warn = n(c.remindDays) || 30;
  return { state: d < 0 ? 'expired' : d <= warn ? 'soon' : 'ok', days: d };
}
export function complianceList(items, today) {
  const ord = { expired: 0, soon: 1, ok: 2, none: 3 };
  return items.filter(c => !c.deleted).map(c => ({ c, ...complianceState(c, today) })).sort((a, b) => ord[a.state] - ord[b.state] || String(a.c.expiry || '9').localeCompare(String(b.c.expiry || '9')));
}
/** Renew: keep the old period in history, move to the new expiry. */
export function renew(c, { expiry, ref, on, by }) {
  if (!expiry) return 'Enter the new expiry date';
  if (c.expiry && expiry <= c.expiry) return 'New expiry must be after the current one';
  (c.renewals ||= []).push({ from: c.issuedOn || '', to: c.expiry || '', ref: c.ref || '', renewedOn: on, by });
  Object.assign(c, { issuedOn: on, expiry, ref: ref || c.ref });
  delete c.notifiedKey;
  return '';
}
