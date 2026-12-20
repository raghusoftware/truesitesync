/**
 * siteActions.js — Project → 📋 Instructions & Actions.
 *
 *   Instructions  numbered site instructions (SI-001) to named people: subject, details, priority,
 *                 due date, stamped photo. Each recipient taps Acknowledge; then Done → Closed.
 *   Minutes       general meeting minutes (MOM-001): attendees, discussion points, decisions,
 *                 owner and due date per point. PDF for sharing.
 *   Actions       one tracker of every open action — meeting points, instructions and decisions
 *                 from Delays & Changes — overdue first, filter Mine / Overdue.
 *
 * Data (synced): siteInstructions, meetingMinutes. Rules: actionsCalc.js (pure, tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { SI_STATUS, PRIORITY, acknowledge, pendingAcks, collectActions, isMine } from './actionsCalc.js?v=1.0.0';
import { nextNo } from './checklistCalc.js?v=1.0.0';
import { takeSitePhoto } from './sitePhoto.js?v=1.0.0';
import { getCurrentUser } from './rbac.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const me = () => { try { const u = getCurrentUser(); return u ? { id: u.id, name: u.name || u.username || u.email || '' } : null; } catch { return null; } };
const who = () => me()?.name || 'User';
const users = () => (state.rbacUsers || []).filter(u => u && u.active !== false);
const userName = id => { const u = (state.rbacUsers || []).find(x => x.id === id); return u ? (u.name || u.username || u.email || 'User') : 'User'; };
const sis = () => arr('siteInstructions').filter(x => x.projectId === pid() && !x.deleted).sort((a, b) => String(b.at).localeCompare(String(a.at)));
const mins = () => arr('meetingMinutes').filter(x => x.projectId === pid() && !x.deleted).sort((a, b) => String(b.date).localeCompare(String(a.date)));
const BADGE = { Issued: 'bad', Acknowledged: '', Done: 'ok', Closed: 'done', Open: '', Urgent: 'bad', High: 'bad', Normal: '' };

let _tab = 'act', _flt = 'all';
const _re = () => window.renderSiteActions?.();
const _actions = () => collectActions({ minutes: mins(), instructions: sis(), delayItems: (state.delayItems || []).filter(x => x.projectId === pid()), today: today(), userName });

export function renderSiteActions() {
  const root = document.getElementById('saRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  const acts = _actions(), mine = me() ? sis().filter(s => (s.to || []).includes(me().id) && pendingAcks(s).includes(me().id)).length : 0;
  const tab = (k, l, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._xaTab('${k}')">${l}${n ? `<span>${n}</span>` : ''}</button>`;
  root.innerHTML = `<div class="sp"><header class="sp-head"><div><h2>Instructions &amp; Actions</h2><small>${esc(proj().name || '')}</small></div></header>
    ${mine ? `<p class="sp-warn">📌 ${mine} instruction${mine === 1 ? '' : 's'} waiting for your acknowledgement.</p>` : ''}
    <div class="sp-tabs pk-tabs3" role="tablist">${tab('act', 'Actions', acts.filter(a => a.overdue).length || acts.length)}${tab('si', 'Instructions', sis().filter(s => s.status === 'Issued').length)}${tab('mn', 'Minutes', mins().length)}</div>
    ${_tab === 'si' ? _siView() : _tab === 'mn' ? _mnView() : _actView(acts)}</div>`;
}
window.renderSiteActions = renderSiteActions;
window._xaTab = t => { _tab = t; _re(); };

// ── Action tracker ───────────────────────────────────────────────────────────
function _actView(all) {
  const m = me();
  const list = _flt === 'mine' ? all.filter(a => isMine(a, m)) : _flt === 'late' ? all.filter(a => a.overdue) : all;
  const seg = [['all', `All ${all.length}`], ['mine', `Mine ${all.filter(a => isMine(a, m)).length}`], ['late', `Overdue ${all.filter(a => a.overdue).length}`]]
    .map(([k, l]) => `<button type="button" class="${_flt === k ? 'on' : ''}" aria-pressed="${_flt === k}" onclick="window._xaFlt('${k}')">${l}</button>`).join('');
  const SRC = { minutes: '🗒 Minutes', si: '📌 Instruction', delay: '⏱ Delay decision' };
  return `<div class="pk-seg" role="group" aria-label="Filter actions">${seg}</div>
    ${list.length ? `<div class="sp-list">${list.map(a => `<article class="sp-card${a.overdue ? ' sa-late' : ''}"><div class="sp-card-t"><b>${esc(a.text)}</b>${a.overdue ? `<span class="sp-badge bad">${a.days}d overdue</span>` : a.due ? `<span class="sp-badge">Due ${nice(a.due)}</span>` : ''}</div>
      <small>${SRC[a.src]} · ${esc(a.ref)}${a.refDate ? ' · ' + nice(a.refDate) : ''} · 👤 ${esc(a.owner || '—')} · ${esc(a.status)}</small>
      <div class="pr-actions">${a.src === 'minutes' ? `<button type="button" class="sp-btn ghost" onclick="window._xaPtDone('${a.link.minutesId}','${a.link.pointId}')">✓ Done</button><button type="button" class="sp-btn ghost" onclick="window._xaMn('${a.link.minutesId}')">Open minutes</button>`
        : a.src === 'si' ? `<button type="button" class="sp-btn ghost" onclick="window._xaSiOpen('${a.link.siId}')">Open</button>`
        : `<button type="button" class="sp-btn ghost" onclick="window._isSetArea?.('delays'); window.switchView('issuesView'); window._dlOpen?.()">Open in Delays &amp; Changes</button>`}</div></article>`).join('')}</div>`
      : `<div class="sp-empty"><b>${_flt === 'all' ? 'No open actions' : 'Nothing here'}</b><span>Actions come from meeting points with an owner, site instructions, and decisions in Delays &amp; Changes.</span></div>`}`;
}
window._xaFlt = f => { _flt = f; _re(); };

// ── Site instructions ───────────────────────────────────────────────────────
function _siView() {
  const list = sis(), m = me();
  return `<button type="button" class="sp-btn wide" onclick="window._xaSi()">+ Issue instruction</button>
    ${list.length ? `<div class="sp-list">${list.map(s => { const pend = pendingAcks(s), mineP = m && pend.includes(m.id);
      return `<article class="sp-card"><div class="sp-card-t"><b>${esc(s.siNo)} · ${esc(s.subject)}</b><span class="sp-badge ${BADGE[s.status] || ''}">${esc(s.status)}</span></div>
        <small>${s.priority !== 'Normal' ? `<b class="sa-pri">${esc(s.priority)}</b> · ` : ''}To ${esc((s.to || []).map(userName).join(', ') || '—')} · by ${esc(s.by || '')} ${nice(s.at)}${s.due ? ` · due ${nice(s.due)}` : ''}</small>
        ${s.details ? `<p class="sp-note">${esc(s.details)}</p>` : ''}${s.photo ? `<img class="in-img" src="${s.photo}" alt="Instruction photo">` : ''}
        <small>${pend.length ? `⏳ Not acknowledged: ${esc(pend.map(userName).join(', '))}` : '✓ Acknowledged by all'}</small>
        <div class="pr-actions">${mineP ? `<button type="button" class="sp-btn" onclick="window._xaAck('${s.id}')">👍 Acknowledge</button>` : ''}
          ${s.status === 'Issued' || s.status === 'Acknowledged' ? `<button type="button" class="sp-btn ghost" onclick="window._xaSiStatus('${s.id}','Done')">✓ Mark done</button>` : ''}
          ${s.status === 'Done' ? `<button type="button" class="sp-btn ghost" onclick="window._xaSiStatus('${s.id}','Closed')">Close</button>` : ''}
          <button type="button" class="sp-btn ghost" onclick="window._xaSiShare('${s.id}')">Share</button></div></article>`; }).join('')}</div>`
      : '<div class="sp-empty"><b>No instructions issued</b><span>Issue a numbered instruction to site staff — they acknowledge it on their phone.</span></div>'}`;
}
let _siPhoto = '';
window._xaSi = function () {
  _siPhoto = '';
  openFormModal('Issue site instruction', `<div class="sp-form">
    <label class="sp-f">Subject<input id="saSub" placeholder="e.g. Barricade lift shaft at 3rd floor"></label>
    <label class="sp-f">Details<textarea id="saDet" rows="3" placeholder="What exactly to do, by when, any drawing reference"></textarea></label>
    <div class="sp-f"><span>To</span><div class="pk-chks">${users().map(u => `<label class="pk-chk"><input type="checkbox" value="${u.id}"> ${esc(u.name || u.username || u.email)} <small>${esc(u.role || '')}</small></label>`).join('')}</div></div>
    <div class="sp-2"><label class="sp-f">Priority<select id="saPri">${PRIORITY.map(p => `<option ${p === 'Normal' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label class="sp-f">Due<input id="saDue" type="date"></label></div>
    <label class="sp-btn ghost">📷 Add photo<input type="file" accept="image/*" capture="environment" class="sr-only" onchange="window._xaSiPhoto(this)"></label><div id="saPh"></div></div>`,
  { grid: 1, width: 520, onSave: 'window._xaSiSave()', saveLabel: 'Issue' });
};
window._xaSiPhoto = async el => { const f = el.files?.[0]; if (!f) return; _siPhoto = await takeSitePhoto(f, { project: proj().name || '', user: who() }); const d = document.getElementById('saPh'); if (d) d.innerHTML = `<img class="in-img" src="${_siPhoto}" alt="Photo">`; };
window._xaSiSave = function () {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const subject = v('saSub'), to = [...document.querySelectorAll('#tssFormModal .pk-chks input:checked')].map(i => i.value);
  if (!subject) { showToast('Write the instruction subject', 'error'); return; }
  if (!to.length) { showToast('Pick who it is for', 'error'); return; }
  const rec = { id: uid('si'), siNo: nextNo(arr('siteInstructions').filter(x => x.projectId === pid()), 'SI-', 'siNo'), projectId: pid(), subject, details: v('saDet'), to, priority: v('saPri') || 'Normal', due: v('saDue'), photo: _siPhoto, status: 'Issued', acks: {}, by: who(), byId: me()?.id || '', at: new Date().toISOString(), log: [] };
  arr('siteInstructions').push(rec); saveAllData(); closeFormModal();
  try { window.notifyOwners?.({ type: 'instruction', title: `Site instruction ${rec.siNo}`, body: `${subject} · ${proj().name || ''}`, data: { view: 'siteActionsView' } }); } catch {}
  showToast(`${rec.siNo} issued`); _tab = 'si'; _re();
};
window._xaAck = function (id) {
  const list = arr('siteInstructions'), i = list.findIndex(x => x.id === id), m = me(); if (i < 0 || !m) return;
  const n = acknowledge(list[i], m.id); n.log = [...(n.log || []), { at: new Date().toISOString(), by: m.name, text: 'Acknowledged' }];
  list[i] = n; saveAllData(); showToast('Acknowledged'); _re();
};
window._xaSiStatus = function (id, status) {
  const s = arr('siteInstructions').find(x => x.id === id); if (!s) return;
  const note = status === 'Done' ? (prompt('What was done? (optional)') ?? null) : '';
  if (note === null) return;
  s.status = status; s.log = [...(s.log || []), { at: new Date().toISOString(), by: who(), text: status + (note ? ' — ' + note : '') }];
  saveAllData(); _re();
};
window._xaSiOpen = id => { _tab = 'si'; _re(); setTimeout(() => [...document.querySelectorAll('#saRoot .sp-card b')].find(b => b.textContent.startsWith((arr('siteInstructions').find(x => x.id === id) || {}).siNo || '#'))?.scrollIntoView({ block: 'center' }), 50); };
window._xaSiShare = function (id) {
  const s = arr('siteInstructions').find(x => x.id === id); if (!s) return;
  const txt = `${s.siNo} · ${proj().name || ''}\n${s.subject}${s.details ? '\n' + s.details : ''}${s.due ? `\nDue: ${s.due}` : ''}\nTo: ${(s.to || []).map(userName).join(', ')}\nIssued by ${s.by}`;
  if (navigator.share) navigator.share({ title: s.siNo, text: txt }).catch(() => {}); else { navigator.clipboard?.writeText(txt); showToast('Copied — paste it in WhatsApp'); }
};

// ── Meeting minutes ─────────────────────────────────────────────────────────
function _mnView() {
  const list = mins();
  return `<button type="button" class="sp-btn wide" onclick="window._xaMn()">+ New minutes</button>
    ${list.length ? `<div class="sp-list">${list.map(m => { const open = (m.points || []).filter(p => p.owner && p.status !== 'Done').length;
      return `<article class="sp-card"><div class="sp-card-t"><b>${esc(m.mnNo)} · ${esc(m.title)}</b>${open ? `<span class="sp-badge">${open} open</span>` : '<span class="sp-badge ok">All done</span>'}</div>
        <small>${nice(m.date)} · ${(m.points || []).length} point${(m.points || []).length === 1 ? '' : 's'} · ${esc((m.attendees || []).slice(0, 4).join(', '))}${(m.attendees || []).length > 4 ? '…' : ''}</small>
        <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._xaMn('${m.id}')">Open</button><button type="button" class="sp-btn ghost" onclick="window._xaMnPdf('${m.id}')">📄 PDF</button></div></article>`; }).join('')}</div>`
      : '<div class="sp-empty"><b>No minutes yet</b><span>Record what was discussed and decided, who does what and by when.</span></div>'}`;
}
let _mn = null;
window._xaMn = function (id) {
  const src = id ? arr('meetingMinutes').find(x => x.id === id) : null;
  _mn = src ? JSON.parse(JSON.stringify(src)) : { id: uid('mom'), projectId: pid(), title: 'Site progress meeting', date: today(), attendees: [], points: [{ id: uid('pt'), text: '', decision: '', owner: '', due: '', status: 'Open' }] };
  openFormModal(src ? `${src.mnNo} · Minutes` : 'New minutes', `<div class="sp-form" id="saMnBody">${_mnForm()}</div>`, { grid: 1, width: 600, onSave: 'window._xaMnSave()' });
};
function _mnForm() {
  const names = users().map(u => u.name || u.username || u.email).filter(Boolean);
  return `<div class="sp-2"><label class="sp-f">Title<input value="${esc(_mn.title)}" onchange="window._xaMf('title',this.value)"></label><label class="sp-f">Date<input type="date" value="${esc(_mn.date)}" onchange="window._xaMf('date',this.value)"></label></div>
    <label class="sp-f">Attendees (comma separated)<input value="${esc((_mn.attendees || []).join(', '))}" placeholder="Client, Consultant, PM, Site engineer" onchange="window._xaMf('attendees',this.value)" list="saNames"></label>
    <datalist id="saNames">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    ${_mn.points.map((p, k) => `<fieldset class="sa-pt"><legend>Point ${k + 1}${p.status === 'Done' ? ' · ✓ done' : ''}</legend>
      <input value="${esc(p.text)}" placeholder="Discussed" onchange="window._xaPf(${k},'text',this.value)" aria-label="Point ${k + 1}">
      <input value="${esc(p.decision)}" placeholder="Decision / action" onchange="window._xaPf(${k},'decision',this.value)" aria-label="Decision">
      <div class="sp-2"><input value="${esc(p.owner)}" placeholder="Owner" list="saNames" onchange="window._xaPf(${k},'owner',this.value)" aria-label="Owner"><input type="date" value="${esc(p.due)}" onchange="window._xaPf(${k},'due',this.value)" aria-label="Due"></div>
      <button type="button" class="sp-btn ghost" onclick="window._xaPtDel(${k})">Remove point</button></fieldset>`).join('')}
    <button type="button" class="sp-btn ghost" onclick="window._xaPtAdd()">+ Point</button>`;
}
const _mnRe = () => { const b = document.getElementById('saMnBody'); if (b) b.innerHTML = _mnForm(); };
window._xaMf = (k, v) => { _mn[k] = k === 'attendees' ? v.split(',').map(x => x.trim()).filter(Boolean) : v; };
window._xaPf = (k, f, v) => { _mn.points[k][f] = v; };
window._xaPtAdd = () => { _mn.points.push({ id: uid('pt'), text: '', decision: '', owner: '', due: '', status: 'Open' }); _mnRe(); };
window._xaPtDel = k => { _mn.points.splice(k, 1); _mnRe(); };
window._xaMnSave = function () {
  _mn.points = _mn.points.filter(p => String(p.text || p.decision || '').trim());
  if (!String(_mn.title || '').trim()) { showToast('Give the meeting a title', 'error'); return; }
  if (!_mn.points.length) { showToast('Add at least one point', 'error'); return; }
  const list = arr('meetingMinutes'), i = list.findIndex(x => x.id === _mn.id);
  if (i >= 0) list[i] = { ..._mn, updatedAt: new Date().toISOString() };
  else list.push({ ..._mn, mnNo: nextNo(list.filter(x => x.projectId === pid()), 'MOM-', 'mnNo'), by: who(), at: new Date().toISOString() });
  saveAllData(); closeFormModal(); showToast('Minutes saved'); _re();
};
window._xaPtDone = function (mid, ptId) {
  const m = arr('meetingMinutes').find(x => x.id === mid), p = m?.points?.find(x => x.id === ptId); if (!p) return;
  p.status = 'Done'; p.doneAt = new Date().toISOString(); p.doneBy = who(); saveAllData(); showToast('Action done'); _re();
};
window._xaMnPdf = async function (id) {
  const m = arr('meetingMinutes').find(x => x.id === id); if (!m) return;
  const { jsPDF } = window.jspdf || {}; if (!jsPDF) { showToast('PDF library not loaded', 'error'); return; }
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 14; try { y = getCompanyHeaderForPDF(doc) || 14; } catch {}
  doc.setFontSize(12); doc.setFont(undefined, 'bold'); doc.text(`Minutes of meeting ${m.mnNo} - ${m.title}`, 14, y); y += 5;
  doc.setFontSize(9); doc.setFont(undefined, 'normal');
  const att = doc.splitTextToSize(`Project: ${proj().name || ''}   Date: ${m.date}   Attendees: ${(m.attendees || []).join(', ')}`, 180); doc.text(att, 14, y); y += att.length * 4 + 2;
  doc.autoTable({ startY: y, head: [['#', 'Discussed', 'Decision / action', 'Owner', 'Due', 'Status']], styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, columnStyles: { 0: { cellWidth: 8 }, 3: { cellWidth: 24 }, 4: { cellWidth: 20 }, 5: { cellWidth: 16 } },
    body: (m.points || []).map((p, k) => [k + 1, p.text || '', p.decision || '', p.owner || '', p.due || '', p.status || 'Open']) });
  const py = doc.lastAutoTable.finalY + 14; doc.text('Recorded by: ' + (m.by || ''), 14, py); doc.text('Signature: ____________________', 110, py);
  await mobileSavePDF(doc, `${m.mnNo}_${m.date}.pdf`);
};
