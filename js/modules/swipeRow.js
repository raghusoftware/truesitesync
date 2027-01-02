/**
 * swipeRow.js — the swipe-to-action row used by Estimates, Sale Invoices and Purchase Bills.
 *
 *   <div class="sw" data-id>                      ← item (clips the trays)
 *     <div class="sw-tray left">…</div>           ← revealed by swiping RIGHT (e.g. Share PDF · Excel)
 *     <div class="sw-tray right">…</div>          ← revealed by swiping LEFT  (e.g. Duplicate · Delete)
 *     <div class="sw-row">…the card…</div>        ← the part that moves
 *   </div>
 *
 * Touch / pen only (a mouse uses the ⋯ menu): the first 8 px decide the axis, so vertical scrolling
 * is never captured; only transform changes during the drag (compositor-only, 60 fps). One row is
 * open at a time; tapping a tray button runs it and closes the row; a tap on an open row closes it.
 *
 *   attachSwipe(root, { item, row, tray, skip })   wire every item under root (idempotent)
 *   swipeHandled(rowEl)                            → true when a tap should be ignored (just swiped / closing)
 *   closeSwipe()                                   close the open row
 *   trayHTML(side, buttons)                        tray markup: buttons = [{ label, cls, onclick }]
 */

let _open = null;   // { el, row }

export function closeSwipe() {
  if (!_open) return;
  _open.row.style.transform = '';
  _open.el.classList.remove('open-left', 'open-right', 'show-left', 'show-right');
  _open = null;
}

export function attachSwipe(root, o = {}) {
  const ITEM = o.item || '.sw', ROW = o.row || '.sw-row', TRAY = o.tray || 168, SKIP = o.skip || '.sw-skip';
  if (!root) return;
  root.querySelectorAll(ITEM).forEach(el => {
    if (el.__sw) return; el.__sw = true;
    const row = el.querySelector(ROW); if (!row) return;
    let x0 = 0, y0 = 0, dx = 0, drag = false, axis = '';
    row.addEventListener('pointerdown', ev => {
      if (ev.pointerType === 'mouse' || ev.target.closest(SKIP)) return;
      x0 = ev.clientX; y0 = ev.clientY; dx = 0; drag = true; axis = '';
    });
    row.addEventListener('pointermove', ev => {
      if (!drag) return;
      const mx = ev.clientX - x0, my = ev.clientY - y0;
      if (!axis) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
        if (axis === 'x') { try { row.setPointerCapture(ev.pointerId); } catch {} }
      }
      if (axis !== 'x') return;
      ev.preventDefault();
      if (_open && _open.el !== el) closeSwipe();
      const hasL = !!el.querySelector('.sw-tray.left, .esl-tray.left'), hasR = !!el.querySelector('.sw-tray.right, .esl-tray.right');
      const base = el.classList.contains('open-left') ? -TRAY : el.classList.contains('open-right') ? TRAY : 0;
      dx = Math.max(hasR ? -TRAY - 24 : 0, Math.min(hasL ? TRAY + 24 : 0, base + mx));
      row.style.transition = 'none'; row.style.transform = `translateX(${dx}px)`;
      el.classList.toggle('show-left', dx > 0); el.classList.toggle('show-right', dx < 0);
    }, { passive: false });
    const end = () => {
      if (!drag) return; drag = false; row.style.transition = '';
      if (axis !== 'x') return;
      row.dataset.swiped = '1'; setTimeout(() => delete row.dataset.swiped, 80);   // the click after a drag is not a tap
      el.classList.remove('open-left', 'open-right');
      if (dx < -TRAY / 2) { el.classList.add('open-left'); row.style.transform = `translateX(${-TRAY}px)`; _open = { el, row }; }
      else if (dx > TRAY / 2) { el.classList.add('open-right'); row.style.transform = `translateX(${TRAY}px)`; _open = { el, row }; }
      else { row.style.transform = ''; el.classList.remove('show-left', 'show-right'); if (_open?.el === el) _open = null; }
      try { navigator.vibrate?.(8); } catch {}
    };
    row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
    // A tray button runs its action, then the row closes.
    el.querySelectorAll('.sw-tray button, .esl-tray button').forEach(b => b.addEventListener('click', () => setTimeout(closeSwipe, 0)));
  });
}

/** For a row's tap handler: true → ignore this tap (it ended a swipe, or it closed an open row). */
export function swipeHandled(rowEl) {
  if (rowEl?.dataset.swiped) return true;
  if (_open) { closeSwipe(); return true; }
  return false;
}

export const trayHTML = (side, buttons) => buttons && buttons.length
  ? `<div class="sw-tray ${side}" aria-hidden="true">${buttons.map(b => `<button type="button" class="${b.cls || ''}" tabindex="-1" onclick="${b.onclick}">${b.label}</button>`).join('')}</div>` : '';

if (typeof window !== 'undefined') { window.swipeHandled = swipeHandled; window.closeSwipe = closeSwipe; }
