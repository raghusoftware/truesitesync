/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Measurement Sheet core
 * ═══════════════════════════════════════════════════════════
 * The measurement-entry subsystem: project/BOQ context + smart
 * autocomplete, sheet create/save/load, custom columns, BBS (bar
 * bending schedule), and attachments — plus their shared private
 * state. Extracted from ui.js as one cohesive unit (this is the
 * keystone module). Navigation (switchView) reached via window.
 * ═══════════════════════════════════════════════════════════
 */

import { state, saveAllData, saveKey } from './state.js';
import { newBbsId, bbsRowHasData, bbsCalcRow, bbsFromSaved, bbsToSaved, pickBbs, bbsTotals } from './bbsDraft.js?v=1.0.0';
import { keepOnly } from './state.js';
import { showToast, getCurrencySymbol } from './utils.js';
import { BBS_UNIT_WEIGHTS } from './constants.js';
import { uploadExecMedia, openExecMedia, removeExecMedia } from './execMedia.js';

let _allSheetBoqItems = [];     // all BOQ items across all groups (unfiltered)
let _currentSheetBoqItems = []; // filtered BOQ items for current selection
const _BOQ_DD_MAX = 40;         // max BOQ suggestions rendered per keystroke (keeps typing snappy on 300+ item projects)

/** Build an initials prefix from a client/project name — "Nexcel Chemical" → "NC" */
function _sheetPrefixFromName(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'MS';
  const words = clean.split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w));
  let prefix;
  if (words.length >= 2) {
    // First letter of each word (Nexcel Chemical → NC)
    prefix = words.map(w => w.replace(/[^A-Za-z0-9]/g, '')[0] || '').join('').toUpperCase().slice(0, 4);
  } else {
    // Single word → first 3 letters (Nexcel → NEX)
    prefix = clean.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 3);
  }
  return prefix || 'MS';
}

/** Next ref in a project's ONE running series — client-prefixed NC/01, NC/02 …
 *  shared by BOTH measurement sheets AND DPRs (a Measurement gets NC/01, the next
 *  related DPR gets NC/02, and so on), counted PER PROJECT. Continues past deletions. */
function _nextProjectSeries(clientId, projId) {
  const client = (state.clients || []).find(c => c.id === clientId);
  const proj = (state.projects || []).find(p => p.id === projId);
  const name = client?.name || proj?.clientName || proj?.name || '';
  const prefix = _sheetPrefixFromName(name);
  const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\/(\\d+)$', 'i');
  let max = 0;
  const bump = numStr => { const m = re.exec(String(numStr || '').trim()); if (m) max = Math.max(max, parseInt(m[1], 10)); };
  (state.sheets || []).forEach(s => { if (!projId || s.projectId === projId) bump(s.sheetNum); });
  (state.dailyProgress || []).forEach(d => { if (!projId || d.projectId === projId) bump(d.dprNum); });
  return prefix + '/' + String(max + 1).padStart(2, '0');
}
if (typeof window !== 'undefined') window._nextProjectSeries = _nextProjectSeries;

/** Back-compat alias — measurement sheets draw from the shared per-project series. */
function _generateSheetNumber(clientId, projId) { return _nextProjectSeries(clientId, projId); }

/** Load project context into measurement form — auto-detect from currentProjectId */
function _loadSheetProjectContext(projId) {
  const proj = (state.projects || []).find(p => p.id === projId);
  console.log('[BOQ] Loading project context:', projId, 'found:', !!proj, 'boqs:', proj?.boqs?.length || 0, 'boqItems:', proj?.boqItems?.length || 0);
  // Build flat BOQ items with boqRef for multiple BOQ/PO support
  _allSheetBoqItems = [];
  if (proj?.boqs?.length) {
    proj.boqs.forEach(g => {
      console.log('[BOQ] Group:', g.name, 'items:', (g.items || []).length);
      (g.items || []).forEach((item, i) => {
        _allSheetBoqItems.push({ ...item, _boqRef: g.id + ':' + i, _boqGroupName: g.name || g.type, _boqGroupId: g.id });
      });
    });
  } else if (proj?.boqItems?.length) {
    _allSheetBoqItems = (proj.boqItems || []).map((item, i) => ({ ...item, _idx: i }));
  }
  console.log('[BOQ] Total items loaded:', _allSheetBoqItems.length);

  // Populate BOQ group selector dropdown
  const grpSel = document.getElementById('sheetBoqGroupSelect');
  if (grpSel) {
    grpSel.innerHTML = '<option value="all">All BOQ / PO Items</option>';
    if (proj?.boqs?.length) {
      proj.boqs.forEach(g => {
        const count = (g.items || []).length;
        grpSel.innerHTML += `<option value="${g.id}">${g.name || g.type} (${g.type}) — ${count} items</option>`;
      });
    }
  }

  // Apply filter (default: show all)
  _applyBoqGroupFilter();

  // Set hidden selects for backward compat
  const projSel = document.getElementById('sheetProjectSelect');
  if (projSel) projSel.value = projId || '';
  const clientSel = document.getElementById('sheetClientSelect');
  if (clientSel) {
    const client = (state.clients || []).find(c => c.projectId === projId);
    clientSel.value = client?.id || '';
  }

  // Update project info banner
  const nameEl = document.getElementById('sheetProjName');
  if (nameEl) nameEl.textContent = proj?.name || '—';
  const clientEl = document.getElementById('sheetProjClient');
  if (clientEl) clientEl.textContent = proj?.clientName || '—';
  const dotEl = document.getElementById('sheetProjDot');
  if (dotEl && proj?.color) dotEl.style.background = `linear-gradient(135deg,${proj.color},${proj.color}cc)`;

  // WO info — show from BOQ groups or fallback to project level
  const woNums = (proj?.boqs || []).map(g => g.woNumber).filter(Boolean).join(', ') || proj?.woNumber || '';
  const woNumEl = document.getElementById('sheetWONumber');
  if (woNumEl) woNumEl.textContent = woNums || 'No WO';
  const firstWO = (proj?.boqs || []).find(g => g.woDate) || proj;
  const woDateEl = document.getElementById('sheetWODate');
  if (woDateEl) woDateEl.textContent = firstWO?.woDate ? 'Date: ' + firstWO.woDate : '—';

  // Populate BBS linked item dropdown
  _populateBBSLinkedDropdown();

  // Auto-generate a client-prefixed sheet ref (e.g. NC/01) for a brand-new sheet only —
  // never overwrite a loaded sheet's number or one the user has already typed.
  const numEl = document.getElementById('sheetNum');
  if (numEl && !state.currentSheetId && !numEl.value.trim()) {
    const cId = document.getElementById('sheetClientSelect')?.value || '';
    numEl.value = _generateSheetNumber(cId, projId);
  }
}

function _populateBBSLinkedDropdown() {
  const sel = document.getElementById('bbsLinkedItem');
  if (!sel) return;
  const prev = sel.value; // preserve selection
  sel.innerHTML = '<option value="">— Select BOQ Item —</option>';
  _allSheetBoqItems.forEach((item, i) => {
    const ref = item._boqRef || String(i);
    sel.innerHTML += `<option value="${ref}">${item.code || ''} — ${(item.description || '').substring(0, 50)} [${item.uom || ''}]</option>`;
  });
  if (prev) sel.value = prev;
}

function _applyBoqGroupFilter() {
  const grpSel = document.getElementById('sheetBoqGroupSelect');
  const selectedGroup = grpSel?.value || 'all';
  if (selectedGroup === 'all') {
    _currentSheetBoqItems = [..._allSheetBoqItems];
  } else {
    _currentSheetBoqItems = _allSheetBoqItems.filter(item => item._boqGroupId === selectedGroup);
  }
  // Update count
  const countEl = document.getElementById('sheetBoqCount');
  if (countEl) countEl.textContent = _currentSheetBoqItems.length || '0';
}

export function onSheetBoqGroupChange() {
  _applyBoqGroupFilter();
  showToast(`Showing ${_currentSheetBoqItems.length} BOQ items`, 'info');
}

/** When project changes — legacy handler */
export function handleSheetProjectChange() {
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId;
  _loadSheetProjectContext(projId);
  const tableBody = document.getElementById('entryTableBody');
  if (tableBody && tableBody.rows.length === 0) addMoreEntries(5);
}

/** Close all open BOQ dropdowns */
export function closeBoqDropdowns() {
  document.querySelectorAll('.boq-dropdown').forEach(d => d.remove());
}

/** Show BOQ quick reference modal */
export function showBOQQuickRef() {
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId;
  const proj = (state.projects || []).find(p => p.id === projId);
  const allItems = _currentSheetBoqItems;
  if (!allItems.length) { showToast('No BOQ/PO items in this project', 'error'); return; }

  const usedQty = _calcUsedQtyPerBOQ(projId);

  let html = `<div id="boqQuickRefModal" style="position:fixed;top:0;left:0;right:0;bottom:0;z-index:100000;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;" onclick="if(event.target===this)this.remove()">
    <div style="background:#fff;border-radius:16px;width:90%;max-width:900px;max-height:85vh;overflow-y:auto;box-shadow:0 25px 60px rgba(0,0,0,.2);">
      <div class="px-5 py-3 border-b flex items-center justify-between" style="background:linear-gradient(135deg,#FDF1ED,#FBE7DF);border-radius:16px 16px 0 0;">
        <h4 class="text-sm font-extrabold text-slate-700">BOQ/PO — ${proj.name}</h4>
        <button onclick="document.getElementById('boqQuickRefModal').remove()" class="w-7 h-7 rounded-full bg-white text-slate-400 hover:text-red-500 flex items-center justify-center font-bold text-sm">✕</button>
      </div>
      <table class="w-full text-xs">
        <thead><tr style="background:#f8fafc;"><th class="px-3 py-2 text-left font-bold text-slate-500 border-b">Sr</th><th class="px-3 py-2 text-left font-bold text-slate-500 border-b">Source</th><th class="px-3 py-2 text-left font-bold text-slate-500 border-b">Code</th><th class="px-3 py-2 text-left font-bold text-slate-500 border-b">Description</th><th class="px-3 py-2 text-center font-bold text-slate-500 border-b">UOM</th><th class="px-3 py-2 text-right font-bold text-slate-500 border-b">Qty</th><th class="px-3 py-2 text-right font-bold text-slate-500 border-b">Used</th><th class="px-3 py-2 text-right font-bold text-slate-500 border-b">Balance</th><th class="px-3 py-2 text-right font-bold text-slate-500 border-b">Rate</th></tr></thead>
        <tbody>`;
  allItems.forEach((item, i) => {
    const refKey = item._boqRef || String(i);
    const used = usedQty[refKey] || usedQty[i] || 0;
    const bal = (item.qty || 0) - used;
    const balColor = bal <= 0 ? 'color:#ef4444;' : bal < (item.qty || 0) * 0.2 ? 'color:#f59e0b;' : 'color:#ef8420;';
    html += `<tr style="${i % 2 ? 'background:#fafbfc;' : ''}">
      <td class="px-3 py-2 text-center text-slate-400 font-bold border-b">${i + 1}</td>
      <td class="px-3 py-2 text-[9px] font-bold border-b" style="color:#6366f1">${item._boqGroupName || 'BOQ'}</td>
      <td class="px-3 py-2 font-mono font-bold text-blue-700 border-b">${item.code || ''}</td>
      <td class="px-3 py-2 font-semibold text-slate-700 border-b">${item.description || ''}</td>
      <td class="px-3 py-2 text-center text-slate-500 font-bold border-b">${item.uom || ''}</td>
      <td class="px-3 py-2 text-right font-bold text-slate-700 border-b">${(item.qty || 0).toLocaleString('en-IN')}</td>
      <td class="px-3 py-2 text-right font-bold text-slate-500 border-b">${used ? used.toLocaleString('en-IN', {maximumFractionDigits:2}) : '0'}</td>
      <td class="px-3 py-2 text-right font-extrabold border-b" style="${balColor}">${bal.toLocaleString('en-IN', {maximumFractionDigits:2})}</td>
      <td class="px-3 py-2 text-right font-bold text-slate-600 border-b">${getCurrencySymbol()}${(item.rate || 0).toLocaleString('en-IN')}</td>
    </tr>`;
  });
  html += `</tbody></table></div></div>`;
  document.body.insertAdjacentHTML('beforeend', html);
}

/** Calculate used quantities per BOQ index from all sheets in this project */
function _calcUsedQtyPerBOQ(projId) {
  const used = {};
  (state.sheets || []).filter(s => s.projectId === projId).forEach(sheet => {
    (sheet.entries || []).forEach(e => {
      if (e.boqIndex !== undefined && e.boqIndex !== null && e.boqIndex !== '') {
        const idx = parseInt(e.boqIndex);
        used[idx] = (used[idx] || 0) + (parseFloat(e.qty) || 0);
      }
    });
  });
  return used;
}

/** Searchable BOQ dropdown on measurement row item input */
export function onMeasureItemInput(input) {
  closeBoqDropdowns();
  const val = input.value.trim().toLowerCase();
  if (!_currentSheetBoqItems.length) {
    // Try loading context if not loaded yet
    if (state.currentProjectId) {
      _loadSheetProjectContext(state.currentProjectId);
    }
    if (!_currentSheetBoqItems.length) {
      if (val) {
        const dd = document.createElement('div');
        dd.className = 'boq-dropdown';
        dd.innerHTML = '<div class="boq-dd-empty" style="padding:12px;font-size:11px;color:#94a3b8;">No BOQ items in this project.<br>Add BOQ items in Project Settings first.</div>';
        _positionDropdown(dd, input);
      }
      return;
    }
  }
  if (!val) return;

  // Always read the CURRENT array (not a stale reference)
  const items = _currentSheetBoqItems;

  // Get used quantities
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId;
  const usedQty = _calcUsedQtyPerBOQ(projId);

  // Filter by typed text
  const matches = items.map((item, idx) => ({ ...item, _idx: idx }))
    .filter(item => {
      return (item.code || '').toLowerCase().includes(val) ||
             (item.description || '').toLowerCase().includes(val);
    });

  if (!matches.length) {
    const dd = document.createElement('div');
    dd.className = 'boq-dropdown';
    dd.innerHTML = '<div class="boq-dd-empty">No matching BOQ items</div>';
    _positionDropdown(dd, input);
    return;
  }

  // Exact code match → fill the description/UOM straight away, no click needed.
  // A partial code (e.g. "PC" while codes are "PCC1"/"PCC2") still just lists.
  const exact = matches.filter(it => (it.code || '').toLowerCase() === val);
  if (exact.length === 1) {
    _fillRowDescFromBOQ(input.closest('tr'), exact[0]);
    if (matches.length === 1) { closeBoqDropdowns(); return; } // nothing left to pick
  }

  const dd = document.createElement('div');
  dd.className = 'boq-dropdown';
  // Cap how many suggestions we render — building hundreds of DOM nodes on every
  // keystroke (projects can have 300+ BOQ items) makes typing feel frozen.
  const shown = matches.slice(0, _BOQ_DD_MAX);
  dd.innerHTML = `<div class="boq-dd-header">BOQ Items — ${matches.length} match${matches.length > 1 ? 'es' : ''}${matches.length > shown.length ? ' · keep typing to narrow' : ''}</div>`;
  shown.forEach(item => {
    const refKey = item._boqRef || String(item._idx);
    const used = usedQty[refKey] || usedQty[item._idx] || 0;
    const bal = (item.qty || 0) - used;
    const balColor = bal <= 0 ? '#ef4444' : bal < (item.qty || 0) * 0.2 ? '#f59e0b' : '#ef8420';
    const div = document.createElement('div');
    div.className = 'boq-dd-item';
    const groupLabel = item._boqGroupName ? `<span class="dd-group" style="color:#6366f1;font-size:9px;font-weight:700;">[${item._boqGroupName}]</span> ` : '';
    div.innerHTML = `
      ${groupLabel}<span class="dd-code">${item.code || '—'}</span>
      <span class="dd-desc">${item.description || ''}</span>
      <span class="dd-uom">${item.uom || ''}</span>
      <span class="dd-bal" style="color:${balColor}">Bal: ${bal.toLocaleString('en-IN', {maximumFractionDigits:2})}</span>`;
    div.onclick = () => _selectBOQItemFromRow(input.closest('tr'), item);
    dd.appendChild(div);
  });
  _positionDropdown(dd, input);
}

function _positionDropdown(dd, input) {
  // Append to the fullscreen sheet if active, otherwise body
  const sheet = document.querySelector('.fullscreen-sheet');
  const container = sheet || document.body;
  container.appendChild(dd);

  const rect = input.getBoundingClientRect();
  const GAP = 8;
  const ddW = dd.offsetWidth || 260;
  const vw = document.documentElement.clientWidth;
  // Keep the dropdown inside the viewport: if anchoring at the button's left
  // would push its right edge off-screen, shift left so it fits (right-align).
  let vpLeft = rect.left;
  if (vpLeft + ddW > vw - GAP) vpLeft = Math.max(GAP, vw - GAP - ddW);
  if (sheet) {
    // Inside fullscreen sheet — use viewport-relative positioning with fixed
    dd.style.position = 'fixed';
    dd.style.top = (rect.bottom + 2) + 'px';
    dd.style.left = vpLeft + 'px';
    dd.style.maxWidth = (vw - 2 * GAP) + 'px';
    dd.style.zIndex = '100000';
  } else {
    dd.style.position = 'absolute';
    dd.style.top = (rect.bottom + window.scrollY + 2) + 'px';
    dd.style.left = (vpLeft + window.scrollX) + 'px';
    dd.style.maxWidth = (vw - 2 * GAP) + 'px';
  }
}

/** Searchable BOQ dropdown on measurement row description input */
export function onMeasureDescInput(input) {
  closeBoqDropdowns();
  const val = input.value.trim().toLowerCase();
  if (!_currentSheetBoqItems.length) {
    if (state.currentProjectId) {
      _loadSheetProjectContext(state.currentProjectId);
    }
    if (!_currentSheetBoqItems.length) {
      if (val) {
        const dd = document.createElement('div');
        dd.className = 'boq-dropdown';
        dd.innerHTML = '<div class="boq-dd-empty" style="padding:12px;font-size:11px;color:#94a3b8;">No BOQ items in this project.<br>Add BOQ items in Project Settings first.</div>';
        _positionDropdown(dd, input);
      }
      return;
    }
  }
  if (!val) return;

  const items = _currentSheetBoqItems;
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId;
  const usedQty = _calcUsedQtyPerBOQ(projId);

  const matches = items.map((item, idx) => ({ ...item, _idx: idx }))
    .filter(item => {
      return (item.description || '').toLowerCase().includes(val) ||
             (item.code || '').toLowerCase().includes(val);
    });

  if (!matches.length) {
    const dd = document.createElement('div');
    dd.className = 'boq-dropdown';
    dd.innerHTML = '<div class="boq-dd-empty">No matching BOQ items</div>';
    _positionDropdown(dd, input);
    return;
  }

  const dd = document.createElement('div');
  dd.className = 'boq-dropdown';
  // Cap how many suggestions we render — building hundreds of DOM nodes on every
  // keystroke (projects can have 300+ BOQ items) makes typing feel frozen.
  const shown = matches.slice(0, _BOQ_DD_MAX);
  dd.innerHTML = `<div class="boq-dd-header">BOQ Items — ${matches.length} match${matches.length > 1 ? 'es' : ''}${matches.length > shown.length ? ' · keep typing to narrow' : ''}</div>`;
  shown.forEach(item => {
    const refKey = item._boqRef || String(item._idx);
    const used = usedQty[refKey] || usedQty[item._idx] || 0;
    const bal = (item.qty || 0) - used;
    const balColor = bal <= 0 ? '#ef4444' : bal < (item.qty || 0) * 0.2 ? '#f59e0b' : '#ef8420';
    const div = document.createElement('div');
    div.className = 'boq-dd-item';
    const groupLabel = item._boqGroupName ? `<span class="dd-group" style="color:#6366f1;font-size:9px;font-weight:700;">[${item._boqGroupName}]</span> ` : '';
    div.innerHTML = `
      ${groupLabel}<span class="dd-code">${item.code || '—'}</span>
      <span class="dd-desc">${item.description || ''}</span>
      <span class="dd-uom">${item.uom || ''}</span>
      <span class="dd-bal" style="color:${balColor}">Bal: ${bal.toLocaleString('en-IN', {maximumFractionDigits:2})}</span>`;
    div.onclick = () => _selectBOQItemFromRow(input.closest('tr'), item);
    dd.appendChild(div);
  });
  _positionDropdown(dd, input);
}

/** Fill measurement row when a BOQ item is selected (works from any input in the row) */
/**
 * Fill a measurement row's description / UOM / BOQ-ref from a BOQ item, WITHOUT
 * touching the code input — used for live auto-fill while the user is still
 * typing the code, so the caret doesn't jump. Does not close the dropdown.
 */
function _fillRowDescFromBOQ(tr, item) {
  if (!tr) return;
  const descInput = tr.querySelector('.desc-input');
  if (descInput) descInput.value = item.description || '';
  const uomInput = tr.querySelector('.uom-input');
  if (uomInput) uomInput.value = item.uom || '';
  const uomDisplay = tr.querySelector('.uom-display');
  if (uomDisplay) uomDisplay.textContent = item.uom || '—';
  const boqIdxInput = tr.querySelector('.boq-index-input');
  if (boqIdxInput) boqIdxInput.value = item._boqRef || item._idx;
}

function _selectBOQItemFromRow(tr, item) {
  closeBoqDropdowns();
  if (!tr) return;

  // Set code field
  const codeInput = tr.querySelector('.code-input');
  if (codeInput) codeInput.value = item.code || '';

  // Set description
  const descInput = tr.querySelector('.desc-input');
  if (descInput) descInput.value = item.description || '';

  // Set UOM
  const uomInput = tr.querySelector('.uom-input');
  if (uomInput) uomInput.value = item.uom || '';
  const uomDisplay = tr.querySelector('.uom-display');
  if (uomDisplay) uomDisplay.textContent = item.uom || '—';

  // Set BOQ ref for tracking (use boqRef for multi-BOQ, fallback to flat index)
  const boqIdxInput = tr.querySelector('.boq-index-input');
  if (boqIdxInput) boqIdxInput.value = item._boqRef || item._idx;
}

/** Auto-load current project context into measurement form */
function _ensureSheetProjectContext() {
  const projId = state.currentProjectId;
  console.log('[BOQ] _ensureSheetProjectContext, projId:', projId);
  if (projId) {
    _loadSheetProjectContext(projId);
  } else {
    console.warn('[BOQ] No currentProjectId — BOQ auto-suggestion will not work');
  }
}

export function hideAutocomplete() {
  document.getElementById('autocomplete-list').classList.add('hide');
}

export function createNewSheet() {
  // Check if current sheet has unsaved data
  const tbody = document.getElementById('entryTableBody');
  const hasData = tbody && Array.from(tbody.rows).some(r => {
    const code = r.querySelector('.code-input')?.value || '';
    const desc = r.querySelector('.desc-input')?.value || '';
    return code || desc;
  });

  if (hasData) {
    const statusText = document.getElementById('sheetStatusText')?.textContent || '';
    const isUnsaved = statusText.toLowerCase().includes('unsaved') || !state.currentSheetId;
    const choice = confirm(
      isUnsaved
        ? 'You have unsaved entries in the current sheet.\n\nClick OK to save first, or Cancel to discard and create a new sheet.'
        : 'Create a new measurement sheet?\n\nClick OK to proceed.'
    );
    if (isUnsaved && choice) {
      saveEntries();
      showToast('Sheet saved before creating new one', 'success');
    }
    if (isUnsaved && !choice) {
      // User chose to discard — proceed to new sheet
    }
    if (!isUnsaved && !choice) {
      return; // User cancelled on a saved sheet
    }
  }

  _bbsFlush();
  state.currentSheetId = null;
  document.getElementById('sheetClientSelect').value = '';
  document.getElementById('sheetNum').value = '';
  document.getElementById('sheetArea').value = '';
  document.getElementById('sheetStatusText').textContent = 'New Unsaved Sheet';
  document.getElementById('entryTableBody').innerHTML = '';
  measResetUndo();
  document.getElementById('btnGenerateAbstract')?.classList.add('hide');
  document.getElementById('exportControls')?.classList.add('hide');
  document.getElementById('bbsSection')?.classList.remove('hide');
  _startBBSForNewSheet();
  document.getElementById('attachmentsSection')?.classList.remove('hide');
  _customColumns = [];
  _colHeaderLabels = { ..._DEF_COL_LABELS };
  _applyColHeaderLabels();
  _rebuildTableColumns();
  _allSheetBoqItems = [];
  _currentSheetBoqItems = [];
  _ensureSheetProjectContext();
  addMoreEntries(5);
  renderGroupedEntry([]);   // build the grouped view too (toggle-able)
  setEntryMode('classic');  // open in Classic view by default
  window.switchView('entrySheet');
}

/** Entries reduced to what the user typed, for "has anything changed since the last save?". */
function _entrySig(list) {
  return JSON.stringify((list || []).map(e => [e.code, e.description, e.uom, e.boqIndex, e.nos, e.l, e.b, e.h, Number(e.qty) || 0, e.remarks, e.customData || null]
    .map(v => (v === undefined || v === null) ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)))));
}
/** Unsaved measurement typing in the open sheet (BBS saves itself; a new sheet's bars count). */
function _sheetDirty() {
  const isNew = !state.currentSheetId;
  const entries = _collectEntries();
  if (isNew) return entries.length > 0 || _bbs.some(bbsRowHasData);
  const s = (state.sheets || []).find(x => x.id === state.currentSheetId);
  if (!s) return entries.length > 0;
  return _entrySig(entries) !== _entrySig(s.entries);
}

/**
 * Leave the open sheet for the Measurement List — the ✕ button, the app-bar Back and the
 * Android / browser Back all come here. Pending BBS is written first; unsaved measurement
 * typing is offered for saving. Lands on the list as a Back step (no history entry), so
 * Back on the list goes on up to the project menu.
 */
export function confirmCloseSheet() {
  closeBoqDropdowns();
  document.querySelectorAll('[style*="z-index:100000"]').forEach(el => el.remove());
  _bbsFlush();
  const isNew = !state.currentSheetId;
  if (_sheetDirty()) {
    const choice = confirm('You have unsaved data in this sheet.\n\nClick OK to Save & Close, or Cancel to discard and close.');
    if (choice) {
      const before = state.sheets.length, stamp = (state.sheets.find(x => x.id === state.currentSheetId) || {}).updatedAt;
      saveEntries();
      // saveEntries refused (no project, empty sheet…) → stay on the sheet so nothing is lost.
      const after = state.sheets.find(x => x.id === state.currentSheetId);
      if (isNew ? state.sheets.length === before : (!after || after.updatedAt === stamp)) return false;
      showToast('Sheet saved', 'success');
    } else if (isNew) {
      _bbsSetDraft('new', null); _bbs = [];
    }
  }
  window.__navBack = true;
  window.switchView('measurementListView');
  return true;
}
if (typeof window !== 'undefined') window._leaveSheet = confirmCloseSheet;

export function handleSheetClientChange() {
  // Legacy compat — now handled by handleSheetProjectChange
  const tableBody = document.getElementById('entryTableBody');
  if (tableBody.rows.length === 0) addMoreEntries(5);
}

// ═══════ CUSTOM COLUMNS ═══════
let _customColumns = []; // [{id, name, type, position, calc}]

// ── Editable built-in dimension headers (Nos / L / B / H) ──────────
// The user can rename these per sheet; the label is persisted on the sheet and
// reflected in the PDF/Excel exports. Values default to the classic labels.
const _DEF_COL_LABELS = { nos: 'Nos', l: 'L', b: 'B', h: 'H' };
let _colHeaderLabels = { ..._DEF_COL_LABELS };
export function getColumnLabels() { return { ..._colHeaderLabels }; }
function _applyColHeaderLabels() {
  document.querySelectorAll('#entryTableHead [data-hdr]').forEach(el => {
    const k = el.getAttribute('data-hdr');
    if (_colHeaderLabels[k] != null) el.textContent = _colHeaderLabels[k];
  });
}
window._measHdrEdit = function (key, el) {
  if (!(key in _DEF_COL_LABELS)) return;
  const txt = (el.textContent || '').trim();
  _colHeaderLabels[key] = txt || _DEF_COL_LABELS[key];
};

// Position order map — columns before Qty are dimensions (multiply into Qty)
const _COL_ORDER = { 'after-nos': 3.5, 'after-l': 4.5, 'after-b': 5.5, 'after-h': 6.5, 'after-qty': 8.5, 'after-remarks': 9.5 };
const _COL_LABELS = { 'after-nos': 'After Nos', 'after-l': 'After L', 'after-b': 'After B', 'after-h': 'After H', 'after-qty': 'After Qty', 'after-remarks': 'After Remarks' };
function _isDimensionCol(col) { return (_COL_ORDER[col.position] || 9.5) < 8; }
// Whether a custom column multiplies into Qty. Explicit `calc` flag wins; older
// saved columns (no flag) fall back to the position-based rule for compatibility.
function _colCalc(col) { return typeof col.calc === 'boolean' ? col.calc : _isDimensionCol(col); }

// Reference cell class for each position
const _POS_REF_CLASS = { 'after-nos': '.nos-input', 'after-l': '.l-input', 'after-b': '.b-input', 'after-h': '.h-input', 'after-qty': '.qty-input', 'after-remarks': '.remarks-input' };
const _POS_REF_HEADER = { 'after-nos': 'Nos', 'after-l': 'L', 'after-b': 'B', 'after-h': 'H', 'after-qty': 'Qty', 'after-remarks': 'Remarks' };

export function getCustomColumns() { return _customColumns; }

export function openCustomColumnsModal() {
  document.getElementById('customColumnsModal').classList.remove('hidden');
  _renderCustomColList();
}

export function closeCustomColumnsModal() {
  document.getElementById('customColumnsModal').classList.add('hidden');
}

function _renderCustomColList() {
  const container = document.getElementById('customColList');
  if (!_customColumns.length) {
    container.innerHTML = '<p class="text-xs text-slate-400 text-center py-3">No custom columns added yet.</p>';
    return;
  }
  container.innerHTML = _customColumns.map((col, i) => {
    const isDim = _colCalc(col);
    const badge = isDim
      ? '<span class="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-bold" title="Multiplies into Qty">✖ CALC</span>'
      : '<span class="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-bold" title="Plain data — never multiplied">DATA</span>';
    return `<div class="flex items-center gap-2 p-2 bg-slate-50 rounded border">
      <span class="flex-1 font-bold text-sm text-slate-700">${col.name}</span>
      ${badge}
      <span class="text-[10px] text-slate-400">${_COL_LABELS[col.position] || col.position}</span>
      <span class="text-xs text-slate-400 uppercase">${col.type}</span>
      <button onclick="removeCustomColumn(${i})" class="text-red-400 hover:text-red-600 font-bold text-sm px-2">✕</button>
    </div>`;
  }).join('');
}

export function addCustomColumn() {
  const nameInput = document.getElementById('newCustomColName');
  const typeSelect = document.getElementById('newCustomColType');
  const posSelect = document.getElementById('newCustomColPosition');
  const name = nameInput.value.trim();
  if (!name) return showToast('Enter a column name', 'error');
  if (_customColumns.some(c => c.name.toLowerCase() === name.toLowerCase())) return showToast('Column already exists', 'error');
  const calcEl = document.getElementById('newCustomColCalc');
  const col = { id: 'cc_' + Date.now(), name, type: typeSelect.value, position: posSelect.value, calc: !!(calcEl && calcEl.checked) };
  _customColumns.push(col);
  _customColumns.sort((a, b) => (_COL_ORDER[a.position] || 9.5) - (_COL_ORDER[b.position] || 9.5));
  nameInput.value = '';
  if (calcEl) calcEl.checked = false;
  _renderCustomColList();
  _rebuildTableColumns();
}

export function removeCustomColumn(index) {
  _customColumns.splice(index, 1);
  _renderCustomColList();
  _rebuildTableColumns();
}

function _findRefCell(row, position, isHeader) {
  if (isHeader) {
    const label = _POS_REF_HEADER[position];
    const ths = row.querySelectorAll('th');
    for (const th of ths) {
      if (th.textContent.trim() === label) return th;
    }
    // Also check previous custom columns at same or earlier position
    return row.lastElementChild.previousElementSibling || row.lastElementChild;
  }
  const cls = _POS_REF_CLASS[position];
  const input = row.querySelector(cls);
  return input ? input.closest('td') : null;
}

function _rebuildTableColumns() {
  const thead = document.getElementById('entryTableHead');
  const headerRow = thead.querySelector('tr');
  headerRow.querySelectorAll('[data-custom]').forEach(th => th.remove());

  const tbody = document.getElementById('entryTableBody');
  Array.from(tbody.rows).forEach(tr => {
    tr.querySelectorAll('[data-custom]').forEach(td => td.remove());
  });

  // Insert sorted custom columns at correct positions
  _customColumns.forEach(col => {
    const isDim = _colCalc(col);
    const inputClass = isDim ? 'custom-dim-input' : 'custom-col-input';

    // Header
    const refTh = _findRefCell(headerRow, col.position, true);
    const th = document.createElement('th');
    th.className = isDim
      ? 'p-2 text-center text-xs font-bold text-green-700 uppercase border bg-green-50'
      : 'p-2 text-center text-xs font-bold text-yellow-700 uppercase border bg-yellow-50';
    th.setAttribute('data-custom', col.id);
    th.textContent = col.name;
    if (refTh && refTh.nextSibling) headerRow.insertBefore(th, refTh.nextSibling);
    else headerRow.appendChild(th);

    // Body rows
    Array.from(tbody.rows).forEach(tr => {
      const refTd = _findRefCell(tr, col.position, false);
      const td = document.createElement('td');
      td.className = 'p-1 border';
      td.setAttribute('data-custom', col.id);
      const oninput = isDim ? ' oninput="calcQty(this)"' : '';
      td.innerHTML = `<input type="${col.type}" class="table-input ${inputClass}" data-col-id="${col.id}"${oninput}>`;
      if (refTd && refTd.nextSibling) tr.insertBefore(td, refTd.nextSibling);
      else tr.insertBefore(td, tr.lastElementChild);
    });
  });
}

function _buildCustomCellsForPosition(position, entryData) {
  return _customColumns.filter(col => col.position === position).map(col => {
    const isDim = _colCalc(col);
    const inputClass = isDim ? 'custom-dim-input' : 'custom-col-input';
    const val = entryData?.customData?.[col.id] || '';
    const oninput = isDim ? ' oninput="calcQty(this)"' : '';
    return `<td class="p-1 border" data-custom="${col.id}"><input type="${col.type}" class="table-input ${inputClass}" data-col-id="${col.id}" value="${val}"${oninput}></td>`;
  }).join('');
}

function _buildRowHTML(hasBOQ, e) {
  const v = e || {};
  return `<td class="p-1 border relative" data-label="Code">
      <input type="text" class="table-input code-input font-mono uppercase font-bold text-blue-700" autocomplete="off" placeholder="${hasBOQ ? 'Type code...' : 'Code'}" value="${v.code || ''}" oninput="onMeasureItemInput(this)">
      <input type="hidden" class="boq-index-input" value="${v.boqIndex ?? ''}">
      <input type="hidden" class="item-id-input" value="${v.itemId || ''}">
    </td>
    <td class="p-1 border" data-label="Description">
      <input type="text" class="table-input desc-input font-semibold text-slate-700" placeholder="${hasBOQ ? 'Type description...' : 'Item description'}" value="${v.description || ''}" autocomplete="off" oninput="onMeasureDescInput(this)">
      <input type="hidden" class="uom-input" value="${v.uom || ''}">
    </td>
    <td class="p-1 border text-center" data-label="Unit"><span class="text-xs font-bold text-slate-500 uom-display">${v.uom || '—'}</span></td>
    <td class="p-1 border" data-label="Nos"><input type="number" class="table-input nos-input" value="${v.nos || ''}" oninput="calcQty(this)"></td>
    ${_buildCustomCellsForPosition('after-nos', v)}
    <td class="p-1 border" data-label="Length"><input type="number" class="table-input l-input" value="${v.l || ''}" oninput="calcQty(this)"></td>
    ${_buildCustomCellsForPosition('after-l', v)}
    <td class="p-1 border" data-label="Breadth"><input type="number" class="table-input b-input" value="${v.b || ''}" oninput="calcQty(this)"></td>
    ${_buildCustomCellsForPosition('after-b', v)}
    <td class="p-1 border" data-label="Height"><input type="number" class="table-input h-input" value="${v.h || ''}" oninput="calcQty(this)"></td>
    ${_buildCustomCellsForPosition('after-h', v)}
    <td class="p-1 border bg-slate-50" data-label="Quantity"><input type="text" class="table-input qty-input font-bold text-blue-700 text-lg" value="${_fmtMeasQty(v.qty)}" readonly></td>
    ${_buildCustomCellsForPosition('after-qty', v)}
    <td class="p-1 border" data-label="Remarks"><input type="text" class="table-input remarks-input text-slate-500" value="${v.remarks || ''}"></td>
    ${_buildCustomCellsForPosition('after-remarks', v)}
    <td class="p-1 border text-center" data-label=""><button onclick="window._measRowDelete(this)" title="Delete row (undoable)" class="text-red-400 hover:bg-red-50 px-2 py-1 rounded font-bold" style="font-size:16px;line-height:1;">🗑</button></td>`;
}

export function addMoreEntries(count = 1) {
  const tbody = document.getElementById('entryTableBody');
  if (!tbody) return 0;                 // never let a missing table spin a caller
  const n = Math.max(0, count | 0);
  const hasBOQ = _currentSheetBoqItems.length > 0;
  let added = 0;
  for (let i = 0; i < n; i++) {
    const tr = document.createElement('tr');
    tr.innerHTML = _buildRowHTML(hasBOQ);
    tbody.appendChild(tr);
    added++;
  }
  return added;
}

/** Top the measurement table up to at least `min` blank rows (bounded — never
 *  loops waiting on a side-effect, so it can't freeze the app). */
function _ensureMinRows(min = 5) {
  const tbody = document.getElementById('entryTableBody');
  if (!tbody) return;
  const need = min - tbody.rows.length;
  if (need > 0) addMoreEntries(need);
}

// ── Undo for the measurement entry table ──────────────────────
// Snapshot the table (with live input values baked into attributes) before any
// destructive action, so a deleted row / cleared column can be restored intact.
let _measUndoStack = [];
function _measSnapshot() {
  const tbody = document.getElementById('entryTableBody');
  if (!tbody) return null;
  const clone = tbody.cloneNode(true);
  const live = tbody.querySelectorAll('input, textarea, select');
  const cl = clone.querySelectorAll('input, textarea, select');
  live.forEach((el, i) => {
    const c = cl[i]; if (!c) return;
    if (el.tagName === 'SELECT') { Array.from(c.options).forEach(o => o.removeAttribute('selected')); if (el.selectedIndex >= 0 && c.options[el.selectedIndex]) c.options[el.selectedIndex].setAttribute('selected', ''); }
    else if (el.type === 'checkbox' || el.type === 'radio') { el.checked ? c.setAttribute('checked', '') : c.removeAttribute('checked'); }
    else if (el.tagName === 'TEXTAREA') { c.textContent = el.value; }
    else { c.setAttribute('value', el.value); }
  });
  return clone.innerHTML;
}
export function measResetUndo() { _measUndoStack = []; _measUpdateUndoBtn(); }
window.measResetUndo = measResetUndo;
window._measPushUndo = function () {
  const snap = _measSnapshot();
  if (snap == null) return;
  _measUndoStack.push(snap);
  if (_measUndoStack.length > 40) _measUndoStack.shift();
  _measUpdateUndoBtn();
};
window._measRowDelete = function (btn) {
  window._measPushUndo();
  const tr = btn.closest('tr'); if (tr) tr.remove();
};
window._measUndo = function () {
  const tbody = document.getElementById('entryTableBody');
  if (!tbody) return;
  if (!_measUndoStack.length) { if (window.showToast) showToast('Nothing to undo', 'info'); return; }
  tbody.innerHTML = _measUndoStack.pop();
  _measUpdateUndoBtn();
  if (window.showToast) showToast('Undo — restored', 'success');
};
function _measUpdateUndoBtn() {
  const b = document.getElementById('measUndoBtn');
  if (!b) return;
  const has = _measUndoStack.length > 0;
  b.disabled = !has; b.style.opacity = has ? '1' : '.45'; b.style.cursor = has ? 'pointer' : 'not-allowed';
  b.title = has ? `Undo last change (${_measUndoStack.length})` : 'Nothing to undo';
}
window._measUpdateUndoBtn = _measUpdateUndoBtn;

/**
 * Recipe-based inventory auto-consume for a measurement sheet (classic OR the
 * DPR / Record-Work running sheet). Removes this sheet's prior CONSUME rows and
 * re-creates them: for every BOQ item measured, each recipe ingredient is consumed
 * = measured qty × per-unit qty × (1 + wastage%). Recipes may be keyed by client
 * or project id, so all likely keys are tried. Returns the number of CONSUME rows.
 */
export function rebuildSheetConsumption(sheet) {
  if (!sheet || !sheet.id) return 0;
  const sheetId = sheet.id, cId = sheet.clientId || '', projId = sheet.projectId || '';
  const sNum = sheet.sheetNum || '', date = sheet.date || new Date().toISOString().split('T')[0];
  if (!Array.isArray(state.inventoryTx)) state.inventoryTx = [];
  keepOnly('inventoryTx', tx => tx.refSheetId !== sheetId);

  const grouped = {};
  (sheet.entries || []).forEach(e => { const q = parseFloat(e.qty) || 0; if (e.code && q > 0) grouped[e.code] = (grouped[e.code] || 0) + q; });

  const candKeys = [];
  if (cId) candKeys.push(cId);
  if (projId) candKeys.push(projId);
  const projClient = (state.clients || []).find(c => c.projectId === projId);
  if (projClient?.id && !candKeys.includes(projClient.id)) candKeys.push(projClient.id);
  const findRecipe = (code) => { for (const k of candKeys) if (state.recipes?.[k]?.[code]) return state.recipes[k][code]; return null; };

  let count = 0;
  for (const code in grouped) {
    const recipe = findRecipe(code);
    if (!recipe) continue;
    (recipe.ingredients || []).forEach(ing => {
      const consumedQty = grouped[code] * (parseFloat(ing.qty) || 0) * (1 + ((ing.wastage || 0) / 100));
      if (!(consumedQty > 0)) return;
      const pTx = state.inventoryTx.filter(t => t.rawMaterialId === ing.rawMatId && t.type === 'IN' && t.rate > 0).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
      state.inventoryTx.push({
        id: 'tx_c_' + Date.now() + Math.random().toString(36).substr(2, 5),
        date, siteId: pTx ? pTx.siteId : cId, type: 'CONSUME',
        rawMaterialId: ing.rawMatId, qty: consumedQty, rate: pTx ? pTx.rate : 0,
        ref: `Auto-Consumed for ${code} (Sheet: ${sNum})`, refSheetId: sheetId
      });
      count++;
    });
  }
  return count;
}
if (typeof window !== 'undefined') window.rebuildSheetConsumption = rebuildSheetConsumption;

export function saveEntries() {
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId || '';
  const cId = document.getElementById('sheetClientSelect')?.value || '';
  if (!projId && !cId) return showToast('Please open a project first', 'error');
  const sNum = document.getElementById('sheetNum').value.trim() || _generateSheetNumber(cId, projId);
  const entries = _collectEntries();
  _bbsPending = false; clearTimeout(_bbsTimer);
  const bbsRows = _readBBSData();
  // Steel alone is a valid sheet (BBS first, measurements later).
  if (entries.length === 0 && !bbsRows.length) return showToast('Sheet is empty', 'error');

  const _prev = state.currentSheetId ? state.sheets.find(s => s.id === state.currentSheetId) : null;
  let isBilled = false; let linkedAbstract = null;
  if (_prev && _prev.isBilled) { isBilled = _prev.isBilled; linkedAbstract = _prev.linkedAbstract; }

  // ── Attribution & review tracking ──
  const _me = (typeof window.getCurrentUser === 'function') ? window.getCurrentUser() : null;
  const _meName = _me?.name || _me?.email || 'Unknown';
  const _meId = _me?.id || _me?.supabaseId || '';
  const _isManager = typeof window.canBillToAbstract === 'function' ? window.canBillToAbstract() : false;
  let createdBy = _prev?.createdBy || '', createdById = _prev?.createdById || '';
  let reviewedBy = _prev?.reviewedBy || '', reviewedAt = _prev?.reviewedAt || '', status = _prev?.status || '';
  const locked = !!_prev?.locked, verifiedBy = _prev?.verifiedBy || '', verifiedAt = _prev?.verifiedAt || '';
  // A Verified & locked sheet can only be saved by a manager (Project Manager /
  // Admin). Regular users are blocked (the UI also disables the inputs).
  if (locked && !_isManager) { showToast('This measurement is Verified & locked. Only a Project Manager can edit it.', 'error'); return; }
  if (!createdBy) { createdBy = _meName; createdById = _meId; }   // first save = the uploader
  // A manager (Project Manager / Admin) editing someone else's existing sheet marks it Reviewed.
  if (_prev && _isManager && _meId && _meId !== createdById) {
    reviewedBy = _meName; reviewedAt = new Date().toISOString(); status = 'Reviewed';
  }

  const data = {
    id: state.currentSheetId || 's_' + Date.now(), clientId: cId, projectId: projId || '',
    date: document.getElementById('sheetDate').value, sheetNum: sNum,
    area: document.getElementById('sheetArea').value, entries,
    customColumns: _customColumns.length ? [..._customColumns] : undefined,
    columnLabels: (JSON.stringify(_colHeaderLabels) !== JSON.stringify(_DEF_COL_LABELS)) ? { ..._colHeaderLabels } : undefined,
    updatedAt: new Date().toISOString(), isBilled, linkedAbstract,
    createdBy, createdById, reviewedBy, reviewedAt, status,
    locked, verifiedBy, verifiedAt,
    bbs: bbsRows, bbsUpdatedAt: Date.now()
  };
  const _isNewSheet = !state.currentSheetId;
  if (!state.currentSheetId) { state.sheets.push(data); state.currentSheetId = data.id; }
  else {
    // findIndex can be -1 when the open sheet is no longer in the array — a cloud
    // pull or a realtime push replaces state.sheets wholesale, so a sheet opened
    // before that arrives can vanish from it mid-edit. Assigning to [-1] would
    // silently drop the save (it sets a property, not an element) while still
    // toasting "Draft Saved". Re-add instead of losing the user's work.
    const idx = state.sheets.findIndex(s => s.id === state.currentSheetId);
    if (idx >= 0) state.sheets[idx] = data;
    else state.sheets.push(data);
  }

  // Recipe-based inventory auto-consume (shared with the DPR / Record-Work path).
  const autoConsumptionCount = rebuildSheetConsumption(data);
  // Save BBS data if present
  if (!state.bbsData) state.bbsData = {};
  if (bbsRows.length) state.bbsData[data.id] = bbsRows;
  else delete state.bbsData[data.id];
  _bbsSetDraft('new', null); _bbsSetDraft(data.id, null);
  _bbsStatus(bbsRows.length ? (navigator.onLine === false ? 'offline' : 'saved') : '');

  // Save BBS linked item reference on the sheet
  data.bbsLinkedItem = document.getElementById('bbsLinkedItem')?.value || '';

  // Warn if BBS has data but no linked item
  if (bbsRows.some(r => !r.item) && !data.bbsLinkedItem) {
    showToast('⚠ BBS has steel data but no BOQ item is linked! Link an item and Post to sheet.', 'warning');
  }

  document.getElementById('sheetNum').value = sNum;
  document.getElementById('exportControls').classList.remove('hide');
  saveAllData();
  let toastMsg = 'Draft Saved';
  if (autoConsumptionCount > 0) toastMsg += ` & ${autoConsumptionCount} Material Stocks Deducted`;
  showToast(toastMsg, 'success');
  // Keep owners updated when a new measurement is created.
  if (_isNewSheet) { try { const _p = (state.projects || []).find(x => x.id === data.projectId); window.notifyOwners && window.notifyOwners({ type: 'measurement', title: 'Measurement created', body: `${(_p && _p.name) || 'Project'}${sNum ? ' · ' + sNum : ''} · ${entries.length} item(s)`, data: { view: 'measurementView' } }); } catch (e) {} }
  _updateAbstractBtn(data);
  _renderSheetAttribution(data);
  _applyLockState(data);
  const _dAbs = (typeof window.sheetAbstract === 'function') ? window.sheetAbstract(data) : (isBilled ? { abstractNum: linkedAbstract } : null);
  document.getElementById('sheetStatusText').textContent = data.locked ? 'Verified & Locked' : (_dAbs ? `Billed -> Abstract: ${_dAbs.abstractNum}` : 'Saved Draft: ' + sNum);
}

// Show "Bill to Abstract" only to roles allowed to bill (PM / Admin) and only
// when the sheet isn't already billed. Supervisors & Engineers never see it.
function _updateAbstractBtn(sheet) {
  const btn = document.getElementById('btnGenerateAbstract');
  if (!btn) return;
  const canBill = typeof window.canBillToAbstract === 'function' ? window.canBillToAbstract() : true;
  const billed = typeof window.isSheetBilled === 'function' ? window.isSheetBilled(sheet) : (sheet && sheet.isBilled);
  btn.classList.toggle('hide', !(canBill && sheet && !billed));
}
// Generate an Abstract for a sheet straight from the Measurement list: load it,
// then open the existing abstract flow (which enforces the PM/Admin bill gate).
if (typeof window !== 'undefined') {
  window._genAbstractForSheet = function (id) {
    try { loadSheet(id); } catch {}
    setTimeout(() => { try { window.generateAbstractFromSheet && window.generateAbstractFromSheet(); } catch (e) { console.warn(e); } }, 60);
  };
}

// "Measurement sheet uploaded by …" + (if reviewed/locked) the review/lock lines.
function _renderSheetAttribution(sheet) {
  const el = document.getElementById('sheetAttribution');
  if (!el) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  if (!sheet || (!sheet.createdBy && !sheet.reviewedBy && !sheet.locked)) { el.classList.add('hide'); el.innerHTML = ''; return; }
  let html = '';
  if (sheet.createdBy) html += `<span style="display:inline-flex;align-items:center;gap:5px;background:#f1f5f9;color:#475569;border:1px solid #e2e8f0;padding:4px 12px;border-radius:999px;font-size:11px;font-weight:600;">📄 Measurement sheet uploaded by <b style="color:#0f172a;">${esc(sheet.createdBy)}</b></span>`;
  if (sheet.reviewedBy) html += `<span style="display:inline-flex;align-items:center;gap:5px;background:#fff3ea;color:#c2321f;border:1px solid #f6c9a8;padding:4px 12px;border-radius:999px;font-size:11px;font-weight:700;">✓ Reviewed — changes made by <b>${esc(sheet.reviewedBy)}</b></span>`;
  if (sheet.locked) html += `<span style="display:inline-flex;align-items:center;gap:5px;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:4px 12px;border-radius:999px;font-size:11px;font-weight:800;">🔒 Verified &amp; locked${sheet.verifiedBy ? ' by <b>' + esc(sheet.verifiedBy) + '</b>' : ''}</span>`;
  el.innerHTML = html;
  el.classList.remove('hide');
}

// Once Verified & locked, regular users can't edit; only a manager (Project
// Manager / Admin) may unlock, change, and re-lock.
function _applyLockState(sheet) {
  const locked = !!(sheet && sheet.locked);
  const canManage = typeof window.canBillToAbstract === 'function' ? window.canBillToAbstract() : true;
  const readOnly = locked && !canManage;
  [document.getElementById('entryTableBody'), document.getElementById('groupedEntryContainer')].forEach(box => {
    if (box) box.querySelectorAll('input,select,textarea,button').forEach(n => { n.disabled = readOnly; });
  });
  ['sheetDate', 'sheetNum', 'sheetArea', 'sheetClientSelect', 'sheetProjectSelect'].forEach(id => { const n = document.getElementById(id); if (n) n.disabled = readOnly; });
  document.querySelectorAll('[onclick*="saveEntries"],[onclick*="addMoreEntries"],[onclick*="addGroupedItem"],[onclick*="openCustomColumnsModal"]').forEach(b => { b.style.display = readOnly ? 'none' : ''; });
  const vBtn = document.getElementById('btnVerifyLock');
  const uBtn = document.getElementById('btnUnlockSheet');
  if (vBtn) vBtn.classList.toggle('hide', !(canManage && state.currentSheetId && !locked));
  if (uBtn) uBtn.classList.toggle('hide', !(canManage && locked));
}

window._verifyLockSheet = function () {
  if (!state.currentSheetId) return showToast('Save the sheet first', 'error');
  if (typeof window.canBillToAbstract === 'function' && !window.canBillToAbstract()) return showToast('Only a Project Manager can verify & lock.', 'error');
  const s = state.sheets.find(x => x.id === state.currentSheetId);
  if (!s) return;
  const me = window.getCurrentUser?.();
  s.locked = true; s.verifiedBy = me?.name || me?.email || ''; s.verifiedAt = new Date().toISOString(); s.status = 'Verified';
  saveAllData();
  _applyLockState(s); _renderSheetAttribution(s);
  const st = document.getElementById('sheetStatusText'); if (st) st.textContent = 'Verified & Locked';
  showToast('Measurement verified & locked', 'success');
};
window._unlockSheet = function () {
  if (typeof window.canBillToAbstract === 'function' && !window.canBillToAbstract()) return showToast('Only a Project Manager can unlock.', 'error');
  const s = state.sheets.find(x => x.id === state.currentSheetId);
  if (!s) return;
  s.locked = false;
  saveAllData();
  _applyLockState(s); _renderSheetAttribution(s);
  showToast('Unlocked — edit and re-lock when done', 'info');
};

export function loadSheet(id) {
  const s = state.sheets.find(x => x.id === id);
  if (!s) return;
  _bbsFlush();
  state.currentSheetId = s.id;
  measResetUndo();

  // Load project context
  if (s.projectId) {
    _loadSheetProjectContext(s.projectId);
  }
  document.getElementById('sheetClientSelect').value = s.clientId || '';
  document.getElementById('sheetDate').value = s.date;
  document.getElementById('sheetNum').value = s.sheetNum;
  document.getElementById('sheetArea').value = s.area || '';

  // Restore custom columns and rebuild headers
  _customColumns = s.customColumns ? [...s.customColumns] : [];
  _colHeaderLabels = { ..._DEF_COL_LABELS, ...(s.columnLabels || {}) };
  _applyColHeaderLabels();
  _rebuildTableColumns();

  const tbody = document.getElementById('entryTableBody');
  tbody.innerHTML = '';
  const hasBOQ = _currentSheetBoqItems.length > 0;
  s.entries.forEach(e => {
    const tr = document.createElement('tr');
    tr.innerHTML = _buildRowHTML(hasBOQ, e);
    tbody.appendChild(tr);
  });
  _ensureMinRows(5);
  // BBS first (with its linked item), so Group View's item panels see the bars.
  const bbsLinkSel = document.getElementById('bbsLinkedItem');
  if (bbsLinkSel) bbsLinkSel.value = s.bbsLinkedItem || '';
  _loadBBSData(s.id);
  // Build the grouped view from the same entries (toggle-able), but open Classic.
  renderGroupedEntry(s.entries || []);
  setEntryMode('classic');
  _renderAttachmentsList(s.id);
  if (state.sheetAttachments[s.id]?.length) document.getElementById('attachmentsSection')?.classList.remove('hide');
  else document.getElementById('attachmentsSection')?.classList.add('hide');

  document.getElementById('exportControls')?.classList.remove('hide');
  _updateAbstractBtn(s);
  _renderSheetAttribution(s);
  _applyLockState(s);
  const _lAbs = (typeof window.sheetAbstract === 'function') ? window.sheetAbstract(s) : (s.isBilled ? { abstractNum: s.linkedAbstract } : null);
  document.getElementById('sheetStatusText').textContent = s.locked ? 'Verified & Locked'
    : (_lAbs ? `Loaded (Billed): ${s.sheetNum} -> Abstract: ${_lAbs.abstractNum}` : 'Loaded Draft: ' + s.sheetNum);
  window.switchView('entrySheet');
}

/** Render measurement sheets list for current project */
export function renderMeasurementList() {
  // Release any sheet stuck "billed" whose abstract was deleted, so its badge clears
  // and it can be re-abstracted.
  try { window.healOrphanBilledSheets && window.healOrphanBilledSheets(); } catch {}
  const projId = state.currentProjectId;
  const container = document.getElementById('measurementListContainer');
  const emptyEl = document.getElementById('measurementListEmpty');
  const countEl = document.getElementById('measurementListCount');
  const searchEl = document.getElementById('measurementListSearch');
  if (!container) return;

  const term = (searchEl?.value || '').toLowerCase().trim();
  const projectSheets = state.sheets
    .filter(s => s.projectId === projId)
    .filter(s => {
      if (!term) return true;
      return (s.sheetNum || '').toLowerCase().includes(term) ||
             (s.area || '').toLowerCase().includes(term) ||
             (s.entries || []).some(e => (e.code || '').toLowerCase().includes(term) || (e.description || '').toLowerCase().includes(term));
    })
    .sort((a, b) => new Date(b.updatedAt || b.date) - new Date(a.updatedAt || a.date));

  if (countEl) countEl.textContent = projectSheets.length;

  if (!projectSheets.length) {
    container.innerHTML = '';
    if (emptyEl) emptyEl.classList.remove('hidden');
    return;
  }
  if (emptyEl) emptyEl.classList.add('hidden');

  const proj = state.projects.find(p => p.id === projId);

  container.innerHTML = projectSheets.map(s => {
    const totalQty = s.entries.reduce((sum, e) => sum + (e.qty || 0), 0);
    const itemCount = s.entries.filter(e => e.code || e.description).length;
    const uniqueItems = [...new Set(s.entries.filter(e => e.code).map(e => e.code))];
    const dateStr = s.date ? new Date(s.date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    const updatedStr = s.updatedAt ? new Date(s.updatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const _running = s._running || s.locationId;
    // Billed status derived from the Abstracts themselves (source of truth) — never
    // the stored s.isBilled flag, which drifts and showed false "Billed".
    const _abs = (typeof window.sheetAbstract === 'function') ? window.sheetAbstract(s) : (s.isBilled ? { abstractNum: s.linkedAbstract } : null);
    const billed = !!_abs;
    // Invoiced ⇔ a live invoice references this sheet's abstract (source of truth).
    const _inv = (billed && typeof window.abstractInvoice === 'function') ? window.abstractInvoice(_abs) : null;
    const invoiced = !!_inv;
    // Converted to Estimate: an estimate was drafted from this sheet (and it isn't
    // billed). Such sheets are not "pending to bill".
    const _est = (!billed && typeof window.estimateForSheet === 'function') ? window.estimateForSheet(s) : null;
    const converted = !!_est;
    const billedClass = invoiced ? 'border-l-indigo-500' : billed ? 'border-l-green-500' : converted ? 'border-l-teal-400' : (_running ? 'border-l-violet-400' : 'border-l-blue-400');
    const statusBadge = invoiced
      ? `<span class="text-[10px] font-bold bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full">Invoiced</span>`
      : billed
      ? `<span class="text-[10px] font-bold bg-green-100 text-green-700 px-2 py-0.5 rounded-full">Billed</span>`
      : converted
        ? `<span class="text-[10px] font-bold bg-teal-100 text-teal-700 px-2 py-0.5 rounded-full" title="A draft estimate was created from this measurement">Converted to Estimate</span>`
      : _running
        ? `<span class="text-[10px] font-bold bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full" title="Running measurement — bill from Micro-Planning → RA Billing">Running · RA Billing</span>`
        : `<span class="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Pending</span>`;
    const _canBill = (typeof window.canBillToAbstract === 'function') ? window.canBillToAbstract() : true;

    return `<div class="bg-white rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow border-l-4 ${billedClass}">
      <div class="p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1.5">
            <h4 class="font-extrabold text-slate-800 text-base">${s.sheetNum}</h4>
            ${statusBadge}
            ${invoiced ? `<span class="text-[10px] font-semibold text-slate-400">${_inv.invoiceNum || ''}${_abs && _abs.abstractNum ? ' · ' + _abs.abstractNum : ''}</span>`
              : billed ? `<span class="text-[10px] font-semibold text-slate-400">${(_abs && _abs.abstractNum) || ''}</span>`
              : converted ? `<span class="text-[10px] font-semibold text-slate-400">${(_est && _est.estNum) || ''}</span>` : ''}
          </div>
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <span title="Date"><span class="font-bold text-slate-600">Date:</span> ${dateStr}</span>
            ${s.area ? `<span title="Area"><span class="font-bold text-slate-600">Area:</span> ${s.area}</span>` : ''}
            <span title="Items"><span class="font-bold text-slate-600">Items:</span> ${itemCount} entries (${uniqueItems.length} unique)</span>
            <span title="Total Qty"><span class="font-bold text-slate-600">Total Qty:</span> ${totalQty.toLocaleString('en-IN', {maximumFractionDigits:2})}</span>
            ${updatedStr ? `<span class="text-slate-400" title="Last updated">Updated: ${updatedStr}</span>` : ''}
          </div>
          ${uniqueItems.length ? `<div class="flex flex-wrap gap-1 mt-2">${uniqueItems.slice(0, 5).map(c => `<span class="text-[10px] font-bold bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">${c}</span>`).join('')}${uniqueItems.length > 5 ? `<span class="text-[10px] text-slate-400 font-semibold">+${uniqueItems.length - 5} more</span>` : ''}</div>` : ''}
        </div>
        <div class="flex items-center gap-2 flex-shrink-0">
          ${(!billed && !_running && _canBill) ? `<button onclick="window._genAbstractForSheet('${s.id}')" class="px-4 py-2 bg-emerald-50 text-emerald-700 rounded-lg font-bold text-sm hover:bg-emerald-100 transition flex items-center gap-1.5" title="Convert this measurement into an Abstract">📑 Generate Abstract</button>` : ''}
          ${(billed && !invoiced && _canBill && _abs && _abs.id) ? `<button onclick="window.deleteAbstract('${_abs.id}')" class="px-4 py-2 bg-amber-50 text-amber-700 rounded-lg font-bold text-sm hover:bg-amber-100 transition flex items-center gap-1.5" title="Remove the linked abstract (${(_abs.abstractNum) || ''}) and return this measurement to Pending">↩ Un-bill</button>` : ''}
          <button onclick="loadSheet('${s.id}')" class="px-4 py-2 bg-blue-50 text-blue-700 rounded-lg font-bold text-sm hover:bg-blue-100 transition flex items-center gap-1.5" title="Open & Edit">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
            Open
          </button>
          <button onclick="deleteMeasurementSheet('${s.id}')" class="px-3 py-2 text-red-500 bg-red-50 rounded-lg font-bold text-sm hover:bg-red-100 transition" title="Delete Sheet">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>
        </div>
      </div>
    </div>`;
  }).join('');
}

/** Delete measurement sheet from list view */
/** An RA bill that has billed quantities from this (running) sheet's location. */
function _sheetBilledInRA(s) {
  if (!s || !s.locationId) return null;
  return (state.raBills || []).find(b => b.projectId === s.projectId && (b.locationIds || []).includes(s.locationId));
}

export function deleteMeasurementSheet(id) {
  const s = state.sheets.find(x => x.id === id);
  if (!s) return;
  if (typeof window.isSheetBilled === 'function' ? window.isSheetBilled(s) : s.isBilled) {
    showToast('Cannot delete a billed sheet. Remove the linked abstract first.', 'error');
    return;
  }
  // Running (Record-Work) sheets are billed through RA bills, not isBilled — block
  // deletion while an RA bill still depends on this location's measurement.
  const ra = _sheetBilledInRA(s);
  if (ra) { showToast(`Cannot delete — this measurement is billed in ${ra.raNo}. Delete that RA bill first (Micro-Planning → RA Billing).`, 'error'); return; }
  if (!confirm(`Move sheet ${s.sheetNum} to the Recycle Bin?`)) return;
  keepOnly('inventoryTx', tx => tx.refSheetId !== id);
  window.recycleDelete?.('sheets', id, 'Measurement Sheet', s.sheetNum);
  renderMeasurementList();
  showToast('Sheet moved to Recycle Bin');
}

export function renderSavedSheets() {
  const term = document.getElementById('searchSheets').value.toLowerCase();
  const container = document.getElementById('clientGroupedSheetsContainer');
  container.innerHTML = '';
  const filtered = state.sheets.filter(s => (s.sheetNum || '').toLowerCase().includes(term) || (s.area || '').toLowerCase().includes(term)).sort((a, b) => new Date(b.updatedAt || b.date) - new Date(a.updatedAt || a.date));
  filtered.forEach(s => {
    const client = state.clients.find(c => c.id === s.clientId) || { name: 'Unknown' };
    let sQty = 0; s.entries.forEach(e => sQty += e.qty);
    const billedBadge = s.isBilled ? `<span class="text-xs font-bold bg-green-100 text-green-800 px-2 py-1 rounded ml-2">Billed: ${s.linkedAbstract}</span>` : `<span class="text-xs font-bold bg-orange-100 text-orange-800 px-2 py-1 rounded ml-2">Pending Abstract</span>`;
    container.innerHTML += `<div class="border rounded-xl p-5 bg-white flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-l-4 ${s.isBilled ? 'border-l-green-500' : 'border-l-orange-400'}"><div><h4 class="font-bold text-lg text-slate-800">${s.sheetNum} ${billedBadge}</h4><p class="text-sm text-slate-500 mt-1"><span class="font-bold text-slate-700">${client.name}</span> | Date: ${s.date} | Area: ${s.area || 'N/A'}</p></div><div class="flex gap-2"><button onclick="loadSheet('${s.id}')" class="px-5 py-2 bg-blue-50 text-blue-700 font-bold rounded">Load</button><button onclick="deleteSheet('${s.id}')" class="px-5 py-2 text-red-600 bg-red-50 rounded font-bold">Delete</button></div></div>`;
  });
}

export function deleteSheet(id) {
  const s = state.sheets.find(x => x.id === id);
  if (s && s.isBilled) { showToast('Cannot delete a billed sheet. Remove the linked abstract first.', 'error'); return; }
  const ra = _sheetBilledInRA(s);
  if (ra) { showToast(`Cannot delete — this measurement is billed in ${ra.raNo}. Delete that RA bill first.`, 'error'); return; }
  if (confirm('Move sheet to the Recycle Bin? Associated material consumption will be reversed.')) {
    keepOnly('inventoryTx', tx => tx.refSheetId !== id);
    window.recycleDelete?.('sheets', id, 'Measurement Sheet', s?.sheetNum || id);
    renderSavedSheets();
    showToast('Moved to Recycle Bin');
  }
}

// ==========================================
// BBS (Bar Bending Schedule)
// ==========================================
// BBS_UNIT_WEIGHTS imported from ./constants.js

export function toggleBBSSection() {
  const sec = document.getElementById('bbsSection');
  if (!sec) return;
  const isHidden = sec.classList.contains('hide');
  sec.classList.toggle('hide');
  if (isHidden) { if (!_bbs.length) addBBSRow(3); else _renderBbsTable(); }
  else _bbsFlush();
}

// ── BBS model ────────────────────────────────────────────────────────────────
// One list of bar rows with stable ids (bbsDraft.js). The Classic BBS table and every Group
// View item's BBS panel edit this same list; nothing is read back from the DOM at save time.
// Every change saves itself (debounced) to the sheet record + bbsData, or — for a sheet not
// saved yet — to a draft on this phone, and flushes on blur, collapse, view switch and when
// the app goes to the background.
let _bbs = [];
let _bbsPending = false, _bbsTimer = null, _bbsState = '';
const BBS_DRAFTS = 'mes_bbs_drafts';
const BBS_DIAS = ['8', '10', '12', '16', '20', '25', '28', '32'];
const _bbsCanEdit = () => { const s = state.currentSheetId && (state.sheets || []).find(x => x.id === state.currentSheetId); return !(s && s.locked && typeof window.canBillToAbstract === 'function' && !window.canBillToAbstract()); };
function _bbsDrafts() { try { return JSON.parse(localStorage.getItem(BBS_DRAFTS) || '{}') || {}; } catch { return {}; } }
function _bbsSetDraft(key, rows, ts) {
  const d = _bbsDrafts();
  if (rows) d[key] = { rows, ts: ts || Date.now() }; else delete d[key];
  const old = Date.now() - 30 * 864e5;
  Object.keys(d).forEach(k => { if ((d[k]?.ts || 0) < old) delete d[k]; });
  try { localStorage.setItem(BBS_DRAFTS, JSON.stringify(d)); } catch {}
}
const _bbsRow = id => _bbs.find(r => r.id === id);
/** Rows to store: every row with something typed (a bar with no mark/dia yet is kept). */
function _readBBSData() { return _bbs.filter(bbsRowHasData).map(bbsToSaved); }

function _bbsStatus(st) {
  _bbsState = st;
  const txt = { saving: 'Saving…', saved: 'Saved', offline: 'Offline · saved on this phone', draft: 'Kept on this phone · Save the sheet to add it' }[st] || '';
  document.querySelectorAll('.bbs-save-state').forEach(el => { el.textContent = txt; el.dataset.st = st || ''; });
}
function _bbsChanged() {
  _bbsPending = true; _bbsStatus('saving');
  clearTimeout(_bbsTimer); _bbsTimer = setTimeout(_bbsFlush, 600);
}
/** Write pending BBS changes now. */
function _bbsFlush() {
  clearTimeout(_bbsTimer); _bbsTimer = null;
  if (!_bbsPending) return;
  _bbsPending = false;
  if (!_bbsCanEdit()) return;
  const rows = _readBBSData(), ts = Date.now();
  const s = state.currentSheetId && (state.sheets || []).find(x => x.id === state.currentSheetId);
  if (s) {
    s.bbs = rows; s.bbsUpdatedAt = ts;
    if (!state.bbsData) state.bbsData = {};
    if (rows.length) state.bbsData[s.id] = rows; else delete state.bbsData[s.id];
    _bbsSetDraft(s.id, null);
    saveKey('sheets'); saveKey('bbsData');
    _bbsStatus(navigator.onLine === false ? 'offline' : 'saved');
  } else {
    // Sheet not saved yet (or briefly missing during a cloud refresh): keep it on this phone.
    _bbsSetDraft(state.currentSheetId || 'new', rows.length ? rows : null, ts);
    _bbsStatus(state.currentSheetId ? 'offline' : 'draft');
  }
}
if (typeof window !== 'undefined') {
  window._bbsFlush = _bbsFlush;
  // Capture on window runs before the sync layer's own hide handler, so the change is queued in time.
  window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _bbsFlush(); }, true);
  window.addEventListener('pagehide', _bbsFlush, true);
  window.addEventListener('online', () => { if (_bbsState === 'offline' && state.currentSheetId) _bbsStatus('saved'); });
  document.addEventListener('focusout', e => { if (e.target?.closest?.('#bbsTableBody, .g-bbs')) _bbsFlush(); });
  // Classic BBS table: every keystroke goes into the model by row id.
  const syncTr = e => { const tr = e.target?.closest?.('#bbsTableBody tr[data-id]'); if (!tr) return; const r = _bbsRow(tr.dataset.id); if (!r) return; Object.assign(r, _bbsReadRow(tr)); _bbsChanged(); _gBbsRefreshAll(); };
  document.addEventListener('input', syncTr); document.addEventListener('change', syncTr);
}

// One BBS row's HTML (Classic table).
function _bbsRowHTML(n, d) {
  d = d || {};
  const v = x => (x === undefined || x === null) ? '' : String(x).replace(/"/g, '&quot;');
  const diaOpts = BBS_DIAS.map(o => `<option value="${o}" ${String(d.dia) === o ? 'selected' : ''}>${o}</option>`).join('');
  const num = (cls, val, step) => `<td class="p-1 border"><input type="number" inputmode="decimal" enterkeyhint="next" class="table-input ${cls} text-center"${step ? ' step="0.01"' : ''} value="${v(val)}" oninput="calcBBSRow(this)"></td>`;
  return `<td class="p-1 border text-center text-xs text-slate-400 font-bold bbs-sn">${n}</td>
      <td class="p-1 border"><input type="text" class="table-input bbs-mark" enterkeyhint="next" placeholder="" value="${v(d.mark)}"></td>
      <td class="p-1 border"><select class="table-input bbs-dia" onchange="calcBBSRow(this)" style="padding:0.35rem;min-width:50px;text-align:center;font-weight:700;">
        <option value="">--</option>${diaOpts}</select></td>
      ${num('bbs-nobar', d.nobar)}${num('bbs-no', d.no)}
      <td class="p-1 border bg-slate-50"><input type="text" class="table-input bbs-totbar text-center font-bold" readonly tabindex="-1"></td>
      ${num('bbs-a', d.a, 1)}${num('bbs-b', d.b, 1)}${num('bbs-c', d.c, 1)}${num('bbs-d', d.d, 1)}${num('bbs-hook', d.hook, 1)}
      <td class="p-1 border bg-purple-50"><input type="text" class="table-input bbs-cutlen text-center font-bold text-purple-700" readonly tabindex="-1"></td>
      <td class="p-1 border bg-purple-50"><input type="text" class="table-input bbs-totlen text-center font-bold text-purple-700" readonly tabindex="-1"></td>
      ${[8, 10, 12, 16, 20].map(x => `<td class="p-1 border bg-yellow-50"><input type="text" class="table-input bbs-d${x} text-center text-xs" readonly tabindex="-1"></td>`).join('')}
      <td class="p-1 border text-center" style="white-space:nowrap"><button onclick="window._bbsCopyRow(this)" title="Copy this bar below" class="text-indigo-400 hover:bg-indigo-50 p-1 rounded font-bold">⧉</button><button onclick="window._bbsDelRow(this)" title="Delete bar" class="text-red-400 hover:bg-red-50 p-1 rounded font-bold">✕</button></td>`;
}

/** Paint the Classic table from the model (derived columns + totals). */
function _renderBbsTable() {
  const tbody = document.getElementById('bbsTableBody'); if (!tbody) return;
  tbody.innerHTML = _bbs.map((r, i) => `<tr data-id="${r.id}">${_bbsRowHTML(i + 1, r)}</tr>`).join('');
  tbody.querySelectorAll('tr').forEach(tr => _bbsPaintRow(tr));
  _calcBBSTotals();
}

export function addBBSRow(count = 1, item = '') {
  for (let i = 0; i < count; i++) _bbs.push({ id: newBbsId(), item, mark: '', dia: '', nobar: '', no: '', a: '', b: '', c: '', d: '', hook: '' });
  _renderBbsTable();
}

// Read one Classic BBS row's inputs.
function _bbsReadRow(tr) {
  const g = c => tr.querySelector(c)?.value || '';
  return { mark: g('.bbs-mark'), dia: g('.bbs-dia'), nobar: g('.bbs-nobar'), no: g('.bbs-no'), a: g('.bbs-a'), b: g('.bbs-b'), c: g('.bbs-c'), d: g('.bbs-d'), hook: g('.bbs-hook') };
}

/** Copy a BBS bar right below itself (same item), carrying its values. */
function _bbsCopy(id) {
  const i = _bbs.findIndex(r => r.id === id); if (i < 0) return null;
  const copy = { ..._bbs[i], id: newBbsId() };
  _bbs.splice(i + 1, 0, copy);
  _bbsChanged(); return copy;
}
function _bbsDelete(id) {
  const r = _bbsRow(id); if (!r) return false;
  if (bbsRowHasData(r) && !confirm('Delete this bar?')) return false;
  _bbs = _bbs.filter(x => x.id !== id);
  _bbsChanged(); return true;
}
window._bbsCopyRow = function (btn) {
  const id = btn.closest('tr')?.dataset.id; const c = id && _bbsCopy(id); if (!c) return;
  _renderBbsTable(); _gBbsRefreshAll();
  document.querySelector(`#bbsTableBody tr[data-id="${c.id}"] .bbs-mark`)?.focus();
};
window._bbsDelRow = function (btn) {
  const id = btn.closest('tr')?.dataset.id; if (!id || !_bbsDelete(id)) return;
  _renderBbsTable(); _gBbsRefreshAll();
};
window._renumberBBS = _renumberBBS;
window._calcBBSTotals = _calcBBSTotals;

function _renumberBBS() {
  document.querySelectorAll('#bbsTableBody tr').forEach((tr, i) => {
    const sn = tr.querySelector('.bbs-sn');
    if (sn) sn.textContent = i + 1;
  });
}

const BBS_DIA_COLS = [8, 10, 12, 16, 20];

/** Derived cells of one Classic row (no save — the model listener does that). */
function _bbsPaintRow(tr) {
  const c = bbsCalcRow(_bbsReadRow(tr)), dia = parseInt(tr.querySelector('.bbs-dia')?.value) || 0;
  tr.querySelector('.bbs-totbar').value = c.totalBars || '';
  tr.querySelector('.bbs-cutlen').value = c.cutLen ? c.cutLen.toFixed(2) : '';
  tr.querySelector('.bbs-totlen').value = c.totalLen ? c.totalLen.toFixed(2) : '';
  BBS_DIA_COLS.forEach(dd => { tr.querySelector('.bbs-d' + dd).value = ''; });
  if (dia && c.totalLen && BBS_DIA_COLS.includes(dia)) tr.querySelector('.bbs-d' + dia).value = c.totalLen.toFixed(2);
}
export function calcBBSRow(el) {
  const tr = el.closest('tr'); if (!tr) return;
  _bbsPaintRow(tr);
  _calcBBSTotals();
}

function _calcBBSTotals() {
  const diaTotals = {}; BBS_DIA_COLS.forEach(d => diaTotals[d] = 0);
  // Every row in the model counts (Group View rows too), not just what the table shows.
  let otherKg = 0;
  _bbs.forEach(r => { const c = bbsCalcRow(r), d = parseInt(r.dia) || 0; if (BBS_DIA_COLS.includes(d)) diaTotals[d] += c.totalLen; else if (d) otherKg += c.totalLen * (BBS_UNIT_WEIGHTS[d] || 0); });
  // Total RM per dia
  BBS_DIA_COLS.forEach(d => {
    const el = document.getElementById('bbsRM' + d);
    if (el) el.textContent = diaTotals[d] ? diaTotals[d].toFixed(2) : '-';
  });
  // KG/RM per dia
  BBS_DIA_COLS.forEach(d => {
    const el = document.getElementById('bbsKG' + d);
    if (el) el.textContent = BBS_UNIT_WEIGHTS[d] ? BBS_UNIT_WEIGHTS[d].toFixed(3) : '-';
  });
  // Total KG per dia
  let grandKG = otherKg;
  BBS_DIA_COLS.forEach(d => {
    const wt = diaTotals[d] * (BBS_UNIT_WEIGHTS[d] || 0);
    grandKG += wt;
    const el = document.getElementById('bbsWt' + d);
    if (el) el.textContent = wt ? wt.toFixed(2) : '-';
  });
  const kgEl = document.getElementById('bbsTotalWeightKG');
  if (kgEl) kgEl.textContent = grandKG ? grandKG.toFixed(2) : '0.00';
  const mtEl = document.getElementById('bbsTotalWeightMT');
  if (mtEl) mtEl.textContent = grandKG ? (grandKG / 1000).toFixed(2) : '0.00';
}

/** Post BBS total weight to measurement sheet as a row */
export function postBBSToSheet(unit) {
  const sel = document.getElementById('bbsLinkedItem');
  const ref = sel?.value;
  if (!ref) { showToast('Please select a BOQ item to link BBS', 'error'); return; }

  const item = _allSheetBoqItems.find(i => (i._boqRef || '') === ref);
  if (!item) { showToast('Linked BOQ item not found', 'error'); return; }

  const kgEl = document.getElementById('bbsTotalWeightKG');
  const mtEl = document.getElementById('bbsTotalWeightMT');
  const totalKG = parseFloat(kgEl?.textContent) || 0;
  const totalMT = parseFloat(mtEl?.textContent) || 0;
  if (!totalKG) { showToast('BBS has no weight data to post', 'error'); return; }

  const qty = unit === 'MT' ? totalMT : totalKG;
  const uom = unit === 'MT' ? 'MT' : 'KG';

  // Check if a row with this item code already exists (from a previous BBS post)
  const tbody = document.getElementById('entryTableBody');
  let existingRow = null;
  Array.from(tbody.rows).forEach(r => {
    const codeInp = r.querySelector('.code-input');
    const remarksInp = r.querySelector('.remarks-input');
    if (codeInp?.value === item.code && remarksInp?.value?.includes('[BBS]')) {
      existingRow = r;
    }
  });

  if (existingRow) {
    // Update existing BBS-posted row
    existingRow.querySelector('.nos-input').value = 1;
    existingRow.querySelector('.l-input').value = qty.toFixed(3);
    existingRow.querySelector('.b-input').value = '';
    existingRow.querySelector('.h-input').value = '';
    existingRow.querySelector('.qty-input').value = qty.toFixed(3);
    existingRow.querySelector('.uom-input').value = uom;
    const uomDisp = existingRow.querySelector('.uom-display');
    if (uomDisp) uomDisp.textContent = uom;
    existingRow.querySelector('.remarks-input').value = `[BBS] Steel ${unit} — ${totalKG.toFixed(2)} KG / ${totalMT.toFixed(3)} MT`;
    showToast(`Updated BBS entry: ${item.code} = ${qty.toFixed(3)} ${uom}`, 'success');
  } else {
    // Add new row at the end of the table
    const hasBOQ = _currentSheetBoqItems.length > 0;
    const tr = document.createElement('tr');
    tr.innerHTML = _buildRowHTML(hasBOQ);
    tbody.appendChild(tr);
    tr.querySelector('.code-input').value = item.code || '';
    tr.querySelector('.desc-input').value = item.description || '';
    tr.querySelector('.uom-input').value = uom;
    const uomDisp = tr.querySelector('.uom-display');
    if (uomDisp) uomDisp.textContent = uom;
    tr.querySelector('.nos-input').value = 1;
    tr.querySelector('.l-input').value = qty.toFixed(3);
    tr.querySelector('.qty-input').value = qty.toFixed(3);
    tr.querySelector('.remarks-input').value = `[BBS] Steel ${unit} — ${totalKG.toFixed(2)} KG / ${totalMT.toFixed(3)} MT`;
    const boqIdxInp = tr.querySelector('.boq-index-input');
    if (boqIdxInp) boqIdxInp.value = ref;
    showToast(`Posted BBS to sheet: ${item.code} = ${qty.toFixed(3)} ${uom}`, 'success');
  }

  // Scroll to bottom of measurement table to show the posted row
  const container = document.getElementById('tableContainer');
  if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
}

/** Open a sheet's BBS: newest of this phone's draft / the sheet record / older bbsData copy. */
function _loadBBSData(sheetId) {
  const sec = document.getElementById('bbsSection');
  const s = (state.sheets || []).find(x => x.id === sheetId);
  const pick = pickBbs({ sheet: s, legacy: (state.bbsData || {})[sheetId], draft: _bbsDrafts()[sheetId] });
  _bbs = pick.rows.map(bbsFromSaved);
  _bbsPending = false; clearTimeout(_bbsTimer);
  if (pick.source === 'draft') { _bbsPending = true; _bbsFlush(); showToast('Restored BBS bars that had not reached the sheet yet', 'info'); }
  else _bbsStatus(_bbs.length ? 'saved' : '');
  _renderBbsTable();
  if (_bbs.length) sec?.classList.remove('hide'); else sec?.classList.add('hide');
}
/** New sheet: start empty, or bring back bars typed into an unsaved sheet before the app closed. */
function _startBBSForNewSheet() {
  const d = _bbsDrafts().new;
  _bbs = d && Array.isArray(d.rows) && d.rows.length ? d.rows.map(bbsFromSaved) : [];
  _bbsPending = false; clearTimeout(_bbsTimer);
  if (_bbs.length) { _bbsStatus('draft'); showToast(`Restored ${_bbs.length} BBS bar${_bbs.length === 1 ? '' : 's'} from your unsaved sheet`, 'info'); }
  else { _bbsStatus(''); for (let i = 0; i < 3; i++) _bbs.push({ id: newBbsId(), item: '', mark: '', dia: '', nobar: '', no: '', a: '', b: '', c: '', d: '', hook: '' }); }
  _renderBbsTable();
}

// ── Group View: BBS inside each item ─────────────────────────────────────────
const _gItemId = card => card?.dataset.gid || '';
const _gOpenBbs = new Set();   // items whose BBS panel is open — survives a view switch / re-render
const _gLinked = () => document.getElementById('bbsLinkedItem')?.value || '';
/**
 * Bars shown under one item: those bound to it. Bars not bound to any item on screen (older
 * sheet-level BBS, or a draft typed before the app restarted) show under the "Link BOQ Item"
 * card — or the only card — and are bound to it once that panel is opened.
 */
function _gRowsFor(card) {
  const cards = [...document.querySelectorAll('#groupedEntryContainer .g-item')];
  const ids = new Set(cards.map(_gItemId)), mine = _gItemId(card), linked = _gLinked();
  const home = (linked && cards.find(c => String(c.querySelector('.g-boq')?.value ?? '') === String(linked))) || (cards.length === 1 ? cards[0] : null);
  return _bbs.filter(r => (r.item && ids.has(r.item)) ? r.item === mine : (home === card && bbsRowHasData(r)));
}
const _kgm = d => BBS_UNIT_WEIGHTS[d] || 0;
function _gBbsSummary(card) {
  const rows = _gRowsFor(card).filter(bbsRowHasData), t = bbsTotals(rows, _kgm);
  const el = card.querySelector('.g-bbs-sum');
  if (el) el.textContent = rows.length ? `${rows.length} bar${rows.length === 1 ? '' : 's'} · ${t.kg.toLocaleString('en-IN')} kg` : 'Add bars';
}
function _gBbsRowHTML(r, i) {
  const c = bbsCalcRow(r), kg = c.totalLen * _kgm(parseInt(r.dia) || 0);
  const v = x => String(x ?? '').replace(/"/g, '&quot;');
  const f = (k, lbl, mode = 'decimal') => `<label class="gb-f"><span>${lbl}</span><input data-f="${k}" type="number" inputmode="${mode}" enterkeyhint="next" step="any" value="${v(r[k])}"></label>`;
  return `<div class="gb-row" data-id="${r.id}">
    <div class="gb-top"><span class="gb-sn">${i + 1}</span>
      <input data-f="mark" class="gb-mark" type="text" enterkeyhint="next" placeholder="Bar mark / description" value="${v(r.mark)}">
      <button type="button" class="gb-ic" aria-label="Copy bar" onclick="window._gBbsCopy(this)">⧉</button>
      <button type="button" class="gb-ic del" aria-label="Delete bar" onclick="window._gBbsDel(this)">✕</button></div>
    <div class="gb-grid">
      <label class="gb-f"><span>Dia (mm)</span><select data-f="dia"><option value="">—</option>${BBS_DIAS.map(o => `<option ${String(r.dia) === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      ${f('nobar', 'No of bar', 'numeric')}${f('no', 'No.', 'numeric')}${f('a', 'A (m)')}${f('b', 'B (m)')}${f('c', 'C (m)')}${f('d', 'D (m)')}${f('hook', 'Hook (m)')}
    </div>
    <div class="gb-calc">${c.totalBars ? `<span>${c.totalBars} bars</span>` : ''}${c.cutLen ? `<span>Cut ${c.cutLen.toFixed(2)} m</span>` : ''}${c.totalLen ? `<span>Length ${c.totalLen.toFixed(2)} m</span>` : ''}${kg ? `<b>${kg.toFixed(2)} kg</b>` : ''}</div>
  </div>`;
}
function _gBbsRender(card) {
  const box = card.querySelector('.g-bbs'); if (!box) return;
  const rows = _gRowsFor(card), mine = _gItemId(card);
  const adopt = rows.filter(r => r.item !== mine);
  if (adopt.length) { adopt.forEach(r => { r.item = mine; }); if (adopt.some(bbsRowHasData)) _bbsChanged(); }
  const t = bbsTotals(rows.filter(bbsRowHasData), _kgm);
  box.innerHTML = `<div class="gb-head"><b>Steel (BBS) for this item</b><span class="bbs-save-state" data-st="${_bbsState}"></span></div>
    <div class="gb-rows">${rows.map(_gBbsRowHTML).join('') || '<p class="gb-empty">No bars yet.</p>'}</div>
    <div class="gb-foot"><button type="button" class="gb-add" onclick="window._gBbsAdd(this)">+ Add bar</button>
      <span class="gb-tot">${t.bars} bars · ${t.len.toFixed(2)} m · <b>${t.kg.toFixed(2)} kg</b></span></div>`;
  _bbsStatus(_bbsState);
  _gBbsSummary(card);
}
/** Refresh summaries (and open panels' totals) after the model changed elsewhere. */
function _gBbsRefreshAll(except) {
  document.querySelectorAll('#groupedEntryContainer .g-item').forEach(card => {
    _gBbsSummary(card);
    if (card !== except && card.classList.contains('bbs-open') && !card.querySelector('.g-bbs')?.contains(document.activeElement)) _gBbsRender(card);
  });
}
window._gBbsToggle = function (btn) {
  const card = btn.closest('.g-item'); if (!card) return;
  const open = !card.classList.contains('bbs-open');
  card.classList.toggle('bbs-open', open);
  if (open) _gOpenBbs.add(_gItemId(card)); else _gOpenBbs.delete(_gItemId(card));
  btn.setAttribute('aria-expanded', String(open));
  if (open) { if (!_gRowsFor(card).length) _bbs.push({ id: newBbsId(), item: _gItemId(card), mark: '', dia: '', nobar: '', no: '', a: '', b: '', c: '', d: '', hook: '' }); _gBbsRender(card); }
  else _bbsFlush();
};
window._gBbsAdd = function (btn) {
  const card = btn.closest('.g-item'); if (!card) return;
  const r = { id: newBbsId(), item: _gItemId(card), mark: '', dia: '', nobar: '', no: '', a: '', b: '', c: '', d: '', hook: '' };
  // New bar goes after this item's last bar, so the Classic table keeps items together.
  const mine = _gRowsFor(card); const last = mine.length ? _bbs.indexOf(mine[mine.length - 1]) : -1;
  _bbs.splice(last >= 0 ? last + 1 : _bbs.length, 0, r);
  _gBbsRender(card); _renderBbsTable();
  card.querySelector(`.gb-row[data-id="${r.id}"] [data-f="mark"]`)?.focus();
};
window._gBbsCopy = function (btn) {
  const card = btn.closest('.g-item'), id = btn.closest('.gb-row')?.dataset.id; const c = id && _bbsCopy(id); if (!c) return;
  _gBbsRender(card); _renderBbsTable();
  card.querySelector(`.gb-row[data-id="${c.id}"] [data-f="a"]`)?.focus();
};
window._gBbsDel = function (btn) {
  const card = btn.closest('.g-item'), id = btn.closest('.gb-row')?.dataset.id;
  if (!id || !_bbsDelete(id)) return;
  _gBbsRender(card); _renderBbsTable();
};
if (typeof window !== 'undefined') {
  const onGb = e => {
    const inp = e.target?.closest?.('.g-bbs [data-f]'); if (!inp) return;
    const rowEl = inp.closest('.gb-row'), r = rowEl && _bbsRow(rowEl.dataset.id); if (!r) return;
    r[inp.dataset.f] = inp.value;
    const card = inp.closest('.g-item');
    const c = bbsCalcRow(r), kg = c.totalLen * _kgm(parseInt(r.dia) || 0);
    const calc = rowEl.querySelector('.gb-calc');
    if (calc) calc.innerHTML = `${c.totalBars ? `<span>${c.totalBars} bars</span>` : ''}${c.cutLen ? `<span>Cut ${c.cutLen.toFixed(2)} m</span>` : ''}${c.totalLen ? `<span>Length ${c.totalLen.toFixed(2)} m</span>` : ''}${kg ? `<b>${kg.toFixed(2)} kg</b>` : ''}`;
    const t = bbsTotals(_gRowsFor(card).filter(bbsRowHasData), _kgm);
    const tot = card.querySelector('.gb-tot'); if (tot) tot.innerHTML = `${t.bars} bars · ${t.len.toFixed(2)} m · <b>${t.kg.toFixed(2)} kg</b>`;
    _gBbsSummary(card);
    _bbsChanged();
    // Keep the Classic table in step (it is shown below both views).
    const tr = document.querySelector(`#bbsTableBody tr[data-id="${r.id}"]`);
    if (tr) { const el = tr.querySelector('.bbs-' + (inp.dataset.f === 'nobar' ? 'nobar' : inp.dataset.f)); if (el) { el.value = inp.value; _bbsPaintRow(tr); _calcBBSTotals(); } }
  };
  document.addEventListener('input', onGb); document.addEventListener('change', onGb);
  document.addEventListener('change', e => { if (e.target?.id === 'bbsLinkedItem') _gBbsRefreshAll(); });
  // Enter moves to the next field; on a bar's last field it starts the next bar.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const inp = e.target?.closest?.('.g-bbs [data-f]');
    if (!inp) return;
    e.preventDefault();
    const row = inp.closest('.gb-row'), fields = [...row.querySelectorAll('[data-f]')], i = fields.indexOf(inp);
    if (i < fields.length - 1) { fields[i + 1].focus(); return; }
    const nextRow = row.nextElementSibling?.querySelector('[data-f="mark"]');
    if (nextRow) nextRow.focus(); else window._gBbsAdd(inp.closest('.g-item').querySelector('.gb-add'));
  });
}

// ==========================================
// ATTACHMENTS
// ==========================================
export function toggleAttachmentsSection() {
  document.getElementById('attachmentsSection')?.classList.toggle('hide');
}

export async function addSheetAttachments(files) {
  if (!state.currentSheetId) { showToast('Save the sheet first', 'error'); return; }
  const sheetId = state.currentSheetId;
  if (!state.sheetAttachments[sheetId]) state.sheetAttachments[sheetId] = [];
  const arr = Array.from(files || []);
  if (!arr.length) return;
  const statusEl = document.getElementById('attUploadStatus');
  let done = 0;
  for (const file of arr) {
    if (statusEl) statusEl.textContent = `Uploading ${done + 1} of ${arr.length}: ${file.name}…`;
    // Bytes go to Storage (not base64 in the synced JSON) — keeps the cache small.
    const ref = await uploadExecMedia(file, 'attachment', 'sheets');
    if (!ref) continue;   // upload failed (offline / no cloud) — helper already toasted
    state.sheetAttachments[sheetId].push({
      id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: file.name, size: file.size, type: file.type,
      path: ref.path,                         // Storage ref (replaces base64 `data`)
      addedAt: new Date().toISOString(),
      category: _guessAttachmentCategory(file.name)
    });
    saveAllData();
    _renderAttachmentsList(sheetId);
    done++;
  }
  if (statusEl) statusEl.textContent = '';
  showToast(done ? `${done} file(s) attached` : 'No files attached', done ? 'success' : 'error');
}

/** Open an attachment: Storage ref via signed URL, or a legacy base64 image. */
window._sheetOpenAttachment = function (sheetId, attId) {
  const a = (state.sheetAttachments[sheetId] || []).find(x => x.id === attId);
  if (!a) return;
  if (a.path) return openExecMedia({ path: a.path, name: a.name });
  if (a.data) { try { const w = window.open(); if (w) w.document.write(`<img src="${a.data}" style="max-width:100%">`); } catch {} return; }
  showToast('This attachment has no preview', 'info');
};

function _guessAttachmentCategory(name) {
  const n = name.toLowerCase();
  if (n.includes('steel') || n.includes('bbs')) return 'Steel Report';
  if (n.includes('cement')) return 'Cement Report';
  if (n.includes('cube')) return 'Cube Test';
  if (n.includes('inspect')) return 'Inspection';
  if (n.includes('drawing') || n.includes('dwg')) return 'Drawing';
  if (n.includes('qaqc') || n.includes('qa') || n.includes('qc')) return 'QA/QC';
  if (/\.(jpg|jpeg|png|gif|webp)$/i.test(n)) return 'Photo';
  if (/\.(pdf)$/i.test(n)) return 'Document';
  return 'Other';
}

export function removeSheetAttachment(sheetId, attId) {
  if (!confirm('Remove this attachment?')) return;
  const arr = state.sheetAttachments[sheetId];
  if (arr) {
    const a = arr.find(x => x.id === attId);
    if (a && a.path) removeExecMedia({ path: a.path });   // delete the file from Storage too
    state.sheetAttachments[sheetId] = arr.filter(a => a.id !== attId);
    saveAllData();
    _renderAttachmentsList(sheetId);
    showToast('Attachment removed');
  }
}

function _renderAttachmentsList(sheetId) {
  const container = document.getElementById('attachmentsList');
  if (!container) return;
  const atts = state.sheetAttachments[sheetId] || [];
  if (!atts.length) {
    container.innerHTML = '<p class="text-xs text-slate-400 text-center py-4">No attachments yet. Add files like cube test reports, steel consumption, site photos, etc.</p>';
    return;
  }
  const catIcons = { 'Steel Report': '&#9881;', 'Cement Report': '&#127959;', 'Cube Test': '&#129482;', 'Inspection': '&#128269;', 'Drawing': '&#128207;', 'QA/QC': '&#9989;', 'Photo': '&#128247;', 'Document': '&#128196;', 'Other': '&#128206;' };
  container.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
    ${atts.map(a => {
      const sizeKB = (a.size / 1024).toFixed(1);
      const icon = catIcons[a.category] || '&#128206;';
      const canOpen = a.path || a.data;
      return `<div class="flex items-center gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
        <span class="text-xl flex-shrink-0">${icon}</span>
        <div class="flex-1 min-w-0 ${canOpen ? 'cursor-pointer' : ''}" ${canOpen ? `onclick="window._sheetOpenAttachment('${sheetId}','${a.id}')" title="Open ${a.name}"` : `title="${a.name}"`}>
          <p class="text-xs font-bold text-slate-700 truncate">${a.name}</p>
          <p class="text-[10px] text-slate-400">${a.category} | ${sizeKB} KB${canOpen ? ' · tap to open' : ''}</p>
        </div>
        <button onclick="removeSheetAttachment('${sheetId}','${a.id}')" class="text-red-400 hover:text-red-600 text-xs flex-shrink-0" title="Remove">&#10005;</button>
      </div>`;
    }).join('')}</div>`;
}

// ══════════════════════════════════════════════════════════════════
//  GROUPED (Measurement-Book) ENTRY — item once, many lines, auto total
//  Coexists with the classic table; both read/write the same flat
//  `entries` model so all PDFs / abstracts keep working.
// ══════════════════════════════════════════════════════════════════
let _entryMode = 'classic'; // 'classic' | 'grouped'

export function getEntryMode() { return _entryMode; }

export function setEntryMode(mode) {
  _entryMode = mode === 'grouped' ? 'grouped' : 'classic';
  const tableC = document.getElementById('tableContainer');
  const groupedC = document.getElementById('groupedEntryContainer');
  const classicBtns = document.getElementById('classicEntryBtns');
  const groupedBtn = document.getElementById('groupedAddBtn');
  const modeBtn = document.getElementById('entryModeBtn');
  const grouped = _entryMode === 'grouped';
  if (tableC) tableC.classList.toggle('hide', grouped);
  if (groupedC) groupedC.classList.toggle('hide', !grouped);
  if (classicBtns) classicBtns.classList.toggle('hide', grouped);
  if (groupedBtn) groupedBtn.classList.toggle('hide', !grouped);
  if (modeBtn) modeBtn.textContent = grouped ? '▤ Classic View' : '⊞ Grouped View';
}

export function toggleEntryMode() {
  _bbsFlush();
  const entries = _collectEntries();           // read whatever mode is active now
  const target = _entryMode === 'grouped' ? 'classic' : 'grouped';
  setEntryMode(target);
  if (target === 'grouped') renderGroupedEntry(entries);
  else _renderClassicEntries(entries);
}

/** Read entries from whichever entry mode is currently active */
function _collectEntries() {
  return _entryMode === 'grouped' ? _groupedCollectEntries() : _classicCollectEntries();
}

/** Classic flat-table reader (was inline in saveEntries) */
function _classicCollectEntries() {
  const out = [];
  // Stable item id per measurement item (BBS bars are bound to it). Rows typed in Classic
  // without one join the first row of the same BOQ item / code+description.
  const rows = Array.from(document.getElementById('entryTableBody').rows);
  const keyOf = r => { const bi = r.querySelector('.boq-index-input')?.value ?? ''; return bi !== '' ? 'b:' + bi : 'c:' + (r.querySelector('.code-input')?.value || '') + '|' + (r.querySelector('.desc-input')?.value || ''); };
  const idByKey = {};
  rows.forEach(r => { const id = r.querySelector('.item-id-input')?.value; if (id && !idByKey[keyOf(r)]) idByKey[keyOf(r)] = id; });
  rows.forEach(r => {
    const code = r.querySelector('.code-input')?.value || '';
    const desc = r.querySelector('.desc-input')?.value || '';
    if (code || desc) {
      const entry = {
        code, description: desc, uom: r.querySelector('.uom-input')?.value || '',
        boqIndex: r.querySelector('.boq-index-input')?.value ?? '',
        nos: r.querySelector('.nos-input')?.value || '', l: r.querySelector('.l-input')?.value || '',
        b: r.querySelector('.b-input')?.value || '', h: r.querySelector('.h-input')?.value || '',
        qty: _roundMeasQty(r.querySelector('.qty-input')?.value),
        remarks: r.querySelector('.remarks-input')?.value || ''
      };
      const idEl = r.querySelector('.item-id-input');
      let itemId = idEl?.value || '';
      if (!itemId) { const k = keyOf(r); itemId = idByKey[k] || (idByKey[k] = _newItemId()); if (idEl) idEl.value = itemId; }
      entry.itemId = itemId;
      const customData = {};
      r.querySelectorAll('.custom-col-input, .custom-dim-input').forEach(inp => { customData[inp.dataset.colId] = inp.value || ''; });
      if (Object.keys(customData).length) entry.customData = customData;
      out.push(entry);
    }
  });
  return out;
}

/** Rebuild the classic table rows from a flat entries[] */
function _newItemId() { return 'mi_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function _renderClassicEntries(entries) {
  const tbody = document.getElementById('entryTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';
  const hasBOQ = _currentSheetBoqItems.length > 0;
  (entries || []).forEach(e => { const tr = document.createElement('tr'); tr.innerHTML = _buildRowHTML(hasBOQ, e); tbody.appendChild(tr); });
  _ensureMinRows(5);
}

// Measurement quantity decimal places (Settings → Print Config; default 2).
// Shared by classic + grouped views so both round the same way.
function _measDec() { return (state.printSettings?.measurementDecimals ?? 2); }
/** Round to the setting, trim trailing zeros, '' for empty/zero (for input display). */
function _fmtMeasQty(v) { const n = parseFloat(v); if (isNaN(n) || n === 0) return ''; return String(parseFloat(n.toFixed(_measDec()))); }
/** Round to the setting as a Number (for storing/totals). */
function _roundMeasQty(v) { const n = parseFloat(v); return isNaN(n) ? 0 : parseFloat(n.toFixed(_measDec())); }
if (typeof window !== 'undefined') window._fmtMeasQty = _fmtMeasQty;

function _gLineQty(tr) {
  const read = sel => { const raw = tr.querySelector(sel)?.value ?? ''; if (raw === '') return { v: 1, has: false }; const n = parseFloat(raw); return { v: isNaN(n) ? 1 : n, has: true }; };
  const nos = read('.g-nos'), l = read('.g-l'), b = read('.g-b'), h = read('.g-h');
  const any = nos.has || l.has || b.has || h.has;
  if (any) return nos.v * l.v * b.v * h.v;
  // No L×B×H dimensions — weight/count units (kg, MT, nos, bags, lump-sum):
  // use the quantity typed directly in the Qty cell.
  const qel = tr.querySelector('.g-qty');
  if (qel) { const qn = parseFloat(qel.value); if (!isNaN(qn)) return qn; }
  return 0;
}

export function calcGroupedLine(input) {
  const tr = input.closest('tr');
  if (!tr) return;
  const q = _gLineQty(tr);
  const qEl = tr.querySelector('.g-qty');
  if (qEl) qEl.value = _fmtMeasQty(q);
  _groupedItemTotal(input.closest('.g-item'));
}

function _groupedItemTotal(card) {
  if (!card) return;
  let total = 0;
  card.querySelectorAll('.g-line').forEach(tr => { total += _gLineQty(tr); });
  const uom = card.querySelector('.g-uom')?.value || '';
  const tEl = card.querySelector('.g-total');
  if (tEl) tEl.innerHTML = `<span class="msg-total-lbl">Item total</span><span class="msg-total-val">${_roundMeasQty(total)}</span><span class="msg-total-uom">${uom || ''}</span>`;
}

function _gLineHTML(d) {
  d = d || {};
  // Extra Classic-only fields (custom columns, coefficient) ride along so a trip through
  // Group View never drops them.
  const extra = (d.customData || d.coef) ? JSON.stringify({ customData: d.customData, coef: d.coef }).replace(/&/g, '&amp;').replace(/"/g, '&quot;') : '';
  const num = (cls, val, lbl, more = '') => `<td data-label="${lbl}"><input type="number" inputmode="decimal" enterkeyhint="next" step="any" class="${cls} msg-in msg-num-in" placeholder="—" value="${val || ''}" oninput="calcGroupedLine(this)"${more}></td>`;
  return `<tr class="g-line msg-line"${extra ? ` data-extra="${extra}"` : ''}>
    <td data-label="Particulars" class="msg-td-desc"><input type="text" class="g-label msg-in msg-text-in" enterkeyhint="next" placeholder="Description / location" value="${(d.remarks || '').replace(/"/g,'&quot;')}"></td>
    ${num('g-nos', d.nos, 'Nos')}${num('g-l', d.l, 'Length')}${num('g-b', d.b, 'Breadth')}${num('g-h', d.h, 'Height', ' onkeydown="window._gLineKey(event,this)"')}
    <td data-label="Quantity" class="msg-td-qty"><input type="number" inputmode="decimal" enterkeyhint="done" step="any" class="g-qty msg-qty" value="${_fmtMeasQty(d.qty)}" oninput="window._gQtyEdit(this)" title="Auto from L×B×H — or type directly for kg / MT / nos / bags"></td>
    <td class="msg-line-actions"><input type="checkbox" class="g-sel" title="Select line (to copy several at once)" onchange="window._gSelChanged(this)"><button onclick="window._gCopyLinePrompt(this)" title="Copy this line (or all ticked lines) to another item" class="msg-linebtn send">⤷</button><button onclick="duplicateGroupedLine(this)" title="Copy line below" class="msg-linebtn dup">⧉</button><button onclick="removeGroupedLine(this)" title="Delete line" class="msg-linebtn del">🗑</button></td>
  </tr>`;
}

// Enter / Next on a line's Particulars, Nos, L or B moves to the next field (phone keyboards).
if (typeof window !== 'undefined') document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const el = e.target?.closest?.('.g-line .g-label, .g-line .g-nos, .g-line .g-l, .g-line .g-b');
  if (!el) return;
  e.preventDefault();
  const order = ['.g-label', '.g-nos', '.g-l', '.g-b', '.g-h'], tr = el.closest('tr');
  const i = order.findIndex(c => el.matches(c));
  tr.querySelector(order[i + 1])?.focus();
});

/** Enter on the last cell adds a fresh line and jumps to it (Excel-style) */
window._gLineKey = function (e, el) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const card = el.closest('.g-item');
  const tb = card?.querySelector('.g-lines');
  if (!tb) return;
  tb.insertAdjacentHTML('beforeend', _gLineHTML({}));
  tb.lastElementChild?.querySelector('.g-label')?.focus();
};

/** Type-to-search BOQ autocomplete for a grouped item's code/description input */
window._gItemInput = function (input) {
  closeBoqDropdowns();
  const val = (input.value || '').trim().toLowerCase();
  if (!_currentSheetBoqItems.length && state.currentProjectId) _loadSheetProjectContext(state.currentProjectId);
  if (!val || !_currentSheetBoqItems.length) return;
  const projId = document.getElementById('sheetProjectSelect')?.value || state.currentProjectId;
  const usedQty = _calcUsedQtyPerBOQ(projId);
  const matches = _currentSheetBoqItems.map((it, idx) => ({ ...it, _idx: idx }))
    .filter(it => (it.code || '').toLowerCase().includes(val) || (it.description || '').toLowerCase().includes(val));
  const dd = document.createElement('div');
  dd.className = 'boq-dropdown';
  if (!matches.length) { dd.innerHTML = '<div class="boq-dd-empty">No matching BOQ items</div>'; _positionDropdown(dd, input); return; }
  const shown = matches.slice(0, _BOQ_DD_MAX);
  dd.innerHTML = `<div class="boq-dd-header">BOQ Items — ${matches.length} match${matches.length > 1 ? 'es' : ''}${matches.length > shown.length ? ' · keep typing to narrow' : ''}</div>`;
  const card = input.closest('.g-item');
  shown.forEach(item => {
    const refKey = item._boqRef || String(item._idx);
    const used = usedQty[refKey] || usedQty[item._idx] || 0;
    const bal = (item.qty || 0) - used;
    const balColor = bal <= 0 ? '#ef4444' : bal < (item.qty || 0) * 0.2 ? '#f59e0b' : '#ef8420';
    const div = document.createElement('div');
    div.className = 'boq-dd-item';
    const groupLabel = item._boqGroupName ? `<span class="dd-group" style="color:#6366f1;font-size:9px;font-weight:700;">[${item._boqGroupName}]</span> ` : '';
    div.innerHTML = `${groupLabel}<span class="dd-code">${item.code || '—'}</span> <span class="dd-desc">${item.description || ''}</span> <span class="dd-uom">${item.uom || ''}</span> <span class="dd-bal" style="color:${balColor}">Bal: ${bal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>`;
    div.onclick = () => _selectBOQItemForCard(card, item);
    dd.appendChild(div);
  });
  _positionDropdown(dd, input);
};

function _selectBOQItemForCard(card, item) {
  closeBoqDropdowns();
  if (!card) return;
  const c = card.querySelector('.g-code'); if (c) c.value = item.code || '';
  const d = card.querySelector('.g-desc'); if (d) d.value = item.description || '';
  const u = card.querySelector('.g-uom'); if (u) u.value = item.uom || '';
  const b = card.querySelector('.g-boq'); if (b) b.value = item._boqRef || item._idx || '';
  _groupedItemTotal(card);
}

export function addGroupedItem(data) {
  const container = document.getElementById('groupedEntryContainer');
  if (!container) return;
  let list = container.querySelector('.g-items');
  if (!list) { container.innerHTML = '<div class="g-items"></div>'; list = container.querySelector('.g-items'); }
  data = data || {};
  const hasBOQ = (_allSheetBoqItems || []).length > 0;
  const card = document.createElement('div');
  card.className = 'g-item msg-item';
  card.dataset.gid = data.itemId || _newItemId();
  const colClr = (c, n) => `<button onclick="clearColumn(this,'${c}')" title="Clear ${n} column" class="msg-colclear">✕</button>`;
  card.innerHTML = `
    <div class="msg-head">
      <div class="g-num msg-num">#</div>
      <div class="msg-idfields">
        <input type="text" autocomplete="off" class="g-code msg-code" value="${(data.code || '').replace(/"/g,'&quot;')}" placeholder="CODE" oninput="window._gItemInput(this)">
        <input type="text" autocomplete="off" class="g-desc msg-desc" value="${(data.description || '').replace(/"/g,'&quot;')}" placeholder="Item description — type to search BOQ" oninput="window._gItemInput(this)">
        <input type="text" class="g-uom msg-unit" value="${(data.uom || '').replace(/"/g,'&quot;')}" placeholder="Unit" oninput="window._gItemUomChanged(this)">
      </div>
      <input type="hidden" class="g-boq" value="${data.boqIndex ?? ''}">
      <div class="msg-head-actions">
        <button onclick="window._gCopyLinesPrompt(this)" class="msg-iconbtn" title="Copy all these measurement lines into another item (e.g. same shape for Shuttering)">⤷</button>
        <button onclick="duplicateGroupedItem(this)" class="msg-iconbtn" title="Duplicate this whole item">⧉</button>
        <button onclick="removeGroupedItem(this)" class="msg-iconbtn danger" title="Remove item">🗑</button>
      </div>
    </div>
    <div class="msg-tablewrap"><table class="msg-table"><thead><tr>
      <th class="msg-th-desc">Particulars</th>
      <th>Nos${colClr('nos', 'Nos')}</th>
      <th>Length${colClr('l', 'Length')}</th>
      <th>Breadth${colClr('b', 'Breadth')}</th>
      <th>Height${colClr('h', 'Height')}</th>
      <th class="msg-th-qty">Quantity</th>
      <th class="msg-th-sel"><input type="checkbox" class="g-selall" title="Select all lines" onchange="window._gSelAll(this)"></th>
    </tr></thead><tbody class="g-lines"></tbody></table></div>
    <div class="msg-foot">
      <div class="msg-foot-left">
        <button onclick="addGroupedLine(this)" class="msg-addline">+ Add line</button>
        <button onclick="window._gCopySelectedPrompt(this)" class="msg-copysel hide">⤷ Copy <span class="g-selcount">0</span> selected</button>
        <div class="msg-fill">
          <span class="msg-fill-lbl">Fill all</span>
          <input type="number" class="g-fill-nos" placeholder="Nos">
          <input type="number" class="g-fill-l" placeholder="L">
          <input type="number" class="g-fill-b" placeholder="B">
          <input type="number" class="g-fill-h" placeholder="H">
          <button onclick="applyToAllLines(this)" class="msg-fill-apply">Apply</button>
          <button onclick="clearAllLines(this)" class="msg-fill-clear" title="Clear all measurements for this item">Clear</button>
        </div>
      </div>
      <div class="g-total msg-total"><span class="msg-total-lbl">Item total</span><span class="msg-total-val">0.000</span><span class="msg-total-uom"></span></div>
    </div>
    <button type="button" class="g-bbs-btn" aria-expanded="false" onclick="window._gBbsToggle(this)"><span>🔩 Steel (BBS)</span><span class="g-bbs-sum">Add bars</span><span class="g-bbs-chev">▾</span></button>
    <div class="g-bbs"></div>`;
  list.appendChild(card);
  const linesTb = card.querySelector('.g-lines');
  const lines = data.lines && data.lines.length ? data.lines : [{}];
  lines.forEach(ln => linesTb.insertAdjacentHTML('beforeend', _gLineHTML(ln)));
  _groupedItemTotal(card);
  _renumberGroupedItems();
  _gBbsSummary(card);
  if (_gOpenBbs.has(card.dataset.gid)) { card.classList.add('bbs-open'); card.querySelector('.g-bbs-btn')?.setAttribute('aria-expanded', 'true'); _gBbsRender(card); }
}

export function addGroupedLine(btn) {
  const card = btn.closest('.g-item');
  const tb = card?.querySelector('.g-lines');
  if (tb) { tb.insertAdjacentHTML('beforeend', _gLineHTML({})); }
}

export function removeGroupedLine(btn) {
  const card = btn.closest('.g-item');
  btn.closest('tr')?.remove();
  _groupedItemTotal(card);
}

/** Fill the "Apply to all" values into every line of the item (blank fields are skipped) */
export function applyToAllLines(btn) {
  const card = btn.closest('.g-item');
  if (!card) return;
  const nos = card.querySelector('.g-fill-nos')?.value ?? '';
  const l = card.querySelector('.g-fill-l')?.value ?? '';
  const b = card.querySelector('.g-fill-b')?.value ?? '';
  const h = card.querySelector('.g-fill-h')?.value ?? '';
  if (nos === '' && l === '' && b === '' && h === '') { showToast('Enter a value to apply first', 'warning'); return; }
  // If any lines are ticked, fill ONLY those; otherwise fill every line.
  const allRows = Array.from(card.querySelectorAll('.g-line'));
  const ticked = allRows.filter(tr => tr.querySelector('.g-sel')?.checked);
  const rows = ticked.length ? ticked : allRows;
  rows.forEach(tr => {
    if (nos !== '') tr.querySelector('.g-nos').value = nos;
    if (l !== '') tr.querySelector('.g-l').value = l;
    if (b !== '') tr.querySelector('.g-b').value = b;
    if (h !== '') tr.querySelector('.g-h').value = h;
    const q = _gLineQty(tr); const qe = tr.querySelector('.g-qty'); if (qe) qe.value = _fmtMeasQty(q);
  });
  _groupedItemTotal(card);
  if (ticked.length) {
    // Done filling — clear the selection so the ticks reset.
    ticked.forEach(tr => { const cb = tr.querySelector('.g-sel'); if (cb) cb.checked = false; });
    _gUpdateSelUI(card);
    showToast(`Applied to ${ticked.length} selected line${ticked.length > 1 ? 's' : ''}`, 'success');
  }
}

/** Clear one specific column (nos/l/b/h) across every line of the item */
export function clearColumn(btn, col) {
  const card = btn.closest('.g-item');
  if (!card) return;
  card.querySelectorAll('.g-line .g-' + col).forEach(inp => { inp.value = ''; });
  card.querySelectorAll('.g-line').forEach(tr => { const q = _gLineQty(tr); const qe = tr.querySelector('.g-qty'); if (qe) qe.value = _fmtMeasQty(q); });
  _groupedItemTotal(card);
}

/** Clear all measurement data (label + dims + qty) for every line in the item */
export function clearAllLines(btn) {
  const card = btn.closest('.g-item');
  if (!card) return;
  if (!confirm('Clear all measurement values for this item?')) return;
  card.querySelectorAll('.g-line').forEach(tr => {
    ['.g-label', '.g-nos', '.g-l', '.g-b', '.g-h', '.g-qty'].forEach(s => { const e = tr.querySelector(s); if (e) e.value = ''; });
  });
  ['.g-fill-nos', '.g-fill-l', '.g-fill-b', '.g-fill-h'].forEach(s => { const e = card.querySelector(s); if (e) e.value = ''; });
  _groupedItemTotal(card);
}

export function removeGroupedItem(btn) {
  const card = btn.closest('.g-item');
  const bars = card ? _bbs.filter(r => r.item && r.item === _gItemId(card) && bbsRowHasData(r)).length : 0;
  if (!confirm(`Remove this item and all its measurement lines${bars ? ` and ${bars} steel bar${bars === 1 ? '' : 's'}` : ''}?`)) return;
  if (card) { const gid = _gItemId(card); const before = _bbs.length; _bbs = _bbs.filter(r => !(r.item && r.item === gid)); if (_bbs.length !== before) { _bbsChanged(); _renderBbsTable(); } }
  card?.remove();
  _renumberGroupedItems();
}

/** Copy a measurement line right below itself (engineer-style: tweak only the changed dim) */
export function duplicateGroupedLine(btn) {
  const tr = btn.closest('tr');
  if (!tr) return;
  const d = {
    remarks: tr.querySelector('.g-label')?.value || '',
    nos: tr.querySelector('.g-nos')?.value || '',
    l: tr.querySelector('.g-l')?.value || '',
    b: tr.querySelector('.g-b')?.value || '',
    h: tr.querySelector('.g-h')?.value || '',
    qty: tr.querySelector('.g-qty')?.value || ''
  };
  if (tr.dataset.extra) { try { Object.assign(d, JSON.parse(tr.dataset.extra)); } catch {} }
  tr.insertAdjacentHTML('afterend', _gLineHTML(d));
  _groupedItemTotal(tr.closest('.g-item'));
  // focus the new line's Height field (the value engineers usually change)
  const next = tr.nextElementSibling;
  const fEl = next?.querySelector('.g-h');
  if (fEl) { fEl.focus(); fEl.select(); }
}

/** Copy a whole item (code/description + all its lines) as a new item */
export function duplicateGroupedItem(btn) {
  const card = btn.closest('.g-item');
  if (!card) return;
  const data = {
    code: card.querySelector('.g-code')?.value || '',
    description: card.querySelector('.g-desc')?.value || '',
    uom: card.querySelector('.g-uom')?.value || '',
    boqIndex: card.querySelector('.g-boq')?.value || '',
    lines: Array.from(card.querySelectorAll('.g-line')).map(tr => ({
      remarks: tr.querySelector('.g-label')?.value || '', nos: tr.querySelector('.g-nos')?.value || '',
      l: tr.querySelector('.g-l')?.value || '', b: tr.querySelector('.g-b')?.value || '',
      h: tr.querySelector('.g-h')?.value || '', qty: tr.querySelector('.g-qty')?.value || ''
    }))
  };
  addGroupedItem(data);
  // move the newly appended card to sit right after the source
  const list = card.parentElement;
  const newCard = list?.lastElementChild;
  if (newCard && card.nextSibling) list.insertBefore(newCard, card.nextSibling);
  _renumberGroupedItems();
}

// Read a grouped item's measurement lines (dims + label), for copying elsewhere.
function _gReadLines(card) {
  return Array.from(card.querySelectorAll('.g-line')).map(tr => ({
    remarks: tr.querySelector('.g-label')?.value || '',
    nos: tr.querySelector('.g-nos')?.value || '',
    l: tr.querySelector('.g-l')?.value || '',
    b: tr.querySelector('.g-b')?.value || '',
    h: tr.querySelector('.g-h')?.value || '',
    qty: tr.querySelector('.g-qty')?.value || '',
  }));
}
const _gEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Read ONE measurement line's data (dims + label).
function _gReadLine(tr) {
  return {
    remarks: tr.querySelector('.g-label')?.value || '',
    nos: tr.querySelector('.g-nos')?.value || '',
    l: tr.querySelector('.g-l')?.value || '',
    b: tr.querySelector('.g-b')?.value || '',
    h: tr.querySelector('.g-h')?.value || '',
    qty: tr.querySelector('.g-qty')?.value || '',
  };
}
const _gLineHasData = d => !!(d.remarks || d.nos || d.l || d.b || d.h || d.qty);

// Insert a set of lines into a target item, or into a new blank item.
function _gInsertLines(targetCard, lines, srcCard) {
  closeBoqDropdowns();   // close the copy menu after a target is picked
  if (!lines.length) { showToast('Nothing to copy', 'warning'); return; }
  if (targetCard) {
    const tb = targetCard.querySelector('.g-lines');
    if (!tb) return;
    // Drop fully-empty starter lines so copied rows don't leave a stray blank.
    tb.querySelectorAll('.g-line').forEach(tr => {
      const empty = ['.g-label', '.g-nos', '.g-l', '.g-b', '.g-h'].every(s => !(tr.querySelector(s)?.value || '').trim());
      if (empty) tr.remove();
    });
    lines.forEach(d => tb.insertAdjacentHTML('beforeend', _gLineHTML(d)));
    _groupedItemTotal(targetCard);
    const no = (targetCard.querySelector('.g-num')?.textContent || '').trim();
    showToast(`Copied ${lines.length} line${lines.length > 1 ? 's' : ''} to item #${no}`, 'success');
    targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else {
    addGroupedItem({ lines });   // new item with just the copied dimensions
    const container = document.getElementById('groupedEntryContainer');
    const last = container?.querySelector('.g-items .g-item:last-child');
    last?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    last?.querySelector('.g-code')?.focus();
    showToast(`New item created with ${lines.length} copied line${lines.length > 1 ? 's' : ''} — now add its code/description`, 'success');
  }
  // Clear the source selection after a copy.
  if (srcCard) { srcCard.querySelectorAll('.g-sel:checked').forEach(c => { c.checked = false; }); _gUpdateSelUI(srcCard); }
}

// Build the "copy to…" menu (other items + New item). Deferred one tick so the
// global click-away that closes .boq-dropdown fires for THIS click first.
function _gShowCopyMenu(src, btn, lines, header) {
  if (!lines.length) { showToast('Nothing to copy', 'warning'); return; }
  closeBoqDropdowns();
  setTimeout(() => {
    const items = Array.from(document.querySelectorAll('#groupedEntryContainer .g-item'));
    const dd = document.createElement('div');
    dd.className = 'boq-dropdown g-copymenu';
    dd.innerHTML = `<div class="boq-dd-header">${header}</div>`;
    items.forEach(it => {
      if (it === src) return;
      const no = (it.querySelector('.g-num')?.textContent || '').trim();
      const code = it.querySelector('.g-code')?.value || '';
      const desc = it.querySelector('.g-desc')?.value || '';
      const row = document.createElement('div');
      row.className = 'boq-dd-item';
      row.innerHTML = `<span class="dd-code">#${_gEsc(no)}</span> <span class="dd-desc">${_gEsc((code ? code + ' — ' : '') + (desc || '(untitled item)'))}</span>`;
      row.onclick = () => _gInsertLines(it, lines, src);
      dd.appendChild(row);
    });
    const newRow = document.createElement('div');
    newRow.className = 'boq-dd-item';
    newRow.style.borderTop = '1px solid #e2e8f0';
    newRow.innerHTML = `<span class="dd-code" style="color:#6366f1;">＋ New item</span> <span class="dd-desc">copy into a fresh blank item (e.g. Shuttering)</span>`;
    newRow.onclick = () => _gInsertLines(null, lines, src);
    dd.appendChild(newRow);
    _positionDropdown(dd, btn);
  }, 0);
}

/** Item header ⤷ — copy ALL of this item's lines. */
window._gCopyLinesPrompt = function (btn) {
  const src = btn.closest('.g-item'); if (!src) return;
  const lines = _gReadLines(src).filter(_gLineHasData);
  if (!lines.length) { showToast('This item has no measurement lines to copy yet', 'warning'); return; }
  _gShowCopyMenu(src, btn, lines, `Copy ${lines.length} line${lines.length > 1 ? 's' : ''} to…`);
};

/** Per-line ⤷ — copy THIS single line (or, if lines are ticked, all ticked ones). */
window._gCopyLinePrompt = function (btn) {
  const tr = btn.closest('tr'); const src = btn.closest('.g-item');
  if (!tr || !src) return;
  const checked = Array.from(src.querySelectorAll('.g-line')).filter(r => r.querySelector('.g-sel')?.checked);
  if (checked.length) {   // a multi-selection is active → copy all ticked lines
    const lines = checked.map(_gReadLine).filter(_gLineHasData);
    if (!lines.length) { showToast('Ticked lines are empty', 'warning'); return; }
    _gShowCopyMenu(src, btn, lines, `Copy ${lines.length} selected line${lines.length > 1 ? 's' : ''} to…`);
    return;
  }
  const d = _gReadLine(tr);
  if (!_gLineHasData(d)) { showToast('This line is empty — nothing to copy', 'warning'); return; }
  const lbl = (d.remarks || '').trim();
  _gShowCopyMenu(src, btn, [d], `Copy line${lbl ? ' “' + _gEsc(lbl) + '”' : ''} to…`);
};

/** Footer "Copy N selected" — copy all ticked lines of the item. */
window._gCopySelectedPrompt = function (btn) {
  const src = btn.closest('.g-item'); if (!src) return;
  const checked = Array.from(src.querySelectorAll('.g-line')).filter(r => r.querySelector('.g-sel')?.checked);
  const lines = checked.map(_gReadLine).filter(_gLineHasData);
  if (!lines.length) { showToast('Tick one or more lines first', 'warning'); return; }
  _gShowCopyMenu(src, btn, lines, `Copy ${lines.length} selected line${lines.length > 1 ? 's' : ''} to…`);
};

/** Line checkbox / select-all handling + the "N selected" footer button. */
window._gSelChanged = function (cb) { _gUpdateSelUI(cb.closest('.g-item')); };
window._gSelAll = function (cb) {
  const card = cb.closest('.g-item'); if (!card) return;
  card.querySelectorAll('.g-line .g-sel').forEach(c => { c.checked = cb.checked; });
  _gUpdateSelUI(card);
};
function _gUpdateSelUI(card) {
  if (!card) return;
  const boxes = Array.from(card.querySelectorAll('.g-line .g-sel'));
  const n = boxes.filter(c => c.checked).length;
  const btn = card.querySelector('.msg-copysel');
  if (btn) { btn.classList.toggle('hide', n === 0); const c = btn.querySelector('.g-selcount'); if (c) c.textContent = n; }
  const all = card.querySelector('.g-selall');
  if (all) { all.checked = n > 0 && n === boxes.length; all.indeterminate = n > 0 && n < boxes.length; }
  const fillLbl = card.querySelector('.msg-fill-lbl');
  if (fillLbl) fillLbl.textContent = n > 0 ? `Fill ${n} selected` : 'Fill all';
  card.querySelectorAll('.g-line').forEach(tr => tr.classList.toggle('g-line-sel', !!tr.querySelector('.g-sel')?.checked));
}

function _renumberGroupedItems() {
  document.querySelectorAll('#groupedEntryContainer .g-item .g-num').forEach((el, i) => { el.textContent = i + 1; });
}

window._gItemUomChanged = function (inp) { _groupedItemTotal(inp.closest('.g-item')); };
// Direct quantity typed in the Qty cell (for kg / MT / nos / lump-sum items).
window._gQtyEdit = function (el) { _groupedItemTotal(el.closest('.g-item')); };

/** Render grouped cards from a flat entries[] */
export function renderGroupedEntry(entries) {
  const container = document.getElementById('groupedEntryContainer');
  if (!container) return;
  container.innerHTML = '<div class="g-items"></div>';
  const groups = [];
  const byKey = {};
  (entries || []).forEach(e => {
    // Group by the stable item id when there is one (two cards on the same BOQ item stay two).
    const key = e.itemId ? 'i:' + e.itemId : ((e.boqIndex !== '' && e.boqIndex != null ? 'b:' + e.boqIndex : '') || ('c:' + (e.code || '') + '|' + (e.description || '')));
    if (!byKey[key]) { byKey[key] = { itemId: e.itemId, code: e.code, description: e.description, uom: e.uom, boqIndex: e.boqIndex, lines: [] }; groups.push(byKey[key]); }
    byKey[key].lines.push({ remarks: e.remarks, nos: e.nos, l: e.l, b: e.b, h: e.h, coef: e.coef, qty: e.qty, customData: e.customData });
  });
  if (!groups.length) { addGroupedItem(); return; }
  groups.forEach(g => addGroupedItem(g));
}

/** Read grouped cards → flat entries[] */
function _groupedCollectEntries() {
  const out = [];
  document.querySelectorAll('#groupedEntryContainer .g-item').forEach(card => {
    const code = card.querySelector('.g-code')?.value || '';
    const desc = card.querySelector('.g-desc')?.value || '';
    const uom = card.querySelector('.g-uom')?.value || '';
    const boqIndex = card.querySelector('.g-boq')?.value ?? '';
    const itemId = _gItemId(card);
    if (!code && !desc) return;
    card.querySelectorAll('.g-line').forEach(tr => {
      const nos = tr.querySelector('.g-nos')?.value || '';
      const l = tr.querySelector('.g-l')?.value || '';
      const b = tr.querySelector('.g-b')?.value || '';
      const h = tr.querySelector('.g-h')?.value || '';
      const label = tr.querySelector('.g-label')?.value || '';
      const qtyField = tr.querySelector('.g-qty')?.value || '';
      const qty = _gLineQty(tr);
      // Keep the line if it has dimensions, a label, OR a directly-typed quantity
      // (weight/count units like kg, MT, nos, bags) — previously these were dropped.
      if (nos || l || b || h || label || qtyField) {
        const e = { code, description: desc, uom, boqIndex, itemId, nos, l, b, h, qty: _roundMeasQty(qty), remarks: label };
        if (tr.dataset.extra) { try { const x = JSON.parse(tr.dataset.extra); if (x.customData) e.customData = x.customData; if (x.coef) e.coef = x.coef; } catch {} }
        out.push(e);
      }
    });
  });
  return out;
}

// Self-register grouped handlers on window (for inline onclick in app.html)
if (typeof window !== 'undefined') {
  Object.assign(window, { setEntryMode, toggleEntryMode, addGroupedItem, addGroupedLine, removeGroupedLine, removeGroupedItem, calcGroupedLine, renderGroupedEntry, duplicateGroupedLine, duplicateGroupedItem, applyToAllLines, clearAllLines, clearColumn });
}
