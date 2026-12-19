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

// Storage adapter honoured by supabase-js for the auth token only. It reads the
// preference live on every access, so the single memoised client always writes
// to whichever store the user chose at sign-in time.
const _authStorage = {
  getItem(key) {
    try {
      const keep = isKeepSignedIn();
      const primary = (keep ? localStorage : sessionStorage).getItem(key);
      // Fall back to the other store so an in-flight session isn't lost if the
      // preference changed between writes.
      return primary != null ? primary : (keep ? sessionStorage : localStorage).getItem(key);
    } catch { return null; }
  },
  setItem(key, value) {
    try {
      const keep = isKeepSignedIn();
      (keep ? localStorage : sessionStorage).setItem(key, value);
      // Don't leave a stale copy of the token in the other store.
      try { (keep ? sessionStorage : localStorage).removeItem(key); } catch {}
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
