/**
 * sitePhoto.js — one way to take a site photo: resize, then stamp date · time · project · GPS
 * (when the phone gives a fix within a few seconds) onto the image itself, so the stamp travels
 * with the photo wherever it is shared.
 *
 *   const url = await takeSitePhoto(file, { project: 'Hazira Plant', note: 'IR-004' });
 *
 * Returns a JPEG data URL (≈ 900 px wide, quality 0.6) or '' when the file is not an image.
 */
const pad = n => String(n).padStart(2, '0');
const stampTime = d => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Last known position (cached 2 min) — never waits more than `ms`. */
let _pos = null, _posAt = 0;
export function quickPosition(ms = 3000) {
  if (_pos && Date.now() - _posAt < 120000) return Promise.resolve(_pos);
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    const t = setTimeout(() => res(null), ms);
    try {
      navigator.geolocation.getCurrentPosition(p => { clearTimeout(t); _pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) }; _posAt = Date.now(); res(_pos); },
        () => { clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: ms, maximumAge: 120000 });
    } catch { clearTimeout(t); res(null); }
  });
}

const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });

/** Draw the stamp band on a canvas context (bottom-left, semi-opaque). */
export function drawStamp(ctx, w, h, lines) {
  const fs = Math.max(13, Math.round(w / 42)), lh = Math.round(fs * 1.3), pad = Math.round(fs * 0.6);
  ctx.font = `600 ${fs}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const tw = Math.min(w - pad * 2, Math.max(...lines.map(l => ctx.measureText(l).width)) + pad * 2);
  const bh = lines.length * lh + pad;
  ctx.fillStyle = 'rgba(15,23,42,.62)'; ctx.fillRect(pad, h - bh - pad, tw, bh);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, pad * 2, h - bh - pad + pad / 2 + i * lh, tw - pad * 2));
}

/** Resize + stamp. `file` is a File/Blob from <input type=file accept=image/* capture>. */
export async function takeSitePhoto(file, { project = '', note = '', user = '', width = 900, gps = true } = {}) {
  if (!file || !/^image\//.test(file.type || 'image/')) return '';
  const [src, pos] = await Promise.all([readFile(file), gps ? quickPosition() : Promise.resolve(null)]);
  const img = await loadImg(src);
  const sc = Math.min(1, width / (img.width || width));
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc);
  const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, cv.width, cv.height);
  const lines = [[stampTime(new Date()), project].filter(Boolean).join(' · ')];
  if (pos) lines.push(`${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}${pos.acc ? ` ±${pos.acc}m` : ''}`);
  const extra = [note, user].filter(Boolean).join(' · '); if (extra) lines.push(extra);
  drawStamp(ctx, cv.width, cv.height, lines);
  return cv.toDataURL('image/jpeg', 0.6);
}

/** Small file input that calls back with a stamped photo. */
export const photoInput = (id, onchange) => `<input id="${id}" type="file" accept="image/*" capture="environment" class="sr-only" onchange="${onchange}">`;
