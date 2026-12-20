/**
 * docControl.js — Project → 📐 Document Control.
 *
 *   Register     drawings & documents with revisions (A, B… / 0, 1…), status, file per revision.
 *                New revision supersedes the old one; everyone holding the old one gets an alert
 *                until they acknowledge the new one. Compare two revisions (side by side, overlay,
 *                highlight changes) and mark up a drawing (images and PDFs). Mark As-built.
 *   RFIs         RFI-001 / TQ-001: question, drawing, due date, answer, close. Overdue flags.
 *   Submittals   material approvals, datasheets, method statements, shop drawings, ITPs (with
 *                inspection points), samples: Draft → Submitted → A/B/C/D → resubmit as next rev.
 *   Transmittals TR-001: a set of documents sent to a party for a purpose, PDF letter, received.
 *   Handover     handover document checklist with progress, as-built list, handover index PDF.
 *
 * Data (synced): docRegister, docRfis, docSubmittals, docTransmittals, docHandover.
 * Rules: docControlCalc.js (pure, tested). Files live in the same storage bucket as Project Documents.
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import {
  DISCIPLINES, DOC_TYPES, REV_STATUS, nextRev, currentRev, addRevision, staleHolders, myStale, distribute, filterDocs, nextNumber,
  RFI_TYPES, rfiState, rfiStats, SUB_TYPES, REVIEW_CODES, subStatus, canProceed, needsResubmit, resubmit, lateSubmittals,
  PURPOSES, HANDOVER_DEFAULTS, HO_STATUS, handoverProgress,
} from './docControlCalc.js?v=1.0.0';
import { nextRef } from './delayLogCalc.js?v=1.0.0';
import { uploadExecMedia, signedExecUrl, openExecMedia } from './execMedia.js';
import { markupImage } from './fieldMedia.js?v=1.0.2';
import { getCurrentUser } from './rbac.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const me = () => { try { const u = getCurrentUser(); return u ? { id: u.id, name: u.name || u.username || u.email || 'User' } : null; } catch { return null; } };
const who = () => me()?.name || 'User';
const users = () => (state.rbacUsers || []).filter(u => u && u.active !== false);
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const opts = (list, sel) => list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
const mine = k => arr(k).filter(x => x.projectId === pid() && !x.deleted);
const docs = () => mine('docRegister');
const docById = id => arr('docRegister').find(d => d.id === id);
const touch = x => { x.updatedAt = new Date().toISOString(); };
const BADGE = { 'For Review': '', Approved: 'ok', 'For Construction': 'ok', 'As-built': 'done', Superseded: 'bad', Void: 'bad',
  Open: 'bad', Answered: '', Closed: 'done', Draft: '', 'Under Review': '', 'Approved with Comments': 'ok', 'Revise & Resubmit': 'bad', Rejected: 'bad',
  Pending: 'bad', Received: '', Submitted: 'ok', Accepted: 'done', 'N/A': '' };
const badge = s => `<span class="sp-badge ${BADGE[s] ?? ''}">${esc(s)}</span>`;
/** openFormModal takes the save handler as an onclick string — keep the function on window. */
const modal = (title, html, label, fn, extra = {}) => { window._dcOk = fn; openFormModal(title, html, { grid: 1, width: 620, saveLabel: label, onSave: fn ? 'window._dcOk()' : '', ...extra }); };

let _tab = 'reg', _f = { q: '', discipline: '', status: '' };
const _re = () => window.renderDocControl?.();

export function renderDocControl() {
  const root = document.getElementById('dcRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  const t = today(), rs = rfiStats(mine('docRfis'), t), late = lateSubmittals(mine('docSubmittals'), t).length;
  const stale = me() ? myStale(docs(), me().id) : [];
  const tab = (k, l, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._dcTab('${k}')">${l}${n ? `<span>${n}</span>` : ''}</button>`;
  root.innerHTML = `<div class="sp"><header class="sp-head"><div><h2>Document Control</h2><small>${esc(proj().name || '')}</small></div></header>
    ${stale.length ? `<div class="sp-warn" role="alert">⚠ ${stale.length} drawing${stale.length === 1 ? '' : 's'} you have ${stale.length === 1 ? 'was' : 'were'} revised:
      ${stale.map(d => `<button type="button" class="sp-chip warn" onclick="window._dcAck('${d.id}')">${esc(d.docNo)} → Rev ${esc(currentRev(d)?.rev)} · Got it</button>`).join(' ')}</div>` : ''}
    <div class="sp-tabs dc-tabs" role="tablist">${tab('reg', 'Register', docs().length)}${tab('rfi', 'RFIs', rs.overdue || rs.open)}${tab('sub', 'Submittals', late)}${tab('tr', 'Transmittals', 0)}${tab('ho', 'Handover', 0)}</div>
    ${_tab === 'rfi' ? _rfiView() : _tab === 'sub' ? _subView() : _tab === 'tr' ? _trView() : _tab === 'ho' ? _hoView() : _regView()}</div>`;
}
window.renderDocControl = renderDocControl;
window._dcTab = t => { _tab = t; _re(); };

// ── Files ────────────────────────────────────────────────────────────────────
/** File field: upload a new file or pick one already in Project Documents. */
function fileField(id) {
  const pd = (state.projectDocs?.[pid()]?.files || []).filter(f => !f.deleted);
  return `<div class="sp-f"><label for="${id}">File (PDF or image)</label><input id="${id}" type="file" accept="application/pdf,image/*">
    ${pd.length ? `<select id="${id}Pick" aria-label="Or pick from Project Documents"><option value="">— or pick from Project Documents —</option>${pd.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select>` : ''}</div>`;
}
async function readFile(id) {
  const f = document.getElementById(id)?.files?.[0];
  if (f) { const ref = await uploadExecMedia(f, 'doc', 'docs'); return ref ? { path: ref.path, name: ref.name, type: ref.type } : undefined; }
  const pick = v(id + 'Pick'); if (pick) { const x = (state.projectDocs?.[pid()]?.files || []).find(z => z.id === pick); if (x) return { path: x.path, name: x.name, type: x.type || '' }; }
  return null;
}
const isPdf = f => /pdf/i.test(f?.type || '') || /\.pdf$/i.test(f?.name || '');
const fileUrl = f => f?.b64 || signedExecUrl(f?.path);
let _pdfLib = null;
function _loadPdf() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return (_pdfLib ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = new URL('../vendor/pdfjs/pdf.min.js', import.meta.url).href;
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href; res(window.pdfjsLib); };
    s.onerror = () => { _pdfLib = null; rej(new Error('PDF viewer failed to load')); }; document.head.appendChild(s);
  }));
}
/** Any revision file → an image data URL (PDF: page 1 rendered at ~1600px wide). */
async function fileImage(f, page = 1) {
  if (!f) return null;
  if (f.b64) return f.b64;
  const u = await signedExecUrl(f.path); if (!u) return null;
  if (!isPdf(f)) return u;
  const lib = await _loadPdf(); const pdf = await lib.getDocument({ url: u }).promise; const pg = await pdf.getPage(Math.min(page, pdf.numPages));
  const vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(3, 1600 / vp0.width) });
  const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
  const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  await pg.render({ canvasContext: ctx, viewport: vp }).promise;
  return cv.toDataURL('image/jpeg', 0.9);
}

// ── Register ─────────────────────────────────────────────────────────────────
function _regView() {
  const list = filterDocs(docs(), _f);
  const dis = [...new Set(docs().map(d => d.discipline).filter(Boolean))];
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._dcDoc()">+ New document</button>
      ${docs().length ? `<button type="button" class="sp-btn ghost" onclick="window._dcRegPdf()">📄 Register PDF</button>` : ''}</div>
    ${docs().length ? `<div class="dc-flt"><input type="search" placeholder="Search number or title" value="${esc(_f.q)}" aria-label="Search documents" oninput="window._dcF('q',this.value)">
      <select aria-label="Discipline" onchange="window._dcF('discipline',this.value)"><option value="">All disciplines</option>${dis.map(d => `<option ${_f.discipline === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <select aria-label="Status" onchange="window._dcF('status',this.value)"><option value="">Any status</option>${REV_STATUS.filter(s => s !== 'Superseded').map(s => `<option ${_f.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>` : ''}
    ${list.length ? `<div class="sp-list">${list.map(d => { const c = currentRev(d), st = staleHolders(d);
      return `<button type="button" class="sp-card dc-card" onclick="window._dcOpen('${d.id}')"><div class="sp-card-t"><b>${esc(d.docNo)}</b> <span class="dc-rev">Rev ${esc(c?.rev || '—')}</span> ${badge(c?.status || 'Draft')}</div>
        <div>${esc(d.title)}</div><small>${esc(d.discipline || '')} · ${esc(d.type || '')} · ${nice(c?.date)}${c?.file ? ' · 📎' : ''}</small>
        ${st.length ? `<small class="dc-alert">⚠ ${st.length} holder${st.length === 1 ? '' : 's'} still on an old revision</small>` : ''}</button>`; }).join('')}</div>`
      : `<div class="sp-empty"><b>${docs().length ? 'No match' : 'No documents yet'}</b><p>Register drawings and documents with their revisions. When a new revision is issued, everyone with the old one is alerted.</p></div>`}`;
}
let _fT = null;
window._dcF = (k, val) => { _f[k] = val; clearTimeout(_fT); _fT = setTimeout(() => { _re(); if (k === 'q') { const i = document.querySelector('#dcRoot input[type=search]'); i?.focus(); i?.setSelectionRange(val.length, val.length); } }, k === 'q' ? 250 : 0); };

window._dcDoc = id => {
  const d = id ? docById(id) : null;
  modal(d ? 'Edit document' : 'New document', `<div class="sp-form">
    <div class="sp-2"><div class="sp-f"><label for="dcNo">Document no.</label><input id="dcNo" value="${esc(d?.docNo || '')}" placeholder="e.g. S-101"></div>
      <div class="sp-f"><label for="dcTy">Type</label><select id="dcTy">${opts(DOC_TYPES, d?.type || 'Drawing')}</select></div></div>
    <div class="sp-f"><label for="dcTi">Title</label><input id="dcTi" value="${esc(d?.title || '')}" placeholder="e.g. Ground floor slab reinforcement"></div>
    <div class="sp-f"><label for="dcDi">Discipline</label><select id="dcDi">${opts(DISCIPLINES, d?.discipline || 'Structural')}</select></div>
    ${d ? '' : `<div class="sp-2"><div class="sp-f"><label for="dcRv">First revision</label><input id="dcRv" value="A" maxlength="6"></div>
      <div class="sp-f"><label for="dcSt">Status</label><select id="dcSt">${opts(REV_STATUS.slice(0, 4), 'For Review')}</select></div></div>
      <div class="sp-f"><label for="dcDt">Revision date</label><input id="dcDt" type="date" value="${today()}"></div>${fileField('dcFile')}`}</div>`,
  d ? 'Save' : 'Add document', async () => {
    const no = v('dcNo'), ti = v('dcTi');
    if (!no || !ti) { showToast('Enter the document number and title', 'error'); return; }
    if (docs().some(x => x.docNo.toLowerCase() === no.toLowerCase() && x.id !== d?.id)) { showToast(`${no} is already in the register`, 'error'); return; }
    if (d) { Object.assign(d, { docNo: no, title: ti, type: v('dcTy'), discipline: v('dcDi') }); touch(d); }
    else {
      const file = await readFile('dcFile'); if (file === undefined) return;
      const nd = { id: uid('doc'), projectId: pid(), docNo: no, title: ti, type: v('dcTy'), discipline: v('dcDi'), revisions: [], distribution: [], createdBy: who(), createdAt: new Date().toISOString() };
      addRevision(nd, { rev: v('dcRv') || 'A', status: v('dcSt'), date: v('dcDt') || today(), file, by: who() });
      arr('docRegister').push(nd);
    }
    saveAllData(); closeFormModal(); _re(); showToast(d ? 'Saved' : `${no} added`, 'success');
  });
};

window._dcOpen = id => {
  const d = docById(id); if (!d) return; const c = currentRev(d);
  const revs = [...d.revisions].reverse();
  const withFile = d.revisions.filter(r => r.file && r.status !== 'Void');
  const holders = d.distribution || [];
  modal(`${esc(d.docNo)} · ${esc(d.title)}`, `<div class="sp-form">
    <p class="sp-note">${esc(d.discipline)} · ${esc(d.type)} · current Rev ${esc(c?.rev || '—')} ${c ? badge(c.status) : ''}</p>
    <div class="pr-actions dc-acts"><button type="button" class="sp-btn" onclick="window._dcRev('${d.id}')">+ New revision</button>
      ${c?.file ? `<button type="button" class="sp-btn ghost" onclick="window._dcFile('${d.id}','${esc(c.rev)}')">📎 Open Rev ${esc(c.rev)}</button>
        <button type="button" class="sp-btn ghost" onclick="window._dcMark('${d.id}')">✎ Mark up</button>` : ''}
      ${withFile.length >= 2 ? `<button type="button" class="sp-btn ghost" onclick="window._dcCmp('${d.id}')">⇄ Compare revisions</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._dcDist('${d.id}')">👥 Distribute</button>
      ${c && c.status !== 'As-built' ? `<button type="button" class="sp-btn ghost" onclick="window._dcAsBuilt('${d.id}')">🏁 Mark as-built</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._dcDoc('${d.id}')">Edit</button>
      <button type="button" class="sp-btn ghost" onclick="window._dcDel('${d.id}')">🗑</button></div>
    <h4 class="pk-h">Revisions</h4>
    <table class="pk-tbl"><thead><tr><th>Rev</th><th>Date</th><th>Status</th><th>File</th></tr></thead><tbody>
      ${revs.map(r => `<tr><td><b>${esc(r.rev)}</b>${r.note ? `<br><small>${esc(r.note)}</small>` : ''}</td><td>${nice(r.date)}</td><td>${badge(r.status)}${(r.markups || []).length ? `<br><small>${r.markups.length} markup${r.markups.length === 1 ? '' : 's'}</small>` : ''}</td>
        <td>${r.file ? `<button type="button" class="sp-btn ghost" onclick="window._dcFile('${d.id}','${esc(r.rev)}')">Open</button>` : '—'}
          ${(r.markups || []).map((m, i) => `<button type="button" class="sp-btn ghost" onclick="window._dcMkOpen('${d.id}','${esc(r.rev)}',${i})">✎${i + 1}</button>`).join('')}</td></tr>`).join('')}
    </tbody></table>
    <h4 class="pk-h">Holders</h4>
    ${holders.length ? `<ul class="dc-hold">${holders.map(h => `<li>${esc(h.name)} — Rev ${esc(h.rev)} ${h.rev === c?.rev ? (h.ackAt ? '<span class="sp-badge ok">current ✓</span>' : '<span class="sp-badge">sent</span>') : '<span class="sp-badge bad">old revision</span>'}</li>`).join('')}</ul>` : '<p class="sp-note">Not distributed yet. Tap Distribute to record who has this drawing.</p>'}
  </div>`, 'Close', closeFormModal);
};

window._dcFile = async (id, rev) => {
  const r = docById(id)?.revisions.find(x => x.rev === rev); if (!r?.file) return;
  if (r.file.b64) { const w = window.open(); w?.document.write(`<img src="${r.file.b64}" style="max-width:100%">`); return; }
  openExecMedia(r.file);
};

window._dcRev = id => {
  const d = docById(id); const c = currentRev(d);
  const cons = /^\d/.test(c?.rev || '') || c?.status === 'For Construction';
  modal(`New revision — ${esc(d.docNo)}`, `<div class="sp-form">
    <div class="sp-2"><div class="sp-f"><label for="dcRv">Revision</label><input id="dcRv" value="${esc(nextRev(c?.rev, cons))}" maxlength="6"></div>
      <div class="sp-f"><label for="dcSt">Status</label><select id="dcSt">${opts(REV_STATUS.slice(0, 4), c?.status === 'For Review' ? 'For Review' : 'For Construction')}</select></div></div>
    <div class="sp-f"><label for="dcDt">Date</label><input id="dcDt" type="date" value="${today()}"></div>
    <div class="sp-f"><label for="dcNt">What changed</label><input id="dcNt" placeholder="e.g. Beam B3 depth revised to 600" maxlength="200"></div>
    ${fileField('dcFile')}
    ${(d.distribution || []).length ? `<p class="sp-warn">${d.distribution.length} holder${d.distribution.length === 1 ? '' : 's'} will be told Rev ${esc(c?.rev)} is superseded.</p>` : ''}</div>`,
  'Issue revision', async () => {
    const rev = v('dcRv').toUpperCase(); if (!rev) { showToast('Enter the revision', 'error'); return; }
    if (d.revisions.some(r => r.rev === rev)) { showToast(`Rev ${rev} already exists`, 'error'); return; }
    const file = await readFile('dcFile'); if (file === undefined) return;
    addRevision(d, { rev, status: v('dcSt'), date: v('dcDt') || today(), file, note: v('dcNt'), by: who() }); touch(d);
    staleHolders(d).filter(h => h.userId && h.userId !== me()?.id).forEach(h => {
      const u = users().find(x => x.id === h.userId);
      window.notify?.({ userId: h.userId, supaId: u?.supabaseId || u?.supaId, email: u?.email, name: h.name },
        { type: 'document', title: `${d.docNo} revised to Rev ${rev}`, body: `${d.title} — your Rev ${h.rev} is superseded. ${v('dcNt')}`.trim(), data: { view: 'docControlView', docId: d.id } });
    });
    saveAllData(); closeFormModal(); _re(); showToast(`Rev ${rev} issued`, 'success'); window._dcOpen(d.id);
  });
};

window._dcDist = id => {
  const d = docById(id); const c = currentRev(d);
  const has = new Set((d.distribution || []).filter(h => h.rev === c?.rev && h.userId).map(h => h.userId));
  modal(`Distribute ${esc(d.docNo)} Rev ${esc(c?.rev)}`, `<div class="sp-form"><p class="sp-note">Tick who now has this revision.</p>
    <div class="pk-chks">${users().map(u => `<label class="pk-chk"><input type="checkbox" data-u="${esc(u.id)}" ${has.has(u.id) ? 'checked disabled' : ''}> <span>${esc(u.name || u.email)} <small>${esc(u.role || '')}</small></span></label>`).join('')}</div>
    <div class="sp-f"><label for="dcExt">Outside party (optional)</label><input id="dcExt" placeholder="e.g. ABC Consultants, Steel subcontractor"></div></div>`,
  'Save', () => {
    const at = new Date().toISOString(); let n = 0;
    document.querySelectorAll('#tssFormModal input[data-u]:checked:not(:disabled)').forEach(b => { const u = users().find(x => x.id === b.dataset.u); distribute(d, { userId: u.id, name: u.name || u.email }, c.rev, at); n++; });
    if (v('dcExt')) { distribute(d, { name: v('dcExt') }, c.rev, at); n++; }
    if (!n) { closeFormModal(); return; }
    touch(d); saveAllData(); closeFormModal(); _re(); showToast(`Recorded for ${n}`, 'success'); window._dcOpen(d.id);
  });
};
window._dcAck = id => {
  const d = docById(id); const c = currentRev(d); const m = me(); if (!d || !c || !m) return;
  distribute(d, { userId: m.id, name: m.name }, c.rev, new Date().toISOString());
  d.distribution.find(h => h.userId === m.id).ackAt = new Date().toISOString();
  touch(d); saveAllData(); _re(); showToast(`${d.docNo}: you now have Rev ${c.rev}`, 'success');
};
window._dcAsBuilt = id => {
  const d = docById(id); const c = currentRev(d);
  if (!confirm(`Mark ${d.docNo} Rev ${c.rev} as the as-built drawing?`)) return;
  c.status = 'As-built'; c.asBuiltOn = today(); touch(d); saveAllData(); closeFormModal(); _re(); showToast('Marked as-built', 'success');
};
window._dcDel = id => {
  const d = docById(id); if (!d || !confirm(`Remove ${d.docNo} from the register?`)) return;
  d.deleted = true; touch(d); saveAllData(); closeFormModal(); _re();
};

// Markup (drawing annotation) — page 1 of a PDF or the image; saved on the revision.
window._dcMark = async id => {
  const d = docById(id); const c = currentRev(d); if (!c?.file) return;
  showToast('Opening drawing…', 'info');
  let src; try { src = await fileImage(c.file); } catch (e) { showToast(e.message || 'Could not open the drawing', 'error'); return; }
  if (!src) { showToast('Drawing needs internet to open', 'error'); return; }
  closeFormModal();
  markupImage(src, async img => {
    const blob = await (await fetch(img)).blob();
    const ref = navigator.onLine !== false ? await uploadExecMedia(new File([blob], `${d.docNo}-Rev${c.rev}-markup.jpg`, { type: 'image/jpeg' }), 'markup', 'docs') : null;
    c.markups = c.markups || []; c.markups.push({ ...(ref ? { path: ref.path, name: ref.name, type: 'image/jpeg' } : { b64: img }), by: who(), at: new Date().toISOString() });
    touch(d); saveAllData(); _re(); showToast('Markup saved on Rev ' + c.rev, 'success'); window._dcOpen(d.id);
  }, { saveLabel: 'Save markup' });
};
window._dcMkOpen = async (id, rev, i) => {
  const m = docById(id)?.revisions.find(r => r.rev === rev)?.markups?.[i]; if (!m) return;
  const u = m.b64 || await signedExecUrl(m.path); if (!u) { showToast('Needs internet to open', 'error'); return; }
  modal(`Markup ${i + 1} · Rev ${esc(rev)}`, `<img src="${esc(u)}" alt="Marked-up drawing" class="fm-big"><p class="sp-note">${esc(m.by)} · ${nice(m.at)}</p>`, 'Close', closeFormModal);
};

// Compare two revisions: side by side, overlay (fade), highlight changes.
window._dcCmp = id => {
  const d = docById(id); const rs = d.revisions.filter(r => r.file && r.status !== 'Void');
  const o = (sel) => rs.map(r => `<option value="${esc(r.rev)}" ${r.rev === sel ? 'selected' : ''}>Rev ${esc(r.rev)} · ${nice(r.date)}</option>`).join('');
  modal(`Compare — ${esc(d.docNo)}`, `<div class="sp-form"><div class="sp-2"><div class="sp-f"><label for="dcA">Older</label><select id="dcA">${o(rs[rs.length - 2].rev)}</select></div>
    <div class="sp-f"><label for="dcB">Newer</label><select id="dcB">${o(rs[rs.length - 1].rev)}</select></div></div>
    <p class="sp-note">PDF drawings compare page 1.</p></div>`, 'Compare', async () => {
    const A = rs.find(r => r.rev === v('dcA')), B = rs.find(r => r.rev === v('dcB'));
    if (A === B) { showToast('Pick two different revisions', 'error'); return; }
    showToast('Preparing comparison…', 'info');
    let a, b; try { [a, b] = await Promise.all([fileImage(A.file), fileImage(B.file)]); } catch (e) { showToast(e.message || 'Could not open the drawings', 'error'); return; }
    if (!a || !b) { showToast('Drawings need internet to open', 'error'); return; }
    closeFormModal(); _cmpView(d, A.rev, B.rev, a, b);
  });
};
function _cmpView(d, ra, rb, a, b) {
  const ov = document.createElement('div'); ov.id = 'dcCmp'; ov.className = 'fm-mk'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Compare revisions');
  ov.innerHTML = `<div class="fm-mk-bar"><b class="dc-cmp-t">${esc(d.docNo)}: Rev ${esc(ra)} ⇄ Rev ${esc(rb)}</b>
      <button type="button" data-m="side">Side by side</button><button type="button" data-m="fade" class="on">Overlay</button><button type="button" data-m="diff">Highlight changes</button></div>
    <div class="fm-mk-wrap dc-cmp"><div class="dc-side hide"><figure><img src="${esc(a)}" alt="Rev ${esc(ra)}"><figcaption>Rev ${esc(ra)}</figcaption></figure><figure><img src="${esc(b)}" alt="Rev ${esc(rb)}"><figcaption>Rev ${esc(rb)}</figcaption></figure></div>
      <div class="dc-fade"><img src="${esc(a)}" alt=""><img src="${esc(b)}" alt="" class="dc-top"></div><canvas class="dc-diff hide"></canvas></div>
    <div class="fm-mk-bar"><label class="dc-sl">Rev ${esc(ra)} <input type="range" min="0" max="100" value="50" aria-label="Fade between revisions"> Rev ${esc(rb)}</label>
      <span class="dc-key hide"><i class="dc-k1"></i>removed <i class="dc-k2"></i>added</span><button type="button" data-act="close" class="sp-btn">Close</button></div>`;
  document.body.appendChild(ov);
  const top = ov.querySelector('.dc-top'); ov.querySelector('input[type=range]').addEventListener('input', e => { top.style.opacity = e.target.value / 100; }); top.style.opacity = .5;
  ov.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.act === 'close') { ov.remove(); return; }
    if (!t.dataset.m) return;
    ov.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === t));
    ov.querySelector('.dc-side').classList.toggle('hide', t.dataset.m !== 'side');
    ov.querySelector('.dc-fade').classList.toggle('hide', t.dataset.m !== 'fade');
    ov.querySelector('.dc-sl').classList.toggle('hide', t.dataset.m !== 'fade');
    ov.querySelector('.dc-key').classList.toggle('hide', t.dataset.m !== 'diff');
    const cv = ov.querySelector('.dc-diff'); cv.classList.toggle('hide', t.dataset.m !== 'diff');
    if (t.dataset.m === 'diff' && !cv.dataset.done) { try { await _diff(cv, a, b); cv.dataset.done = 1; } catch { showToast('Could not compare these files', 'error'); } }
  });
}
const _img = src => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
/** Pixel comparison at a common size: ink only in old = red (removed), only in new = blue (added), same = grey. */
async function _diff(cv, a, b) {
  const [A, B] = await Promise.all([_img(a), _img(b)]);
  const W = Math.min(1600, Math.max(A.naturalWidth, B.naturalWidth)), H = Math.round(W * B.naturalHeight / B.naturalWidth);
  const px = im => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(im, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
  const pa = px(A), pb = px(B); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), out = ctx.createImageData(W, H), o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    const la = (pa[i] + pa[i + 1] + pa[i + 2]) / 3, lb = (pb[i] + pb[i + 1] + pb[i + 2]) / 3, ia = la < 160, ib = lb < 160;
    if (ia && !ib) { o[i] = 220; o[i + 1] = 38; o[i + 2] = 38; } else if (ib && !ia) { o[i] = 37; o[i + 1] = 99; o[i + 2] = 235; }
    else if (ia && ib) { o[i] = o[i + 1] = o[i + 2] = 170; } else { o[i] = o[i + 1] = o[i + 2] = 255; }
    o[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
}

window._dcRegPdf = () => {
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  let y = getCompanyHeaderForPDF(doc); doc.setFontSize(13); doc.text(`Document Register — ${proj().name || ''}`, 14, y + 4);
  doc.setFontSize(8); doc.text(`As on ${nice(today())}`, 14, y + 9);
  doc.autoTable({ startY: y + 13, head: [['Doc no.', 'Title', 'Discipline', 'Type', 'Rev', 'Status', 'Date', 'Old revision holders']],
    body: filterDocs(docs(), {}).map(d => { const c = currentRev(d); return [d.docNo, d.title, d.discipline, d.type, c?.rev || '', c?.status || '', c?.date || '', staleHolders(d).map(h => `${h.name} (${h.rev})`).join(', ')]; }),
    styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, showHead: 'everyPage',
    didDrawPage: () => { doc.setFontSize(7); doc.text(`Page ${doc.getNumberOfPages()}`, 280, 205); } });
  mobileSavePDF(doc, `Document-Register-${(proj().name || 'project').replace(/\W+/g, '-')}.pdf`);
};

// ── RFIs / TQs ───────────────────────────────────────────────────────────────
function _rfiView() {
  const t = today(), L = mine('docRfis').sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || String(b.no).localeCompare(String(a.no))), s = rfiStats(L, t);
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._dcRfi()">+ Raise RFI / TQ</button></div>
    ${L.length ? `<div class="pk-kpis"><div><b>${s.open}</b><small>Open</small></div><div><b>${s.overdue}</b><small>Overdue</small></div><div><b>${s.avgDays}d</b><small>Avg reply</small></div></div>
    <div class="sp-list">${L.map(r => { const st = rfiState(r, t); const d = docById(r.docId);
      return `<button type="button" class="sp-card" onclick="window._dcRfiOpen('${r.id}')"><div class="sp-card-t"><b>${esc(r.no)}</b> ${badge(r.status)} ${st.overdue ? '<span class="sp-badge bad">Overdue</span>' : ''}</div>
        <div>${esc(r.subject)}</div><small>To ${esc(r.to || '—')} · due ${nice(r.due)}${d ? ` · ${esc(d.docNo)}` : ''} · ${st.daysOpen}d ${r.answeredAt ? 'to answer' : 'open'}</small></button>`; }).join('')}</div>`
    : '<div class="sp-empty"><b>No RFIs yet</b><p>Raise a Request for Information or Technical Query to the client or consultant and track the answer.</p></div>'}`;
}
window._dcRfi = () => {
  const dOpts = filterDocs(docs(), {}).map(d => `<option value="${d.id}">${esc(d.docNo)} — ${esc(d.title)}</option>`).join('');
  const due = new Date(); due.setDate(due.getDate() + 7);
  modal('Raise RFI / TQ', `<div class="sp-form">
    <div class="pk-seg" role="radiogroup" aria-label="Type">${Object.entries(RFI_TYPES).map(([k, l], i) => `<label><input type="radio" name="dcRt" value="${k}" ${i ? '' : 'checked'}> ${l}</label>`).join('')}</div>
    <div class="sp-f"><label for="dcRs">Subject</label><input id="dcRs" maxlength="140" placeholder="e.g. Column C4 reinforcement clash with duct"></div>
    <div class="sp-f"><label for="dcRq">Question</label><textarea id="dcRq" rows="4" placeholder="What exactly needs an answer?"></textarea></div>
    ${dOpts ? `<div class="sp-f"><label for="dcRd">Drawing / document</label><select id="dcRd"><option value="">—</option>${dOpts}</select></div>` : ''}
    <div class="sp-2"><div class="sp-f"><label for="dcRto">Addressed to</label><input id="dcRto" placeholder="Consultant / client"></div>
      <div class="sp-f"><label for="dcRdue">Answer needed by</label><input id="dcRdue" type="date" value="${due.toISOString().slice(0, 10)}"></div></div>
    <div class="sp-f"><label for="dcRim">Possible impact</label><select id="dcRim"><option>None</option><option>Time</option><option>Cost</option><option>Time & Cost</option></select></div>
    <div class="sp-f"><label for="dcRf">Attachment (optional)</label><input id="dcRf" type="file" accept="application/pdf,image/*"></div></div>`,
  'Raise', async () => {
    if (!v('dcRs') || !v('dcRq')) { showToast('Enter the subject and question', 'error'); return; }
    const kind = document.querySelector('#tssFormModal input[name=dcRt]:checked')?.value || 'RFI';
    const f = document.getElementById('dcRf')?.files?.[0]; let file = null;
    if (f) { const ref = await uploadExecMedia(f, 'rfi', 'docs'); if (!ref) return; file = { path: ref.path, name: ref.name, type: ref.type }; }
    const no = nextNumber(mine('docRfis'), kind + '-');
    arr('docRfis').push({ id: uid('rfi'), projectId: pid(), no, kind, subject: v('dcRs'), question: v('dcRq'), docId: v('dcRd'), to: v('dcRto'), due: v('dcRdue'), impact: v('dcRim'),
      file, status: 'Open', raisedOn: today(), raisedBy: who() });
    saveAllData(); closeFormModal(); _re(); showToast(`${no} raised`, 'success');
  });
};
window._dcRfiOpen = id => {
  const r = arr('docRfis').find(x => x.id === id); if (!r) return; const d = docById(r.docId), st = rfiState(r, today());
  modal(`${esc(r.no)} · ${esc(r.subject)}`, `<div class="sp-form">
    <p class="sp-note">${esc(RFI_TYPES[r.kind] || 'RFI')} · raised ${nice(r.raisedOn)} by ${esc(r.raisedBy)} · to ${esc(r.to || '—')} · due ${nice(r.due)} ${st.overdue ? '<span class="sp-badge bad">Overdue</span>' : ''}</p>
    <p><b>Question</b><br>${esc(r.question).replace(/\n/g, '<br>')}</p>
    ${d ? `<p><small>Drawing</small><br><button type="button" class="sp-btn ghost" onclick="window._dcOpen('${d.id}')">${esc(d.docNo)} Rev ${esc(currentRev(d)?.rev)}</button></p>` : ''}
    ${r.impact && r.impact !== 'None' ? `<p class="sp-warn">Possible impact: ${esc(r.impact)}</p>` : ''}
    ${r.file ? `<button type="button" class="sp-btn ghost" onclick="window._dcRfiFile('${r.id}')">📎 ${esc(r.file.name)}</button>` : ''}
    ${r.answer ? `<div class="sp-note ok"><b>Answer</b> (${esc(r.answeredBy)}, ${nice(r.answeredAt)})<br>${esc(r.answer).replace(/\n/g, '<br>')}</div>` : ''}
    ${r.status === 'Open' ? `<div class="sp-f"><label for="dcRa">Answer received</label><textarea id="dcRa" rows="3" placeholder="Type the reply from the consultant / client"></textarea></div>
      <div class="sp-f"><label for="dcRab">Answered by</label><input id="dcRab" value="${esc(r.to || '')}"></div>` : ''}
    ${r.status !== 'Closed' && r.impact && r.impact !== 'None' ? `<button type="button" class="sp-btn ghost" onclick="window._dcRfiDelay('${r.id}')">⏱ Log in Delays & Changes</button>` : ''}
  </div>`, r.status === 'Open' ? 'Save answer' : r.status === 'Answered' ? 'Close RFI' : 'Close', () => {
    if (r.status === 'Open') { if (!v('dcRa')) { showToast('Type the answer', 'error'); return; } Object.assign(r, { answer: v('dcRa'), answeredBy: v('dcRab') || r.to, answeredAt: today(), status: 'Answered' }); }
    else if (r.status === 'Answered') { r.status = 'Closed'; r.closedOn = today(); }
    touch(r); saveAllData(); closeFormModal(); _re();
  });
};
window._dcRfiFile = id => { const r = arr('docRfis').find(x => x.id === id); if (r?.file) openExecMedia(r.file); };
window._dcRfiDelay = id => {
  const r = arr('docRfis').find(x => x.id === id); if (!r) return;
  if (r.delayId) { showToast('Already logged in Delays & Changes', 'info'); return; }
  const items = arr('delayItems');
  const it = { id: uid('idc'), refNo: nextRef(items.filter(x => x.projectId === pid())), projectId: pid(), type: 'Change in Work', title: `${r.no}: ${r.subject}`.slice(0, 120), date: today(), status: 'Open',
    locationId: '', activityId: '', impactDays: 0, impactHours: 0, costImpact: 0, reasonCat: 'Drawing/Design Change', reason: r.question, initiator: 'Consultant', discussed: false, discussion: {},
    remarks: r.answer ? `Answer: ${r.answer}` : '', reference: r.no, attachNote: '', decisions: [], history: [{ at: new Date().toISOString(), by: who(), kind: 'edit', text: `Logged from ${r.no}` }], updatedAt: new Date().toISOString() };
  items.push(it); r.delayId = it.id; touch(r); saveAllData(); closeFormModal(); showToast(`${it.refNo} logged — add the days lost there`, 'success');
};

// ── Submittals ───────────────────────────────────────────────────────────────
function _subView() {
  const t = today(), L = mine('docSubmittals').filter(s => !s.superseded).sort((a, b) => String(b.no).localeCompare(String(a.no)));
  const late = new Set(lateSubmittals(L, t).map(s => s.id));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._dcSub()">+ New submittal</button></div>
    ${L.length ? `<div class="sp-list">${L.map(s => `<button type="button" class="sp-card" onclick="window._dcSubOpen('${s.id}')">
      <div class="sp-card-t"><b>${esc(s.no)}${s.rev ? ` R${s.rev}` : ''}</b> ${badge(subStatus(s))} ${late.has(s.id) ? '<span class="sp-badge bad">Late</span>' : ''}</div>
      <div>${esc(s.title)}</div><small>${esc(s.type)}${s.supplier ? ` · ${esc(s.supplier)}` : ''} · needed by ${nice(s.requiredBy)}${s.type === 'Inspection & Test Plan' ? ` · ${(s.points || []).length} points` : ''}</small></button>`).join('')}</div>`
    : '<div class="sp-empty"><b>No submittals yet</b><p>Send material approvals, datasheets, method statements, shop drawings and ITPs for approval, and track the review code.</p></div>'}`;
}
let _pts = [];
const _ptRow = (p, i) => `<div class="dc-pt"><input aria-label="Activity / check ${i + 1}" value="${esc(p.check)}" data-pt="${i}" data-k="check" placeholder="Check (e.g. Cover to rebar)">
  <input aria-label="Acceptance" value="${esc(p.criteria)}" data-pt="${i}" data-k="criteria" placeholder="Acceptance (e.g. 40 mm ±5)">
  <select aria-label="Point type" data-pt="${i}" data-k="kind">${['Hold', 'Witness', 'Review', 'Record'].map(k => `<option ${p.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
  <input aria-label="By" value="${esc(p.by)}" data-pt="${i}" data-k="by" placeholder="By (QC / Client)">
  <button type="button" class="sp-btn ghost" aria-label="Remove point" onclick="window._dcPtDel(${i})">✕</button></div>`;
window._dcPtSync = () => document.querySelectorAll('#tssFormModal [data-pt]').forEach(el => { const p = _pts[+el.dataset.pt]; if (p) p[el.dataset.k] = el.value; });
const _ptDraw = () => { const b = document.getElementById('dcPts'); if (b) b.innerHTML = _pts.map(_ptRow).join(''); };
window._dcPtAdd = () => { window._dcPtSync(); _pts.push({ check: '', criteria: '', kind: 'Hold', by: 'QC' }); _ptDraw(); };
window._dcPtDel = i => { window._dcPtSync(); _pts.splice(i, 1); _ptDraw(); };
window._dcSubTy = () => document.getElementById('dcItp')?.classList.toggle('hide', v('dcSy') !== 'Inspection & Test Plan');

window._dcSub = (fromId) => {
  const s = fromId ? arr('docSubmittals').find(x => x.id === fromId) : null;
  _pts = JSON.parse(JSON.stringify(s?.points || [{ check: '', criteria: '', kind: 'Hold', by: 'QC' }]));
  const need = new Date(); need.setDate(need.getDate() + 14);
  modal(s ? `Edit ${esc(s.no)}` : 'New submittal', `<div class="sp-form">
    <div class="sp-f"><label for="dcSy">Type</label><select id="dcSy" onchange="window._dcSubTy()">${opts(SUB_TYPES, s?.type || 'Material Approval')}</select></div>
    <div class="sp-f"><label for="dcSt2">Title</label><input id="dcSt2" value="${esc(s?.title || '')}" placeholder="e.g. Vitrified tiles 600×600 — Kajaria"></div>
    <div class="sp-2"><div class="sp-f"><label for="dcSsu">Supplier / maker</label><input id="dcSsu" value="${esc(s?.supplier || '')}"></div>
      <div class="sp-f"><label for="dcSsp">Spec / BOQ ref</label><input id="dcSsp" value="${esc(s?.specRef || '')}"></div></div>
    <div class="sp-2"><div class="sp-f"><label for="dcSto">Submitted to</label><input id="dcSto" value="${esc(s?.to || '')}" placeholder="Consultant / client"></div>
      <div class="sp-f"><label for="dcSrq">Approval needed by</label><input id="dcSrq" type="date" value="${esc(s?.requiredBy || need.toISOString().slice(0, 10))}"></div></div>
    <div class="sp-f"><label for="dcSds">Description</label><textarea id="dcSds" rows="3">${esc(s?.description || '')}</textarea></div>
    <div id="dcItp" class="${(s?.type || 'Material Approval') === 'Inspection & Test Plan' ? '' : 'hide'}"><h4 class="pk-h">Inspection points</h4><div id="dcPts">${_pts.map(_ptRow).join('')}</div>
      <button type="button" class="sp-btn ghost" onclick="window._dcPtAdd()">+ Add point</button></div>
    ${s ? '' : `<div class="sp-f"><label for="dcSf">Attachment (datasheet, sample photo, method statement)</label><input id="dcSf" type="file" accept="application/pdf,image/*"></div>`}</div>`,
  s ? 'Save' : 'Save draft', async () => {
    window._dcPtSync();
    if (!v('dcSt2')) { showToast('Enter a title', 'error'); return; }
    const data = { type: v('dcSy'), title: v('dcSt2'), supplier: v('dcSsu'), specRef: v('dcSsp'), to: v('dcSto'), requiredBy: v('dcSrq'), description: v('dcSds'),
      points: v('dcSy') === 'Inspection & Test Plan' ? _pts.filter(p => p.check.trim()) : [] };
    if (s) { Object.assign(s, data); touch(s); }
    else {
      const f = document.getElementById('dcSf')?.files?.[0]; let file = null;
      if (f) { const ref = await uploadExecMedia(f, 'submittal', 'docs'); if (!ref) return; file = { path: ref.path, name: ref.name, type: ref.type }; }
      arr('docSubmittals').push({ id: uid('sub'), projectId: pid(), no: nextNumber(mine('docSubmittals'), 'SUB-'), rev: 0, ...data, files: file ? [file] : [], createdOn: today(), createdBy: who(), history: [] });
    }
    saveAllData(); closeFormModal(); _re(); showToast('Saved', 'success');
  });
};
window._dcSubOpen = id => {
  const s = arr('docSubmittals').find(x => x.id === id); if (!s) return;
  const prev = []; let p = s; while (p?.prevId) { p = arr('docSubmittals').find(x => x.id === p.prevId); if (p) prev.push(p); }
  const st = subStatus(s);
  modal(`${esc(s.no)}${s.rev ? ` R${s.rev}` : ''} · ${esc(s.title)}`, `<div class="sp-form">
    <p class="sp-note">${esc(s.type)} · ${badge(st)} · needed by ${nice(s.requiredBy)}${s.to ? ` · to ${esc(s.to)}` : ''}</p>
    ${s.supplier || s.specRef ? `<p>${s.supplier ? `<small>Supplier</small> <b>${esc(s.supplier)}</b> ` : ''}${s.specRef ? `<small>Ref</small> <b>${esc(s.specRef)}</b>` : ''}</p>` : ''}
    ${s.description ? `<p>${esc(s.description).replace(/\n/g, '<br>')}</p>` : ''}
    ${(s.points || []).length ? `<table class="pk-tbl"><thead><tr><th>Check</th><th>Acceptance</th><th>Point</th><th>By</th></tr></thead><tbody>${s.points.map(p => `<tr><td>${esc(p.check)}</td><td>${esc(p.criteria)}</td><td><b>${esc(p.kind)}</b></td><td>${esc(p.by)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${(s.files || []).map((f, i) => `<button type="button" class="sp-btn ghost" onclick="window._dcSubFile('${s.id}',${i})">📎 ${esc(f.name)}</button>`).join(' ')}
    ${s.result ? `<div class="sp-note ${canProceed(s) ? 'ok' : ''}"><b>Code ${esc(s.result)} — ${esc(REVIEW_CODES[s.result])}</b> (${esc(s.reviewedBy)}, ${nice(s.reviewedOn)})${s.reviewNote ? `<br>${esc(s.reviewNote)}` : ''}</div>` : ''}
    ${s.submittedOn && !s.result ? `<h4 class="pk-h">Record the review</h4><div class="sp-f"><label for="dcSc">Review code</label><select id="dcSc">${Object.entries(REVIEW_CODES).map(([k, l]) => `<option value="${k}">${k} — ${l}</option>`).join('')}</select></div>
      <div class="sp-f"><label for="dcSn">Comments</label><textarea id="dcSn" rows="2"></textarea></div><div class="sp-f"><label for="dcSby">Reviewed by</label><input id="dcSby" value="${esc(s.to || '')}"></div>` : ''}
    <div class="pr-actions">${!s.submittedOn ? `<button type="button" class="sp-btn ghost" onclick="window._dcSub('${s.id}')">Edit</button>` : ''}
      ${needsResubmit(s) ? `<button type="button" class="sp-btn" onclick="window._dcResub('${s.id}')">↻ Resubmit as R${(Number(s.rev) || 0) + 1}</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._dcSubPdf('${s.id}')">📄 Cover sheet PDF</button></div>
    ${prev.length ? `<p class="sp-note">Earlier: ${prev.map(x => `R${x.rev} code ${esc(x.result || '—')}`).join(' · ')}</p>` : ''}
  </div>`, !s.submittedOn ? 'Mark submitted' : !s.result ? 'Save review' : 'Close', () => {
    if (!s.submittedOn) { s.submittedOn = today(); s.history = [...(s.history || []), { at: today(), what: 'Submitted', by: who() }]; }
    else if (!s.result) { Object.assign(s, { result: v('dcSc'), reviewNote: v('dcSn'), reviewedBy: v('dcSby') || s.to, reviewedOn: today() }); s.history.push({ at: today(), what: `Code ${s.result}`, by: who() }); }
    else { closeFormModal(); return; }
    touch(s); saveAllData(); closeFormModal(); _re();
  });
};
window._dcSubFile = (id, i) => { const f = arr('docSubmittals').find(x => x.id === id)?.files?.[i]; if (f) openExecMedia(f); };
window._dcResub = id => {
  const s = arr('docSubmittals').find(x => x.id === id); if (!s) return;
  const n = resubmit(s, uid('sub'), today()); n.history = [{ at: today(), what: `Resubmission of R${s.rev}`, by: who() }];
  s.superseded = true; touch(s); arr('docSubmittals').push(n); saveAllData(); closeFormModal(); _re(); showToast(`${n.no} R${n.rev} drafted — update and submit`, 'success'); window._dcSub(n.id);
};
window._dcSubPdf = id => {
  const s = arr('docSubmittals').find(x => x.id === id); if (!s) return;
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = getCompanyHeaderForPDF(doc); doc.setFontSize(14); doc.text(`SUBMITTAL ${s.no}${s.rev ? ` R${s.rev}` : ''}`, 14, y + 5);
  doc.autoTable({ startY: y + 10, theme: 'grid', styles: { fontSize: 9 }, columnStyles: { 0: { cellWidth: 45, fontStyle: 'bold' } },
    body: [['Project', proj().name || ''], ['Type', s.type], ['Title', s.title], ['Supplier / maker', s.supplier || ''], ['Spec / BOQ ref', s.specRef || ''], ['Submitted to', s.to || ''],
      ['Submitted on', s.submittedOn || 'Not yet'], ['Approval needed by', s.requiredBy || ''], ['Description', s.description || '']] });
  if ((s.points || []).length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 6, head: [['#', 'Check', 'Acceptance', 'Point', 'By']], body: s.points.map((p, i) => [i + 1, p.check, p.criteria, p.kind, p.by]), styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] } });
  y = doc.lastAutoTable.finalY + 8; doc.setFontSize(10); doc.text('Review (tick one)', 14, y);
  Object.entries(REVIEW_CODES).forEach(([k, l], i) => { doc.rect(14 + i * 47, y + 4, 4, 4); doc.setFontSize(8); doc.text(`${k} — ${l}`, 20 + i * 47, y + 7); });
  doc.setFontSize(9); doc.text('Comments:', 14, y + 18); doc.line(14, y + 30, 196, y + 30); doc.line(14, y + 38, 196, y + 38);
  doc.text('Reviewed by: ____________________    Signature: ____________________    Date: ____________', 14, y + 50);
  mobileSavePDF(doc, `${s.no}${s.rev ? '-R' + s.rev : ''}.pdf`);
};

// ── Transmittals ─────────────────────────────────────────────────────────────
function _trView() {
  const L = mine('docTransmittals').sort((a, b) => String(b.no).localeCompare(String(a.no)));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._dcTr()" ${docs().length || mine('docSubmittals').length ? '' : 'disabled'}>+ New transmittal</button></div>
    ${L.length ? `<div class="sp-list">${L.map(t => `<div class="sp-card"><div class="sp-card-t"><b>${esc(t.no)}</b> ${t.receivedOn ? `<span class="sp-badge ok">Received ${nice(t.receivedOn)}</span>` : '<span class="sp-badge">Sent</span>'}</div>
      <div>To ${esc(t.to)} · ${esc(t.purpose)}</div><small>${nice(t.date)} · ${t.items.length} item${t.items.length === 1 ? '' : 's'}: ${esc(t.items.map(i => `${i.no}${i.rev ? (i.kind === 'doc' ? ' Rev ' : ' ') + i.rev : ''}`).join(', '))}</small>
      <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._dcTrPdf('${t.id}')">📄 PDF</button>
        ${t.receivedOn ? '' : `<button type="button" class="sp-btn ghost" onclick="window._dcTrRcv('${t.id}')">✓ Mark received</button>`}</div></div>`).join('')}</div>`
    : `<div class="sp-empty"><b>No transmittals yet</b><p>${docs().length ? 'Send a numbered set of drawings and documents to the client, consultant or a sub contractor, with a cover letter.' : 'Add documents to the register first.'}</p></div>`}`;
}
window._dcTr = () => {
  const D = filterDocs(docs(), {}), S = mine('docSubmittals').filter(s => !s.superseded);
  modal('New transmittal', `<div class="sp-form">
    <div class="sp-2"><div class="sp-f"><label for="dcTto">To</label><input id="dcTto" placeholder="e.g. ABC Consultants"></div>
      <div class="sp-f"><label for="dcTpu">Purpose</label><select id="dcTpu">${opts(PURPOSES, 'For Information')}</select></div></div>
    <div class="sp-f"><label for="dcTat">Attention / email</label><input id="dcTat" placeholder="Name or email"></div>
    ${D.length ? `<h4 class="pk-h">Documents (current revision)</h4><div class="pk-chks">${D.map(d => `<label class="pk-chk"><input type="checkbox" data-td="${d.id}"> <span>${esc(d.docNo)} Rev ${esc(currentRev(d)?.rev)} <small>${esc(d.title)}</small></span></label>`).join('')}</div>` : ''}
    ${S.length ? `<h4 class="pk-h">Submittals</h4><div class="pk-chks">${S.map(s => `<label class="pk-chk"><input type="checkbox" data-ts="${s.id}"> <span>${esc(s.no)}${s.rev ? ` R${s.rev}` : ''} <small>${esc(s.title)}</small></span></label>`).join('')}</div>` : ''}
    <div class="sp-f"><label for="dcTn">Note</label><textarea id="dcTn" rows="2"></textarea></div>
    <label class="pk-chk"><input type="checkbox" id="dcTdist" checked> <span>Record ${'the recipient'} as holding these revisions</span></label></div>`,
  'Create transmittal', () => {
    if (!v('dcTto')) { showToast('Who is it going to?', 'error'); return; }
    const items = [];
    document.querySelectorAll('#tssFormModal input[data-td]:checked').forEach(b => { const d = docById(b.dataset.td); const c = currentRev(d); items.push({ kind: 'doc', id: d.id, no: d.docNo, rev: c?.rev || '', title: d.title }); });
    document.querySelectorAll('#tssFormModal input[data-ts]:checked').forEach(b => { const s = arr('docSubmittals').find(x => x.id === b.dataset.ts); items.push({ kind: 'sub', id: s.id, no: s.no, rev: s.rev ? 'R' + s.rev : '', title: s.title }); });
    if (!items.length) { showToast('Tick at least one item', 'error'); return; }
    const t = { id: uid('tr'), projectId: pid(), no: nextNumber(mine('docTransmittals'), 'TR-'), to: v('dcTto'), attn: v('dcTat'), purpose: v('dcTpu'), note: v('dcTn'), items, date: today(), by: who() };
    if (document.getElementById('dcTdist')?.checked) items.filter(i => i.kind === 'doc').forEach(i => { const d = docById(i.id); distribute(d, { name: t.to }, i.rev, new Date().toISOString()); touch(d); });
    arr('docTransmittals').push(t); saveAllData(); closeFormModal(); _re(); showToast(`${t.no} created`, 'success'); window._dcTrPdf(t.id);
  });
};
window._dcTrRcv = id => {
  const t = arr('docTransmittals').find(x => x.id === id); if (!t) return;
  const by = prompt('Received by (name)', t.attn || ''); if (by === null) return;
  t.receivedOn = today(); t.receivedBy = by; touch(t); saveAllData(); _re();
};
window._dcTrPdf = id => {
  const t = arr('docTransmittals').find(x => x.id === id); if (!t) return;
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = getCompanyHeaderForPDF(doc); doc.setFontSize(14); doc.text(`TRANSMITTAL ${t.no}`, 14, y + 5);
  doc.autoTable({ startY: y + 10, theme: 'plain', styles: { fontSize: 9 }, columnStyles: { 0: { cellWidth: 30, fontStyle: 'bold' } },
    body: [['Project', proj().name || ''], ['To', t.to], ['Attention', t.attn || ''], ['Date', nice(t.date)], ['Purpose', t.purpose], ['From', t.by]] });
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, head: [['#', 'Number', 'Rev', 'Title']], body: t.items.map((i, n) => [n + 1, i.no, i.rev, i.title]), styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] }, showHead: 'everyPage' });
  y = doc.lastAutoTable.finalY + 8;
  if (t.note) { doc.setFontSize(9); doc.text(doc.splitTextToSize('Note: ' + t.note, 180), 14, y); y += 10; }
  doc.setFontSize(9); doc.text('Please acknowledge receipt.', 14, y + 4);
  doc.text('Sent by: ______________________', 14, y + 22); doc.text('Received by: ______________________   Date: __________', 100, y + 22);
  mobileSavePDF(doc, `${t.no}.pdf`);
};

// ── Handover ─────────────────────────────────────────────────────────────────
const hoItems = () => mine('docHandover');
function _hoSeed() {
  if (hoItems().length) return;
  HANDOVER_DEFAULTS.forEach(([cat, title]) => arr('docHandover').push({ id: uid('ho'), projectId: pid(), category: cat, title, status: 'Pending', note: '', docIds: [] }));
  saveAllData();
}
function _hoView() {
  _hoSeed();
  const L = hoItems(), pr = handoverProgress(L), asb = docs().filter(d => currentRev(d)?.status === 'As-built');
  const cats = [...new Set(L.map(i => i.category))];
  return `<div class="pk-kpis"><div><b>${pr.pct}%</b><small>Ready</small></div><div><b>${pr.done}/${pr.total}</b><small>Items done</small></div><div><b>${asb.length}/${docs().length}</b><small>As-built</small></div></div>
    <div class="dc-bar" role="progressbar" aria-valuenow="${pr.pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pr.pct}%"></i></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._dcHo()">+ Add item</button><button type="button" class="sp-btn ghost" onclick="window._dcHoPdf()">📄 Handover index PDF</button></div>
    ${cats.map(c => `<h4 class="pk-h">${esc(c)}</h4><div class="sp-list">${L.filter(i => i.category === c).map(i => `<div class="sp-card dc-ho">
      <div class="sp-card-t"><b>${esc(i.title)}</b></div>${i.note ? `<small>${esc(i.note)}</small>` : ''}
      ${i.category === 'As-built drawings' ? `<small>${asb.length} of ${docs().length} register drawings marked as-built</small>` : ''}
      <div class="pk-seg" role="group" aria-label="Status of ${esc(i.title)}">${[...HO_STATUS, 'N/A'].map(s => `<button type="button" class="${i.status === s ? 'on' : ''}" aria-pressed="${i.status === s}" onclick="window._dcHoSt('${i.id}','${s}')">${s}</button>`).join('')}</div></div>`).join('')}</div>`).join('')}`;
}
window._dcHoSt = (id, s) => { const i = arr('docHandover').find(x => x.id === id); if (!i) return; i.status = s; i.statusOn = today(); touch(i); saveAllData(); _re(); };
window._dcHo = () => modal('Add handover item', `<div class="sp-form"><div class="sp-f"><label for="dcHc">Category</label><input id="dcHc" list="dcHcl" placeholder="e.g. Warranties">
    <datalist id="dcHcl">${[...new Set(HANDOVER_DEFAULTS.map(x => x[0]))].map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
  <div class="sp-f"><label for="dcHt">Item</label><input id="dcHt" placeholder="e.g. DG set warranty"></div><div class="sp-f"><label for="dcHn">Note</label><input id="dcHn"></div></div>`, 'Add', () => {
  if (!v('dcHt')) { showToast('Enter the item', 'error'); return; }
  arr('docHandover').push({ id: uid('ho'), projectId: pid(), category: v('dcHc') || 'Other', title: v('dcHt'), note: v('dcHn'), status: 'Pending', docIds: [] });
  saveAllData(); closeFormModal(); _re();
});
window._dcHoPdf = () => {
  const L = hoItems(), pr = handoverProgress(L), asb = filterDocs(docs(), { status: 'As-built' });
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = getCompanyHeaderForPDF(doc); doc.setFontSize(14); doc.text(`HANDOVER DOCUMENTS — ${proj().name || ''}`, 14, y + 5);
  doc.setFontSize(9); doc.text(`${pr.done} of ${pr.total} items complete (${pr.pct}%) · ${nice(today())}`, 14, y + 11);
  doc.autoTable({ startY: y + 15, head: [['Category', 'Item', 'Status', 'Date', 'Note']], body: L.map(i => [i.category, i.title, i.status, i.statusOn || '', i.note || '']), styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] }, showHead: 'everyPage' });
  if (asb.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 8, head: [['As-built drawing', 'Title', 'Rev', 'Date']], body: asb.map(d => { const c = currentRev(d); return [d.docNo, d.title, c.rev, c.asBuiltOn || c.date]; }), styles: { fontSize: 9 }, headStyles: { fillColor: [30, 41, 59] } });
  y = doc.lastAutoTable.finalY + 14; if (y > 260) { doc.addPage(); y = 20; }
  doc.text('Handed over by: ______________________', 14, y); doc.text('Received by (client): ______________________', 110, y);
  doc.text('Date: __________', 14, y + 10); doc.text('Date: __________', 110, y + 10);
  mobileSavePDF(doc, `Handover-${(proj().name || 'project').replace(/\W+/g, '-')}.pdf`);
};
