/**
 * checklistCalc.js — pure rules (unit-tested) for checklists and inspections:
 *   built-in templates (quality by activity, daily safety, ITP-style hold points),
 *   checklist result, inspection numbering and hold-point state of a planning task.
 *
 * Template  { id, name, kind: 'quality'|'safety'|'task', trade, items: [{ id, text, mandatory?, photo? }] }
 * Run       { id, projectId, templateId, kind, date, locationId, activityId, inspectionId,
 *             answers: [{ itemId, text, result: 'ok'|'fail'|'na'|'', note, photo }], status }
 * Inspection{ id, refNo, projectId, activityId, locationId, stage, templateId, status:
 *             'Requested'|'Approved'|'Rejected', runId, wantedOn, requestedBy, decidedBy, note, hold }
 */
const it = (text, o = {}) => ({ id: 'i' + Math.abs([...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36), text, ...o });
const tpl = (id, name, kind, trade, items) => ({ id, name, kind, trade, builtIn: true, items: items.map(x => typeof x === 'string' ? it(x) : it(x[0], x[1])) });
const M = { mandatory: true }, MP = { mandatory: true, photo: true };

export const KINDS = { quality: 'Quality', safety: 'Safety', task: 'Task' };
export const BUILT_IN = [
  tpl('bt_rcc', 'RCC before concreting (pour card)', 'quality', 'Construction', [['Shuttering line, level and plumb checked', M], ['Shuttering joints sealed, props / bracing secure', M], ['Reinforcement as per drawing — bar dia, spacing, laps', MP], ['Cover blocks fixed (size as per drawing)', M], 'Embedded items / sleeves / conduits fixed', 'Shuttering oil applied, area cleaned', ['Concrete grade, slump and cube moulds ready', M], 'Vibrators and standby available']),
  tpl('bt_brick', 'Brick / block masonry', 'quality', 'Construction', [['Line, level and plumb', M], 'Bricks soaked / blocks clean', ['Mortar mix as specified', M], 'Joints fully filled, thickness 10–12 mm', 'Bond pattern and toothing correct', 'Curing arranged']),
  tpl('bt_plaster', 'Plastering', 'quality', 'Construction', ['Surface cleaned and hacked / wetted', ['Mix ratio as specified', M], 'Thickness checked with gauge', ['Line, level and plumb of finished surface', M], 'Corners and edges true', 'Curing arranged']),
  tpl('bt_tile', 'Tiling', 'quality', 'Tile Work', ['Base surface level and cured', ['Tile make / size / shade as approved', MP], 'Adhesive / bed mortar as specified', ['Level and slope checked (wet areas)', M], 'Joints uniform, spacers used', 'No hollow sound on tapping', 'Grouting and cleaning done']),
  tpl('bt_wp', 'Waterproofing', 'quality', 'Construction', ['Surface clean, dry and cracks treated', ['Material as approved (batch / expiry)', MP], 'Coats and coverage as specified', 'Corners / junctions reinforced', ['Pond / flood test done (24 h)', MP], 'Protection layer laid']),
  tpl('bt_paint', 'Painting', 'quality', 'Painting', ['Surface prepared — putty, sanding, primer', ['Paint make / shade as approved', M], 'Number of coats as specified', 'Uniform finish, no patches / drips', 'Area cleaned after work']),
  tpl('bt_weld', 'Steel fabrication / welding', 'quality', 'Fabrication', [['Members as per drawing — size, length', M], ['Welder qualified for the procedure', M], 'Edge preparation and fit-up', ['Weld visual — size, no cracks / porosity', MP], 'Bolts torqued / marked', 'Primer / painting as specified']),
  tpl('bt_safety', 'Daily safety walk', 'safety', '', [['All workers wearing helmet and safety shoes', M], 'Vests / gloves / goggles as needed', ['Edges, openings and shafts barricaded', M], ['Scaffolding tagged and stable', M], 'Harness used for work above 2 m', 'Electrical cables / DBs safe, ELCB working', 'Housekeeping — walkways clear', 'Fire extinguisher and first aid available', 'Toolbox talk held today']),
  tpl('bt_exc', 'Excavation safety', 'safety', '', [['Sides sloped / shored', M], 'Barricade and warning signs', 'Spoil kept 1 m away from edge', 'Safe ladder / access', 'Underground services identified']),
  tpl('bt_height', 'Work at height', 'safety', '', [['Permit issued for the work', M], ['Full-body harness, anchored', M], 'Ladder / scaffold inspected', 'Tools tethered, area below cordoned', 'Weather / wind checked']),
];

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };

/** Built-in + saved templates (saved ones override a built-in with the same id). */
export function allTemplates(saved = []) {
  const own = (saved || []).filter(t => t && !t.deleted);
  const ids = new Set(own.map(t => t.id));
  return [...BUILT_IN.filter(t => !ids.has(t.id)), ...own];
}

/** Next number for a prefix: IR-001, IR-002 … */
export function nextNo(list, prefix = 'IR-', key = 'refNo') {
  const n = Math.max(0, ...(list || []).map(x => N(String(x?.[key] || '').replace(prefix, ''))));
  return prefix + String(n + 1).padStart(3, '0');
}

/**
 * Result of a filled checklist.
 *   missing: mandatory items left blank, needPhoto: failed / photo items without a photo,
 *   status: 'Pass' (nothing failed), 'Fail' (any item failed), 'Incomplete' (mandatory missing).
 */
export function runResult(tpl, answers) {
  const by = new Map((answers || []).map(a => [a.itemId, a]));
  const items = tpl?.items || [];
  const missing = items.filter(i => i.mandatory && !by.get(i.id)?.result);
  const fails = items.filter(i => by.get(i.id)?.result === 'fail');
  const needPhoto = items.filter(i => i.photo && by.get(i.id)?.result === 'ok' && !by.get(i.id)?.photo);
  const done = items.filter(i => by.get(i.id)?.result).length;
  const scored = items.filter(i => ['ok', 'fail'].includes(by.get(i.id)?.result)).length;
  const score = scored ? Math.round((scored - fails.length) / scored * 100) : 0;
  const status = missing.length ? 'Incomplete' : fails.length ? 'Fail' : 'Pass';
  return { status, missing, fails, needPhoto, done, total: items.length, score };
}

/** Hold point of a task: the latest inspection on it and whether work may go on. */
export function holdState(activityId, inspections) {
  const list = (inspections || []).filter(x => x.activityId === activityId && x.hold !== false && !x.deleted).sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  const last = list[0] || null;
  if (!last) return { state: 'none', blocked: false, last: null };
  if (last.status === 'Approved') return { state: 'cleared', blocked: false, last };
  return { state: last.status === 'Rejected' ? 'rejected' : 'waiting', blocked: true, last };
}

/** Safety walks done per day for a project over the last `days` days (oldest first). */
export function safetyDays(runs, { projectId, today, days = 7 }) {
  const out = [];
  const t = new Date(today + 'T12:00:00');
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(t); d.setDate(d.getDate() - i); const iso = d.toISOString().slice(0, 10);
    const r = (runs || []).filter(x => x.projectId === projectId && x.kind === 'safety' && x.date === iso && x.status !== 'Draft');
    out.push({ date: iso, done: r.length > 0, fail: r.some(x => x.status === 'Fail') });
  }
  return out;
}
