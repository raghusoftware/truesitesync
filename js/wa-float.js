/* Floating "WhatsApp us" button for public pages (not the app).
   Pre-fills a message with the page it came from so enquiries can be traced.
   Click tracking is done by analytics.js (whatsapp_click, cta_location=float). */
(function () {
  if (window.__tssWaFloat || /\/app\.html$/.test(location.pathname)) return;
  window.__tssWaFloat = true;
  var NUM = '917043274323';
  function mount() {
    var slug = location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '').split('/').pop() || 'home';
    var msg = "Hi True Site Sync, I'd like a free 10-minute demo. (Ref: " + slug + ')';
    var a = document.createElement('a');
    a.href = 'https://wa.me/' + NUM + '?text=' + encodeURIComponent(msg);
    a.rel = 'noopener';
    a.target = '_blank';
    a.setAttribute('data-cta', 'float');
    a.setAttribute('aria-label', 'Chat with True Site Sync on WhatsApp');
    a.className = 'tss-wa-float';
    a.innerHTML = '<svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M5 15.5C5 9.7 9.9 5 16 5s11 4.7 11 10.5S22.1 26 16 26c-1.9 0-3.700-.4-5.300-1.200L5 26.500l1.600-5C5.600 19.700 5 17.700 5 15.5z"/><path d="M11.500 12.500c.3 2.900 3.200 6.200 6.600 7l1.500-1.800-2.300-1.200-1 1c-1.200-.5-2.300-1.600-2.900-2.900l1-1-1.100-2.300z"/></svg><span>WhatsApp us</span>';
    var st = document.createElement('style');
    st.textContent = '.tss-wa-float{position:fixed;right:16px;bottom:16px;z-index:9999;display:flex;align-items:center;gap:8px;background:#1f8f4e;color:#fff;font:600 14px/1 Inter,system-ui,sans-serif;padding:12px 16px 12px 12px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.25);text-decoration:none}.tss-wa-float:hover{background:#18763f}@media (max-width:480px){.tss-wa-float span{display:none}.tss-wa-float{padding:12px}}@media print{.tss-wa-float{display:none}}';
    document.head.appendChild(st);
    document.body.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
