/**
 * delayLog.js — Issue, Change & Delay register with Meetings and a report (Issues screen →
 * "Delays & Changes"; also its own Project Home tile).
 *
 *   Register   log a Delay / Change in Work / Client Change / Site Issue / Extra Work — standalone,
 *              or from a Location activity or the Daily Report (project, location, activity and date
 *              filled in). Reason + who caused it, impact (days / hours / cost), whether it was
 *              discussed (with whom, when, how, what), remarks with references, and a status.
 *              Each item shows its whole history — discussions, meetings, decisions — on one screen.
 *   Meetings   a meeting (title, date, location, attendees) pulls in open items or adds new ones;
 *              each gets a Management Action / Decision with notes, an Action Owner and Due Date and
 *              a status. The decision is written onto the item itself (no retyping).
 *   Report     filter by location, dates, type, reason, status → on screen and as an A4 PDF
 *              (jsPDF + autotable, the app letterhead) with a meeting / sign-off block.
 *
 * Data (synced like every collection): delayItems, meetings. Rules: delayLogCalc.js (tested).
 */
import { state, saveAllData, keepOnly } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, getPdfCurrency } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import { TYPES, REASONS, INITIATORS, DISCUSSED_WITH, MODES, STATUSES, ACTIONS, nextRef, impactLabel, filterItems, totals, linkToMeeting, applyDecision, lastDecision, isOpen } from './delayLogCalc.js?v=1.0.0';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const pid = () => state.currentProjectId || null;
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const arr = k => (state[k] || (state[k] = []));
const items = () => arr('delayItems').filter(x => x.projectId === pid());
const itemById = id => arr('delayItems').find(x => x.id === id);
const meetings = () => arr('meetings').filter(x => x.projectId === pid()).sort((a, b) => String(b.date).localeCompare(String(a.date)));
const mtById = id => arr('meetings').find(x => x.id === id);
const locs = () => arr('planLocations').filter(l => l.projectId === pid());
const locName = id => arr('planLocations').find(l => l.id === id)?.name || '';
const actName = id => arr('planActivities').find(a => a.id === id)?.name || '';
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const hpd = () => N(proj().planHoursPerDay) || 8;
const money = v => N(v) ? '₹' + Math.round(N(v)).toLocaleString('en-IN') : '';
const ST_CLS = { Open: 'bad', 'Discussed in Meeting': '', 'Decision Taken': 'ok', Closed: 'done' };

let _tab = 'register', _itemId = null, _mtId = null;
const _reg = { status: 'open', q: '' };
const _rf = { locationId: '', from: '', to: '', type: '', reasonCat: '', status: '' };
const _re = () => { const r = document.getElementById('dlRoot'); if (r && window._isAreaNow?.() === 'delays') renderDelayLog(r); };

/** Back inside Delays & Changes: item / meeting detail → its list. true = handled. */
window._dlBack = function () {
  if (window.__currentViewId !== 'issuesView' || window._isAreaNow?.() !== 'delays') return false;
  if (_itemId) { _itemId = null; _re(); return true; }
  if (_mtId) { _mtId = null; _re(); return true; }
  return false;
};
window._dlTab = t => { _tab = t; _itemId = null; _mtId = null; _re(); };
window._dlReg = (k, v) => { _reg[k] = v; _re(); };
window._dlRf = (k, v) => { _rf[k] = v; _re(); };
window._dlOpenItem = id => { _itemId = id; _re(); window.scrollTo?.(0, 0); };
window._dlOpenMt = id => { _mtId = id; _itemId = null; _re(); window.scrollTo?.(0, 0); };

export function renderDelayLog(root) {
  if (_itemId && !itemById(_itemId)) _itemId = null;
  if (_mtId && !mtById(_mtId)) _mtId = null;
  const tab = (k, label, n) => `<button type="button" role="tab" aria-selected="${_tab === k}" class="sp-tab${_tab === k ? ' on' : ''}" onclick="window._dlTab('${k}')">${label}${n != null ? `<span>${n}</span>` : ''}</button>`;
  const body = _itemId ? _itemView(itemById(_itemId)) : _tab === 'meetings' ? (_mtId ? _mtView(mtById(_mtId)) : _mtList()) : _tab === 'report' ? _reportView() : _registerView();
  root.innerHTML = `<div class="sp dl">
    <div class="sp-tabs dl-tabs" role="tablist">${tab('register', 'Register', items().filter(isOpen).length)}${tab('meetings', 'Meetings', meetings().length)}${tab('report', 'Report')}</div>
    ${body}</div>`;
}
window.renderDelayLog = renderDelayLog;

// ── Register ─────────────────────────────────────────────────────────────────
function _card(it) {
  const d = lastDecision(it);
  const where = [locName(it.locationId), actName(it.activityId)].filter(Boolean).join(' · ');
  return `<button type="button" class="sp-card dl-card" onclick="window._dlOpenItem('${it.id}')">
    <div class="sp-card-t"><b>${esc(it.refNo)} · ${esc(it.title || it.type)}</b><span class="sp-badge ${ST_CLS[it.status || 'Open']}">${esc(it.status || 'Open')}</span>
      <small>${esc(it.type)} · ${nice(it.date)}${where ? ' · 📍 ' + esc(where) : ''}</small>
      <small>⏱ ${impactLabel(it)}${N(it.costImpact) ? ' · ' + money(it.costImpact) : ''} · ${esc(it.reasonCat || '—')} · by ${esc(it.initiator || '—')}</small>
      ${d ? `<small class="dl-dec">✔ ${esc(d.action)}${d.notes ? ' — ' + esc(d.notes) : ''}${d.owner ? ' · ' + esc(d.owner) : ''}</small>` : ''}</div></button>`;
}
function _registerView() {
  const list = filterItems(items(), { status: _reg.status === 'all' ? '' : _reg.status, q: _reg.q });
  const chip = (v, l) => `<button type="button" class="dl-chip${_reg.status === v ? ' on' : ''}" onclick="window._dlReg('status','${v}')">${l}</button>`;
  return `<header class="sp-head"><div><h2>Delays &amp; Changes</h2><small>${esc(proj().name || '')}</small></div>
      <button type="button" class="sp-btn" onclick="window._dlNew()">+ Log issue / delay</button></header>
    <div class="dl-bar">${chip('open', 'Open')}${chip('Closed', 'Closed')}${chip('all', 'All')}
      <input type="search" class="dl-search" placeholder="Search ref, title, drawing no…" value="${esc(_reg.q)}" onchange="window._dlReg('q',this.value)" aria-label="Search"></div>
    ${list.length ? `<div class="sp-list">${list.map(_card).join('')}</div>` : `<div class="sp-empty"><b>${items().length ? 'Nothing matches' : 'Nothing logged yet'}</b><span>Log delays, client changes, site issues and extra work as they happen — with why, who caused it and what was agreed.</span></div>`}`;
}

// ── Item form ────────────────────────────────────────────────────────────────
/** Open the form — ctx: { locationId, activityId, date, meetingId } fills what it knows. */
window._dlNew = function (ctx = {}) { _form(null, ctx); };
window._dlEdit = id => _form(itemById(id), {});
function _form(it, ctx) {
  if (!pid()) { showToast('Open a project first', 'error'); return; }
  const v = it || { type: 'Delay', date: ctx.date || today(), status: 'Open', locationId: ctx.locationId || '', activityId: ctx.activityId || '', discussed: false, discussion: {} };
  const dsc = v.discussion || {};
  const opt = (list, cur, blank) => (blank ? `<option value="">${blank}</option>` : '') + list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const users = [...new Set((state.rbacUsers || []).filter(u => u.active !== false).map(u => u.name).filter(Boolean))];
  openFormModal(it ? `Edit ${esc(it.refNo)}` : 'Log issue, change or delay', `<div class="sp-form" data-ctx='${esc(JSON.stringify({ id: it?.id || '', meetingId: ctx.meetingId || '', dprDate: ctx.date || v.dprDate || '' }))}' id="dlForm">
    <label class="sp-f">Type<select id="dlType">${opt(TYPES, v.type)}</select></label>
    <label class="sp-f">Short title<input id="dlTitle" value="${esc(v.title || '')}" placeholder="e.g. Client put lobby flooring on hold" enterkeyhint="next"></label>
    <div class="sp-2"><label class="sp-f">Date raised<input id="dlDate" type="date" value="${esc(v.date || today())}"></label>
      <label class="sp-f">Status<select id="dlStatus">${opt(STATUSES, v.status || 'Open')}</select></label></div>
    <div class="sp-2"><label class="sp-f">Location<select id="dlLoc" onchange="window._dlActOpts()"><option value="">— None —</option>${locs().map(l => `<option value="${l.id}" ${l.id === v.locationId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      <label class="sp-f">Activity<select id="dlAct" data-cur="${esc(v.activityId || '')}"></select></label></div>
    <fieldset class="sp-rows"><legend>Estimated impact</legend><div class="dl-3">
      <label class="sp-f">Days delayed<input id="dlDays" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.impactDays ?? '')}"></label>
      <label class="sp-f">Hours<input id="dlHours" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.impactHours ?? '')}"></label>
      <label class="sp-f">Cost (optional)<input id="dlCost" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.costImpact ?? '')}"></label></div></fieldset>
    <div class="sp-2"><label class="sp-f">Reason<select id="dlReason">${opt(REASONS, v.reasonCat || '', '— Select —')}</select></label>
      <label class="sp-f">Initiated / caused by<select id="dlInit">${opt(INITIATORS, v.initiator || '', '— Select —')}</select></label></div>
    <label class="sp-f">Why it happened<textarea id="dlWhy" rows="2" placeholder="Plain words — what happened and why">${esc(v.reason || '')}</textarea></label>
    <fieldset class="sp-rows"><legend>Discussed with anyone?</legend>
      <div class="sp-seg"><label><input type="radio" name="dlDisc" value="no" ${v.discussed ? '' : 'checked'} onchange="window._dlDisc()"><span>No</span></label><label><input type="radio" name="dlDisc" value="yes" ${v.discussed ? 'checked' : ''} onchange="window._dlDisc()"><span>Yes</span></label></div>
      <div id="dlDiscBox" ${v.discussed ? '' : 'hidden'} class="sp-form">
        <div class="dl-who">${DISCUSSED_WITH.map(w => `<label><input type="checkbox" value="${esc(w)}" ${(dsc.with || []).includes(w) ? 'checked' : ''}><span>${esc(w)}</span></label>`).join('')}</div>
        <div class="sp-2"><label class="sp-f">Date<input id="dlDiscDate" type="date" value="${esc(dsc.date || v.date || today())}"></label>
          <label class="sp-f">Mode<select id="dlDiscMode">${opt(MODES, dsc.mode || 'Site Meeting')}</select></label></div>
        <label class="sp-f">What was discussed<textarea id="dlDiscSum" rows="2" placeholder="e.g. Client confirmed hold till new tile sample is approved">${esc(dsc.summary || '')}</textarea></label></div></fieldset>
    <label class="sp-f">Remarks / what to note<textarea id="dlRemarks" rows="3" placeholder="Clear facts to put on record">${esc(v.remarks || '')}</textarea></label>
    <div class="sp-2"><label class="sp-f">Reference (message / drawing no.)<input id="dlRef" value="${esc(v.reference || '')}" placeholder="e.g. DWG-A-102 R2, WhatsApp 12 Jan"></label>
      <label class="sp-f">Photo / file note<input id="dlAttach" value="${esc(v.attachNote || '')}" placeholder="e.g. 3 photos in Drawings & Docs"></label></div>
    <datalist id="dlUsers">${users.map(u => `<option value="${esc(u)}">`).join('')}</datalist></div>`,
    { grid: 1, width: 560, onSave: 'window._dlSave()' });
  window._dlActOpts();
}
window._dlActOpts = function () {
  const sel = document.getElementById('dlAct'); if (!sel) return;
  const lid = document.getElementById('dlLoc')?.value, cur = sel.dataset.cur;
  const list = arr('planActivities').filter(a => a.projectId === pid() && (!lid || a.locationId === lid));
  sel.innerHTML = `<option value="">— None —</option>` + list.map(a => `<option value="${a.id}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
};
window._dlDisc = () => { document.getElementById('dlDiscBox').hidden = document.querySelector('input[name="dlDisc"]:checked')?.value !== 'yes'; };
window._dlSave = function () {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const ctx = JSON.parse(document.getElementById('dlForm').dataset.ctx || '{}');
  const title = v('dlTitle');
  if (!title) { showToast('Add a short title', 'error'); return; }
  const discussed = document.querySelector('input[name="dlDisc"]:checked')?.value === 'yes';
  const actId = v('dlAct');
  const data = {
    type: v('dlType'), title, date: v('dlDate') || today(), status: v('dlStatus') || 'Open',
    locationId: v('dlLoc') || (actId ? arr('planActivities').find(a => a.id === actId)?.locationId || '' : ''), activityId: actId,
    impactDays: N(v('dlDays')), impactHours: N(v('dlHours')), costImpact: N(v('dlCost')),
    reasonCat: v('dlReason'), reason: v('dlWhy'), initiator: v('dlInit'), discussed,
    discussion: discussed ? { with: [...document.querySelectorAll('.dl-who input:checked')].map(i => i.value), date: v('dlDiscDate'), mode: v('dlDiscMode'), summary: v('dlDiscSum') } : {},
    remarks: v('dlRemarks'), reference: v('dlRef'), attachNote: v('dlAttach'), updatedAt: new Date().toISOString(),
  };
  if (discussed && !data.discussion.with.length) { showToast('Tick who it was discussed with', 'error'); return; }
  let it = ctx.id && itemById(ctx.id);
  const at = new Date().toISOString();
  if (it) {
    const was = it.status;
    Object.assign(it, data);
    it.history = it.history || [];
    it.history.push({ at, by: who(), kind: 'edit', text: was !== it.status ? `Status ${was} → ${it.status}` : 'Details updated' });
  } else {
    it = { id: uid('idc'), refNo: nextRef(items()), projectId: pid(), dprDate: ctx.dprDate || '', decisions: [], history: [], ...data };
    window.stampCreate?.(it);
    it.history.push({ at, by: who(), kind: 'created', text: `Logged as ${it.type}${it.discussed ? ` · discussed with ${it.discussion.with.join(', ')} (${it.discussion.mode}, ${it.discussion.date})` : ''}` });
    arr('delayItems').push(it);
  }
  if (ctx.meetingId && mtById(ctx.meetingId)) linkToMeeting(it, mtById(ctx.meetingId), who(), at);
  saveAllData(); closeFormModal();
  showToast(`${it.refNo} saved${ctx.id || window.__currentViewId === 'issuesView' ? '' : ' — see Issues → Delays & Changes'}`, 'success');
  _re();
  if (window.__currentViewId === 'executionView') window.renderExecution?.();
};
window._dlDel = function (id) {
  const it = itemById(id); if (!it) return;
  if ((it.decisions || []).length && !confirm(`${it.refNo} has management decisions on record. Delete it anyway?`)) return;
  if (!(it.decisions || []).length && !confirm(`Delete ${it.refNo}?`)) return;
  arr('meetings').forEach(m => { if ((m.itemIds || []).includes(id)) m.itemIds = m.itemIds.filter(x => x !== id); });
  keepOnly('delayItems', x => x.id !== id); _itemId = null; saveAllData(); _re();
};

// ── Item detail: everything on one screen ────────────────────────────────────
function _row(label, val) { return val ? `<div class="dl-kv"><span>${label}</span><b>${val}</b></div>` : ''; }
function _itemView(it) {
  const d = it.discussion || {};
  const where = [locName(it.locationId), actName(it.activityId)].filter(Boolean).join(' · ');
  const decs = (it.decisions || []).slice().sort((a, b) => String(b.meetingDate).localeCompare(String(a.meetingDate)));
  const hist = (it.history || []).slice().reverse();
  return `<header class="sp-head"><div><h2>${esc(it.refNo)} · ${esc(it.title)}</h2><small>${esc(it.type)} · raised ${nice(it.date)}</small></div>
      <span class="sp-badge ${ST_CLS[it.status || 'Open']}">${esc(it.status || 'Open')}</span></header>
    <section class="sp-card dl-sec">
      ${_row('Location / activity', esc(where))}
      ${_row('Impact', esc(impactLabel(it)) + (N(it.costImpact) ? ' · ' + money(it.costImpact) : ''))}
      ${_row('Reason', esc(it.reasonCat))}${_row('Caused by', esc(it.initiator))}
      ${_row('Why', esc(it.reason))}
      ${_row('Remarks', esc(it.remarks))}${_row('Reference', esc(it.reference))}${_row('Photo / file', esc(it.attachNote))}
      ${it.dprDate ? _row('From Daily Report', nice(it.dprDate)) : ''}</section>
    <section class="sp-card dl-sec"><h3>Discussion</h3>${it.discussed ? `${_row('With', esc((d.with || []).join(', ')))}${_row('When / how', `${nice(d.date)} · ${esc(d.mode || '')}`)}${_row('Summary', esc(d.summary))}` : '<p class="dl-muted">Not discussed yet.</p>'}</section>
    <section class="sp-card dl-sec"><h3>Management decisions</h3>${decs.length ? decs.map(x => `<div class="dl-dec-row"><b>${esc(x.action || 'Decision')}</b><small>${nice(x.meetingDate)} · ${esc(x.meetingTitle || '')}</small>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}<small>${x.owner ? 'Owner: ' + esc(x.owner) : ''}${x.due ? ' · Due ' + nice(x.due) : ''}</small>
      ${mtById(x.meetingId) ? `<button type="button" class="dl-link" onclick="window._dlTab('meetings');window._dlOpenMt('${x.meetingId}')">Open meeting ›</button>` : ''}</div>`).join('') : '<p class="dl-muted">No decision yet — take it up in a meeting.</p>'}</section>
    <section class="sp-card dl-sec"><h3>History</h3><ol class="dl-hist">${hist.map(h => `<li><small>${new Date(h.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${esc(h.by || '')}</small><span>${esc(h.text)}</span></li>`).join('')}</ol></section>
    <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._dlEdit('${it.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._dlPdf(['${it.id}'])">📄 PDF</button><button type="button" class="sp-btn ghost danger" aria-label="Delete" onclick="window._dlDel('${it.id}')">🗑</button></div>`;
}

// ── Meetings ─────────────────────────────────────────────────────────────────
function _mtList() {
  const list = meetings();
  return `<header class="sp-head"><div><h2>Meetings</h2><small>Take up open items, record decisions, assign owners.</small></div>
      <button type="button" class="sp-btn" onclick="window._dlMtForm()">+ New meeting</button></header>
    ${list.length ? `<div class="sp-list">${list.map(m => {
      const its = (m.itemIds || []).map(itemById).filter(Boolean);
      const decided = its.filter(i => (i.decisions || []).some(d => d.meetingId === m.id)).length;
      return `<button type="button" class="sp-card dl-card" onclick="window._dlOpenMt('${m.id}')"><div class="sp-card-t"><b>${esc(m.title)}</b><small>🗓 ${nice(m.date)}${m.locationId ? ' · 📍 ' + esc(locName(m.locationId)) : ''}</small>
        <small>${its.length} item${its.length === 1 ? '' : 's'} · ${decided} decided${m.attendees ? ' · 👥 ' + esc(m.attendees) : ''}</small></div></button>`;
    }).join('')}</div>` : '<div class="sp-empty"><b>No meetings yet</b><span>Create one for your weekly site review or client meeting.</span></div>'}`;
}
window._dlMtForm = function (id) {
  const m = id ? mtById(id) : { date: today() };
  openFormModal(id ? 'Edit meeting' : 'New meeting', `<div class="sp-form">
    <label class="sp-f">Title<input id="dlMtTitle" value="${esc(m.title || '')}" placeholder="e.g. Weekly progress review"></label>
    <div class="sp-2"><label class="sp-f">Date<input id="dlMtDate" type="date" value="${esc(m.date || today())}"></label>
      <label class="sp-f">Location<select id="dlMtLoc"><option value="">Whole project</option>${locs().map(l => `<option value="${l.id}" ${l.id === m.locationId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label></div>
    <label class="sp-f">Project / site<input value="${esc(proj().name || '')}" disabled></label>
    <label class="sp-f">Attendees<input id="dlMtAtt" value="${esc(m.attendees || '')}" placeholder="e.g. Client – Mr. Shah, PM – Ravi, Sharma Tiles"></label></div>`,
    { grid: 1, width: 480, onSave: `window._dlMtSave('${id || ''}')` });
};
window._dlMtSave = function (id) {
  const v = k => (document.getElementById(k)?.value || '').trim();
  const title = v('dlMtTitle'); if (!title) { showToast('Give the meeting a title', 'error'); return; }
  const data = { title, date: v('dlMtDate') || today(), locationId: v('dlMtLoc'), attendees: v('dlMtAtt'), updatedAt: new Date().toISOString() };
  if (id) Object.assign(mtById(id), data);
  else { const m = { id: uid('mtg'), projectId: pid(), itemIds: [], ...data }; window.stampCreate?.(m); arr('meetings').push(m); _mtId = m.id; _tab = 'meetings'; }
  saveAllData(); closeFormModal(); _re();
};
window._dlMtDel = function (id) {
  const m = mtById(id); if (!m) return;
  if (!confirm('Delete this meeting? Decisions already written on the items stay on them.')) return;
  keepOnly('meetings', x => x.id !== id); _mtId = null; saveAllData(); _re();
};
function _mtView(m) {
  const its = (m.itemIds || []).map(itemById).filter(Boolean);
  const users = [...new Set((state.rbacUsers || []).filter(u => u.active !== false).map(u => u.name).filter(Boolean))];
  const blocks = its.map(it => {
    const d = (it.decisions || []).find(x => x.meetingId === m.id) || {};
    return `<article class="sp-card dl-mi" data-item="${it.id}">
      <div class="sp-card-t"><b>${esc(it.refNo)} · ${esc(it.title)}</b><span class="sp-badge ${ST_CLS[it.status || 'Open']}">${esc(it.status || 'Open')}</span>
        <small>${esc(it.type)} · ⏱ ${impactLabel(it)} · ${esc(it.reasonCat || '—')} · by ${esc(it.initiator || '—')}</small>
        ${it.remarks ? `<small>📝 ${esc(it.remarks)}</small>` : ''}${it.discussed ? `<small>💬 ${esc((it.discussion.with || []).join(', '))}: ${esc(it.discussion.summary || '')}</small>` : ''}</div>
      <div class="sp-form dl-decform">
        <div class="sp-2"><label class="sp-f">Management action<select data-f="action">${ACTIONS.map(a => `<option ${a === d.action ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
          <label class="sp-f">Status after<select data-f="status">${['Decision Taken', 'Closed', 'Discussed in Meeting'].map(s => `<option ${s === (d.action ? it.status : 'Decision Taken') ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
        <label class="sp-f">Decision notes<textarea data-f="notes" rows="2" placeholder="e.g. 3 days EOT approved; variation to be raised">${esc(d.notes || '')}</textarea></label>
        <div class="sp-2"><label class="sp-f">Action owner<input data-f="owner" list="dlUsers" value="${esc(d.owner || '')}" placeholder="Name"></label>
          <label class="sp-f">Due date<input data-f="due" type="date" value="${esc(d.due || '')}"></label></div>
        <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._dlDecide('${m.id}','${it.id}')">${d.action ? '✓ Update decision' : 'Save decision'}</button>
          ${d.action ? '' : `<button type="button" class="sp-btn ghost" onclick="window._dlUnlink('${m.id}','${it.id}')">Remove</button>`}<button type="button" class="sp-btn ghost" onclick="window._dlOpenItem('${it.id}')">History</button></div></div></article>`;
  }).join('');
  return `<header class="sp-head"><div><h2>${esc(m.title)}</h2><small>🗓 ${nice(m.date)}${m.locationId ? ' · 📍 ' + esc(locName(m.locationId)) : ' · Whole project'}</small>${m.attendees ? `<small>👥 ${esc(m.attendees)}</small>` : ''}</div>
      <div class="sp-head-a"><button type="button" class="sp-btn ghost sm" onclick="window._dlMtForm('${m.id}')">Edit</button><button type="button" class="sp-btn ghost sm danger" onclick="window._dlMtDel('${m.id}')">Delete</button></div></header>
    <div class="sp-card-a"><button type="button" class="sp-btn" onclick="window._dlPull('${m.id}')">⇣ Pull open items</button><button type="button" class="sp-btn ghost" onclick="window._dlNew({ meetingId: '${m.id}', locationId: '${m.locationId || ''}', date: '${m.date}' })">+ New item</button></div>
    <datalist id="dlUsers">${users.map(u => `<option value="${esc(u)}">`).join('')}</datalist>
    ${blocks ? `<div class="sp-list">${blocks}</div>` : '<div class="sp-empty"><b>No items on this meeting yet</b><span>Pull in the open issues, changes and delays to discuss.</span></div>'}
    ${its.length ? `<button type="button" class="sp-btn ghost wide" onclick="window._dlPdf(null,'${m.id}')">📄 Meeting report PDF</button>` : ''}`;
}
window._dlPull = function (mid) {
  const m = mtById(mid); if (!m) return;
  const open = filterItems(items(), { status: 'open', locationId: m.locationId || '' }).filter(it => !(m.itemIds || []).includes(it.id));
  openFormModal('Pull open items', open.length ? `<div class="sp-form"><div class="dl-pick">${open.map(it => `<label><input type="checkbox" value="${it.id}" checked><span><b>${esc(it.refNo)} · ${esc(it.title)}</b><small>${esc(it.type)} · ${nice(it.date)} · ⏱ ${impactLabel(it)} · ${esc(it.status || 'Open')}</small></span></label>`).join('')}</div></div>`
    : '<p class="sp-note">No other open items' + (m.locationId ? ' for this location' : '') + '.</p>',
    { grid: 1, width: 520, ...(open.length ? { onSave: `window._dlPullSave('${mid}')`, saveLabel: 'Add to meeting' } : {}) });
};
window._dlPullSave = function (mid) {
  const m = mtById(mid); const ids = [...document.querySelectorAll('.dl-pick input:checked')].map(i => i.value);
  const at = new Date().toISOString();
  ids.forEach(id => { const it = itemById(id); if (it) linkToMeeting(it, m, who(), at); });
  saveAllData(); closeFormModal(); _re();
  showToast(`${ids.length} item${ids.length === 1 ? '' : 's'} added to the meeting`, 'success');
};
window._dlDecide = function (mid, iid) {
  const m = mtById(mid), it = itemById(iid); if (!m || !it) return;
  const box = document.querySelector(`.dl-mi[data-item="${iid}"]`);
  const f = k => (box.querySelector(`[data-f="${k}"]`)?.value || '').trim();
  if (!f('notes') && !confirm('Save the decision without notes?')) return;
  applyDecision(it, m, { action: f('action'), notes: f('notes'), owner: f('owner'), due: f('due'), status: f('status') }, who());
  it.updatedAt = new Date().toISOString();
  saveAllData(); _re();
  showToast(`${it.refNo}: ${f('action')} — saved on the item`, 'success');
};
window._dlUnlink = function (mid, iid) {
  const m = mtById(mid); if (!m) return;
  m.itemIds = (m.itemIds || []).filter(x => x !== iid);
  const it = itemById(iid);
  if (it && it.status === 'Discussed in Meeting' && !(it.decisions || []).length && !arr('meetings').some(x => x.id !== mid && (x.itemIds || []).includes(iid))) it.status = 'Open';
  saveAllData(); _re();
};

// ── Report ───────────────────────────────────────────────────────────────────
function _reportView() {
  const list = filterItems(items(), _rf), t = totals(list, hpd());
  const sel = (k, label, opts) => `<label class="sp-f">${label}<select onchange="window._dlRf('${k}',this.value)"><option value="">All</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${_rf[k] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const rows = list.map(it => {
    const d = lastDecision(it), ds = it.discussion || {};
    return `<article class="sp-card dl-rep">
      <div class="sp-card-t"><b>${esc(it.refNo)} · ${esc(it.title)}</b><span class="sp-badge ${ST_CLS[it.status || 'Open']}">${esc(it.status || 'Open')}</span><small>${esc(it.type)} · ${nice(it.date)}</small></div>
      <dl class="dl-grid">
        <dt>Location / activity</dt><dd>${esc([locName(it.locationId), actName(it.activityId)].filter(Boolean).join(' · ') || '—')}</dd>
        <dt>Reason &amp; initiator</dt><dd>${esc(it.reasonCat || '—')} · ${esc(it.initiator || '—')}${it.reason ? `<br><small>${esc(it.reason)}</small>` : ''}</dd>
        <dt>Delay impact</dt><dd>${impactLabel(it)}${N(it.costImpact) ? ' · ' + money(it.costImpact) : ''}</dd>
        <dt>Discussed &amp; remarks</dt><dd>${it.discussed ? `${esc((ds.with || []).join(', '))} · ${esc(ds.mode || '')} ${nice(ds.date)}${ds.summary ? `<br><small>${esc(ds.summary)}</small>` : ''}` : 'Not discussed'}${it.remarks ? `<br><small>📝 ${esc(it.remarks)}</small>` : ''}${it.reference ? `<br><small>Ref: ${esc(it.reference)}</small>` : ''}</dd>
        <dt>Decision</dt><dd>${d ? `${esc(d.action)}${d.notes ? ' — ' + esc(d.notes) : ''}<br><small>${esc(d.meetingTitle || '')} · ${nice(d.meetingDate)}</small>` : '—'}</dd>
        <dt>Owner &amp; status</dt><dd>${esc(d?.owner || '—')}${d?.due ? ' · due ' + nice(d.due) : ''} · ${esc(it.status || 'Open')}</dd></dl></article>`;
  }).join('');
  return `<header class="sp-head"><div><h2>Issue &amp; Delay Report</h2><small>${esc(proj().name || '')}</small></div>
      <button type="button" class="sp-btn" onclick="window._dlPdf()" ${list.length ? '' : 'disabled'}>📄 PDF</button></header>
    <div class="dl-filters">
      ${sel('locationId', 'Location', locs().map(l => [l.id, l.name]))}
      <label class="sp-f">From<input type="date" value="${esc(_rf.from)}" onchange="window._dlRf('from',this.value)"></label>
      <label class="sp-f">To<input type="date" value="${esc(_rf.to)}" onchange="window._dlRf('to',this.value)"></label>
      ${sel('type', 'Type', TYPES.map(x => [x, x]))}${sel('reasonCat', 'Reason', REASONS.map(x => [x, x]))}${sel('status', 'Status', [['open', 'All open'], ...STATUSES.map(x => [x, x])])}</div>
    <div class="dl-sum"><div><b>${t.count}</b><small>items</small></div><div><b>${t.open}</b><small>open</small></div><div><b>${t.days}</b><small>delay days</small></div><div><b>${t.byInitiator.Client || 0}</b><small>client-caused days</small></div></div>
    ${rows ? `<div class="sp-list">${rows}</div>` : '<div class="sp-empty"><b>Nothing for these filters</b></div>'}`;
}

/** A4 landscape PDF: the filtered report (or one meeting's items / chosen items) + sign-off block. */
window._dlPdf = function (ids, meetingId) {
  if (!window.jspdf?.jsPDF) { showToast('PDF library not loaded — refresh', 'error'); return; }
  const m = meetingId ? mtById(meetingId) : null;
  const list = ids ? ids.map(itemById).filter(Boolean) : m ? (m.itemIds || []).map(itemById).filter(Boolean) : filterItems(items(), _rf);
  if (!list.length) { showToast('Nothing to export', 'info'); return; }
  const cur = getPdfCurrency();
  const doc = new window.jspdf.jsPDF('l', 'mm', 'a4');
  const pw = doc.internal.pageSize.getWidth(), ml = 12;
  let y = getCompanyHeaderForPDF(doc) + 2;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(15, 23, 42);
  doc.text(m ? `Meeting Report — ${m.title}` : 'Issue, Change & Delay Report', ml, y); y += 6;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(71, 85, 105);
  const fl = m ? [`Meeting date: ${nice(m.date)}`, m.locationId ? `Location: ${locName(m.locationId)}` : 'Whole project', m.attendees ? `Attendees: ${m.attendees}` : '']
    : [_rf.locationId ? `Location: ${locName(_rf.locationId)}` : '', _rf.from || _rf.to ? `Period: ${_rf.from ? nice(_rf.from) : '…'} – ${_rf.to ? nice(_rf.to) : '…'}` : '', _rf.type ? `Type: ${_rf.type}` : '', _rf.reasonCat ? `Reason: ${_rf.reasonCat}` : '', _rf.status ? `Status: ${_rf.status === 'open' ? 'All open' : _rf.status}` : ''];
  doc.text(doc.splitTextToSize([`Project: ${proj().name || ''}`, ...fl.filter(Boolean), `Printed ${nice(today())}`].join('   ·   '), pw - 2 * ml), ml, y); y += 5;
  const t = totals(list, hpd());
  doc.text(`${t.count} item(s) · ${t.open} open · total delay ${t.days} day(s)${t.cost ? ` · cost impact ${cur}${Math.round(t.cost).toLocaleString('en-IN')}` : ''} · by initiator: ${Object.entries(t.byInitiator).map(([k, v]) => `${k} ${v}d`).join(', ')}`, ml, y); y += 3;
  const body = list.map(it => {
    const d = (m ? (it.decisions || []).find(x => x.meetingId === m.id) : null) || lastDecision(it), ds = it.discussion || {};
    return [
      `${it.refNo}\n${it.type}\n${it.title}\n${nice(it.date)}`,
      [locName(it.locationId), actName(it.activityId)].filter(Boolean).join('\n') || '—',
      `${it.reasonCat || '—'}\nBy: ${it.initiator || '—'}${it.reason ? '\n' + it.reason : ''}`,
      `${impactLabel(it)}${N(it.costImpact) ? '\n' + cur + Math.round(N(it.costImpact)).toLocaleString('en-IN') : ''}`,
      `${it.discussed ? `${(ds.with || []).join(', ')} (${ds.mode || ''}, ${nice(ds.date)})${ds.summary ? '\n' + ds.summary : ''}` : 'Not discussed'}${it.remarks ? '\nRemarks: ' + it.remarks : ''}${it.reference ? '\nRef: ' + it.reference : ''}`,
      d ? `${d.action}${d.notes ? '\n' + d.notes : ''}\n(${d.meetingTitle || 'Meeting'}, ${nice(d.meetingDate)})` : '—',
      `${d?.owner || '—'}${d?.due ? '\nDue ' + nice(d.due) : ''}\n${it.status || 'Open'}`,
    ];
  });
  doc.autoTable({
    startY: y + 2, margin: { left: ml, right: ml },
    head: [['Item', 'Location / Activity', 'Reason & Initiator', 'Delay impact', 'Discussed with & Remarks', 'Management action / Decision', 'Owner & Status']],
    body, theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, valign: 'top', textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.1 },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8 },
    columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 32 }, 2: { cellWidth: 40 }, 3: { cellWidth: 20 }, 4: { cellWidth: 58 }, 5: { cellWidth: 52 }, 6: { cellWidth: 37 } },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });
  // Meeting / sign-off block
  let sy = doc.lastAutoTable.finalY + 8;
  const ph = doc.internal.pageSize.getHeight();
  if (sy + 42 > ph - 10) { doc.addPage(); sy = 16; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(15, 23, 42);
  doc.text('Meeting & sign-off', ml, sy);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(51, 65, 85);
  doc.text(m ? `Meeting: ${m.title} · ${nice(m.date)}${m.attendees ? ' · Attendees: ' + m.attendees : ''}` : 'Meeting: ______________________________   Date: ____________   Attendees: ________________________________________', ml, sy + 6);
  const boxes = ['Prepared by (Site / Planning Engineer)', 'Reviewed by (Project Manager)', 'Acknowledged by (Client / Consultant)'];
  const bw = (pw - 2 * ml - 2 * 8) / 3;
  boxes.forEach((b, i) => {
    const x = ml + i * (bw + 8), by = sy + 11;
    doc.setDrawColor(203, 213, 225); doc.rect(x, by, bw, 26);
    doc.setFont('helvetica', 'bold'); doc.text(b, x + 3, by + 5);
    doc.setFont('helvetica', 'normal');
    ['Name:', 'Signature:', 'Date:'].forEach((l, j) => { doc.text(l, x + 3, by + 11 + j * 6); doc.line(x + 22, by + 11.5 + j * 6, x + bw - 4, by + 11.5 + j * 6); });
  });
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(148, 163, 184); doc.text(`Page ${i} of ${pages}`, pw - ml, ph - 6, { align: 'right' }); }
  const name = m ? `Meeting-${m.date}-${m.title}` : `Issue-Delay-Report-${proj().name || ''}-${today()}`;
  mobileSavePDF(doc, name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-') + '.pdf');
};

/** Open one item from the Daily Report's list. */
window._dlFromDay = function (id) {
  window._isSetArea?.('delays'); _tab = 'register'; _mtId = null; _itemId = id;
  window.switchView?.('issuesView');
};
