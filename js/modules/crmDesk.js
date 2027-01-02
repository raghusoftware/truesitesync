/**
 * crmDesk.js — 🤝 Sales & Tenders (Business → Sales).
 *
 *   Leads      enquiries from first call to Won / Lost: stage, value, source, owner, next follow-up,
 *              a communication log (call, visit, WhatsApp, email, meeting) and one-tap convert to a
 *              client + estimate. Pipeline totals by stage, weighted by probability.
 *   Follow-ups everything due: lead follow-ups and tender pre-bid / submission / opening dates.
 *              Owners get a phone notification for overdue items once a day.
 *   Tenders    tender register with deadlines, EMD and tender fee, bid-preparation checklist,
 *              tender document register (NIT, BOQ, corrigenda, receipts…), submission record,
 *              bid comparison after opening (L1, L2…), result and reason when lost.
 *   Quotes     every estimate with its revisions (a copy is kept each time a sent quote is
 *              edited), side-by-side change list, and the loss reason when a quote is rejected.
 *   Contracts  contract register per project: type, value, dates, defect liability, retention,
 *              LD, escalation, insurance policies — with expiry reminders; bank guarantees and
 *              deposits stay in their own registers and are shown here.
 *   Analysis   win rate, by source, tender success, losses by reason and price gap to the winner.
 *
 * Data (synced): leads, tenders, contracts. Field names match the existing Lead Register,
 * Sales Pipeline and Tender Register reports. Rules: crmCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX, getCurrencySymbol } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import * as CR from './crmCalc.js?v=1.0.3';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const cur = () => { try { return getCurrencySymbol() || '₹'; } catch { return '₹'; } };
const money = x => (N(x) < 0 ? '−' : '') + cur() + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const plain = x => (N(x) < 0 ? '-' : '') + Math.abs(Math.round(N(x))).toLocaleString('en-IN');
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const save = () => { saveAllData(); setTimeout(() => window.renderCrmDesk?.(), 0); };
const touch = r => { r.updatedAt = new Date().toISOString(); try { window.stampUpdate?.(r); } catch {} return r; };
const modal = (title, html, label, fn, width = 560) => { window._crOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._crOk()' : '' }); };
const opts = (list, sel) => list.map(x => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
const leads = () => arr('leads').filter(l => !l.deleted);
const tenders = () => arr('tenders').filter(t => !t.deleted);
const contracts = () => arr('contracts').filter(c => !c.deleted);
const commissions = () => arr('commissions').filter(c => !c.deleted);
const comSettings = () => (state.crmSettings ||= {});
const comEnabled = () => (comSettings().commission?.enabled) !== false;
const canApproveCom = () => { try { return ['Admin', 'CEO', 'Owner', 'Sales Manager'].includes(getCurrentUser()?.role); } catch { return false; } };
const campaigns = () => arr('campaigns').filter(c => !c.deleted);
const canManageCampaigns = () => { try { return ['Admin', 'CEO', 'Owner', 'Sales Manager', 'Marketing'].includes(getCurrentUser()?.role); } catch { return false; } };
const leadBy = id => arr('leads').find(l => l.id === id);
const tenderBy = id => arr('tenders').find(t => t.id === id);
const clientName = id => (state.clients || []).find(c => c.id === id)?.name || '';
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';
const users = () => { const u = (state.rbacUsers || []).filter(x => x.active !== false).map(x => x.name || x.email).filter(Boolean); return u.length ? u : [who()]; };
const pdfDoc = (o = 'portrait') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const xlsx = (rows, sheet, file, widths) => {
  if (!window.XLSX) return showToast('Excel library is still loading — try again', 'warning');
  const ws = window.XLSX.utils.aoa_to_sheet(rows); if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
  const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, sheet.slice(0, 31)); mobileSaveXLSX(wb, file);
};
const STAGE_BADGE = { New: '', Contacted: '', Qualified: 'warn', 'Site visit': 'warn', Quoted: 'warn', Negotiation: 'warn', Won: 'ok', Lost: 'bad' };
const T_BADGE = { Identified: '', 'Documents bought': '', 'Preparing bid': 'warn', Submitted: 'warn', Opened: 'warn', Won: 'ok', Lost: 'bad', Dropped: '' };
const MODES = ['Call', 'Site visit', 'Meeting', 'WhatsApp', 'Email', 'Other'];

let _tab = 'leads', _lead = '', _tender = '', _quote = '', _contract = '', _stage = 'open', _q = '', _comMonth = '';

/* ── Daily reminder: overdue follow-ups, tender deadlines, contract expiries ── */
function checkReminders() {
  const d = today(), key = 'tss_crm_notified';
  try { if (localStorage.getItem(key) === d) return; } catch {}
  const F = CR.followUps({ leads: leads(), tenders: tenders() }, d).filter(x => x.bucket === 'overdue' || x.bucket === 'today');
  const A = CR.contractAlerts(contracts(), d);
  if (!F.length && !A.length) return;
  try { localStorage.setItem(key, d); } catch {}
  try { window.notifyOwners?.({ type: 'alert', title: `Sales & Tenders: ${F.length} follow-up${F.length === 1 ? '' : 's'} due${A.length ? `, ${A.length} contract date${A.length === 1 ? '' : 's'}` : ''}`, body: [...F.slice(0, 3).map(x => `${x.what}: ${x.title}`), ...A.slice(0, 2).map(a => `${a.what} · ${a.c.title || a.c.contractNo}`)].join(' · '), data: { view: 'crmView' } }); } catch {}
}
setTimeout(() => { try { checkReminders(); } catch {} }, 10000);

export function renderCrmDesk() {
  const root = document.getElementById('crRoot'); if (!root) return;
  try { checkReminders(); } catch {}
  const due = CR.followUps({ leads: leads(), tenders: tenders() }, today()).filter(x => x.bucket === 'overdue' || x.bucket === 'today').length;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._crTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp cr">
    <header class="sp-head"><div><h2>Sales &amp; Tenders</h2><small>Leads, follow-ups, tenders, quotes and contracts</small></div></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('leads', 'Leads')}${tab('fu', 'Follow-ups' + (due ? ` (${due})` : ''))}${tab('tenders', 'Tenders')}${tab('quotes', 'Quotes')}${tab('commission', 'Commissions')}${tab('campaigns', 'Campaigns')}${tab('contracts', 'Contracts')}${tab('analysis', 'Analysis')}</div>
    <div>${({ leads: leadsTab, fu: fuTab, tenders: tendersTab, quotes: quotesTab, commission: commissionsTab, campaigns: campaignsTab, contracts: contractsTab, analysis: analysisTab }[_tab] || leadsTab)()}</div></div>`;
}
window.renderCrmDesk = renderCrmDesk;
window._crTab = k => { _tab = k; _lead = _tender = _quote = _contract = ''; renderCrmDesk(); };
window._crBack = () => { if (_lead || _tender || _quote || _contract) { _lead = _tender = _quote = _contract = ''; renderCrmDesk(); return true; } return false; };
window._crSet = (k, val) => { if (k === 'stage') _stage = val; if (k === 'q') _q = val; renderCrmDesk(); };
window._crOpenLead = id => { _tab = 'leads'; _lead = id; renderCrmDesk(); window.scrollTo?.(0, 0); };
window._crOpenTender = id => { _tab = 'tenders'; _tender = id; renderCrmDesk(); window.scrollTo?.(0, 0); };

/* ── Leads ────────────────────────────────────────────────────────────────── */
function leadsTab() {
  if (_lead) return leadDetail(leadBy(_lead));
  const P = CR.pipeline(leads());
  const q = _q.toLowerCase();
  const L = leads().filter(l => (_stage === 'open' ? CR.isOpen(l) : _stage === 'all' ? true : l.status === _stage) && (!q || `${l.name} ${l.contactPerson || ''} ${l.phone || ''} ${l.location || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => String(a.followUpDate || '9').localeCompare(String(b.followUpDate || '9')) || String(b.date).localeCompare(String(a.date)));
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Open leads</small><b>${P.openCount}</b><span>${money(P.openValue)}</span></div>
      <div class="cc-kpi"><small>Weighted pipeline</small><b>${money(P.weighted)}</b><span>value × chance of winning</span></div>
      <div class="cc-kpi ok"><small>Won</small><b>${P.stages.find(s => s.stage === 'Won').count}</b><span>${money(P.stages.find(s => s.stage === 'Won').value)}</span></div></div>
    <div class="cr-funnel">${P.stages.filter(s => !['Won', 'Lost'].includes(s.stage)).map(s => `<button type="button" class="cr-st${_stage === s.stage ? ' on' : ''}" onclick="window._crSet('stage','${s.stage}')"><small>${s.stage}</small><b>${s.count}</b><span>${money(s.value)}</span></button>`).join('')}</div>
    <div class="iv-bar"><label class="sp-f"><span>Show</span><select onchange="window._crSet('stage', this.value)"><option value="open"${_stage === 'open' ? ' selected' : ''}>Open leads</option><option value="all"${_stage === 'all' ? ' selected' : ''}>All</option>${CR.STAGES.map(s => `<option${_stage === s ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="sp-f"><span>Search</span><input type="search" value="${esc(_q)}" placeholder="Name, phone, place" onchange="window._crSet('q', this.value)"></label></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._crLead()">+ New lead</button><button type="button" class="sp-btn ghost" onclick="window._crLeadsXls()">⬇ Excel</button></div>
    ${L.length ? L.map(l => { const fu = l.followUpDate ? CR.daysBetween(today(), l.followUpDate) : null;
      return `<button type="button" class="sp-card md-m" onclick="window._crOpenLead('${l.id}')"><div class="sp-card-t"><b>${esc(l.name)}</b><span class="sp-badge ${STAGE_BADGE[l.status] || ''}">${esc(l.status)}</span></div>
      <small>${esc(l.leadNo)} · ${esc(l.projectType || '')}${l.location ? ' · ' + esc(l.location) : ''} · ${money(l.estimatedValue)} · ${esc(l.source || '')}${l.campaign ? ' · 📣 ' + esc(l.campaign) : ''}</small>
      <small>${l.contactPerson ? '👤 ' + esc(l.contactPerson) + ' · ' : ''}${esc(l.owner || '')}${CR.isOpen(l) && l.followUpDate ? ` · <b class="${fu < 0 ? 'iv-bad' : fu === 0 ? 'iv-warn' : ''}">Next: ${esc(l.nextAction || 'follow up')} ${fu < 0 ? `(${-fu}d late)` : fu === 0 ? 'today' : nice(l.followUpDate)}</b>` : ''}</small></button>`; }).join('')
    : `<div class="sp-empty"><b>No leads here</b><p>Add every enquiry — calls, referrals, architects, tender portals — and follow it to Won or Lost.</p></div>`}`;
}
window._crLead = id => {
  const l = id ? leadBy(id) : null;
  modal(l ? `Edit ${l.leadNo}` : 'New lead', `<div class="sp-form">
    <label class="sp-f"><span>Client / company *</span><input id="crLn" value="${esc(l?.name || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Contact person</span><input id="crLc" value="${esc(l?.contactPerson || '')}"></label><label class="sp-f"><span>Phone</span><input id="crLp" type="tel" inputmode="tel" value="${esc(l?.phone || '')}"></label></div>
    <label class="sp-f"><span>Email</span><input id="crLe" type="email" value="${esc(l?.email || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Project type</span><input id="crLt" list="crTypes" value="${esc(l?.projectType || '')}" placeholder="Factory shed, villa, road…"><datalist id="crTypes">${['Residential', 'Commercial', 'Industrial shed', 'Factory / plant', 'Warehouse', 'Road', 'Interior', 'Renovation', 'Infrastructure'].map(x => `<option>${x}</option>`).join('')}</datalist></label>
      <label class="sp-f"><span>Location</span><input id="crLl" value="${esc(l?.location || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Estimated value</span><input id="crLv" type="number" inputmode="decimal" min="0" value="${esc(l?.estimatedValue ?? '')}"></label>
      <label class="sp-f"><span>Source</span><select id="crLs">${opts(CR.SOURCES, l?.source || 'Referral')}</select></label></div>
    <label class="sp-f"><span>Campaign / keyword</span><input id="crLcp" list="crCampaigns" value="${esc(l?.campaign || '')}" placeholder="e.g. PROFIT, SCAN — the ad keyword they messaged"><datalist id="crCampaigns">${CR.CAMPAIGNS.map(x => `<option>${esc(x)}</option>`).join('')}</datalist></label>
    <div class="sp-2"><label class="sp-f"><span>Owner (salesperson)</span><select id="crLo">${opts(users(), l?.owner || who())}</select></label>
      <label class="sp-f"><span>Stage</span><select id="crLst">${opts(CR.STAGES.filter(s => s !== 'Lost' && s !== 'Won'), l?.status || 'New')}</select></label></div>
    <div class="sp-2"><label class="sp-f"><span>Next follow-up</span><input id="crLf" type="date" value="${esc(l?.followUpDate || new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10))}"></label>
      <label class="sp-f"><span>Next action</span><input id="crLa" value="${esc(l?.nextAction || '')}" placeholder="Call back, site visit, send quote"></label></div>
    <label class="sp-f"><span>Notes / requirement</span><textarea id="crLno" rows="2">${esc(l?.notes || '')}</textarea></label></div>`, l ? 'Save' : 'Add lead', () => {
    const name = v('crLn'); if (!name) return showToast('Enter the client or company name', 'warning');
    if (v('crLe') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('crLe'))) return showToast('Email looks wrong', 'warning');
    const f = { name, contactPerson: v('crLc'), phone: v('crLp'), email: v('crLe'), projectType: v('crLt'), location: v('crLl'), estimatedValue: N(v('crLv')), source: v('crLs'), campaign: v('crLcp').toUpperCase(), owner: v('crLo'), followUpDate: v('crLf'), nextAction: v('crLa'), notes: v('crLno') };
    if (l) { if (l.status !== v('crLst') && CR.isOpen(l)) { (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Stage ${l.status} → ${v('crLst')}` }); l.status = v('crLst'); } Object.assign(l, f); touch(l); }
    else {
      const dup = leads().find(x => CR.isOpen(x) && ((f.phone && x.phone === f.phone) || x.name.toLowerCase() === name.toLowerCase()));
      if (dup && !confirm(`${dup.leadNo} (${dup.name}) looks like the same lead. Add anyway?`)) return;
      const r = { id: uid('lead'), leadNo: CR.nextNo(arr('leads'), 'leadNo', 'LEAD-'), date: today(), status: v('crLst') || 'New', comms: [], history: [{ at: new Date().toISOString(), by: who(), text: 'Lead created' }], ...f };
      window.stampCreate?.(r); arr('leads').push(r); _lead = r.id;
    }
    closeFormModal(); save(); showToast('Saved', 'success');
  });
};
function leadDetail(l) {
  if (!l) { _lead = ''; return leadsTab(); }
  const ests = (state.estimates || []).filter(e => (l.estimateIds || []).includes(e.id) || (l.clientId && e.clientId === l.clientId));
  return `<button type="button" class="prw-link" onclick="window._crBack()">‹ All leads</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(l.name)}</b><span class="sp-badge ${STAGE_BADGE[l.status] || ''}">${esc(l.status)}</span></div>
      <small>${esc(l.leadNo)} · since ${nice(l.date)} · ${esc(l.source || '')}${l.campaign ? ' · 📣 ' + esc(l.campaign) : ''} · owner ${esc(l.owner || '')}</small>
      <small>${esc(l.projectType || '')}${l.location ? ' · ' + esc(l.location) : ''} · <b>${money(l.estimatedValue)}</b> · ${CR.probOf(l)}% chance</small>
      ${l.contactPerson || l.phone || l.email ? `<small>👤 ${esc(l.contactPerson || '')} ${l.phone ? `· <a class="prw-link" href="tel:${esc(l.phone)}">${esc(l.phone)}</a> · <a class="prw-link" href="https://wa.me/${esc(String(l.phone).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1'))}" target="_blank" rel="noopener">WhatsApp</a>` : ''} ${l.email ? `· <a class="prw-link" href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : ''}</small>` : ''}
      ${l.notes ? `<p class="sp-note">${esc(l.notes)}</p>` : ''}
      ${l.status === 'Lost' ? `<div class="sp-warn">Lost: ${esc(l.lostReason || '')}${l.lostTo ? ' · to ' + esc(l.lostTo) : ''}${N(l.lostPrice) ? ' at ' + money(l.lostPrice) : ''}</div>` : ''}
      ${CR.isOpen(l) && l.followUpDate ? `<small>Next: <b>${esc(l.nextAction || 'Follow up')}</b> on ${nice(l.followUpDate)}</small>` : ''}</div>
    <div class="pr-actions">${CR.isOpen(l) ? `<button type="button" class="sp-btn" onclick="window._crComm('${l.id}')">+ Log call / visit</button>
      <button type="button" class="sp-btn ghost" onclick="window._crStage('${l.id}')">Move stage</button>
      <button type="button" class="sp-btn ghost" onclick="window._crQuote('${l.id}')">Make estimate</button>
      <button type="button" class="sp-btn ghost" onclick="window._crWon('${l.id}')">Won ✓</button><button type="button" class="sp-btn ghost" onclick="window._crLost('${l.id}')">Lost</button>` : `<button type="button" class="sp-btn ghost" onclick="window._crReopen('${l.id}')">Reopen</button>`}
      <button type="button" class="sp-btn ghost" onclick="window._crLead('${l.id}')">Edit</button></div>
    ${ests.length ? `<h3 class="py-h3">Quotes</h3>${ests.map(e => `<div class="iv-row"><span><b>${esc(e.estNum)}</b> · ${nice(e.date)}${(e.revisions || []).length ? ` · Rev ${(e.revisions || []).length}` : ''}</span><span>${money(e.total)} <span class="sp-badge">${esc(e.status || 'draft')}</span></span></div>`).join('')}` : ''}
    <h3 class="py-h3">Communication log</h3>
    ${(l.comms || []).length ? [...l.comms].reverse().map(c => `<div class="cr-log"><b>${esc(c.mode)} · ${nice(c.date)}</b> <small>${esc(c.by || '')}</small><p>${esc(c.summary)}</p>${c.outcome ? `<small>Outcome: ${esc(c.outcome)}</small>` : ''}</div>`).join('') : '<p class="sp-note">No calls or visits logged yet.</p>'}
    ${(l.history || []).length ? `<details class="pk-det"><summary>History (${l.history.length})</summary>${l.history.map(h => `<small class="cr-h">${nice(h.at)} · ${esc(h.by || '')} · ${esc(h.text)}</small>`).join('')}</details>` : ''}`;
}
window._crComm = id => {
  const l = leadBy(id); if (!l) return;
  modal(`Log · ${l.name}`, `<div class="sp-form"><div class="sp-2"><label class="sp-f"><span>Date</span><input id="crCd" type="date" value="${today()}" max="${today()}"></label><label class="sp-f"><span>How</span><select id="crCm">${opts(MODES, 'Call')}</select></label></div>
    <label class="sp-f"><span>What was discussed *</span><textarea id="crCs" rows="3"></textarea></label>
    <label class="sp-f"><span>Outcome</span><input id="crCo" placeholder="Wants quote by Friday, site visit fixed…"></label>
    <div class="sp-2"><label class="sp-f"><span>Next follow-up</span><input id="crCf" type="date" value="${new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)}"></label><label class="sp-f"><span>Next action</span><input id="crCa" value="${esc(l.nextAction || '')}"></label></div></div>`, 'Save', () => {
    if (!v('crCs')) return showToast('Write what was discussed', 'warning');
    (l.comms ||= []).push({ id: uid('cm'), date: v('crCd') || today(), mode: v('crCm'), summary: v('crCs'), outcome: v('crCo'), by: who() });
    l.followUpDate = v('crCf'); l.nextAction = v('crCa'); l.lastContact = v('crCd') || today();
    if (l.status === 'New') { l.status = 'Contacted'; (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: 'Stage New → Contacted' }); }
    touch(l); closeFormModal(); save(); showToast('Logged', 'success');
  });
};
window._crStage = id => {
  const l = leadBy(id); if (!l) return;
  modal('Move stage', `<div class="sp-form"><label class="sp-f"><span>Stage</span><select id="crSs">${opts(CR.STAGES.filter(s => !['Won', 'Lost'].includes(s)), l.status)}</select></label>
    <label class="sp-f"><span>Chance of winning % (blank = stage default)</span><input id="crSp" type="number" min="0" max="100" value="${esc(l.probability ?? '')}"></label></div>`, 'Save', () => {
    const s = v('crSs'), err = CR.checkStage(l, s); if (err) return showToast(err, 'error');
    if (s !== l.status) (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Stage ${l.status} → ${s}` });
    const p = v('crSp'); if (p !== '' && (N(p) < 0 || N(p) > 100)) return showToast('Chance must be 0–100', 'warning');
    l.status = s; l.probability = p === '' ? '' : N(p); touch(l); closeFormModal(); save();
  });
};
const ensureClient = l => {
  if (l.clientId && (state.clients || []).some(c => c.id === l.clientId)) return l.clientId;
  const ex = (state.clients || []).find(c => String(c.name || '').toLowerCase() === l.name.toLowerCase());
  if (ex) { l.clientId = ex.id; return ex.id; }
  const c = { id: 'c_' + Date.now(), name: l.name, phone: l.phone || '', email: l.email || '', address: l.location || '', contactPerson: l.contactPerson || '', createdAt: new Date().toISOString(), fromLead: l.id };
  window.stampCreate?.(c); arr('clients').push(c); l.clientId = c.id; return c.id;
};
window._crWon = id => {
  const l = leadBy(id); if (!l) return;
  const cmPrev = CR.commissionFor(l, comSettings());
  modal(`Won · ${l.name}`, `<div class="sp-form"><label class="sp-f"><span>Final order value</span><input id="crWv" type="number" inputmode="decimal" value="${esc(l.estimatedValue || '')}"></label>
    ${comEnabled() && cmPrev.amount > 0 ? `<p class="sp-note">💰 Commission to <b>${esc(l.owner || '—')}</b>: <b>${money(cmPrev.amount)}</b> (${cmPrev.rate}% of the final value) — recorded in <b>Commissions</b> as Pending for approval.</p>` : ''}
    <p class="sp-note">The lead becomes a client (if not already). Convert the approved estimate to an order + project from Estimates.</p></div>`, 'Mark won', () => {
    const finalVal = N(v('crWv')) || l.estimatedValue;
    ensureClient(l); (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Won at ${money(finalVal)}` });
    Object.assign(l, { status: 'Won', estimatedValue: finalVal, closedAt: today(), probability: '' }); touch(l);
    // Auto-create the salesperson commission (once per lead) — see Commissions tab.
    if (comEnabled()) {
      const cm = CR.commissionFor({ owner: l.owner, estimatedValue: finalVal }, comSettings());
      if (cm.amount > 0 && !commissions().some(x => x.leadId === l.id)) {
        const rec = { id: uid('com'), leadId: l.id, leadNo: l.leadNo, client: l.name, owner: l.owner || '', base: cm.base, rate: cm.rate, amount: cm.amount, month: today().slice(0, 7), status: 'Pending', createdAt: new Date().toISOString() };
        window.stampCreate?.(rec); arr('commissions').push(rec);
      }
    }
    closeFormModal(); save(); showToast('Marked won 🎉', 'success');
  });
};
window._crLost = id => {
  const l = leadBy(id); if (!l) return;
  modal(`Lost · ${l.name}`, `<div class="sp-form"><label class="sp-f"><span>Why *</span><select id="crXr"><option value="">Pick…</option>${opts(CR.LOSS_REASONS, '')}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Lost to (competitor)</span><input id="crXt"></label><label class="sp-f"><span>Their price</span><input id="crXp" type="number" inputmode="decimal"></label></div>
    <label class="sp-f"><span>Note</span><input id="crXn"></label></div>`, 'Mark lost', () => {
    const err = CR.checkStage(l, 'Lost', { lostReason: v('crXr') }); if (err) return showToast(err, 'warning');
    (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Lost: ${v('crXr')}${v('crXn') ? ' · ' + v('crXn') : ''}` });
    Object.assign(l, { status: 'Lost', lostReason: v('crXr'), lostTo: v('crXt'), lostPrice: N(v('crXp')), closedAt: today() }); touch(l);
    closeFormModal(); save(); showToast('Marked lost', 'success');
  });
};
window._crReopen = id => { const l = leadBy(id); if (!l) return; (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Reopened from ${l.status}` }); l.status = 'Qualified'; delete l.closedAt; touch(l); save(); };
window._crQuote = id => {
  const l = leadBy(id); if (!l) return;
  const cid = ensureClient(l);
  if (['New', 'Contacted', 'Qualified', 'Site visit'].includes(l.status)) { (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Stage ${l.status} → Quoted` }); l.status = 'Quoted'; }
  l.pendingQuote = true; touch(l); saveAllData();
  window.switchView?.('estimatesView');
  setTimeout(() => { try { window.createNewEstimate?.(); const s = document.getElementById('estClient'); if (s) { s.value = cid; s.dispatchEvent(new Event('change')); } } catch {} }, 150);
  showToast('Client added — fill the estimate and save', 'info');
};
/** Called by estimate.js after a save: link the newest estimate to the lead that asked for it. */
window._crEstimateSaved = e => {
  try {
    const l = leads().find(x => x.pendingQuote && x.clientId === e.clientId); if (!l) return;
    (l.estimateIds ||= []).includes(e.id) || l.estimateIds.push(e.id); delete l.pendingQuote;
    if (!N(l.estimatedValue)) l.estimatedValue = N(e.total);
    (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Estimate ${e.estNum} ${money(e.total)}` }); touch(l);
  } catch {}
};
window._crLeadsXls = () => xlsx([['Lead no', 'Date', 'Client', 'Contact', 'Phone', 'Email', 'Type', 'Location', 'Value', 'Source', 'Campaign', 'Owner', 'Stage', 'Chance %', 'Next follow-up', 'Next action', 'Lost reason', 'Notes'],
  ...leads().map(l => [l.leadNo, l.date, l.name, l.contactPerson || '', l.phone || '', l.email || '', l.projectType || '', l.location || '', N(l.estimatedValue), l.source || '', l.campaign || '', l.owner || '', l.status, CR.probOf(l), l.followUpDate || '', l.nextAction || '', l.lostReason || '', l.notes || ''])], 'Leads', `Leads_${today()}.xlsx`, [11, 11, 24, 16, 13, 20, 14, 14, 12, 14, 12, 14, 11, 8, 12, 18, 18, 30]);

/* ── Commissions (sales incentive on Won deals) ──────────────────────────── */
function commissionsTab() {
  const mgr = canApproveCom(), me = who();
  const all = commissions();
  const scoped = mgr ? all : all.filter(c => (c.owner || '') === me);
  const months = [...new Set(all.map(c => c.month).filter(Boolean))].sort().reverse();
  if (!_comMonth) _comMonth = months[0] || today().slice(0, 7);
  const month = _comMonth;
  const list = (month === 'all' ? scoped : scoped.filter(c => c.month === month)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const S = CR.commissionSummary(scoped, month === 'all' ? {} : { month });
  const rate = CR.commissionRate(comSettings(), '');
  const badge = s => s === 'Paid' ? 'ok' : s === 'Approved' ? 'warn' : '';
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Pending approval</small><b>${money(S.tot.pending)}</b><span>${S.tot.count} commission${S.tot.count === 1 ? '' : 's'}</span></div>
      <div class="cc-kpi warn"><small>Approved, to pay</small><b>${money(S.tot.approved)}</b></div>
      <div class="cc-kpi ok"><small>Paid</small><b>${money(S.tot.paid)}</b></div></div>
    <div class="iv-bar"><label class="sp-f"><span>Month</span><select onchange="window._crComMonth(this.value)"><option value="all"${month === 'all' ? ' selected' : ''}>All months</option>${months.map(m => `<option${m === month ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      <div class="pr-actions" style="margin:0">${mgr ? `<button type="button" class="sp-btn ghost" onclick="window._crComSettings()">⚙ Commission rate (${rate}%)</button>` : ''}<button type="button" class="sp-btn ghost" onclick="window._crComXls()">⬇ Excel</button></div></div>
    ${S.rows.length ? `<h3 class="py-h3">By salesperson</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Salesperson</th><th>Deals</th><th>Pending</th><th>Approved</th><th>Paid</th><th>Total</th></tr></thead><tbody>
      ${S.rows.map(r => `<tr><td data-l="Salesperson"><b>${esc(r.owner)}</b></td><td data-l="Deals">${r.count}</td><td data-l="Pending">${money(r.pending)}</td><td data-l="Approved">${money(r.approved)}</td><td data-l="Paid">${money(r.paid)}</td><td data-l="Total"><b>${money(r.total)}</b></td></tr>`).join('')}</tbody></table></div>` : ''}
    <h3 class="py-h3">Commissions ${month === 'all' ? '' : '· ' + esc(month)}</h3>
    ${list.length ? list.map(c => `<div class="sp-card md-m"><div class="sp-card-t"><b>${esc(c.owner || '—')} · ${money(c.amount)}</b><span class="sp-badge ${badge(c.status)}">${esc(c.status)}</span></div>
      <small>${esc(c.leadNo || '')} · ${esc(c.client || '')} · ${c.rate}% of ${money(c.base)} · ${esc(c.month)}</small>
      ${mgr ? `<div class="pr-actions">${c.status === 'Pending' ? `<button type="button" class="sp-btn sm" onclick="window._crComApprove('${c.id}')">Approve</button>` : ''}${c.status === 'Approved' ? `<button type="button" class="sp-btn sm" onclick="window._crComPay('${c.id}')">Mark paid</button>` : ''}${c.status === 'Paid' ? `<button type="button" class="sp-btn sm ghost" onclick="window._crComUnpay('${c.id}')">Undo paid</button>` : ''}<button type="button" class="sp-btn sm ghost" onclick="window._crComDel('${c.id}')">Remove</button></div>` : ''}</div>`).join('')
    : `<div class="sp-empty"><b>No commissions ${month === 'all' ? 'yet' : 'this month'}</b><p>When a lead is marked <b>Won</b>, the salesperson's commission is added here automatically for approval and payout.</p></div>`}`;
}
window._crComMonth = m => { _comMonth = m; renderCrmDesk(); };
window._crComApprove = id => { if (!canApproveCom()) return showToast('Only a manager can approve', 'warning'); const c = commissions().find(x => x.id === id); if (!c) return; c.status = 'Approved'; c.approvedAt = new Date().toISOString(); c.approvedBy = who(); touch(c); save(); showToast('Approved', 'success'); };
window._crComPay = id => { if (!canApproveCom()) return showToast('Only a manager can mark paid', 'warning'); const c = commissions().find(x => x.id === id); if (!c) return; c.status = 'Paid'; c.paidAt = new Date().toISOString(); c.paidBy = who(); touch(c); save(); showToast('Marked paid', 'success'); };
window._crComUnpay = id => { if (!canApproveCom()) return; const c = commissions().find(x => x.id === id); if (!c) return; c.status = 'Approved'; delete c.paidAt; touch(c); save(); };
window._crComDel = id => { if (!canApproveCom()) return showToast('Only a manager can remove', 'warning'); const c = arr('commissions').find(x => x.id === id); if (!c || !confirm('Remove this commission record?')) return; c.deleted = true; touch(c); save(); };
window._crComSettings = () => {
  if (!canApproveCom()) return showToast('Only a manager can change the rate', 'warning');
  const c = comSettings().commission || {}, U = users();
  modal('Commission settings', `<div class="sp-form">
    <label class="iv-chk"><input id="crCmEn" type="checkbox"${(c.enabled !== false) ? ' checked' : ''}> Add a commission automatically when a lead is Won</label>
    <label class="sp-f"><span>Default rate (% of order value)</span><input id="crCmDef" type="number" inputmode="decimal" min="0" step="0.1" value="${esc(c.defaultRate ?? CR.COMMISSION_DEFAULT_RATE)}"></label>
    <p class="sp-note">Per-salesperson override (blank = use default):</p>
    ${U.map((u, i) => `<label class="sp-f"><span>${esc(u)}</span><input id="crCmU${i}" type="number" inputmode="decimal" min="0" step="0.1" value="${esc((c.byOwner || {})[u] ?? '')}" placeholder="${esc(c.defaultRate ?? CR.COMMISSION_DEFAULT_RATE)}%"></label>`).join('')}
  </div>`, 'Save', () => {
    const byOwner = {};
    U.forEach((u, i) => { const val = document.getElementById('crCmU' + i)?.value?.trim(); if (val !== '' && val != null) byOwner[u] = N(val); });
    comSettings().commission = { enabled: document.getElementById('crCmEn')?.checked !== false, defaultRate: N(v('crCmDef')), byOwner };
    closeFormModal(); save(); showToast('Saved', 'success');
  });
};
window._crComXls = () => xlsx([['Month', 'Lead no', 'Client', 'Salesperson', 'Base value', 'Rate %', 'Commission', 'Status', 'Approved', 'Paid'],
  ...commissions().filter(c => canApproveCom() || (c.owner || '') === who()).map(c => [c.month || '', c.leadNo || '', c.client || '', c.owner || '', N(c.base), N(c.rate), N(c.amount), c.status, c.approvedAt ? c.approvedAt.slice(0, 10) : '', c.paidAt ? c.paidAt.slice(0, 10) : ''])], 'Commissions', `Commissions_${today()}.xlsx`, [9, 11, 24, 16, 14, 8, 13, 10, 12, 12]);

/* ── Campaigns & ROI (marketing spend → leads → won revenue) ──────────────── */
function campaignsTab() {
  const mgr = canManageCampaigns();
  const R = CR.campaignROI({ campaigns: campaigns(), leads: leads() });
  const T = R.totals;
  const roasCls = r => r == null ? '' : r >= 3 ? 'ok' : r >= 1 ? 'warn' : 'bad';
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Spend</small><b>${money(T.spend)}</b><span>${T.leads} lead${T.leads === 1 ? '' : 's'}${T.untracked ? ` · ${T.untracked} untracked` : ''}</span></div>
      <div class="cc-kpi"><small>Cost / lead</small><b>${T.costPerLead == null ? '—' : money(T.costPerLead)}</b></div>
      <div class="cc-kpi"><small>Cost / booking</small><b>${T.costPerWon == null ? '—' : money(T.costPerWon)}</b><span>${T.won} won</span></div>
      <div class="cc-kpi ${roasCls(T.roas)}"><small>Return on spend</small><b>${T.roas == null ? '—' : T.roas + '×'}</b><span>${money(T.wonValue)} won value</span></div></div>
    <div class="pr-actions">${mgr ? `<button type="button" class="sp-btn" onclick="window._crCampaign()">+ New campaign</button>` : ''}<button type="button" class="sp-btn ghost" onclick="window._crCampXls()">⬇ Excel</button></div>
    ${R.rows.length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Campaign</th><th>Spend</th><th>Leads</th><th>Cost/lead</th><th>Won</th><th>Won value</th><th>Cost/booking</th><th>Return</th></tr></thead><tbody>
      ${R.rows.map(r => `<tr><td data-l="Campaign"><b>${esc(r.name)}</b>${mgr ? ` <a class="prw-link" onclick="window._crCampaign('${r.id}')">edit</a> · <a class="prw-link" onclick="window._crCampDel('${r.id}')">remove</a>` : ''}<br><small>${r.channel ? esc(r.channel) + ' · ' : ''}📣 ${esc(r.keyword)}</small></td><td data-l="Spend">${money(r.spend)}</td><td data-l="Leads">${r.leads}</td><td data-l="Cost/lead">${r.costPerLead == null ? '—' : money(r.costPerLead)}</td><td data-l="Won">${r.won}${r.convPct != null ? ` <small>(${r.convPct}%)</small>` : ''}</td><td data-l="Won value">${money(r.wonValue)}</td><td data-l="Cost/booking">${r.costPerWon == null ? '—' : money(r.costPerWon)}</td><td data-l="Return"><b class="${roasCls(r.roas) === 'bad' ? 'iv-bad' : ''}">${r.roas == null ? '—' : r.roas + '×'}</b></td></tr>`).join('')}</tbody></table></div>
      <p class="sp-note">Cost / booking = spend ÷ deals won. Return = won order value ÷ spend. Add the ad keyword (e.g. PROFIT) to each lead so it counts here.${T.untracked ? ` <b>${T.untracked}</b> lead${T.untracked === 1 ? '' : 's'} have no matching campaign keyword.` : ''}</p>`
    : `<div class="sp-empty"><b>No campaigns yet</b><p>Add each ad or campaign with its spend and keyword (PROFIT, SCAN…). Every lead that messaged that keyword then rolls up here as cost-per-lead and cost-per-booking.</p></div>`}`;
}
window._crCampaign = id => {
  if (!canManageCampaigns()) return showToast('Only a manager or marketing can edit campaigns', 'warning');
  const c = id ? campaigns().find(x => x.id === id) : null;
  modal(c ? 'Edit campaign' : 'New campaign', `<div class="sp-form">
    <label class="sp-f"><span>Campaign name *</span><input id="crCpN" value="${esc(c?.name || '')}" placeholder="Jan Instagram — Profit reel"></label>
    <div class="sp-2"><label class="sp-f"><span>Keyword *</span><input id="crCpK" list="crCpKw" value="${esc(c?.keyword || '')}" placeholder="PROFIT"><datalist id="crCpKw">${CR.CAMPAIGNS.map(x => `<option>${esc(x)}</option>`).join('')}</datalist></label>
      <label class="sp-f"><span>Channel</span><select id="crCpC">${opts(CR.CAMPAIGN_CHANNELS, c?.channel || 'Instagram')}</select></label></div>
    <div class="sp-2"><label class="sp-f"><span>Spend</span><input id="crCpS" type="number" inputmode="decimal" min="0" value="${esc(c?.spend ?? '')}"></label>
      <label class="sp-f"><span>Run dates</span><input id="crCpD" value="${esc(c?.dates || '')}" placeholder="1–31 Jan"></label></div>
    <label class="sp-f"><span>Note</span><input id="crCpNo" value="${esc(c?.note || '')}"></label></div>`, c ? 'Save' : 'Add campaign', () => {
    if (!v('crCpN')) return showToast('Name the campaign', 'warning');
    if (!v('crCpK')) return showToast('Enter the keyword people message (e.g. PROFIT)', 'warning');
    const f = { name: v('crCpN'), keyword: v('crCpK').toUpperCase(), channel: v('crCpC'), spend: N(v('crCpS')), dates: v('crCpD'), note: v('crCpNo') };
    if (c) { Object.assign(c, f); touch(c); } else { const r = { id: uid('camp'), ...f, createdAt: new Date().toISOString() }; window.stampCreate?.(r); arr('campaigns').push(r); }
    closeFormModal(); save(); showToast('Saved', 'success');
  });
};
window._crCampDel = id => { if (!canManageCampaigns()) return; const c = arr('campaigns').find(x => x.id === id); if (!c || !confirm('Remove this campaign? Leads keep their keyword.')) return; c.deleted = true; touch(c); save(); };
window._crCampXls = () => { const R = CR.campaignROI({ campaigns: campaigns(), leads: leads() }); xlsx([['Campaign', 'Keyword', 'Channel', 'Spend', 'Leads', 'Cost/lead', 'Won', 'Conv %', 'Won value', 'Cost/booking', 'Return x'],
  ...R.rows.map(r => [r.name, r.keyword, r.channel, r.spend, r.leads, r.costPerLead ?? '', r.won, r.convPct ?? '', r.wonValue, r.costPerWon ?? '', r.roas ?? ''])], 'Campaign ROI', `Campaign_ROI_${today()}.xlsx`, [24, 12, 14, 12, 8, 12, 7, 8, 14, 14, 9]); };

/* ── Follow-ups ───────────────────────────────────────────────────────────── */
function fuTab() {
  const F = CR.followUps({ leads: leads(), tenders: tenders() }, today());
  const A = CR.contractAlerts(contracts(), today());
  const G = { overdue: 'Overdue', today: 'Today', week: 'Next 7 days', later: 'Later' };
  return `${A.length ? `<div class="sp-warn">${A.map(a => `${esc(a.what)} · ${esc(a.c.title || a.c.contractNo)} · ${a.days < 0 ? `${-a.days}d ago` : `in ${a.days}d`}`).join('<br>')}</div>` : ''}
    ${F.length ? Object.entries(G).map(([k, lbl]) => { const L = F.filter(x => x.bucket === k); return L.length ? `<h3 class="py-h3">${lbl} (${L.length})</h3>${L.map(x => `<button type="button" class="sp-card md-m" onclick="window.${x.kind === 'lead' ? '_crOpenLead' : '_crOpenTender'}('${x.id}')"><div class="sp-card-t"><b>${esc(x.title)}</b><span class="sp-badge ${k === 'overdue' ? 'bad' : k === 'today' ? 'warn' : ''}">${x.kind === 'lead' ? 'Lead' : 'Tender'}</span></div><small>${esc(x.what)} · ${nice(x.date)}</small></button>`).join('')}` : ''; }).join('')
    : `<div class="sp-empty"><b>Nothing due</b><p>Set a next follow-up on each lead and the tender dates; they show up here.</p></div>`}`;
}

/* ── Tenders ──────────────────────────────────────────────────────────────── */
function tendersTab() {
  if (_tender) return tenderDetail(tenderBy(_tender));
  const S = CR.tenderStats(tenders()), emd = CR.emdOutstanding(tenders());
  const L = tenders().sort((a, b) => (CR.TENDER_OPEN.includes(b.status) - CR.TENDER_OPEN.includes(a.status)) || String(a.submitDeadline || '9').localeCompare(String(b.submitDeadline || '9')));
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Live tenders</small><b>${tenders().filter(t => CR.TENDER_OPEN.includes(t.status)).length}</b></div>
      <div class="cc-kpi"><small>Win rate</small><b>${S.rate == null ? '—' : S.rate + '%'}</b><span>${S.won} won · ${S.lost} lost</span></div>
      <div class="cc-kpi${emd ? ' bad' : ''}"><small>EMD still out</small><b>${money(emd)}</b></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._crTender()">+ New tender</button><button type="button" class="sp-btn ghost" onclick="window._crTendersXls()">⬇ Excel</button></div>
    ${L.length ? L.map(t => { const d = CR.deadline(t, today()), cp = CR.checklistProgress(t);
      return `<button type="button" class="sp-card md-m" onclick="window._crOpenTender('${t.id}')"><div class="sp-card-t"><b>${esc(t.title)}</b><span class="sp-badge ${T_BADGE[t.status] || ''}">${esc(t.status)}</span></div>
      <small>${esc(t.tenderNo)}${t.refNo ? ' · ' + esc(t.refNo) : ''} · ${esc(t.client || '')} · est. ${money(t.estimatedValue)}${N(t.emd) ? ' · EMD ' + money(t.emd) : ''}</small>
      <small>${d ? `<b class="${d.state === 'missed' || d.state === 'urgent' ? 'iv-bad' : d.state === 'soon' ? 'iv-warn' : ''}">${d.state === 'missed' ? 'Deadline missed' : `Due ${nice(t.submitDeadline)} · ${d.days}d left`}</b> · checklist ${cp.done}/${cp.total}` : t.submitDeadline ? `Deadline ${nice(t.submitDeadline)}` : ''}${N(t.ourBid) ? ` · our bid ${money(t.ourBid)}` : ''}</small></button>`; }).join('')
    : `<div class="sp-empty"><b>No tenders yet</b><p>Track each tender from the notice to the result: deadlines, EMD, checklist, documents and the bid comparison.</p></div>`}`;
}
window._crTender = id => {
  const t = id ? tenderBy(id) : null;
  modal(t ? `Edit ${t.tenderNo}` : 'New tender', `<div class="sp-form">
    <label class="sp-f"><span>Name of work *</span><input id="crTt" value="${esc(t?.title || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Client / department</span><input id="crTc" value="${esc(t?.client || '')}"></label><label class="sp-f"><span>Tender ref. no.</span><input id="crTr" value="${esc(t?.refNo || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Category</span><input id="crTcat" value="${esc(t?.category || '')}" placeholder="Civil, PEB, road…"></label><label class="sp-f"><span>Portal / where</span><input id="crTpo" value="${esc(t?.portal || '')}" placeholder="GeM, CPPP, nprocure, email"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Published</span><input id="crTpd" type="date" value="${esc(t?.publishDate || '')}"></label><label class="sp-f"><span>Pre-bid meeting</span><input id="crTpb" type="date" value="${esc(t?.preBidDate || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Submission deadline *</span><input id="crTsd" type="date" value="${esc(t?.submitDeadline || '')}"></label><label class="sp-f"><span>Bid opening</span><input id="crTod" type="date" value="${esc(t?.openingDate || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Estimated / put-to-tender value</span><input id="crTv" type="number" inputmode="decimal" value="${esc(t?.estimatedValue ?? '')}"></label><label class="sp-f"><span>Completion period</span><input id="crTcp" value="${esc(t?.period || '')}" placeholder="9 months"></label></div>
    <div class="sp-2"><label class="sp-f"><span>EMD amount</span><input id="crTe" type="number" inputmode="decimal" value="${esc(t?.emd ?? '')}"></label><label class="sp-f"><span>EMD mode</span><select id="crTem">${opts(['', 'Online', 'DD', 'Bank guarantee', 'FDR', 'Exempt (MSME)'], t?.emdMode || '')}</select></label></div>
    <div class="sp-2"><label class="sp-f"><span>Tender fee</span><input id="crTf" type="number" inputmode="decimal" value="${esc(t?.tenderFee ?? '')}"></label><label class="sp-f"><span>Owner</span><select id="crTo">${opts(users(), t?.owner || who())}</select></label></div>
    <label class="sp-f"><span>Eligibility / notes</span><textarea id="crTn" rows="2">${esc(t?.notes || '')}</textarea></label></div>`, t ? 'Save' : 'Add tender', () => {
    if (!v('crTt')) return showToast('Enter the name of work', 'warning');
    if (!v('crTsd')) return showToast('Enter the submission deadline', 'warning');
    if (v('crTpd') && v('crTsd') < v('crTpd')) return showToast('Deadline is before the publish date', 'error');
    if (v('crTod') && v('crTod') < v('crTsd')) return showToast('Opening is before the deadline', 'error');
    const f = { title: v('crTt'), client: v('crTc'), refNo: v('crTr'), category: v('crTcat'), portal: v('crTpo'), publishDate: v('crTpd'), preBidDate: v('crTpb'), submitDeadline: v('crTsd'), openingDate: v('crTod'), estimatedValue: N(v('crTv')), period: v('crTcp'), emd: N(v('crTe')), emdMode: v('crTem'), tenderFee: N(v('crTf')), owner: v('crTo'), notes: v('crTn') };
    if (t) { Object.assign(t, f); touch(t); }
    else { const r = { id: uid('tnd'), tenderNo: CR.nextNo(arr('tenders'), 'tenderNo', 'TND-'), status: 'Identified', emdStatus: N(f.emd) ? 'Not paid' : '', checklist: CR.DEFAULT_CHECKLIST.map(item => ({ id: uid('ck'), item, done: false })), docs: [], bidders: [], log: [{ at: new Date().toISOString(), by: who(), text: 'Tender added' }], ...f }; window.stampCreate?.(r); arr('tenders').push(r); _tender = r.id; }
    closeFormModal(); save(); showToast('Saved', 'success');
  }, 600);
};
function tenderDetail(t) {
  if (!t) { _tender = ''; return tendersTab(); }
  const d = CR.deadline(t, today()), cp = CR.checklistProgress(t), cmp = CR.compareBids(t, 'Us');
  const est = (state.estimates || []).find(e => e.id === t.estimateId);
  const canEdit = CR.TENDER_OPEN.includes(t.status) && t.status !== 'Submitted' && t.status !== 'Opened';
  return `<button type="button" class="prw-link" onclick="window._crBack()">‹ All tenders</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(t.title)}</b><span class="sp-badge ${T_BADGE[t.status] || ''}">${esc(t.status)}</span></div>
      <small>${esc(t.tenderNo)}${t.refNo ? ' · ' + esc(t.refNo) : ''} · ${esc(t.client || '')}${t.portal ? ' · ' + esc(t.portal) : ''}${t.category ? ' · ' + esc(t.category) : ''}</small>
      <small>Est. ${money(t.estimatedValue)}${t.period ? ' · ' + esc(t.period) : ''} · EMD ${money(t.emd)}${t.emdMode ? ' (' + esc(t.emdMode) + ')' : ''} — <b>${esc(t.emdStatus || '—')}</b>${N(t.tenderFee) ? ' · fee ' + money(t.tenderFee) : ''}</small>
      <small>Pre-bid ${nice(t.preBidDate)} · Deadline <b class="${d && (d.state === 'urgent' || d.state === 'missed') ? 'iv-bad' : ''}">${nice(t.submitDeadline)}</b>${d ? ` (${d.days < 0 ? 'missed' : d.days + 'd left'})` : ''} · Opening ${nice(t.openingDate)}</small>
      ${t.submittedAt ? `<small>Submitted ${nice(t.submittedAt)} by ${esc(t.submittedBy || '')} · ${esc(t.submissionMode || '')}${t.submissionRef ? ' · ack ' + esc(t.submissionRef) : ''} · bid <b>${money(t.ourBid)}</b></small>` : ''}
      ${t.status === 'Lost' ? `<div class="sp-warn">Lost: ${esc(t.lostReason || '')}${t.winner ? ' · won by ' + esc(t.winner) : ''}${N(t.winnerPrice) ? ' at ' + money(t.winnerPrice) : ''}</div>` : ''}
      ${t.notes ? `<p class="sp-note">${esc(t.notes)}</p>` : ''}</div>
    <div class="pr-actions">
      ${t.status === 'Identified' ? `<button type="button" class="sp-btn" onclick="window._crTStatus('${t.id}','Documents bought')">Documents bought</button>` : ''}
      ${['Identified', 'Documents bought'].includes(t.status) ? `<button type="button" class="sp-btn${t.status === 'Documents bought' ? '' : ' ghost'}" onclick="window._crTStatus('${t.id}','Preparing bid')">Start bid</button>` : ''}
      ${['Documents bought', 'Preparing bid'].includes(t.status) ? `<button type="button" class="sp-btn" onclick="window._crTSubmit('${t.id}')">Submit bid</button>` : ''}
      ${['Submitted', 'Opened'].includes(t.status) ? `<button type="button" class="sp-btn" onclick="window._crTBids('${t.id}')">Enter opened bids</button><button type="button" class="sp-btn ghost" onclick="window._crTResult('${t.id}')">Result</button>` : ''}
      ${N(t.emd) ? `<button type="button" class="sp-btn ghost" onclick="window._crTEmd('${t.id}')">EMD</button>` : ''}
      ${CR.TENDER_OPEN.includes(t.status) ? `<button type="button" class="sp-btn ghost" onclick="window._crTStatus('${t.id}','Dropped')">Drop</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._crTender('${t.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._crTPdf('${t.id}')">📄 Bid summary</button></div>
    <h3 class="py-h3">Bid checklist · ${cp.done}/${cp.total}</h3>
    <div class="cr-bar"><i style="width:${cp.pct}%"></i></div>
    <div class="pk-chks">${(t.checklist || []).map(c => `<label class="pk-chk"><input type="checkbox"${c.done ? ' checked' : ''}${canEdit ? '' : ' disabled'} onchange="window._crTCk('${t.id}','${c.id}',this.checked)"> <span>${esc(c.item)}${c.done && c.by ? ` <small>${esc(c.by)}</small>` : ''}</span></label>`).join('')}</div>
    ${canEdit ? `<button type="button" class="prw-link" onclick="window._crTCkAdd('${t.id}')">+ Add checklist item</button>` : ''}
    <h3 class="py-h3">Pricing</h3>
    <div class="iv-row"><span>${est ? `Estimate <b>${esc(est.estNum)}</b> · ${money(est.total)}` : 'No estimate linked'}</span>${canEdit ? `<button type="button" class="sp-btn sm ghost" onclick="window._crTEst('${t.id}')">${est ? 'Change' : 'Link estimate'}</button>` : ''}</div>
    ${N(t.ourBid) ? `<div class="iv-row"><span>Our bid</span><b>${money(t.ourBid)}${N(t.estimatedValue) ? ` <small>(${(N(t.ourBid) / N(t.estimatedValue) * 100 - 100).toFixed(1)}% vs estimate)</small>` : ''}</b></div>` : ''}
    <h3 class="py-h3">Tender documents (${(t.docs || []).length})</h3>
    ${(t.docs || []).map(dc => `<div class="iv-row"><span><b>${esc(dc.kind)}</b> · ${esc(dc.name)}<br><small>${nice(dc.date)}${dc.ref ? ' · ' + esc(dc.ref) : ''} · ${esc(dc.by || '')}${dc.where ? ' · ' + esc(dc.where) : ''}</small></span><button type="button" class="sp-btn sm ghost" onclick="window._crTDocDel('${t.id}','${dc.id}')">Remove</button></div>`).join('') || '<p class="sp-note">Keep a register of the NIT, BOQ, drawings, corrigenda, EMD proof and the submission receipt.</p>'}
    <button type="button" class="prw-link" onclick="window._crTDoc('${t.id}')">+ Add document</button>
    ${cmp.rows.length > 1 || (t.bidders || []).length ? `<h3 class="py-h3">Bid comparison</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Rank</th><th>Bidder</th><th>Amount</th><th>Over L1</th><th>vs estimate</th></tr></thead><tbody>
      ${cmp.rows.map(r => `<tr class="${r.us ? 'cr-us' : ''}"><td data-l="Rank"><b>${r.rank}</b></td><td data-l="Bidder">${r.us ? '<b>Us</b>' : esc(r.name)}</td><td data-l="Amount">${money(r.amount)}</td><td data-l="Over L1">${r.overL1Pct ? '+' + r.overL1Pct + '%' : '—'}</td><td data-l="vs estimate">${r.vsEstPct == null ? '—' : (r.vsEstPct > 0 ? '+' : '') + r.vsEstPct + '%'}</td></tr>`).join('')}</tbody></table></div>
      ${cmp.ourRank && cmp.ourRank !== 'L1' ? `<p class="sp-note">We were ${cmp.ourRank}, ${money(cmp.gapToL1)} above L1.</p>` : ''}` : ''}
    ${(t.log || []).length ? `<details class="pk-det"><summary>History (${t.log.length})</summary>${t.log.map(h => `<small class="cr-h">${nice(h.at)} · ${esc(h.by || '')} · ${esc(h.text)}</small>`).join('')}</details>` : ''}`;
}
const tlog = (t, text) => (t.log ||= []).push({ at: new Date().toISOString(), by: who(), text });
window._crTStatus = (id, s) => {
  const t = tenderBy(id); if (!t) return;
  if (s === 'Dropped' && !confirm('Drop this tender? It stays in the register as Dropped.')) return;
  tlog(t, `${t.status} → ${s}`); t.status = s; if (s === 'Dropped') t.decisionDate = today(); touch(t); save();
};
window._crTCk = (id, cid, on) => { const t = tenderBy(id); const c = t?.checklist?.find(x => x.id === cid); if (!c) return; c.done = on; c.by = on ? who() : ''; c.at = on ? new Date().toISOString() : ''; touch(t); save(); };
window._crTCkAdd = id => { const t = tenderBy(id); if (!t) return; modal('Checklist item', `<div class="sp-form"><label class="sp-f"><span>Item</span><input id="crCk"></label></div>`, 'Add', () => { if (!v('crCk')) return; (t.checklist ||= []).push({ id: uid('ck'), item: v('crCk'), done: false }); touch(t); closeFormModal(); save(); }); };
window._crTDoc = id => {
  const t = tenderBy(id); if (!t) return;
  modal('Tender document', `<div class="sp-form"><label class="sp-f"><span>Type</span><select id="crDk">${opts(CR.TENDER_DOC_KINDS, 'Tender document')}</select></label>
    <label class="sp-f"><span>Name / description *</span><input id="crDn" placeholder="Corrigendum 2 — revised BOQ"></label>
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="crDd" type="date" value="${today()}"></label><label class="sp-f"><span>Ref. no.</span><input id="crDr"></label></div>
    <label class="sp-f"><span>Where it's kept</span><input id="crDw" placeholder="Project Documents folder, email, portal"></label></div>`, 'Add', () => {
    if (!v('crDn')) return showToast('Name the document', 'warning');
    (t.docs ||= []).push({ id: uid('td'), kind: v('crDk'), name: v('crDn'), date: v('crDd'), ref: v('crDr'), where: v('crDw'), by: who() });
    if (v('crDk') === 'Corrigendum / addendum') tlog(t, `Corrigendum added: ${v('crDn')}`);
    touch(t); closeFormModal(); save();
  });
};
window._crTDocDel = (id, did) => { const t = tenderBy(id); if (!t || !confirm('Remove this document from the register?')) return; t.docs = (t.docs || []).filter(d => d.id !== did); touch(t); save(); };
window._crTEst = id => {
  const t = tenderBy(id); if (!t) return;
  const E = (state.estimates || []).filter(e => !e.deleted);
  modal('Link estimate', `<div class="sp-form"><label class="sp-f"><span>Estimate</span><select id="crTE"><option value="">—</option>${E.map(e => `<option value="${esc(e.id)}"${e.id === t.estimateId ? ' selected' : ''}>${esc(e.estNum)} · ${esc(clientName(e.clientId))} · ${money(e.total)}</option>`).join('')}</select></label>
    <p class="sp-note">The estimate total becomes the suggested bid amount.</p></div>`, 'Link', () => {
    t.estimateId = v('crTE'); const e = E.find(x => x.id === t.estimateId); if (e && !N(t.ourBid)) t.ourBid = N(e.total);
    touch(t); closeFormModal(); save();
  });
};
window._crTSubmit = id => {
  const t = tenderBy(id); if (!t) return;
  const cp = CR.checklistProgress(t), left = cp.total - cp.done;
  modal(`Submit · ${t.tenderNo}`, `<div class="sp-form">
    <label class="sp-f"><span>Our bid amount *</span><input id="crSb" type="number" inputmode="decimal" value="${esc(t.ourBid || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Submitted on</span><input id="crSd" type="date" value="${today()}" max="${today()}"></label><label class="sp-f"><span>How</span><select id="crSm">${opts(['Online portal', 'Physical', 'Email'], 'Online portal')}</select></label></div>
    <label class="sp-f"><span>Acknowledgement / receipt no.</span><input id="crSr"></label>
    ${left ? `<label class="iv-chk"><input id="crSo" type="checkbox"> Submit anyway — ${left} checklist item${left > 1 ? 's' : ''} not ticked</label>` : ''}</div>`, 'Mark submitted', () => {
    const draft = { ...t, ourBid: N(v('crSb')) };
    const err = CR.checkSubmit(draft, { override: !!document.getElementById('crSo')?.checked }); if (err) return showToast(err, 'error');
    if (v('crSd') > t.submitDeadline) return showToast('That is after the deadline', 'error');
    Object.assign(t, { ourBid: N(v('crSb')), submittedAt: v('crSd') || today(), submittedBy: who(), submissionMode: v('crSm'), submissionRef: v('crSr'), status: 'Submitted' });
    if (N(t.emd) && t.emdStatus === 'Not paid') t.emdStatus = 'Paid';
    tlog(t, `Submitted at ${money(t.ourBid)}${left && document.getElementById('crSo')?.checked ? ` with ${left} checklist item(s) open` : ''}`);
    touch(t); closeFormModal(); save(); showToast('Submitted', 'success');
  });
};
window._crTBids = id => {
  const t = tenderBy(id); if (!t) return;
  const rows = [...(t.bidders || []), {}, {}, {}].slice(0, Math.max(4, (t.bidders || []).length + 2));
  modal('Opened bids', `<div class="sp-form"><p class="sp-note">Our bid: ${money(t.ourBid)}. Enter the other bidders read out at opening.</p>
    ${rows.map((b, i) => `<div class="sp-2"><label class="sp-f"><span>Bidder ${i + 1}</span><input class="crBn" value="${esc(b.name || '')}"></label><label class="sp-f"><span>Amount</span><input class="crBa" type="number" inputmode="decimal" value="${esc(b.amount || '')}"></label></div>`).join('')}</div>`, 'Save', () => {
    const n = [...document.querySelectorAll('.crBn')], a = [...document.querySelectorAll('.crBa')];
    t.bidders = n.map((x, i) => ({ name: x.value.trim(), amount: N(a[i].value) })).filter(b => b.name && b.amount > 0);
    if (t.status === 'Submitted') t.status = 'Opened';
    const c = CR.compareBids(t); tlog(t, `Bids opened — we are ${c.ourRank || '—'}`);
    touch(t); closeFormModal(); save();
  });
};
window._crTResult = id => {
  const t = tenderBy(id); if (!t) return;
  const c = CR.compareBids(t), l1 = c.rows[0];
  modal(`Result · ${t.tenderNo}`, `<div class="sp-form"><label class="sp-f"><span>Result</span><select id="crRr" onchange="document.getElementById('crRl').style.display=this.value==='Lost'?'':'none'"><option>Won</option><option${c.ourRank && c.ourRank !== 'L1' ? ' selected' : ''}>Lost</option></select></label>
    <div id="crRl" style="${c.ourRank && c.ourRank !== 'L1' ? '' : 'display:none'}"><label class="sp-f"><span>Why lost</span><select id="crRw">${opts(CR.LOSS_REASONS, c.ourRank && c.ourRank !== 'L1' ? 'Price too high' : '')}</select></label>
      <div class="sp-2"><label class="sp-f"><span>Won by</span><input id="crRb" value="${esc(l1 && !l1.us ? l1.name : '')}"></label><label class="sp-f"><span>At</span><input id="crRp" type="number" inputmode="decimal" value="${esc(l1 && !l1.us ? l1.amount : '')}"></label></div></div>
    <label class="sp-f"><span>Decision date</span><input id="crRd" type="date" value="${today()}"></label></div>`, 'Save result', () => {
    const r = v('crRr');
    Object.assign(t, { status: r, decisionDate: v('crRd') || today() });
    if (r === 'Lost') Object.assign(t, { lostReason: v('crRw'), winner: v('crRb'), winnerPrice: N(v('crRp')) });
    tlog(t, r === 'Won' ? 'Won — LOA expected' : `Lost to ${v('crRb') || '—'}`);
    touch(t); closeFormModal(); save(); showToast(r === 'Won' ? 'Won — add the contract under Contracts' : 'Result saved', 'success');
  });
};
window._crTEmd = id => {
  const t = tenderBy(id); if (!t) return;
  modal(`EMD · ${money(t.emd)}`, `<div class="sp-form"><label class="sp-f"><span>Status</span><select id="crEs">${opts(['Not paid', 'Paid', 'Refunded', 'Adjusted in security deposit', 'Forfeited'], t.emdStatus || 'Not paid')}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="crEd" type="date" value="${today()}"></label><label class="sp-f"><span>Ref. (UTR / DD / BG no.)</span><input id="crEr" value="${esc(t.emdRef || '')}"></label></div></div>`, 'Save', () => {
    tlog(t, `EMD ${t.emdStatus || '—'} → ${v('crEs')}`); Object.assign(t, { emdStatus: v('crEs'), emdRef: v('crEr'), emdDate: v('crEd') }); touch(t); closeFormModal(); save();
  });
};
window._crTPdf = id => {
  const t = tenderBy(id); if (!t) return;
  const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Bid Summary', 14, y + 6); doc.setFont(undefined, 'normal');
  doc.autoTable({ startY: y + 10, body: [['Tender', `${t.tenderNo}${t.refNo ? ' / ' + t.refNo : ''}`], ['Name of work', t.title], ['Client', t.client || ''], ['Estimated value', plain(t.estimatedValue)], ['Our bid', N(t.ourBid) ? plain(t.ourBid) : '-'], ['Deadline', nice(t.submitDeadline)], ['EMD', `${plain(t.emd)} ${t.emdMode || ''} (${t.emdStatus || '-'})`], ['Status', t.status]],
    theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1.2 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 40 } } });
  const cp = CR.checklistProgress(t);
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, head: [[`Checklist ${cp.done}/${cp.total}`, 'Done', 'By']], body: (t.checklist || []).map(c => [c.item, c.done ? 'Yes' : 'No', c.by || '']), theme: 'grid', styles: { fontSize: 8.5 }, headStyles: { fillColor: [226, 232, 240], textColor: 20 } });
  const cmp = CR.compareBids(t, 'Us');
  if (cmp.rows.length > 1) doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, head: [['Rank', 'Bidder', 'Amount', 'Over L1']], body: cmp.rows.map(r => [r.rank, r.name, plain(r.amount), r.overL1Pct ? r.overL1Pct + '%' : '-']), theme: 'grid', styles: { fontSize: 9 }, headStyles: { fillColor: [226, 232, 240], textColor: 20 }, columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } } });
  const yy = Math.max(doc.lastAutoTable.finalY + 24, 255);
  ['Prepared by', 'Checked by', 'Approved by'].forEach((l, i) => { const x = 14 + i * 62; doc.line(x, yy, x + 52, yy); doc.setFontSize(8.5); doc.text(l, x, yy + 4); });
  mobileSavePDF(doc, `${t.tenderNo}_Bid_Summary.pdf`);
};
window._crTendersXls = () => xlsx([['Tender no', 'Ref no', 'Name of work', 'Client', 'Category', 'Portal', 'Published', 'Pre-bid', 'Deadline', 'Opening', 'Estimated value', 'Our bid', 'EMD', 'EMD mode', 'EMD status', 'Fee', 'Status', 'Winner', 'Winner price', 'Lost reason'],
  ...tenders().map(t => [t.tenderNo, t.refNo || '', t.title, t.client || '', t.category || '', t.portal || '', t.publishDate || '', t.preBidDate || '', t.submitDeadline || '', t.openingDate || '', N(t.estimatedValue), N(t.ourBid), N(t.emd), t.emdMode || '', t.emdStatus || '', N(t.tenderFee), t.status, t.winner || '', N(t.winnerPrice), t.lostReason || ''])], 'Tenders', `Tenders_${today()}.xlsx`, [10, 14, 34, 20, 12, 12, 11, 11, 11, 11, 13, 13, 10, 12, 14, 8, 12, 18, 12, 18]);

/* ── Quotes (estimates + revisions) ───────────────────────────────────────── */
function quotesTab() {
  if (_quote) return quoteDetail((state.estimates || []).find(e => e.id === _quote));
  const E = (state.estimates || []).filter(e => !e.deleted).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const ST = { draft: ['Draft', ''], sent: ['Sent', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'bad'] };
  return `<p class="sp-note">A copy of a quote is kept each time it is changed after being sent, so you can see what was offered at each round.</p>
    ${E.length ? E.map(e => { const s = ST[e.status || 'draft'] || ST.draft; return `<button type="button" class="sp-card md-m" onclick="window._crQuoteOpen('${e.id}')"><div class="sp-card-t"><b>${esc(e.estNum)}${(e.revisions || []).length ? ` · Rev ${(e.revisions || []).length}` : ''}</b><span class="sp-badge ${s[1]}">${s[0]}</span></div>
      <small>${esc(clientName(e.clientId))} · ${nice(e.date)} · ${money(e.total)}</small>${e.status === 'rejected' ? `<small>${e.lostReason ? 'Lost: ' + esc(e.lostReason) : '<b class="iv-warn">Reason not recorded</b>'}</small>` : ''}</button>`; }).join('')
    : '<div class="sp-empty"><b>No estimates yet</b><p>Make estimates from Sales → Estimates, or from a lead.</p></div>'}`;
}
window._crQuoteOpen = id => { _tab = 'quotes'; _quote = id; renderCrmDesk(); window.scrollTo?.(0, 0); };
function quoteDetail(e) {
  if (!e) { _quote = ''; return quotesTab(); }
  const R = [...(e.revisions || []), { ...e, rev: (e.revisions || []).length, current: true }];
  return `<button type="button" class="prw-link" onclick="window._crBack()">‹ All quotes</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(e.estNum)}</b><span class="sp-badge">${esc(e.status || 'draft')}</span></div><small>${esc(clientName(e.clientId))} · now ${money(e.total)} · ${R.length} version${R.length > 1 ? 's' : ''}</small>
      ${e.status === 'rejected' ? `<small>Lost: ${esc(e.lostReason || 'not recorded')}${e.lostTo ? ' · to ' + esc(e.lostTo) : ''}${N(e.lostPrice) ? ' at ' + money(e.lostPrice) : ''}</small>` : ''}</div>
    <div class="pr-actions">${e.status === 'rejected' ? `<button type="button" class="sp-btn ghost" onclick="window._crLostQuote('${e.id}')">${e.lostReason ? 'Edit' : 'Record'} loss reason</button>` : ''}<button type="button" class="sp-btn ghost" onclick="window.openEstimate?.('${e.id}')">Open estimate</button></div>
    <h3 class="py-h3">Versions</h3>
    ${R.map((r, i) => { const prev = R[i - 1]; const d = prev ? CR.diffRevision(prev, r) : null;
      return `<div class="sp-card"><div class="sp-card-t"><b>${r.current ? 'Current' : 'Rev ' + r.rev}</b><b>${money(r.total)}</b></div><small>${r.current ? 'Latest' : `${nice(r.at)} · ${esc(r.by || '')}`}${d ? ` · ${d.delta >= 0 ? '+' : '−'}${money(Math.abs(d.delta))} vs previous` : ' · first version'}</small>
      ${d && d.rows.length ? `<ul class="cr-diff">${d.rows.map(x => `<li class="cr-${x.change}">${x.change === 'added' ? '＋' : x.change === 'removed' ? '－' : '✎'} ${esc(x.desc)}${x.change === 'changed' ? ` <small>${x.from.qty}×${x.from.rate} → ${x.to.qty}×${x.to.rate}</small>` : ''}</li>`).join('')}</ul>` : ''}${d?.termsChanged ? '<small>Terms changed</small>' : ''}</div>`; }).join('')}`;
}
window._crLostQuote = id => {
  const e = (state.estimates || []).find(x => x.id === id); if (!e) return;
  modal(`Why was ${e.estNum} rejected?`, `<div class="sp-form"><label class="sp-f"><span>Reason</span><select id="crQr"><option value="">Pick…</option>${opts(CR.LOSS_REASONS, e.lostReason || '')}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Lost to</span><input id="crQt" value="${esc(e.lostTo || '')}"></label><label class="sp-f"><span>Their price</span><input id="crQp" type="number" inputmode="decimal" value="${esc(e.lostPrice || '')}"></label></div></div>`, 'Save', () => {
    if (!v('crQr')) return showToast('Pick a reason', 'warning');
    Object.assign(e, { lostReason: v('crQr'), lostTo: v('crQt'), lostPrice: N(v('crQp')) });
    // The lead is lost too when this was its only live quote.
    const l = leads().find(x => (x.estimateIds || []).includes(e.id) && CR.isOpen(x));
    const otherLive = l && (state.estimates || []).some(o => (l.estimateIds || []).includes(o.id) && o.id !== e.id && o.status !== 'rejected');
    if (l && !otherLive) { Object.assign(l, { status: 'Lost', lostReason: v('crQr'), lostTo: v('crQt'), lostPrice: N(v('crQp')), closedAt: today() }); (l.history ||= []).push({ at: new Date().toISOString(), by: who(), text: `Lost with quote ${e.estNum}: ${v('crQr')}` }); touch(l); }
    closeFormModal(); save(); showToast('Saved', 'success');
  });
};

/* ── Contracts ────────────────────────────────────────────────────────────── */
function contractsTab() {
  if (_contract) return contractDetail(contracts().find(c => c.id === _contract));
  const A = CR.contractAlerts(contracts(), today());
  const L = contracts().sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || String(a.endDate || '9').localeCompare(String(b.endDate || '9')));
  return `${A.length ? `<div class="sp-warn">${A.map(a => `${esc(a.what)} · ${esc(a.c.title || a.c.contractNo)} · ${a.days < 0 ? `${-a.days}d ago` : `in ${a.days}d`}`).join('<br>')}</div>` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._crContract()">+ New contract</button></div>
    ${L.length ? L.map(c => `<button type="button" class="sp-card md-m" onclick="window._crContractOpen('${c.id}')"><div class="sp-card-t"><b>${esc(c.title || projName(c.projectId))}</b><span class="sp-badge ${c.status === 'Closed' ? 'done' : 'ok'}">${esc(c.status || 'Active')}</span></div>
      <small>${esc(c.contractNo)} · ${esc(c.type || '')} · ${money(c.value)} · ${esc(clientName(c.clientId) || '')}</small><small>${nice(c.startDate)} → ${nice(c.endDate)}${N(c.dlpMonths) ? ` · DLP ${c.dlpMonths} months to ${nice(CR.dlpEnd(c))}` : ''}</small></button>`).join('')
    : '<div class="sp-empty"><b>No contracts yet</b><p>Record each signed contract: value, dates, defect liability, retention, LD, escalation and insurance — and get reminders before anything expires.</p></div>'}`;
}
window._crContractOpen = id => { _tab = 'contracts'; _contract = id; renderCrmDesk(); window.scrollTo?.(0, 0); };
window._crContract = id => {
  const c = id ? contracts().find(x => x.id === id) : null;
  const P = state.projects || [];
  modal(c ? `Edit ${c.contractNo}` : 'New contract', `<div class="sp-form">
    <label class="sp-f"><span>Project</span><select id="crKp" onchange="const o=this.selectedOptions[0];if(o&&!document.getElementById('crKt').value)document.getElementById('crKt').value=o.text"><option value="">—</option>${P.map(p => `<option value="${esc(p.id)}"${p.id === c?.projectId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label class="sp-f"><span>Title *</span><input id="crKt" value="${esc(c?.title || '')}"></label>
    <div class="sp-2"><label class="sp-f"><span>Client</span><select id="crKc"><option value="">—</option>${(state.clients || []).map(x => `<option value="${esc(x.id)}"${x.id === c?.clientId ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label><label class="sp-f"><span>Agreement / LOA no.</span><input id="crKr" value="${esc(c?.refNo || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Type</span><select id="crKty">${opts(CR.CONTRACT_TYPES, c?.type || 'Item rate (BOQ)')}</select></label><label class="sp-f"><span>Contract value *</span><input id="crKv" type="number" inputmode="decimal" value="${esc(c?.value ?? '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Signed on</span><input id="crKs" type="date" value="${esc(c?.signedDate || '')}"></label><label class="sp-f"><span>Start</span><input id="crKst" type="date" value="${esc(c?.startDate || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Completion date *</span><input id="crKe" type="date" value="${esc(c?.endDate || '')}"></label><label class="sp-f"><span>Defect liability (months)</span><input id="crKd" type="number" min="0" value="${esc(c?.dlpMonths ?? 12)}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Retention %</span><input id="crKre" type="number" inputmode="decimal" value="${esc(c?.retentionPct ?? '')}"></label><label class="sp-f"><span>Mobilisation advance %</span><input id="crKm" type="number" inputmode="decimal" value="${esc(c?.mobAdvPct ?? '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>LD % per</span><div class="iv-inline"><input id="crKl" type="number" inputmode="decimal" value="${esc(c?.ldPct ?? '')}"><select id="crKlb">${['week', 'day'].map(x => `<option${(c?.ldBasis || 'week') === x ? ' selected' : ''}>${x}</option>`).join('')}</select></div></label><label class="sp-f"><span>LD cap % of value</span><input id="crKlc" type="number" inputmode="decimal" value="${esc(c?.ldCapPct ?? '')}"></label></div>
    <label class="sp-f"><span>Escalation / price variation</span><input id="crKes" value="${esc(c?.escalation || '')}" placeholder="None / as per clause 10CC / steel & cement only"></label>
    <label class="sp-f"><span>Key clauses & obligations</span><textarea id="crKcl" rows="3" placeholder="Payment in 30 days of RA certification; client supplies cement and steel; …">${esc(c?.clauses || '')}</textarea></label>
    <label class="sp-f"><span>Where the signed copy is</span><input id="crKw" value="${esc(c?.docWhere || '')}" placeholder="Document Control → Contracts folder"></label></div>`, c ? 'Save' : 'Add contract', () => {
    if (!v('crKt')) return showToast('Enter a title', 'warning');
    if (!(N(v('crKv')) > 0)) return showToast('Enter the contract value', 'warning');
    if (!v('crKe')) return showToast('Enter the completion date', 'warning');
    if (v('crKst') && v('crKe') < v('crKst')) return showToast('Completion is before the start', 'error');
    const f = { projectId: v('crKp'), title: v('crKt'), clientId: v('crKc'), refNo: v('crKr'), type: v('crKty'), value: N(v('crKv')), signedDate: v('crKs'), startDate: v('crKst'), endDate: v('crKe'), dlpMonths: N(v('crKd')), retentionPct: N(v('crKre')), mobAdvPct: N(v('crKm')), ldPct: N(v('crKl')), ldBasis: v('crKlb'), ldCapPct: N(v('crKlc')), escalation: v('crKes'), clauses: v('crKcl'), docWhere: v('crKw') };
    if (c) { Object.assign(c, f); touch(c); }
    else { const r = { id: uid('ctr'), contractNo: CR.nextNo(arr('contracts'), 'contractNo', 'CTR-', 3), status: 'Active', insurance: [], ...f }; window.stampCreate?.(r); arr('contracts').push(r); _contract = r.id; }
    closeFormModal(); save(); showToast('Saved', 'success');
  }, 600);
};
function contractDetail(c) {
  if (!c) { _contract = ''; return contractsTab(); }
  const D = CR.contractDates(c, today());
  const deps = (state.contractDeposits || []).filter(d => d.projectId && d.projectId === c.projectId && !d.deleted);
  const bgs = (state.guarantees || []).filter(g => g.projectId && g.projectId === c.projectId && !g.deleted);
  const late = c.endDate && !c.completedOn ? Math.max(0, CR.daysBetween(c.endDate, today())) : 0;
  return `<button type="button" class="prw-link" onclick="window._crBack()">‹ All contracts</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(c.title)}</b><span class="sp-badge ${c.status === 'Closed' ? 'done' : 'ok'}">${esc(c.status || 'Active')}</span></div>
      <small>${esc(c.contractNo)}${c.refNo ? ' · ' + esc(c.refNo) : ''} · ${esc(c.type || '')} · <b>${money(c.value)}</b></small>
      <small>${esc(clientName(c.clientId))}${c.projectId ? ' · 🏗 ' + esc(projName(c.projectId)) : ''}</small>
      <small>Signed ${nice(c.signedDate)} · ${nice(c.startDate)} → ${nice(c.endDate)}${c.completedOn ? ` · completed ${nice(c.completedOn)}` : ''}</small>
      <small>Retention ${N(c.retentionPct)}% · Mob. advance ${N(c.mobAdvPct)}% · LD ${N(c.ldPct)}% per ${esc(c.ldBasis || 'week')}${N(c.ldCapPct) ? `, cap ${c.ldCapPct}%` : ''}${c.escalation ? ' · Escalation: ' + esc(c.escalation) : ''}</small>
      ${late && N(c.ldPct) ? `<div class="sp-warn">${late} days past completion — LD exposure ${money(CR.ldAmount(c, late))}</div>` : ''}
      ${c.clauses ? `<p class="sp-note">${esc(c.clauses)}</p>` : ''}${c.docWhere ? `<small>📁 ${esc(c.docWhere)}</small>` : ''}</div>
    <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._crContract('${c.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._crIns('${c.id}')">+ Insurance</button>
      ${c.status !== 'Closed' ? (c.completedOn ? `<button type="button" class="sp-btn ghost" onclick="window._crKClose('${c.id}')">Close contract</button>` : `<button type="button" class="sp-btn ghost" onclick="window._crKDone('${c.id}')">Work completed</button>`) : ''}</div>
    <h3 class="py-h3">Key dates</h3>
    ${D.length ? D.map(x => `<div class="iv-row"><span>${esc(x.what)}</span><span>${nice(x.date)} <span class="sp-badge ${x.state === 'past' ? 'bad' : x.state === 'soon' ? 'warn' : 'ok'}">${x.days < 0 ? `${-x.days}d ago` : `in ${x.days}d`}</span></span></div>`).join('') : '<p class="sp-note">No dates to watch.</p>'}
    <h3 class="py-h3">Insurance</h3>
    ${(c.insurance || []).map(i => `<div class="iv-row"><span><b>${esc(i.type)}</b>${i.policyNo ? ' · ' + esc(i.policyNo) : ''}<br><small>${esc(i.insurer || '')} · ${money(i.cover)} · ${nice(i.from)} → ${nice(i.to)}</small></span><button type="button" class="sp-btn sm ghost" onclick="window._crIns('${c.id}','${i.id}')">Edit</button></div>`).join('') || '<p class="sp-note">Add CAR, workmen’s compensation and third-party policies to get expiry reminders.</p>'}
    ${deps.length || bgs.length ? `<h3 class="py-h3">Deposits & guarantees</h3>${deps.map(d => `<div class="iv-row"><span>${esc(d.kind || 'Deposit')}${d.ref ? ' · ' + esc(d.ref) : ''}</span><span>${money(d.amount)} <span class="sp-badge">${esc(d.status || '')}</span></span></div>`).join('')}${bgs.map(g => `<div class="iv-row"><span>${esc(g.type || 'Guarantee')} · ${esc(g.ref || '')}${g.bank ? ' · ' + esc(g.bank) : ''}</span><span>${money(g.amount)} · to ${nice(g.expiry)}</span></div>`).join('')}` : ''}`;
}
window._crIns = (cid, iid) => {
  const c = contracts().find(x => x.id === cid); if (!c) return; const i = iid ? (c.insurance || []).find(x => x.id === iid) : null;
  modal(i ? 'Edit policy' : 'Insurance policy', `<div class="sp-form"><label class="sp-f"><span>Type</span><select id="crIt">${opts(CR.INSURANCE_TYPES, i?.type || CR.INSURANCE_TYPES[0])}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Policy no.</span><input id="crIp" value="${esc(i?.policyNo || '')}"></label><label class="sp-f"><span>Insurer</span><input id="crIi" value="${esc(i?.insurer || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>From</span><input id="crIf" type="date" value="${esc(i?.from || c.startDate || '')}"></label><label class="sp-f"><span>To *</span><input id="crIto" type="date" value="${esc(i?.to || '')}"></label></div>
    <label class="sp-f"><span>Sum insured</span><input id="crIc" type="number" inputmode="decimal" value="${esc(i?.cover ?? c.value ?? '')}"></label></div>`, 'Save', () => {
    if (!v('crIto')) return showToast('Enter the expiry date', 'warning');
    if (v('crIf') && v('crIto') < v('crIf')) return showToast('Expiry is before the start', 'error');
    const f = { type: v('crIt'), policyNo: v('crIp'), insurer: v('crIi'), from: v('crIf'), to: v('crIto'), cover: N(v('crIc')) };
    if (i) Object.assign(i, f); else (c.insurance ||= []).push({ id: uid('ins'), ...f });
    touch(c); closeFormModal(); save();
  });
};
window._crKDone = id => { const c = contracts().find(x => x.id === id); if (!c) return; modal('Work completed', `<div class="sp-form"><label class="sp-f"><span>Completed on</span><input id="crKco" type="date" value="${today()}" max="${today()}"></label><p class="sp-note">Defect liability runs ${N(c.dlpMonths)} months from this date.</p></div>`, 'Save', () => { c.completedOn = v('crKco') || today(); touch(c); closeFormModal(); save(); }); };
window._crKClose = id => { const c = contracts().find(x => x.id === id); if (!c || !confirm('Close this contract? Reminders stop.')) return; c.status = 'Closed'; c.closedOn = today(); touch(c); save(); };

/* ── Analysis ─────────────────────────────────────────────────────────────── */
function analysisTab() {
  const C = CR.conversion(leads()), T = CR.tenderStats(tenders()), A = CR.lossAnalysis({ leads: leads(), tenders: tenders(), estimates: state.estimates || [] });
  A.rows.forEach(r => { if (r.kind === 'Quote' && !r.name) r.name = clientName(r.clientId); });
  const maxR = Math.max(1, ...A.byReason.map(r => r.count));
  return `<div class="cc-kpis"><div class="cc-kpi"><small>Lead win rate</small><b>${C.rate == null ? '—' : C.rate + '%'}</b><span>${C.won} of ${C.closed} closed</span></div>
      <div class="cc-kpi"><small>Days to win</small><b>${C.avgDays ?? '—'}</b><span>average</span></div>
      <div class="cc-kpi"><small>Tender win rate</small><b>${T.rate == null ? '—' : T.rate + '%'}</b><span>${T.won} won · ${money(T.wonValue)}</span></div>
      <div class="cc-kpi${A.avgGapPct > 0 ? ' bad' : ''}"><small>Price gap to winner</small><b>${A.avgGapPct == null ? '—' : (A.avgGapPct > 0 ? '+' : '') + A.avgGapPct + '%'}</b><span>where their price is known</span></div></div>
    <h3 class="py-h3">Why we lose</h3>
    ${A.byReason.length ? A.byReason.map(r => `<div class="cr-reason"><span>${esc(r.reason)}</span><div class="cr-bar"><i style="width:${Math.round(r.count / maxR * 100)}%"></i></div><b>${r.count}</b><small>${money(r.value)}</small></div>`).join('') : '<p class="sp-note">No losses recorded yet.</p>'}
    ${C.bySource.length ? `<h3 class="py-h3">By source</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Source</th><th>Won</th><th>Lost</th><th>Win rate</th><th>Won value</th></tr></thead><tbody>${C.bySource.map(s => `<tr><td data-l="Source">${esc(s.source)}</td><td data-l="Won">${s.won}</td><td data-l="Lost">${s.lost}</td><td data-l="Win rate">${Math.round(s.won / (s.won + s.lost) * 100)}%</td><td data-l="Won value">${money(s.value)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${A.rows.length ? `<h3 class="py-h3">Lost deals</h3><div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Type</th><th>Ref</th><th>Name</th><th>Our price</th><th>Reason</th><th>Lost to</th><th>Gap</th></tr></thead><tbody>
      ${A.rows.map(r => `<tr><td data-l="Type">${r.kind}</td><td data-l="Ref">${esc(r.ref || '')}</td><td data-l="Name">${esc(r.name)}</td><td data-l="Our price">${money(r.ours || r.value)}</td><td data-l="Reason">${esc(r.reason)}</td><td data-l="Lost to">${esc(r.to || '—')}${r.theirPrice ? ' · ' + money(r.theirPrice) : ''}</td><td data-l="Gap">${r.gapPct == null ? '—' : (r.gapPct > 0 ? '+' : '') + r.gapPct + '%'}</td></tr>`).join('')}</tbody></table></div>
      <div class="pr-actions"><button type="button" class="sp-btn ghost" onclick="window._crLossXls()">⬇ Excel</button></div>` : ''}`;
}
window._crLossXls = () => { const A = CR.lossAnalysis({ leads: leads(), tenders: tenders(), estimates: state.estimates || [] }); xlsx([['Type', 'Ref', 'Name', 'Date', 'Our price', 'Reason', 'Lost to', 'Their price', 'Gap %'], ...A.rows.map(r => [r.kind, r.ref || '', r.name || clientName(r.clientId), r.date, r.ours || r.value, r.reason, r.to, r.theirPrice || '', r.gapPct ?? '']), [], ['Reason', 'Count', 'Value'], ...A.byReason.map(r => [r.reason, r.count, Math.round(r.value)])], 'Losses', `Lost_deals_${today()}.xlsx`, [8, 12, 28, 11, 12, 22, 18, 12, 8]); };
