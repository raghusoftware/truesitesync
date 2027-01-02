/**
 * True Site Sync — who gets which notification (wiring + settings screen).
 *
 *  notifyEvent(event, payload, opts)  send one event to admins + the users picked in settings
 *  Change watcher  when THIS device saves a new / changed record (attendance, GRN, payment,
 *                  bill, snag …) it raises the matching event. Records that arrive from other
 *                  devices are noted as seen, so each event goes out once, from where it happened.
 *  Time checks     DPR not in by the deadline, missed check-outs, overdue deliveries, low petty
 *                  cash, trial ending, evening summary — once each (marker synced in settings).
 *  openNotifSettings()  Settings → Notifications (admins): on/off + "send to" per event.
 */
import { state, saveKey } from './state.js';
import { notify } from './notifications.js?v=1.2.0';
import { getCurrentUser, isFullAccessRole } from './rbac.js';
import { EVENTS, EVENT, GROUPS, WATCH, normSettings, ruleOf, recipients, diffRecords, alertsFromDiff, sigOf, eventForLegacy, money, markerDue, attendanceSummary, ATT_BATCH_MS } from './notifRulesCalc.js?v=1.0.1';
import { dayFromPunches, cfgOf } from './staffAttendanceCalc.js?v=1.0.1';
import { walletStats } from './pettyCashCalc.js';
import { canSeeWallet } from './pettyAccess.js?v=1.2.0';
import { deliveriesDue } from './poControlCalc.js?v=1.0.1';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = () => normSettings(state.notifSettings);
const me = () => { try { return getCurrentUser() || {}; } catch { return {}; } };
const isAdmin = u => !!u && isFullAccessRole(u.role);
const iAmAdmin = () => { try { return window.isCurrentUserAdmin ? !!window.isCurrentUserAdmin() : isAdmin(me()); } catch { return false; } };
const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hhmm = (d = new Date()) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const byId = (k, id) => (state[k] || []).find(x => x && String(x.id) === String(id));

/* ── Send ───────────────────────────────────────────────────────────────── */
/**
 * @param {string} event  key from EVENTS
 * @param {{title:string, body?:string, data?:object}} payload
 * @param {{projectId?:string, extra?:string[], noExternal?:boolean}} opts
 * @returns {number} how many people were notified
 */
let _lastReal = 0, _actQ = [];
export function notifyEvent(event, payload, opts = {}) {
  if (!EVENT[event]) event = 'activity';
  // A plain "saved" toast right after a specific alert would only repeat it: hold it briefly and drop it if a real one went out.
  if (event === 'activity' && !opts._now) {
    const at = Date.now();
    _actQ.push(() => { if (_lastReal < at - 50) _send('activity', payload, { ...opts, _now: true }); });
    setTimeout(() => { const q = _actQ; _actQ = []; q.forEach(f => f()); }, 1200);
    return 0;
  }
  if (event !== 'activity') _lastReal = Date.now();
  return _send(event, payload, opts);
}
function _send(event, payload, opts) {
  const users = state.rbacUsers || [];
  const actor = me();
  const projectId = opts.projectId || payload?.data?.projectId || (event === 'activity' ? null : state.currentProjectId) || null;
  let list = recipients({ S: S(), event, users, projects: state.projects || [], projectId, actor, extra: opts.extra || [], isAdmin });
  // Petty cash is private: only people who may see that wallet hear about it.
  if (opts.custodianId) {
    const c = (state.pettyCashCustodians || []).find(x => x.id === opts.custodianId);
    list = c ? list.filter(u => canSeeWallet(c, u, { isFull: isAdmin(u), projects: state.projects || [] })) : list.filter(isAdmin);
  }
  const noExternal = !!opts.noExternal || event === 'activity';
  list.forEach(u => notify({ userId: u.id, supaId: u.supabaseId || u.supaId, email: u.email, name: u.name || u.email },
    { type: event, title: payload.title, body: payload.body || '', data: { ...(payload.data || {}), event, projectId } }, { noExternal }));
  return list.length;
}
window.notifyEvent = notifyEvent;
/** Older code calls notifyOwners({type,title,...}); route it through the rules. */
window.__notifyViaRules = (payload, opts) => notifyEvent(eventForLegacy(payload || {}), payload || {}, opts || {});

/* ── Change watcher ─────────────────────────────────────────────────────── */
const _snap = {};            // state key → Map(id → signature)
let _ready = false;
function _snapKey(key, arr) {
  const m = _snap[key] || (_snap[key] = new Map());
  (Array.isArray(arr) ? arr : []).forEach(r => { if (r && r.id != null) m.set(String(r.id), sigOf(key, r)); });
}
export function initNotifWatcher() {
  Object.keys(WATCH).forEach(k => { _snap[k] = new Map(); _snapKey(k, state[k]); });
  _ready = true;
}
/** Records that came from the cloud / another device: remember them, never alert. */
window.__tssNoteRemote = (key, data) => { if (_ready && WATCH[key]) _snapKey(key, data); };

const _ctx = () => ({
  S: S(), state,
  projName: id => byId('projects', id)?.name || '',
  userName: id => { const u = byId('rbacUsers', id); return u ? (u.name || u.email) : ''; },
  staffName: id => byId('staffMaster', id)?.name || 'Staff',
  vendorName: id => byId('vendors', id)?.name || '',
  clientName: id => byId('clients', id)?.name || '',
  contractorName: id => byId('labourContractors', id)?.name || '',
  matName: id => byId('rawMaterials', id)?.name || 'Material',
  custName: id => byId('pettyCashCustodians', id)?.name || '',
  isLate: p => { const s = byId('staffMaster', p.staffId); if (!s) return false; const day = String(p.date || p.at || '').slice(0, 10);
    return dayFromPunches((state.staffPunches || []).filter(x => x.staffId === p.staffId && String(x.date || x.at || '').slice(0, 10) === day), cfgOf(state, s)).late; },
});

let _pending = null, _timer = null;
/** Called by saveAllData / saveKey on this device. */
window.__tssLocalSaved = key => {
  if (!_ready) return;
  _pending = _pending || new Set();
  if (key) { if (WATCH[key]) _pending.add(key); } else Object.keys(WATCH).forEach(k => _pending.add(k));
  if (!_pending.size) return;
  clearTimeout(_timer);
  _timer = setTimeout(_flush, 400);
};
function _flush() {
  const keys = _pending ? [..._pending] : []; _pending = null;
  if (!me().id && !me().email) { keys.forEach(k => _snapKey(k, state[k])); return; }   // signed out / local-only: just remember
  const ctx = _ctx();
  keys.forEach(k => {
    let alerts = [];
    try { alerts = alertsFromDiff(k, diffRecords(k, _snap[k] || new Map(), state[k]), ctx); } catch (e) { console.warn('[notif] watcher', k, e); }
    _snap[k] = new Map(); _snapKey(k, state[k]);
    alerts.filter(a => a.batch).forEach(a => _queueAttendance(a.projectId, a.date));
    alerts.filter(a => !a.batch).forEach(a => { try { notifyEvent(a.event, { title: a.title, body: a.body, data: { view: a.view } }, { projectId: a.projectId, extra: a.extra, custodianId: a.custodianId }); } catch {} });
  });
}

/* ── Labour attendance: one summary per site per day, sent when marking pauses ── */
const _attQ = new Map();       // 'projectId|date' → timer
function _queueAttendance(projectId, date) {
  const k = (projectId || '') + '|' + (date || '');
  clearTimeout(_attQ.get(k));
  _attQ.set(k, setTimeout(() => _sendAttendance(k), ATT_BATCH_MS));
}
function _sendAttendance(k) {
  clearTimeout(_attQ.get(k)); _attQ.delete(k);
  const [pid, date] = k.split('|');
  const sum = attendanceSummary(state.attendanceLogs || [], pid || null, date);
  if (!sum.total) return;
  const p = byId('projects', pid);
  const when = date === iso() ? 'today' : date;
  notifyEvent('attendance', { title: 'Attendance marked · ' + (p?.name || 'site'), body: sum.text + ' (' + when + ')', data: { view: 'labourView' } }, { projectId: pid || null });
}
/** Leaving the page: send what's waiting instead of losing it. */
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') [..._attQ.keys()].forEach(_sendAttendance); });
export const _flushAttendanceNow = () => [..._attQ.keys()].forEach(_sendAttendance);
window._notifFlushAttendance = _flushAttendanceNow;

/* ── Time-based checks ──────────────────────────────────────────────────── */
function _mark(key, value) {
  if (!state.notifSettings || typeof state.notifSettings !== 'object') state.notifSettings = normSettings(null);
  state.notifSettings.sent = state.notifSettings.sent || {};
  state.notifSettings.sent[key] = value;
  // keep the marker list short
  const cut = iso(new Date(Date.now() - 40 * 864e5));
  Object.keys(state.notifSettings.sent).forEach(k => { const v = state.notifSettings.sent[k]; if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v < cut) delete state.notifSettings.sent[k]; });
  saveKey('notifSettings');
}
const _dateOf = r => String(r.date || r.createdAt || '').slice(0, 10);

export function runTimeChecks(now = new Date()) {
  if (!me().id && !me().email) return;
  const s = S(), today = iso(now), t = hhmm(now);
  const projects = (state.projects || []).filter(p => p && !/complet|closed|cancel|archiv/i.test(p.status || ''));

  // 1. DPR not submitted by the deadline — only for sites active in the last 14 days
  if (ruleOf(s, 'dpr_missing').on && t >= (s.dprDeadline || '19:00')) {
    const since = iso(new Date(now.getTime() - 14 * 864e5));
    projects.forEach(p => {
      const k = 'dprmiss:' + p.id;
      if (!markerDue(s, k, today)) return;
      const active = (state.dailyProgress || []).some(d => d.projectId === p.id && _dateOf(d) >= since)
        || (state.attendanceLogs || []).some(a => a.projectId === p.id && _dateOf(a) >= since);
      if (!active) return;
      const done = (state.dailyProgress || []).some(d => d.projectId === p.id && _dateOf(d) === today);
      if (done) return;
      _mark(k, today);
      notifyEvent('dpr_missing', { title: 'No DPR yet: ' + (p.name || 'project'), body: 'Nothing submitted by ' + (s.dprDeadline || '19:00') + ' today', data: { view: 'executionView' } }, { projectId: p.id });
    });
  }

  // 2. Staff who checked in yesterday but never checked out
  if (ruleOf(s, 'staff_missed_out').on && markerDue(s, 'missout', today)) {
    const y = iso(new Date(now.getTime() - 864e5));
    const names = (state.staffMaster || []).filter(st => st.active !== false).filter(st => {
      const ps = (state.staffPunches || []).filter(x => x.staffId === st.id && String(x.date || x.at || '').slice(0, 10) === y);
      if (!ps.length) return false;
      const d = dayFromPunches(ps, cfgOf(state, st));
      return d.inAt && !d.outAt;
    }).map(st => st.name);
    _mark('missout', today);
    if (names.length) notifyEvent('staff_missed_out', { title: names.length + ' staff forgot to check out yesterday', body: names.slice(0, 6).join(', ') + (names.length > 6 ? ' +' + (names.length - 6) : ''), data: { view: 'staffAttView' } });
  }

  // 3. Deliveries overdue on open POs
  if (ruleOf(s, 'delivery_overdue').on) {
    let due = [];
    try { due = deliveriesDue(state.purchaseOrders || [], state.grnRecords || [], today, 0).filter(d => d.state === 'overdue'); } catch {}
    const fresh = due.filter(d => markerDue(s, 'dlv:' + d.poId + ':' + d.matId + ':' + d.date, 'sent'));
    if (fresh.length) {
      fresh.forEach(d => { state.notifSettings = state.notifSettings || normSettings(null); (state.notifSettings.sent = state.notifSettings.sent || {})['dlv:' + d.poId + ':' + d.matId + ':' + d.date] = 'sent'; });
      saveKey('notifSettings');
      const byProj = {};
      fresh.forEach(d => { (byProj[d.projectId || ''] = byProj[d.projectId || ''] || []).push(d); });
      Object.entries(byProj).forEach(([pid, l]) => notifyEvent('delivery_overdue', {
        title: l.length === 1 ? 'Delivery overdue · ' + (l[0].poNo || 'PO') : l.length + ' deliveries overdue',
        body: l.slice(0, 4).map(d => (byId('vendors', d.vendorId)?.name || d.poNo || '') + ' · ' + (byId('rawMaterials', d.matId)?.name || 'item') + ' · ' + d.daysLate + 'd late').join(', '),
        data: { view: 'purchaseOrdersView' } }, { projectId: pid || null }));
    }
  }

  // 4. Petty cash wallet running low (once until it is topped up again)
  if (ruleOf(s, 'petty_low').on) {
    const lim = Number(s.pettyLow) || 1000;
    (state.pettyCashCustodians || []).filter(c => c && c.active !== false).forEach(c => {
      let w; try { w = walletStats(state.pettyCashTxns || [], c.id); } catch { return; }
      const k = 'petty:' + c.id;
      if (!(w.confirmed > 0)) return;
      if (w.balance >= lim) { if (s.sent[k]) { delete state.notifSettings.sent[k]; saveKey('notifSettings'); } return; }
      if (!markerDue(s, k, 'low')) return;
      _mark(k, 'low');
      notifyEvent('petty_low', { title: 'Petty cash low: ' + (c.name || 'wallet'), body: money(w.balance) + ' left', data: { view: 'pettyCashView' } }, { projectId: c.projectId || null, extra: [c.userId || c.rbacUserId].filter(Boolean), custodianId: c.id });
    });
  }

  // 5. Trial ending
  if (ruleOf(s, 'subscription').on) {
    try {
      const org = window.getCurrentOrg?.();
      const end = org && org.trial_ends_at && String(org.plan || 'free').toLowerCase() === 'free' ? new Date(org.trial_ends_at) : null;
      const left = end ? Math.ceil((end - now) / 864e5) : null;
      if (left != null && left >= 0 && left <= 3 && markerDue(s, 'trial', iso(end) + ':' + left)) {
        _mark('trial', iso(end) + ':' + left);
        notifyEvent('subscription', { title: left === 0 ? 'Your trial ends today' : 'Trial ends in ' + left + ' day' + (left === 1 ? '' : 's'), body: 'Choose a plan to keep using True Site Sync', data: { view: 'planBillingView' } });
      }
    } catch {}
  }

  // 6. Evening summary
  if (ruleOf(s, 'daily_summary').on && t >= (s.summaryTime || '19:30') && markerDue(s, 'summary', today)) {
    _mark('summary', today);
    const todayOf = k => (state[k] || []).filter(r => r && !r.deleted && _dateOf(r) === today);
    const present = todayOf('attendanceLogs').filter(a => /present|half|in/i.test(a.status || a.type || 'present')).length;
    const dprs = new Set(todayOf('dailyProgress').map(d => d.projectId)).size;
    const spent = todayOf('expenses').reduce((a, r) => a + (Number(r.amount || r.total) || 0), 0);
    const inAmt = todayOf('paymentsIn').reduce((a, r) => a + (Number(r.amount) || 0), 0);
    const outAmt = todayOf('vendorPayments').reduce((a, r) => a + (Number(r.amount) || 0), 0);
    const pend = (state.materialRequests || []).filter(m => /pending|submitted/i.test(m.status || '')).length
      + (state.rfqs || []).filter(r => /pending_approval/i.test(r.status || '')).length
      + (state.labourLeaves || []).filter(l => /pending/i.test(l.status || '')).length;
    notifyEvent('daily_summary', { title: 'Today at a glance',
      body: `${present} present · DPR from ${dprs}/${projects.length} sites · spent ${money(spent)} · in ${money(inAmt)} · out ${money(outAmt)} · ${pend} waiting for approval`,
      data: { view: 'ownerView' } });
  }
}

let _tick = null;
export function startNotifChecks() {
  clearInterval(_tick);
  setTimeout(() => { try { runTimeChecks(); } catch (e) { console.warn('[notif] checks', e); } }, 20000);
  _tick = setInterval(() => { try { runTimeChecks(); } catch {} }, 10 * 60000);
}

/* ── Settings screen ────────────────────────────────────────────────────── */
let _draft = null, _openRow = null;
const _people = () => (state.rbacUsers || []).filter(u => u && u.active !== false && !isAdmin(u));
const _admins = () => (state.rbacUsers || []).filter(u => u && u.active !== false && isAdmin(u));

export function openNotifSettings() {
  _draft = JSON.parse(JSON.stringify(normSettings(state.notifSettings)));
  _openRow = null;
  document.getElementById('nsOv')?.remove();
  const ov = document.createElement('div');
  ov.id = 'nsOv'; ov.className = 'ns-ov';
  ov.onclick = e => { if (e.target === ov) closeNotifSettings(); };
  document.body.appendChild(ov);
  _nsRender();
  try { window.history.pushState({ nsOv: 1 }, ''); } catch {}
}
export function closeNotifSettings() { document.getElementById('nsOv')?.remove(); _draft = null; }
window.openNotifSettings = openNotifSettings;
window.closeNotifSettings = closeNotifSettings;
window.addEventListener?.('popstate', () => { if (document.getElementById('nsOv')) closeNotifSettings(); });

function _rule(k) { const r = _draft.rules[k] || (_draft.rules[k] = {}); if (r.on === undefined) r.on = EVENT[k].def !== false; if (!Array.isArray(r.users)) r.users = []; return r; }
function _nsRender() {
  const ov = document.getElementById('nsOv'); if (!ov || !_draft) return;
  const canEdit = iAmAdmin();
  const people = _people(), admins = _admins();
  const dis = canEdit ? '' : ' disabled';
  const name = id => { const u = people.find(x => String(x.id) === String(id)); return u ? (u.name || u.email) : null; };
  const groups = GROUPS.map(([g, gl]) => {
    const evs = EVENTS.filter(e => e.group === g);
    const rows = evs.map(e => {
      const r = _rule(e.key), picked = r.users.map(name).filter(Boolean);
      const open = _openRow === e.key;
      return `<div class="ns-row${r.on ? '' : ' off'}">
        <label class="ns-sw"><input type="checkbox"${r.on ? ' checked' : ''}${dis} onchange="window._nsToggle('${e.key}',this.checked)"><span></span></label>
        <div class="ns-main"><div class="ns-lbl">${esc(e.label)}</div>
          <button type="button" class="ns-to"${r.on ? '' : ' disabled'} onclick="window._nsOpenRow('${e.key}')">👥 Admins${picked.length ? ' + ' + esc(picked.slice(0, 2).join(', ')) + (picked.length > 2 ? ' +' + (picked.length - 2) : '') : ''}${e.requester ? ' · + the person it\'s about' : ''} <b>${open ? '▲' : '▼'}</b></button>
          ${open ? `<div class="ns-pick">${people.length ? people.map(u => `<label><input type="checkbox"${r.users.map(String).includes(String(u.id)) ? ' checked' : ''}${dis} onchange="window._nsPick('${e.key}','${esc(u.id)}',this.checked)"> ${esc(u.name || u.email)} <small>${esc(u.role || '')}</small></label>`).join('') : '<div class="ns-hint">No other team members yet — add them in Roles &amp; Access.</div>'}</div>` : ''}
        </div></div>`;
    }).join('');
    const addAll = canEdit && people.length ? `<select class="ns-addall" onchange="window._nsAddAll('${g}',this.value);this.value=''"><option value="">+ Add someone to all of these</option>${people.map(u => `<option value="${esc(u.id)}">${esc(u.name || u.email)}</option>`).join('')}</select>` : '';
    return `<section class="ns-grp"><div class="ns-gh"><h4>${esc(gl)}</h4>${addAll}</div>${rows}</section>`;
  }).join('');
  ov.innerHTML = `<div class="ns-box" role="dialog" aria-label="Notification settings">
    <div class="ns-hd"><div><h3>Notifications</h3><p>Admins (${esc(admins.map(a => a.name || a.email).join(', ') || 'owner')}) get every notification that's switched on. Add other people per notification. Site engineers and supervisors only get notifications for the projects they're on. You never get a notification for something you did yourself.</p></div><button type="button" class="ns-x" aria-label="Close" onclick="window.closeNotifSettings()">✕</button></div>
    <div class="ns-bd">
      ${canEdit ? '' : '<div class="ns-ro">Only admins can change these settings.</div>'}
      <section class="ns-grp"><div class="ns-gh"><h4>Timings &amp; limits</h4></div>
        <div class="ns-set"><label>DPR due by<input type="time" value="${esc(_draft.dprDeadline)}"${dis} onchange="window._nsSet('dprDeadline',this.value)"></label>
        <label>Large expense from (₹)<input type="number" min="0" inputmode="numeric" value="${esc(_draft.expenseLimit)}"${dis} onchange="window._nsSet('expenseLimit',Number(this.value)||0)"></label>
        <label>Petty cash low below (₹)<input type="number" min="0" inputmode="numeric" value="${esc(_draft.pettyLow)}"${dis} onchange="window._nsSet('pettyLow',Number(this.value)||0)"></label>
        <label>Daily summary at<input type="time" value="${esc(_draft.summaryTime)}"${dis} onchange="window._nsSet('summaryTime',this.value)"></label></div>
      </section>
      ${groups}
    </div>
    <div class="ns-ft"><button type="button" class="ns-cancel" onclick="window.closeNotifSettings()">${canEdit ? 'Cancel' : 'Close'}</button>${canEdit ? '<button type="button" class="ns-save" onclick="window._nsSave()">Save</button>' : ''}</div>
  </div>`;
}
window._nsToggle = (k, on) => { _rule(k).on = !!on; if (!on && _openRow === k) _openRow = null; _nsRender(); };
window._nsOpenRow = k => { _openRow = _openRow === k ? null : k; _nsRender(); };
window._nsPick = (k, id, on) => { const r = _rule(k); r.users = r.users.map(String).filter(x => x !== String(id)); if (on) r.users.push(String(id)); _nsRender(); };
window._nsAddAll = (g, id) => { if (!id) return; EVENTS.filter(e => e.group === g).forEach(e => { const r = _rule(e.key); if (!r.users.map(String).includes(String(id))) r.users.push(String(id)); }); _nsRender(); };
window._nsSet = (k, v) => { _draft[k] = v; };
window._nsSave = () => {
  if (!iAmAdmin()) return;
  const cur = normSettings(state.notifSettings);
  state.notifSettings = { ...cur, ..._draft, sent: cur.sent, rules: _draft.rules };
  saveKey('notifSettings');
  closeNotifSettings();
  try { window.showToast?.('Notification settings saved', 'success'); } catch {}
};

(function css() {
  if (typeof document === 'undefined' || document.getElementById('nsStyle')) return;
  const st = document.createElement('style'); st.id = 'nsStyle';
  st.textContent = `
  .ns-ov{position:fixed;inset:0;z-index:300000;background:rgba(15,23,42,.5);display:flex;justify-content:center;align-items:flex-start;padding:24px 12px;overflow:auto}
  .ns-box{background:#fff;width:100%;max-width:640px;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.25);display:flex;flex-direction:column;max-height:calc(100vh - 48px)}
  .ns-hd{display:flex;gap:10px;padding:16px 18px;border-bottom:1px solid #e2e8f0}
  .ns-hd h3{font-size:18px;font-weight:800;color:#0f172a;margin:0 0 4px}
  .ns-hd p{font-size:12px;color:#64748b;line-height:1.45;margin:0}
  .ns-x{margin-left:auto;flex:none;width:36px;height:36px;border:none;border-radius:10px;background:#f1f5f9;font-size:16px;cursor:pointer;color:#475569}
  .ns-bd{overflow:auto;padding:6px 18px 12px}
  .ns-ro{margin:10px 0;padding:10px 12px;border-radius:10px;background:#fffbeb;color:#92400e;font-size:12px;font-weight:600}
  .ns-grp{padding:12px 0;border-bottom:1px solid #f1f5f9}
  .ns-gh{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
  .ns-gh h4{font-size:12px;font-weight:800;color:#0f172a;text-transform:uppercase;letter-spacing:.4px;margin:0;flex:1}
  .ns-addall{font-size:12px;padding:6px 8px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;color:#475569;max-width:100%}
  .ns-row{display:flex;gap:12px;align-items:flex-start;padding:9px 0}
  .ns-row.off .ns-lbl{color:#94a3b8}
  .ns-main{flex:1;min-width:0}
  .ns-lbl{font-size:13px;font-weight:600;color:#1e293b;line-height:1.35}
  .ns-to{margin-top:4px;border:1px solid #e2e8f0;background:#f8fafc;color:#475569;font-size:11px;font-weight:600;border-radius:8px;padding:6px 9px;cursor:pointer;text-align:left;max-width:100%;min-height:32px}
  .ns-to b{font-size:9px;margin-left:4px;color:#94a3b8}
  .ns-to:disabled{opacity:.5;cursor:default}
  .ns-pick{margin-top:6px;border:1px solid #e2e8f0;border-radius:10px;padding:6px 10px;display:flex;flex-direction:column}
  .ns-pick label{display:flex;gap:8px;align-items:center;font-size:13px;color:#1e293b;padding:7px 0;min-height:36px}
  .ns-pick small{color:#94a3b8;font-size:11px}
  .ns-pick input{width:18px;height:18px;accent-color:#059669}
  .ns-hint{font-size:12px;color:#94a3b8;padding:6px 0}
  .ns-sw{position:relative;flex:none;width:44px;height:26px;margin-top:1px}
  .ns-sw input{position:absolute;opacity:0;width:100%;height:100%;margin:0;cursor:pointer;z-index:1}
  .ns-sw span{position:absolute;inset:0;border-radius:20px;background:#cbd5e1;transition:.15s}
  .ns-sw span:after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2);transition:.15s}
  .ns-sw input:checked+span{background:#059669}
  .ns-sw input:checked+span:after{left:21px}
  .ns-set{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .ns-set label{display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:700;color:#64748b}
  .ns-set input{padding:9px 10px;border:1px solid #e2e8f0;border-radius:8px;font-size:14px;color:#0f172a;background:#fff;min-height:40px}
  .ns-ft{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid #e2e8f0}
  .ns-cancel{padding:10px 16px;border:1px solid #e2e8f0;background:#fff;border-radius:10px;font-weight:700;color:#475569;cursor:pointer;min-height:44px}
  .ns-save{padding:10px 22px;border:none;background:#059669;color:#fff;border-radius:10px;font-weight:800;cursor:pointer;min-height:44px}
  @media(max-width:600px){.ns-ov{padding:0;align-items:stretch}.ns-box{border-radius:0;max-height:none;min-height:100%}.ns-set{grid-template-columns:1fr}}`;
  document.head.appendChild(st);
})();
