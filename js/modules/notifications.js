/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Notifications
 * ═══════════════════════════════════════════════════════════
 * In-app notification centre (bell + dropdown), org-synced through the
 * normal module_data channel (state.notifications), so a notification
 * created on one device reaches the recipient on theirs. On create we
 * also best-effort dispatch email + web-push via edge functions
 * (send-notification / send-push) — both degrade silently if not
 * configured, so the app never breaks when they're absent.
 *
 * Clear all / swipe a row away: the notification is marked `cleared`
 * (kept, not deleted) — that syncs, so it disappears on the person's
 * other devices too, and the phone's notification bar is emptied.
 * ═══════════════════════════════════════════════════════════
 */

import { state, saveAllData } from './state.js';
import { getCurrentUser, isFullAccessRole } from './rbac.js';
import { getSupabase } from '../database/supabase.js';
import { getOrgId } from '../database/sync.js';

const _uid = () => 'ntf_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
const _esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function _me() { try { return getCurrentUser() || {}; } catch { return {}; } }
function _ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24); if (d < 7) return d + 'd ago';
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Is this notification addressed to the current user? Matches on rbac id, auth uid, or email. */
function _isMine(n) {
  const u = _me(); if (!u) return false;
  return (n.recipientId && n.recipientId === u.id)
    || (n.recipientSupaId && n.recipientSupaId === u.supabaseId)
    || (n.recipientEmail && u.email && n.recipientEmail.toLowerCase() === (u.email || '').toLowerCase());
}
function _mine() {
  return (state.notifications || []).filter(n => !n.cleared && _isMine(n)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Create a notification for a recipient and deliver it.
 * @param {{userId?:string, supaId?:string, email?:string, name?:string}} recipient
 * @param {{type?:string, title:string, body?:string, data?:object}} payload
 */
export function notify(recipient, payload, opts) {
  recipient = recipient || {};
  opts = opts || {};
  const u = _me();
  const n = {
    id: _uid(), type: payload.type || 'info', title: payload.title || '', body: payload.body || '',
    data: payload.data || {},
    recipientId: recipient.userId || null, recipientSupaId: recipient.supaId || null,
    recipientEmail: recipient.email || null, recipientName: recipient.name || '',
    actorId: u.id || '', actorName: u.name || u.email || 'Someone',
    read: false, createdAt: Date.now()
  };
  if (!Array.isArray(state.notifications)) state.notifications = [];
  state.notifications.push(n);
  if (state.notifications.length > 500) state.notifications = state.notifications.slice(-500); // keep it light
  saveAllData();
  try { renderNotifications(); } catch {}
  if (!opts.noExternal) _dispatchExternal(n, recipient);   // in-app only when noExternal (avoids email/push flood)
  return n;
}
window.notify = notify;

/**
 * Notify the workspace's owners/admins about a site event (DPR added, attendance
 * marked, measurement created…). The person who did the action is skipped, so an
 * owner never gets pinged about their own entry. Keeps the owner updated on what
 * the field team is doing.
 * @param {{type?:string, title:string, body?:string, data?:object}} payload
 */
export function notifyOwners(payload, opts) {
  // Route through the admin's notification settings (who gets what) when they're loaded.
  if (typeof window !== 'undefined' && window.__notifyViaRules) { try { return window.__notifyViaRules(payload, opts); } catch (e) { console.warn('[notif] rules', e); } }
  const me = _me();
  const owners = (state.rbacUsers || []).filter(u => u && u.active !== false && isFullAccessRole(u.role));
  const seen = new Set();
  let sent = 0;
  owners.forEach(u => {
    // don't notify the actor about their own action
    if (me && ((u.id && u.id === me.id) || (u.email && me.email && u.email.toLowerCase() === me.email.toLowerCase()))) return;
    const key = String(u.email || u.id || '').toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    notify({ userId: u.id, supaId: u.supabaseId || u.supaId, email: u.email, name: u.name || u.email }, payload, opts);
    sent++;
  });
  return sent;
}
window.notifyOwners = notifyOwners;

/** Best-effort email + push. Never throws into the caller. */
async function _dispatchExternal(n, recipient) {
  const sb = getSupabase(); if (!sb) return;
  const orgId = (() => { try { return getOrgId(); } catch { return null; } })();
  if (recipient.email) {
    try { await sb.functions.invoke('send-notification', { body: { to: recipient.email, subject: n.title, title: n.title, body: n.body, orgId } }); } catch {}
  }
  if (recipient.userId || recipient.supaId) {
    try { await sb.functions.invoke('send-push', { body: { recipientId: recipient.userId, recipientSupaId: recipient.supaId, title: n.title, body: n.body, data: n.data, orgId } }); } catch {}
  }
}

window._notifMarkRead = function (id) {
  const n = (state.notifications || []).find(x => x.id === id);
  if (n && !n.read) { n.read = true; saveAllData(); }
  renderNotifications();
};
window._notifMarkAllRead = function () {
  let changed = false;
  _mine().forEach(n => { if (!n.read) { n.read = true; changed = true; } });
  if (changed) saveAllData();
  try { window.clearDeliveredPush?.(); } catch {}
  renderNotifications();
};
window._notifOpen = function (id) {
  const n = (state.notifications || []).find(x => x.id === id);
  if (n && !n.read) { n.read = true; saveAllData(); }
  _panelOpen = false;
  renderNotifications();
  // Optional deep-link (e.g. open the petty cash section that raised it)
  if (n && n.data && n.data.view && typeof window.switchView === 'function') {
    try { window.switchView(n.data.view); } catch {}
    if (n.data.pcOpen && typeof window._pcOpen === 'function') { try { window._pcOpen(n.data.pcOpen); } catch {} }
  }
};
window._notifToggle = function () { _panelOpen = !_panelOpen; _clearAsk = false; renderNotifications(); };
/** Dismiss one (swipe) or all (Clear all). Synced via `cleared`, so every device of this person updates. */
function _clear(ids) {
  const set = new Set(ids); let n = 0;
  (state.notifications || []).forEach(x => { if (set.has(x.id) && !x.cleared) { x.cleared = true; x.read = true; x.clearedAt = Date.now(); n++; } });
  if (n) saveAllData();
  try { window.clearDeliveredPush?.(); } catch {}
  return n;
}
window._notifDismiss = function (id) { _clear([id]); renderNotifications(); };
window._notifClearAsk = function (on) { _clearAsk = on; renderNotifications(); };
window._notifClearAll = function () { _clear(_mine().map(n => n.id)); _clearAsk = false; renderNotifications(); };
let _clearAsk = false;

/** Swipe a row sideways (touch) to dismiss it; a short drag snaps back. */
function _wireSwipe(root) {
  root.querySelectorAll('[data-ntf]').forEach(el => {
    let x0 = 0, y0 = 0, dx = 0, axis = '', on = false;
    el.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; on = true; axis = ''; dx = 0; x0 = e.clientX; y0 = e.clientY; });
    el.addEventListener('pointermove', e => {
      if (!on) return; const mx = e.clientX - x0, my = e.clientY - y0;
      if (!axis) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'; if (axis === 'x') { try { el.setPointerCapture(e.pointerId); } catch {} } }
      if (axis !== 'x') return; e.preventDefault(); dx = mx;
      el.style.transition = 'none'; el.style.transform = `translateX(${dx}px)`; el.style.opacity = String(Math.max(.2, 1 - Math.abs(dx) / 260));
    }, { passive: false });
    const end = () => {
      if (!on) return; on = false; if (axis !== 'x') return;
      el.dataset.swiped = '1'; setTimeout(() => delete el.dataset.swiped, 80);
      el.style.transition = 'transform .2s ease, opacity .2s ease';
      if (Math.abs(dx) > 90) { el.style.transform = `translateX(${dx > 0 ? 420 : -420}px)`; el.style.opacity = '0'; setTimeout(() => window._notifDismiss(el.dataset.ntf), 180); }
      else { el.style.transform = ''; el.style.opacity = ''; }
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  });
}

let _panelOpen = false;

export function renderNotifications() {
  const mount = document.getElementById('notifBellMount');
  if (!mount) return;
  const mine = _mine();
  const unread = mine.filter(n => !n.read).length;
  const badge = unread > 0
    ? `<span style="position:absolute;top:2px;right:2px;min-width:16px;height:16px;padding:0 4px;background:#ef4444;color:#fff;border-radius:9px;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px #c2321f;">${unread > 99 ? '99+' : unread}</span>`
    : '';
  const rows = mine.slice(0, 40).map(n => `
    <div data-ntf="${n.id}" onclick="if(this.dataset.swiped)return;_notifOpen('${n.id}')" style="touch-action:pan-y;will-change:transform;padding:11px 14px;border-bottom:1px solid #f1f5f9;cursor:pointer;display:flex;gap:10px;background:${n.read ? '#fff' : '#fff3ea'};">
      <div style="width:8px;flex-shrink:0;display:flex;justify-content:center;padding-top:5px;">${n.read ? '' : '<span style="width:7px;height:7px;border-radius:50%;background:#ef8420;display:block;"></span>'}</div>
      <div style="min-width:0;flex:1;">
        <div style="font-weight:700;color:#0f172a;font-size:13px;">${_esc(n.title)}</div>
        ${n.body ? `<div style="font-size:12px;color:#64748b;margin-top:1px;">${_esc(n.body)}</div>` : ''}
        <div style="font-size:10px;color:#94a3b8;margin-top:3px;">${_esc(n.actorName)} · ${_ago(n.createdAt)}</div>
      </div>
      <button type="button" aria-label="Dismiss" title="Dismiss" onclick="event.stopPropagation();_notifDismiss('${n.id}')" style="align-self:flex-start;border:none;background:transparent;color:#cbd5e1;font-size:14px;cursor:pointer;padding:0 2px;min-height:0;">✕</button>
    </div>`).join('') || '<div style="padding:28px 14px;text-align:center;color:#94a3b8;font-size:13px;">No notifications yet.</div>';

  const panel = _panelOpen ? `
    <div style="position:absolute;top:44px;right:0;width:340px;max-width:90vw;max-height:70vh;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.22);z-index:200000;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #f1f5f9;position:sticky;top:0;background:#fff;">
        <span style="font-weight:800;color:#0f172a;font-size:14px;">Notifications</span>
        <span style="display:flex;gap:6px;align-items:center;">
          ${(window.isCurrentUserAdmin && window.isCurrentUserAdmin()) ? `<button title="Who gets which notification" aria-label="Notification settings" onclick="event.stopPropagation();window.openNotifSettings&&window.openNotifSettings()" style="border:1px solid #e2e8f0;background:#f8fafc;color:#475569;border-radius:8px;padding:4px 8px;font-size:12px;cursor:pointer;">⚙️</button>` : ''}
          <button id="pushToggleBtn" onclick="event.stopPropagation();" style="border:1px solid #e2e8f0;background:#f8fafc;color:#475569;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">🔕 Enable push</button>
          ${unread > 0 ? `<button onclick="event.stopPropagation();_notifMarkAllRead()" style="border:none;background:#fff3ea;color:#c2321f;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">Mark all read</button>` : ''}
          ${mine.length ? `<button onclick="event.stopPropagation();_notifClearAsk(true)" style="border:none;background:#f1f5f9;color:#475569;border-radius:8px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">Clear all</button>` : ''}
        </span>
      </div>
      ${_clearAsk ? `<div onclick="event.stopPropagation()" style="display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fef2f2;border-bottom:1px solid #fee2e2;font-size:12.5px;font-weight:700;color:#991b1b;">
        <span style="flex:1">Clear all ${mine.length} notification${mine.length === 1 ? '' : 's'} on every device?</span>
        <button onclick="_notifClearAll()" style="border:none;background:#dc2626;color:#fff;border-radius:8px;padding:5px 12px;font-size:11.5px;font-weight:800;cursor:pointer;">Clear</button>
        <button onclick="_notifClearAsk(false)" style="border:1px solid #fecaca;background:#fff;color:#991b1b;border-radius:8px;padding:5px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">Cancel</button></div>` : ''}
      ${mine.length > 1 ? '<div style="padding:6px 14px;font-size:10.5px;color:#94a3b8;border-bottom:1px solid #f1f5f9;">Swipe a notification sideways to clear it</div>' : ''}
      ${rows}
    </div>` : '';

  mount.innerHTML = `
    <button onclick="event.stopPropagation();_notifToggle()" title="Notifications" aria-label="Notifications" class="tsb-ic" style="position:relative;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>${badge}</button>
    ${panel}`;
  if (_panelOpen) { try { window._refreshPushToggle && window._refreshPushToggle(); } catch {} _wireSwipe(mount); }
}
window.renderNotifications = renderNotifications;

// Close the panel when clicking outside it.
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    if (!_panelOpen) return;
    const mount = document.getElementById('notifBellMount');
    if (mount && !mount.contains(e.target)) { _panelOpen = false; renderNotifications(); }
  });
  // Render once the DOM is ready, then refresh periodically so notifications that
  // sync in from another device (via module_data) surface without a reload.
  const _boot = () => { try { renderNotifications(); } catch {} };
  if (document.readyState !== 'loading') _boot(); else document.addEventListener('DOMContentLoaded', _boot);
  setInterval(() => { if (!_panelOpen) { try { renderNotifications(); } catch {} } }, 25000);
}
