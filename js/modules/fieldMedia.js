/**
 * fieldMedia.js — Project → 📷 Site Photos & QR.
 *
 *   Photos   one gallery of every photo in the project (own site photos, Daily Report work lines,
 *            incidents, quality, checklists, instructions, snags), grouped by date, filter by source.
 *            + Add photo stamps date/time/project/GPS onto the image. Markup: pen, arrow, box, text,
 *            colours, undo — saves a marked copy (the original is kept).
 *   QR codes stickers (A4 PDF, 3×8) for machines, tools, locations, tasks and documents.
 *            Scan with the camera (BarcodeDetector) or type the code → opens the record.
 *
 * Data (synced): sitePhotos. Rules: mediaCalc.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { SOURCES, collectPhotos, byDate, QR_KINDS, qrText, parseQr } from './mediaCalc.js?v=1.0.0';
import { takeSitePhoto } from './sitePhoto.js?v=1.0.0';
import { signedExecUrl } from './execMedia.js';
import { getCurrentUser } from './rbac.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso && iso !== 'Undated' ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Undated';
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const locs = () => arr('planLocations').filter(l => l.projectId === pid());
const locName = id => locs().find(l => l.id === id)?.name || '';

/** openFormModal takes the save handler as an onclick string — keep the function on window. */
const modal = (title, html, label, fn) => { window._fmOk = fn; openFormModal(title, html, { grid: 1, saveLabel: label, onSave: 'window._fmOk()' }); };

let _tab = 'ph', _src = 'all', _photos = [], _urls = {};
const _re = () => window.renderFieldMedia?.();

export function renderFieldMedia() {
  const root = document.getElementById('phRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  _photos = collectPhotos(state, pid());
  const tab = (k, l, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._fmTab('${k}')">${l}${n ? `<span>${n}</span>` : ''}</button>`;
  root.innerHTML = `<div class="sp"><header class="sp-head"><div><h2>Site Photos &amp; QR</h2><small>${esc(proj().name || '')}</small></div>
      <button type="button" class="sp-btn ghost" onclick="window._fmScan()">⌗ Scan QR</button></header>
    <div class="sp-tabs" role="tablist">${tab('ph', 'Photos', _photos.length)}${tab('qr', 'QR codes', 0)}</div>
    ${_tab === 'qr' ? _qrView() : _phView()}</div>`;
  if (_tab === 'ph') _loadThumbs();
}
window.renderFieldMedia = renderFieldMedia;
window._fmTab = t => { _tab = t; _re(); };

// ── Gallery ──────────────────────────────────────────────────────────────────
function _phView() {
  const present = [...new Set(_photos.map(p => p.source))];
  const list = _src === 'all' ? _photos : _photos.filter(p => p.source === _src);
  const seg = [['all', `All ${_photos.length}`], ...present.map(s => [s, `${SOURCES[s]} ${_photos.filter(p => p.source === s).length}`])]
    .map(([k, l]) => `<button type="button" class="${_src === k ? 'on' : ''}" aria-pressed="${_src === k}" onclick="window._fmSrc('${k}')">${esc(l)}</button>`).join('');
  const groups = byDate(list).map(([d, ps]) => `<h3 class="pk-h">${esc(nice(d))} <small>${ps.length}</small></h3>
    <div class="fm-grid">${ps.map(p => `<button type="button" class="fm-th" onclick="window._fmView('${esc(p.key)}')" aria-label="${esc(p.caption || SOURCES[p.source])}">
      <img data-key="${esc(p.key)}" alt="" loading="lazy" ${p.src === 'b64' ? `src="${esc(p.data)}"` : ''}>
      <span>${esc(SOURCES[p.source])}${p.marked ? ' · ✎' : ''}</span></button>`).join('')}</div>`).join('');
  return `<div class="pr-actions"><label class="sp-btn">📷 Add photo<input type="file" accept="image/*" capture="environment" class="sr-only" onchange="window._fmAdd(this)"></label></div>
    ${present.length > 1 ? `<div class="pk-seg fm-seg" role="group" aria-label="Filter by source">${seg}</div>` : ''}
    ${list.length ? groups : '<div class="sp-empty"><b>No photos yet</b><p>Photos from the Daily Report, incidents, checklists, instructions and snags show here automatically. Tap “Add photo” for a stamped site photo.</p></div>'}`;
}
window._fmSrc = s => { _src = s; _re(); };

async function _url(p) {
  if (p.src === 'b64') return p.data;
  if (_urls[p.data]) return _urls[p.data];
  try { const u = await signedExecUrl(p.data); if (u) _urls[p.data] = u; return u || ''; } catch { return ''; }
}
function _loadThumbs() {
  _photos.filter(p => p.src === 'path').forEach(async p => {
    const u = await _url(p); const img = document.querySelector(`#phRoot img[data-key="${CSS.escape(p.key)}"]`); if (u && img) img.src = u;
  });
}

window._fmAdd = async input => {
  const f = input.files?.[0]; input.value = ''; if (!f) return;
  showToast('Stamping photo…', 'info');
  let photo; try { photo = await takeSitePhoto(f, { project: proj().name || '', user: who() }); } catch { showToast('Could not read that photo', 'error'); return; }
  const opts = locs().map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  modal('Add site photo', `<div class="sp-form"><img src="${photo}" alt="" class="fm-prev">
    <div class="sp-f"><label for="fmCap">Caption</label><input id="fmCap" placeholder="What does it show?" maxlength="160"></div>
    ${opts ? `<div class="sp-f"><label for="fmLoc">Location</label><select id="fmLoc"><option value="">—</option>${opts}</select></div>` : ''}</div>`, 'Save photo', () => {
      arr('sitePhotos').push({ id: uid('sph'), projectId: pid(), date: today(), at: new Date().toISOString(), photo,
        caption: document.getElementById('fmCap')?.value.trim() || '', locationId: document.getElementById('fmLoc')?.value || '', by: who() });
      saveAllData(); closeFormModal(); _src = 'all'; _re(); showToast('Photo saved', 'success');
    });
};

window._fmView = async key => {
  const p = _photos.find(x => x.key === key); if (!p) return;
  const own = p.source === 'site' ? arr('sitePhotos').find(x => x.id === p.ref) : null;
  const where = p.location || locName(p.locationId) || '';
  modal(SOURCES[p.source], `<div class="sp-form"><img id="fmBig" alt="" class="fm-big">
    <p class="sp-note">${esc(nice(p.date))}${where ? ` · 📍 ${esc(where)}` : ''}${own?.by ? ` · ${esc(own.by)}` : ''}</p>
    ${p.caption ? `<p>${esc(p.caption)}</p>` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._fmMark('${esc(key)}')">✎ Mark up</button>
      <button type="button" class="sp-btn ghost" onclick="window._fmSave('${esc(key)}')">⬇ Download</button>
      ${own ? `<button type="button" class="sp-btn ghost" onclick="window._fmDel('${esc(own.id)}')">🗑 Delete</button>` : ''}</div></div>`, 'Close', closeFormModal);
  const u = await _url(p); const img = document.getElementById('fmBig'); if (img) { if (u) img.src = u; else img.alt = 'Photo needs internet to load'; }
};
window._fmSave = async key => {
  const p = _photos.find(x => x.key === key); const u = p && await _url(p); if (!u) { showToast('Photo not available offline', 'error'); return; }
  const a = document.createElement('a'); a.href = u; a.download = `site-photo-${p.date || 'undated'}.jpg`; a.target = '_blank'; document.body.appendChild(a); a.click(); a.remove();
};
window._fmDel = id => {
  if (!confirm('Delete this photo?')) return;
  const x = arr('sitePhotos').find(s => s.id === id); if (!x) return;
  x.deleted = true; x.updatedAt = new Date().toISOString(); saveAllData(); closeFormModal(); _re(); showToast('Photo deleted', 'success');
};

// ── Markup ───────────────────────────────────────────────────────────────────
const COLORS = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ffffff', '#111827'];
let _mk = null;
window._fmMark = async key => {
  const p = _photos.find(x => x.key === key); const u = p && await _url(p); if (!u) { showToast('Photo not available offline', 'error'); return; }
  closeFormModal();
  markupImage(u, photo => {
    arr('sitePhotos').push({ id: uid('sph'), projectId: pid(), date: today(), at: new Date().toISOString(), photo, markupOf: p.key,
      caption: `Marked up: ${p.caption || SOURCES[p.source]}`.slice(0, 160), locationId: p.locationId || '', by: who() });
    saveAllData(); _src = 'all'; _re(); showToast('Marked copy saved', 'success');
  });
};
/** Full-screen markup (pen, arrow, box, text, colours, undo) over an image URL or data URL.
 *  onSave(jpegDataUrl) runs when the user saves; the original is never changed. */
export function markupImage(u, onSave, { saveLabel = 'Save marked copy' } = {}) {
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onerror = () => showToast('Could not open the photo for markup', 'error');
  img.onload = () => {
    const W = Math.min(img.naturalWidth, 1600), H = Math.round(img.naturalHeight * W / img.naturalWidth);
    const ov = document.createElement('div'); ov.id = 'fmMarkup'; ov.className = 'fm-mk'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Mark up photo');
    ov.innerHTML = `<div class="fm-mk-bar">
        ${[['pen', '✎ Pen'], ['arrow', '➜ Arrow'], ['box', '▭ Box'], ['text', 'T Text']].map(([k, l]) => `<button type="button" data-tool="${k}" class="${k === 'pen' ? 'on' : ''}">${l}</button>`).join('')}
        <span class="fm-mk-cols">${COLORS.map((c, i) => `<button type="button" data-col="${c}" aria-label="Colour ${i + 1}" style="background:${c}" class="${i === 0 ? 'on' : ''}"></button>`).join('')}</span>
      </div><div class="fm-mk-wrap"><canvas width="${W}" height="${H}"></canvas></div>
      <div class="fm-mk-bar"><button type="button" data-act="undo">↶ Undo</button><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="save" class="sp-btn">${esc(saveLabel)}</button></div>`;
    document.body.appendChild(ov);
    const cv = ov.querySelector('canvas'), ctx = cv.getContext('2d');
    _mk = { onSave, img, W, H, cv, ctx, tool: 'pen', col: COLORS[0], ops: [], cur: null };
    _mkDraw();
    ov.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.tool) { _mk.tool = t.dataset.tool; ov.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b === t)); }
      if (t.dataset.col) { _mk.col = t.dataset.col; ov.querySelectorAll('[data-col]').forEach(b => b.classList.toggle('on', b === t)); }
      if (t.dataset.act === 'undo') { _mk.ops.pop(); _mkDraw(); }
      if (t.dataset.act === 'cancel') { ov.remove(); _mk = null; }
      if (t.dataset.act === 'save') _mkSave();
    });
    const pt = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; };
    cv.addEventListener('pointerdown', e => {
      e.preventDefault(); const a = pt(e);
      if (_mk.tool === 'text') { const s = prompt('Text to add'); if (s) { _mk.ops.push({ t: 'text', col: _mk.col, a, s }); _mkDraw(); } return; }
      cv.setPointerCapture?.(e.pointerId); _mk.cur = { t: _mk.tool, col: _mk.col, a, b: a, pts: [a] };
    });
    cv.addEventListener('pointermove', e => { if (!_mk?.cur) return; const b = pt(e); _mk.cur.b = b; if (_mk.cur.t === 'pen') _mk.cur.pts.push(b); _mkDraw(); });
    const end = () => { if (_mk?.cur) { _mk.ops.push(_mk.cur); _mk.cur = null; _mkDraw(); } };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  };
  img.src = u;
}
window.markupImage = markupImage;
function _mkDraw() {
  const { ctx, img, W, H, ops, cur } = _mk; ctx.drawImage(img, 0, 0, W, H);
  const lw = Math.max(3, W / 220);
  [...ops, cur].filter(Boolean).forEach(o => {
    ctx.strokeStyle = ctx.fillStyle = o.col; ctx.lineWidth = lw; ctx.lineCap = ctx.lineJoin = 'round';
    if (o.t === 'pen') { ctx.beginPath(); o.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); }
    if (o.t === 'box') ctx.strokeRect(o.a.x, o.a.y, o.b.x - o.a.x, o.b.y - o.a.y);
    if (o.t === 'arrow') {
      const { a, b } = o, ang = Math.atan2(b.y - a.y, b.x - a.x), h = lw * 5;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - h * Math.cos(ang - 0.45), b.y - h * Math.sin(ang - 0.45)); ctx.lineTo(b.x - h * Math.cos(ang + 0.45), b.y - h * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill();
    }
    if (o.t === 'text') {
      const fs = Math.round(W / 26); ctx.font = `bold ${fs}px sans-serif`; ctx.textBaseline = 'top';
      ctx.lineWidth = fs / 6; ctx.strokeStyle = o.col === '#111827' ? '#fff' : '#000'; ctx.strokeText(o.s, o.a.x, o.a.y); ctx.fillText(o.s, o.a.x, o.a.y);
    }
  });
}
function _mkSave() {
  if (!_mk.ops.length) { showToast('Draw something first', 'info'); return; }
  let photo; try { photo = _mk.cv.toDataURL('image/jpeg', 0.85); } catch { showToast('This image can’t be marked up (browser blocked it)', 'error'); return; }
  const fn = _mk.onSave; document.getElementById('fmMarkup')?.remove(); _mk = null; fn?.(photo);
}

// ── QR codes ─────────────────────────────────────────────────────────────────
function _qrSources() {
  const P = pid();
  const docs = (state.projectDocs?.[P]?.files || []).filter(f => !f.deleted);
  return [
    ['EQ', 'Machines', (state.equipmentList || []).filter(e => !e.projectId || e.projectId === P).map(e => ({ id: e.id, name: e.name, sub: e.regNo || e.type || '' }))],
    ['TL', 'Tools', (state.toolRegister || []).filter(t => !t.deleted && (!t.projectId || t.projectId === P)).map(t => ({ id: t.id, name: t.name, sub: t.code || '' }))],
    ['LOC', 'Locations', locs().map(l => ({ id: l.id, name: l.name, sub: l.startDate ? `${l.startDate} → ${l.finishDate || ''}` : '' }))],
    ['TASK', 'Tasks', arr('planActivities').filter(a => a.projectId === P && !a.parentId).map(a => ({ id: a.id, name: a.name, sub: locName(a.locationId) }))],
    ['DOC', 'Documents', docs.map(f => ({ id: f.id, name: f.name, sub: '' }))],
    ['MAT', 'Materials (store bins)', (state.rawMaterials || []).filter(m => !m.deleted).map(m => ({ id: m.id, name: m.name, sub: m.barcode || m.unit || '' }))],
  ];
}
function _qrView() {
  const src = _qrSources(), any = src.some(s => s[2].length);
  return `<p class="sp-note">Print stickers for machines, tools, locations, tasks and drawings. Anyone scanning one with “Scan QR” opens that record straight away.</p>
    ${any ? src.filter(s => s[2].length).map(([k, l, items]) => `<details class="pk-det" ${items.length <= 12 ? 'open' : ''}><summary><b>${l}</b> <small>${items.length}</small>
        <button type="button" class="sp-btn ghost" onclick="event.preventDefault();window._fmAll('${k}')">Select all</button></summary>
      <div class="pk-chks">${items.map(i => `<label class="pk-chk"><input type="checkbox" data-qr="${k}" value="${esc(i.id)}"> <span>${esc(i.name)}${i.sub ? ` <small>${esc(i.sub)}</small>` : ''}</span></label>`).join('')}</div></details>`).join('')
      + `<div class="pr-actions"><button type="button" class="sp-btn wide" onclick="window._fmPdf()">🖨 QR sticker sheet (PDF)</button></div>`
    : '<div class="sp-empty"><b>Nothing to label yet</b><p>Add machines, tools, locations, tasks or documents first.</p></div>'}`;
}
window._fmAll = k => { const bs = [...document.querySelectorAll(`#phRoot input[data-qr="${k}"]`)]; const on = bs.some(b => !b.checked); bs.forEach(b => { b.checked = on; }); };

let _qrLib = null;
const _qr = async () => (_qrLib ||= (await import(new URL('../vendor/qrcode.mjs', import.meta.url).href)).default);

window._fmPdf = async () => {
  const picked = [...document.querySelectorAll('#phRoot input[data-qr]:checked')].map(b => ({ k: b.dataset.qr, id: b.value }));
  if (!picked.length) { showToast('Tick at least one item', 'info'); return; }
  const qrcode = await _qr(); const all = Object.fromEntries(_qrSources().map(([k, , items]) => [k, items]));
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const cols = 3, rows = 8, cw = 70, ch = 37, ox = 0, oy = 0.5, qs = 28;
  picked.forEach((p, n) => {
    const i = n % (cols * rows); if (n && !i) doc.addPage();
    const x = ox + (i % cols) * cw, y = oy + Math.floor(i / cols) * ch;
    const q = qrcode(0, 'M'); q.addData(qrText(p.k, p.id)); q.make();
    const m = q.getModuleCount(), c = qs / m;
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < m; r++) for (let cc = 0; cc < m; cc++) if (q.isDark(r, cc)) doc.rect(x + 4 + cc * c, y + 4.5 + r * c, c + 0.02, c + 0.02, 'F');
    const it = (all[p.k] || []).find(z => z.id === p.id) || {};
    doc.setFontSize(7); doc.setTextColor(100); doc.text(QR_KINDS[p.k].toUpperCase(), x + 35, y + 8);
    doc.setFontSize(9); doc.setTextColor(0); doc.text(doc.splitTextToSize(String(it.name || p.id), 32).slice(0, 3), x + 35, y + 13);
    doc.setFontSize(7); doc.setTextColor(90);
    if (it.sub) doc.text(doc.splitTextToSize(String(it.sub), 32).slice(0, 2), x + 35, y + 26);
    doc.text(doc.splitTextToSize(proj().name || '', 32).slice(0, 1), x + 35, y + 32);
    doc.setDrawColor(220); doc.rect(x + 1, y + 1, cw - 2, ch - 2);
  });
  mobileSavePDF(doc, `QR-stickers-${(proj().name || 'project').replace(/\W+/g, '-')}.pdf`);
};

// ── Scan ─────────────────────────────────────────────────────────────────────
let _stream = null, _scanTimer = null;
function _stopScan() { clearInterval(_scanTimer); _scanTimer = null; _stream?.getTracks().forEach(t => t.stop()); _stream = null; }
window._fmScan = async () => {
  const cam = 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
  modal('Scan QR code', `<div class="sp-form">${cam ? '<video id="fmVid" class="fm-vid" playsinline muted></video><p class="sp-note">Point the camera at a True Site Sync QR sticker.</p>' : '<p class="sp-note">This device can’t scan with the camera here. Type the code printed under the sticker, or scan with your phone camera app.</p>'}
    <div class="sp-f"><label for="fmCode">Or type the code</label><input id="fmCode" placeholder="TSS:EQ:…" autocomplete="off"></div></div>`, 'Open', () => { const v = document.getElementById('fmCode')?.value; _stopScan(); window._fmScanned(v); });
  const box = document.getElementById('tssFormModal');
  const obs = new MutationObserver(() => { if (!document.getElementById('fmCode')) { _stopScan(); obs.disconnect(); } });
  if (box) obs.observe(document.body, { childList: true, subtree: true });
  if (!cam) return;
  try {
    _stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = document.getElementById('fmVid'); if (!v) { _stopScan(); return; }
    v.srcObject = _stream; await v.play();
    const det = new window.BarcodeDetector({ formats: ['qr_code'] });
    _scanTimer = setInterval(async () => {
      try { const r = await det.detect(v); if (r[0]?.rawValue) { const t = r[0].rawValue; _stopScan(); window._fmScanned(t); } } catch {}
    }, 350);
  } catch { showToast('Camera not available — type the code instead', 'info'); }
};

/** Open whatever a scanned code points to. */
window._fmScanned = text => {
  const q = parseQr(text);
  if (!q) { showToast('Not a True Site Sync code', 'error'); return; }
  closeFormModal();
  const row = (l, v) => v ? `<p><small>${l}</small><br><b>${esc(v)}</b></p>` : '';
  const show = (title, body, btn, fn) => modal(title, `<div class="sp-form">${body}</div>`, btn, () => { closeFormModal(); fn(); });
  if (q.kind === 'EQ') {
    const e = (state.equipmentList || []).find(x => x.id === q.id); if (!e) { showToast('Machine not found on this device', 'error'); return; }
    show('🚜 ' + (e.name || 'Machine'), row('Registration', e.regNo) + row('Type', e.type) + row('Status', String(e.status || 'ACTIVE').replace('_', ' ')) + row('Meter', e.currentReading ?? e.openingReading),
      'Open Equipment', () => window.switchView?.('equipmentView'));
  } else if (q.kind === 'TL') {
    const t = (state.toolRegister || []).find(x => x.id === q.id); if (!t) { showToast('Tool not found on this device', 'error'); return; }
    const h = t.holder?.labourId && (state.labourMaster || []).find(w => w.id === t.holder.labourId);
    show('🔧 ' + t.name, row('Code', t.code) + row('Status', String(t.status || '').replace('_', ' ')) + row('With', h?.name) + row('Since', t.holder?.since),
      'Open Tools', () => { window.switchView?.('inventoryView'); setTimeout(() => window._openInvSection?.('tools'), 50); });
  } else if (q.kind === 'LOC') {
    const l = arr('planLocations').find(x => x.id === q.id); if (!l) { showToast('Location not found on this device', 'error'); return; }
    if (l.projectId) state.currentProjectId = l.projectId;
    show('📍 ' + l.name, row('Start', l.startDate) + row('Finish', l.finishDate) + row('Tasks', String(arr('planActivities').filter(a => a.locationId === l.id).length)),
      'Open location plan', () => window._spGo?.('loc', l.id));
  } else if (q.kind === 'TASK') {
    const a = arr('planActivities').find(x => x.id === q.id); if (!a) { showToast('Task not found on this device', 'error'); return; }
    if (a.projectId) state.currentProjectId = a.projectId;
    show('🧱 ' + a.name, row('Location', locName(a.locationId)) + row('Quantity', a.qty ? `${a.qty} ${a.unit || ''}` : '') + row('Scheduled', a.schedule?.start ? `${a.schedule.start} → ${a.schedule.finish || ''}` : 'Not yet') + row('Priority', a.priority),
      'Open location plan', () => window._spGo?.('loc', a.locationId));
  } else if (q.kind === 'DOC') {
    const hit = Object.entries(state.projectDocs || {}).map(([p, s]) => [p, (s.files || []).find(f => f.id === q.id)]).find(([, f]) => f);
    if (!hit) { showToast('Document not found on this device', 'error'); return; }
    const [p, f] = hit; state.currentProjectId = p;
    show('📐 ' + f.name, row('Uploaded', String(f.uploadedAt || '').slice(0, 10)) + row('By', f.uploadedBy), 'Download', () => window._docDownload?.(f.id));
  } else if (q.kind === 'MAT') {
    if (!(state.rawMaterials || []).some(m => m.id === q.id)) { showToast('Material not found on this device', 'error'); return; }
    window._ivShowMat?.(q.id);
  } else showToast(`${QR_KINDS[q.kind]} codes aren’t linked yet`, 'info');
};

// Deep link: app.html?tss=TSS:EQ:… (phone camera apps open the link) → open the record once data is loaded.
try {
  const m = location.search.match(/[?&]tss=([^&#]+)/);
  if (m) setTimeout(() => window._fmScanned(decodeURIComponent(m[1])), 2500);
} catch {}
