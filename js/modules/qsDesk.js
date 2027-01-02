/**
 * qsDesk.js — 🦺 Quality & Safety (per project) and the company Compliance register.
 *
 *   Tests       lab and site tests: slump, cube, cement, steel (with mill certificate no.), aggregate,
 *               sand, bricks, soil, water. Parameters with limits → Pass / Fail automatically; lab due
 *               dates with Overdue; link to the goods receipt and batch it came from. Slump register.
 *   CAPA        corrective & preventive actions from NCRs, incidents, failed tests, audit findings
 *               and rejected inspections: root cause, correction, corrective, preventive, owner,
 *               due date, verification by someone else, effectiveness.
 *   Permits     permit to work (hot work, height, confined space, excavation, electrical, lifting):
 *               precautions to tick, gas test, issuer / receiver, time window (max 12 h), extend,
 *               close out; clash warning for two permits at one location; active board.
 *   Toolbox     toolbox talks: topic, who conducted, attendees from today's attendance, photo,
 *               attendance sheet PDF with signature column.
 *   PPE         daily PPE inspection worker by worker; missing items need an action; the PPE
 *               Compliance report reads these rows.
 *   JSA         job safety analysis / risk assessment: steps, hazards, likelihood × severity,
 *               controls, residual risk; approval blocked while any residual risk is High; PDF.
 *   Audits      weighted safety audit (7 sections), score and grade, failed items → CAPA; PDF.
 *   Compliance  company-wide expiry register (licences, policies, fitness, calibration, operator
 *               licences…) with reminders and renewal history.
 *
 * Data (synced): labTests, capas, permits, toolboxTalks, ppeInspections, jsas, safetyAudits,
 * complianceItems; PPE rows are also written to ppeChecks for the existing report.
 * Rules: qsCalc.js (tested).
 */
import { state, saveAllData } from './state.js';
import { showToast, getCompanyHeaderForPDF, mobileSavePDF, mobileSaveXLSX } from './utils.js';
import { openFormModal, closeFormModal } from './formHelpers.js';
import { getCurrentUser } from './rbac.js';
import { takeSitePhoto } from './sitePhoto.js?v=1.0.0';
import * as Q from './qsCalc.js?v=1.0.0';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowLocal = () => { const d = new Date(); return `${today()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const nice = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';
const niceT = iso => iso ? `${nice(iso)} ${String(iso).slice(11, 16)}` : '—';
const N = x => { const n = parseFloat(x); return Number.isFinite(n) ? n : 0; };
const arr = k => (state[k] || (state[k] = []));
const pid = () => state.currentProjectId || '';
const proj = () => (state.projects || []).find(p => p.id === pid()) || {};
const projName = id => (state.projects || []).find(p => p.id === id)?.name || '';
const who = () => { try { const u = getCurrentUser(); return u?.name || u?.username || u?.email || 'User'; } catch { return 'User'; } };
const v = id => document.getElementById(id)?.value?.trim() ?? '';
const save = () => { saveAllData(); setTimeout(() => window.renderQsDesk?.(), 0); };
const touch = r => { r.updatedAt = new Date().toISOString(); return r; };
const modal = (title, html, label, fn, width = 560) => { window._qsOk = fn; openFormModal(title, html, { grid: 1, width, saveLabel: label, onSave: fn ? 'window._qsOk()' : '' }); };
const opts = (list, sel) => list.map(x => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
const mine = k => arr(k).filter(x => !x.deleted && x.projectId === pid());
const users = () => { const u = (state.rbacUsers || []).filter(x => x.active !== false).map(x => x.name || x.email).filter(Boolean); return u.length ? u : [who()]; };
const pdfDoc = (o = 'portrait') => { const { jsPDF } = window.jspdf; return new jsPDF({ orientation: o, unit: 'mm', format: 'a4' }); };
const HEAD = { fillColor: [226, 232, 240], textColor: 20 };
const signRow = (doc, y, labels) => { const w = 182 / labels.length; labels.forEach((l, i) => { const x = 14 + i * w; doc.line(x, y, x + w - 8, y); doc.setFontSize(8.5); doc.text(l, x, y + 4); }); };
const RES = { Pass: 'ok', Fail: 'bad', Pending: '', Overdue: 'warn' };

let _tab = 'tests', _open = '';

/* ── Reminders: compliance expiry (company), lab overdue, CAPA overdue, permits expired ── */
function checkReminders() {
  let changed = false; const d = today();
  Q.complianceList(arr('complianceItems'), d).forEach(({ c, state: st, days }) => {
    if (st !== 'expired' && st !== 'soon') return;
    const key = `${c.expiry}|${st}`; if (c.notifiedKey === key) return;
    c.notifiedKey = key; changed = true;
    try { window.notifyOwners?.({ type: 'alert', title: `${c.name || c.kind} ${st === 'expired' ? 'has expired' : `expires in ${days} days`}`, body: `${c.kind}${c.ref ? ' · ' + c.ref : ''} · ${nice(c.expiry)}`, data: { view: 'complianceView' } }); } catch {}
  });
  if (changed) saveAllData();
}
setTimeout(() => { try { checkReminders(); } catch {} }, 11000);

export function renderQsDesk() {
  const root = document.getElementById('qsRoot'); if (!root) return;
  if (_tab === 'comp') { _tab = 'tests'; }
  const d = today(), nowIso = nowLocal();
  const overdueTests = mine('labTests').filter(t => Q.testResult(t, d) === 'Overdue').length;
  const openCapa = mine('capas').filter(c => !['Closed'].includes(c.status)).length;
  const livePermits = mine('permits').filter(p => ['active', 'expired'].includes(Q.permitState(p, nowIso))).length;
  const tab = (k, l) => `<button type="button" class="sp-tab${_tab === k ? ' on' : ''}" role="tab" aria-selected="${_tab === k}" onclick="window._qsTab('${k}')">${l}</button>`;
  root.innerHTML = `<div class="sp qs">
    <header class="sp-head"><div><h2>Quality &amp; Safety</h2><small>${esc(proj().name || '')}</small></div><button type="button" class="sp-btn ghost sm" onclick="window.switchView('executionView'); window._eodMode?.('qs')">Cube / NCR / incidents ›</button></header>
    <div class="sp-tabs cc-tabs" role="tablist">${tab('tests', 'Tests' + (overdueTests ? ` (${overdueTests})` : ''))}${tab('capa', 'CAPA' + (openCapa ? ` (${openCapa})` : ''))}${tab('permits', 'Permits' + (livePermits ? ` (${livePermits})` : ''))}${tab('tbt', 'Toolbox')}${tab('ppe', 'PPE')}${tab('jsa', 'JSA')}${tab('audit', 'Audits')}</div>
    <div>${({ tests: testsTab, capa: capaTab, permits: permitsTab, tbt: tbtTab, ppe: ppeTab, jsa: jsaTab, audit: auditTab }[_tab] || testsTab)()}</div>
    <p class="sp-note">Licences, policies and certificates with expiry dates: <button type="button" class="prw-link" onclick="window.switchView('complianceView')">Compliance register ›</button></p></div>`;
}
window.renderQsDesk = renderQsDesk;
window._qsTab = k => { _tab = k; _open = ''; renderQsDesk(); };
window._qsBack = () => { if (_open) { _open = ''; renderQsDesk(); return true; } return false; };
window._qsOpen = (tab, id) => { _tab = tab; _open = id; renderQsDesk(); window.scrollTo?.(0, 0); };

/* ── Tests ────────────────────────────────────────────────────────────────── */
function testsTab() {
  if (_open) return testDetail(mine('labTests').find(t => t.id === _open));
  const d = today(), L = mine('labTests').sort((a, b) => String(b.sampleDate).localeCompare(String(a.sampleDate)));
  const S = Q.slumpStats(L), cnt = r => L.filter(t => Q.testResult(t, d) === r).length;
  return `<div class="cc-kpis"><div class="cc-kpi ok"><small>Passed</small><b>${cnt('Pass')}</b></div><div class="cc-kpi${cnt('Fail') ? ' bad' : ''}"><small>Failed</small><b>${cnt('Fail')}</b></div>
      <div class="cc-kpi"><small>Awaiting lab</small><b>${cnt('Pending') + cnt('Overdue')}</b><span>${cnt('Overdue')} overdue</span></div>
      <div class="cc-kpi"><small>Slump checks</small><b>${S.count}</b><span>${S.avg != null ? `avg ${S.avg} mm · ${S.fail} out of range` : ''}</span></div></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsTest()">+ Test</button><button type="button" class="sp-btn ghost" onclick="window._qsTest('', 'Concrete slump')">+ Slump</button><button type="button" class="sp-btn ghost" onclick="window._qsTestsXls()">⬇ Register</button></div>
    ${L.length ? L.map(t => { const r = Q.testResult(t, d); return `<button type="button" class="sp-card md-m" onclick="window._qsOpen('tests','${t.id}')"><div class="sp-card-t"><b>${esc(t.testNo)} · ${esc(t.kind)}</b><span class="sp-badge ${RES[r]}">${r}</span></div>
      <small>${esc(t.material || '')}${t.supplier ? ' · ' + esc(t.supplier) : ''}${t.batch ? ' · batch ' + esc(t.batch) : ''} · sampled ${nice(t.sampleDate)}${t.lab ? ' · ' + esc(t.lab) : ''}</small>
      <small>${(t.params || []).filter(p => p.value !== '' && p.value != null).map(p => `${esc(p.name)} ${esc(p.value)}${esc(p.unit || '')}${Q.paramPass(p) === false ? ' ✕' : ''}`).join(' · ') || (r === 'Overdue' ? `Result was due ${nice(t.dueOn)}` : t.dueOn ? `Result due ${nice(t.dueOn)}` : '')}</small></button>`; }).join('')
    : `<div class="sp-empty"><b>No tests yet</b><p>Record every material test and site test (slump at each pour), with limits, so a failure is caught and acted on.</p></div>`}`;
}
const paramRow = (p, i) => `<div class="qs-pr" data-i="${i}"><input class="qs-pn" value="${esc(p.name || '')}" placeholder="Parameter"><input class="qs-pv" type="number" inputmode="decimal" step="any" value="${esc(p.value ?? '')}" placeholder="Result"><input class="qs-pmin" type="number" step="any" value="${esc(p.min ?? '')}" placeholder="Min"><input class="qs-pmax" type="number" step="any" value="${esc(p.max ?? '')}" placeholder="Max"><input class="qs-pu" value="${esc(p.unit || '')}" placeholder="Unit"></div>`;
window._qsKind = k => { const box = document.getElementById('qsParams'); if (!box) return; box.innerHTML = (Q.TEST_KINDS[k]?.params || []).map(paramRow).join(''); const due = document.getElementById('qsDue'); if (due) due.value = Q.addDays(v('qsSd') || today(), Q.TEST_KINDS[k]?.days || 0); };
window._qsParamAdd = () => document.getElementById('qsParams')?.insertAdjacentHTML('beforeend', paramRow({}, Date.now()));
window._qsGrn = id => { const g = (state.grnRecords || []).find(x => x.id === id); if (!g) return; const m = (state.rawMaterials || []).find(x => x.id === g.matId); const s = (state.vendors || []).find(x => x.id === g.supplierId); const set = (i, val) => { const el = document.getElementById(i); if (el && !el.value) el.value = val || ''; }; set('qsMat', m?.name); set('qsSup', s?.name || g.supplier); set('qsBatch', g.batch || g.challanNo); };
window._qsTest = (id, kind) => {
  const t = id ? mine('labTests').find(x => x.id === id) : null; const k = t?.kind || kind || 'Reinforcement steel';
  const grns = (state.grnRecords || []).filter(g => g.projectId === pid()).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 60);
  const matName = id => (state.rawMaterials || []).find(m => m.id === id)?.name || 'Material';
  modal(t ? `Edit ${t.testNo}` : 'New test', `<div class="sp-form">
    <label class="sp-f"><span>Test</span><select id="qsK" onchange="window._qsKind(this.value)">${opts(Object.keys(Q.TEST_KINDS), k)}</select></label>
    ${grns.length ? `<label class="sp-f"><span>From goods receipt (optional)</span><select id="qsG" onchange="window._qsGrn(this.value)"><option value="">—</option>${grns.map(g => `<option value="${esc(g.id)}"${g.id === t?.grnId ? ' selected' : ''}>${esc(g.grnNo || '')} · ${nice(g.date)} · ${esc(matName(g.matId))}</option>`).join('')}</select></label>` : ''}
    <div class="sp-2"><label class="sp-f"><span>Material / element</span><input id="qsMat" value="${esc(t?.material || '')}" placeholder="TMT 16 mm, Slab S3 pour"></label><label class="sp-f"><span>Supplier</span><input id="qsSup" value="${esc(t?.supplier || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Batch / heat / DC no.</span><input id="qsBatch" value="${esc(t?.batch || '')}"></label><label class="sp-f"><span>Mill / test certificate no.</span><input id="qsCert" value="${esc(t?.certNo || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Sampled on</span><input id="qsSd" type="date" value="${esc(t?.sampleDate || today())}" max="${today()}"></label><label class="sp-f"><span>Lab / tested at</span><input id="qsLab" value="${esc(t?.lab || '')}" placeholder="Site, NABL lab name"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Result due</span><input id="qsDue" type="date" value="${esc(t?.dueOn || Q.addDays(today(), Q.TEST_KINDS[k]?.days || 0))}"></label><label class="sp-f"><span>Result received on</span><input id="qsRd" type="date" value="${esc(t?.resultOn || '')}"></label></div>
    <p class="sp-note">Parameters — fill the results when they come; blank limits are ignored.</p>
    <div id="qsParams">${(t?.params || Q.TEST_KINDS[k]?.params || []).map(paramRow).join('')}</div>
    <button type="button" class="prw-link" onclick="window._qsParamAdd()">+ Parameter</button>
    <label class="sp-f"><span>Overall result (only for certificate-only tests)</span><select id="qsRes">${opts(['', 'Pass', 'Fail'], t?.result || '')}</select></label>
    <label class="sp-f"><span>Remarks</span><input id="qsRem" value="${esc(t?.remarks || '')}"></label></div>`, t ? 'Save' : 'Add test', () => {
    const params = [...document.querySelectorAll('#qsParams .qs-pr')].map(r => ({ name: r.querySelector('.qs-pn').value.trim(), value: r.querySelector('.qs-pv').value, min: r.querySelector('.qs-pmin').value === '' ? null : N(r.querySelector('.qs-pmin').value), max: r.querySelector('.qs-pmax').value === '' ? null : N(r.querySelector('.qs-pmax').value), unit: r.querySelector('.qs-pu').value.trim() })).filter(p => p.name);
    if (!params.length && !v('qsRes') && !v('qsCert')) return showToast('Add a parameter, a certificate no. or the result', 'warning');
    if (v('qsRd') && v('qsRd') < v('qsSd')) return showToast('Result date is before the sample date', 'error');
    const f = { kind: v('qsK'), grnId: v('qsG'), material: v('qsMat'), supplier: v('qsSup'), batch: v('qsBatch'), certNo: v('qsCert'), sampleDate: v('qsSd') || today(), lab: v('qsLab'), dueOn: v('qsDue'), resultOn: v('qsRd'), params, result: v('qsRes'), remarks: v('qsRem') };
    if (!f.resultOn && params.some(p => p.value !== '')) f.resultOn = today();
    let rec = t;
    if (t) { Object.assign(t, f); touch(t); } else { rec = { id: uid('lt'), testNo: Q.nextNo(arr('labTests'), 'testNo', 'TST-', 4), projectId: pid(), by: who(), at: new Date().toISOString(), ...f }; window.stampCreate?.(rec); arr('labTests').push(rec); }
    const r = Q.testResult(rec, today());
    if (r === 'Fail' && !rec.failNotified) { rec.failNotified = true; try { window.notifyOwners?.({ type: 'alert', title: `Test failed: ${rec.kind}`, body: `${projName(pid())} · ${rec.material || ''} ${rec.batch || ''}`, data: { view: 'qsView' } }); } catch {} }
    closeFormModal(); save(); showToast(r === 'Fail' ? 'Saved — test FAILED, raise a CAPA' : 'Saved', r === 'Fail' ? 'warning' : 'success');
    _open = rec.id;
  }, 620);
};
function testDetail(t) {
  if (!t) { _open = ''; return testsTab(); }
  const r = Q.testResult(t, today()), capa = mine('capas').find(c => c.source?.id === t.id);
  return `<button type="button" class="prw-link" onclick="window._qsBack()">‹ All tests</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(t.testNo)} · ${esc(t.kind)}</b><span class="sp-badge ${RES[r]}">${r}</span></div>
      <small>${esc(t.material || '')}${t.supplier ? ' · ' + esc(t.supplier) : ''}${t.batch ? ' · batch ' + esc(t.batch) : ''}${t.certNo ? ' · cert ' + esc(t.certNo) : ''}</small>
      <small>Sampled ${nice(t.sampleDate)} · ${esc(t.lab || '')} · due ${nice(t.dueOn)}${t.resultOn ? ' · result ' + nice(t.resultOn) : ''} · ${esc(t.by || '')}</small>${t.remarks ? `<p class="sp-note">${esc(t.remarks)}</p>` : ''}</div>
    ${(t.params || []).length ? `<div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Parameter</th><th>Result</th><th>Limit</th><th></th></tr></thead><tbody>${t.params.map(p => { const ok = Q.paramPass(p); return `<tr><td data-l="Parameter">${esc(p.name)}</td><td data-l="Result"><b>${esc(p.value ?? '')}</b> ${esc(p.unit || '')}</td><td data-l="Limit">${p.min != null && p.min !== '' ? '≥ ' + p.min : ''}${p.min != null && p.min !== '' && p.max != null && p.max !== '' ? ' and ' : ''}${p.max != null && p.max !== '' ? '≤ ' + p.max : ''}</td><td data-l="">${ok == null ? '—' : `<span class="sp-badge ${ok ? 'ok' : 'bad'}">${ok ? 'OK' : 'Out'}</span>`}</td></tr>`; }).join('')}</tbody></table></div>` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsTest('${t.id}')">${r === 'Pending' || r === 'Overdue' ? 'Enter results' : 'Edit'}</button>
      ${r === 'Fail' ? (capa ? `<button type="button" class="sp-btn ghost" onclick="window._qsOpen('capa','${capa.id}')">${esc(capa.capaNo)} ›</button>` : `<button type="button" class="sp-btn" onclick="window._qsCapa('', {kind:'Test', id:'${t.id}', ref:'${esc(t.testNo)}', text:${esc(JSON.stringify(`${t.kind} failed: ${t.material || ''} ${t.batch || ''}`))}})">Raise CAPA</button>`) : ''}</div>`;
}
window._qsTestsXls = () => {
  if (!window.XLSX) return showToast('Excel library is still loading', 'warning');
  const rows = [['Test no', 'Test', 'Material', 'Supplier', 'Batch', 'Certificate', 'Sampled', 'Lab', 'Due', 'Result on', 'Parameters', 'Result']];
  mine('labTests').forEach(t => rows.push([t.testNo, t.kind, t.material || '', t.supplier || '', t.batch || '', t.certNo || '', t.sampleDate, t.lab || '', t.dueOn || '', t.resultOn || '', (t.params || []).map(p => `${p.name}: ${p.value ?? ''}${p.unit || ''}`).join('; '), Q.testResult(t, today())]));
  const ws = window.XLSX.utils.aoa_to_sheet(rows), wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'Tests'); mobileSaveXLSX(wb, `Test_register_${today()}.xlsx`);
};

/* ── CAPA ─────────────────────────────────────────────────────────────────── */
function capaSources() {
  const used = new Set(mine('capas').map(c => c.source?.id));
  const S = [];
  mine('ncrReports').filter(x => x.status !== 'Closed' && !used.has(x.id)).forEach(x => S.push({ kind: 'NCR', id: x.id, ref: x.ncrNo || 'NCR', text: x.description || '' }));
  arr('qualityChecks').filter(x => x.projectId === pid() && x.type === 'NCR' && x.status !== 'Closed' && !used.has(x.id)).forEach(x => S.push({ kind: 'NCR', id: x.id, ref: x.element || 'NCR', text: x.remarks || x.result || '' }));
  arr('incidents').filter(x => x.projectId === pid() && x.status !== 'Closed' && !used.has(x.id)).forEach(x => S.push({ kind: x.type || 'Incident', id: x.id, ref: nice(x.date), text: x.description || '' }));
  mine('labTests').filter(t => Q.testResult(t) === 'Fail' && !used.has(t.id)).forEach(t => S.push({ kind: 'Test', id: t.id, ref: t.testNo, text: `${t.kind} failed: ${t.material || ''}` }));
  arr('inspections').filter(x => x.projectId === pid() && x.status === 'Rejected' && !used.has(x.id)).forEach(x => S.push({ kind: 'Inspection', id: x.id, ref: x.inspNo || x.no || 'Inspection', text: x.rejectNote || x.note || '' }));
  return S;
}
const CAPA_B = { Open: 'warn', 'Action done': 'warn', Verified: 'ok', Closed: 'done', 'Not effective': 'bad' };
function capaTab() {
  if (_open) return capaDetail(mine('capas').find(c => c.id === _open));
  const d = today(), L = mine('capas').sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || String(a.dueOn || '9').localeCompare(String(b.dueOn || '9')));
  const S = capaSources();
  return `${S.length ? `<div class="sp-warn">${S.length} open issue${S.length > 1 ? 's' : ''} without a CAPA: ${S.slice(0, 4).map(s => `<button type="button" class="prw-link" onclick="window._qsCapa('', ${esc(JSON.stringify(s))})">${esc(s.kind)} ${esc(s.ref)}</button>`).join(', ')}${S.length > 4 ? '…' : ''}</div>` : ''}
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsCapa()">+ CAPA</button></div>
    ${L.length ? L.map(c => `<button type="button" class="sp-card md-m" onclick="window._qsOpen('capa','${c.id}')"><div class="sp-card-t"><b>${esc(c.capaNo)} · ${esc(c.issue)}</b><span class="sp-badge ${CAPA_B[c.status] || ''}">${esc(c.status)}</span></div>
      <small>${c.source?.kind ? `From ${esc(c.source.kind)} ${esc(c.source.ref || '')} · ` : ''}${esc(c.owner || '')} · due ${nice(c.dueOn)}${Q.capaOverdue(c, d) ? ' · <b class="iv-bad">overdue</b>' : ''}</small></button>`).join('')
    : '<div class="sp-empty"><b>No CAPAs</b><p>Every NCR, failed test, incident and audit finding should end in a corrective and preventive action that someone verifies.</p></div>'}`;
}
window._qsCapa = (id, src) => {
  const c = id ? mine('capas').find(x => x.id === id) : null; src = src || c?.source || null;
  modal(c ? `Edit ${c.capaNo}` : 'New CAPA', `<div class="sp-form">${src ? `<p class="sp-note">From ${esc(src.kind)} ${esc(src.ref || '')}</p>` : ''}
    <label class="sp-f"><span>Problem *</span><textarea id="qsCi" rows="2">${esc(c?.issue || src?.text || '')}</textarea></label>
    <label class="sp-f"><span>Root cause (why did it happen?)</span><textarea id="qsCr" rows="2">${esc(c?.rootCause || '')}</textarea></label>
    <label class="sp-f"><span>Immediate correction</span><input id="qsCc" value="${esc(c?.correction || '')}" placeholder="What was done to the affected work"></label>
    <div class="sp-2"><label class="sp-f"><span>Action owner</span><select id="qsCo">${opts(users(), c?.owner || who())}</select></label><label class="sp-f"><span>Due</span><input id="qsCd" type="date" value="${esc(c?.dueOn || Q.addDays(today(), 7))}"></label></div></div>`, c ? 'Save' : 'Raise CAPA', () => {
    if (!v('qsCi')) return showToast('Describe the problem', 'warning');
    const f = { issue: v('qsCi'), rootCause: v('qsCr'), correction: v('qsCc'), owner: v('qsCo'), dueOn: v('qsCd') };
    let rec = c;
    if (c) { Object.assign(c, f); touch(c); }
    else { rec = { id: uid('capa'), capaNo: Q.nextNo(arr('capas'), 'capaNo', 'CAPA-'), projectId: pid(), source: src, status: 'Open', raisedBy: who(), raisedOn: today(), log: [{ at: new Date().toISOString(), by: who(), text: 'Raised' }], ...f }; window.stampCreate?.(rec); arr('capas').push(rec); }
    closeFormModal(); _tab = 'capa'; _open = rec.id; save(); showToast('Saved', 'success');
  });
};
function capaDetail(c) {
  if (!c) { _open = ''; return capaTab(); }
  const step = (to, label, cls = 'sp-btn') => `<button type="button" class="${cls}" onclick="window._qsCapaStep('${c.id}','${to}')">${label}</button>`;
  return `<button type="button" class="prw-link" onclick="window._qsBack()">‹ All CAPAs</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(c.capaNo)}</b><span class="sp-badge ${CAPA_B[c.status] || ''}">${esc(c.status)}</span></div>
      <small>${c.source?.kind ? `From ${esc(c.source.kind)} ${esc(c.source.ref || '')} · ` : ''}raised ${nice(c.raisedOn)} by ${esc(c.raisedBy || '')} · owner ${esc(c.owner || '')} · due ${nice(c.dueOn)}</small>
      <p><b>Problem:</b> ${esc(c.issue)}</p>${c.rootCause ? `<p><b>Root cause:</b> ${esc(c.rootCause)}</p>` : ''}${c.correction ? `<p><b>Correction:</b> ${esc(c.correction)}</p>` : ''}
      ${c.corrective ? `<p><b>Corrective action:</b> ${esc(c.corrective)}</p>` : ''}${c.preventive ? `<p><b>Preventive action:</b> ${esc(c.preventive)}</p>` : ''}
      ${c.verifiedBy ? `<small>Verified by ${esc(c.verifiedBy)} on ${nice(c.verifiedOn)}${c.verifyNote ? ' · ' + esc(c.verifyNote) : ''}</small>` : ''}</div>
    <div class="pr-actions">${c.status === 'Open' || c.status === 'Not effective' ? step('Action done', 'Action done') : ''}${c.status === 'Action done' ? step('Verified', 'Verify') + step('Not effective', 'Not effective', 'sp-btn ghost') : ''}${c.status === 'Verified' ? step('Closed', 'Close') : ''}
      <button type="button" class="sp-btn ghost" onclick="window._qsCapa('${c.id}')">Edit</button></div>
    ${(c.log || []).length ? `<details class="pk-det"><summary>History (${c.log.length})</summary>${c.log.map(h => `<small class="cr-h">${nice(h.at)} · ${esc(h.by)} · ${esc(h.text)}</small>`).join('')}</details>` : ''}`;
}
window._qsCapaStep = (id, to) => {
  const c = mine('capas').find(x => x.id === id); if (!c) return;
  const fields = to === 'Action done' ? `<label class="sp-f"><span>Corrective action taken *</span><textarea id="qsCa" rows="2">${esc(c.corrective || '')}</textarea></label>`
    : to === 'Verified' || to === 'Not effective' ? `<label class="sp-f"><span>Verification note</span><textarea id="qsCv" rows="2" placeholder="Checked on site; repeat test passed"></textarea></label>`
    : `<label class="sp-f"><span>Preventive action (so it doesn't happen again) *</span><textarea id="qsCp" rows="2">${esc(c.preventive || '')}</textarea></label>`;
  modal(`${c.capaNo} → ${to}`, `<div class="sp-form">${fields}</div>`, to, () => {
    const draft = { ...c, corrective: to === 'Action done' ? v('qsCa') : c.corrective, preventive: to === 'Closed' ? v('qsCp') : c.preventive };
    const err = to === 'Not effective' ? (c.status === 'Action done' && c.owner === who() ? 'Someone other than the action owner must verify' : '') : Q.checkCapa(draft, to, { by: who() });
    if (err) return showToast(err, 'error');
    if (to === 'Action done') { c.corrective = v('qsCa'); c.actionOn = today(); }
    if (to === 'Verified' || to === 'Not effective') { c.verifiedBy = who(); c.verifiedOn = today(); c.verifyNote = v('qsCv'); c.effective = to === 'Verified'; }
    if (to === 'Closed') { c.preventive = v('qsCp'); c.closedOn = today(); }
    (c.log ||= []).push({ at: new Date().toISOString(), by: who(), text: `${c.status} → ${to}` }); c.status = to; touch(c);
    if (to === 'Closed' && c.source?.kind === 'NCR') { const n = arr('ncrReports').find(x => x.id === c.source.id) || arr('qualityChecks').find(x => x.id === c.source.id); if (n) { n.status = 'Closed'; n.closedBy = c.capaNo; } }
    closeFormModal(); save(); showToast(`${c.capaNo}: ${to}`, 'success');
  });
};

/* ── Permits ──────────────────────────────────────────────────────────────── */
const P_B = { active: ['Active', 'ok'], expired: ['Expired — close it', 'bad'], scheduled: ['Scheduled', 'warn'], draft: ['Draft', ''], closed: ['Closed', 'done'], cancelled: ['Cancelled', ''] };
function permitsTab() {
  if (_open) return permitDetail(mine('permits').find(p => p.id === _open));
  const nowIso = nowLocal(), L = mine('permits').sort((a, b) => String(b.from).localeCompare(String(a.from)));
  const live = L.filter(p => ['active', 'expired'].includes(Q.permitState(p, nowIso)));
  return `${live.length ? `<h3 class="py-h3">On site now</h3>${live.map(p => permitCard(p, nowIso)).join('')}` : ''}
    <div class="pr-actions">${Object.keys(Q.PERMIT_KINDS).map(k => `<button type="button" class="sp-btn ghost sm" onclick="window._qsPermit('${k}')">+ ${k}</button>`).join('')}</div>
    <h3 class="py-h3">All permits</h3>${L.length ? L.map(p => permitCard(p, nowIso)).join('') : '<div class="sp-empty"><b>No permits</b><p>High-risk work (hot work, height, confined space, excavation, electrical, lifting) needs a permit before it starts.</p></div>'}`;
}
const permitCard = (p, nowIso) => { const s = P_B[Q.permitState(p, nowIso)]; const to = p.extensions?.length ? p.extensions.at(-1).to : p.to; return `<button type="button" class="sp-card md-m" onclick="window._qsOpen('permits','${p.id}')"><div class="sp-card-t"><b>${esc(p.permitNo)} · ${esc(p.kind)}</b><span class="sp-badge ${s[1]}">${s[0]}</span></div><small>${esc(p.location)} · ${esc(p.work || '')}</small><small>${niceT(p.from)} → ${String(to).slice(11, 16)} · ${esc(p.receiver || '')} · ${(p.workers || []).length} workers</small></button>`; };
window._qsPermit = kind => {
  const workers = (state.labourMaster || []).filter(w => w.projectId === pid() && w.status !== 'Inactive');
  const end = new Date(Date.now() + 8 * 3600000); const endIso = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}T${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
  modal(`${kind} permit`, `<div class="sp-form">
    <div class="sp-2"><label class="sp-f"><span>Location *</span><input id="qsPl" placeholder="Tank T2, grid C-4"></label><label class="sp-f"><span>Work</span><input id="qsPw" placeholder="Welding of roof truss"></label></div>
    <div class="sp-2"><label class="sp-f"><span>From</span><input id="qsPf" type="datetime-local" value="${nowLocal()}"></label><label class="sp-f"><span>To</span><input id="qsPt" type="datetime-local" value="${endIso}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Issued by *</span><select id="qsPi">${opts(users(), who())}</select></label><label class="sp-f"><span>Received by (supervisor) *</span><input id="qsPr"></label></div>
    ${workers.length ? `<details class="pk-det"><summary>Workers on this permit</summary><div class="pk-chks">${workers.map(w => `<label class="pk-chk"><input type="checkbox" class="qsPW" value="${esc(w.id)}"> <span>${esc(w.name)} <small>${esc(w.trade || '')}</small></span></label>`).join('')}</div></details>` : ''}
    <p class="sp-note">Precautions — all must be ticked before the permit is issued.</p>
    <div class="pk-chks">${Q.PERMIT_KINDS[kind].map((x, i) => `<label class="pk-chk"><input type="checkbox" class="qsPC" data-i="${i}"> <span>${esc(x)}</span></label>`).join('')}</div>
    ${kind === 'Confined space' ? `<div class="sp-2"><label class="sp-f"><span>O₂ %</span><input id="qsGo" type="number" step="0.1" inputmode="decimal"></label><label class="sp-f"><span>LEL %</span><input id="qsGl" type="number" step="0.1" inputmode="decimal"></label></div><label class="sp-f"><span>H₂S / CO ppm</span><input id="qsGh"></label>` : ''}</div>`, 'Issue permit', () => {
    const p = { id: uid('ptw'), permitNo: Q.nextNo(arr('permits'), 'permitNo', 'PTW-'), projectId: pid(), kind, location: v('qsPl'), work: v('qsPw'), from: v('qsPf'), to: v('qsPt'), issuer: v('qsPi'), receiver: v('qsPr'),
      workers: [...document.querySelectorAll('.qsPW:checked')].map(b => b.value), precautions: Q.PERMIT_KINDS[kind].map((item, i) => ({ item, done: !!document.querySelector(`.qsPC[data-i="${i}"]`)?.checked })),
      gasTest: kind === 'Confined space' ? { o2: v('qsGo'), lel: v('qsGl'), toxic: v('qsGh'), at: nowLocal(), by: who() } : null, status: 'Active', extensions: [], issuedAt: new Date().toISOString() };
    if (!p.location) return showToast('Enter the location', 'warning');
    const err = Q.checkIssue(p); if (err) return showToast(err, 'error');
    const cl = Q.permitClashes(mine('permits'), p);
    if (cl.length && !confirm(`${cl.map(x => `${x.permitNo} (${x.kind})`).join(', ')} is active at the same place and time. Issue anyway?`)) return;
    window.stampCreate?.(p); arr('permits').push(p); closeFormModal(); _open = p.id; save(); showToast(`${p.permitNo} issued`, 'success');
  }, 620);
};
function permitDetail(p) {
  if (!p) { _open = ''; return permitsTab(); }
  const st = Q.permitState(p, nowLocal()), s = P_B[st], W = (p.workers || []).map(id => (state.labourMaster || []).find(w => w.id === id)?.name).filter(Boolean);
  return `<button type="button" class="prw-link" onclick="window._qsBack()">‹ All permits</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(p.permitNo)} · ${esc(p.kind)}</b><span class="sp-badge ${s[1]}">${s[0]}</span></div>
      <small>${esc(p.location)} · ${esc(p.work || '')}</small><small>${niceT(p.from)} → ${niceT(p.to)}${(p.extensions || []).map(e => ` · extended to ${String(e.to).slice(11, 16)} (${esc(e.by)})`).join('')}</small>
      <small>Issued by ${esc(p.issuer)} · received by ${esc(p.receiver)}${W.length ? ' · ' + W.map(esc).join(', ') : ''}</small>
      ${p.gasTest ? `<small>Gas test: O₂ ${esc(p.gasTest.o2)}% · LEL ${esc(p.gasTest.lel)}%${p.gasTest.toxic ? ' · ' + esc(p.gasTest.toxic) : ''}</small>` : ''}
      ${p.closedAt ? `<small>Closed ${niceT(p.closedAt)} by ${esc(p.closedBy || '')} · ${esc(p.closeNote || '')}</small>` : ''}</div>
    <div class="pk-chks">${(p.precautions || []).map(x => `<label class="pk-chk"><input type="checkbox" disabled${x.done ? ' checked' : ''}> <span>${esc(x.item)}</span></label>`).join('')}</div>
    <div class="pr-actions">${['active', 'expired', 'scheduled'].includes(st) ? `<button type="button" class="sp-btn" onclick="window._qsPClose('${p.id}')">Close out</button><button type="button" class="sp-btn ghost" onclick="window._qsPExt('${p.id}')">Extend</button><button type="button" class="sp-btn ghost" onclick="window._qsPCancel('${p.id}')">Cancel</button>` : ''}
      <button type="button" class="sp-btn ghost" onclick="window._qsPPdf('${p.id}')">📄 Permit PDF</button></div>`;
}
window._qsPClose = id => { const p = mine('permits').find(x => x.id === id); if (!p) return; modal(`Close ${p.permitNo}`, `<div class="sp-form"><label class="pk-chk"><input type="checkbox" id="qsPcA"> <span>Work stopped, area made safe, workers out, tools removed</span></label><label class="sp-f"><span>Note</span><input id="qsPcN"></label></div>`, 'Close permit', () => { if (!document.getElementById('qsPcA').checked) return showToast('Confirm the area is safe', 'warning'); Object.assign(p, { status: 'Closed', closedAt: new Date().toISOString(), closedBy: who(), closeNote: v('qsPcN') }); touch(p); closeFormModal(); save(); }); };
window._qsPExt = id => { const p = mine('permits').find(x => x.id === id); if (!p) return; const cur = p.extensions?.length ? p.extensions.at(-1).to : p.to; modal(`Extend ${p.permitNo}`, `<div class="sp-form"><label class="sp-f"><span>New end time</span><input id="qsPe" type="datetime-local" value="${esc(cur)}"></label><p class="sp-note">Re-check the precautions before extending. A permit can run 12 hours at most in total.</p></div>`, 'Extend', () => { const to = v('qsPe'); if (!to || to <= cur) return showToast('Pick a later time', 'warning'); if ((Date.parse(to) - Date.parse(p.from)) / 3600000 > 12) return showToast('More than 12 hours — close it and issue a new permit', 'error'); (p.extensions ||= []).push({ to, by: who(), at: new Date().toISOString() }); touch(p); closeFormModal(); save(); }); };
window._qsPCancel = id => { const p = mine('permits').find(x => x.id === id); if (!p || !confirm('Cancel this permit?')) return; p.status = 'Cancelled'; touch(p); save(); };
window._qsPPdf = id => {
  const p = mine('permits').find(x => x.id === id); if (!p) return;
  const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc);
  doc.setFillColor(226, 232, 240); doc.rect(14, y + 2, 182, 10, 'FD'); doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`PERMIT TO WORK - ${p.kind.toUpperCase()}`, 105, y + 9, { align: 'center' }); doc.setFont(undefined, 'normal');
  doc.autoTable({ startY: y + 15, body: [['Permit no.', p.permitNo], ['Project', proj().name || ''], ['Location', p.location], ['Work', p.work || ''], ['Valid', `${niceT(p.from)} to ${niceT(p.extensions?.length ? p.extensions.at(-1).to : p.to)}`], ['Issued by', p.issuer], ['Received by', p.receiver], ['Workers', (p.workers || []).map(id => (state.labourMaster || []).find(w => w.id === id)?.name).filter(Boolean).join(', ') || '-']].concat(p.gasTest ? [['Gas test', `O2 ${p.gasTest.o2}%  LEL ${p.gasTest.lel}%  ${p.gasTest.toxic || ''}`]] : []),
    theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1.2 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 34 } } });
  doc.autoTable({ startY: doc.lastAutoTable.finalY + 3, head: [['Precaution', 'Done']], body: (p.precautions || []).map(x => [x.item, x.done ? 'Yes' : 'No']), theme: 'grid', styles: { fontSize: 9 }, headStyles: HEAD });
  signRow(doc, Math.max(doc.lastAutoTable.finalY + 26, 240), ['Issuer', 'Receiver', 'Safety officer', 'Close-out']);
  mobileSavePDF(doc, `${p.permitNo}.pdf`);
};

/* ── Toolbox talks ────────────────────────────────────────────────────────── */
const presentToday = date => {
  const ids = new Set((state.attendanceLogs || []).filter(a => a.date === date && (a.siteId === pid() || !a.siteId) && ['P', 'H'].includes(a.status)).map(a => a.labourId));
  return (state.labourMaster || []).filter(w => ids.has(w.id) || (!ids.size && w.projectId === pid() && w.status !== 'Inactive'));
};
const TOPICS = ['Work at height & harness use', 'Housekeeping', 'Electrical safety', 'Hot work & fire', 'Lifting & rigging', 'Excavation safety', 'PPE — why and how', 'Heat stress & drinking water', 'Manual handling', 'Scaffold safety', 'First aid & emergency', 'Near-miss reporting'];
function tbtTab() {
  const L = mine('toolboxTalks').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const done = L.some(t => t.date === today());
  return `${done ? '' : '<div class="sp-warn">No toolbox talk recorded today.</div>'}<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsTbt()">+ Toolbox talk</button></div>
    ${L.length ? L.map(t => `<div class="sp-card"><div class="sp-card-t"><b>${esc(t.topic)}</b><span class="sp-badge ok">${(t.attendees || []).length} attended</span></div><small>${nice(t.date)} · by ${esc(t.conductor || '')}${t.minutes ? ' · ' + t.minutes + ' min' : ''}</small>${t.points ? `<p class="sp-note">${esc(t.points)}</p>` : ''}${t.photo ? `<img class="qs-ph" src="${t.photo}" alt="Toolbox talk photo">` : ''}<div class="iv-acts"><button type="button" class="sp-btn sm ghost" onclick="window._qsTbtPdf('${t.id}')">📄 Attendance sheet</button></div></div>`).join('')
    : '<div class="sp-empty"><b>No toolbox talks</b><p>A 10-minute talk before work, with the crew\'s attendance, every day.</p></div>'}`;
}
let _tbtPhoto = null;
window._qsTbtPh = async inp => { const f = inp.files?.[0]; if (!f) return; try { _tbtPhoto = await takeSitePhoto(f, { project: proj().name || '', note: 'Toolbox talk', user: who() }); const pv = document.getElementById('qsTph'); if (pv) pv.innerHTML = `<img class="qs-ph" src="${_tbtPhoto}" alt="">`; } catch { showToast('Could not read that photo', 'error'); } };
window._qsTbt = () => {
  _tbtPhoto = null; const W = presentToday(today());
  modal('Toolbox talk', `<div class="sp-form"><label class="sp-f"><span>Topic *</span><input id="qsTt" list="qsTopics"><datalist id="qsTopics">${TOPICS.map(t => `<option>${t}</option>`).join('')}</datalist></label>
    <div class="sp-2"><label class="sp-f"><span>Date</span><input id="qsTd" type="date" value="${today()}" max="${today()}"></label><label class="sp-f"><span>Minutes</span><input id="qsTm" type="number" min="1" value="10"></label></div>
    <label class="sp-f"><span>Conducted by</span><select id="qsTc">${opts(users(), who())}</select></label>
    <label class="sp-f"><span>Key points</span><textarea id="qsTp" rows="2"></textarea></label>
    <p class="sp-note">Attendees (${W.length} present today):</p>
    <div class="pk-chks">${W.map(w => `<label class="pk-chk"><input type="checkbox" class="qsTA" value="${esc(w.id)}" checked> <span>${esc(w.name)} <small>${esc(w.trade || '')}</small></span></label>`).join('') || '<p class="sp-note">No attendance today — add names below.</p>'}</div>
    <label class="sp-f"><span>Others (comma separated)</span><input id="qsTo" placeholder="Sub contractor crew, visitors"></label>
    <label class="sp-btn ghost">📷 Photo<input type="file" accept="image/*" capture="environment" class="sr-only" onchange="window._qsTbtPh(this)"></label><div id="qsTph"></div></div>`, 'Save', () => {
    if (!v('qsTt')) return showToast('Enter the topic', 'warning');
    const att = [...document.querySelectorAll('.qsTA:checked')].map(b => ({ id: b.value, name: (state.labourMaster || []).find(w => w.id === b.value)?.name || '' })).concat(v('qsTo').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ id: '', name })));
    if (!att.length) return showToast('Tick who attended', 'warning');
    const r = { id: uid('tbt'), projectId: pid(), date: v('qsTd') || today(), topic: v('qsTt'), minutes: N(v('qsTm')), conductor: v('qsTc'), points: v('qsTp'), attendees: att, photo: _tbtPhoto };
    window.stampCreate?.(r); arr('toolboxTalks').push(r); _tbtPhoto = null; closeFormModal(); save(); showToast(`Recorded · ${att.length} attended`, 'success');
  });
};
window._qsTbtPdf = id => {
  const t = mine('toolboxTalks').find(x => x.id === id); if (!t) return;
  const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text('Toolbox Talk - Attendance', 14, y + 6); doc.setFont(undefined, 'normal'); doc.setFontSize(9.5);
  doc.text(`${proj().name || ''} · ${nice(t.date)} · ${t.minutes || ''} min · by ${t.conductor || ''}`, 14, y + 12); doc.text(`Topic: ${t.topic}`, 14, y + 18);
  if (t.points) doc.text(doc.splitTextToSize(`Points: ${t.points}`, 182), 14, y + 24);
  doc.autoTable({ startY: y + 32, head: [['#', 'Name', 'Signature / thumb']], body: (t.attendees || []).map((a, i) => [i + 1, a.name, '']), theme: 'grid', styles: { fontSize: 9.5, minCellHeight: 9 }, headStyles: HEAD, columnStyles: { 0: { cellWidth: 10 }, 2: { cellWidth: 70 } }, showHead: 'everyPage' });
  signRow(doc, Math.min(doc.lastAutoTable.finalY + 20, 280), ['Conducted by', 'Safety officer']);
  mobileSavePDF(doc, `Toolbox_talk_${t.date}.pdf`);
};

/* ── PPE inspection ───────────────────────────────────────────────────────── */
function ppeTab() {
  const L = mine('ppeInspections').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsPpe()">+ PPE check</button></div>
    ${L.length ? L.map(i => { const s = Q.ppeSummary(i); return `<div class="sp-card"><div class="sp-card-t"><b>${nice(i.date)}${i.area ? ' · ' + esc(i.area) : ''}</b><span class="sp-badge ${s.pct >= 95 ? 'ok' : s.pct >= 80 ? 'warn' : 'bad'}">${s.pct}%</span></div>
      <small>${s.workers} checked · ${s.nonCompliant} missing PPE${s.open ? ` · <b class="iv-bad">${s.open} without action</b>` : ''} · by ${esc(i.by || '')}</small>
      ${(i.rows || []).filter(r => Q.ppeRow(r).missing.length).map(r => `<small>⚠ ${esc(r.name)}: ${Q.ppeRow(r).missing.join(', ')} → ${esc(r.action || 'no action')}</small>`).join('')}</div>`; }).join('')
    : '<div class="sp-empty"><b>No PPE checks</b><p>Walk the site and tick each worker\'s PPE. Anyone missing something needs an action — issue, warn or stop work.</p></div>'}`;
}
window._qsPpe = () => {
  const W = presentToday(today());
  const cell = (w, k) => `<select class="qsPP" data-w="${esc(w.id)}" data-k="${k}"><option value="Y">✓</option><option value="N">✕</option><option value="NA"${['harness', 'goggles', 'earPlugs'].includes(k) ? ' selected' : ''}>–</option></select>`;
  modal('PPE check', `<div class="sp-form"><div class="sp-2"><label class="sp-f"><span>Date</span><input id="qsQd" type="date" value="${today()}" max="${today()}"></label><label class="sp-f"><span>Area</span><input id="qsQa" placeholder="Block A, roof"></label></div>
    ${W.length ? `<div class="qs-ppe">${W.map(w => `<div class="qs-pw"><b>${esc(w.name)}</b><div class="qs-pi">${Q.PPE_ITEMS.map(([k, l]) => `<label><small>${l}</small>${cell(w, k)}</label>`).join('')}</div><input class="qsPA" data-w="${esc(w.id)}" placeholder="Action if anything missing (issued / warned / stopped)"></div>`).join('')}</div>` : '<p class="sp-note">No workers on this project.</p>'}</div>`, 'Save check', () => {
    if (!W.length) return closeFormModal();
    const rows = W.map(w => { const items = {}; document.querySelectorAll(`.qsPP[data-w="${w.id}"]`).forEach(s => { items[s.dataset.k] = s.value; }); return { workerId: w.id, name: w.name, items, action: document.querySelector(`.qsPA[data-w="${w.id}"]`)?.value.trim() || '' }; });
    const noAct = rows.filter(r => Q.ppeRow(r).missing.length && !r.action);
    if (noAct.length) return showToast(`Write the action for ${noAct.map(r => r.name).join(', ')}`, 'warning');
    const insp = { id: uid('ppe'), projectId: pid(), date: v('qsQd') || today(), area: v('qsQa'), rows, by: who() };
    arr('ppeInspections').push(insp);
    arr('ppeChecks').push(...Q.ppeReportRows(insp));   // PPE Compliance report
    closeFormModal(); save(); showToast(`Saved · ${Q.ppeSummary(insp).pct}% compliant`, 'success');
  }, 640);
};

/* ── JSA / risk assessment ────────────────────────────────────────────────── */
const lvlB = l => ({ High: 'bad', Medium: 'warn', Low: 'ok' }[l] || '');
function jsaTab() {
  if (_open) return jsaDetail(mine('jsas').find(j => j.id === _open));
  const L = mine('jsas').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsJsa()">+ JSA / risk assessment</button></div>
    ${L.length ? L.map(j => { const m = Q.jsaMax(j); return `<button type="button" class="sp-card md-m" onclick="window._qsOpen('jsa','${j.id}')"><div class="sp-card-t"><b>${esc(j.jsaNo)} · ${esc(j.activity)}</b><span class="sp-badge ${j.status === 'Approved' ? 'ok' : 'warn'}">${esc(j.status)}</span></div><small>${(j.steps || []).length} steps · highest risk before controls <span class="sp-badge ${lvlB(Q.riskLevel(m))}">${Q.riskLevel(m)} ${m}</span> · ${nice(j.date)}</small></button>`; }).join('')
    : '<div class="sp-empty"><b>No JSAs</b><p>Break risky jobs into steps, list the hazards, rate them, and agree the controls before starting.</p></div>'}`;
}
const jsaRow = (s = {}) => `<div class="qs-js"><input class="qsJs" value="${esc(s.step || '')}" placeholder="Step"><input class="qsJh" value="${esc(s.hazard || '')}" placeholder="Hazard"><select class="qsJl" title="Likelihood">${[1, 2, 3, 4, 5].map(x => `<option${N(s.l || 3) === x ? ' selected' : ''}>${x}</option>`).join('')}</select><select class="qsJsv" title="Severity">${[1, 2, 3, 4, 5].map(x => `<option${N(s.s || 3) === x ? ' selected' : ''}>${x}</option>`).join('')}</select><input class="qsJc" value="${esc(s.controls || '')}" placeholder="Controls"><select class="qsJrl" title="Likelihood after">${[1, 2, 3, 4, 5].map(x => `<option${N(s.rl || 1) === x ? ' selected' : ''}>${x}</option>`).join('')}</select><select class="qsJrs" title="Severity after">${[1, 2, 3, 4, 5].map(x => `<option${N(s.rs || s.s || 3) === x ? ' selected' : ''}>${x}</option>`).join('')}</select></div>`;
window._qsJsaAdd = () => document.getElementById('qsJrows')?.insertAdjacentHTML('beforeend', jsaRow());
window._qsJsa = id => {
  const j = id ? mine('jsas').find(x => x.id === id) : null;
  modal(j ? `Edit ${j.jsaNo}` : 'JSA / risk assessment', `<div class="sp-form"><label class="sp-f"><span>Job / activity *</span><input id="qsJa" value="${esc(j?.activity || '')}" placeholder="Erection of PEB rafters"></label>
    <div class="sp-2"><label class="sp-f"><span>Location</span><input id="qsJlo" value="${esc(j?.location || '')}"></label><label class="sp-f"><span>Permit needed</span><select id="qsJp">${opts(['None', ...Object.keys(Q.PERMIT_KINDS)], j?.permit || 'None')}</select></label></div>
    <p class="sp-note">Each step: hazard, likelihood (L) and severity (S) 1–5 before controls, the controls, then L and S after. Score = L × S: 15+ High, 8–14 Medium.</p>
    <div class="qs-jh"><small>Step</small><small>Hazard</small><small>L</small><small>S</small><small>Controls</small><small>L after</small><small>S after</small></div>
    <div id="qsJrows">${(j?.steps?.length ? j.steps : [{}, {}]).map(jsaRow).join('')}</div><button type="button" class="prw-link" onclick="window._qsJsaAdd()">+ Step</button></div>`, 'Save', () => {
    const steps = [...document.querySelectorAll('#qsJrows .qs-js')].map(r => ({ step: r.querySelector('.qsJs').value.trim(), hazard: r.querySelector('.qsJh').value.trim(), l: N(r.querySelector('.qsJl').value), s: N(r.querySelector('.qsJsv').value), controls: r.querySelector('.qsJc').value.trim(), rl: N(r.querySelector('.qsJrl').value), rs: N(r.querySelector('.qsJrs').value) })).filter(s => s.step || s.hazard);
    if (!v('qsJa')) return showToast('Name the job', 'warning');
    if (!steps.length) return showToast('Add at least one step', 'warning');
    const f = { activity: v('qsJa'), location: v('qsJlo'), permit: v('qsJp'), steps };
    let rec = j;
    if (j) { Object.assign(j, f, { status: 'Draft', approvedBy: '', approvedOn: '' }); touch(j); }
    else { rec = { id: uid('jsa'), jsaNo: Q.nextNo(arr('jsas'), 'jsaNo', 'JSA-'), projectId: pid(), date: today(), preparedBy: who(), status: 'Draft', ...f }; window.stampCreate?.(rec); arr('jsas').push(rec); }
    closeFormModal(); _tab = 'jsa'; _open = rec.id; save(); showToast('Saved', 'success');
  }, 720);
};
function jsaDetail(j) {
  if (!j) { _open = ''; return jsaTab(); }
  const err = Q.checkJsa(j);
  return `<button type="button" class="prw-link" onclick="window._qsBack()">‹ All JSAs</button>
    <div class="sp-card"><div class="sp-card-t"><b>${esc(j.jsaNo)} · ${esc(j.activity)}</b><span class="sp-badge ${j.status === 'Approved' ? 'ok' : 'warn'}">${esc(j.status)}</span></div><small>${esc(j.location || '')}${j.permit && j.permit !== 'None' ? ' · needs ' + esc(j.permit) + ' permit' : ''} · prepared by ${esc(j.preparedBy || '')} ${nice(j.date)}${j.approvedBy ? ` · approved by ${esc(j.approvedBy)} ${nice(j.approvedOn)}` : ''}</small></div>
    <div class="cc-table-wrap"><table class="cc-tbl"><thead><tr><th>Step</th><th>Hazard</th><th>Risk</th><th>Controls</th><th>After</th></tr></thead><tbody>
      ${(j.steps || []).map(s => { const a = Q.riskScore(s.l, s.s), b = Q.riskScore(s.rl || s.l, s.rs || s.s); return `<tr><td data-l="Step">${esc(s.step)}</td><td data-l="Hazard">${esc(s.hazard)}</td><td data-l="Risk"><span class="sp-badge ${lvlB(Q.riskLevel(a))}">${Q.riskLevel(a)} ${a}</span></td><td data-l="Controls">${esc(s.controls)}</td><td data-l="After"><span class="sp-badge ${lvlB(Q.riskLevel(b))}">${Q.riskLevel(b)} ${b}</span></td></tr>`; }).join('')}</tbody></table></div>
    ${err && j.status !== 'Approved' ? `<p class="sp-note">Before approval: ${esc(err)}</p>` : ''}
    <div class="pr-actions">${j.status !== 'Approved' ? `<button type="button" class="sp-btn" onclick="window._qsJsaApprove('${j.id}')">Approve</button>` : ''}<button type="button" class="sp-btn ghost" onclick="window._qsJsa('${j.id}')">Edit</button><button type="button" class="sp-btn ghost" onclick="window._qsJsaPdf('${j.id}')">📄 PDF</button></div>`;
}
window._qsJsaApprove = id => { const j = mine('jsas').find(x => x.id === id); if (!j) return; const err = Q.checkJsa(j); if (err) return showToast(err, 'error'); if (j.preparedBy === who() && (state.rbacUsers || []).length > 1 && !confirm('You prepared this JSA. Approve it yourself?')) return; Object.assign(j, { status: 'Approved', approvedBy: who(), approvedOn: today() }); touch(j); save(); showToast('Approved', 'success'); };
window._qsJsaPdf = id => {
  const j = mine('jsas').find(x => x.id === id); if (!j) return;
  const doc = pdfDoc('landscape'); let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`Job Safety Analysis ${j.jsaNo}`, 14, y + 6); doc.setFont(undefined, 'normal'); doc.setFontSize(9.5);
  doc.text(`${proj().name || ''} · ${j.activity} · ${j.location || ''} · ${j.status}${j.approvedBy ? ' by ' + j.approvedBy : ''}`, 14, y + 12);
  doc.autoTable({ startY: y + 16, head: [['#', 'Step', 'Hazard', 'L', 'S', 'Risk', 'Controls', 'L', 'S', 'Residual']], body: (j.steps || []).map((s, i) => { const a = Q.riskScore(s.l, s.s), b = Q.riskScore(s.rl || s.l, s.rs || s.s); return [i + 1, s.step, s.hazard, s.l, s.s, `${Q.riskLevel(a)} ${a}`, s.controls, s.rl, s.rs, `${Q.riskLevel(b)} ${b}`]; }),
    theme: 'grid', styles: { fontSize: 8.5 }, headStyles: HEAD, columnStyles: { 0: { cellWidth: 8 }, 3: { cellWidth: 8 }, 4: { cellWidth: 8 }, 7: { cellWidth: 8 }, 8: { cellWidth: 8 }, 6: { cellWidth: 80 } }, showHead: 'everyPage' });
  const yy = Math.min(doc.lastAutoTable.finalY + 20, 195); [['Prepared by', 14], ['Approved by', 110], ['Crew briefed by', 200]].forEach(([l, x]) => { doc.line(x, yy, x + 70, yy); doc.setFontSize(8.5); doc.text(l, x, yy + 4); });
  mobileSavePDF(doc, `${j.jsaNo}.pdf`);
};

/* ── Safety audits ────────────────────────────────────────────────────────── */
function auditTab() {
  const L = mine('safetyAudits').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return `<div class="pr-actions"><button type="button" class="sp-btn" onclick="window._qsAudit()">+ Safety audit</button></div>
    ${L.length ? L.map(a => { const s = Q.auditScore(a); return `<div class="sp-card"><div class="sp-card-t"><b>${esc(a.auditNo)} · ${nice(a.date)}</b><span class="sp-badge ${s.grade === 'Good' ? 'ok' : s.grade === 'Fair' ? 'warn' : 'bad'}">${s.pct ?? '—'}% ${s.grade}</span></div>
      <small>by ${esc(a.auditor || '')} · ${s.sections.map(x => `${esc(x.name)} ${x.pct ?? '–'}%`).join(' · ')}</small>
      ${s.fails.length ? `<small>${s.fails.length} failed item${s.fails.length > 1 ? 's' : ''}: ${esc(s.fails.slice(0, 3).join('; '))}${s.fails.length > 3 ? '…' : ''}</small>` : ''}
      <div class="iv-acts">${s.fails.length && !a.capaId ? `<button type="button" class="sp-btn sm" onclick="window._qsAuditCapa('${a.id}')">Raise CAPA</button>` : ''}<button type="button" class="sp-btn sm ghost" onclick="window._qsAuditPdf('${a.id}')">📄 PDF</button></div></div>`; }).join('')
    : '<div class="sp-empty"><b>No audits</b><p>A weekly scored walk-through: housekeeping, height, electrical, PPE, excavation and lifting, fire, welfare.</p></div>'}`;
}
window._qsAudit = () => {
  modal('Safety audit', `<div class="sp-form"><div class="sp-2"><label class="sp-f"><span>Date</span><input id="qsAd" type="date" value="${today()}" max="${today()}"></label><label class="sp-f"><span>Auditor</span><select id="qsAa">${opts(users(), who())}</select></label></div>
    <p class="sp-note">2 = good, 1 = partly, 0 = not OK, – = not applicable.</p>
    ${Q.AUDIT_TEMPLATE.map((s, si) => `<h3 class="py-h3">${esc(s.name)} <small>(weight ${s.weight})</small></h3>${s.items.map((q, qi) => `<div class="iv-row"><span>${esc(q)}</span><select class="qsAS" data-s="${si}" data-q="${qi}"><option value="2">2</option><option value="1">1</option><option value="0">0</option><option value="">–</option></select></div>`).join('')}`).join('')}
    <label class="sp-f"><span>Findings / remarks</span><textarea id="qsAf" rows="2"></textarea></label></div>`, 'Save audit', () => {
    const sections = Q.AUDIT_TEMPLATE.map((s, si) => ({ name: s.name, weight: s.weight, items: s.items.map((q, qi) => { const val = document.querySelector(`.qsAS[data-s="${si}"][data-q="${qi}"]`)?.value; return { q, score: val === '' ? null : N(val) }; }) }));
    const a = { id: uid('aud'), auditNo: Q.nextNo(arr('safetyAudits'), 'auditNo', 'SA-'), projectId: pid(), date: v('qsAd') || today(), auditor: v('qsAa'), sections, findings: v('qsAf') };
    window.stampCreate?.(a); arr('safetyAudits').push(a); closeFormModal(); save(); const s = Q.auditScore(a); showToast(`${a.auditNo}: ${s.pct}% ${s.grade}`, s.grade === 'Poor' ? 'warning' : 'success');
  }, 600);
};
window._qsAuditCapa = id => { const a = mine('safetyAudits').find(x => x.id === id); if (!a) return; const s = Q.auditScore(a); window._qsCapa('', { kind: 'Audit', id: a.id, ref: a.auditNo, text: `Safety audit ${a.auditNo} (${s.pct}%) failed items: ${s.fails.join('; ')}` }); const prev = window._qsOk; window._qsOk = () => { prev(); const c = mine('capas').find(x => x.source?.id === a.id); if (c) { a.capaId = c.id; saveAllData(); } }; };
window._qsAuditPdf = id => {
  const a = mine('safetyAudits').find(x => x.id === id); if (!a) return; const s = Q.auditScore(a);
  const doc = pdfDoc(); let y = getCompanyHeaderForPDF(doc);
  doc.setFontSize(13); doc.setFont(undefined, 'bold'); doc.text(`Safety Audit ${a.auditNo} - ${s.pct}% ${s.grade}`, 14, y + 6); doc.setFont(undefined, 'normal'); doc.setFontSize(9.5); doc.text(`${proj().name || ''} · ${nice(a.date)} · auditor ${a.auditor || ''}`, 14, y + 12);
  doc.autoTable({ startY: y + 16, head: [['Section', 'Item', 'Score']], body: (a.sections || []).flatMap(sec => sec.items.map((i, k) => [k ? '' : `${sec.name} (${s.sections.find(x => x.name === sec.name)?.pct ?? '-'}%)`, i.q, i.score == null ? 'N/A' : String(i.score)])), theme: 'grid', styles: { fontSize: 8.5 }, headStyles: HEAD, columnStyles: { 2: { halign: 'center', cellWidth: 16 } }, showHead: 'everyPage' });
  if (a.findings) { doc.setFontSize(9); doc.text(doc.splitTextToSize(`Findings: ${a.findings}`, 182), 14, doc.lastAutoTable.finalY + 6); }
  signRow(doc, Math.min(doc.lastAutoTable.finalY + 30, 280), ['Auditor', 'Site in-charge']);
  mobileSavePDF(doc, `${a.auditNo}.pdf`);
};

/* ── Compliance register (company-wide view) ──────────────────────────────── */
let _cpFilter = 'due';
export function renderCompliance() {
  const root = document.getElementById('cpRoot'); if (!root) return;
  try { checkReminders(); } catch {}
  const all = Q.complianceList(arr('complianceItems'), today());
  const L = all.filter(x => _cpFilter === 'all' || (_cpFilter === 'due' ? ['expired', 'soon'].includes(x.state) : x.c.kind === _cpFilter));
  const holder = c => c.assetId ? (state.equipmentList || []).find(e => e.id === c.assetId)?.name : c.labourId ? (state.labourMaster || []).find(w => w.id === c.labourId)?.name : c.holder;
  const S = { expired: ['Expired', 'bad'], soon: ['Due soon', 'warn'], ok: ['Valid', 'ok'], none: ['No expiry', ''] };
  root.innerHTML = `<div class="sp"><header class="sp-head"><div><h2>Compliance</h2><small>Licences, policies, fitness and calibration certificates</small></div></header>
    <div class="cc-kpis"><div class="cc-kpi${all.some(x => x.state === 'expired') ? ' bad' : ''}"><small>Expired</small><b>${all.filter(x => x.state === 'expired').length}</b></div><div class="cc-kpi"><small>Due soon</small><b>${all.filter(x => x.state === 'soon').length}</b></div><div class="cc-kpi ok"><small>Valid</small><b>${all.filter(x => x.state === 'ok').length}</b></div></div>
    <div class="iv-bar"><label class="sp-f"><span>Show</span><select onchange="window._cpSet(this.value)"><option value="due"${_cpFilter === 'due' ? ' selected' : ''}>Expired & due soon</option><option value="all"${_cpFilter === 'all' ? ' selected' : ''}>All</option>${Q.COMPLIANCE_KINDS.map(k => `<option${_cpFilter === k ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></label></div>
    <div class="pr-actions"><button type="button" class="sp-btn" onclick="window._cpItem()">+ Add</button></div>
    ${L.length ? L.map(({ c, state: st, days }) => `<div class="sp-card"><div class="sp-card-t"><b>${esc(c.name || c.kind)}</b><span class="sp-badge ${S[st][1]}">${S[st][0]}${days != null && st !== 'ok' ? ` · ${days < 0 ? -days + 'd ago' : days + 'd'}` : ''}</span></div>
      <small>${esc(c.kind)}${c.ref ? ' · ' + esc(c.ref) : ''}${holder(c) ? ' · ' + esc(holder(c)) : ''}${c.projectId ? ' · 🏗 ' + esc(projName(c.projectId)) : ''}</small><small>Valid ${nice(c.issuedOn)} → <b>${nice(c.expiry)}</b>${(c.renewals || []).length ? ` · renewed ${c.renewals.length}×` : ''}</small>
      <div class="iv-acts"><button type="button" class="sp-btn sm" onclick="window._cpRenew('${c.id}')">Renew</button><button type="button" class="sp-btn sm ghost" onclick="window._cpItem('${c.id}')">Edit</button></div></div>`).join('')
    : `<div class="sp-empty"><b>${_cpFilter === 'due' ? 'Nothing expired or due' : 'Nothing here'}</b><p>Add licences (CLRA, BOCW), insurance policies, machine fitness, operator licences and calibration certificates to be reminded before they lapse.</p></div>`}</div>`;
}
window.renderCompliance = renderCompliance;
window._cpSet = f => { _cpFilter = f; renderCompliance(); };
const reCp = () => { saveAllData(); setTimeout(() => renderCompliance(), 0); };
window._cpItem = id => {
  const c = id ? arr('complianceItems').find(x => x.id === id) : null;
  modal(c ? 'Edit' : 'Add certificate / licence', `<div class="sp-form"><label class="sp-f"><span>Type</span><select id="cpK">${opts(Q.COMPLIANCE_KINDS, c?.kind || Q.COMPLIANCE_KINDS[0])}</select></label>
    <div class="sp-2"><label class="sp-f"><span>Name</span><input id="cpN" value="${esc(c?.name || '')}" placeholder="CLRA licence — Hazira"></label><label class="sp-f"><span>Number / ref.</span><input id="cpR" value="${esc(c?.ref || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Project (optional)</span><select id="cpP"><option value="">Company</option>${(state.projects || []).map(p => `<option value="${esc(p.id)}"${p.id === c?.projectId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="sp-f"><span>Machine (optional)</span><select id="cpE"><option value="">—</option>${(state.equipmentList || []).filter(e => !e.deleted).map(e => `<option value="${esc(e.id)}"${e.id === c?.assetId ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label></div>
    <div class="sp-2"><label class="sp-f"><span>Person (optional)</span><select id="cpW"><option value="">—</option>${(state.labourMaster || []).map(w => `<option value="${esc(w.id)}"${w.id === c?.labourId ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label><label class="sp-f"><span>Or holder / issuer</span><input id="cpH" value="${esc(c?.holder || '')}"></label></div>
    <div class="sp-2"><label class="sp-f"><span>Issued / valid from</span><input id="cpI" type="date" value="${esc(c?.issuedOn || '')}"></label><label class="sp-f"><span>Expiry *</span><input id="cpX" type="date" value="${esc(c?.expiry || '')}"></label></div>
    <label class="sp-f"><span>Remind days before</span><input id="cpD" type="number" min="1" value="${esc(c?.remindDays || 30)}"></label></div>`, 'Save', () => {
    if (!v('cpX')) return showToast('Enter the expiry date', 'warning');
    if (v('cpI') && v('cpX') < v('cpI')) return showToast('Expiry is before the start', 'error');
    const f = { kind: v('cpK'), name: v('cpN') || v('cpK'), ref: v('cpR'), projectId: v('cpP'), assetId: v('cpE'), labourId: v('cpW'), holder: v('cpH'), issuedOn: v('cpI'), expiry: v('cpX'), remindDays: N(v('cpD')) || 30 };
    if (c) { Object.assign(c, f); delete c.notifiedKey; touch(c); } else { const r = { id: uid('cmp'), renewals: [], ...f }; window.stampCreate?.(r); arr('complianceItems').push(r); }
    closeFormModal(); reCp(); showToast('Saved', 'success');
  });
};
window._cpRenew = id => {
  const c = arr('complianceItems').find(x => x.id === id); if (!c) return;
  modal(`Renew · ${c.name || c.kind}`, `<div class="sp-form"><p class="sp-note">Current: ${esc(c.ref || '')} valid to ${nice(c.expiry)}.</p><div class="sp-2"><label class="sp-f"><span>New expiry *</span><input id="cpNx" type="date"></label><label class="sp-f"><span>New number / ref.</span><input id="cpNr" value="${esc(c.ref || '')}"></label></div></div>`, 'Renew', () => {
    const err = Q.renew(c, { expiry: v('cpNx'), ref: v('cpNr'), on: today(), by: who() }); if (err) return showToast(err, 'error');
    touch(c); closeFormModal(); reCp(); showToast('Renewed', 'success');
  });
};
