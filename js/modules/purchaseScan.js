/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Purchase Bill OCR Scan
 * ═══════════════════════════════════════════════════════════
 * Client-side OCR (Tesseract.js) for the purchase-bill panel. The user picks a
 * photo or PDF of a vendor bill; we read the text in the browser (no server, no
 * API key), parse out vendor / bill no / date / line items, and hand the draft
 * to window.purApplyScan() which fills the open form for the user to verify.
 *
 * The OCR engine (~2-4 MB) and the PDF rasterizer are fetched lazily from a CDN
 * the FIRST time a scan runs, then cached by the browser. A scan therefore
 * needs network on first use; after that it works from cache.
 *
 * OCR of varied paper bills is imperfect by nature — the result is always a
 * DRAFT the user reviews before saving. We never auto-save a scanned bill.
 * ═══════════════════════════════════════════════════════════
 */

import { showToast } from './utils.js';

const TESSERACT_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
// PDF rasterizer is vendored locally (shared with docControl) — works offline.
const PDFJS_SRC = new URL('../vendor/pdfjs/pdf.min.js', import.meta.url).href;
const PDFJS_WORKER = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;

const MAX_PDF_PAGES = 3;       // OCR at most the first N pages of a PDF
const MAX_ITEMS = 60;          // safety cap on detected line items

/* ── lazy script loader ─────────────────────────────────────── */
function _loadScript(src) {
  return new Promise((resolve, reject) => {
    if ([...document.scripts].some(s => s.src === src)) return resolve();
    const el = document.createElement('script');
    el.src = src; el.async = true;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(el);
  });
}

/* ── progress overlay ───────────────────────────────────────── */
function _overlay() {
  let o = document.getElementById('purScanOverlay');
  if (o) return o;
  o = document.createElement('div');
  o.id = 'purScanOverlay';
  o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(2px);';
  o.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:26px 30px;width:min(360px,88vw);box-shadow:0 20px 60px rgba(0,0,0,.35);text-align:center;">'
    + '<div style="font-size:30px;margin-bottom:8px;">🧾</div>'
    + '<div id="purScanMsg" style="font-weight:800;color:#1e293b;font-size:15px;">Reading your bill…</div>'
    + '<div id="purScanSub" style="color:#64748b;font-size:12px;margin-top:4px;">Preparing the scanner</div>'
    + '<div style="height:8px;background:#e2e8f0;border-radius:999px;margin-top:16px;overflow:hidden;">'
    + '<div id="purScanBar" style="height:100%;width:4%;background:linear-gradient(90deg,#2563eb,#1d4ed8);border-radius:999px;transition:width .25s;"></div></div>'
    + '<button type="button" id="purScanCancel" style="margin-top:16px;padding:7px 14px;background:#f1f5f9;color:#475569;border:none;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;">Cancel</button>'
    + '</div>';
  document.body.appendChild(o);
  return o;
}
function _setProgress(pct, msg, sub) {
  const bar = document.getElementById('purScanBar');
  const m = document.getElementById('purScanMsg');
  const s = document.getElementById('purScanSub');
  if (bar) bar.style.width = Math.max(4, Math.min(100, Math.round(pct))) + '%';
  if (m && msg) m.textContent = msg;
  if (s && sub != null) s.textContent = sub;
}
function _closeOverlay() { document.getElementById('purScanOverlay')?.remove(); }

/* ── PDF → canvases ─────────────────────────────────────────── */
async function _pdfToCanvases(file) {
  await _loadScript(PDFJS_SRC);
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib) throw new Error('PDF reader unavailable');
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const n = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const canvases = [];
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    canvases.push(canvas);
  }
  return canvases;
}

/* ── run OCR, return concatenated text ──────────────────────── */
let _cancelled = false;
async function _ocr(sources) {
  await _loadScript(TESSERACT_SRC);
  const Tesseract = window.Tesseract;
  if (!Tesseract) throw new Error('OCR engine unavailable');
  const worker = await Tesseract.createWorker('eng', 1, {
    logger: m => {
      if (m.status === 'recognizing text') _setProgress(30 + m.progress * 65, 'Reading your bill…', 'Extracting text ' + Math.round(m.progress * 100) + '%');
      else if (m.status) _setProgress(10, 'Preparing the scanner…', m.status);
    },
  });
  try {
    let out = '';
    for (let i = 0; i < sources.length; i++) {
      if (_cancelled) break;
      const { data } = await worker.recognize(sources[i]);
      out += (data.text || '') + '\n';
    }
    return out;
  } finally {
    await worker.terminate();
  }
}

/* ── parsing helpers ────────────────────────────────────────── */
const _STOP = /\b(total|subtotal|sub total|grand total|taxable|cgst|sgst|igst|gst|round|roundoff|round off|amount in words|balance|discount|freight|transport|loading|advance|tds)\b/i;

function _toISO(d, m, y) {
  y = +y; if (y < 100) y += 2000;
  d = +d; m = +m;
  if (m > 12 && d <= 12) { const t = d; d = m; m = t; }   // looks like mm/dd → swap
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const _MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function _findDate(text) {
  let m = text.match(/\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})\b/);
  if (m) { const iso = _toISO(m[1], m[2], m[3]); if (iso) return iso; }
  m = text.match(/\b(\d{1,2})\s*[-\s]\s*([A-Za-z]{3,9})\s*[-\s]\s*(\d{2,4})\b/);
  if (m) { const mo = _MONTHS[m[2].slice(0, 3).toLowerCase()]; if (mo) { const iso = _toISO(m[1], mo, m[3]); if (iso) return iso; } }
  return '';
}

function _findBillNo(text) {
  const re = /(?:tax\s*invoice|invoice|bill|inv|voucher)\s*(?:no\.?|number|#)?\s*[:#.\-]?\s*([A-Za-z0-9\/\-]*\d[A-Za-z0-9\/\-]*)/gi;
  let m;
  while ((m = re.exec(text))) { const v = m[1].trim(); if (v.length >= 3 && v.length <= 25) return v; }
  return '';
}

function _findGstins(text) {
  return (text.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z\d]{2}\b/g) || []);
}

const _GST_RATES = new Set([0, 5, 12, 18, 28]);
// Metadata lines that must never be read as a line item.
const _META = /\b(gstin|gst\s*no|pan|invoice|bill\s*no|bill\s*to|ship\s*to|state\s*(code|name)|phone|mobile|e-?mail|address|dispatch|vehicle|e-?way|order\s*no|po\s*no|hsn\s*\/?\s*sac|description|particulars|sr\.?\s*no|date)\b/i;
// Unit-column words that sit between qty and rate on a row.
const _UNIT = /^(bags?|kgs?|kg|mt|tons?|tonnes?|nos?|pcs?|pieces?|cum|cft|sqm|sqft|rmt|rft|brass|ltrs?|litres?|liters?|box(es)?|bundles?|qtls?|quintal|gram|grams|gms?|g|ml|units?|pair|set|rolls?|sheets?|coils?|drums?)$/i;
const _isNum = t => /^\d+(\.\d+)?%?$/.test(t);

/** Pull a draft line item out of one text line, or null. */
function _parseItemLine(line) {
  if (_STOP.test(line) || _META.test(line)) return null;
  let s = line.replace(/[₹$]/g, ' ').replace(/(\d),(?=\d{3}\b)/g, '$1'); // strip thousands commas
  s = s.replace(/^\s*\d{1,3}[.)]?\s+(?=[A-Za-z])/, '');                   // strip leading "Sr no"
  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.length < 3) return null;
  const numeric = tokens.filter(t => _isNum(t) && !t.endsWith('%'));
  if (numeric.length < 2) return null;

  // GST %
  let taxPct;
  for (const t of tokens) { const mm = t.match(/^(\d{1,2})%$/); if (mm && _GST_RATES.has(+mm[1])) { taxPct = +mm[1]; break; } }

  // Numeric values; drop a leading 4-8 digit HSN when there are extra columns.
  let raw = numeric.map(parseFloat).filter(v => v > 0 && v < 1e9);
  let hsn;
  if (raw.length >= 4) {
    const f = tokens.find(t => /^\d{4,8}$/.test(t));
    if (f) { const i = raw.indexOf(parseFloat(f)); if (i > -1 && i <= 1) { hsn = f; raw.splice(i, 1); } }
  }
  if (raw.length < 2) return null;

  let qty, rate;
  if (raw.length >= 3) {
    const amount = raw[raw.length - 1], r = raw[raw.length - 2], q = raw[raw.length - 3];
    // Accept qty/rate when q*r ≈ amount (within 8%), else fall back to the first two.
    if (amount > 0 && Math.abs(q * r - amount) / amount <= 0.08) { qty = q; rate = r; }
    else { qty = raw[0]; rate = raw[1]; }
  } else {
    qty = raw[0]; rate = raw[1];
  }
  if (!(qty > 0) || !(rate > 0) || qty > 1e6 || rate > 1e8) return null;

  // Description = leading tokens before the numeric/unit tail.
  const nameToks = [];
  for (const t of tokens) {
    if (_isNum(t)) { if (nameToks.length) break; else continue; }
    if (_UNIT.test(t)) { if (nameToks.length) break; else continue; }
    nameToks.push(t);
  }
  const name = nameToks.join(' ').replace(/[^A-Za-z0-9 .&\/-]/g, '').trim();
  if (name.replace(/[^A-Za-z]/g, '').length < 3) return null;   // need a real description
  return { name: name.slice(0, 60), qty, rate, hsn, taxPct };
}

function _parseBill(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    if (items.length >= MAX_ITEMS) break;
    const it = _parseItemLine(line);
    if (it) items.push(it);
  }
  return {
    vendorName: lines.slice(0, 6).join(' '),   // top-of-bill text; matched loosely against vendor master
    gstins: _findGstins(text),
    billNo: _findBillNo(text),
    dateISO: _findDate(text),
    items,
    rawText: text,
  };
}

/* ── native / platform helpers ──────────────────────────────── */
function _isNative() {
  const C = window.Capacitor;
  return !!(C && (typeof C.isNativePlatform === 'function' ? C.isNativePlatform() : (C.platform && C.platform !== 'web')));
}
function _cameraPlugin() { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Camera; }

/* ── OCR + parse + apply (shared by every entry point) ──────── */
async function _scanAndApply(sources) {
  _cancelled = false;
  _overlay();
  document.getElementById('purScanCancel')?.addEventListener('click', () => { _cancelled = true; _closeOverlay(); }, { once: true });
  try {
    _setProgress(14, 'Preparing the scanner…', 'First scan downloads the engine (~3 MB)');
    if (_cancelled) return;
    const text = await _ocr(sources);
    if (_cancelled) return;
    if (!text || text.replace(/\s/g, '').length < 10) {
      _closeOverlay();
      showToast('Could not read any text — try a clearer, straight photo', 'error');
      return;
    }
    _setProgress(98, 'Filling the form…', 'Matching vendor & materials');
    const draft = _parseBill(text);
    const summary = (typeof window.purApplyScan === 'function') ? window.purApplyScan(draft) : null;
    _closeOverlay();

    if (summary) {
      const bits = [];
      if (summary.vendor) bits.push('vendor');
      if (summary.billNo) bits.push('bill no');
      if (summary.date) bits.push('date');
      if (summary.items) bits.push(summary.items + ' item' + (summary.items > 1 ? 's' : ''));
      const got = bits.length ? bits.join(', ') : 'some text';
      let msg = 'Scanned ✓ Filled ' + got + '. Please review before saving.';
      if (summary.unmatched) msg += ' ' + summary.unmatched + ' item' + (summary.unmatched > 1 ? 's' : '') + ' need a material — see the Ref column.';
      showToast(msg, bits.length ? 'success' : 'info');
    } else {
      showToast('Scan finished but the form could not be filled', 'error');
    }
  } catch (err) {
    _closeOverlay();
    const net = /load|network|fetch/i.test(err && err.message || '');
    showToast(net ? 'Scanner needs internet on first use — check your connection' : ('Scan failed: ' + (err && err.message || 'unknown error')), 'error');
    console.error('[purchaseScan]', err);
  }
}

/* ── the source chooser (native only) ───────────────────────── */
function _chooser(onPhoto, onFile) {
  const o = document.createElement('div');
  o.id = 'purScanChooser';
  o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:flex-end;justify-content:center;';
  const btn = (icon, label, sub) => `<button type="button" style="display:flex;align-items:center;gap:14px;width:100%;padding:16px 18px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;text-align:left;cursor:pointer;">`
    + `<span style="font-size:26px;">${icon}</span><span><span style="display:block;font-weight:800;color:#1e293b;font-size:15px;">${label}</span><span style="display:block;color:#64748b;font-size:12px;">${sub}</span></span></button>`;
  o.innerHTML =
    '<div style="background:#f8fafc;border-radius:20px 20px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));width:min(460px,100%);box-shadow:0 -10px 40px rgba(0,0,0,.25);">'
    + '<div style="font-weight:900;color:#0f172a;font-size:16px;margin:2px 4px 14px;">Scan purchase bill</div>'
    + '<div style="display:flex;flex-direction:column;gap:10px;">'
    + '<div id="purChoosePhoto">' + btn('📷', 'Take Photo', 'Use the camera on a paper bill') + '</div>'
    + '<div id="purChooseFile">' + btn('📄', 'Choose File or PDF', 'Pick an image or PDF from the device') + '</div>'
    + '</div>'
    + '<button type="button" id="purChooseCancel" style="margin-top:14px;width:100%;padding:13px;background:#e2e8f0;color:#475569;border:none;border-radius:12px;font-size:14px;font-weight:800;cursor:pointer;">Cancel</button>'
    + '</div>';
  document.body.appendChild(o);
  const close = () => o.remove();
  o.addEventListener('click', e => { if (e.target === o) close(); });
  o.querySelector('#purChoosePhoto').addEventListener('click', () => { close(); onPhoto(); });
  o.querySelector('#purChooseFile').addEventListener('click', () => { close(); onFile(); });
  o.querySelector('#purChooseCancel').addEventListener('click', close);
}

/* ── file picker (image or PDF) ─────────────────────────────── */
function _openFilePicker() {
  let input = document.getElementById('purScanFile');
  if (!input) {
    input = document.createElement('input');
    input.type = 'file';
    input.id = 'purScanFile';
    input.accept = 'image/*,application/pdf';
    input.style.display = 'none';
    input.addEventListener('change', () => { const f = input.files && input.files[0]; input.value = ''; if (f) window.purScanHandleFile(f); });
    document.body.appendChild(input);
  }
  input.click();
}

/* ── take a photo with the native camera ────────────────────── */
async function _takePhoto() {
  const cam = _cameraPlugin();
  if (!cam) { _openFilePicker(); return; }   // fallback if the plugin isn't present
  try {
    // Downscale + moderate quality: a full-res base64 dataUrl is heavy and the
    // memory spike can make Android kill & recreate the WebView Activity (which
    // used to drop the session). ~1600px wide is ample for OCR and far lighter.
    const photo = await cam.getPhoto({ quality: 60, width: 1600, allowEditing: false, resultType: 'dataUrl', source: 'CAMERA', correctOrientation: true, saveToGallery: false });
    if (photo && photo.dataUrl) window.purScanHandleImage(photo.dataUrl);
  } catch (err) {
    // The user cancelling the camera is not an error.
    if (!/cancel/i.test(err && err.message || '')) {
      const denied = /denied|permission/i.test(err && err.message || '');
      showToast(denied ? 'Camera permission is needed to photograph the bill — enable it in app settings' : 'Could not open the camera', 'error');
      console.error('[purchaseScan] camera', err);
    }
  }
}

/* ── public entry points ────────────────────────────────────── */

/** Scan button in the panel: native → chooser (camera / file); web → file picker. */
window.purScanBill = function () {
  if (!document.getElementById('plFormTableBody')) { showToast('Open a purchase bill first', 'error'); return; }
  if (_isNative() && _cameraPlugin()) _chooser(_takePhoto, _openFilePicker);
  else _openFilePicker();   // desktop/web: the browser's own picker already offers camera + files on mobile
};

/** OCR a chosen file (image or PDF) and apply the draft to the open form. */
window.purScanHandleFile = async function (file) {
  let sources;
  try {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      _overlay(); _setProgress(12, 'Opening PDF…', 'Rendering pages');
      sources = await _pdfToCanvases(file);
      _closeOverlay();
      if (!sources.length) { showToast('No pages found in PDF', 'error'); return; }
    } else {
      sources = [file];
    }
  } catch (err) {
    _closeOverlay();
    showToast('Could not open that file', 'error'); console.error('[purchaseScan] file', err); return;
  }
  await _scanAndApply(sources);
};

/** OCR an image data URL (from the native camera) and apply the draft. */
window.purScanHandleImage = async function (dataUrl) {
  if (!dataUrl) return;
  await _scanAndApply([dataUrl]);
};
