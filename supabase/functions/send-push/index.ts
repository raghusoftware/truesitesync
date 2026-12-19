// send-push v3 — deliver one notification to a person's devices.
//
//   Android app  FCM HTTP v1 ("notification" message → the phone's notification bar, also when the
//                app is closed; data.view lets a tap open the right screen)
//   Browsers     Web Push (VAPID)
//
// Devices are the org's `pushSubscriptions` list in module_data (written by js/modules/push.js):
//   { kind:'fcm', token, userId, supaId, email }  or  { endpoint, keys, userId, supaId, email }
// Dead tokens / endpoints (404 / 410 / UNREGISTERED) are pruned from the list.
//
// Secrets (Supabase → Edge Functions → Secrets — never in the repo or in chat):
//   FCM_SERVICE_ACCOUNT  the Firebase service-account JSON (Project settings → Service accounts)
//   VAPID_PRIVATE_KEY    web-push private key matching the public key in push.js
//   VAPID_SUBJECT        optional, e.g. mailto:<support address>
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const VAPID_PUBLIC = "BMoj9QhBSXNbtnmakiYW7ve-LVxeoSb3yy4lMNChUqnMcI74X9bVuXALq4smU75pIMTSme8F_Oa-EihO1LjffvI";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "https://truesitesync.com";
const CHANNEL = "tss_alerts";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,content-type,apikey,x-client-info", "Access-Control-Allow-Methods": "POST,OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ── FCM: OAuth token from the service account (RS256 JWT, cached ~55 min) ──
let _tok: { v: string; exp: number } | null = null;
const b64u = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ""; bytes.forEach((x) => (s += String.fromCharCode(x)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function fcmAccess(sa: { client_email: string; private_key: string }) {
  if (_tok && _tok.exp > Date.now() + 60_000) return _tok.v;
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64u(sig)}` }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("FCM auth failed: " + (j.error_description || j.error || r.status));
  _tok = { v: j.access_token, exp: Date.now() + 55 * 60_000 };
  return _tok.v;
}
/** FCM data values must be strings. */
const strData = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d || {}).filter(([, v]) => v != null).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY);
    // Caller must be a signed-in, active member of the org they send for.
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: { user } } = await sb.auth.getUser(token);
    if (!user) return json({ error: "Not signed in" }, 401);
    const { recipientId, recipientSupaId, title, body, data, orgId } = await req.json();
    if (!orgId || !title || (!recipientId && !recipientSupaId)) return json({ error: "orgId, title and a recipient are required" }, 400);
    const { data: mem } = await sb.from("org_members").select("org_id").eq("user_id", user.id).eq("org_id", orgId).eq("is_active", true).maybeSingle();
    if (!mem) return json({ error: "Not a member of this organization" }, 403);

    const { data: row } = await sb.from("module_data").select("payload").eq("organization_id", orgId).eq("module_name", "pushSubscriptions").eq("record_id", "pushSubscriptions").maybeSingle();
    const all: any[] = Array.isArray(row?.payload) ? row!.payload : [];
    const mine = all.filter((s) => (recipientId && s.userId === recipientId) || (recipientSupaId && s.supaId === recipientSupaId));
    const dead = new Set<string>();
    let fcmSent = 0, webSent = 0;
    const errors: string[] = [];

    // ── Android: FCM ──
    const fcm = mine.filter((s) => s.kind === "fcm" && s.token);
    const saRaw = Deno.env.get("FCM_SERVICE_ACCOUNT");
    if (fcm.length && !saRaw) errors.push("FCM_SERVICE_ACCOUNT secret not set");
    if (fcm.length && saRaw) {
      const sa = JSON.parse(saRaw);
      const access = await fcmAccess(sa);
      for (const s of fcm) {
        const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
          method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
          body: JSON.stringify({ message: {
            token: s.token,
            notification: { title: String(title).slice(0, 120), body: String(body || "").slice(0, 400) },
            data: strData({ ...(data || {}), title, body: body || "" }),
            android: { priority: "HIGH", notification: { channel_id: CHANNEL, sound: "default", default_vibrate_timings: true } },
          } }),
        });
        if (r.ok) { fcmSent++; continue; }
        const t = await r.text();
        if (r.status === 404 || /UNREGISTERED|INVALID_ARGUMENT.*token/i.test(t)) dead.add(s.token);
        else errors.push(`fcm ${r.status}`);
      }
    }

    // ── Browsers: Web Push ──
    const web = mine.filter((s) => s.kind !== "fcm" && s.endpoint);
    if (web.length && VAPID_PRIVATE) {
      webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
      for (const s of web) {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title, body, data })); webSent++; }
        catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.add(s.endpoint); else errors.push(`web ${e?.statusCode || "error"}`); }
      }
    }

    if (dead.size) {
      const kept = all.filter((s) => !dead.has(s.token) && !dead.has(s.endpoint));
      await sb.from("module_data").update({ payload: kept, updated_at: new Date().toISOString() }).eq("organization_id", orgId).eq("module_name", "pushSubscriptions").eq("record_id", "pushSubscriptions");
    }
    return json({ ok: true, devices: mine.length, fcmSent, webSent, pruned: dead.size, errors });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
