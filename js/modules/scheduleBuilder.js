/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Location-based Drag-and-Drop Schedule Builder
 * ───────────────────────────────────────────────────────────
 * Create locations (Block A, Basement, Tower-2 …); drag standard construction
 * tasks from a palette onto each location's timeline instead of retyping them.
 * Set per-task duration / start / dependencies, Auto-Schedule sequential dates,
 * duplicate a whole location, highlight repeated tasks, and export a Gantt/table.
 * Each task carries its own materials / labour / equipment (Planning row shape).
 *
 * Vanilla JS + native HTML5 drag-and-drop (same pattern as planning.js board).
 * Data: state.scheduleLocations (project-scoped, synced). Palette = project BOQ
 * items (proj.boqs[].items) + a categorised standard task library.
 * ═══════════════════════════════════════════════════════════
 */
import { state, saveAllData, saveLocalKey } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
// Same versioned URL as js/app.js imports, so this shares that one fresh module
// instance (an unversioned URL can be served stale from the browser cache).
import { seedBaselineFromSchedule, TRADES } from './executionEngine.js?v=1.6.92';
import { renderSitePlan } from './sitePlan.js?v=1.1.8';

/* ── standard task library (used when a project has no BOQ, and always available) ── */
const STD_TASKS = [
  // Substructure
  ['Site Clearance', '🧹', 'Substructure'], ['Excavation', '🚜', 'Substructure'],
  ['Anti-Termite', '🐛', 'Substructure'], ['PCC', '🧱', 'Substructure'],
  ['Footing', '🏗️', 'Substructure'], ['Raft', '🏗️', 'Substructure'],
  ['Plinth Beam', '🧱', 'Substructure'], ['Backfilling', '⛰️', 'Substructure'],
  // Superstructure
  ['Columns', '🏛️', 'Superstructure'], ['RCC Slab', '🏗️', 'Superstructure'],
  ['Beams', '🧱', 'Superstructure'], ['Staircase', '🪜', 'Superstructure'],
  ['Brick Masonry', '🧱', 'Superstructure'], ['Block Work', '🧱', 'Superstructure'],
  ['Lintel', '🧱', 'Superstructure'],
  // Finishing
  ['Plaster', '🎨', 'Finishing'], ['Flooring / Tiling', '⬜', 'Finishing'],
  ['Painting', '🖌️', 'Finishing'], ['Waterproofing', '💧', 'Finishing'],
  ['Doors & Windows', '🚪', 'Finishing'], ['False Ceiling', '☁️', 'Finishing'],
  // MEP
  ['Plumbing', '🚰', 'MEP'], ['Electrical', '⚡', 'MEP'],
  ['HVAC', '🌀', 'MEP'], ['Fire Fighting', '🧯', 'MEP'],
];
const CATEGORIES = ['All', 'Planned', 'BOQ', 'Substructure', 'Superstructure', 'Finishing', 'MEP'];

/* ── module UI state ── */
let _sbLocId = null;      // selected location
let _sbCat = 'All';       // palette category filter
let _sbSearch = '';
let _sbDrag = null;       // { type:'new'|'move', task?, taskId? }
let _sbPalMap = {};       // masterTaskId → palette item (avoids embedding JSON in HTML)
let _sbDirty = false;     // unsaved local edits (synced only on explicit Save)
let _sbPalOpen = true;    // phone: palette tray docked at the bottom is expanded

/** Persist edits LOCALLY only (no cloud push) and flag unsaved changes, so a
 *  mid-edit background sync can't wipe a just-added task. Sync happens on Save. */
function _sbTouch() { saveLocalKey('scheduleLocations'); _sbDirty = true; _updateSaveBtn(); }
function _updateSaveBtn() { const b = document.getElementById('sbSaveBtn'); if (b) { b.classList.toggle('sb-dirty', _sbDirty); b.innerHTML = _sbDirty ? '💾 Save changes •' : '💾 Saved'; } }
window._sbSaveAll = function () {
  saveAllData(); _sbDirty = false; _updateSaveBtn();
  showToast('Schedule saved & synced', 'success');
};

/* ── helpers ── */
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const q = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const uid = p => (p || 'x') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
const pid = () => state.currentProjectId;
const proj = () => (state.projects || []).find(p => p.id === pid());
const locs = () => (state.scheduleLocations || []).filter(l => l.projectId === pid());
const locById = id => (state.scheduleLocations || []).find(l => l.id === id);
function ensure() { if (!Array.isArray(state.scheduleLocations)) state.scheduleLocations = []; }

function iconFor(name) {
  const n = (name || '').toLowerCase();
  const hit = STD_TASKS.find(t => n.includes(t[0].toLowerCase().split(' ')[0]));
  if (hit) return hit[1];
  if (/excavat|earth/.test(n)) return '🚜'; if (/pcc|rcc|concrete|slab|beam|column|raft|footing/.test(n)) return '🏗️';
  if (/brick|block|mason/.test(n)) return '🧱'; if (/plaster|paint|finish/.test(n)) return '🎨';
  if (/tile|floor/.test(n)) return '⬜'; if (/water|proof/.test(n)) return '💧';
  if (/plumb/.test(n)) return '🚰'; if (/electr/.test(n)) return '⚡'; if (/steel|reinforce/.test(n)) return '🔩';
  return '🔧';
}
function catFor(name) {
  const n = (name || '').toLowerCase();
  if (/excavat|pcc|footing|raft|plinth|anti|backfill|clearance|earth/.test(n)) return 'Substructure';
  if (/rcc|column|slab|beam|stair|mason|brick|block|lintel|reinforce|steel/.test(n)) return 'Superstructure';
  if (/plaster|paint|tile|floor|water|proof|door|window|ceiling|finish/.test(n)) return 'Finishing';
  if (/plumb|electr|hvac|fire|mep/.test(n)) return 'MEP';
  return 'BOQ';
}
/** Palette items: BOQ items of the project + the standard library. */
function palette() {
  const out = [];
  const seen = new Set();
  // 1) Planned activities from the Planning module come FIRST — scheduling is
  //    sequencing what was planned. Each carries its planned qty/unit/duration.
  const _pid = proj()?.id;
  (state.execActivities || []).filter(a => a.projectId === _pid && (a.name || a.code)).forEach(a => {
    const name = a.name || a.code;
    const key = (a.code || name).toLowerCase();
    if (seen.has(key)) return; seen.add(key);
    out.push({ masterTaskId: a.id, name, icon: iconFor(name), category: 'Planned', unit: (a.qty && a.qty.unit) || '', qty: num(a.qty && a.qty.plannedQty), duration: num(a.schedule && a.schedule.duration) || 0, planned: true });
  });
  (proj()?.boqs || []).forEach(g => (g.items || []).forEach(it => {
    const name = it.description || it.desc || it.name || it.code || '';
    if (!name) return;
    const key = (it.code || name).toLowerCase();
    if (seen.has(key)) return; seen.add(key);
    out.push({ masterTaskId: it.code || key, name, icon: iconFor(name), category: 'BOQ', unit: it.uom || it.unit || '', qty: num(it.qty) });
  }));
  STD_TASKS.forEach(([name, icon, category]) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return; seen.add(key);
    out.push({ masterTaskId: 'std_' + key.replace(/\W+/g, '_'), name, icon, category });
  });
  return out;
}
/** Count each task name across all locations (for duplicate highlighting). */
function dupCounts() {
  const m = {};
  locs().forEach(l => (l.tasks || []).forEach(t => { const k = (t.name || '').toLowerCase(); m[k] = (m[k] || 0) + 1; }));
  return m;
}

/* ── date utils ── */
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function fmtISO(d) { return new Date(d).toISOString().slice(0, 10); }
function fmtNice(s) { if (!s) return '—'; const d = new Date(s); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }); }

/* ═══════════════════════════════════════════════════════
 *  MAIN RENDER
 * ═══════════════════════════════════════════════════════ */
/** Planning → Scheduling → Execution flow stepper. */
function _psStepper(active) {
  const step = (key, n, label, view) => `<button class="ps-step${active === key ? ' on' : ''}" onclick="window.switchView&&window.switchView('${view}')"><i>${n}</i><span>${label}</span></button>`;
  // The phone top bar already has a back arrow, so .ps-back is desktop-only (css/shell.css).
  return `<div class="ps-top"><button class="ps-back" onclick="window._navBack&&window._navBack()">&larr; Back</button>
    <nav class="ps-steps">${step('plan', 1, 'Planning', 'execEngineView')}${step('sched', 2, 'Scheduling', 'scheduleBuilderView')}${step('exec', 3, 'Execution', 'executionView')}</nav></div>`;
}

/* ═══════════════════════════════════════════════════════════
 *  SIMPLE SCHEDULING — sequence the SAME planned activities on a timeline.
 *  Editing a start/duration writes straight to the activity, so Planning and
 *  Scheduling always agree (no separate task lists to reconcile).
 * ═══════════════════════════════════════════════════════════ */
function _sbActs() { return (state.execActivities || []).filter(a => a.projectId === pid()); }
function _sbFinish(a) { const s = (a.schedule && a.schedule.plannedStart) || ''; if (!s) return ''; return fmtISO(addDays(s, Math.max(0, num(a.schedule && a.schedule.duration)))); }

/** Scheduling has two tabs: the location-wise drag-and-drop board (default)
 *  and the activity timeline of Planning activities. */
// 'siteplan' = the location-based Pending / Plan flow (sitePlan.js); the two earlier planners
// stay reachable for projects that already used them.
let _sbMode = 'siteplan';   // 'siteplan' | 'locations' | 'timeline'
window._sbSetMode = function (m) { _sbMode = m; renderScheduleBuilder(); };
function _modeTabs() {
  const tab = (key, label) => `<button onclick="window._sbSetMode('${key}')" style="padding:7px 14px;border-radius:9px;font-size:12px;font-weight:800;cursor:pointer;border:1px solid ${_sbMode === key ? '#0ea5e9' : '#e2e8f0'};background:${_sbMode === key ? '#0ea5e9' : '#fff'};color:${_sbMode === key ? '#fff' : '#475569'};">${label}</button>`;
  return `<div class="sb-modes" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;">${tab('siteplan', '← Scheduling')}${tab('locations', '📍 Location Planner')}${tab('timeline', '📅 Activity Timeline')}</div>`;
}

export function renderScheduleBuilder() {
  ensure();
  const host = document.getElementById('scheduleBuilderContent');
  if (!host) return;
  const p = proj();
  if (!p) { host.innerHTML = `<div class="sb-empty"><div style="font-size:34px">🗓️</div><p class="font-bold text-slate-700">Select a project first</p></div>`; return; }
  if (_sbMode === 'siteplan') return renderSitePlan(host);
  if (_sbMode === 'locations') return _renderLocations(host, p);
  const list = _sbActs();
  const projStart = p.startDate || '';
  const idate = 'padding:6px 8px;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;';
  let minD = null, maxD = null;
  list.forEach(a => { const s = a.schedule && a.schedule.plannedStart; if (!s) return; const sd = new Date(s), ed = addDays(s, Math.max(0, num(a.schedule.duration))); if (!minD || sd < minD) minD = sd; if (!maxD || ed > maxD) maxD = ed; });
  const totalDays = (minD && maxD) ? Math.max(1, Math.round((maxD - minD) / 86400000)) : 1;
  const rows = list.map((a, i) => {
    const s = (a.schedule && a.schedule.plannedStart) || '';
    const d = num(a.schedule && a.schedule.duration);
    return `<tr style="border-top:1px solid #f1f5f9;">
      <td style="padding:7px 10px;color:#94a3b8;">${i + 1}</td>
      <td style="padding:7px 10px;font-weight:700;color:#0f172a;">${esc(a.name || 'Untitled')}</td>
      <td style="padding:7px 10px;"><input type="date" value="${esc(s)}" onchange="window._sbSetStart('${a.id}',this.value)" style="${idate}"></td>
      <td style="padding:7px 10px;"><input type="number" min="1" value="${d || ''}" onchange="window._sbSetDur('${a.id}',this.value)" style="${idate}width:64px;" placeholder="days"></td>
      <td style="padding:7px 10px;color:#64748b;white-space:nowrap;">${s ? fmtNice(_sbFinish(a)) : '—'}</td>
    </tr>`;
  }).join('');
  // Phone layout: one card per activity with its own start/days inputs and a
  // position bar on the shared project range (replaces the table + Gantt).
  const cards = list.map((a, i) => {
    const s = (a.schedule && a.schedule.plannedStart) || '';
    const d = num(a.schedule && a.schedule.duration);
    let bar = '';
    if (s && minD) {
      const off = Math.round((new Date(s) - minD) / 86400000);
      bar = `<div class="sb-tl-track"><i style="left:${off / totalDays * 100}%;width:${Math.max(3, Math.max(1, d) / totalDays * 100)}%"></i></div>`;
    }
    return `<article class="ps-act sb-tl">
      <div class="ps-act-top"><span class="ps-num">${i + 1}</span><div class="ps-act-nm"><b>${esc(a.name || 'Untitled')}</b><small>${s ? `${fmtNice(s)} → ${fmtNice(_sbFinish(a))}` : 'Not scheduled yet'}</small></div></div>
      <div class="sb-tl-in">
        <label>Start<input type="date" value="${esc(s)}" onchange="window._sbSetStart('${a.id}',this.value)"></label>
        <label>Days<input type="number" inputmode="numeric" min="1" value="${d || ''}" placeholder="—" onchange="window._sbSetDur('${a.id}',this.value)"></label>
      </div>${bar}</article>`;
  }).join('');
  const gantt = list.filter(a => a.schedule && a.schedule.plannedStart).map(a => {
    const s = new Date(a.schedule.plannedStart), d = Math.max(1, num(a.schedule.duration) || 1);
    const off = minD ? Math.round((s - minD) / 86400000) : 0;
    const left = totalDays ? (off / totalDays * 100) : 0;
    const width = totalDays ? (d / totalDays * 100) : 100;
    return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
      <div style="width:150px;flex-shrink:0;font-size:11px;font-weight:600;color:#334155;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.name || '')}</div>
      <div style="flex:1;position:relative;height:18px;background:#f1f5f9;border-radius:6px;">
        <div title="${fmtNice(a.schedule.plannedStart)} → ${fmtNice(_sbFinish(a))} (${d}d)" style="position:absolute;left:${left}%;width:${Math.max(2, width)}%;top:0;bottom:0;background:#7c3aed;border-radius:6px;"></div>
      </div></div>`;
  }).join('');
  host.innerHTML = `
    <div class="sb-wrap">
      ${_psStepper('sched')}
      ${_modeTabs()}
      <div class="ps-head">
        <div><h2 class="text-2xl font-extrabold text-slate-800">Scheduling</h2>
        <p class="text-xs text-slate-400 mt-0.5">${esc(p.name || '')} · set each activity's start &amp; duration (or Auto-Schedule) — dates sync straight to Planning.</p></div>
        <div class="ps-acts sb-tl-ctrls">
          ${list.length ? `<label class="sb-tl-start">Project start <input type="date" value="${esc(projStart)}" onchange="window._sbSetProjStart(this.value)" style="${idate}"></label>` : ''}
          ${list.length ? `<button class="sb-btn-ok" onclick="window._sbAutoScheduleAll()" title="Sequence all activities from the project start using their durations">⚡ Auto-Schedule</button>` : ''}
          ${list.length ? `<button class="sb-btn-ghost" onclick="window._sbGanttPDF()">⬇ Gantt PDF</button>` : ''}
        </div>
      </div>
      ${!list.length
        ? `<div class="sb-empty"><div style="font-size:34px">📋</div><p class="font-bold text-slate-700">No activities to schedule yet</p><p class="text-xs text-slate-400 mt-1">Add your work activities in <b>Planning</b> first — they appear here to sequence on a timeline.</p><button class="sb-btn-primary mt-3" onclick="window.switchView&&window.switchView('execEngineView')">Go to Planning →</button></div>`
        : `${minD ? `<div class="sb-tl-range ps-phone">📅 ${fmtNice(fmtISO(minD))} → ${fmtNice(fmtISO(maxD))} · ${totalDays} days</div>` : ''}
          <div class="ps-cards ps-phone">${cards}</div>
          <div class="ps-desk" style="display:flex;flex-direction:column;gap:16px;">
            <div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;"><div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;min-width:520px;">
              <thead><tr style="background:#f8fafc;color:#64748b;text-transform:uppercase;font-size:10px;"><th style="padding:7px 10px;text-align:left;">#</th><th style="padding:7px 10px;text-align:left;">Activity</th><th style="padding:7px 10px;text-align:left;">Start</th><th style="padding:7px 10px;text-align:left;">Days</th><th style="padding:7px 10px;text-align:left;">Finish</th></tr></thead>
              <tbody>${rows}</tbody></table></div></div>
            <div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px;">
              <div style="font-size:12px;font-weight:800;color:#0f172a;margin-bottom:10px;">Timeline${minD ? ` · ${fmtNice(fmtISO(minD))} → ${fmtNice(fmtISO(maxD))}` : ''}</div>
              ${gantt || '<p style="font-size:12px;color:#94a3b8;">Set start dates (or Auto-Schedule) to see the timeline.</p>'}
            </div>
          </div>`}
    </div>`;
}
window.renderScheduleBuilder = renderScheduleBuilder;

window._sbSetStart = function (id, val) {
  const a = (state.execActivities || []).find(x => x.id === id); if (!a) return;
  a.schedule = a.schedule || {}; a.schedule.plannedStart = val;
  a.schedule.plannedFinish = val ? fmtISO(addDays(val, Math.max(0, num(a.schedule.duration)))) : '';
  saveAllData(); renderScheduleBuilder();
};
window._sbSetDur = function (id, val) {
  const a = (state.execActivities || []).find(x => x.id === id); if (!a) return;
  a.schedule = a.schedule || {}; a.schedule.duration = num(val);
  if (a.schedule.plannedStart) a.schedule.plannedFinish = fmtISO(addDays(a.schedule.plannedStart, Math.max(0, num(val))));
  saveAllData(); renderScheduleBuilder();
};
window._sbSetProjStart = function (val) { const p = proj(); if (p) { p.startDate = val; saveAllData(); } };
window._sbAutoScheduleAll = function () {
  const list = _sbActs(); if (!list.length) { showToast('Add activities in Planning first', 'info'); return; }
  const p = proj(); const start0 = (p && p.startDate) ? new Date(p.startDate) : new Date();
  const ordered = list.slice().sort((a, b) => {
    const sa = (a.schedule && a.schedule.plannedStart) || '9999-12-31', sb = (b.schedule && b.schedule.plannedStart) || '9999-12-31';
    return sa.localeCompare(sb) || (a.createdAt || '').localeCompare(b.createdAt || '');
  });
  let prevEnd = new Date(start0);
  ordered.forEach((a, i) => {
    a.schedule = a.schedule || {};
    const d = Math.max(1, num(a.schedule.duration) || 1);
    const s = i === 0 ? new Date(start0) : new Date(prevEnd);
    a.schedule.plannedStart = fmtISO(s); a.schedule.duration = d;
    const e = addDays(s, d); a.schedule.plannedFinish = fmtISO(e); prevEnd = e;
  });
  saveAllData(); renderScheduleBuilder();
  showToast(`Auto-scheduled ${ordered.length} activit${ordered.length === 1 ? 'y' : 'ies'}`, 'success');
};
window._sbGanttPDF = function () {
  const ns = window.jspdf; if (!ns) { showToast('PDF engine not ready', 'error'); return; }
  const list = _sbActs().filter(a => a.schedule && a.schedule.plannedStart);
  if (!list.length) { showToast('Nothing scheduled yet', 'warning'); return; }
  const doc = new ns.jsPDF('landscape');
  const pw = doc.internal.pageSize.getWidth();
  let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont('helvetica', 'bold'); doc.setTextColor(20);
  doc.text('PROJECT SCHEDULE', pw / 2, y + 5, { align: 'center' });
  doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(90);
  doc.text(proj()?.name || '', pw / 2, y + 10, { align: 'center' });
  const body = list.map((a, i) => [i + 1, a.name || '', fmtNice(a.schedule.plannedStart), num(a.schedule.duration) || 1, fmtNice(_sbFinish(a))]);
  doc.autoTable({ startY: y + 14, head: [['#', 'Activity', 'Start', 'Days', 'Finish']], body, theme: 'grid', headStyles: { fillColor: [124, 58, 237], textColor: 255, fontSize: 9 }, styles: { fontSize: 8.5, cellPadding: 2.5 }, columnStyles: { 0: { cellWidth: 10 }, 3: { halign: 'center' } }, margin: { left: 12, right: 12 } });
  mobileSavePDF(doc, `Schedule-${(proj()?.name || 'project').replace(/[^a-z0-9]+/gi, '-')}.pdf`);
};

/* ═══════════════════════════════════════════════════════════
 *  LOCATION PLANNER — add a location (Block A, Basement …), drag BOQ items
 *  (Excavation, PCC, RCC …) onto it, then fill only the materials, labour and
 *  equipment each item needs. "Send to Baseline" turns it into Planning
 *  activities with those resources already filled in.
 * ═══════════════════════════════════════════════════════════ */
function _renderLocations(host, p) {
  const list = locs();
  if (!list.find(l => l.id === _sbLocId)) _sbLocId = list.length ? list[0].id : null;
  const loc = locById(_sbLocId);
  host.innerHTML = `
    <div class="sb-wrap">
      ${_psStepper('sched')}
      ${_modeTabs()}
      <div class="sb-head">
        <div><h2 class="text-2xl font-extrabold text-slate-800">Location Planner</h2>
        <p class="text-xs text-slate-400 mt-0.5">${esc(p.name || '')} · add a location, drag BOQ items onto it (or tap to add), then fill the materials, labour &amp; equipment each one needs.</p></div>
        <div class="ps-acts">
          <button class="sb-btn-primary" onclick="window._sbAddLocation()">+ Add Location</button>
          ${list.length ? `<button class="sb-btn-ghost" onclick="window._sbExportPDF()">⬇ PDF</button>` : ''}
          <button id="sbSaveBtn" class="sb-btn-save ${_sbDirty ? 'sb-dirty' : ''}" onclick="window._sbSaveAll()">${_sbDirty ? '💾 Save changes •' : '💾 Saved'}</button>
        </div>
      </div>
      ${!list.length
        ? `<div class="sb-empty" style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;"><div style="font-size:34px">📍</div><p class="font-bold text-slate-700">No locations yet</p><p class="text-xs text-slate-400 mt-1">Start with a location such as "Block A – Foundation" or "Basement", then drag Excavation, PCC, RCC and other BOQ items onto it.</p><button class="sb-btn-primary mt-3" onclick="window._sbAddLocation()">+ Add your first location</button></div>`
        : `<div class="sb-body sb-has-dock">
            <div class="sb-palette${_sbPalOpen ? '' : ' sb-pal-shut'}">${_paletteHtml()}</div>
            <div class="sb-main">
              <div class="sb-loctabs">${list.map(_locTab).join('')}</div>
              ${_dropZone(loc)}
            </div>
          </div>`}
    </div>`;
}

/* ── per-task resources: materials / labour / equipment ──
 * Rows use the same shape as Planning activities (executionEngine.js) so
 * "Send to Baseline" can copy them straight across. */
const _sbOpen = new Set();   // task ids whose resource panel is expanded
function _matNames() {
  const out = new Map();
  (state.rawMaterials || []).forEach(m => m.name && out.set(m.name.toLowerCase(), { name: m.name, unit: m.unit || '', rate: num(m.rate) || num(m.lastRate) }));
  (state.itemsMaster || []).forEach(m => m.name && !out.has(m.name.toLowerCase()) && out.set(m.name.toLowerCase(), { name: m.name, unit: m.unit || '', rate: num(m.rate) || num(m.purchaseRate) }));
  return [...out.values()];
}
function _resCounts(t) {
  return { m: (t.material || []).length, l: (t.labour || []).reduce((s, r) => s + (num(r.workers) || 0), 0), lr: (t.labour || []).length, e: (t.equipment || []).length };
}
function _resPanel(loc, t) {
  const L = q(loc.id), T = q(t.id);
  const inp = 'class="sb-in" style="width:100%;text-align:left;"';
  const numIn = (kind, i, field, v) => `<input type="number" min="0" class="sb-in" style="width:100%" value="${esc(v)}" oninput="window._sbResSet('${L}','${T}','${kind}',${i},'${field}',this.value)">`;
  const del = (kind, i) => `<button class="sb-task-del" style="width:22px;height:22px;font-size:10px;" onclick="window._sbResDel('${L}','${T}','${kind}',${i})" title="Remove">✕</button>`;
  const head = (cols) => `<div class="sb-res-row sb-res-head">${cols.map(c => `<span>${c}</span>`).join('')}</div>`;
  const mats = (t.material || []).map((r, i) => `<div class="sb-res-row">
      <input ${inp} list="sbMatList" placeholder="e.g. Cement" value="${esc(r.name)}" oninput="window._sbResSet('${L}','${T}','material',${i},'name',this.value)" onchange="window._sbMatPick('${L}','${T}',${i},this.value)">
      ${numIn('material', i, 'qty', r.qty)}
      <input class="sb-in" style="width:100%" placeholder="unit" value="${esc(r.unit)}" oninput="window._sbResSet('${L}','${T}','material',${i},'unit',this.value)">
      ${del('material', i)}</div>`).join('');
  const labs = (t.labour || []).map((r, i) => `<div class="sb-res-row">
      <input ${inp} list="sbTradeList" placeholder="e.g. Mason" value="${esc(r.type)}" oninput="window._sbResSet('${L}','${T}','labour',${i},'type',this.value)">
      ${numIn('labour', i, 'workers', r.workers)}
      ${numIn('labour', i, 'hours', r.hours)}
      ${del('labour', i)}</div>`).join('');
  const eqs = (t.equipment || []).map((r, i) => `<div class="sb-res-row">
      <input ${inp} list="sbEqList" placeholder="e.g. JCB" value="${esc(r.name)}" oninput="window._sbResSet('${L}','${T}','equipment',${i},'name',this.value)">
      ${numIn('equipment', i, 'qty', r.qty)}
      ${numIn('equipment', i, 'workingHours', r.workingHours)}
      ${del('equipment', i)}</div>`).join('');
  const block = (icon, title, kind, hdr, rows, addLabel) => `
    <div class="sb-res-block">
      <div class="sb-res-title">${icon} ${title}</div>
      ${rows ? head(hdr) + rows : ''}
      <button class="sb-res-add" onclick="window._sbResAdd('${L}','${T}','${kind}')">+ ${addLabel}</button>
    </div>`;
  return `<div class="sb-res">
    ${block('📦', 'Materials', 'material', ['Material', 'Qty', 'Unit', ''], mats, 'Material')}
    ${block('👷', 'Labour', 'labour', ['Trade', 'Workers', 'Hrs/day', ''], labs, 'Labour')}
    ${block('🚜', 'Equipment', 'equipment', ['Equipment', 'Nos', 'Hours', ''], eqs, 'Equipment')}
  </div>`;
}
function _resLists() {
  return `<datalist id="sbMatList">${_matNames().map(m => `<option value="${esc(m.name)}">`).join('')}</datalist>
    <datalist id="sbTradeList">${TRADES.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <datalist id="sbEqList">${(state.equipmentList || []).map(e => `<option value="${esc(e.name)}">`).join('')}</datalist>`;
}
function _sbTask(locId, taskId) { const l = locById(locId); return l && (l.tasks || []).find(x => x.id === taskId); }
window._sbToggleRes = function (taskId) { _sbOpen.has(taskId) ? _sbOpen.delete(taskId) : _sbOpen.add(taskId); renderScheduleBuilder(); };
window._sbResAdd = function (locId, taskId, kind) {
  const t = _sbTask(locId, taskId); if (!t) return;
  const blank = {
    material: { id: uid('m'), name: '', qty: '', unit: '', consumptionRate: '', wastagePct: 0, deliveryDate: '', rate: 0, cost: 0 },
    labour: { id: uid('l'), type: '', workers: 1, hours: 8, otHours: 0, productivity: '', cost: 0 },
    equipment: { id: uid('e'), name: '', qty: 1, workingHours: '', idleHours: '', fuel: '', cost: 0 },
  }[kind];
  if (!blank) return;
  (t[kind] = t[kind] || []).push(blank);
  _sbOpen.add(taskId); _sbTouch(); renderScheduleBuilder();
};
window._sbResSet = function (locId, taskId, kind, i, field, val) {
  const t = _sbTask(locId, taskId); const r = t && (t[kind] || [])[i]; if (!r) return;
  r[field] = ['qty', 'workers', 'hours', 'workingHours'].includes(field) ? (val === '' ? '' : num(val)) : val;
  _sbTouch();   // no re-render — keeps the cursor in the box being typed
};
window._sbMatPick = function (locId, taskId, i, val) {
  const t = _sbTask(locId, taskId); const r = t && (t.material || [])[i]; if (!r) return;
  const m = _matNames().find(x => x.name.toLowerCase() === String(val).trim().toLowerCase());
  if (m) { if (!r.unit) r.unit = m.unit; if (!num(r.rate)) r.rate = m.rate || 0; _sbTouch(); renderScheduleBuilder(); }
};
window._sbResDel = function (locId, taskId, kind, i) {
  const t = _sbTask(locId, taskId); if (!t || !t[kind]) return;
  t[kind].splice(i, 1); _sbTouch(); renderScheduleBuilder();
};
/** Tap a palette item to add it to the selected location (touch screens can't drag). */
window._sbTapAdd = function (mtid) {
  const t = _sbPalMap[mtid]; const loc = locById(_sbLocId);
  if (!t) return;
  if (!loc) return showToast('Add a location first', 'info');
  loc.tasks = loc.tasks || [];
  loc.tasks.push(_newTask(t)); _reorder(loc); _sbTouch(); renderScheduleBuilder();
  showToast(`${t.name} added to ${loc.name}`, 'success');
};

/* ── palette ── */
function _paletteHtml() {
  const items = palette().filter(t =>
    (_sbCat === 'All' || t.category === _sbCat) &&
    (!_sbSearch || t.name.toLowerCase().includes(_sbSearch.toLowerCase())));
  // Cache items by id and pass only the id via a data attribute — never embed JSON
  // in an HTML attribute (its double-quotes would break the attribute).
  _sbPalMap = {};
  items.forEach(t => { _sbPalMap[t.masterTaskId] = t; });
  const plannedCount = palette().filter(t => t.planned).length;
  return `
    <div class="sb-pal-head" onclick="window._sbPalToggle()"><span>Task Palette <em>${items.length}</em></span>
      <small class="sb-pal-hint">Hold &amp; drag up, or tap to add</small><b class="sb-pal-tog" aria-hidden="true">▾</b></div>
    <p class="sb-mini sb-pal-note" style="padding:0 2px 8px;color:#94a3b8;">${plannedCount ? `${plannedCount} planned activit${plannedCount === 1 ? 'y' : 'ies'} from Planning — drag onto a location.` : 'Drag BOQ items (or the standard tasks below) onto a location — or tap one to add it.'}</p>
    <div class="sb-pal-body">
    <input class="sb-search" type="search" placeholder="Search tasks…" value="${esc(_sbSearch)}" oninput="window._sbSearchInput(this.value)">
    <div class="sb-cats">${CATEGORIES.map(c => `<button class="sb-cat ${_sbCat === c ? 'active' : ''}" onclick="window._sbCatSet('${c}')">${c}</button>`).join('')}</div>
    <div class="sb-pal-list">
      ${items.length ? items.map(t => `
        <div class="sb-chip" draggable="true" data-mtid="${esc(t.masterTaskId)}" ondragstart="window._sbPalDragStart(event, this.getAttribute('data-mtid'))" onclick="window._sbTapAdd(this.getAttribute('data-mtid'))" title="Drag onto a location, or tap to add" ${t.planned ? 'style="border-left:3px solid #7c3aed;"' : t.category === 'BOQ' ? 'style="border-left:3px solid #0ea5e9;"' : ''}>
          <span class="sb-chip-ic">${t.icon}</span><span class="sb-chip-nm">${esc(t.name)}${t.planned ? ` <span style="font-size:9px;color:#7c3aed;font-weight:700;">•${t.duration || '?'}d</span>` : ''}${!t.planned && t.qty ? ` <span style="font-size:9px;color:#0ea5e9;font-weight:700;">${t.qty} ${esc(t.unit)}</span>` : ''}</span>
        </div>`).join('')
      : `<p class="sb-mini" style="padding:12px">No tasks in this category.</p>`}
    </div></div>`;
}
window._sbCatSet = function (c) { _sbCat = c; _rerenderPalette(); };
window._sbSearchInput = function (v) {
  _sbSearch = v;
  // Re-render only the chips so the search box keeps focus (and the phone keyboard stays up).
  const tmp = document.createElement('div'); tmp.innerHTML = _paletteHtml();
  const cur = document.querySelector('.sb-palette .sb-pal-list'), next = tmp.querySelector('.sb-pal-list');
  if (cur && next) cur.replaceWith(next);
  const ct = document.querySelector('.sb-palette .sb-pal-head em'), nct = tmp.querySelector('.sb-pal-head em');
  if (ct && nct) ct.textContent = nct.textContent;
};
window._sbPalToggle = function () {
  // Only the phone layout docks the palette as a collapsible tray.
  if (!window.matchMedia('(max-width: 768px)').matches) return;
  _sbPalOpen = !_sbPalOpen;
  document.querySelector('.sb-palette')?.classList.toggle('sb-pal-shut', !_sbPalOpen);
};
function _rerenderPalette() { const a = document.querySelector('.sb-palette'); if (a) a.innerHTML = _paletteHtml(); }

/* ── location tabs + manager ── */
function _locTab(l) {
  const active = l.id === _sbLocId;
  return `<div class="sb-loctab ${active ? 'active' : ''}" onclick="window._sbSelectLoc('${l.id}')">
    <span class="sb-loctab-nm">${esc(l.name)}</span><span class="sb-loctab-ct">${(l.tasks || []).length}</span>
    ${active ? `<span class="sb-loctab-actions">
      <button onclick="event.stopPropagation();window._sbRenameLocation('${l.id}')" title="Rename">✏️</button>
      <button onclick="event.stopPropagation();window._sbDuplicateLocation('${l.id}')" title="Duplicate location">⧉</button>
      <button onclick="event.stopPropagation();window._sbDeleteLocation('${l.id}')" title="Delete">🗑️</button>
    </span>` : ''}
  </div>`;
}
window._sbSelectLoc = function (id) { _sbLocId = id; renderScheduleBuilder(); };
window._sbAddLocation = function () {
  const name = prompt('Location name (e.g. "Building A – Ground Floor"):', '');
  if (name == null) return;
  const nm = name.trim(); if (!nm) return;
  ensure();
  const l = { id: uid('loc'), projectId: pid(), name: nm, startDate: '', tasks: [], createdAt: new Date().toISOString() };
  state.scheduleLocations.push(l); _sbLocId = l.id; _sbTouch(); renderScheduleBuilder();
};
window._sbRenameLocation = function (id) {
  const l = locById(id); if (!l) return;
  const nm = prompt('Rename location:', l.name); if (nm == null) return;
  if (nm.trim()) { l.name = nm.trim(); _sbTouch(); renderScheduleBuilder(); }
};
window._sbDeleteLocation = function (id) {
  const l = locById(id); if (!l) return;
  if (!confirm(`Delete location "${l.name}" and its ${(l.tasks || []).length} task(s)?`)) return;
  window.recycleDelete && window.recycleDelete('scheduleLocations', id, 'Schedule Location', l.name);
  if (_sbLocId === id) _sbLocId = null;
  saveAllData(); _sbDirty = false; renderScheduleBuilder();
};
window._sbDuplicateLocation = function (id) {
  const l = locById(id); if (!l) return;
  const nm = prompt('Name for the duplicated location:', l.name + ' (copy)');
  if (nm == null || !nm.trim()) return;
  ensure();
  const copy = { id: uid('loc'), projectId: pid(), name: nm.trim(), startDate: l.startDate || '',
    tasks: (l.tasks || []).map((t, i) => ({ ...JSON.parse(JSON.stringify(t)), id: uid('t'), order: i + 1, startDate: '', deps: [] })), createdAt: new Date().toISOString() };
  state.scheduleLocations.push(copy); _sbLocId = copy.id; _sbTouch(); renderScheduleBuilder();
  showToast(`Location duplicated with ${copy.tasks.length} task(s)`, 'success');
};

/* ── drop zone (timeline) ── */
function _dropZone(loc) {
  if (!loc) return '';
  const tasks = (loc.tasks || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const dup = dupCounts();
  return `
    <div class="sb-zonebar">
      <label class="sb-startfld">Location start
        <input type="date" value="${esc(loc.startDate || '')}" onchange="window._sbLocStart('${loc.id}', this.value)">
      </label>
      <div class="sb-zone-acts">
        <button class="sb-btn-ok" onclick="window._sbAutoSchedule('${loc.id}')" title="Set start dates sequentially from durations & dependencies">⚡ Auto-Schedule</button>
        ${(loc.tasks || []).length ? `<button class="sb-btn-ghost" onclick="window._sbSendToBaseline('${loc.id}')" title="Create draft baseline activities in Planning & Execution from this location">→ Send to Baseline</button>` : ''}
      </div>
    </div>
    ${_resLists()}
    <div class="sb-zone" ondragover="window._sbAllow(event)" ondragleave="window._sbLeave(event)" ondrop="window._sbDrop(event, null)">
      ${!tasks.length
      ? `<div class="sb-zone-empty" ondragover="window._sbAllow(event)" ondrop="window._sbDrop(event, null)">⬇ Drag tasks here to build the sequence — or tap a task to add it</div>`
      : tasks.map((t, i) => _taskCard(loc, t, i, dup)).join('') + `<div class="sb-zone-tail" ondragover="window._sbAllow(event)" ondrop="window._sbDrop(event, null)">Drop here to add at the end</div>`}
    </div>`;
}
function _taskCard(loc, t, i, dup) {
  const isDup = (dup[(t.name || '').toLowerCase()] || 0) > 1;
  const deps = loc.tasks.filter(x => x.id !== t.id).sort((a, b) => (a.order || 0) - (b.order || 0));
  const open = _sbOpen.has(t.id);
  const c = _resCounts(t);
  const badge = (n, label, col) => `<span class="sb-res-badge" style="color:${n ? col : '#cbd5e1'}">${label}</span>`;
  return `
    <div class="sb-task-wrap" ondragover="window._sbAllow(event)" ondragleave="window._sbLeave(event)" ondrop="window._sbDrop(event, ${i})">
    <div class="sb-task" draggable="true" ondragstart="window._sbTaskDragStart(event,'${t.id}')">
      <div class="sb-task-seq">${i + 1}</div>
      <div class="sb-task-ic">${t.icon || '🔧'}</div>
      <div class="sb-task-main">
        <div class="sb-task-nm">${esc(t.name)}${isDup ? '<span class="sb-dup" title="This task also appears in another location">repeated</span>' : ''}</div>
        <div class="sb-task-fields">
          <label><em>Qty</em><input type="number" min="0" class="sb-in" style="width:64px" value="${esc(t.qty)}" oninput="window._sbTaskField('${loc.id}','${t.id}','qty',this.value)"><span style="text-transform:none">${esc(t.unit || '')}</span></label>
          <label><em>Days</em><input type="number" min="0" class="sb-in" value="${esc(t.duration)}" oninput="window._sbTaskField('${loc.id}','${t.id}','duration',this.value)"><span>d</span></label>
          <label><em>Start</em><input type="date" class="sb-in sb-in-date" value="${esc(t.startDate || '')}" onchange="window._sbTaskField('${loc.id}','${t.id}','startDate',this.value)"></label>
          <label><em>After</em>
            <select class="sb-in" onchange="window._sbTaskDep('${loc.id}','${t.id}',this.value)">
              <option value="">— sequence —</option>
              ${deps.map(d => `<option value="${d.id}" ${(t.deps || []).includes(d.id) ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
            </select>
          </label>
          ${t.startDate && num(t.duration) ? `<span class="sb-end">→ ${fmtNice(fmtISO(addDays(t.startDate, num(t.duration))))}</span>` : ''}
        </div>
        <button class="sb-res-toggle ${open ? 'open' : ''}" onclick="window._sbToggleRes('${t.id}')" title="Materials, labour and equipment this item needs">
          ${open ? '▾' : '▸'} <span class="sb-res-word">Resources</span>
          ${badge(c.m, `📦 ${c.m} material${c.m === 1 ? '' : 's'}`, '#16a34a')}
          ${badge(c.lr, `👷 ${c.l} worker${c.l === 1 ? '' : 's'}`, '#d97706')}
          ${badge(c.e, `🚜 ${c.e} equipment`, '#7c3aed')}
        </button>
      </div>
      <div class="sb-task-side">
        <button class="sb-task-del" onclick="window._sbRemoveTask('${loc.id}','${t.id}')" title="Remove">✕</button>
        <button class="sb-task-mv" onclick="window._sbMoveTask('${loc.id}','${t.id}',-1)" title="Move up" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button class="sb-task-mv" onclick="window._sbMoveTask('${loc.id}','${t.id}',1)" title="Move down" ${i === loc.tasks.length - 1 ? 'disabled' : ''}>▼</button>
      </div>
    </div>
    ${open ? _resPanel(loc, t) : ''}
    </div>`;
}

/* ── drag & drop handlers (native HTML5) ── */
window._sbPalDragStart = function (ev, mtid) { const t = _sbPalMap[mtid]; _sbDrag = t ? { type: 'new', task: t } : null; try { ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setData('text/plain', mtid || 'new'); } catch {} };
window._sbTaskDragStart = function (ev, taskId) { _sbDrag = { type: 'move', taskId }; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', taskId); };
window._sbAllow = function (ev) { ev.preventDefault(); ev.dataTransfer.dropEffect = _sbDrag && _sbDrag.type === 'new' ? 'copy' : 'move'; if (ev.currentTarget.classList) ev.currentTarget.classList.add('sb-over'); };
window._sbLeave = function (ev) { if (ev.currentTarget.classList && !ev.currentTarget.contains(ev.relatedTarget)) ev.currentTarget.classList.remove('sb-over'); };
/** A new location task from a palette item (BOQ qty/unit carried over). */
function _newTask(t) {
  return { id: uid('t'), masterTaskId: t.masterTaskId, name: t.name, icon: t.icon, category: t.category || catFor(t.name),
    qty: t.qty || '', unit: t.unit || '', duration: (t.duration && t.duration > 0) ? t.duration : 1, startDate: '', deps: [],
    planned: !!t.planned, plannedActId: t.planned ? t.masterTaskId : '', material: [], labour: [], equipment: [] };
}
window._sbDrop = function (ev, beforeIndex) {
  ev.preventDefault(); ev.stopPropagation();
  const loc = locById(_sbLocId); if (!loc || !_sbDrag) { _sbDrag = null; return; }
  loc.tasks = loc.tasks || [];
  if (_sbDrag.type === 'new') {
    const t = _sbDrag.task;
    _insert(loc, _newTask(t), beforeIndex);
  } else if (_sbDrag.type === 'move') {
    const idx = loc.tasks.findIndex(x => x.id === _sbDrag.taskId);
    if (idx > -1) { const [moved] = loc.tasks.splice(idx, 1); _insert(loc, moved, beforeIndex, idx); }
  }
  _sbDrag = null;
  _reorder(loc); _sbTouch(); renderScheduleBuilder();
};
function _insert(loc, task, beforeIndex, removedFrom) {
  let bi = beforeIndex;
  if (bi == null || bi < 0 || bi > loc.tasks.length) loc.tasks.push(task);
  else { if (removedFrom != null && removedFrom < bi) bi -= 1; loc.tasks.splice(bi, 0, task); }
}
function _reorder(loc) { (loc.tasks || []).forEach((t, i) => t.order = i + 1); }

/* ── task customization ── */
window._sbTaskField = function (locId, taskId, field, val) {
  const l = locById(locId); const t = l && (l.tasks || []).find(x => x.id === taskId); if (!t) return;
  t[field] = (field === 'duration' || field === 'qty') ? num(val) : val;
  _sbTouch();
  // update just the end-date chip without a full re-render (keeps focus)
  if (field === 'startDate' || field === 'duration') renderScheduleBuilder();
};
window._sbTaskDep = function (locId, taskId, depId) {
  const l = locById(locId); const t = l && (l.tasks || []).find(x => x.id === taskId); if (!t) return;
  t.deps = depId ? [depId] : [];
  _sbTouch();
};
/** Step a task one place up/down — the no-drag way to reorder. */
window._sbMoveTask = function (locId, taskId, dir) {
  const l = locById(locId); if (!l) return;
  const tasks = (l.tasks || []).sort((a, b) => (a.order || 0) - (b.order || 0));
  const i = tasks.findIndex(x => x.id === taskId), j = i + dir;
  if (i < 0 || j < 0 || j >= tasks.length) return;
  [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
  _reorder(l); _sbTouch(); renderScheduleBuilder();
};
window._sbRemoveTask = function (locId, taskId) {
  const l = locById(locId); if (!l) return;
  l.tasks = (l.tasks || []).filter(x => x.id !== taskId); _reorder(l); _sbTouch(); renderScheduleBuilder();
};
window._sbLocStart = function (locId, val) { const l = locById(locId); if (l) { l.startDate = val; _sbTouch(); } };

/* ── auto-schedule ── */
window._sbAutoSchedule = function (locId) {
  const loc = locById(locId); if (!loc || !(loc.tasks || []).length) return;
  const tasks = loc.tasks.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const start0 = loc.startDate ? new Date(loc.startDate) : (proj()?.startDate ? new Date(proj().startDate) : new Date());
  const byId = {}; tasks.forEach(t => byId[t.id] = t);
  let prevEnd = start0;
  tasks.forEach((t, i) => {
    let start = i === 0 ? new Date(start0) : new Date(prevEnd);
    (t.deps || []).forEach(depId => { const d = byId[depId]; if (d && d._end && d._end > start) start = new Date(d._end); });
    t.startDate = fmtISO(start);
    t._end = addDays(start, Math.max(0, num(t.duration)));
    prevEnd = t._end;
  });
  tasks.forEach(t => delete t._end);
  _sbTouch(); renderScheduleBuilder();
  showToast('Start dates auto-scheduled from durations & dependencies', 'success');
};

/* ── push scheduled dates back into the Planning activities ── */
/** Any scheduled task linked to a planned activity and carrying a start date? */
function _sbHasPlannedLinks() {
  return locs().some(l => (l.tasks || []).some(t => t.plannedActId && t.startDate));
}
window._sbPushToPlanning = function () {
  // Aggregate each planned activity's placements: earliest start, latest finish
  // (an activity can be scheduled across several locations).
  const byAct = {};
  locs().forEach(l => (l.tasks || []).forEach(t => {
    if (!t.plannedActId || !t.startDate) return;
    const s = new Date(t.startDate);
    const f = addDays(t.startDate, Math.max(0, num(t.duration)));
    const cur = byAct[t.plannedActId];
    if (!cur) byAct[t.plannedActId] = { minStart: s, maxFinish: f };
    else { if (s < cur.minStart) cur.minStart = s; if (f > cur.maxFinish) cur.maxFinish = f; }
  }));
  const ids = Object.keys(byAct);
  if (!ids.length) { showToast('Nothing to push — drag planned activities onto locations and Auto-Schedule first.', 'info'); return; }
  const acts = state.execActivities || [];
  const linked = ids.filter(id => acts.some(a => a.id === id));
  if (!linked.length) { showToast('Linked Planning activities were not found.', 'error'); return; }
  if (!confirm(`Update ${linked.length} Planning activit${linked.length === 1 ? 'y' : 'ies'} with the start / finish dates from this schedule?\n\nThis overwrites their Planned Start, Planned Finish and Duration.`)) return;
  let updated = 0;
  linked.forEach(id => {
    const a = acts.find(x => x.id === id); if (!a) return;
    if (!a.schedule) a.schedule = {};
    a.schedule.plannedStart = fmtISO(byAct[id].minStart);
    a.schedule.plannedFinish = fmtISO(byAct[id].maxFinish);
    a.schedule.duration = Math.max(1, Math.round((byAct[id].maxFinish - byAct[id].minStart) / 86400000));
    a.schedule.datedFromSchedule = new Date().toISOString();
    updated++;
  });
  saveAllData(); _sbDirty = false;
  showToast(`Pushed schedule dates to ${updated} Planning activit${updated === 1 ? 'y' : 'ies'}`, 'success');
  try { if (typeof window.renderExecEngine === 'function' && document.getElementById('execEngineContent')) window.renderExecEngine(); } catch {}
};

/* ── send location → Execution baseline (draft activities) ── */
window._sbSendToBaseline = function (locId) {
  const loc = locById(locId); if (!loc || !(loc.tasks || []).length) return;
  if (!confirm(`Create ${loc.tasks.length} draft baseline activit${loc.tasks.length === 1 ? 'y' : 'ies'} in Planning & Execution from "${loc.name}"?\n\nThey open as drafts for you to add resources/cost and Approve. Tasks already sent are skipped.`)) return;
  let res;
  saveAllData(); _sbDirty = false; _updateSaveBtn();   // persist the schedule before/with seeding
  try { res = seedBaselineFromSchedule(loc); } catch (e) { console.warn('[schedule→baseline]', e); return showToast('Could not send to baseline: ' + (e.message || e), 'error'); }
  if (!res.added) return showToast(res.skipped ? 'Already sent — nothing new to add' : 'Nothing to send', 'info');
  showToast(`${res.added} activit${res.added === 1 ? 'y' : 'ies'} added to baseline${res.skipped ? `, ${res.skipped} already there` : ''}`, 'success');
  if (confirm('Open Planning & Execution to review and approve the baseline now?')) {
    if (typeof window.switchView === 'function') window.switchView('execEngineView');
    if (typeof window.renderExecEngine === 'function') window.renderExecEngine('baseline');
  }
};

/* ── export: per-location table + simple Gantt ── */
window._sbExportPDF = function () {
  const list = locs(); if (!list.length) return showToast('No locations to export', 'error');
  const ns = window.jspdf; if (!ns) return showToast('PDF engine not ready', 'error');
  const doc = new ns.jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const ml = 12; let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Location-wise Construction Schedule', ml, y); y += 5;
  doc.setFontSize(9); doc.setFont(undefined, 'normal');
  doc.text(`Project: ${proj()?.name || '—'}   |   ${new Date().toLocaleDateString('en-IN')}`, ml, y); y += 4;

  // date range across all tasks (for the Gantt)
  let minD = null, maxD = null;
  list.forEach(l => (l.tasks || []).forEach(t => { if (t.startDate) { const s = new Date(t.startDate), e = addDays(t.startDate, num(t.duration)); if (!minD || s < minD) minD = s; if (!maxD || e > maxD) maxD = e; } }));

  list.forEach(l => {
    const tasks = (l.tasks || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    if (y > 180) { doc.addPage(); y = 18; }
    doc.setFont(undefined, 'bold'); doc.setFontSize(11); doc.text(l.name, ml, y); y += 1;
    doc.autoTable({
      startY: y + 2, margin: { left: ml, right: ml }, styles: { fontSize: 8 }, headStyles: { fontStyle: 'bold' }, theme: 'grid',
      head: [['#', 'Task', 'Duration (d)', 'Start', 'End']],
      body: tasks.length ? tasks.map((t, i) => [i + 1, t.name, num(t.duration), t.startDate ? fmtNice(t.startDate) : '—', t.startDate ? fmtNice(fmtISO(addDays(t.startDate, num(t.duration)))) : '—'])
        : [['—', 'No tasks', '', '', '']],
    });
    y = doc.lastAutoTable.finalY + 4;
    // mini Gantt for this location if dated
    if (minD && maxD && tasks.some(t => t.startDate)) {
      const totalDays = Math.max(1, Math.round((maxD - minD) / 86400000));
      const gx = ml + 55, gw = 270 - 55, rowH = 5;
      if (y + tasks.length * rowH > 195) { doc.addPage(); y = 18; }
      tasks.forEach(t => {
        if (!t.startDate) { y += rowH; return; }
        doc.setFontSize(7); doc.setTextColor(60); doc.text(String(t.name).slice(0, 34), ml, y + 3.5);
        const s = new Date(t.startDate); const off = Math.round((s - minD) / 86400000);
        const bx = gx + (off / totalDays) * gw; const bw = Math.max(1.5, (Math.max(0, num(t.duration)) / totalDays) * gw);
        doc.setFillColor(30, 58, 138); doc.roundedRect(bx, y, bw, rowH - 1.5, 0.6, 0.6, 'F');
        y += rowH;
      });
      doc.setTextColor(0); y += 3;
    }
    y += 3;
  });
  mobileSavePDF(doc, `Schedule-${(proj()?.name || 'project').replace(/[^a-z0-9]+/gi, '-')}.pdf`);
};
