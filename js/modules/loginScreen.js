/**
 * loginScreen.js — the sign-in / sign-up screen and the "live" True Site Sync logo.
 *
 * Look:  a splash where the logo builds itself (green base, buildings and crane
 *        rise, the gold swoosh draws, the arrow shoots up), a diagonal sweep, then
 *        a flowing wave header ("Welcome back") over a white form sheet.
 * Logic: unchanged — rbac.js owns sign-in. Every id the auth code reads or writes
 *        is kept: loginError, loginSuccess, signInForm, signupNameField, signupName,
 *        signupPhoneField, signupPhone, loginEmail, loginPassword, loginPwToggle,
 *        forgotPwRow, keepSignedIn, loginBtn, authToggleText, authToggleLink,
 *        loginSubtitle, loginSyncStatus, syncStatusText.
 * The logo is SVG, so it stays sharp and can move: after building itself it keeps
 * "breathing" (arrow bobs, crane sways, beacon blinks, a shine sweeps across).
 * prefers-reduced-motion turns every animation off and skips the splash.
 */

const MODES = {
  login: { title: 'Welcome back', sub: 'Pick up right where you left off' },
  signup: { title: 'Build something<br>great', sub: 'Set up your company in under a minute' },
};

let _n = 0;
/** The live logo. intro = play the build-up animation first. */
export function liveLogo({ size = 120, intro = false, cls = '' } = {}) {
  const p = 'tll' + (++_n);
  return `<svg class="ll${intro ? ' ll-intro' : ''} ${cls}" width="${size}" height="${size}" viewBox="0 0 512 512" role="img" aria-label="True Site Sync logo">
  <defs>
    <linearGradient id="${p}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".35" stop-color="#f4c542"/><stop offset=".72" stop-color="#d4961c"/><stop offset="1" stop-color="#9c6410"/></linearGradient>
    <linearGradient id="${p}d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e0a62a"/><stop offset="1" stop-color="#8a5a0c"/></linearGradient>
    <linearGradient id="${p}e" x1="0" y1="0" x2=".9" y2="1"><stop offset="0" stop-color="#4cb86a"/><stop offset=".55" stop-color="#1f7a3a"/><stop offset="1" stop-color="#0d4421"/></linearGradient>
    <linearGradient id="${p}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <clipPath id="${p}c"><path d="M66 352Q66 340 78 340L236 340Q300 318 352 218Q342 360 262 474L80 476Q66 476 66 462Z"/><path d="M376 186L410 176L414 438L444 474L326 474L356 444Q370 330 376 186Z"/><path d="M343 30L398 180L342 146L250 214Z"/></clipPath>
  </defs>
  <g class="ll-sky" fill="#f3e3b5" opacity=".92">
    <rect x="212" y="262" width="26" height="80" rx="2"/><rect x="242" y="232" width="30" height="110" rx="2"/><rect x="276" y="252" width="22" height="90" rx="2"/>
    <g class="ll-scaf" stroke="#f3e3b5" stroke-width="3" fill="none"><path d="M112 340V286M140 340V286M168 340V286M112 304H168M112 322H168M112 286H168"/></g>
  </g>
  <g class="ll-crane" stroke="#f6dc8e" stroke-width="5" stroke-linecap="round" fill="none">
    <path d="M198 342V238M150 266H248M198 238L150 266M198 238L248 266M232 266V300"/><path d="M226 300h12" stroke-width="4"/>
    <circle class="ll-beacon" cx="198" cy="234" r="6" fill="#ff5a3c" stroke="none"/>
  </g>
  <path class="ll-body" fill="url(#${p}e)" d="M66 352Q66 340 78 340L236 340Q300 318 352 218Q342 360 262 474L80 476Q66 476 66 462Z"/>
  <path class="ll-swoosh" fill="none" stroke="url(#${p}g)" stroke-width="20" stroke-linecap="round" d="M92 472C210 430 318 352 372 184"/>
  <path class="ll-stem" fill="url(#${p}g)" d="M376 186L410 176L414 438L444 474L326 474L356 444Q370 330 376 186Z"/>
  <g class="ll-arrow"><path fill="url(#${p}g)" d="M343 30L342 146L250 214Z"/><path fill="url(#${p}d)" d="M343 30L398 180L342 146Z"/></g>
  <g clip-path="url(#${p}c)"><rect class="ll-sheen" x="-200" y="0" width="140" height="512" fill="url(#${p}s)" transform="skewX(-18)"/></g>
</svg>`;
}

const I = {
  mail: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5zm2.2-.3 6.8 5.1 6.8-5.1z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 10V8a5 5 0 0 1 10 0v2h.5A2.5 2.5 0 0 1 20 12.5v7A2.5 2.5 0 0 1 17.5 22h-11A2.5 2.5 0 0 1 4 19.5v-7A2.5 2.5 0 0 1 6.5 10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="7.5" r="4.5"/><path d="M3.5 21a8.5 8.5 0 0 1 17 0z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm4 16.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"/></svg>',
};

/* Flowing wave header: each band is two identical periods wide (800 of a 400 viewBox) so sliding it -400 loops seamlessly. */
const band = (y, a, fill, cls) => `<path class="${cls}" fill="${fill}" d="M0 ${y}C100 ${y - a} 300 ${y + a} 400 ${y}C500 ${y - a} 700 ${y + a} 800 ${y}V420H0Z"/>`;
function waves() {
  return `<svg class="tsl-waves" viewBox="0 0 400 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="tlwGloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <linearGradient id="tlwBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1a36"/><stop offset="1" stop-color="#13366a"/></linearGradient>
      <linearGradient id="tlwG" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f7cf5c"/><stop offset=".5" stop-color="#e3a12a"/><stop offset="1" stop-color="#f2b84a"/></linearGradient>
      <linearGradient id="tlwE" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c9c63"/><stop offset=".5" stop-color="#2bb39a"/><stop offset="1" stop-color="#14804e"/></linearGradient>
      <linearGradient id="tlwB" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2a4fb8"/><stop offset=".5" stop-color="#3c6fe0"/><stop offset="1" stop-color="#2346a6"/></linearGradient>
    </defs>
    <rect width="400" height="420" fill="url(#tlwBg)"/>
    <g transform="rotate(-14 200 210) translate(-120 -10) scale(1.35)">
    <g class="tsl-wv tsl-wv1">${band(96, 46, 'url(#tlwG)', '')}</g>
    <g class="tsl-wv tsl-wv2">${band(140, 58, 'url(#tlwE)', '')}</g>
    <g class="tsl-wv tsl-wv3">${band(188, 50, 'url(#tlwB)', '')}</g>
    </g>
    <g class="tsl-wv tsl-wv4">${band(248, 28, '#0b1a36', '')}</g>
    <rect width="400" height="420" fill="url(#tlwGloss)"/>
  </svg>`;
}

const field = (icon, inner) => `<div class="tsl-f"><span class="tsl-ic">${I[icon]}</span>${inner}</div>`;

/** The whole screen. keep = "keep me signed in" preference, eye = the password eye button html. */
export function loginShellHTML({ keep = true, eye = '' } = {}) {
  return `<div class="tsl" id="tslShell" data-mode="login">
    <div class="tsl-hero">
      ${waves()}
      <div class="tsl-top">
        <span class="tsl-brand">${liveLogo({ size: 34 })}<b>True Site Sync</b></span>
        <button type="button" class="tsl-back" onclick="window._rbacToggleAuth()" tabindex="-1">← Back</button>
      </div>
      <div class="tsl-hello"><h1 id="loginTitle">${MODES.login.title}</h1><p id="loginSubtitle">${MODES.login.sub}</p></div>
    </div>
    <div class="tsl-sheet">
      <svg class="tsl-edge" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40V22C90 2 170 2 250 14S360 30 400 12V40Z" fill="#fff"/></svg>
      <div id="loginError" class="tsl-msg bad" style="display:none"></div>
      <div id="loginSuccess" class="tsl-msg ok" style="display:none"></div>
      <form id="signInForm" class="tsl-form" onsubmit="return window._rbacSubmitLogin(event)" novalidate>
        <div id="signupNameField" class="tsl-row" style="display:none">${field('user', '<input type="text" id="signupName" autocomplete="name" placeholder="Full name" enterkeyhint="next">')}</div>
        <div id="signupPhoneField" class="tsl-row" style="display:none">${field('phone', '<span class="tsl-cc">+91</span><input type="tel" id="signupPhone" maxlength="10" inputmode="numeric" autocomplete="tel-national" placeholder="Mobile number" enterkeyhint="next" oninput="this.value=this.value.replace(/[^0-9]/g,\'\')">')}</div>
        <div class="tsl-row">${field('mail', '<input type="email" id="loginEmail" name="email" autocomplete="email" inputmode="email" placeholder="Email" enterkeyhint="next">')}</div>
        <div class="tsl-row">${field('lock', `<div class="tsl-pw"><input type="password" id="loginPassword" name="password" autocomplete="current-password" placeholder="Password" enterkeyhint="go">${eye}</div>`)}</div>
        <div id="forgotPwRow" class="tsl-aux">
          <label class="tsl-keep"><input type="checkbox" id="keepSignedIn" ${keep ? 'checked' : ''} onchange="window._rbacSetKeepSignedIn(this.checked)"> Keep me signed in</label>
          <a href="#" onclick="window._rbacForgotPassword();return false;">Forgot password?</a>
        </div>
        <button id="loginBtn" type="submit" class="tsl-go">Log in</button>
        <div class="tsl-switch"><span id="authToggleText">New here?</span> <a href="#" id="authToggleLink" onclick="window._rbacToggleAuth();return false;">Create account</a></div>
      </form>
      <div id="loginSyncStatus" class="tsl-sync" style="display:none"><i></i><span id="syncStatusText">Syncing your data...</span></div>
    </div>
    <div class="tsl-splash" id="tslSplash" aria-hidden="true">
      <div class="tsl-sp-mark">${liveLogo({ size: 150, intro: true })}<div class="tsl-sp-word"><b>True Site Sync</b><small>Every site. In sync.</small></div></div>
      <i class="tsl-sweep s1"></i><i class="tsl-sweep s2"></i>
    </div>
  </div>`;
}

/** Switch the header between sign-in and sign-up (called from toggleAuthMode). */
export function setLoginMode(signup) {
  const sh = document.getElementById('tslShell'); if (!sh) return;
  const m = signup ? 'signup' : 'login';
  sh.dataset.mode = m;
  const t = document.getElementById('loginTitle'), s = document.getElementById('loginSubtitle');
  if (t) { t.classList.remove('tsl-in'); void t.offsetWidth; t.innerHTML = MODES[m].title; t.classList.add('tsl-in'); }
  if (s && !/invited/.test(s.textContent)) s.textContent = MODES[m].sub;
  const b = document.getElementById('loginBtn'); if (b) b.textContent = signup ? 'Create account' : 'Log in';
  const tt = document.getElementById('authToggleText'), tl = document.getElementById('authToggleLink');
  if (tt) tt.textContent = signup ? 'Already have an account?' : 'New here?';
  if (tl) tl.textContent = signup ? 'Log in' : 'Create account';
  const back = sh.querySelector('.tsl-back'); if (back) back.tabIndex = signup ? 0 : -1;
}

let _introDone = false;
const _reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
/** Milliseconds until the form is ready (0 when the splash is skipped). */
export const introMs = () => (_introDone || _reduced() ? 0 : 2700);

/** Play the splash once per app load; tap anywhere to skip it. */
export function startLoginIntro() {
  const sh = document.getElementById('tslShell'), sp = document.getElementById('tslSplash');
  document.getElementById('loginPage')?.classList.add('tsl-page');
  if (!sh || !sp) return;
  if (_introDone || _reduced()) { sp.remove(); sh.classList.add('tsl-ready'); _introDone = true; return; }
  _introDone = true;
  let t1, t2, t3;
  const finish = () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); sp.remove(); sh.classList.add('tsl-ready'); };
  t1 = setTimeout(() => sp.classList.add('go'), 1850);
  t2 = setTimeout(() => sp.classList.add('out'), 2350);
  t3 = setTimeout(finish, 2700);
  sp.addEventListener('pointerdown', finish, { once: true });
}

/* ── Styles (injected once; the login page shows before the app's CSS matters) ── */
const CSS = `
@font-face{font-family:'TSS Gothic';src:url('assets/fonts/URWGothic-Book.ttf') format('truetype');font-weight:400;font-display:swap}
@font-face{font-family:'TSS Gothic';src:url('assets/fonts/URWGothic-Demi.ttf') format('truetype');font-weight:600 800;font-display:swap}
#loginPage>.tsl{width:100%!important;max-width:460px!important;padding:0!important}
#loginPage.tsl-page{background:radial-gradient(1200px 700px at 20% 0%,#163a73 0%,#0a1630 55%,#060d1f 100%)!important;padding:0}
.tsl{--navy:#0b1a36;--green:#17803f;--green2:#0f5f2e;--gold:#e3a12a;--ink:#0f172a;--mute:#64748b;--line:#e2e8f0;
  position:relative;display:flex;flex-direction:column;width:100%;max-width:460px;height:100%;max-height:100dvh;overflow:hidden;background:#fff;
  font-family:'TSS Gothic','Century Gothic',Futura,system-ui,sans-serif;color:var(--ink);-webkit-tap-highlight-color:transparent}
@media (min-width:600px) and (min-height:640px){.tsl{height:min(880px,calc(100dvh - 48px));border-radius:30px;box-shadow:0 30px 80px rgba(0,0,0,.5)}}
.tsl-hero{position:relative;flex:0 0 auto;height:clamp(270px,42dvh,360px);color:#fff;overflow:hidden}
.tsl-waves{position:absolute;inset:0;width:100%!important;height:100%!important}
.tsl-wv{transition:transform 1.1s cubic-bezier(.6,.05,.2,1)}
.tsl-wv path{animation:tslFlow 16s linear infinite}
.tsl-wv2 path{animation-duration:11s;animation-direction:reverse}
.tsl-wv3 path{animation-duration:20s}
.tsl-wv4 path{animation-duration:26s;animation-direction:reverse}
@keyframes tslFlow{to{transform:translateX(-400px)}}
.tsl[data-mode=signup] .tsl-wv1{transform:translateY(-38px)}
.tsl[data-mode=signup] .tsl-wv2{transform:translateY(-22px)}
.tsl[data-mode=signup] .tsl-wv3{transform:translateY(8px)}
.tsl[data-mode=signup] .tsl-wv4{transform:translateY(-26px)}
.tsl-top{position:absolute;top:max(14px,env(safe-area-inset-top));left:22px;right:22px;display:flex;align-items:center;justify-content:space-between;z-index:2}
.tsl-brand{display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:16px;letter-spacing:.2px;transition:opacity .4s,transform .4s;text-shadow:0 1px 8px rgba(0,0,0,.35)}
.tsl-brand svg{filter:drop-shadow(0 2px 6px rgba(0,0,0,.35))}
.tsl-back{display:none;background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:999px;padding:9px 14px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;backdrop-filter:blur(6px)}
.tsl[data-mode=signup] .tsl-back{display:inline-flex}
.tsl[data-mode=signup] .tsl-brand{opacity:0;transform:translateY(-8px);pointer-events:none;position:absolute}
.tsl-hello{position:absolute;left:24px;right:24px;bottom:48px;z-index:2}
.tsl-hello h1{margin:0;font-size:clamp(30px,8.4vw,38px);font-weight:400;line-height:1.08;letter-spacing:-.2px}
.tsl-hello p{margin:8px 0 0;font-size:14px;opacity:.85}
.tsl-hello p b{color:#f7cf5c}
.tsl-in{animation:tslTitle .55s cubic-bezier(.2,.8,.2,1)}
@keyframes tslTitle{from{opacity:0;transform:translateY(14px);filter:blur(4px)}}
.tsl-sheet{position:relative;flex:1 1 auto;margin-top:-34px;background:#fff;padding:6px 24px max(22px,env(safe-area-inset-bottom));overflow-y:auto;z-index:3}
.tsl-edge{position:absolute;left:0;right:0;top:-30px;width:100%;height:32px}
.tsl-form{display:flex;flex-direction:column}
.tsl-row{margin-top:14px}
.tsl-f{display:flex;align-items:center;gap:12px;border-bottom:1.5px solid var(--line);transition:border-color .2s;min-height:52px}
.tsl-f:focus-within{border-color:var(--green)}
.tsl-f:focus-within .tsl-ic{color:var(--green);transform:scale(1.08)}
.tsl-ic{flex:0 0 22px;width:22px;height:22px;color:#4f6bd8;transition:color .2s,transform .2s}
.tsl-ic svg{width:100%;height:100%}
#loginPage .tsl .tsl-f input,#loginPage .tsl .tsl-f input:focus,#loginPage .tsl .tsl-f input:hover{flex:1;min-width:0;border:0!important;outline:0!important;box-shadow:none!important;background:transparent!important;border-radius:0!important;font:inherit;font-size:16px!important;color:var(--ink);padding:12px 0!important;min-height:48px!important;height:auto}
#loginPage .tsl .tsl-pw input{padding-right:46px!important}
.tsl-f input::placeholder{color:#94a3b8}
.tsl-cc{font-weight:700;color:#475569;font-size:15px}
.tsl-pw{position:relative;flex:1;display:flex}
#loginPassword::-ms-reveal,#loginPassword::-ms-clear{display:none}
.tsl-aux{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:14px 0 4px;font-size:13px}
.tsl-aux a{color:var(--ink);font-weight:700;text-decoration:none}
.tsl-keep{display:inline-flex;align-items:center;gap:8px;color:#475569;cursor:pointer;user-select:none;min-height:44px}
.tsl-keep input{width:18px;height:18px;accent-color:#17803f!important;margin:0}
.tsl-go{margin-top:14px;min-height:54px;border:0;border-radius:16px;color:#fff;font:inherit;font-size:16px;font-weight:700;letter-spacing:.3px;cursor:pointer;
  background:linear-gradient(135deg,#21a050 0%,var(--green) 45%,var(--green2) 100%);box-shadow:0 10px 24px rgba(23,128,63,.32),inset 0 1px 0 rgba(255,255,255,.25);transition:transform .15s,box-shadow .2s,opacity .2s}
.tsl-go:hover{box-shadow:0 14px 30px rgba(23,128,63,.4)}
.tsl-go:active{transform:scale(.98)}
.tsl-go:disabled{opacity:.7}
.tsl-go:focus-visible,.tsl-back:focus-visible,.tsl-aux a:focus-visible,.tsl-switch a:focus-visible{outline:3px solid var(--gold)!important;outline-offset:2px!important}
.tsl-switch{text-align:center;margin:22px 0 4px;font-size:14px;color:var(--mute)}
.tsl-switch a{color:var(--green);font-weight:800;text-decoration:none}
.tsl-msg{margin-top:10px;padding:11px 14px;border-radius:12px;font-size:13px;font-weight:600;text-align:center}
.tsl-msg.bad{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca}
.tsl-msg.ok{background:#fdf6e3;color:#8a5a0c;border:1px solid #f3dfa6}
.tsl-sync{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:12px;font-size:12px;color:var(--green);font-weight:700}
.tsl-sync i{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:tslSpin .8s linear infinite}
@keyframes tslSpin{to{transform:rotate(360deg)}}
/* Form arrives after the splash */
.tsl:not(.tsl-ready) .tsl-sheet>*{opacity:0}
.tsl.tsl-ready .tsl-sheet{animation:tslSheet .6s cubic-bezier(.2,.8,.2,1)}
.tsl.tsl-ready .tsl-row,.tsl.tsl-ready .tsl-aux,.tsl.tsl-ready .tsl-go,.tsl.tsl-ready .tsl-switch{animation:tslUp .5s cubic-bezier(.2,.8,.2,1) both}
.tsl.tsl-ready .tsl-row:nth-child(3){animation-delay:.06s}.tsl.tsl-ready .tsl-row:nth-child(4){animation-delay:.12s}
.tsl.tsl-ready .tsl-aux{animation-delay:.18s}.tsl.tsl-ready .tsl-go{animation-delay:.24s}.tsl.tsl-ready .tsl-switch{animation-delay:.3s}
.tsl.tsl-ready .tsl-hello{animation:tslTitle .7s cubic-bezier(.2,.8,.2,1) both}
@keyframes tslSheet{from{transform:translateY(60px)}}
@keyframes tslUp{from{opacity:0;transform:translateY(14px)}}
/* Splash */
.tsl-splash{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#0b1a36,#12346a);overflow:hidden;transition:opacity .35s}
.tsl-sp-mark{display:flex;flex-direction:column;align-items:center;gap:14px;transition:transform .5s cubic-bezier(.6,.05,.3,1),opacity .4s}
.tsl-sp-word{display:flex;flex-direction:column;align-items:center;color:#fff;clip-path:inset(0 100% 0 0);animation:tslWord .7s cubic-bezier(.2,.8,.2,1) 1.15s forwards}
.tsl-sp-word b{font-size:28px;font-weight:700;letter-spacing:.4px}
.tsl-sp-word small{margin-top:4px;color:#f2c14e;font-size:13px;letter-spacing:2.5px;text-transform:uppercase}
@keyframes tslWord{to{clip-path:inset(0 0 0 0)}}
.tsl-sweep{position:absolute;left:-60%;top:-30%;width:220%;height:160%;transform:rotate(-24deg) translateX(-110%);pointer-events:none}
.tsl-sweep.s1{background:linear-gradient(90deg,transparent,#17803f 18%,#1fa35a 60%,transparent)}
.tsl-sweep.s2{background:linear-gradient(90deg,transparent,#e3a12a 20%,#f5c451 55%,transparent)}
.tsl-splash.go .tsl-sweep{animation:tslSweep .75s cubic-bezier(.6,.05,.3,1) forwards}
.tsl-splash.go .tsl-sweep.s2{animation-delay:.1s}
.tsl-splash.go .tsl-sp-mark{transform:scale(.6) translateY(-30px);opacity:0}
.tsl-splash.out{opacity:0}
@keyframes tslSweep{to{transform:rotate(-24deg) translateX(110%)}}
/* ── Live logo ── */
.ll{overflow:visible}
.ll *{transform-box:fill-box}
.ll-arrow{transform-origin:50% 100%;animation:llBob 3.4s ease-in-out infinite}
.ll-crane{transform-origin:50% 30%;animation:llSway 5.5s ease-in-out infinite}
.ll-beacon{animation:llBlink 1.4s steps(2,jump-none) infinite}
.ll-sheen{animation:llSheen 5s ease-in-out 1s infinite}
@keyframes llBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-14px)}}
@keyframes llSway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes llBlink{0%{opacity:1}100%{opacity:.15}}
@keyframes llSheen{0%{transform:skewX(-18deg) translateX(0)}45%,100%{transform:skewX(-18deg) translateX(900px)}}
.ll-intro .ll-body{animation:llRise .55s cubic-bezier(.2,.8,.2,1) .1s both}
.ll-intro .ll-sky rect,.ll-intro .ll-scaf{transform-origin:50% 100%;animation:llGrow .5s cubic-bezier(.2,.9,.3,1.2) both}
.ll-intro .ll-sky rect:nth-child(1){animation-delay:.35s}.ll-intro .ll-sky rect:nth-child(2){animation-delay:.45s}.ll-intro .ll-sky rect:nth-child(3){animation-delay:.55s}.ll-intro .ll-scaf{animation-delay:.3s}
.ll-intro .ll-crane{animation:llCrane .6s cubic-bezier(.2,.9,.3,1.3) .6s both,llSway 5.5s ease-in-out 1.4s infinite}
.ll-intro .ll-swoosh{stroke-dasharray:520;animation:llDraw .7s cubic-bezier(.5,0,.2,1) .45s both}
.ll-intro .ll-stem{transform-origin:50% 100%;animation:llGrow .5s cubic-bezier(.2,.9,.3,1.15) .75s both}
.ll-intro .ll-arrow{animation:llShoot .65s cubic-bezier(.2,1.5,.4,1) 1s both,llBob 3.4s ease-in-out 1.8s infinite}
@keyframes llRise{from{opacity:0;transform:translateY(60px)}}
@keyframes llGrow{from{transform:scaleY(0)}}
@keyframes llCrane{from{opacity:0;transform:rotate(-35deg)}}
@keyframes llDraw{from{stroke-dashoffset:520}to{stroke-dashoffset:0}}
@keyframes llShoot{from{opacity:0;transform:translate(-90px,170px) scale(.3)}}
@media (prefers-reduced-motion:reduce){.tsl *,.ll *{animation:none!important;transition:none!important}.tsl-sp-word{clip-path:none}}
`;
if (typeof document !== 'undefined' && !document.getElementById('tslStyle')) {
  const st = document.createElement('style'); st.id = 'tslStyle'; st.textContent = CSS; document.head.appendChild(st);
}
if (typeof window !== 'undefined') window._tlLiveLogo = liveLogo;
