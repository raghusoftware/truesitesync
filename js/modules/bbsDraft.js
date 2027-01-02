/**
 * bbsDraft.js — BBS (bar bending schedule) row identity, autosave and sync rules. No DOM, tested.
 *
 * A BBS row: { id, item, mark, dia, nobar, no, a, b, c, d, hook } (+ derived noBar, totalBars,
 * cutLen, totalLen when saved). `id` is stable for the row's life; `item` is the measurement
 * item it belongs to (the entries' itemId — one per Group View card). Rows with no `item` are
 * sheet-level (older sheets): they belong to the sheet's "Link BOQ item".
 *
 * Where BBS lives: on the sheet record itself (sheet.bbs + sheet.bbsUpdatedAt), mirrored into
 * state.bbsData[sheetId] for the exports. The sheet record syncs per record, so another
 * device's copy of a different sheet can never wipe this one's BBS.
 */
const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;
export const BBS_FIELDS = ['mark', 'dia', 'nobar', 'no', 'a', 'b', 'c', 'd', 'hook'];

export const newBbsId = () => 'bbs_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** Anything typed in the row (a bar with only lengths typed so far still counts). */
export function bbsRowHasData(r) {
  return !!r && BBS_FIELDS.some(k => String(r[k] ?? (k === 'nobar' ? r.noBar ?? '' : '')).trim() !== '');
}

/** Derived values, same formulas as the Classic BBS table. */
export function bbsCalcRow(r) {
  const totalBars = Math.round(N(r.nobar ?? r.noBar)) * Math.round(N(r.no));
  const cutLen = N(r.a) + N(r.b) + N(r.c) + N(r.d) + N(r.hook);
  return { totalBars, cutLen: r2(cutLen), totalLen: r2(totalBars * cutLen) };
}

/** Editable row from a saved/legacy row (keeps id; old rows get one). */
export function bbsFromSaved(r) {
  const v = x => (x === undefined || x === null || x === 0 || x === '0') ? '' : String(x);
  return { id: r.id || newBbsId(), item: r.item || '', mark: r.mark || '', dia: v(r.dia), nobar: v(r.nobar ?? r.noBar ?? r.nos), no: v(r.no ?? r.sets),
    a: v(r.a), b: v(r.b), c: v(r.c), d: v(r.d), hook: v(r.hook) };
}

/** Row to store: every row with data, numbers parsed, derived values filled (exports read these). */
export function bbsToSaved(r) {
  const c = bbsCalcRow(r);
  return { id: r.id, item: r.item || '', mark: r.mark || '', dia: r.dia || '', noBar: Math.round(N(r.nobar)), no: Math.round(N(r.no)),
    totalBars: c.totalBars, a: N(r.a), b: N(r.b), c: N(r.c), d: N(r.d), hook: N(r.hook), cutLen: c.cutLen, totalLen: c.totalLen };
}

/**
 * Which BBS to open a sheet with: an unsaved draft on this device if it is newer than the
 * sheet's BBS, else the sheet's own BBS, else the older state.bbsData copy.
 * @returns {{ rows: Array, source: 'draft'|'sheet'|'legacy'|'none' }}
 */
export function pickBbs({ sheet, legacy, draft }) {
  const sheetTs = N(sheet?.bbsUpdatedAt);
  if (draft && Array.isArray(draft.rows) && N(draft.ts) > sheetTs) return { rows: draft.rows, source: 'draft' };
  if (sheet && Array.isArray(sheet.bbs)) return { rows: sheet.bbs, source: 'sheet' };
  if (Array.isArray(legacy) && legacy.length) return { rows: legacy, source: 'legacy' };
  return { rows: [], source: 'none' };
}

/**
 * Incoming `sheets` from the cloud: a sheet whose local BBS is newer keeps the local BBS.
 * @returns {{ data: Array, kept: number }}  kept > 0 → push our copy back
 */
export function guardSheetsBbs(incoming, local) {
  if (!Array.isArray(incoming) || !Array.isArray(local)) return { data: incoming, kept: 0 };
  const byId = {}; local.forEach(s => { if (s && s.id) byId[s.id] = s; });
  let kept = 0;
  const data = incoming.map(s => {
    const mine = s && byId[s.id];
    if (!mine || !Array.isArray(mine.bbs) || N(mine.bbsUpdatedAt) <= N(s.bbsUpdatedAt)) return s;
    kept++;
    return { ...s, bbs: mine.bbs, bbsUpdatedAt: mine.bbsUpdatedAt };
  });
  return { data, kept };
}

/**
 * Incoming `bbsData` (one object for every sheet): never drop a sheet's BBS another device's
 * older copy lacks, and the sheet record's own BBS always wins.
 */
export function mergeBbsData(incoming, local, sheets) {
  const out = { ...(local && typeof local === 'object' ? local : {}), ...(incoming && typeof incoming === 'object' ? incoming : {}) };
  (sheets || []).forEach(s => { if (s && s.id && Array.isArray(s.bbs)) { if (s.bbs.length) out[s.id] = s.bbs; else delete out[s.id]; } });
  return out;
}

/** The rows shown under one Group View item: its own, plus sheet-level rows if it is the linked steel item. */
export function bbsForItem(rows, itemId, { linkedRef = '', itemRef = '' } = {}) {
  return (rows || []).filter(r => r.item ? r.item === itemId : (!!linkedRef && String(linkedRef) === String(itemRef)));
}

/** Totals for a set of rows: bars, length, kg (needs kg/m per dia). */
export function bbsTotals(rows, kgPerM) {
  let bars = 0, len = 0, kg = 0;
  (rows || []).forEach(r => { const c = bbsCalcRow(r); bars += c.totalBars; len += c.totalLen; kg += c.totalLen * (kgPerM(Math.round(N(r.dia))) || 0); });
  return { bars, len: r2(len), kg: r2(kg) };
}
