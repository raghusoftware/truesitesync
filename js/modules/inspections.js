/**
 * inspections.js — Project → ✅ Inspections: checklists and hold-point inspections.
 *
 *   Inspections  request an inspection on a planning task (stage, checklist, wanted on, hold point)
 *                → the inspector fills the checklist → Approve / Reject (reason). While a hold point
 *                is not approved, the task shows "⛔ On hold" in Scheduling and Today's work warns.
 *   Checklists   fill any checklist: activity quality checks, the daily safety walk, task checklists.
 *                Each item OK / Fail / N/A with a note and a stamped photo (date · time · GPS).
 *   Templates    built-in + your own (add items, mark mandatory / photo needed).
 *
 * Data (synced): inspections, checklistRuns, checklistTemplates (company-wide).
 * Rules: checklistCalc.js (pure, tested). Photos: sitePhoto.js.
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { KINDS, allTemplates, nextNo, runResult, holdState, safetyDays } from './checklistCalc.js?v=1.0.0';
import { takeSitePhoto } from './sitePhoto.js?v=1.0.0';
import { getCurrentUser, isCurrentUserAdmin, hasAccess } from './rbac.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const canApprove = () => { try { return !!isCurrentUserAdmin() || hasAccess('inspectApproveAction'); } catch { return true; } };
const tpls = () => allTemplates(state.checklistTemplates);
const tplById = id => tpls().find(t => t.id === id);
const acts = () => (state.planActivities || []).filter(a => a.projectId === pid());
const actName = id => acts().find(a => a.id === id)?.name || '';
const locName = id => (state.planLocations || []).find(l => l.id === id)?.name || '';
const ins = () => arr('inspections').filter(x => x.projectId === pid() && !x.deleted).sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
const runs = () => arr('checklistRuns').filter(x => x.projectId === pid() && !x.deleted).sort((a, b) => String(b.date + b.at).localeCompare(String(a.date + a.at)));
const BADGE = { Requested: '', Approved: 'ok', Rejected: 'bad', Pass: 'ok', Fail: 'bad', Incomplete: '', Draft: '' };

let _tab = 'ins';
const _re = () => window.renderInspections?.();

export function renderInspections() {
  const root = document.getElementById('insRoot'); if (!root) return;
  if (!pid()) { root.innerHTML = '<div class="sp"><div class="sp-empty"><b>Open a project first</b></div></div>'; return; }
  const open = ins().filter(x => x.status === 'Requested').length;
  const tab = (k, l, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._inTab('${k}')">${l}${n ? `<span>${n}</span>` : ''}</button>`;
  root.innerHTML = `<div class="sp"><header class="sp-head"><div><h2>Inspections &amp; Checklists</h2><small>${esc(proj().name || '')}</small></div></header>
    ${_safetyStrip()}
    <div class="sp-tabs pk-tabs3" role="tablist">${tab('ins', 'Inspections', open)}${tab('runs', 'Checklists', runs().length)}${tab('tpl', 'Templates')}</div>
    ${_tab === 'runs' ? _runsView() : _tab === 'tpl' ? _tplView() : _insView()}</div>`;
}
window.renderInspections = renderInspections;
window._inTab = t => { _tab = t; _re(); };
window._inOpen = (tab) => { if (tab) _tab = tab; window.switchView?.('inspectView'); };

function _safetyStrip() {
  const d = safetyDays(arr('checklistRuns'), { projectId: pid(), today: today(), days: 7 });
  const doneToday = d.at(-1).done;
  return `<div class="sp-card in-safe"><div class="sp-card-t"><b>🦺 Daily safety walk</b><span class="sp-badge ${doneToday ? (d.at(-1).fail ? 'bad' : 'ok') : 'bad'}">${doneToday ? (d.at(-1).fail ? 'Done · issues found' : 'Done today') : 'Not done today'}</span></div>
    <div class="in-dots" aria-label="Last 7 days">${d.map(x => `<i class="${x.done ? (x.fail ? 'f' : 'y') : ''}" title="${x.date}">${new Date(x.date + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'narrow' })}</i>`).join('')}</div>
    ${doneToday ? '' : `<button type="button" class="sp-btn" onclick="window._inRun('bt_safety')">Start today's safety walk</button>`}</div>`;
}

// ── Inspections ──────────────────────────────────────────────────────────────
function _insView() {
  const list = ins();
  const card = x => {
    const r = x.runId ? arr('checklistRuns').find(y => y.id === x.runId) : null;
    return `<article class="sp-card"><div class="sp-card-t"><b>${esc(x.refNo)} · ${esc(x.stage || 'Inspection')}</b><span class="sp-badge ${BADGE[x.status] || ''}">${esc(x.status)}</span></div>
      <small>${x.activityId ? `🔨 ${esc(actName(x.activityId))} · ` : ''}${x.locationId ? `📍 ${esc(locName(x.locationId))} · ` : ''}wanted ${nice(x.wantedOn)}${x.hold ? ' · ⛔ hold point' : ''}</small>
      <small>Requested by ${esc(x.requestedBy || '—')} ${nice(x.requestedAt)}${x.decidedBy ? ` · ${x.status} by ${esc(x.decidedBy)} ${nice(x.decidedAt)}` : ''}</small>
      ${r ? `<small>Checklist: ${esc(r.templateName)} · ${r.result?.score ?? 0}% · ${r.result?.fails ?? 0} failed</small>` : ''}
      ${x.note ? `<p class="sp-note">${esc(x.note)}</p>` : ''}
      <div class="pr-actions">${x.status !== 'Approved' ? `<button type="button" class="sp-btn" onclick="window._inInspect('${x.id}')">${r ? 'Re-inspect' : 'Inspect'}</button>` : ''}
        ${r ? `<button type="button" class="sp-btn ghost" onclick="window._inPdf('${r.id}')">📄 PDF</button>` : ''}
        ${x.status === 'Requested' && r && canApprove() ? `<button type="button" class="sp-btn ghost" onclick="window._inDecide('${x.id}','Approved')">✓ Approve</button><button type="button" class="sp-btn ghost" onclick="window._inDecide('${x.id}','Rejected')">✕ Reject</button>` : ''}
        ${x.status === 'Rejected' ? `<button type="button" class="sp-btn ghost" onclick="window._inReopen('${x.id}')">Ask again</button>` : ''}</div></article>`;
  };
  return `<button type="button" class="sp-btn wide" onclick="window._inRequest()">+ Request inspection</button>
    <p class="sp-note">A hold point stops the task: it shows "On hold" in Scheduling and Today's work until the inspection is approved.</p>
    ${list.length ? `<div class="sp-list">${list.map(card).join('')}</div>` : '<div class="sp-empty"><b>No inspections yet</b><span>Request one before covering work — e.g. reinforcement before concreting.</span></div>'}`;
}
window._inRequest = function (actId) {
  const leaves = acts().filter(a => !acts().some(c => c.parentId === a.id));
  const q = tpls().filter(t => t.kind === 'quality');
  const a0 = actId ? acts().find(a => a.id === actId) : null;
  const pick = a0 ? (q.find(t => t.trade && t.trade === a0.trade) || q[0]) : q[0];
  openFormModal('Request inspection', `<div class="sp-form">
    <label class="sp-f">Task<select id="inAct" onchange="window._inActPick()"><option value="">— No task (general) —</option>${leaves.map(a => `<option value="${a.id}" ${a.id === actId ? 'selected' : ''}>${esc(a.name)}${locName(a.locationId) ? ' · ' + esc(locName(a.locationId)) : ''}</option>`).join('')}</select></label>
    <label class="sp-f">Stage / what to inspect<input id="inStage" placeholder="e.g. Reinforcement before concreting" value="${a0 ? 'Before covering — ' + esc(a0.name) : ''}"></label>
    <label class="sp-f">Checklist<select id="inTpl">${q.map(t => `<option value="${t.id}" ${t.id === pick?.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
    <label class="sp-f">Wanted on<input id="inWant" type="date" value="${today()}"></label>
    <label class="pk-chk"><input id="inHold" type="checkbox" checked> Hold point — the task waits until this is approved</label>
    <label class="sp-f">Note (optional)<input id="inNote" placeholder="e.g. Drawing S-104 rev C"></label></div>`,
  { grid: 1, width: 480, onSave: 'window._inRequestSave()', saveLabel: 'Request' });
};
window._inActPick = () => { const a = acts().find(x => x.id === document.getElementById('inAct').value); if (!a) return; const st = document.getElementById('inStage'); if (!st.value) st.value = 'Before covering — ' + a.name; const t = tpls().find(x => x.kind === 'quality' && x.trade === a.trade); if (t) document.getElementById('inTpl').value = t.id; };
window._inRequestSave = function () {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const stage = v('inStage'); if (!stage) { showToast('Say what is to be inspected', 'error'); return; }
  const a = acts().find(x => x.id === v('inAct'));
  const rec = { id: uid('ins'), refNo: nextNo(arr('inspections').filter(x => x.projectId === pid())), projectId: pid(), activityId: a?.id || '', locationId: a?.locationId || '', stage, templateId: v('inTpl'),
    wantedOn: v('inWant'), hold: !!document.getElementById('inHold')?.checked, note: v('inNote'), status: 'Requested', requestedBy: who(), requestedAt: new Date().toISOString() };
  arr('inspections').push(rec); saveAllData(); closeFormModal();
  try { window.notifyOwners?.({ type: 'inspection', title: `Inspection requested · ${rec.refNo}`, body: `${stage} · ${proj().name || ''}`, data: { view: 'inspectView' } }); } catch {}
  showToast(`${rec.refNo} requested`); _tab = 'ins'; _re();
};
window._inInspect = function (id) { const x = arr('inspections').find(y => y.id === id); if (x) window._inRun(x.templateId, { inspectionId: id, activityId: x.activityId, locationId: x.locationId }); };
window._inDecide = function (id, status) {
  const x = arr('inspections').find(y => y.id === id); if (!x) return;
  if (!canApprove()) { showToast('You cannot approve inspections', 'error'); return; }
  const r = arr('checklistRuns').find(y => y.id === x.runId);
  let note = '';
  if (status === 'Rejected') { note = prompt('Why is it rejected? (what must be fixed)') || ''; if (!note.trim()) { showToast('Give a reason to reject', 'error'); return; } }
  else if (r?.status === 'Fail' && !confirm('The checklist has failed items. Approve anyway?')) return;
  Object.assign(x, { status, decidedBy: who(), decidedAt: new Date().toISOString(), note: note || x.note, log: [...(x.log || []), { status, by: who(), at: new Date().toISOString(), note }] });
  saveAllData(); showToast(`${x.refNo} ${status.toLowerCase()}`); _re();
};
window._inReopen = function (id) { const x = arr('inspections').find(y => y.id === id); if (!x) return; x.status = 'Requested'; x.requestedAt = new Date().toISOString(); x.log = [...(x.log || []), { status: 'Requested', by: who(), at: x.requestedAt }]; saveAllData(); _re(); };

// ── Checklists ───────────────────────────────────────────────────────────────
function _runsView() {
  const list = runs();
  const groups = Object.entries(KINDS).map(([k, l]) => `<optgroup label="${l}">${tpls().filter(t => t.kind === k).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>`).join('');
  return `<div class="sp-2"><select id="inNewTpl" aria-label="Checklist to fill">${groups}</select><button type="button" class="sp-btn" onclick="window._inRun(document.getElementById('inNewTpl').value)">+ Fill checklist</button></div>
    ${list.length ? `<div class="sp-list">${list.map(r => `<article class="sp-card"><div class="sp-card-t"><b>${esc(r.templateName)}</b><span class="sp-badge ${BADGE[r.status] || ''}">${esc(r.status)}</span></div>
      <small>${KINDS[r.kind] || ''} · ${nice(r.date)} · ${esc(r.by || '')}${r.activityId ? ` · 🔨 ${esc(actName(r.activityId))}` : ''}${r.locationId ? ` · 📍 ${esc(locName(r.locationId))}` : ''}</small>
      <small>${r.result?.score ?? 0}% OK · ${r.result?.fails ?? 0} failed · ${r.answers.filter(a => a.photo).length} photo${r.answers.filter(a => a.photo).length === 1 ? '' : 's'}</small>
      <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._inView('${r.id}')">View</button><button type="button" class="sp-btn ghost" onclick="window._inPdf('${r.id}')">📄 PDF</button></div></article>`).join('')}</div>`
      : '<div class="sp-empty"><b>No checklists filled yet</b><span>Pick one above — quality checks by activity, the daily safety walk or your own.</span></div>'}`;
}
let _run = null;
window._inRun = function (tplId, link = {}) {
  const t = tplById(tplId); if (!t) { showToast('Checklist not found', 'error'); return; }
  const prev = link.inspectionId ? arr('checklistRuns').filter(r => r.inspectionId === link.inspectionId).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] : null;
  _run = { id: uid('ckr'), projectId: pid(), templateId: t.id, templateName: t.name, kind: t.kind, date: today(), activityId: link.activityId || '', locationId: link.locationId || '', inspectionId: link.inspectionId || '',
    answers: t.items.map(i => { const p = prev?.answers.find(a => a.itemId === i.id); return { itemId: i.id, text: i.text, result: p?.result === 'fail' ? '' : (p?.result || ''), note: p?.result === 'fail' ? p.note : '', photo: '' }; }) };
  const leaves = acts().filter(a => !acts().some(c => c.parentId === a.id));
  openFormModal(t.name, `<div class="sp-form">
    ${t.kind !== 'safety' && !link.inspectionId ? `<label class="sp-f">Task (optional)<select id="inRunAct"><option value="">—</option>${leaves.map(a => `<option value="${a.id}" ${a.id === _run.activityId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>` : ''}
    <div class="in-items" id="inItems">${_itemsHtml(t)}</div>
    <p class="sp-check" id="inRunMsg" role="status" aria-live="polite"></p></div>`, { grid: 1, width: 560, onSave: 'window._inRunSave()' });
  _runMsg();
};
function _itemsHtml(t) {
  return t.items.map((i, k) => { const a = _run.answers[k]; const b = (v, l) => `<button type="button" class="in-r ${v}${a.result === v ? ' on' : ''}" aria-pressed="${a.result === v}" onclick="window._inSet(${k},'${v}')">${l}</button>`;
    return `<div class="in-it${a.result === 'fail' ? ' fail' : ''}"><p>${k + 1}. ${esc(i.text)}${i.mandatory ? ' <em>*</em>' : ''}${i.photo ? ' <small>📷 photo</small>' : ''}</p>
      <div class="in-rs">${b('ok', 'OK')}${b('fail', 'Fail')}${b('na', 'N/A')}
        <label class="sp-btn ghost in-ph">${a.photo ? '📷 ✓' : '📷'}<input type="file" accept="image/*" capture="environment" class="sr-only" onchange="window._inPhoto(${k},this)"></label></div>
      ${a.result === 'fail' || a.note ? `<input class="in-note" placeholder="What is wrong / action" value="${esc(a.note)}" onchange="window._inNote(${k},this.value)">` : ''}
      ${a.photo ? `<img class="in-img" src="${a.photo}" alt="Photo for item ${k + 1}">` : ''}</div>`; }).join('');
}
const _redraw = () => { const t = tplById(_run.templateId); const el = document.getElementById('inItems'); if (el && t) el.innerHTML = _itemsHtml(t); _runMsg(); };
window._inSet = (k, v) => { _run.answers[k].result = _run.answers[k].result === v ? '' : v; _redraw(); };
window._inNote = (k, v) => { _run.answers[k].note = v; };
window._inPhoto = async (k, el) => {
  const f = el.files?.[0]; if (!f) return;
  try { _run.answers[k].photo = await takeSitePhoto(f, { project: proj().name || '', note: _run.templateName, user: who() }); _redraw(); } catch { showToast('Could not read that photo', 'error'); }
};
function _runMsg() {
  const el = document.getElementById('inRunMsg'); if (!el) return;
  const r = runResult(tplById(_run.templateId), _run.answers);
  el.className = 'sp-check' + (r.status === 'Pass' ? ' ok' : r.status === 'Fail' ? ' bad' : '');
  el.textContent = `${r.done} of ${r.total} answered · ${r.status}${r.missing.length ? ` · ${r.missing.length} required left` : ''}${r.needPhoto.length ? ` · ${r.needPhoto.length} photo${r.needPhoto.length === 1 ? '' : 's'} needed` : ''}`;
}
window._inRunSave = function () {
  const t = tplById(_run.templateId), r = runResult(t, _run.answers);
  if (r.missing.length) { showToast(`Answer the required items (${r.missing.length} left)`, 'error'); return; }
  if (r.needPhoto.length) { showToast(`Add the photo for: ${r.needPhoto[0].text}`, 'error'); return; }
  const noNote = _run.answers.find(a => a.result === 'fail' && !String(a.note || '').trim());
  if (noNote) { showToast('Say what is wrong for each failed item', 'error'); return; }
  const actSel = document.getElementById('inRunAct');
  if (actSel) { _run.activityId = actSel.value; _run.locationId = acts().find(a => a.id === actSel.value)?.locationId || ''; }
  const rec = { ..._run, status: r.status, result: { score: r.score, fails: r.fails.length }, by: who(), at: new Date().toISOString() };
  arr('checklistRuns').push(rec);
  if (rec.inspectionId) { const x = arr('inspections').find(y => y.id === rec.inspectionId); if (x) { x.runId = rec.id; x.inspectedBy = who(); x.inspectedAt = rec.at; if (x.status === 'Rejected') x.status = 'Requested'; } }
  if (rec.kind === 'safety' && r.status === 'Fail') { try { window.notifyOwners?.({ type: 'safety', title: 'Safety walk: issues found', body: `${r.fails.length} item(s) failed · ${proj().name || ''}`, data: { view: 'inspectView' } }); } catch {} }
  saveAllData(); closeFormModal(); showToast(`Checklist saved · ${r.status}`);
  _tab = rec.inspectionId ? 'ins' : 'runs'; _run = null; _re();
};
window._inView = function (id) {
  const r = arr('checklistRuns').find(x => x.id === id); if (!r) return;
  openFormModal(r.templateName, `<div class="sp-form"><p class="sp-note">${nice(r.date)} · ${esc(r.by || '')} · <b>${esc(r.status)}</b> · ${r.result?.score ?? 0}% OK</p>
    ${r.answers.map((a, k) => `<div class="in-it${a.result === 'fail' ? ' fail' : ''}"><p>${k + 1}. ${esc(a.text)}</p><b class="in-ans ${a.result}">${{ ok: 'OK', fail: 'Fail', na: 'N/A' }[a.result] || '—'}</b>${a.note ? `<small>${esc(a.note)}</small>` : ''}${a.photo ? `<img class="in-img" src="${a.photo}" alt="Photo">` : ''}</div>`).join('')}</div>`,
  { grid: 1, width: 560, saveLabel: 'Close', onSave: 'window.closeFormModal()' });
};
window._inPdf = async function (id) {
  const r = arr('checklistRuns').find(x => x.id === id); if (!r) return;
  const { jsPDF } = window.jspdf || {}; if (!jsPDF) { showToast('PDF library not loaded', 'error'); return; }
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 14; try { y = getCompanyHeaderForPDF(doc) || 14; } catch {}
  const x = r.inspectionId ? arr('inspections').find(i => i.id === r.inspectionId) : null;
  doc.setFontSize(12); doc.setFont(undefined, 'bold'); doc.text(`${x ? x.refNo + ' - ' : ''}${r.templateName}`, 14, y); y += 5;
  doc.setFontSize(9); doc.setFont(undefined, 'normal');
  doc.text([`Project: ${proj().name || ''}   Date: ${r.date}   By: ${r.by || ''}`, `${r.activityId ? 'Task: ' + actName(r.activityId) + '   ' : ''}${r.locationId ? 'Location: ' + locName(r.locationId) + '   ' : ''}Result: ${r.status} (${r.result?.score ?? 0}% OK)`, ...(x ? [`Inspection: ${x.stage} - ${x.status}${x.decidedBy ? ' by ' + x.decidedBy : ''}`] : [])], 14, y); y += x ? 14 : 10;
  doc.autoTable({ startY: y, head: [['#', 'Check', 'Result', 'Remarks']], styles: { fontSize: 8 }, headStyles: { fillColor: [30, 41, 59] }, columnStyles: { 0: { cellWidth: 8 }, 2: { cellWidth: 16 } },
    body: r.answers.map((a, k) => [k + 1, a.text, { ok: 'OK', fail: 'FAIL', na: 'N/A' }[a.result] || '-', a.note || '']) });
  let py = doc.lastAutoTable.finalY + 6;
  for (const a of r.answers.filter(a => a.photo)) { if (py > 230) { doc.addPage(); py = 14; } try { doc.addImage(a.photo, 'JPEG', 14, py, 60, 45); doc.setFontSize(8); doc.text(doc.splitTextToSize(a.text, 110), 78, py + 4); py += 50; } catch {} }
  if (py > 250) { doc.addPage(); py = 20; }
  doc.setFontSize(9); doc.text('Checked by: ____________________', 14, py + 12); doc.text('Approved by: ____________________', 110, py + 12);
  await mobileSavePDF(doc, `${x ? x.refNo + '_' : ''}${r.templateName.replace(/[^\w]+/g, '_')}_${r.date}.pdf`);
};

// ── Templates ───────────────────────────────────────────────────────────────
function _tplView() {
  return `<button type="button" class="sp-btn wide" onclick="window._inTpl()">+ New checklist template</button>
    ${Object.entries(KINDS).map(([k, l]) => `<h3 class="pk-h">${l}</h3><div class="sp-list">${tpls().filter(t => t.kind === k).map(t => `<article class="sp-card"><div class="sp-card-t"><b>${esc(t.name)}</b>${t.builtIn ? '<span class="sp-badge">Built-in</span>' : ''}</div>
      <small>${t.items.length} items · ${t.items.filter(i => i.mandatory).length} required${t.trade ? ' · ' + esc(t.trade) : ''}</small>
      <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._inTpl('${t.id}')">${t.builtIn ? 'Copy & edit' : 'Edit'}</button><button type="button" class="sp-btn ghost" onclick="window._inRun('${t.id}')">Fill</button></div></article>`).join('') || '<p class="sp-note">None.</p>'}</div>`).join('')}`;
}
let _td = null;
window._inTpl = function (id) {
  const src = id ? tplById(id) : null;
  _td = src ? { id: src.builtIn ? uid('ckt') : src.id, name: src.builtIn ? src.name + ' (ours)' : src.name, kind: src.kind, trade: src.trade || '', items: src.items.map(i => ({ ...i })) } : { id: uid('ckt'), name: '', kind: 'quality', trade: '', items: [] };
  openFormModal(src && !src.builtIn ? 'Edit template' : 'New template', `<div class="sp-form" id="inTplBody">${_tplForm()}</div>`, { grid: 1, width: 560, onSave: 'window._inTplSave()' });
};
function _tplForm() {
  return `<label class="sp-f">Name<input id="inTN" value="${esc(_td.name)}" onchange="window._inTd('name',this.value)"></label>
    <div class="sp-2"><label class="sp-f">Type<select onchange="window._inTd('kind',this.value)">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${_td.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="sp-f">Trade (optional)<input value="${esc(_td.trade)}" placeholder="e.g. Tile Work" onchange="window._inTd('trade',this.value)"></label></div>
    <div class="sp-f"><span>Items</span>${_td.items.map((i, k) => `<div class="in-ti"><input value="${esc(i.text)}" placeholder="Check item" onchange="window._inTi(${k},'text',this.value)" aria-label="Item ${k + 1}">
      <label><input type="checkbox" ${i.mandatory ? 'checked' : ''} onchange="window._inTi(${k},'mandatory',this.checked)"> Required</label><label><input type="checkbox" ${i.photo ? 'checked' : ''} onchange="window._inTi(${k},'photo',this.checked)"> Photo</label>
      <button type="button" class="sp-btn ghost" onclick="window._inTiDel(${k})" aria-label="Remove item">✕</button></div>`).join('')}
      <button type="button" class="sp-btn ghost" onclick="window._inTiAdd()">+ Item</button></div>`;
}
const _tdRe = () => { const b = document.getElementById('inTplBody'); if (b) b.innerHTML = _tplForm(); };
window._inTd = (k, v) => { _td[k] = v; };
window._inTi = (k, f, v) => { _td.items[k][f] = v; };
window._inTiAdd = () => { _td.items.push({ id: uid('i'), text: '' }); _tdRe(); document.querySelector('#inTplBody .in-ti:last-of-type input')?.focus(); };
window._inTiDel = k => { _td.items.splice(k, 1); _tdRe(); };
window._inTplSave = function () {
  _td.name = (document.getElementById('inTN')?.value || _td.name).trim();
  _td.items = _td.items.filter(i => String(i.text || '').trim());
  if (!_td.name) { showToast('Name the template', 'error'); return; }
  if (!_td.items.length) { showToast('Add at least one item', 'error'); return; }
  const list = arr('checklistTemplates'), ex = list.find(t => t.id === _td.id);
  if (ex) Object.assign(ex, _td, { updatedAt: new Date().toISOString() }); else list.push({ ..._td, createdAt: new Date().toISOString(), createdBy: who() });
  saveAllData(); closeFormModal(); showToast('Template saved'); _re();
};

// ── Hold points for other screens (Scheduling, Today's work) ────────────────
/** { state, blocked, last } for a planning task. */
export const taskHold = activityId => holdState(activityId, state.inspections || []);
window.inTaskHold = taskHold;
