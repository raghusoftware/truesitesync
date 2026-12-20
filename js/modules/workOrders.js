/**
 * workOrders.js — Sub contractor Work Orders (Sub Contractor → Work Orders).
 *
 *   Form       header & parties, work type & scope, line items (+ Add Line), tax, schedule &
 *              milestones, payment conditions (+ Add Condition), agreement terms (+ Add Term)
 *   PDF        A4 agreement (jsPDF + autotable, same letterhead as every app PDF) with total in
 *              words, clauses, acceptance note and signature blocks; DRAFT watermark until issued
 *   Detail     per contractor: every WO with status, value, items, terms preview, log progress
 *
 * Stored in state.workOrders (synced like every other collection). Each WO line is mirrored as a
 * piece-rate line in state.workItemRates (id 'rate_<lineId>') so Daily Logs, labour bills and the
 * BOQ cost report use the agreed rates. Rules in workOrderCalc.js (pure, tested).
 */
import { state, saveAllData, keepOnly } from './state.js';
import { showToast, getCurrencySymbol, getPdfCurrency, getCompanyHeaderForPDF, mobileSavePDF, amountToWordsCur } from './utils.js';
import { openFormModal, closeFormModal, FS_INPUT, FS_LABEL } from './formHelpers.js';
import { nbCode, isNonBoq, measureQty, rateFor } from './pieceRateCalc.js?v=1.1.0';
import { WO_STATUSES, WORK_TYPES, isLoggable, lineAmount, woTotals, nextWoNo, rateIdFor, woProgress, defaultPayment, defaultTerms, termText, paymentLines, delayLine, providesLine } from './workOrderCalc.js?v=1.0.0';

const N = v => parseFloat(v) || 0;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => getCurrencySymbol() + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const qtyF = v => (Math.round(N(v) * 1000) / 1000).toLocaleString('en-IN');
const today = () => new Date().toISOString().slice(0, 10);
const pid = () => state.currentProjectId || null;
const arr = k => (state[k] || (state[k] = []));
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';
const gang = id => (state.labourContractors || []).find(g => g.id === id);
const gangName = id => gang(id)?.name || 'Sub contractor';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const UOMS = ['Nos', 'Sqm', 'Sqft', 'Cum', 'Rmt', 'Rft', 'Kg', 'MT', 'Trip', 'Hours', 'Day', 'LS'];

export const allWos = () => arr('workOrders');
export const projectWos = () => allWos().filter(w => (w.projectId || null) === pid());
export const gangWos = gangId => allWos().filter(w => w.gangId === gangId);
const woLogs = () => arr('workMeasurements');
const progressOf = wo => woProgress(wo, woLogs().filter(m => m.projectId === wo.projectId), measureQty);

function boq() {
  try { return window.__prBoqItems?.() || []; } catch { return []; }
}

// ── Form ─────────────────────────────────────────────────────────────────────
let _editId = null;
/** Open the Work Order form. gangId pre-selects a contractor; id edits an existing draft. */
window._woForm = function (gangId, id) {
  const ex = id ? allWos().find(w => w.id === id) : null;
  if (ex && ex.status !== 'draft') { showToast('Only a draft work order can be edited', 'warning'); return; }
  if (!pid() && !ex) { showToast('Open a project first', 'error'); return; }
  _editId = ex?.id || null;
  const w = ex || {
    woNo: nextWoNo(allWos()), date: today(), status: 'draft', gangId: gangId || '', workType: 'labour',
    scope: '', exclusions: '', provides: { material: 'company', water: 'company', power: 'company', tools: 'sub' },
    lines: [], taxPct: 0, taxMode: 'extra', schedule: { start: today(), end: '', milestones: [], delayPct: 0, delayCapPct: 0 },
    payment: defaultPayment(), terms: defaultTerms(), customTerms: [],
  };
  const g = gang(w.gangId) || {};
  const party = { name: g.name || '', address: g.address || '', phone: g.phone || '', gstin: g.gstin || '', pan: g.pan || '', ...(ex?.party || {}) };
  const cp = state.companyProfile || {};
  const gs = (state.labourContractors || []).filter(c => !c.projectId || c.projectId === (w.projectId || pid()));
  const pv = w.provides || {};
  const pay = { ...defaultPayment(), ...(w.payment || {}) };
  const sch = w.schedule || {};
  const inp = (id, val, extra = '') => `<input id="${id}" value="${esc(val ?? '')}" style="${FS_INPUT}" ${extra}>`;
  const lbl = (t, req) => `<label style="${FS_LABEL}">${t}${req ? ' <span style="color:#dc2626">*</span>' : ''}</label>`;
  const sec = (n, t) => `<div class="wo-sec"><span>${n}</span>${t}</div>`;
  const seg = (name, opts, cur) => `<div class="wo-seg" role="radiogroup">${Object.entries(opts).map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}" ${k === cur ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
  const prov = k => `<label class="wo-prov"><span>${k[0].toUpperCase() + k.slice(1)}</span><select id="woPv_${k}" style="${FS_INPUT}"><option value="company" ${pv[k] !== 'sub' ? 'selected' : ''}>Company</option><option value="sub" ${pv[k] === 'sub' ? 'selected' : ''}>Sub contractor</option></select></label>`;

  openFormModal(ex ? `Edit ${esc(w.woNo)} (draft)` : 'Generate Work Order', `
    <datalist id="woUoms">${UOMS.map(u => `<option value="${u}">`).join('')}</datalist>
    ${sec(1, 'Header &amp; parties')}
    <div class="wo-co"><b>${esc(cp.CompanyName || 'Your company')}</b><small>${esc([cp.Address, cp.Phone, cp.GST ? 'GSTIN ' + cp.GST : ''].filter(Boolean).join(' · ') || 'Set your company details in Settings → Company profile')}</small></div>
    <div class="wo-g3">
      <div>${lbl('WO No.')}${inp('woNo', w.woNo)}</div>
      <div>${lbl('Date')}${inp('woDate', w.date, 'type="date"')}</div>
      <div>${lbl('Project / site')}<input value="${esc(projName(w.projectId || pid()) || '—')}" style="${FS_INPUT};background:#f8fafc" readonly></div>
    </div>
    <div>${lbl('Sub contractor', 1)}<div style="display:flex;gap:8px"><select id="woGang" style="${FS_INPUT}" onchange="window._woPickGang(this.value)"><option value="">— Select sub contractor —</option>${gs.map(c => `<option value="${c.id}" ${c.id === w.gangId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><button type="button" class="prw-btn ghost" onclick="window._prQuickGang?.('woGang')">+ New</button></div></div>
    <div class="wo-g2">
      <div>${lbl('Address')}${inp('woPAddr', party.address, 'placeholder="Sub contractor address"')}</div>
      <div>${lbl('Phone')}${inp('woPPhone', party.phone, 'inputmode="tel"')}</div>
      <div>${lbl('GSTIN')}<input id="woPGst" value="${esc(party.gstin)}" placeholder="optional" style="${FS_INPUT}"></div>
      <div>${lbl('PAN')}<input id="woPPan" value="${esc(party.pan)}" placeholder="optional" style="${FS_INPUT}"></div>
    </div>

    ${sec(2, 'Work type &amp; scope')}
    ${seg('woType', WORK_TYPES, w.workType || 'labour')}
    <div>${lbl('Scope of work')}<textarea id="woScope" rows="3" style="${FS_INPUT}" placeholder="e.g. Internal and external plaster of Tower A, floors 1–5, as per drawings">${esc(w.scope)}</textarea></div>
    <div>${lbl('Exclusions')}<textarea id="woExcl" rows="2" style="${FS_INPUT}" placeholder="e.g. Scaffolding, curing water tanker">${esc(w.exclusions)}</textarea></div>
    <div>${lbl('Who provides')}<div class="wo-g4">${['material', 'water', 'power', 'tools'].map(prov).join('')}</div></div>

    ${sec(3, 'Line items')}
    <div id="woLines" class="wo-lines" oninput="window._woCalc()" onchange="window._woCalc()">${(w.lines.length ? w.lines : [null]).map(l => _lineHtml(l)).join('')}</div>
    <button type="button" class="prw-btn ghost" onclick="document.getElementById('woLines').insertAdjacentHTML('beforeend', window._woLineHtml()); window._woCalc()">+ Add Line</button>
    <div class="wo-tot">
      <div class="wo-g2">
        <div>${lbl('GST / tax %')}<input id="woTaxPct" type="number" inputmode="decimal" min="0" step="any" value="${N(w.taxPct) || ''}" placeholder="0" style="${FS_INPUT}" oninput="window._woCalc()"></div>
        <div>${lbl('Tax is')}<select id="woTaxMode" style="${FS_INPUT}" onchange="window._woCalc()"><option value="extra" ${w.taxMode !== 'inclusive' ? 'selected' : ''}>Extra (added on top)</option><option value="inclusive" ${w.taxMode === 'inclusive' ? 'selected' : ''}>Inclusive in rates</option></select></div>
      </div>
      <div id="woTotals" class="wo-sum"></div>
    </div>

    ${sec(4, 'Schedule')}
    <div class="wo-g2">
      <div>${lbl('Start date')}${inp('woStart', sch.start, 'type="date"')}</div>
      <div>${lbl('Completion date')}${inp('woEnd', sch.end, 'type="date"')}</div>
    </div>
    <div>${lbl('Milestones (optional)')}<div id="woMs">${(sch.milestones || []).map(_msHtml).join('')}</div>
      <button type="button" class="prw-btn ghost sm" onclick="document.getElementById('woMs').insertAdjacentHTML('beforeend', window._woMsHtml())">+ Add Milestone</button></div>
    <div class="wo-g2">
      <div>${lbl('Delay deduction % / week')}<input id="woDelay" type="number" inputmode="decimal" min="0" step="any" value="${N(sch.delayPct) || ''}" placeholder="0 = no delay clause" style="${FS_INPUT}"></div>
      <div>${lbl('Delay cap % of WO value')}<input id="woDelayCap" type="number" inputmode="decimal" min="0" step="any" value="${N(sch.delayCapPct) || ''}" placeholder="e.g. 5" style="${FS_INPUT}"></div>
    </div>

    ${sec(5, 'Payment conditions &amp; deductions')}
    <div>${lbl('Billing / RA cycle')}${inp('woCycle', pay.cycle)}</div>
    <div class="wo-g3">
      <div>${lbl('Payment within (days)')}<input id="woDays" type="number" min="0" value="${N(pay.days) || ''}" style="${FS_INPUT}"></div>
      <div>${lbl('Mobilisation advance %')}<input id="woAdv" type="number" min="0" step="any" value="${N(pay.advancePct) || ''}" placeholder="0" style="${FS_INPUT}"></div>
      <div>${lbl('Advance recovery % / bill')}<input id="woAdvRec" type="number" min="0" step="any" value="${N(pay.advanceRecoveryPct) || ''}" placeholder="0" style="${FS_INPUT}"></div>
      <div>${lbl('Retention % / bill')}<input id="woRet" type="number" min="0" step="any" value="${N(pay.retentionPct) || ''}" placeholder="0" style="${FS_INPUT}"></div>
      <div>${lbl('Retention cap % of WO')}<input id="woRetCap" type="number" min="0" step="any" value="${N(pay.retentionCapPct) || ''}" placeholder="no cap" style="${FS_INPUT}"></div>
    </div>
    <div>${lbl('Retention release condition')}${inp('woRetRel', pay.retentionRelease)}</div>
    <div>${lbl('TDS / withholding note')}${inp('woTds', pay.tdsNote)}</div>
    <div>${lbl('Other payment conditions')}<div id="woPc">${(pay.custom || []).map(t => _condHtml('wo-pc', t)).join('')}</div>
      <button type="button" class="prw-btn ghost sm" onclick="document.getElementById('woPc').insertAdjacentHTML('beforeend', window._woCondHtml('wo-pc'))">+ Add Condition</button></div>

    ${sec(6, 'Agreement terms')}
    <div id="woTerms" class="wo-terms">${(w.terms || defaultTerms()).map(_termHtml).join('')}</div>
    <div>${lbl('Custom terms')}<div id="woTc">${(w.customTerms || []).map(t => _condHtml('wo-tc', t)).join('')}</div>
      <button type="button" class="prw-btn ghost sm" onclick="document.getElementById('woTc').insertAdjacentHTML('beforeend', window._woCondHtml('wo-tc'))">+ Add Term</button></div>

    ${sec(7, 'Status')}
    <div class="wo-seg">${['draft', 'issued', 'agreed'].map(k => `<label><input type="radio" name="woStatus" value="${k}" ${k === (w.status || 'draft') ? 'checked' : ''}><span>${WO_STATUSES[k]}</span></label>`).join('')}</div>
    <p class="prw-hint" style="margin:0">Draft can still be edited. Issued / Agreed locks the rates; the PDF then prints without the DRAFT mark.</p>`,
    { grid: 1, width: 760, onSave: 'window._woSave()', saveLabel: ex ? 'Save changes' : 'Generate work order' });
  window._woCalc();
};

function _lineHtml(l) {
  l = l || {};
  const items = boq();
  const code = l.code && !isNonBoq(l.code) ? l.code : '';
  return `<div class="wo-line" data-id="${esc(l.id || uid())}">
    <select class="wl-src" style="${FS_INPUT}" onchange="window._woSrc(this)"><option value="">Custom item (non-BOQ)</option>${items.map(b => `<option value="${esc(b.code)}" data-desc="${esc(b.description)}" data-uom="${esc(b.uom)}" data-qty="${N(b.qty)}" ${b.code === code ? 'selected' : ''}>BOQ ${esc(b.code)} — ${esc(String(b.description).slice(0, 60))}</option>`).join('')}</select>
    <input class="wl-desc" value="${esc(l.description || '')}" placeholder="Description of work" style="${FS_INPUT}">
    <div class="wo-line-nums">
      <label>Unit<input class="wl-uom" list="woUoms" value="${esc(l.unit || '')}" placeholder="Sqft" style="${FS_INPUT}"></label>
      <label>Qty<input class="wl-qty" type="number" inputmode="decimal" min="0" step="any" value="${l.qty ?? ''}" style="${FS_INPUT}"></label>
      <label>Rate<input class="wl-rate" type="number" inputmode="decimal" min="0" step="any" value="${l.rate ?? ''}" style="${FS_INPUT}"></label>
      <label>Amount<output class="wl-amt">${money(lineAmount(l))}</output></label>
      <button type="button" class="prw-icon" aria-label="Remove line" onclick="this.closest('.wo-line').remove(); window._woCalc()">✕</button>
    </div></div>`;
}
window._woLineHtml = () => _lineHtml();
function _msHtml(m) {
  m = m || {};
  return `<div class="wo-ms"><input class="ms-t" value="${esc(m.title || '')}" placeholder="e.g. Floors 1–2 complete" style="${FS_INPUT}"><input class="ms-d" type="date" value="${esc(m.date || '')}" style="${FS_INPUT}"><button type="button" class="prw-icon" aria-label="Remove" onclick="this.parentElement.remove()">✕</button></div>`;
}
window._woMsHtml = () => _msHtml();
function _condHtml(cls, text) {
  return `<div class="wo-cond ${cls}"><input value="${esc(text || '')}" placeholder="Type the condition" style="${FS_INPUT}"><button type="button" class="prw-icon" aria-label="Remove" onclick="this.parentElement.remove()">✕</button></div>`;
}
window._woCondHtml = cls => _condHtml(cls);
function _termHtml(t) {
  const param = t.key === 'dlp' ? `<label>Months<input class="tm-p" data-p="months" type="number" min="0" value="${N(t.months) || 12}" style="${FS_INPUT}"></label>`
    : t.key === 'termination' ? `<label>Notice days<input class="tm-p" data-p="days" type="number" min="0" value="${N(t.days) || 7}" style="${FS_INPUT}"></label>`
    : t.key === 'jurisdiction' ? `<label>City<input class="tm-p" data-p="city" value="${esc(t.city || '')}" placeholder="e.g. Pune" style="${FS_INPUT}"></label>` : '';
  return `<div class="wo-term" data-key="${esc(t.key)}"><label class="wo-chk"><input type="checkbox" class="tm-on" ${t.on !== false ? 'checked' : ''}></label>
    <div><textarea class="tm-text" rows="2" style="${FS_INPUT}">${esc(t.text)}</textarea>${param ? `<div class="wo-term-p">${param}</div>` : ''}</div></div>`;
}

window._woSrc = function (sel) {
  const o = sel.selectedOptions[0], line = sel.closest('.wo-line');
  if (!o?.value) return;
  const set = (c, v) => { const i = line.querySelector(c); if (i && !i.value) i.value = v; };
  line.querySelector('.wl-desc').value = o.dataset.desc || '';
  line.querySelector('.wl-uom').value = o.dataset.uom || '';
  set('.wl-qty', o.dataset.qty && N(o.dataset.qty) ? o.dataset.qty : '');
  window._woCalc();
};
window._woPickGang = function (id) {
  const g = gang(id) || {};
  const map = { woPAddr: g.address, woPPhone: g.phone, woPGst: g.gstin, woPPan: g.pan };
  Object.entries(map).forEach(([k, v]) => { const el = document.getElementById(k); if (el) el.value = v || ''; });
};
function _readLines() {
  return [...document.querySelectorAll('#woLines .wo-line')].map(l => {
    const src = l.querySelector('.wl-src').value, description = l.querySelector('.wl-desc').value.trim();
    return { id: l.dataset.id, src, description, unit: l.querySelector('.wl-uom').value.trim(), qty: N(l.querySelector('.wl-qty').value), rate: N(l.querySelector('.wl-rate').value) };
  });
}
window._woCalc = function () {
  const lines = _readLines();
  document.querySelectorAll('#woLines .wo-line').forEach((el, i) => { const o = el.querySelector('.wl-amt'); if (o) o.textContent = money(lineAmount(lines[i])); });
  const t = woTotals(lines, document.getElementById('woTaxPct')?.value, document.getElementById('woTaxMode')?.value);
  const box = document.getElementById('woTotals'); if (!box) return;
  const pct = N(document.getElementById('woTaxPct')?.value);
  box.innerHTML = `<div><span>Subtotal</span><b>${money(t.subtotal)}</b></div>
    <div><span>Tax ${pct ? pct + '%' : ''}${document.getElementById('woTaxMode')?.value === 'inclusive' ? ' (included)' : ''}</span><b>${money(t.tax)}</b></div>
    <div class="big"><span>Grand total</span><b>${money(t.total)}</b></div>`;
};

window._woSave = function () {
  const v = id => (document.getElementById(id)?.value || '').trim();
  const gangId = v('woGang');
  if (!gangId) { showToast('Pick the sub contractor', 'error'); return; }
  const raw = _readLines().filter(l => l.description || l.src || l.qty || l.rate);
  if (!raw.length) { showToast('Add at least one line item', 'error'); return; }
  const bad = raw.find(l => !l.description || !(l.rate > 0));
  if (bad) { showToast('Every line needs a description and a rate', 'error'); return; }
  const woNo = v('woNo') || nextWoNo(allWos());
  if (allWos().some(w => w.woNo === woNo && w.id !== _editId)) { showToast(`${woNo} is already used — change the WO No.`, 'error'); return; }
  const lines = raw.map(l => ({ id: l.id, code: l.src || nbCode(l.description), description: l.description, unit: l.unit || 'Nos', qty: l.qty, rate: l.rate, amount: lineAmount(l) }));
  const taxPct = N(v('woTaxPct')), taxMode = v('woTaxMode') || 'extra';
  const radio = n => document.querySelector(`input[name="${n}"]:checked`)?.value;
  const party = { name: gangName(gangId), address: v('woPAddr'), phone: v('woPPhone'), gstin: v('woPGst').toUpperCase(), pan: v('woPPan').toUpperCase() };
  const terms = [...document.querySelectorAll('#woTerms .wo-term')].map(el => {
    const t = { key: el.dataset.key, on: el.querySelector('.tm-on').checked, text: el.querySelector('.tm-text').value.trim() };
    el.querySelectorAll('.tm-p').forEach(p => { t[p.dataset.p] = p.type === 'number' ? N(p.value) : p.value.trim(); });
    return t;
  });
  const list = sel => [...document.querySelectorAll(sel + ' input')].map(i => i.value.trim()).filter(Boolean);
  const data = {
    woNo, date: v('woDate') || today(), status: radio('woStatus') || 'draft', gangId, workType: radio('woType') || 'labour',
    scope: v('woScope'), exclusions: v('woExcl'),
    provides: Object.fromEntries(['material', 'water', 'power', 'tools'].map(k => [k, v('woPv_' + k) || 'company'])),
    party, lines, taxPct, taxMode, ...woTotals(lines, taxPct, taxMode),
    schedule: { start: v('woStart'), end: v('woEnd'), milestones: [...document.querySelectorAll('#woMs .wo-ms')].map(m => ({ title: m.querySelector('.ms-t').value.trim(), date: m.querySelector('.ms-d').value })).filter(m => m.title), delayPct: N(v('woDelay')), delayCapPct: N(v('woDelayCap')) },
    payment: { cycle: v('woCycle'), days: N(v('woDays')), advancePct: N(v('woAdv')), advanceRecoveryPct: N(v('woAdvRec')), retentionPct: N(v('woRet')), retentionCapPct: N(v('woRetCap')), retentionRelease: v('woRetRel'), tdsNote: v('woTds'), custom: list('#woPc') },
    terms, customTerms: list('#woTc'), updatedAt: new Date().toISOString(),
  };
  let wo = _editId && allWos().find(w => w.id === _editId);
  if (wo) Object.assign(wo, data);
  else { wo = window.stampCreate({ id: 'wo_' + uid(), projectId: pid(), ...data }); allWos().push(wo); }
  if (wo.status !== 'draft' && !wo.issuedAt) wo.issuedAt = today();
  // Fill blanks on the contractor record, so the next WO starts with them.
  const g = gang(gangId);
  if (g) ['address', 'phone', 'gstin', 'pan'].forEach(k => { if (party[k] && !g[k]) g[k] = party[k]; });
  syncRates(wo);
  saveAllData(); closeFormModal();
  showToast(`${wo.woNo} saved as ${WO_STATUSES[wo.status]} — ${money(wo.total)}`, 'success');
  window.__prRerender?.();
  if (document.getElementById('contractorsList')) window.renderContractorsList?.();
};

/**
 * Mirror a WO's lines into state.workItemRates so logs and bills price off them.
 * Lines removed from the WO: their rate goes if nothing was logged, else it is closed.
 */
export function syncRates(wo) {
  const rates = arr('workItemRates');
  const live = isLoggable(wo);
  const ids = new Set();
  (wo.lines || []).forEach(l => {
    const id = rateIdFor(l.id); ids.add(id);
    let r = rates.find(x => x.id === id);
    if (live) {
      // One active line per contractor + item: an older rate for the same item closes.
      rates.filter(x => x.id !== id && x.gangId === wo.gangId && x.projectId === wo.projectId && x.status !== 'closed' && rateFor([x], wo.gangId, l.code)).forEach(x => { x.status = 'closed'; x.closedAt = today(); });
    }
    if (!r) { r = window.stampCreate({ id }); rates.push(r); }
    Object.assign(r, { woId: wo.id, woLineId: l.id, woNo: wo.woNo, gangId: wo.gangId, boqCode: l.code, itemCode: l.code, workCategory: l.description, uom: l.unit, rate: N(l.rate), scopeQty: N(l.qty) || null, status: live ? 'active' : 'closed', date: wo.date, projectId: wo.projectId, ...(isNonBoq(l.code) ? { isNonBoq: true } : {}) });
  });
  const used = new Set(woLogs().map(m => m.rateId));
  rates.filter(r => r.woId === wo.id && !ids.has(r.id)).forEach(r => { r.status = 'closed'; });
  keepOnly('workItemRates', r => !(r.woId === wo.id && !ids.has(r.id) && !used.has(r.id)));
}

// ── Detail / actions ─────────────────────────────────────────────────────────
const chip = s => `<span class="wo-st ${esc(s || 'draft')}">${WO_STATUSES[s || 'draft'] || s}</span>`;
export function itemsSummary(wo) {
  const ls = wo.lines || [];
  return ls.slice(0, 3).map(l => l.description).join(', ') + (ls.length > 3 ? ` +${ls.length - 3} more` : '');
}
/** One WO card (contractor detail + Work Orders tab). */
export function woCardHtml(wo, opts = {}) {
  const p = progressOf(wo);
  const pay = paymentLines(wo.payment).slice(0, 2).join(' ');
  return `<article class="wo-card" onclick="window._woView('${wo.id}')">
    <header><div><b>${esc(wo.woNo)}</b> ${chip(wo.status)}<small>${esc(wo.date)}${opts.showGang ? ' · ' + esc(gangName(wo.gangId)) : ''}${opts.showProject && projName(wo.projectId) ? ' · ' + esc(projName(wo.projectId)) : ''} · ${esc(WORK_TYPES[wo.workType] || '')}</small></div>
      <div class="wo-val"><b>${money(wo.total)}</b><small>${(wo.lines || []).length} item${(wo.lines || []).length === 1 ? '' : 's'}</small></div></header>
    <p class="wo-items">${esc(itemsSummary(wo))}</p>
    ${pay ? `<p class="wo-terms-pv">${esc(pay)}</p>` : ''}
    <div class="wo-prog"><div><i style="width:${p.pct}%"></i></div><span>${p.pct}% done · ${money(p.doneValue)} logged</span></div>
    <footer onclick="event.stopPropagation()">
      <button type="button" class="prw-btn sm ghost" onclick="window._woView('${wo.id}')">View details</button>
      ${wo.status === 'draft' ? `<button type="button" class="prw-btn sm ghost" onclick="window._woForm(null,'${wo.id}')">Edit draft</button>` : ''}
      <button type="button" class="prw-btn sm" onclick="window._woPdf('${wo.id}')">⬇ Agreement PDF</button>
    </footer></article>`;
}

window._woView = function (id) {
  const wo = allWos().find(w => w.id === id); if (!wo) return;
  const p = progressOf(wo), byLine = Object.fromEntries(p.lines.map(l => [l.id, l]));
  const hasLogs = woLogs().some(m => (wo.lines || []).some(l => m.woLineId === l.id || m.rateId === rateIdFor(l.id)));
  const act = (s, label, cls = 'ghost') => `<button type="button" class="prw-btn sm ${cls}" onclick="window._woStatus('${wo.id}','${s}')">${label}</button>`;
  const terms = [...(wo.terms || []).filter(t => t.on).map(termText), ...(wo.customTerms || [])];
  openFormModal(`${esc(wo.woNo)} · ${esc(gangName(wo.gangId))}`, `
    <div class="wo-head">${chip(wo.status)}<span>${esc(wo.date)} · ${esc(projName(wo.projectId) || '—')} · ${esc(WORK_TYPES[wo.workType] || '')}</span><b>${money(wo.total)}</b></div>
    ${wo.scope ? `<div><div class="wo-sec sm">Scope</div><p class="wo-p">${esc(wo.scope)}</p></div>` : ''}
    ${wo.exclusions ? `<div><div class="wo-sec sm">Exclusions</div><p class="wo-p">${esc(wo.exclusions)}</p></div>` : ''}
    <p class="wo-p muted">${esc(providesLine(wo.provides))}</p>
    <div><div class="wo-sec sm">Items &amp; progress</div>${(wo.lines || []).map(l => { const g = byLine[l.id] || {}; return `<div class="prw-row">
      <div class="prw-main">${isNonBoq(l.code) ? '<span class="prw-chip">Custom</span>' : `<b>${esc(l.code)}</b>`} ${esc(l.description)}<small>${qtyF(l.qty)} ${esc(l.unit)} × ${money(l.rate)} = ${money(l.amount)}</small></div>
      <div class="prw-num"><b>${qtyF(g.done)} ${esc(l.unit)}</b><small>${N(l.qty) ? g.pct + '%' : ''} ${money(g.value)}</small></div></div>`; }).join('')}
      <div class="wo-sum"><div><span>Subtotal</span><b>${money(wo.subtotal)}</b></div><div><span>Tax ${N(wo.taxPct)}%${wo.taxMode === 'inclusive' ? ' (included)' : ''}</span><b>${money(wo.tax)}</b></div><div class="big"><span>Grand total</span><b>${money(wo.total)}</b></div></div></div>
    <div><div class="wo-sec sm">Payment conditions</div><ul class="wo-ul">${paymentLines(wo.payment).map(s => `<li>${esc(s)}</li>`).join('') || '<li>—</li>'}</ul></div>
    <div><div class="wo-sec sm">Agreement terms</div><ul class="wo-ul">${[delayLine(wo.schedule), ...terms].filter(Boolean).map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
    <div class="wo-acts">
      <button type="button" class="prw-btn sm" onclick="window._woPdf('${wo.id}')">⬇ Agreement PDF</button>
      ${wo.status === 'draft' ? `<button type="button" class="prw-btn sm ghost" onclick="window._woForm(null,'${wo.id}')">Edit draft</button>${act('issued', 'Mark issued')}` : ''}
      ${['draft', 'issued'].includes(wo.status) ? act('agreed', 'Mark agreed (signed)') : ''}
      ${['issued', 'agreed'].includes(wo.status) ? act('closed', 'Close (work done)') : ''}
      ${['closed', 'cancelled'].includes(wo.status) ? act('issued', 'Reopen') : ''}
      ${wo.status !== 'cancelled' && wo.status !== 'closed' ? act('cancelled', 'Cancel', 'ghost danger') : ''}
      ${wo.status === 'draft' && !hasLogs ? `<button type="button" class="prw-btn sm ghost danger" onclick="window._woDelete('${wo.id}')">Delete draft</button>` : ''}
    </div>`, { grid: 1, width: 720 });
};
window._woStatus = function (id, s) {
  const wo = allWos().find(w => w.id === id); if (!wo) return;
  if (s === 'cancelled' && !confirm(`Cancel ${wo.woNo}? No new work can be logged against it.`)) return;
  wo.status = s; wo.updatedAt = new Date().toISOString();
  if (s === 'issued' && !wo.issuedAt) wo.issuedAt = today();
  if (s === 'agreed') wo.agreedAt = today();
  syncRates(wo); saveAllData();
  showToast(`${wo.woNo} → ${WO_STATUSES[s]}`, 'success');
  window._woView(id); window.__prRerender?.();
};
window._woDelete = function (id) {
  const wo = allWos().find(w => w.id === id); if (!wo || wo.status !== 'draft') return;
  if (!confirm(`Delete draft ${wo.woNo}?`)) return;
  keepOnly('workOrders', w => w.id !== id);
  keepOnly('workItemRates', r => r.woId !== id);
  saveAllData(); closeFormModal(); window.__prRerender?.();
};

/** Contractor profile: every WO issued to them (all projects). */
window._woContractor = function (gangId) {
  const g = gang(gangId); if (!g) return;
  const list = gangWos(gangId).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const total = list.filter(w => w.status !== 'cancelled').reduce((s, w) => s + N(w.total), 0);
  openFormModal(esc(g.name), `
    <div class="wo-head"><span>${esc([g.phone && '📞 ' + g.phone, g.address, g.gstin && 'GSTIN ' + g.gstin, g.pan && 'PAN ' + g.pan].filter(Boolean).join(' · ') || 'No contact details yet — they are filled from the work order form.')}</span></div>
    <button type="button" class="pst-gen" onclick="window.closeFormModal();window.openPartyStatement?.('Contractor','${g.id}')"><span aria-hidden="true">📄</span><b>Generate Statement</b><small>Work done, payments, advances · PDF / Excel</small><i aria-hidden="true">›</i></button>
    <div class="wo-sec sm" style="display:flex;justify-content:space-between;align-items:center">Work Orders (${list.length}) · ${money(total)}<button type="button" class="prw-btn sm" onclick="window._woForm('${g.id}')">+ Generate Work Order</button></div>
    ${list.map(w => woCardHtml(w, { showProject: true })).join('') || `<div class="prw-empty"><b>No work orders yet</b><span>Generate one to fix the items, rates and terms — daily work for ${esc(g.name)} can only be logged against it.</span></div>`}`,
    { grid: 1, width: 720 });
};

// ── Agreement PDF ────────────────────────────────────────────────────────────
window._woPdf = function (id) {
  try {
    if (!window.jspdf?.jsPDF) return showToast('PDF library not loaded — refresh', 'error');
    const wo = allWos().find(w => w.id === id); if (!wo) return;
    const cp = state.companyProfile || {}, party = wo.party || {};
    const cur = getPdfCurrency(), m = v => cur + (Math.round(N(v) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
    const doc = new window.jspdf.jsPDF('p', 'mm', 'a4');
    const pw = doc.internal.pageSize.getWidth(), ph = doc.internal.pageSize.getHeight(), ml = 14, cw = pw - ml * 2;
    let y = getCompanyHeaderForPDF(doc);
    const room = h => { if (y + h > ph - 16) { doc.addPage(); y = 16; } };
    const title = t => { room(12); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(23, 37, 84); doc.text(t.toUpperCase(), ml, y); doc.setDrawColor(203, 213, 225); doc.line(ml, y + 1.5, pw - ml, y + 1.5); y += 6; doc.setTextColor(0); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); };
    const para = (t, indent = 0) => { const ls = doc.splitTextToSize(String(t), cw - indent); room(ls.length * 4.2 + 1); doc.text(ls, ml + indent, y); y += ls.length * 4.2 + 1; };
    const numbered = list => list.forEach((t, i) => { const ls = doc.splitTextToSize(String(t), cw - 7); room(ls.length * 4.2 + 1.5); doc.text(`${i + 1}.`, ml, y); doc.text(ls, ml + 7, y); y += ls.length * 4.2 + 1.5; });

    doc.setFillColor(23, 37, 84); doc.rect(ml, y, cw, 9, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text('WORK ORDER CUM AGREEMENT', pw / 2, y + 6, { align: 'center' });
    y += 14; doc.setTextColor(0); doc.setFontSize(9);
    [[`WO No: ${wo.woNo}`, `Date: ${wo.date}`], [`Project / site: ${projName(wo.projectId) || '—'}`, `Work type: ${WORK_TYPES[wo.workType] || ''}`], [`Status: ${WO_STATUSES[wo.status] || wo.status}`, wo.schedule?.start || wo.schedule?.end ? `Period: ${wo.schedule.start || '—'} to ${wo.schedule.end || '—'}` : '']]
      .forEach(([l, r]) => { doc.text(l, ml, y); if (r) doc.text(r, pw - ml, y, { align: 'right' }); y += 5; });
    y += 3;
    title('Parties');
    const half = (cw - 6) / 2, top = y;
    const block = (x, head, rows) => { let yy = top; doc.setFont('helvetica', 'bold'); doc.text(head, x, yy); yy += 4.5; doc.setFont('helvetica', 'normal'); rows.filter(Boolean).forEach(r => { const ls = doc.splitTextToSize(r, half); doc.text(ls, x, yy); yy += ls.length * 4.2; }); return yy; };
    const y1 = block(ml, 'Company (Contractor)', [cp.CompanyName, cp.Address, cp.Phone && 'Phone: ' + cp.Phone, cp.GST && 'GSTIN: ' + cp.GST]);
    const y2 = block(ml + half + 6, 'Sub contractor', [party.name || gangName(wo.gangId), party.address, party.phone && 'Phone: ' + party.phone, party.gstin && 'GSTIN: ' + party.gstin, party.pan && 'PAN: ' + party.pan]);
    y = Math.max(y1, y2) + 3;

    title('Scope of work');
    if (wo.scope) para(wo.scope);
    if (wo.exclusions) { doc.setFont('helvetica', 'bold'); para('Exclusions:'); doc.setFont('helvetica', 'normal'); para(wo.exclusions); }
    para('Supplied by: ' + providesLine(wo.provides));

    title('Rates & quantities');
    doc.autoTable({
      startY: y, theme: 'grid', margin: { left: ml, right: ml },
      head: [['#', 'Description', 'Unit', 'Qty', 'Rate', 'Amount']],
      body: (wo.lines || []).map((l, i) => [i + 1, (isNonBoq(l.code) ? '' : `[${l.code}] `) + l.description, l.unit, qtyF(l.qty), m(l.rate), m(l.amount)]),
      foot: [['', 'Subtotal', '', '', '', m(wo.subtotal)], ['', `GST / tax ${N(wo.taxPct)}%${wo.taxMode === 'inclusive' ? ' (included in rates)' : ''}`, '', '', '', m(wo.tax)], ['', 'Grand total', '', '', '', m(wo.total)]],
      styles: { fontSize: 8.5, cellPadding: 2, lineColor: [203, 213, 225], lineWidth: 0.1 },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42] }, footStyles: { fillColor: [255, 243, 234], textColor: [15, 23, 42] },
      columnStyles: { 0: { cellWidth: 8 }, 2: { cellWidth: 16 }, 3: { halign: 'right', cellWidth: 18 }, 4: { halign: 'right', cellWidth: 26 }, 5: { halign: 'right', cellWidth: 30 } },
    });
    y = doc.lastAutoTable.finalY + 5;
    doc.setFont('helvetica', 'bold'); para(`Total in words: ${amountToWordsCur(Math.round(N(wo.total)))}`); doc.setFont('helvetica', 'normal');

    const sch = wo.schedule || {};
    if (sch.start || sch.end || (sch.milestones || []).length || N(sch.delayPct)) {
      title('Schedule');
      if (sch.start || sch.end) para(`Start: ${sch.start || '—'}    Completion: ${sch.end || '—'}`);
      (sch.milestones || []).forEach(ms => para(`• ${ms.title}${ms.date ? ' — by ' + ms.date : ''}`, 2));
      if (delayLine(sch)) para(delayLine(sch));
    }
    title('Payment conditions & deductions');
    numbered(paymentLines(wo.payment));
    title('Terms & conditions');
    numbered([...(wo.terms || []).filter(t => t.on).map(termText), ...(wo.customTerms || [])]);

    title('Acceptance');
    para(`The sub contractor has read and accepts this work order, the rates and all the conditions above, and agrees to complete the work as per the schedule. This document, signed by both parties, is the agreement between them for ${wo.woNo}.`);
    room(32); y += 16;
    doc.line(ml, y, ml + 70, y); doc.line(pw - ml - 70, y, pw - ml, y);
    doc.setFontSize(8.5);
    doc.text(`For ${cp.CompanyName || 'the Company'}`, ml, y + 4); doc.text('Authorised signatory', ml, y + 8); doc.text('Date: ____________', ml, y + 12);
    doc.text(`Sub contractor: ${party.name || gangName(wo.gangId)}`, pw - ml - 70, y + 4); doc.text('Signature & seal', pw - ml - 70, y + 8); doc.text('Date: ____________', pw - ml - 70, y + 12);

    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      if (wo.status === 'draft') {
        doc.saveGraphicsState?.(); try { doc.setGState(new doc.GState({ opacity: 0.12 })); } catch {}
        doc.setFont('helvetica', 'bold'); doc.setFontSize(80); doc.setTextColor(220, 38, 38);
        doc.text('DRAFT', pw / 2, ph / 2, { align: 'center', angle: 35 });
        doc.restoreGraphicsState?.();
      }
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120);
      doc.text(`${wo.woNo} · page ${i} of ${pages}`, pw - ml, ph - 8, { align: 'right' });
      doc.text('Initials: Company ______   Sub contractor ______', ml, ph - 8);
      doc.setTextColor(0);
    }
    mobileSavePDF(doc, `${wo.woNo}-${(party.name || gangName(wo.gangId)).replace(/[\\/]/g, '-')}${wo.status === 'draft' ? '-DRAFT' : ''}.pdf`);
  } catch (e) { console.error('Work order PDF failed:', e); showToast('PDF error: ' + (e.message || e), 'error'); }
};
