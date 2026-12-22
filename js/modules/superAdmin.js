/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Apex Super Admin Command Center
 * ───────────────────────────────────────────────────────────
 * One-glance command over product, customers, support, sales,
 * revenue & churn. Every number is pulled from the live
 * `admin-data` edge function — nothing is fabricated. Modules
 * that depend on fields a given edge-function version does not
 * yet return degrade gracefully to an honest empty state.
 * ═══════════════════════════════════════════════════════════
 */

import { getSupabase, SUPABASE_URL } from '../database/supabase.js';
import { showToast } from './utils.js';

const SUPER_ADMINS = ['raghupadhiyar9@gmail.com', 'pjchauhan0704@gmail.com'];

let _data = null;      // cached admin payload
let _derived = null;   // computed churn / sales / revenue rollups
let _tab = 'overview';

/* ── access ───────────────────────────────────────────────── */
export async function isSuperAdmin() {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (session?.user) return SUPER_ADMINS.includes(session.user.email);
    const { data: { user } } = await sb.auth.getUser();
    return user && SUPER_ADMINS.includes(user.email);
  } catch { return false; }
}

async function _fetchAdminData() {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-data`, {
      headers: { 'Authorization': `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }
    });
    if (!res.ok) return null;
    _data = await res.json();
    _derived = _deriveIntel(_data);
    return _data;
  } catch (e) {
    console.error('[admin] fetch failed:', e);
    return null;
  }
}

/* ── small helpers ────────────────────────────────────────── */
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 86400000;
const now = () => Date.now();
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const t = (d) => (d ? new Date(d).getTime() : 0);
const daysSince = (d) => (d ? Math.floor((now() - t(d)) / DAY) : null);
const daysUntil = (d) => (d ? Math.ceil((t(d) - now()) / DAY) : null);
const waLink = (phone) => {
  const p = String(phone || '').replace(/[^0-9]/g, '');
  if (!p) return '';
  return 'https://wa.me/' + (p.length === 10 ? '91' + p : p);
};
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—');
const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/* ── derive intelligence from the raw payload ─────────────── */
function _deriveIntel(data) {
  if (!data) return null;
  const users = data.users || [];
  const orgs = data.orgs || [];
  const N = now();

  // org_id -> latest member activity (real signal from auth + data saves)
  const orgLastActive = {};
  users.forEach(u => {
    if (!u.org_id) return;
    const la = t(u.last_active);
    if (la && la > (orgLastActive[u.org_id] || 0)) orgLastActive[u.org_id] = la;
  });

  const companies = orgs.map(o => {
    const lastActive = orgLastActive[o.id] || t(o.last_paid_at) || 0;
    const plan = String(o.plan || 'free').toLowerCase();
    const paidUntil = t(o.paid_until);
    const everPaid = (o.payments || 0) > 0 || (o.paid_total || 0) > 0;
    const isPaid = everPaid && (!paidUntil || paidUntil >= N);
    const isLapsed = everPaid && paidUntil && paidUntil < N;
    const trialEnd = t(o.trial_ends_at) || (t(o.created_at) + 6 * DAY);
    const onTrial = !everPaid && plan === 'free';
    const trialDaysLeft = Math.ceil((trialEnd - N) / DAY);
    return {
      id: o.id, name: o.name || '(unnamed)', email: o.email || '', phone: o.phone || '',
      plan, seats: o.max_seats || 0, projects: o.projects || 0,
      createdAt: o.created_at, isActive: o.is_active !== false,
      lastActive: lastActive || null, dormantDays: lastActive ? Math.floor((N - lastActive) / DAY) : null,
      everPaid, isPaid, isLapsed, onTrial, trialEnd, trialDaysLeft,
      paidTotal: o.paid_total || 0, paidPlan: o.paid_plan || null,
      paidUntil: o.paid_until || null, pending: o.pending || 0,
    };
  });

  // Churn radar buckets (priority order matters for the UI)
  const risk = {
    lapsed: companies.filter(c => c.isLapsed),
    trialEnding: companies.filter(c => c.onTrial && c.trialDaysLeft >= 0 && c.trialDaysLeft <= 7),
    dormantPaid: companies.filter(c => c.isPaid && c.dormantDays != null && c.dormantDays >= 14),
    pendingPay: companies.filter(c => !c.isPaid && c.pending > 0),
  };

  // Revenue rollup
  const paid = companies.filter(c => c.everPaid);
  const planRev = {};
  paid.forEach(c => {
    const k = (c.paidPlan || c.plan || 'other');
    planRev[k] = planRev[k] || { plan: k, orgs: 0, revenue: 0 };
    planRev[k].orgs += 1; planRev[k].revenue += c.paidTotal;
  });
  const totalRevenue = (data.stats && data.stats.totalRevenue) || paid.reduce((s, c) => s + c.paidTotal, 0);
  const activeBook = companies.filter(c => c.isPaid).reduce((s, c) => s + c.paidTotal, 0);
  const payingNow = companies.filter(c => c.isPaid).length;

  return { companies, risk, planRev: Object.values(planRev).sort((a, b) => b.revenue - a.revenue), totalRevenue, activeBook, payingNow, paidEver: paid.length };
}

/* ── shell render ─────────────────────────────────────────── */
export async function renderSuperAdminDashboard() {
  const container = document.getElementById('superAdminContent');
  if (!container) return;
  container.innerHTML = `<div style="text-align:center;padding:48px;color:#94a3b8;">
    <div style="font-size:15px;font-weight:600;">Pulling live command data…</div>
    <div style="font-size:11px;margin-top:4px;">organizations · users · revenue · support · usage</div></div>`;

  const data = await _fetchAdminData();
  if (!data) {
    container.innerHTML = '<div style="text-align:center;padding:48px;color:#ef4444;font-weight:600;">Could not load command data. Confirm you are signed in as a super admin.</div>';
    return;
  }
  _injectStyles();

  const s = data.stats || {};
  const d = _derived || {};
  const attn = _attentionItems(data, d);

  const tabs = [
    ['overview', 'Command'],
    ['support', 'Support' + (s.errors24h ? ` (${s.errors24h})` : '')],
    ['health', 'Health & Churn'],
    ['sales', 'Sales'],
    ['product', 'Product'],
    ['revenue', 'Revenue'],
    ['users', 'Users'],
    ['orgs', 'Companies'],
  ];

  container.innerHTML = `
    ${attn.length ? `<div class="sa-attn">
      <div class="sa-attn-h">⚡ Needs attention now</div>
      ${attn.map(a => `<div class="sa-attn-row"><span class="sa-dot" style="background:${a.color}"></span><span>${a.text}</span>${a.cta ? `<button class="sa-attn-cta" onclick="${a.cta}">${a.ctaLabel}</button>` : ''}</div>`).join('')}
    </div>` : `<div class="sa-attn sa-attn-ok"><div class="sa-attn-h" style="color:#059669">✓ All clear — no critical items right now</div></div>`}

    <div class="sa-tabs">${tabs.map(([k, l]) => `<button class="sa-tab${_tab === k ? ' sa-tab-active' : ''}" id="saTab-${k}" onclick="_saTab('${k}')">${l}</button>`).join('')}</div>
    <div id="saTabContent"></div>
  `;
  _renderTab(_tab);
}

function _renderTab(tab) {
  _tab = tab;
  document.querySelectorAll('.sa-tab').forEach(el => el.classList.remove('sa-tab-active'));
  const btn = document.getElementById('saTab-' + tab);
  if (btn) btn.classList.add('sa-tab-active');
  const map = {
    overview: _renderOverview, support: _renderSupport, health: _renderHealth,
    sales: _renderSales, product: _renderProduct, revenue: _renderRevenue,
    users: _renderUsersTab, orgs: _renderOrgsTab,
  };
  (map[tab] || _renderOverview)();
}

/* ── module: command overview ─────────────────────────────── */
function _attentionItems(data, d) {
  const s = data.stats || {};
  const out = [];
  if (s.errors24h) out.push({ color: '#dc2626', text: `<b>${s.errors24h}</b> app error${s.errors24h > 1 ? 's' : ''} logged in the last 24h`, cta: `_saTab('support')`, ctaLabel: 'Triage' });
  if (d.risk && d.risk.lapsed.length) out.push({ color: '#dc2626', text: `<b>${d.risk.lapsed.length}</b> paid ${d.risk.lapsed.length > 1 ? 'companies have' : 'company has'} lapsed (subscription expired)`, cta: `_saTab('health')`, ctaLabel: 'View' });
  if (d.risk && d.risk.trialEnding.length) out.push({ color: '#f59e0b', text: `<b>${d.risk.trialEnding.length}</b> trial${d.risk.trialEnding.length > 1 ? 's' : ''} ending within 7 days`, cta: `_saTab('health')`, ctaLabel: 'Convert' });
  if (d.risk && d.risk.dormantPaid.length) out.push({ color: '#ef8420', text: `<b>${d.risk.dormantPaid.length}</b> paying ${d.risk.dormantPaid.length > 1 ? 'companies' : 'company'} dormant 14+ days`, cta: `_saTab('health')`, ctaLabel: 'Re-engage' });
  if (d.risk && d.risk.pendingPay.length) out.push({ color: '#ef8420', text: `<b>${d.risk.pendingPay.length}</b> payment${d.risk.pendingPay.length > 1 ? 's' : ''} pending / not confirmed`, cta: `_saTab('revenue')`, ctaLabel: 'Check' });
  return out;
}

function _kpi(value, label, color, sub) {
  return `<div class="sa-kpi" style="border-left-color:${color}">
    <div class="sa-kpi-v">${value}</div>
    <div class="sa-kpi-l">${label}</div>
    ${sub ? `<div class="sa-kpi-s">${sub}</div>` : ''}
  </div>`;
}

function _renderOverview() {
  const c = document.getElementById('saTabContent');
  if (!c || !_data) return;
  const s = _data.stats || {};
  const d = _derived || {};
  const conv = s.totalOrgs ? Math.round((d.paidEver || s.paidOrgs || 0) / s.totalOrgs * 100) : 0;

  c.innerHTML = `
    <div class="sa-sec-h">Business health — at a glance</div>
    <div class="sa-kpis">
      ${_kpi(inr(s.mrr), 'MRR', '#059669', `${s.activeSubs ?? 0} active subs`)}
      ${_kpi(inr(s.arr), 'ARR (run-rate)', '#059669', 'annualized')}
      ${_kpi(s.totalOrgs ?? '—', 'Companies', '#d6402c', `${d.companies ? d.companies.filter(x => x.dormantDays != null && x.dormantDays <= 30).length : 0} active in 30d`)}
      ${_kpi(s.activeToday ?? '—', 'Active today', '#ef8420', `${s.activeWeek ?? 0} this week`)}
      ${_kpi(d.payingNow ?? s.paidOrgs ?? '—', 'Paying now', '#059669', `${d.paidEver ?? s.paidOrgs ?? 0} paid ever`)}
      ${_kpi(inr(d.totalRevenue ?? s.totalRevenue), 'Revenue collected', '#059669', 'lifetime, confirmed')}
      ${_kpi(conv + '%', 'Paid conversion', '#7c3aed', 'of all companies')}
      ${_kpi(s.totalUsers ?? '—', 'Users', '#2563eb', `${s.withProjects ?? 0} with projects`)}
      ${_kpi((s.totalLeads ?? 0) + (s.totalDemoLeads ?? 0), 'Leads captured', '#ea580c', `${s.totalDemoLeads ?? 0} demo reqs`)}
      ${_kpi((s.errors24h != null ? s.errors24h : '—'), 'Errors 24h', s.errors24h ? '#dc2626' : '#94a3b8', `${s.errors7d != null ? s.errors7d + ' in 7d' : 'support feed'}`)}
    </div>
    <div class="sa-note">Figures are live from your Supabase backend. <b>MRR</b> counts active subscriptions with a confirmed term (annual plans ÷ 12); <b>ARR</b> is that annualized. “Revenue collected” is lifetime confirmed payments. Pending / abandoned checkouts are excluded from all three.</div>
  `;
}

/* ── module: support & problem command center ─────────────── */
function _renderSupport() {
  const c = document.getElementById('saTabContent');
  if (!c || !_data) return;
  const groups = _data.errorGroups || [];
  const recent = _data.errors || [];

  if (!groups.length && !recent.length) {
    c.innerHTML = _emptyOrPending(_data.errors === undefined,
      'Support feed not wired yet',
      'Deploy the updated <code>admin-data</code> function and this fills with every app error your users hit — grouped so repeat problems jump out.',
      '🛟', 'No errors logged — clean run. Problems reported by users via app error capture will appear here.');
    return;
  }

  const recurring = groups.filter(g => g.count >= 3);
  let html = '';

  if (recurring.length) {
    html += `<div class="sa-sec-h" style="color:#dc2626">🔁 Recurring problems — fix at the product level</div>`;
    html += `<div class="sa-cards">` + recurring.map(g => `
      <div class="sa-card sa-card-danger">
        <div class="sa-card-top"><span class="sa-badge sa-badge-red">${g.count}×</span><span class="sa-card-meta">${g.users || 0} user${g.users === 1 ? '' : 's'} · last ${fmtDateTime(g.last_seen)}</span></div>
        <div class="sa-card-msg">${esc(g.message)}</div>
        ${g.source ? `<div class="sa-card-sub">source: ${esc(g.source)}${g.app_version ? ` · v${esc(g.app_version)}` : ''}</div>` : ''}
      </div>`).join('') + `</div>`;
  }

  html += `<div class="sa-sec-h">Latest errors (${recent.length})</div><div style="overflow-x:auto;"><table class="sa-table"><thead><tr>
    <th>When</th><th>Message</th><th>Source</th><th>User</th><th>Ver</th></tr></thead><tbody>`;
  recent.slice(0, 80).forEach(e => {
    html += `<tr>
      <td class="sa-nowrap sa-muted">${fmtDateTime(e.created_at)}</td>
      <td style="max-width:360px;"><div class="sa-clip">${esc(e.message) || '—'}</div>${e.url ? `<div class="sa-card-sub sa-clip">${esc(e.url)}</div>` : ''}</td>
      <td class="sa-muted">${esc(e.source) || '—'}</td>
      <td class="sa-muted">${esc(e.user_email) || '—'}</td>
      <td class="sa-muted sa-nowrap">${esc(e.app_version) || '—'}</td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  c.innerHTML = html;
}

/* ── module: customer health & churn radar ────────────────── */
function _companyRow(c, action) {
  const wa = waLink(c.phone);
  const contact = wa ? `<a class="sa-wa" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : (c.email ? `<a class="sa-wa" href="mailto:${esc(c.email)}">Email</a>` : '<span class="sa-muted">no contact</span>');
  return `<tr>
    <td><div class="sa-strong">${esc(c.name)}</div><div class="sa-card-sub">${esc(c.email || c.phone || '')}</div></td>
    <td class="sa-center"><span class="sa-plan">${esc(c.plan)}</span></td>
    <td class="sa-center sa-muted">${c.dormantDays != null ? c.dormantDays + 'd ago' : 'never'}</td>
    <td class="sa-center">${action}</td>
    <td class="sa-center">${contact}</td>
  </tr>`;
}

function _renderHealth() {
  const c = document.getElementById('saTabContent');
  if (!c || !_derived) return;
  const r = _derived.risk;
  const block = (title, color, list, actionFn) => {
    if (!list.length) return '';
    return `<div class="sa-sec-h" style="color:${color}">${title} <span class="sa-count">${list.length}</span></div>
      <div style="overflow-x:auto;"><table class="sa-table"><thead><tr><th>Company</th><th class="sa-center">Plan</th><th class="sa-center">Last active</th><th class="sa-center">Do this</th><th class="sa-center">Reach</th></tr></thead>
      <tbody>${list.map(x => _companyRow(x, actionFn(x))).join('')}</tbody></table></div>`;
  };

  let html = '';
  html += block('💸 Lapsed — paid, now expired', '#dc2626', r.lapsed, () => '<span class="sa-act">Call to renew</span>');
  html += block('⏳ Trials ending ≤7 days', '#f59e0b', r.trialEnding, (x) => `<span class="sa-act">${x.trialDaysLeft}d left — close</span>`);
  html += block('😴 Paying but dormant 14d+', '#ef8420', r.dormantPaid, () => '<span class="sa-act">Re-engage / check</span>');
  html += block('🧾 Payment pending', '#2563eb', r.pendingPay, () => '<span class="sa-act">Confirm payment</span>');

  if (!html) html = '<div class="sa-empty"><div style="font-size:30px">🛡️</div>No at-risk companies. Retention is healthy.</div>';
  else html = `<div class="sa-note" style="margin-top:0;margin-bottom:14px;">Ranked by urgency. “Last active” is the most recent real session or data save by anyone in the company.</div>` + html;
  c.innerHTML = html;
}

/* ── module: sales & growth ───────────────────────────────── */
function _renderSales() {
  const c = document.getElementById('saTabContent');
  if (!c || !_data) return;
  const s = _data.stats || {};
  const leads = _data.leads || [];
  const demo = _data.demoLeads || [];
  const wkAgo = now() - 7 * DAY;
  const leadsWk = leads.filter(l => t(l.downloaded_at) > wkAgo).length;
  const demoWk = demo.filter(l => t(l.created_at) > wkAgo).length;
  const conv = s.totalOrgs ? Math.round((_derived.paidEver || s.paidOrgs || 0) / s.totalOrgs * 100) : 0;

  let html = `<div class="sa-kpis">
    ${_kpi(leadsWk, 'Downloads this week', '#ea580c', `${leads.length} total`)}
    ${_kpi(demoWk, 'Demo reqs this week', '#7c3aed', `${demo.length} total`)}
    ${_kpi(conv + '%', 'Trial → Paid', '#059669', 'all-time conversion')}
    ${_kpi(_derived.payingNow ?? 0, 'Paying companies', '#d6402c', '')}
  </div>`;

  html += `<div class="sa-sec-h">🎥 Demo requests</div>`;
  if (!demo.length) html += '<div class="sa-empty-sm">No demo requests yet.</div>';
  else {
    html += `<div style="overflow-x:auto;"><table class="sa-table"><thead><tr><th>Name</th><th>Company</th><th>Phone</th><th>Interest</th><th class="sa-center">Via</th><th class="sa-center">When</th></tr></thead><tbody>`;
    demo.forEach(l => {
      const wa = waLink(l.phone);
      html += `<tr>
        <td class="sa-strong">${esc(l.name) || '—'}</td>
        <td class="sa-muted">${esc(l.company) || '—'}</td>
        <td>${wa ? `<a class="sa-wa" href="${wa}" target="_blank" rel="noopener">${esc(l.phone)}</a>` : (esc(l.phone) || '—')}</td>
        <td class="sa-muted">${esc(l.interest) || '—'}</td>
        <td class="sa-center"><span class="sa-badge ${l.source === 'whatsapp' ? 'sa-badge-org' : 'sa-badge-pur'}">${l.source === 'whatsapp' ? 'WhatsApp' : 'Form'}</span></td>
        <td class="sa-center sa-muted sa-nowrap">${fmtDateTime(l.created_at)}</td>
      </tr>`;
    });
    html += '</tbody></table></div>';
  }

  html += `<div class="sa-sec-h">⬇️ Download leads</div>`;
  if (!leads.length) html += '<div class="sa-empty-sm">No download leads yet.</div>';
  else {
    html += `<div style="overflow-x:auto;"><table class="sa-table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th class="sa-center">Platform</th><th class="sa-center">When</th></tr></thead><tbody>`;
    leads.forEach(l => {
      const wa = waLink(l.phone);
      html += `<tr>
        <td class="sa-strong">${esc(l.name) || '—'}</td>
        <td>${wa ? `<a class="sa-wa" href="${wa}" target="_blank" rel="noopener">${esc(l.phone)}</a>` : (esc(l.phone) || '—')}</td>
        <td class="sa-muted">${esc(l.email) || '—'}</td>
        <td class="sa-center"><span class="sa-badge ${l.platform === 'windows' ? 'sa-badge-blue' : 'sa-badge-org'}">${esc(l.platform) || '—'}</span></td>
        <td class="sa-center sa-muted sa-nowrap">${fmtDateTime(l.downloaded_at)}</td>
      </tr>`;
    });
    html += '</tbody></table></div>';
  }
  c.innerHTML = html;
}

/* ── module: product & feature intelligence ───────────────── */
function _renderProduct() {
  const c = document.getElementById('saTabContent');
  if (!c || !_data) return;
  const mods = _data.moduleUsage || [];
  if (!mods.length) {
    c.innerHTML = _emptyOrPending(_data.moduleUsage === undefined,
      'Feature usage not wired yet',
      'Deploy the updated <code>admin-data</code> function and this ranks every module by real records created across all companies — so you see what earns its keep and what nobody touches.',
      '📊', 'No module usage recorded yet.');
    return;
  }
  const max = Math.max(...mods.map(m => m.records || 0), 1);
  const top = mods.slice(0, 12);
  const bottom = mods.slice().reverse().slice(0, 8);

  let html = `<div class="sa-sec-h">🔥 Top modules by adoption (companies using each)</div>`;
  html += `<div class="sa-bars">` + top.map(m => `
    <div class="sa-bar-row">
      <div class="sa-bar-name">${esc(m.module)}</div>
      <div class="sa-bar-track"><div class="sa-bar-fill" style="width:${Math.max(4, Math.round((m.records / max) * 100))}%"></div></div>
      <div class="sa-bar-val">${(m.records || 0).toLocaleString('en-IN')}<span class="sa-bar-orgs"> · ${m.orgs || 0} co</span></div>
    </div>`).join('') + `</div>`;

  html += `<div class="sa-sec-h">🧊 Least-used modules — candidates to cut or fix</div>`;
  html += `<div class="sa-chips">` + bottom.map(m => `<span class="sa-chip">${esc(m.module)} <b>${m.records || 0}</b></span>`).join('') + `</div>`;
  c.innerHTML = html;
}

/* ── module: revenue & financial pulse ────────────────────── */
function _renderRevenue() {
  const c = document.getElementById('saTabContent');
  if (!c || !_derived) return;
  const d = _derived;
  const s = _data.stats || {};
  const arpu = d.payingNow ? d.totalRevenue / Math.max(d.paidEver, 1) : 0;

  let html = `<div class="sa-kpis">
    ${_kpi(inr(s.mrr), 'MRR', '#059669', `${s.activeSubs ?? 0} active subs`)}
    ${_kpi(inr(s.arr), 'ARR (run-rate)', '#059669', 'annualized')}
    ${_kpi(inr(d.totalRevenue), 'Revenue collected', '#10b981', 'lifetime confirmed')}
    ${_kpi(inr(d.activeBook), 'Active book', '#d6402c', 'currently-valid subs')}
    ${_kpi(d.payingNow, 'Paying now', '#7c3aed', `${d.paidEver} paid ever`)}
    ${_kpi(inr(arpu), 'Avg / paid company', '#2563eb', 'lifetime')}
  </div>`;

  html += `<div class="sa-sec-h">Revenue by plan</div>`;
  if (!d.planRev.length) html += '<div class="sa-empty-sm">No confirmed payments yet.</div>';
  else {
    html += `<div style="overflow-x:auto;"><table class="sa-table"><thead><tr><th>Plan</th><th class="sa-center">Paid companies</th><th class="sa-right">Revenue</th></tr></thead><tbody>`;
    d.planRev.forEach(p => {
      html += `<tr><td><span class="sa-plan">${esc(p.plan)}</span></td><td class="sa-center sa-strong">${p.orgs}</td><td class="sa-right sa-strong">${inr(p.revenue)}</td></tr>`;
    });
    html += '</tbody></table></div>';
  }
  html += `<div class="sa-note">“Active book” counts only companies whose paid period hasn’t expired. This is cash actually received — not an invoice/accrual figure.</div>`;
  c.innerHTML = html;
}

/* ── module: users (detail) ───────────────────────────────── */
function _renderUsersTab() {
  const container = document.getElementById('saTabContent');
  if (!container || !_data) return;
  const users = _data.users || [];
  const N = new Date();

  let html = `<div style="overflow-x:auto;"><table class="sa-table"><thead><tr>
    <th>User</th><th>Phone</th><th class="sa-center">Projects</th><th class="sa-center">Plan</th><th class="sa-center">Status</th><th class="sa-center">Signed up</th><th class="sa-center">Last active</th></tr></thead><tbody>`;
  if (!users.length) html += '<tr><td colspan="7" class="sa-empty-sm">No users yet</td></tr>';

  users.forEach(u => {
    const signedUp = new Date(u.created_at);
    const lastSeen = u.last_active || u.last_sign_in;
    const lastActive = lastSeen ? new Date(lastSeen) : null;
    const dAgo = lastActive ? Math.floor((N - lastActive) / DAY) : 999;
    const aColor = dAgo === 0 ? '#ef8420' : dAgo <= 7 ? '#f59e0b' : '#ef4444';
    const aLabel = dAgo === 0 ? 'Today' : dAgo <= 1 ? 'Yesterday' : lastActive ? `${dAgo}d ago` : 'Never';
    const trialEnd = u.trial_ends ? new Date(u.trial_ends) : new Date(signedUp.getTime() + 6 * DAY);
    const trialDaysLeft = Math.max(0, Math.ceil((trialEnd - N) / DAY));
    const isTrial = u.payment_status ? !['paid', 'manual'].includes(u.payment_status) : (u.org_plan === 'free' || !u.org_plan);
    const trialExpired = isTrial && trialDaysLeft <= 0;
    let statusHtml = !isTrial
      ? `<span class="sa-badge sa-badge-org">Paid</span>`
      : trialExpired ? `<span class="sa-badge sa-badge-red">Trial expired</span>` : `<span class="sa-badge sa-badge-amber">Trial ${trialDaysLeft}d</span>`;
    const plan = u.org_plan || 'free';

    html += `<tr>
      <td><div class="sa-strong">${esc(u.name || (u.email || '').split('@')[0])}</div><div class="sa-card-sub">${esc(u.email)}</div>${u.org_name ? `<div class="sa-org-tag">${esc(u.org_name)}</div>` : ''}</td>
      <td class="sa-mono">${esc(u.phone) || '—'}</td>
      <td class="sa-center sa-strong">${u.projects}</td>
      <td class="sa-center"><span class="sa-plan">${esc(plan)}</span></td>
      <td class="sa-center">${statusHtml}</td>
      <td class="sa-center sa-muted">${signedUp.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })}</td>
      <td class="sa-center"><span style="font-size:11px;font-weight:600;color:${aColor}">${aLabel}</span></td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  container.innerHTML = html;
}

/* ── module: companies (detail) ───────────────────────────── */
function _renderOrgsTab() {
  const container = document.getElementById('saTabContent');
  if (!container || !_data) return;
  const orgs = _data.orgs || [];
  if (!orgs.length) { container.innerHTML = '<div class="sa-empty"><div style="font-size:30px">🏢</div>No organizations yet.</div>'; return; }

  let html = `<div style="overflow-x:auto;"><table class="sa-table"><thead><tr>
    <th>Company</th><th class="sa-center">Plan</th><th class="sa-center">Seats</th><th class="sa-center">Projects</th><th class="sa-right">Paid</th><th class="sa-center">Status</th><th class="sa-center">Created</th></tr></thead><tbody>`;
  orgs.forEach(o => {
    html += `<tr>
      <td><div class="sa-strong">${esc(o.name)}</div><div class="sa-card-sub">${esc(o.email || '')}</div></td>
      <td class="sa-center"><span class="sa-plan">${esc(o.plan)}</span></td>
      <td class="sa-center">${o.max_seats || 0}</td>
      <td class="sa-center">${o.projects || 0}</td>
      <td class="sa-right sa-strong">${o.paid_total ? inr(o.paid_total) : '—'}</td>
      <td class="sa-center"><span class="sa-badge ${o.is_active !== false ? 'sa-badge-org' : 'sa-badge-red'}">${o.is_active !== false ? 'Active' : 'Disabled'}</span></td>
      <td class="sa-center sa-muted sa-nowrap">${fmtDate(o.created_at)}</td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  container.innerHTML = html;
}

/* ── shared empty / pending state ─────────────────────────── */
function _emptyOrPending(isPending, pendTitle, pendBody, icon, emptyText) {
  if (isPending) {
    return `<div class="sa-pending"><div style="font-size:30px;margin-bottom:6px;">🔌</div>
      <div class="sa-strong" style="font-size:14px;">${pendTitle}</div>
      <div class="sa-card-sub" style="max-width:420px;margin:6px auto 0;line-height:1.5;">${pendBody}</div></div>`;
  }
  return `<div class="sa-empty"><div style="font-size:30px">${icon}</div>${emptyText}</div>`;
}

/* ── styles ───────────────────────────────────────────────── */
function _injectStyles() {
  if (document.getElementById('saApexStyles')) return;
  const st = document.createElement('style');
  st.id = 'saApexStyles';
  st.textContent = `
    .sa-attn{background:#fff;border:1px solid #fde68a;border-radius:14px;padding:12px 14px;margin-bottom:16px;box-shadow:0 1px 3px rgba(0,0,0,.04)}
    .sa-attn-ok{border-color:#a7f3d0}
    .sa-attn-h{font-size:12px;font-weight:800;color:#b45309;text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px}
    .sa-attn-row{display:flex;align-items:center;gap:9px;font-size:13px;color:#334155;padding:4px 0}
    .sa-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
    .sa-attn-cta{margin-left:auto;font-size:11px;font-weight:700;color:#fff;background:#d6402c;border:none;border-radius:7px;padding:4px 11px;cursor:pointer}
    .sa-attn-cta:hover{background:#b91c1c}
    .sa-tabs{display:flex;gap:3px;margin-bottom:16px;background:#f1f5f9;border-radius:11px;padding:4px;overflow-x:auto;-webkit-overflow-scrolling:touch}
    .sa-tab{flex:0 0 auto;padding:8px 13px;font-size:12px;font-weight:700;border:none;background:none;color:#64748b;border-radius:8px;cursor:pointer;white-space:nowrap;transition:all .15s}
    .sa-tab:hover{color:#1e293b}
    .sa-tab-active{background:#fff;color:#d6402c;box-shadow:0 1px 3px rgba(0,0,0,.1)}
    .sa-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}
    .sa-kpi{background:#fff;border:1px solid #e5e7eb;border-left:3px solid #d6402c;border-radius:11px;padding:13px 15px}
    .sa-kpi-v{font-size:21px;font-weight:800;color:#1e293b;font-family:'JetBrains Mono',ui-monospace,monospace;line-height:1.1}
    .sa-kpi-l{font-size:10px;color:#64748b;text-transform:uppercase;font-weight:700;margin-top:4px;letter-spacing:.3px}
    .sa-kpi-s{font-size:10px;color:#94a3b8;margin-top:3px}
    .sa-sec-h{font-size:13px;font-weight:800;color:#1e293b;margin:18px 0 10px;display:flex;align-items:center;gap:8px}
    .sa-count{font-size:11px;font-weight:700;color:#fff;background:#94a3b8;border-radius:20px;padding:1px 8px}
    .sa-note{font-size:11px;color:#94a3b8;line-height:1.5;margin-top:14px;padding:10px 12px;background:#f8fafc;border-radius:9px}
    .sa-table{width:100%;border-collapse:collapse;font-size:12px;min-width:560px}
    .sa-table th{text-align:left;padding:9px 11px;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e5e7eb;background:#f8fafc;letter-spacing:.3px}
    .sa-table td{padding:10px 11px;border-bottom:1px solid #f3f4f6;color:#334155;vertical-align:top}
    .sa-center{text-align:center}.sa-right{text-align:right}.sa-nowrap{white-space:nowrap}
    .sa-strong{font-weight:700;color:#1e293b}
    .sa-muted{color:#94a3b8}
    .sa-mono{font-family:ui-monospace,monospace;color:#1e293b}
    .sa-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:360px}
    .sa-card-sub{font-size:10px;color:#94a3b8;margin-top:2px}
    .sa-org-tag{font-size:9px;color:#6366f1;font-weight:700;margin-top:2px}
    .sa-plan{font-size:10px;font-weight:700;text-transform:uppercase;color:#7c3aed;background:#f5f3ff;padding:2px 8px;border-radius:6px}
    .sa-badge{font-size:10px;font-weight:700;padding:3px 8px;border-radius:6px;white-space:nowrap}
    .sa-badge-red{color:#dc2626;background:#fef2f2}.sa-badge-amber{color:#b45309;background:#fffbeb}
    .sa-badge-org{color:#d6402c;background:#fff3ea}.sa-badge-pur{color:#7c3aed;background:#f5f3ff}.sa-badge-blue{color:#2563eb;background:#eff6ff}
    .sa-wa{color:#059669;font-weight:700;text-decoration:none;font-size:11px}.sa-wa:hover{text-decoration:underline}
    .sa-act{font-size:11px;font-weight:700;color:#d6402c}
    .sa-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
    .sa-card{background:#fff;border:1px solid #e5e7eb;border-radius:11px;padding:12px}
    .sa-card-danger{border-color:#fecaca;background:#fff}
    .sa-card-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:7px}
    .sa-card-meta{font-size:10px;color:#94a3b8}
    .sa-card-msg{font-size:12px;font-weight:600;color:#1e293b;line-height:1.4;word-break:break-word}
    .sa-bars{display:flex;flex-direction:column;gap:7px}
    .sa-bar-row{display:flex;align-items:center;gap:10px}
    .sa-bar-name{flex:0 0 130px;font-size:11px;font-weight:600;color:#334155;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sa-bar-track{flex:1;height:14px;background:#f1f5f9;border-radius:7px;overflow:hidden}
    .sa-bar-fill{height:100%;background:linear-gradient(90deg,#d6402c,#ef8420);border-radius:7px}
    .sa-bar-val{flex:0 0 auto;font-size:11px;font-weight:700;color:#1e293b;font-family:ui-monospace,monospace}
    .sa-bar-orgs{color:#94a3b8;font-weight:500}
    .sa-chips{display:flex;flex-wrap:wrap;gap:7px}
    .sa-chip{font-size:11px;color:#64748b;background:#f1f5f9;border-radius:20px;padding:4px 11px}.sa-chip b{color:#1e293b}
    .sa-empty{text-align:center;padding:40px;color:#94a3b8;font-size:13px;line-height:1.6}
    .sa-empty-sm{text-align:center;padding:22px;color:#94a3b8;font-size:12px}
    .sa-pending{text-align:center;padding:34px 20px;color:#64748b;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:12px}
    .sa-pending code{background:#e2e8f0;padding:1px 5px;border-radius:4px;font-size:11px}
  `;
  document.head.appendChild(st);
}

export function bindSuperAdminFunctions() {
  window._saTab = _renderTab;
  window.renderSuperAdminDashboard = renderSuperAdminDashboard;
}
