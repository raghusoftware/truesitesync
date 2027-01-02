import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Verifies a Razorpay Standard Checkout payment signature server-side AND
// activates the org plan, so the webhook is optional (it remains a backup).
// signature = HMAC_SHA256(razorpay_order_id + '|' + razorpay_payment_id, KEY_SECRET)
const KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET') || '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const JSON_HEADERS = { ...CORS, 'Content-Type': 'application/json' };
const PLAN_PROJECTS: Record<string, number> = { solo: 3, starter: 5, business: 20, pro: 50, enterprise: 100 };
const VALID_CYCLES = [1, 3, 6, 12];

// Add whole months to a date (handles month lengths / year rollover).
function addMonths(base: Date, months: number): Date {
  const d = new Date(base.getTime());
  d.setMonth(d.getMonth() + months);
  return d;
}

async function hmacHex(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return new Response(JSON.stringify({ verified: false, error: 'Method not allowed' }), { status: 405, headers: JSON_HEADERS });

  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json();
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return new Response(JSON.stringify({ verified: false, error: 'Missing required fields' }), { status: 400, headers: JSON_HEADERS });
    }

    const expected = await hmacHex(`${razorpay_order_id}|${razorpay_payment_id}`, KEY_SECRET);
    if (!safeEqual(expected, String(razorpay_signature))) {
      return new Response(JSON.stringify({ verified: false, error: 'Signature mismatch' }), { status: 400, headers: JSON_HEADERS });
    }

    // Authentic payment — mark the subscription paid and activate the org plan.
    let activated = false;
    try {
      if (SUPABASE_URL && SERVICE_ROLE) {
        const sb = createClient(SUPABASE_URL, SERVICE_ROLE);
        const { data: sub } = await sb.from('subscriptions')
          .select('org_id, plan, seats, billing_months')
          .eq('razorpay_order_id', razorpay_order_id).maybeSingle();

        const months = VALID_CYCLES.includes(Number(sub?.billing_months)) ? Number(sub?.billing_months) : 12;
        const startDate = new Date();
        const starts = startDate.toISOString();
        const ends = addMonths(startDate, months).toISOString();
        await sb.from('subscriptions').update({
          status: 'active', razorpay_payment_id: razorpay_payment_id, starts_at: starts, ends_at: ends,
        }).eq('razorpay_order_id', razorpay_order_id);

        if (sub?.org_id) {
          const planLower = String(sub.plan || '').toLowerCase();
          const seats = parseInt(String(sub.seats || '0')) || 0;
          if (PLAN_PROJECTS[planLower]) {
            await sb.from('organizations').update({
              plan: planLower,
              max_seats: seats,
              max_projects: PLAN_PROJECTS[planLower],
              is_active: true,
              trial_ends_at: ends,
              updated_at: starts,
            }).eq('id', sub.org_id);
            activated = true;
          } else if (seats > 0) {
            // extra-seats purchase: add to existing
            const { data: org } = await sb.from('organizations').select('max_seats').eq('id', sub.org_id).maybeSingle();
            await sb.from('organizations').update({ max_seats: (org?.max_seats || 3) + seats, updated_at: starts }).eq('id', sub.org_id);
            activated = true;
          }
        }
      }
    } catch (_) { /* non-fatal: webhook can still finalize */ }

    return new Response(JSON.stringify({ verified: true, activated, payment_id: razorpay_payment_id }), { headers: JSON_HEADERS });
  } catch (e) {
    return new Response(JSON.stringify({ verified: false, error: (e as Error).message }), { status: 500, headers: JSON_HEADERS });
  }
});
