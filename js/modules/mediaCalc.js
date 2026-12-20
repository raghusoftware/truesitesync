/**
 * mediaCalc.js — pure rules (unit-tested):
 *   collectPhotos  every photo of a project in one list (gallery): own site photos, Daily Report
 *                  work lines, incidents, quality checks, checklists, site instructions, snags.
 *   QR codes       text payload "TSS:<kind>:<id>" for equipment, tools, locations, documents, tasks;
 *                  parse it back when scanned.
 *
 * A photo: { key, src: 'b64'|'path', data, date, caption, source, locationId?, location?, ref? }
 */
const d10 = v => String(v || '').slice(0, 10);

export const SOURCES = { site: 'Site photo', dpr: 'Daily Report', incident: 'Incident', quality: 'Quality check', checklist: 'Checklist', instruction: 'Instruction', snag: 'Snag' };

export function collectPhotos(S, pid) {
  const out = [];
  const add = (key, ref, o) => { if (ref?.path) out.push({ key, src: 'path', data: ref.path, ...o }); else if (ref?.b64) out.push({ key, src: 'b64', data: ref.b64, ...o }); };
  const pic = x => x?.photoPath ? { path: x.photoPath } : x?.photo ? { b64: x.photo } : null;
  const mine = k => (S[k] || []).filter(x => x && x.projectId === pid && !x.deleted);
  mine('sitePhotos').forEach(p => add(`sp:${p.id}`, { b64: p.photo, path: p.photoPath }, { date: d10(p.date || p.at), caption: p.caption || '', source: 'site', locationId: p.locationId || '', ref: p.id, marked: !!p.markupOf }));
  mine('dailyProgress').forEach(d => (d.measurements || []).forEach((m, i) => { const r = pic(m); if (r) add(`dpr:${d.id}:${i}`, r, { date: d10(d.date), caption: m.description || String(m.code || '').replace(/^NB:/, ''), source: 'dpr', location: m.location || '' }); }));
  mine('incidents').forEach(x => { const ps = (x.photos || []).length ? x.photos.map(p => typeof p === 'string' ? { path: p } : p) : [pic(x)].filter(Boolean); ps.forEach((r, i) => add(`inc:${x.id}:${i}`, r, { date: d10(x.date), caption: `${x.type || 'Incident'} — ${x.description || ''}`.trim(), source: 'incident', location: x.location || '' })); });
  mine('qualityChecks').forEach(x => { const r = pic(x); if (r) add(`qc:${x.id}`, r, { date: d10(x.date), caption: x.type || x.title || 'Quality check', source: 'quality', location: x.location || '' }); });
  mine('checklistRuns').forEach(r => (r.answers || []).forEach((a, i) => { if (a.photo) add(`ck:${r.id}:${i}`, { b64: a.photo }, { date: d10(r.date), caption: `${r.templateName}: ${a.text}`, source: 'checklist', locationId: r.locationId || '' }); }));
  mine('siteInstructions').forEach(s => { if (s.photo) add(`si:${s.id}`, { b64: s.photo }, { date: d10(s.at), caption: `${s.siNo} ${s.subject}`, source: 'instruction' }); });
  mine('issues').forEach(x => { const r = pic(x); if (r) add(`sn:${x.id}`, r, { date: d10(x.date || x.createdAt), caption: x.title || x.description || 'Snag', source: 'snag', location: x.location || '' }); });
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/** Group photos by date (newest first). */
export function byDate(list) {
  const m = new Map();
  list.forEach(p => { const k = p.date || 'Undated'; if (!m.has(k)) m.set(k, []); m.get(k).push(p); });
  return [...m.entries()];
}

// ── QR codes ────────────────────────────────────────────────────────────────
export const QR_KINDS = { EQ: 'Machine', TL: 'Tool', LOC: 'Location', DOC: 'Document', TASK: 'Task', MAT: 'Material' };
export const qrText = (kind, id) => `TSS:${kind}:${id}`;
/** Parse scanned text → { kind, id } or null. Accepts the plain form or a URL with ?tss=… */
export function parseQr(text) {
  let t = String(text || '').trim();
  const m = t.match(/[?&]tss=([^&#]+)/); if (m) t = decodeURIComponent(m[1]);
  const p = t.match(/^TSS:([A-Z]+):(.+)$/);
  return p && QR_KINDS[p[1]] ? { kind: p[1], id: p[2] } : null;
}
