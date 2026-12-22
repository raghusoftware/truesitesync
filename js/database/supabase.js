/**
 * ═══════════════════════════════════════════════════════════
 * True Site Sync — Supabase Client
 * ═══════════════════════════════════════════════════════════
 * Initializes and exports the Supabase client singleton.
 * ═══════════════════════════════════════════════════════════
 */

const SUPABASE_URL = 'https://cuxblomxefwgdcijmpjk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN1eGJsb214ZWZ3Z2RjaWptcGprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk5MzE2ODgsImV4cCI6MjA5NTUwNzY4OH0.BPSv4rkvjIn0mYdwkfdpRc6NZXB9aOLycongwShisRU';

let _supabase = null;

// ── "Keep me signed in" preference ──────────────────────────────────────────
// A non-sensitive boolean (NOT a password). When true (default, and the prior
// behaviour) the Supabase session token lives in localStorage and survives a
// browser restart. When false it lives in sessionStorage and is cleared when
// the browser/tab closes. The custom storage adapter below routes Supabase's
// own token to the chosen backing store; we never store the password itself.
export const KEEP_SIGNED_IN_KEY = 'tss_keep_signed_in';

export function isKeepSignedIn() {
  try { return localStorage.getItem(KEEP_SIGNED_IN_KEY) !== 'false'; } catch { return true; }
}
export function setKeepSignedIn(keep) {
  try { localStorage.setItem(KEEP_SIGNED_IN_KEY, keep ? 'true' : 'false'); } catch {}
}

// True inside the Capacitor Android / iOS wrappers (as opposed to a web browser).
function _isNativeApp() {
  try {
    const C = window.Capacitor;
    if (!C) return false;
    if (typeof C.isNativePlatform === 'function') return C.isNativePlatform();
    if (typeof C.getPlatform === 'function') return C.getPlatform() !== 'web';
    return false;
  } catch { return false; }
}

// Which backing store the auth token lives in.
//   • Web browser: honour the "Keep me signed in" choice (localStorage when on,
//     sessionStorage — cleared on tab close — when off).
//   • Native app: ALWAYS localStorage. A native app has no browser tab to close,
//     and Android/iOS can destroy & recreate the WebView Activity at any time
//     (opening the camera, rotation, memory pressure). That recreation wipes
//     sessionStorage, which would spuriously sign the user out — notably right
//     after taking a photo for the bill scanner. Persistent storage is the fix.
function _useLocalStore() {
  return _isNativeApp() || isKeepSignedIn();
}

// Storage adapter honoured by supabase-js for the auth token only.
const _authStorage = {
  getItem(key) {
    try {
      const useLocal = _useLocalStore();
      const primary = (useLocal ? localStorage : sessionStorage).getItem(key);
      // Fall back to the other store so an in-flight session isn't lost if the
      // preference changed between writes (or is migrating from an older build).
      return primary != null ? primary : (useLocal ? sessionStorage : localStorage).getItem(key);
    } catch { return null; }
  },
  setItem(key, value) {
    try {
      const useLocal = _useLocalStore();
      (useLocal ? localStorage : sessionStorage).setItem(key, value);
      // Don't leave a stale copy of the token in the other store.
      try { (useLocal ? sessionStorage : localStorage).removeItem(key); } catch {}
    } catch {}
  },
  removeItem(key) {
    try { localStorage.removeItem(key); } catch {}
    try { sessionStorage.removeItem(key); } catch {}
  },
};

export function getSupabase() {
  if (_supabase) return _supabase;
  if (!window.supabase?.createClient) {
    console.warn('[MES] Supabase SDK not loaded yet');
    return null;
  }
  _supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: _authStorage,
      persistSession: true,       // always persist to the CHOSEN store …
      autoRefreshToken: true,
      detectSessionInUrl: true,   // keep OAuth / magic-link handling unchanged
    },
  });
  return _supabase;
}

export { SUPABASE_URL, SUPABASE_ANON_KEY };
