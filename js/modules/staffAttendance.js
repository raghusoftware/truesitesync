/**
 * staffAttendance.js — Staff Attendance (salaried staff), separate from the Labour muster.
 *
 *   My day      today's status, sites, shift, worked-hours counter, Check In / Check Out
 *               (face match + GPS geofence together), correction requests, my history
 *   Team        live board for a date (Present · Late · Checked out · Flagged · Absent · On leave)
 *   Approvals   flagged punches, correction requests, missed check-outs → Approve / Reject + note
 *   Month       per-staff Present / Late / Half-day / Absent / Leave / Hours → Reports (PDF / Excel)
 *   Staff       face enrollment (Enrolled / Pending, Register / Reset), sites, shift, site geofences,
 *               strict-geofence and other settings
 *
 * Reused, not rebuilt: anti-proxy + device binding (attendanceGuard.checkPunch / deviceId), GPS
 * (execMedia.getGps), photo upload (execMedia.uploadExecMedia), the staff card form and payroll
 * (execution.js _staffForm, staffAttendance day records). Face matching runs on the phone
 * (faceMatch.js). Rules live in staffAttendanceCalc.js (tested).
 *
 * Records: state.staffPunches (one per punch), state.staffFaces (enrolled face descriptors),
 * state.staffLeaves, state.staffAttSettings. The day record in state.staffAttendance is rebuilt
 * from the punches. A restricted user's device holds only the staff records they may see
 * (state.js record scope + db/staff_attendance_privacy.sql).
 */
import { state, saveAllData, keepOnly } from './state.js';
import * as stateMod from './state.js';
import * as syncMod from '../database/sync.js';
import { showToast } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser, getMyRbacUser, isCurrentUserAdmin } from './rbac.js';
import { getGps, uploadExecMedia, signedExecUrl } from './execMedia.js';
import { checkPunch, deviceId } from './attendanceGuard.js?v=1.0.0';
import {
  DEFAULTS, cfgOf, matchFace, staffSites, evalGeofence, decidePunch, dayFromPunches, boardStatus, STATUS_LABEL,
  FACE_LABEL, GEO_LABEL, monthSummary, approvalQueue, computeStaffPay, visibleStaffIds, canSeeTeam, canApprove, isOwnStaff, isoDay,
} from './staffAttendanceCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = iso => { if (!iso) return '—'; try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return '—'; } };
const nice = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const today = () => isoDay(new Date());
const fmtH = h => { const m = Math.round((h || 0) * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';

// ── who am I, what may I see ─────────────────────────────────────────────────
function _me() {
  const u = (() => { try { return getCurrentUser(); } catch { return null; } })();
  const r = (() => { try { return getMyRbacUser(); } catch { return null; } })();
  if (!u && !r) return null;
  return { ...(u || {}), ...(r || {}), supabaseId: u?.supabaseId || r?.supabaseId || '', email: u?.email || r?.email || r?.username || '' };
}
const _isFull = () => { try { return !!isCurrentUserAdmin(); } catch { return false; } };
const _ctx = () => ({ isFull: _isFull(), projects: state.projects || [] });
const _seesTeam = () => canSeeTeam(_me(), _isFull());
const _canManage = () => (typeof window.canManageStaff === 'function' ? !!window.canManageStaff() : true) && (_isFull() || _seesTeam());
const _allStaff = () => (state.staffMaster || []).filter(s => s.active !== false);
function _visibleStaff() {
  const ids = visibleStaffIds(_allStaff(), _me(), _ctx());
  return ids ? _allStaff().filter(s => ids.has(s.id)) : _allStaff();
}
window._stfVisibleStaffIds = () => visibleStaffIds(_allStaff(), _me(), _ctx());
const _myStaff = () => { const me = _me(); return _allStaff().find(s => isOwnStaff(s, me)) || null; };
const _isTeamUser = () => _seesTeam() || _visibleStaff().some(s => !isOwnStaff(s, _me()));

// ── data-layer scope: a restricted device keeps only the staff records it may see ──
const SA_KEYS = ['staffPunches', 'staffAttendance', 'staffFaces', 'staffLeaves'];
stateMod.addRecordScope?.(SA_KEYS, (key, rows) => {
  const me = _me(), ctx = _ctx();
  const ids = visibleStaffIds(state.staffMaster || [], me, ctx);
  if (!ids) return null;
  const own = new Set((state.staffMaster || []).filter(s => isOwnStaff(s, me)).map(s => s.id));
  if (key === 'staffFaces') return rows.filter(r => r && own.has(r.staffId));      // only your own face on your phone
  return rows.filter(r => r && ids.has(r.staffId));
});
const SIG_KEY = 'mes_staff_scope_sig';
function _scopeCheck() {
  const me = _me(), ctx = _ctx();
  const ids = visibleStaffIds(state.staffMaster || [], me, ctx);
  const sig = ids ? JSON.stringify([me?.id || '', me?.supabaseId || '', me?.role || '', [...ids].sort()]) : 'all';
  let prev = null; try { prev = localStorage.getItem(SIG_KEY); } catch {}
  if (sig === prev && _scopeCheck.done) return;
  _scopeCheck.done = true;
  try { localStorage.setItem(SIG_KEY, sig); } catch {}
  stateMod.rescopeLocal?.(prev !== null && prev !== sig);
}
if (typeof window !== 'undefined') {
  try { _scopeCheck(); } catch (e) { console.warn('[staff scope]', e); }
  window.addEventListener('tss:data-saved', () => { try { _scopeCheck(); } catch {} });
}

// ── day records (payroll / DPR) rebuilt from punches ─────────────────────────
function _punchesOf(staffId, date) { return (state.staffPunches || []).filter(p => p.staffId === staffId && (!date || p.date === date)); }
function _applyDay(staff, date) {
  const cfg = cfgOf(state, staff);
  const day = dayFromPunches(_punchesOf(staff.id, date), cfg);
  state.staffAttendance = state.staffAttendance || [];
  const rec = state.staffAttendance.find(a => a.staffId === staff.id && a.date === date);
  if (!day.inAt) {
    if (rec && rec.fromPunches) keepOnly('staffAttendance', a => a !== rec);
    return;
  }
  const r = rec || window.stampCreate?.({ id: 'att_' + staff.id + '_' + date, staffId: staff.id, date }) || { id: 'att_' + staff.id + '_' + date, staffId: staff.id, date };
  if (!rec) state.staffAttendance.push(r);
  const ip = day.inPunch, op = day.outPunch;
  Object.assign(r, {
    projectId: ip.siteId || r.projectId || staff.projectId || null, status: 'Present', fromPunches: true,
    inAt: day.inAt, inBy: ip.userId || '', inGps: ip.lat != null ? { lat: ip.lat, lng: ip.lng, acc: ip.accuracyM } : null, inDist: ip.distanceM ?? null, inPhotoPath: ip.photoPath || null, inPhoto: ip.photo || null,
    outAt: day.outAt, outBy: op?.userId || null, outGps: op && op.lat != null ? { lat: op.lat, lng: op.lng, acc: op.accuracyM } : null, outDist: op?.distanceM ?? null, outPhotoPath: op?.photoPath || null, outPhoto: op?.photo || null,
    late: day.late, lateMin: day.lateMin, half: day.half, pending: day.pending, flags: day.flags,
    manual: [ip, op].some(p => p && p.kind === 'correction'), manualReason: [ip, op].filter(p => p && p.kind === 'correction').map(p => p.remark).join('; '),
    updatedAt: Date.now(),
  });
  if (day.outAt) {
    const pay = computeStaffPay(staff, day.hours);
    Object.assign(r, { hours: day.hours, otHours: pay.otHours, otRate: pay.otRate, dayPay: pay.dayPay, otPay: pay.otPay, totalPay: pay.totalPay });
  } else Object.assign(r, { hours: null, otHours: 0, dayPay: null, otPay: null, totalPay: null });
}

// ── offline / sync marks ─────────────────────────────────────────────────────
function _markSynced() {
  try {
    if (syncMod.hasPendingPush?.('staffPunches') || !(syncMod.isOnline?.() ?? navigator.onLine)) return false;
    const mine = (state.staffPunches || []).filter(p => p.syncStatus === 'queued' && p.deviceId === deviceId());
    if (!mine.length) return false;
    mine.forEach(p => { p.syncStatus = 'synced'; p.syncedAt = new Date().toISOString(); });
    saveAllData(); return true;
  } catch { return false; }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => setTimeout(() => { if (_markSynced()) _rerender(); }, 6000));
  setInterval(() => { if (_markSynced()) _rerender(); }, 20000);
}

// ── view state ───────────────────────────────────────────────────────────────
const V = { tab: 'me', date: today(), site: '', role: '', status: '', month: today().slice(0, 7) };
let _busy = false, _tick = null;
function _rerender() { if (document.getElementById('staffAttRoot') && !document.getElementById('staffAttView')?.classList.contains('hide')) renderStaffAttendance(); }
window._stfRefresh = _rerender;
window._stfTab = t => { V.tab = t; renderStaffAttendance(); document.getElementById('staffAttRoot')?.scrollIntoView?.({ block: 'start' }); };
window._stfSet = (k, v) => { V[k] = v; renderStaffAttendance(); };
window._stfIsSub = () => V.tab !== 'me' && V.tab !== _homeTab();
window._stfBack = () => { if (V.tab === _homeTab()) return false; V.tab = _homeTab(); renderStaffAttendance(); return true; };
const _homeTab = () => (_myStaff() ? 'me' : (_isTeamUser() ? 'board' : 'me'));

export function renderStaffAttendance() {
  const root = document.getElementById('staffAttRoot'); if (!root) return;
  clearInterval(_tick); _tick = null;
  const team = _isTeamUser(), mine = _myStaff();
  if (!mine && V.tab === 'me' && team) V.tab = 'board';
  if (!team && V.tab !== 'me') V.tab = 'me';
  const q = team ? approvalQueue({ punches: _scopedPunches(), staff: _visibleStaff(), S: state }).filter(x => _mayApproveId(x.staffId)) : [];
  const tabs = [mine ? ['me', 'My day'] : null, team ? ['board', 'Team'] : null, team ? ['approvals', `Approvals${q.length ? ` (${q.length})` : ''}`] : null, team ? ['month', 'Monthly'] : null, _canManage() ? ['staff', 'Staff & face'] : null].filter(Boolean);
  const body = V.tab === 'board' ? _board() : V.tab === 'approvals' ? _approvals(q) : V.tab === 'month' ? _month() : V.tab === 'staff' ? _staffTab() : _meTab(mine);
  root.innerHTML = `<div class="sa">${tabs.length > 1 ? `<nav class="sa-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${V.tab === k}" class="${V.tab === k ? 'on' : ''}" onclick="window._stfTab('${k}')">${l}</button>`).join('')}</nav>` : ''}${body}</div>`;
  if (V.tab === 'me' && mine) _startTick(mine);
}
const _scopedPunches = () => { const ids = new Set(_visibleStaff().map(s => s.id)); return (state.staffPunches || []).filter(p => ids.has(p.staffId)); };
const _mayApproveId = id => { const s = _allStaff().find(x => x.id === id); return !!s && canApprove(s, _me(), _ctx()); };

// ── My day ───────────────────────────────────────────────────────────────────
function _meTab(s) {
  if (!s) return `<section class="sa-card sa-empty"><h3>Your login isn't linked to a staff card</h3><p>Ask your Admin to open <b>Staff Attendance → Staff &amp; face</b>, edit your staff card and pick your login. Then enroll your face.</p></section>`;
  const cfg = cfgOf(state, s), d = today();
  const day = dayFromPunches(_punchesOf(s.id, d), cfg);
  const face = (state.staffFaces || []).find(f => f.staffId === s.id);
  const sites = staffSites(s, state.projects);
  const st = !day.inAt ? ['Not punched in', 'idle'] : !day.outAt ? [`Checked in at ${hm(day.inAt)}`, 'in'] : [`Checked out · ${hm(day.inAt)}–${hm(day.outAt)}`, 'out'];
  const next = !day.inAt ? 'in' : !day.outAt ? 'out' : null;
  const todayP = _punchesOf(s.id, d).sort((a, b) => String(a.at).localeCompare(b.at));
  const hist = [];
  for (let i = 1; i <= 30; i++) { const dt = isoDay(new Date(Date.now() - i * 864e5)); const ps = _punchesOf(s.id, dt); if (ps.length) hist.push([dt, dayFromPunches(ps, cfg), ps]); }
  return `<section class="sa-card sa-me">
      <header><div><b>${esc(s.name)}</b><small>${esc(s.designation || 'Staff')} · ${nice(d)}</small></div>
        <span class="sa-face ${face ? 'ok' : 'no'}">${face ? 'Face enrolled' : 'Face pending'}</span></header>
      <div class="sa-status sa-${st[1]}"><span>${st[0]}</span>${day.inAt ? `<b id="saWorked">${fmtH(day.outAt ? day.hours : (Date.now() - new Date(day.inAt)) / 3600000)}</b>` : ''}</div>
      ${day.late ? `<p class="sa-warn">Late by ${day.lateMin} min (shift starts ${esc(cfg.shiftStart)})</p>` : ''}
      ${day.pending ? `<p class="sa-warn">Waiting for approval: ${esc(day.flags.join(' · '))}</p>` : ''}
      <dl class="sa-facts"><div><dt>Shift</dt><dd>${esc(cfg.shiftStart)} – ${esc(cfg.shiftEnd)}</dd></div>
        <div><dt>Site${sites.length > 1 ? 's' : ''}</dt><dd>${sites.length ? sites.map(x => `${esc(x.name)}${x.fence ? ` <small>(${x.fence.radius} m fence)</small>` : ' <small>(no fence)</small>'}`).join('<br>') : 'No site assigned'}</dd></div></dl>
      ${!face ? `<p class="sa-warn strong">Your face is not enrolled yet. Check-in needs face verification — ask your Admin to enroll your face from your staff profile.</p>` : ''}
      ${next ? `<button type="button" id="saPunchBtn" class="sa-big ${next}" onclick="window._stfPunch('${next}')" ${_busy ? 'disabled' : ''}>${next === 'in' ? 'Check In' : 'Check Out'}</button>` : `<p class="sa-done">Done for today. Worked ${fmtH(day.hours)}.</p>`}
      <button type="button" class="sp-btn ghost sm" onclick="window._stfCorrection()">Request correction</button>
    </section>
    ${todayP.length ? `<section class="sa-card"><h3>Today's punches</h3>${todayP.map(_punchRow).join('')}</section>` : ''}
    <section class="sa-card"><h3>My last 30 days</h3>${hist.length ? `<div class="pst-tw"><table class="pst-t"><thead><tr><th>Date</th><th>In</th><th>Out</th><th class="n">Hours</th><th>Status</th></tr></thead><tbody>${hist.map(([dt, dd, ps]) => `<tr><td data-l="Date">${nice(dt)}</td><td data-l="In">${hm(dd.inAt)}</td><td data-l="Out">${hm(dd.outAt)}</td><td class="n" data-l="Hours">${dd.outAt ? fmtH(dd.hours) : '—'}</td><td data-l="Status">${_dayBadges(dd, ps)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="sa-muted">No attendance in the last 30 days.</p>'}</section>`;
}
function _dayBadges(dd, ps) {
  const b = [];
  if (!dd.inAt) b.push(ps.some(p => p.approval === 'rejected') ? '<span class="sa-pill bad">Rejected</span>' : '<span class="sa-pill">—</span>');
  if (dd.inAt && !dd.outAt) b.push('<span class="sa-pill warn">No check-out</span>');
  if (dd.late) b.push('<span class="sa-pill warn">Late</span>');
  if (dd.half) b.push('<span class="sa-pill warn">Half day</span>');
  if (dd.pending) b.push('<span class="sa-pill flag">Pending</span>');
  if (dd.inAt && dd.outAt && !dd.late && !dd.half && !dd.pending) b.push('<span class="sa-pill ok">Present</span>');
  return b.join(' ');
}
function _punchRow(p) {
  const ap = { auto: ['Verified', 'ok'], pending: ['Pending approval', 'flag'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'] }[p.approval] || [p.approval, ''];
  return `<div class="sa-punch"><div><b>${p.type === 'in' ? 'In' : 'Out'} · ${hm(p.at)}</b>${p.kind === 'correction' ? ' <span class="sa-pill">Correction</span>' : ''}
      <small>${esc(FACE_LABEL[p.faceMatch] || p.faceMatch || '')}${p.faceScore != null ? ` (${p.faceScore})` : ''} · ${esc(GEO_LABEL[p.geofence] || p.geofence || '')}${p.distanceM != null ? ` · ${p.distanceM} m` : ''}${p.accuracyM != null ? ` · ±${p.accuracyM} m` : ''}${p.siteId ? ' · ' + esc(projName(p.siteId)) : ''}</small>
      ${p.remark ? `<small>Remark: ${esc(p.remark)}</small>` : ''}${p.approvalNote ? `<small>Admin note: ${esc(p.approvalNote)}${p.approvedByName ? ' — ' + esc(p.approvedByName) : ''}</small>` : ''}</div>
    <div class="sa-pr"><span class="sa-pill ${ap[1]}">${ap[0]}</span>${p.offline ? '<span class="sa-pill">Captured offline</span>' : ''}<span class="sa-pill ${p.syncStatus === 'queued' ? 'warn' : ''}">${p.syncStatus === 'queued' ? 'Waiting to sync' : 'Synced'}</span>${(p.photo || p.photoPath) ? `<button type="button" class="sp-btn ghost sm" onclick="window._stfPhoto('${p.id}')">Photo</button>` : ''}</div></div>`;
}
function _startTick(s) {
  const d = dayFromPunches(_punchesOf(s.id, today()), cfgOf(state, s));
  if (!d.inAt || d.outAt) return;
  _tick = setInterval(() => { const el = document.getElementById('saWorked'); if (!el) { clearInterval(_tick); return; } el.textContent = fmtH((Date.now() - new Date(d.inAt)) / 3600000); }, 30000);
}

// ── Check In / Check Out: face + GPS together ────────────────────────────────
let _cam = null, _shot = null, _res = null;
function _closeCam() { try { _cam?.stop(); } catch {} _cam = null; document.getElementById('saCamOverlay')?.remove(); _busy = false; const b = document.getElementById('saPunchBtn'); if (b) b.disabled = false; }
window._stfCloseCam = _closeCam;
window._stfPunch = async function (type) {
  if (_busy) return;
  const s = _myStaff(); if (!s) return;
  const day = dayFromPunches(_punchesOf(s.id, today()), cfgOf(state, s));
  if (type === 'in' && day.inAt) { showToast('Already checked in today', 'info'); return renderStaffAttendance(); }
  if (type === 'out' && (!day.inAt || day.outAt)) { showToast(day.outAt ? 'Already checked out today' : 'Check in first', 'info'); return renderStaffAttendance(); }
  // Anti-proxy (existing rule): your own card, your registered phone.
  const pre = checkPunch({ staff: s, uid: _me()?.supabaseId || '', deviceId: deviceId(), gps: { lat: 0, lng: 0 }, site: null });
  if (!pre.ok) { showToast(pre.msg, 'error'); return; }
  const enrolled = (state.staffFaces || []).find(f => f.staffId === s.id);
  if (!enrolled) { _info('Face not enrolled', 'Your face is not enrolled yet, so check-in can\'t be verified. Ask your Admin to enroll your face from your staff profile (Staff Attendance → Staff & face).'); return; }
  _busy = true; const btn = document.getElementById('saPunchBtn'); if (btn) btn.disabled = true;
  _shot = null; _res = { type, staffId: s.id, face: null, faceScore: null, gps: null, geo: null };
  const ov = document.createElement('div'); ov.id = 'saCamOverlay'; ov.className = 'sa-ov'; ov.__onBack = _closeCam;
  ov.innerHTML = `<div class="sa-sheet" role="dialog" aria-modal="true" aria-label="${type === 'in' ? 'Check in' : 'Check out'}">
    <header><b>${type === 'in' ? 'Check In' : 'Check Out'}</b><span>${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><button type="button" class="sa-x" aria-label="Close" onclick="window._stfCloseCam()">✕</button></header>
    <div class="sa-cam"><video id="saVideo" autoplay playsinline muted></video><div class="sa-ring"></div></div>
    <div class="sa-checks"><div id="saFaceLine" class="sa-line wait">Face: starting camera…</div><div id="saGeoLine" class="sa-line wait">Location: getting GPS…</div></div>
    <div id="saAct"></div></div>`;
  document.body.appendChild(ov);
  await Promise.all([_runFace(enrolled), _runGps(s)]);
  _decide(s);
};
async function _runFace(enrolled) {
  const line = document.getElementById('saFaceLine');
  const set = (t, c) => { if (line) { line.textContent = t; line.className = 'sa-line ' + c; } };
  let fm;
  const video = document.getElementById('saVideo');
  // Face check can't load (e.g. a browser that never fetched it, now offline): take a plain
  // selfie instead and send the punch for approval — never a silent pass.
  const fallbackSelfie = async (why) => {
    set(`Face: ${why} — selfie kept, punch needs Admin approval`, 'warn'); _res.face = 'unavailable';
    try {
      if (!_cam) { const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }); video.srcObject = stream; await video.play().catch(() => {}); _cam = { stream, stop: () => stream.getTracks().forEach(t => t.stop()) }; }
      await new Promise(r => setTimeout(r, 700));
      const c = document.createElement('canvas'), sc = Math.min(1, 640 / (video.videoWidth || 640)); c.width = (video.videoWidth || 640) * sc; c.height = (video.videoHeight || 480) * sc;
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/jpeg', 0.7); const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.7)); _shot = { dataUrl, blob };
    } catch { document.querySelector('.sa-cam')?.classList.add('off'); }
  };
  try { fm = await import('./faceMatch.js?v=1.0.0'); } catch { return fallbackSelfie('face check not available offline on this device'); }
  try { _cam = await fm.openCamera(video); }
  catch (e) {
    const ce = fm.cameraError(e);
    if (ce.code === 'no_camera') { set('Face: no camera on this device — punch needs Admin approval', 'warn'); _res.face = 'no_camera'; document.querySelector('.sa-cam')?.classList.add('off'); return; }
    set('Face: ' + ce.msg, 'bad'); _res.face = 'camera_error'; _res.camMsg = ce.msg; document.querySelector('.sa-cam')?.classList.add('off'); return;
  }
  set('Face: loading face check…', 'wait');
  try { await fm.loadFace(); } catch (e) { return fallbackSelfie(navigator.onLine === false ? 'face check not available offline on this device' : 'this device can\'t run the face check'); }
  set('Face: look at the camera…', 'wait');
  const f = await fm.scanVideo(video, { tries: 8, onTick: i => set(`Face: look at the camera… ${'•'.repeat(i % 4 + 1)}`, 'wait') });
  if (!f) { set('Face: no clear face found — face the camera in good light and retry', 'bad'); _res.face = 'no_face'; return; }
  const cfg = cfgOf(state);
  const m = matchFace(f.descriptor, enrolled, cfg.faceThreshold);
  _res.face = m.matched ? 'matched' : 'mismatch'; _res.faceScore = m.distance;
  try { _shot = await fm.snapshot(video); } catch {}
  set(m.matched ? `Face: matched ✓ (${m.distance})` : `Face: did not match (${m.distance}) — retry in good light`, m.matched ? 'ok' : 'bad');
}
async function _runGps(s) {
  const line = document.getElementById('saGeoLine');
  const gps = await getGps();
  _res.gps = gps;
  _res.geo = evalGeofence({ gps, sites: staffSites(s, state.projects), cfg: cfgOf(state, s) });
  const g = _res.geo;
  const txt = !gps ? 'Location: not available — turn on location and allow it for True Site Sync' : `Location: ${GEO_LABEL[g.status]}${g.distance != null ? ` · ${g.distance} m from ${g.siteName}` : ''} · ±${g.accuracy} m`;
  if (line) { line.textContent = txt; line.className = 'sa-line ' + (g.status === 'inside' || g.status === 'no_fence' ? 'ok' : g.status === 'outside' && cfgOf(state, s).strictGeofence ? 'bad' : 'warn'); }
}
function _decide(s) {
  const act = document.getElementById('saAct'); if (!act) return;
  const cfg = cfgOf(state, s), r = _res;
  const retry = `<button type="button" class="sp-btn ghost" onclick="window._stfRetry()">Retry</button>`;
  if (['no_face', 'error', 'camera_error'].includes(r.face)) {
    act.innerHTML = `<p class="sa-warn strong">${esc(r.camMsg || 'Face could not be verified.')} The punch was not saved.</p>
      <div class="sa-row">${retry}${r.face === 'camera_error' ? `<label class="sp-btn ghost">Use photo<input type="file" accept="image/*" capture="user" hidden onchange="window._stfPhotoFallback(this)"></label>` : ''}</div>`;
    return;
  }
  const d = decidePunch({ face: r.face, geo: r.geo, cfg, remark: 'x' });
  if (!d.ok) { act.innerHTML = `<p class="sa-warn strong">${esc(d.msg)}</p><div class="sa-row">${retry}</div>`; return; }
  const pending = d.approval === 'pending';
  act.innerHTML = `${pending ? `<p class="sa-warn">${esc(d.reasons.join(' · '))}. Add a remark — this punch will be sent for approval.</p>
      <label class="sp-f">Remark *<textarea id="saRemark" rows="2" placeholder="e.g. Client office meeting, will reach site at 2 pm"></textarea></label>` : ''}
    <div class="sa-row">${pending ? retry : ''}<button type="button" id="saConfirm" class="sa-big ${r.type}" onclick="window._stfConfirm()">${pending ? 'Submit for approval' : (r.type === 'in' ? 'Confirm Check In' : 'Confirm Check Out')}</button></div>`;
}
window._stfRetry = async function () {
  const s = _myStaff(); if (!s) return;
  const enrolled = (state.staffFaces || []).find(f => f.staffId === s.id);
  document.getElementById('saAct').innerHTML = '';
  try { _cam?.stop(); } catch {} _cam = null; document.querySelector('.sa-cam')?.classList.remove('off');
  await Promise.all([_runFace(enrolled), _runGps(s)]); _decide(s);
};
window._stfPhotoFallback = async function (input) {
  const file = input.files && input.files[0]; if (!file) return;
  const s = _myStaff(); const enrolled = (state.staffFaces || []).find(f => f.staffId === s.id);
  const line = document.getElementById('saFaceLine'); if (line) { line.textContent = 'Face: checking photo…'; line.className = 'sa-line wait'; }
  try {
    const fm = await import('./faceMatch.js?v=1.0.0'); const img = await fm.imageFromFile(file); const f = await fm.readFace(img);
    if (!f) { _res.face = 'no_face'; if (line) { line.textContent = 'Face: no clear face in the photo'; line.className = 'sa-line bad'; } return _decide(s); }
    const m = matchFace(f.descriptor, enrolled, cfgOf(state).faceThreshold);
    _res.face = m.matched ? 'matched' : 'mismatch'; _res.faceScore = m.distance; _res.camMsg = '';
    const c = document.createElement('canvas'), sc = Math.min(1, 480 / img.width); c.width = img.width * sc; c.height = img.height * sc; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    _shot = { dataUrl: c.toDataURL('image/jpeg', 0.6), blob: file };
    if (line) { line.textContent = m.matched ? `Face: matched ✓ (${m.distance})` : `Face: did not match (${m.distance})`; line.className = 'sa-line ' + (m.matched ? 'ok' : 'bad'); }
  } catch { _res.face = 'error'; }
  _decide(s);
};
window._stfConfirm = async function () {
  const s = _myStaff(); if (!s || !_res) return;
  const btn = document.getElementById('saConfirm'); if (btn?.disabled) return; if (btn) btn.disabled = true;
  const cfg = cfgOf(state, s), r = _res;
  const remark = (document.getElementById('saRemark')?.value || '').trim();
  const d = decidePunch({ face: r.face, geo: r.geo, cfg, remark });
  if (!d.ok) { showToast(d.msg, 'error'); if (btn) btn.disabled = false; document.getElementById('saRemark')?.focus(); return; }
  // Same-day duplicate guard (a second tap, or a punch that synced in from another device meanwhile).
  const day = dayFromPunches(_punchesOf(s.id, today()), cfg);
  if ((r.type === 'in' && day.inAt) || (r.type === 'out' && (!day.inAt || day.outAt))) { showToast('Already recorded', 'info'); _closeCam(); return renderStaffAttendance(); }
  const offline = !(syncMod.isOnline?.() ?? navigator.onLine) || navigator.onLine === false;
  let photoPath = null, photo = null;
  if (_shot) {
    if (!offline && syncMod.getOrgId?.() && _shot.blob) { try { const f = new File([_shot.blob], `punch-${Date.now()}.jpg`, { type: 'image/jpeg' }); const ref = await uploadExecMedia(f, 'staff', 'staff'); if (ref) photoPath = ref.path; } catch {} }
    if (!photoPath) photo = await _thumb(_shot.dataUrl, 240);
  }
  const now = new Date(), me = _me(), dev = deviceId(), g = r.geo || {};
  const p = {
    id: 'sp_' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 7), kind: 'punch', type: r.type,
    orgId: syncMod.getOrgId?.() || '', staffId: s.id, userId: me?.supabaseId || '', userName: me?.name || s.name,
    siteId: g.siteId || '', date: isoDay(now), at: now.toISOString(), deviceTimestamp: now.toISOString(),
    faceMatch: r.face, faceScore: r.faceScore, lat: r.gps?.lat ?? null, lng: r.gps?.lng ?? null, accuracyM: r.gps?.acc ?? null,
    geofence: g.status || 'no_gps', distanceM: g.distance ?? null, radiusM: g.radius ?? null, remark, reasons: d.reasons,
    approval: d.approval, approvalNote: '', deviceId: dev, offline, syncStatus: 'queued', photoPath, photo,
  };
  window.stampCreate?.(p);
  (state.staffPunches = state.staffPunches || []).push(p);
  if (!s.boundDevice) { s.boundDevice = dev; s.boundAt = p.at; }   // first punch registers this phone (existing rule)
  _applyDay(s, p.date);
  saveAllData();
  if (d.approval === 'pending') try { window.notifyOwners?.({ type: 'attendance', title: 'Attendance needs approval', body: `${s.name} · ${r.type === 'in' ? 'check-in' : 'check-out'} ${hm(p.at)} · ${d.reasons.join(', ')}`, data: { view: 'staffAttView' } }); } catch {}
  _closeCam();
  showToast(d.approval === 'pending' ? 'Sent for approval' + (offline ? ' — saved offline, will sync' : '') : `${r.type === 'in' ? 'Checked in' : 'Checked out'} at ${hm(p.at)}${offline ? ' — saved offline, will sync' : ''}`, d.approval === 'pending' ? 'warning' : 'success');
  renderStaffAttendance();
};
function _thumb(dataUrl, w) {
  return new Promise(res => { if (!dataUrl) return res(null); const i = new Image(); i.onload = () => { const sc = Math.min(1, w / i.width), c = document.createElement('canvas'); c.width = i.width * sc; c.height = i.height * sc; c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.5)); }; i.onerror = () => res(null); i.src = dataUrl; });
}
function _info(title, msg) {
  const ov = document.createElement('div'); ov.id = 'saInfoOverlay'; ov.className = 'sa-ov'; ov.__onBack = () => ov.remove();
  ov.innerHTML = `<div class="sa-sheet small" role="alertdialog"><header><b>${esc(title)}</b><button type="button" class="sa-x" aria-label="Close" onclick="document.getElementById('saInfoOverlay').remove()">✕</button></header><p class="sa-warn strong">${esc(msg)}</p></div>`;
  document.body.appendChild(ov);
}
window._stfPhoto = async function (id) {
  const p = (state.staffPunches || []).find(x => x.id === id); if (!p) return;
  let src = p.photo; if (!src && p.photoPath) src = await signedExecUrl(p.photoPath);
  const face = (state.staffFaces || []).find(f => f.staffId === p.staffId);
  const ov = document.createElement('div'); ov.id = 'saPhotoOverlay'; ov.className = 'sa-ov'; ov.__onBack = () => ov.remove();
  ov.onclick = e => { if (e.target === ov) ov.remove(); };
  ov.innerHTML = `<div class="sa-sheet small"><header><b>Punch photo</b><button type="button" class="sa-x" aria-label="Close" onclick="document.getElementById('saPhotoOverlay').remove()">✕</button></header>
    <div class="sa-photos"><figure>${src ? `<img src="${esc(src)}" alt="Punch photo">` : '<p class="sa-muted">Photo not available</p>'}<figcaption>${p.type === 'in' ? 'Check-in' : 'Check-out'} ${hm(p.at)}</figcaption></figure>
      ${face?.thumb ? `<figure><img src="${esc(face.thumb)}" alt="Enrolled face"><figcaption>Enrolled ${nice(String(face.enrolledAt || '').slice(0, 10))}</figcaption></figure>` : ''}</div></div>`;
  document.body.appendChild(ov);
};

// ── correction / regularization request (staff) ──────────────────────────────
window._stfCorrection = function () {
  const s = _myStaff(); if (!s) return;
  openFormModal('Request attendance correction', `<div class="sp-form">
    <p class="sp-note">For a missed check-out or a wrong time. Your Admin approves it before it counts.</p>
    <div class="sp-2"><label class="sp-f">Date<input id="saCDate" type="date" max="${today()}" value="${today()}"></label>
      <label class="sp-f">Punch<select id="saCType"><option value="out">Check-out</option><option value="in">Check-in</option></select></label></div>
    <label class="sp-f">Time<input id="saCTime" type="time" value="18:00"></label>
    <label class="sp-f">Reason *<textarea id="saCReason" rows="2" placeholder="e.g. Forgot to check out, left site at 6 pm"></textarea></label></div>`,
    { grid: 1, width: 440, onSave: 'window._stfCorrectionSave()', saveLabel: 'Send request' });
};
window._stfCorrectionSave = function () {
  const s = _myStaff(); if (!s) return;
  const v = id => document.getElementById(id)?.value || '';
  const reason = v('saCReason').trim(); if (!reason) { showToast('Give a reason', 'error'); return; }
  const date = v('saCDate') || today(), type = v('saCType'), at = new Date(`${date}T${v('saCTime') || '18:00'}:00`).toISOString();
  if (at > new Date().toISOString()) { showToast('That time is in the future', 'error'); return; }
  _savePunch({ kind: 'correction', type, staff: s, date, at, remark: reason, approval: 'pending', reasons: ['Correction request'] });
  closeFormModal(); showToast('Correction sent for approval', 'success'); renderStaffAttendance();
};
function _savePunch({ kind, type, staff, date, at, remark, approval, reasons, approvedBy }) {
  const me = _me(), now = new Date();
  const p = { id: 'sp_' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 7), kind, type, orgId: syncMod.getOrgId?.() || '', staffId: staff.id, userId: me?.supabaseId || '', userName: me?.name || '',
    siteId: staff.siteIds?.[0] || staff.projectId || '', date, at, deviceTimestamp: now.toISOString(), faceMatch: 'not_checked', faceScore: null, lat: null, lng: null, accuracyM: null, geofence: 'no_gps', distanceM: null,
    remark, reasons, approval, approvalNote: '', deviceId: deviceId(), offline: navigator.onLine === false, syncStatus: 'queued' };
  if (approvedBy) Object.assign(p, approvedBy);
  window.stampCreate?.(p);
  (state.staffPunches = state.staffPunches || []).push(p);
  _applyDay(staff, date); saveAllData();
  return p;
}

// ── Team board ───────────────────────────────────────────────────────────────
const ORDER = ['flagged', 'late', 'present', 'checked_out', 'not_in', 'absent', 'on_leave', 'off'];
function _board() {
  const staff = _visibleStaff(), now = new Date();
  const sites = [...new Set(staff.flatMap(s => staffSites(s, state.projects).map(x => x.id)))];
  const roles = [...new Set(staff.map(s => s.designation).filter(Boolean))].sort();
  const rows = staff.filter(s => (!V.site || staffSites(s, state.projects).some(x => x.id === V.site)) && (!V.role || s.designation === V.role))
    .map(s => ({ s, st: boardStatus({ staff: s, date: V.date, punches: state.staffPunches, leaves: state.staffLeaves, cfg: cfgOf(state, s), now }), day: dayFromPunches(_punchesOf(s.id, V.date), cfgOf(state, s)) }));
  const counts = {}; rows.forEach(r => { counts[r.st] = (counts[r.st] || 0) + 1; });
  const shown = rows.filter(r => !V.status || r.st === V.status).sort((a, b) => ORDER.indexOf(a.st) - ORDER.indexOf(b.st) || String(a.s.name).localeCompare(b.s.name));
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  return `<section class="sa-bar"><input type="date" value="${V.date}" max="${today()}" onchange="window._stfSet('date',this.value)" aria-label="Date">
      <select onchange="window._stfSet('site',this.value)" aria-label="Site">${opt('', 'All sites', V.site)}${sites.map(id => opt(id, projName(id), V.site)).join('')}</select>
      <select onchange="window._stfSet('role',this.value)" aria-label="Role">${opt('', 'All roles', V.role)}${roles.map(r => opt(r, r, V.role)).join('')}</select></section>
    <section class="sa-counts">${ORDER.filter(k => counts[k] || ['present', 'late', 'checked_out', 'flagged', 'absent', 'on_leave'].includes(k)).map(k => `<button type="button" class="sa-count s-${k}${V.status === k ? ' on' : ''}" onclick="window._stfSet('status', '${V.status === k ? '' : k}')"><b>${counts[k] || 0}</b><span>${STATUS_LABEL[k]}</span></button>`).join('')}</section>
    <section class="sa-card">${shown.length ? shown.map(({ s, st, day }) => `<div class="sa-brow" role="button" tabindex="0" onclick="window._stfStaff('${s.id}')">
        <div><b>${esc(s.name)}</b><small>${esc([s.designation, staffSites(s, state.projects).map(x => x.name).join(', ')].filter(Boolean).join(' · '))}</small>
          ${day.inAt ? `<small>In ${hm(day.inAt)}${day.outAt ? ` · Out ${hm(day.outAt)} · ${fmtH(day.hours)}` : ''}${day.flags.length ? ' · ' + esc(day.flags.join(', ')) : ''}</small>` : ''}</div>
        <span class="sa-pill s-${st}">${STATUS_LABEL[st]}</span></div>`).join('') : `<p class="sa-muted">${staff.length ? 'No staff match these filters.' : 'No staff you can see yet.'}</p>`}</section>`;
}
window._stfStaff = function (id) {
  const s = _allStaff().find(x => x.id === id); if (!s) return;
  const cfg = cfgOf(state, s);
  const ps = _punchesOf(s.id).sort((a, b) => String(b.at).localeCompare(a.at)).slice(0, 40);
  const leave = (state.staffLeaves || []).find(l => l.staffId === id && l.date === V.date && l.status !== 'cancelled');
  const admin = _mayApproveId(id) || _isFull();
  openFormModal(`${esc(s.name)} · attendance`, `<div class="sp-form">
    <p class="sp-note">${esc(s.designation || 'Staff')} · shift ${esc(cfg.shiftStart)}–${esc(cfg.shiftEnd)} · face ${(state.staffFaces || []).some(f => f.staffId === id) ? 'enrolled' : 'pending'}</p>
    ${admin ? `<button type="button" class="sp-btn ghost sm" onclick="window._stfLeave('${id}')">${leave ? 'Cancel leave on ' : 'Mark on leave · '}${nice(V.date)}</button>` : ''}
    ${ps.length ? ps.map(p => `<div><small class="sa-muted">${nice(p.date)}</small>${_punchRow(p)}</div>`).join('') : '<p class="sa-muted">No punches yet.</p>'}</div>`, { grid: 1, width: 560 });
};
window._stfLeave = function (id) {
  const s = _allStaff().find(x => x.id === id); if (!s) return;
  state.staffLeaves = state.staffLeaves || [];
  const l = state.staffLeaves.find(x => x.staffId === id && x.date === V.date && x.status !== 'cancelled');
  if (l) { l.status = 'cancelled'; l.updatedAt = Date.now(); }
  else { const rec = { id: 'sl_' + Date.now().toString(36), staffId: id, date: V.date, status: 'approved', byName: _me()?.name || '' }; window.stampCreate?.(rec); state.staffLeaves.push(rec); }
  saveAllData(); closeFormModal(); renderStaffAttendance();
  showToast(l ? 'Leave cancelled' : `${s.name} marked on leave`, 'success');
};

// ── Approvals ────────────────────────────────────────────────────────────────
function _approvals(q) {
  if (!q.length) return `<section class="sa-card sa-empty"><h3>Nothing waiting</h3><p>Flagged punches, correction requests and missed check-outs show here.</p></section>`;
  const name = id => _allStaff().find(s => s.id === id)?.name || 'Staff';
  return q.map(x => {
    if (x.kind === 'missed_out') return `<section class="sa-card sa-ap"><header><b>${esc(name(x.staffId))}</b><span class="sa-pill warn">Missed check-out</span></header>
      <p>${nice(x.date)} · checked in ${hm(x.inAt)}, no check-out.</p>
      <div class="sa-row"><input type="time" id="saMo_${x.staffId}_${x.date}" value="18:00" aria-label="Check-out time"><input id="saMoN_${x.staffId}_${x.date}" placeholder="Admin note" aria-label="Admin note">
        <button type="button" class="sp-btn sm" onclick="window._stfMissed('${x.staffId}','${x.date}',true)">Set check-out</button><button type="button" class="sp-btn ghost sm" onclick="window._stfMissed('${x.staffId}','${x.date}',false)">Dismiss</button></div></section>`;
    const p = x.punch;
    return `<section class="sa-card sa-ap"><header><b>${esc(name(p.staffId))}</b><span class="sa-pill flag">${x.kind === 'correction' ? 'Correction request' : 'Flagged punch'}</span></header>
      <p>${nice(p.date)} · ${p.type === 'in' ? 'Check-in' : 'Check-out'} ${hm(p.at)}${p.offline ? ' · captured offline' : ''}</p>
      ${_punchRow(p)}
      <div class="sa-row"><input id="saApN_${p.id}" placeholder="Admin note (optional)" aria-label="Admin note">
        <button type="button" class="sp-btn sm" onclick="window._stfDecide('${p.id}','approved')">Approve</button><button type="button" class="sp-btn ghost sm sa-rej" onclick="window._stfDecide('${p.id}','rejected')">Reject</button></div></section>`;
  }).join('');
}
window._stfDecide = function (id, verdict) {
  const p = (state.staffPunches || []).find(x => x.id === id); if (!p) return;
  if (!_mayApproveId(p.staffId)) { showToast('You can\'t approve this staff member\'s attendance', 'error'); return; }
  const note = (document.getElementById('saApN_' + id)?.value || '').trim();
  if (verdict === 'rejected' && !note && !confirm('Reject without a note?')) return;
  const me = _me();
  Object.assign(p, { approval: verdict, approvalNote: note, approvedBy: me?.supabaseId || '', approvedByName: me?.name || '', approvedAt: new Date().toISOString(), updatedAt: Date.now() });
  const s = _allStaff().find(x => x.id === p.staffId); if (s) _applyDay(s, p.date);
  saveAllData(); renderStaffAttendance();
  showToast(verdict === 'approved' ? 'Approved' : 'Rejected', verdict === 'approved' ? 'success' : 'warning');
};
window._stfMissed = function (staffId, date, set) {
  const s = _allStaff().find(x => x.id === staffId); if (!s || !_mayApproveId(staffId)) return;
  const me = _me(), note = (document.getElementById(`saMoN_${staffId}_${date}`)?.value || '').trim();
  if (set) {
    const t = document.getElementById(`saMo_${staffId}_${date}`)?.value || '18:00';
    _savePunch({ kind: 'correction', type: 'out', staff: s, date, at: new Date(`${date}T${t}:00`).toISOString(), remark: note || 'Missed check-out set by admin', approval: 'approved', reasons: ['Missed check-out'],
      approvedBy: { approvalNote: note, approvedBy: me?.supabaseId || '', approvedByName: me?.name || '', approvedAt: new Date().toISOString() } });
  } else {
    const inP = dayFromPunches(_punchesOf(staffId, date), cfgOf(state, s)).inPunch;
    if (inP) { inP.missedOutAck = true; inP.missedOutNote = note; inP.updatedAt = Date.now(); saveAllData(); }
  }
  renderStaffAttendance(); showToast(set ? 'Check-out set' : 'Dismissed', 'success');
};

// ── Monthly summary (Reports hub has the PDF / Excel) ────────────────────────
function _month() {
  const rows = monthSummary({ staff: _visibleStaff().filter(s => !V.site || staffSites(s, state.projects).some(x => x.id === V.site)), punches: state.staffPunches, leaves: state.staffLeaves, month: V.month, S: state });
  return `<section class="sa-bar"><input type="month" value="${V.month}" onchange="window._stfSet('month',this.value)" aria-label="Month">
      <button type="button" class="sp-btn sm" onclick="window._stfReport()">PDF / Excel in Reports</button></section>
    <section class="sa-card"><div class="pst-tw"><table class="pst-t"><thead><tr><th>Staff</th><th class="n">Present</th><th class="n">Late</th><th class="n">Half day</th><th class="n">Absent</th><th class="n">Leave</th><th class="n">Hours</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td data-l="Staff">${esc(r.name)}<small>${esc(r.designation)}${r.pending ? ` · ${r.pending} pending` : ''}</small></td><td class="n" data-l="Present">${r.present}</td><td class="n" data-l="Late">${r.late}</td><td class="n" data-l="Half day">${r.half}</td><td class="n" data-l="Absent">${r.absent}</td><td class="n" data-l="Leave">${r.leave}</td><td class="n" data-l="Hours">${r.hours}</td></tr>`).join('') || '<tr class="pst-none"><td colspan="7">No staff.</td></tr>'}</tbody></table></div></section>`;
}
window._stfReport = function () {
  window.switchView?.('reportsView');
  setTimeout(() => { window._rptRunReport?.('staff_attendance_monthly'); setTimeout(() => { const f = document.getElementById('rptFilterDateFrom'); if (f) { f.value = V.month + '-01'; f.dispatchEvent(new Event('change', { bubbles: true })); } }, 150); }, 120);
};

// ── Staff & face (Admin) ─────────────────────────────────────────────────────
function _staffTab() {
  const cfg = cfgOf(state);
  const staff = _allStaff().sort((a, b) => String(a.name).localeCompare(b.name));
  const projs = (state.projects || []).filter(p => !p.archived);
  return `<section class="sa-bar"><button type="button" class="sp-btn sm" onclick="window._staffForm?.()">+ Add staff</button></section>
    <section class="sa-card">${staff.map(s => {
      const f = (state.staffFaces || []).find(x => x.staffId === s.id), c = cfgOf(state, s);
      return `<div class="sa-srow"><div><b>${esc(s.name)}</b><small>${esc(s.designation || 'Staff')} · ${esc(staffSites(s, state.projects).map(x => x.name).join(', ') || 'No site')} · ${esc(c.shiftStart)}–${esc(c.shiftEnd)}</small>
          <small>${s.userId ? 'Login: ' + esc(s.userEmail || 'linked') : '<span class="sa-bad">No login linked</span>'}${s.boundDevice ? ' · phone registered' : ''}</small></div>
        <div class="sa-pr"><span class="sa-face ${f ? 'ok' : 'no'}">${f ? 'Enrolled' : 'Pending'}</span>
          <button type="button" class="sp-btn sm" onclick="window._stfEnroll('${s.id}')">${f ? 'Reset face' : 'Register face'}</button>
          <button type="button" class="sp-btn ghost sm" onclick="window._staffForm?.('${s.id}')">Edit</button></div></div>`;
    }).join('') || '<p class="sa-muted">No staff yet. Tap + Add staff.</p>'}</section>
    <section class="sa-card"><h3>Site geofences</h3>${projs.map(p => `<div class="sa-srow"><div><b>${esc(p.name)}</b><small>${p.siteGps?.lat != null ? `${p.siteGps.lat}, ${p.siteGps.lng} · radius ${p.siteGps.radius || 300} m` : 'No fence — punches are recorded but not checked against a site'}</small></div>
        <div class="sa-pr"><button type="button" class="sp-btn ghost sm" onclick="window._stfFence('${p.id}')">${p.siteGps?.lat != null ? 'Edit' : 'Set fence'}</button></div></div>`).join('') || '<p class="sa-muted">No sites.</p>'}</section>
    <section class="sa-card"><h3>Rules</h3><div class="sp-form">
      <label class="sa-chk"><input type="checkbox" id="saStrict" ${cfg.strictGeofence ? 'checked' : ''}> <span><b>Strict geofence</b> — refuse punches outside the site fence (off: allowed with a remark, sent for approval)</span></label>
      <div class="sp-3"><label class="sp-f">Grace (min)<input id="saGrace" type="number" inputmode="numeric" value="${cfg.graceMin}"></label>
        <label class="sp-f">Half day below (h)<input id="saHalf" type="number" inputmode="decimal" value="${cfg.halfDayHours}"></label>
        <label class="sp-f">Max GPS error (m)<input id="saAcc" type="number" inputmode="numeric" value="${cfg.maxAccuracyM}"></label></div>
      <div class="sp-3"><label class="sp-f">Default shift start<input id="saSS" type="time" value="${cfg.shiftStart}"></label>
        <label class="sp-f">Default shift end<input id="saSE" type="time" value="${cfg.shiftEnd}"></label>
        <label class="sp-f">Face match strictness<select id="saThr">${[['0.4', 'Strict'], ['0.45', 'Standard'], ['0.5', 'Relaxed']].map(([v, l]) => `<option value="${v}" ${String(cfg.faceThreshold) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <button type="button" class="sp-btn" onclick="window._stfSaveRules()">Save rules</button></div></section>`;
}
window._stfSaveRules = function () {
  const v = id => document.getElementById(id)?.value;
  const num = (x, d) => { const n = parseFloat(x); return Number.isFinite(n) && n >= 0 ? n : d; };
  state.staffAttSettings = { ...(state.staffAttSettings || {}), strictGeofence: !!document.getElementById('saStrict')?.checked, graceMin: num(v('saGrace'), DEFAULTS.graceMin), halfDayHours: num(v('saHalf'), DEFAULTS.halfDayHours),
    maxAccuracyM: num(v('saAcc'), DEFAULTS.maxAccuracyM) || DEFAULTS.maxAccuracyM, shiftStart: v('saSS') || DEFAULTS.shiftStart, shiftEnd: v('saSE') || DEFAULTS.shiftEnd, faceThreshold: num(v('saThr'), DEFAULTS.faceThreshold), updatedAt: Date.now() };
  saveAllData(); showToast('Rules saved', 'success'); renderStaffAttendance();
};
window._stfFence = function (pid) {
  const p = (state.projects || []).find(x => x.id === pid); if (!p) return;
  const g = p.siteGps || {};
  openFormModal(`Site fence · ${esc(p.name)}`, `<div class="sp-form">
    <button type="button" class="sp-btn ghost" onclick="window._stfFenceHere()">Use my current location</button>
    <div class="sp-2"><label class="sp-f">Latitude<input id="saFLat" type="number" inputmode="decimal" step="any" value="${g.lat ?? ''}"></label><label class="sp-f">Longitude<input id="saFLng" type="number" inputmode="decimal" step="any" value="${g.lng ?? ''}"></label></div>
    <label class="sp-f">Radius (m)<input id="saFRad" type="number" inputmode="numeric" value="${g.radius || 300}"></label>
    <p id="saFMsg" class="sp-note">Stand at the centre of the site and tap "Use my current location", or type the coordinates.</p>
    ${g.lat != null ? `<button type="button" class="sp-btn ghost sm" onclick="window._stfFenceSave('${pid}',true)">Remove fence</button>` : ''}</div>`,
    { grid: 1, width: 440, onSave: `window._stfFenceSave('${pid}')`, saveLabel: 'Save fence' });
};
window._stfFenceHere = async function () {
  const m = document.getElementById('saFMsg'); if (m) m.textContent = 'Getting your location…';
  const g = await getGps();
  if (!g) { if (m) m.textContent = 'Location not available — turn on location and allow it.'; return; }
  document.getElementById('saFLat').value = g.lat; document.getElementById('saFLng').value = g.lng;
  if (m) m.textContent = `Got it (±${g.acc} m).${g.acc > 50 ? ' Accuracy is low — wait a moment outdoors and try again for a better fix.' : ''}`;
};
window._stfFenceSave = function (pid, remove) {
  const p = (state.projects || []).find(x => x.id === pid); if (!p) return;
  if (remove) { if (!confirm('Remove this site\'s fence?')) return; p.siteGps = null; }
  else {
    const lat = parseFloat(document.getElementById('saFLat')?.value), lng = parseFloat(document.getElementById('saFLng')?.value), r = parseInt(document.getElementById('saFRad')?.value, 10);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) { showToast('Enter a valid latitude and longitude', 'error'); return; }
    p.siteGps = { lat, lng, radius: r > 0 ? r : 300, setAt: new Date().toISOString() };
  }
  p.updatedAt = Date.now(); saveAllData(); closeFormModal(); renderStaffAttendance();
  showToast(remove ? 'Fence removed' : 'Fence saved', 'success');
};

// ── Face enrollment (Admin, with the staff member in front of the camera) ───
window._stfEnroll = async function (staffId) {
  const s = _allStaff().find(x => x.id === staffId); if (!s) return;
  if (!_canManage()) { showToast('Only an Admin can enroll faces', 'error'); return; }
  const had = (state.staffFaces || []).find(f => f.staffId === staffId);
  if (had && !confirm(`Reset ${s.name}'s face? The new scan replaces the old one.`)) return;
  if (_busy) return; _busy = true;
  const ov = document.createElement('div'); ov.id = 'saCamOverlay'; ov.className = 'sa-ov'; ov.__onBack = _closeCam;
  ov.innerHTML = `<div class="sa-sheet" role="dialog" aria-modal="true" aria-label="Enroll face"><header><b>Enroll face · ${esc(s.name)}</b><button type="button" class="sa-x" aria-label="Close" onclick="window._stfCloseCam()">✕</button></header>
    <div class="sa-cam"><video id="saVideo" autoplay playsinline muted></video><div class="sa-ring"></div></div>
    <div class="sa-checks"><div id="saFaceLine" class="sa-line wait">Starting camera…</div></div>
    <p class="sp-note">${esc(s.name)} looks straight at the camera in good light. Three samples are taken.</p><div id="saAct"></div></div>`;
  document.body.appendChild(ov);
  const line = document.getElementById('saFaceLine'), set = (t, c) => { if (line) { line.textContent = t; line.className = 'sa-line ' + c; } };
  let fm; try { fm = await import('./faceMatch.js?v=1.0.0'); } catch { set('Could not load the face check', 'bad'); return; }
  const video = document.getElementById('saVideo');
  try { _cam = await fm.openCamera(video); }
  catch (e) {
    const ce = fm.cameraError(e); set(ce.msg, 'bad'); document.querySelector('.sa-cam')?.classList.add('off');
    document.getElementById('saAct').innerHTML = `<label class="sp-btn">Use a photo instead<input type="file" accept="image/*" capture="user" hidden onchange="window._stfEnrollPhoto(this,'${staffId}')"></label>`;
    return;
  }
  try { set('Loading face check…', 'wait'); await fm.loadFace(); } catch (e) { set('This device can\'t run the face check', 'bad'); return; }
  const samples = []; let thumb = null;
  for (let i = 0; i < 3 && document.getElementById('saVideo'); i++) {
    const f = await fm.scanVideo(video, { tries: 8, onTick: () => set(`Sample ${i + 1} of 3 — look at the camera…`, 'wait') });
    if (!f) { set('No clear face found — better light, face the camera, then tap Retry', 'bad'); document.getElementById('saAct').innerHTML = `<button type="button" class="sp-btn" onclick="window._stfCloseCam();window._stfEnroll('${staffId}')">Retry</button>`; return; }
    samples.push(f.descriptor);
    if (!thumb) { try { thumb = await _thumb((await fm.snapshot(video, 320)).dataUrl, 160); } catch {} }
    await new Promise(r => setTimeout(r, 400));
  }
  _saveFace(s, samples, thumb); set(`Enrolled ✓ (${samples.length} samples)`, 'ok');
  setTimeout(() => { _closeCam(); renderStaffAttendance(); showToast(`${s.name}'s face enrolled`, 'success'); }, 600);
};
window._stfEnrollPhoto = async function (input, staffId) {
  const s = _allStaff().find(x => x.id === staffId); const file = input.files && input.files[0]; if (!s || !file) return;
  const fm = await import('./faceMatch.js?v=1.0.0'); const img = await fm.imageFromFile(file);
  const f = await fm.readFace(img).catch(() => null);
  if (!f) { showToast('No clear face in that photo', 'error'); return; }
  const c = document.createElement('canvas'), sc = Math.min(1, 160 / img.width); c.width = img.width * sc; c.height = img.height * sc; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  _saveFace(s, [f.descriptor], c.toDataURL('image/jpeg', 0.5)); _closeCam(); renderStaffAttendance(); showToast(`${s.name}'s face enrolled`, 'success');
};
function _saveFace(s, descriptors, thumb) {
  keepOnly('staffFaces', f => f.staffId !== s.id);
  const me = _me();
  const rec = { id: 'sf_' + s.id + '_' + Date.now().toString(36), staffId: s.id, descriptors, thumb, enrolledAt: new Date().toISOString(), enrolledBy: me?.supabaseId || '', enrolledByName: me?.name || '' };
  window.stampCreate?.(rec);
  (state.staffFaces = state.staffFaces || []).push(rec);
  s.faceStatus = 'enrolled'; s.faceEnrolledAt = rec.enrolledAt; s.updatedAt = Date.now();
  saveAllData();
}

if (typeof window !== 'undefined') window.renderStaffAttendance = renderStaffAttendance;
