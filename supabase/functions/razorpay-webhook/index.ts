import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const RAZORPAY_WEBHOOK_SECRET = Deno.env.get('RAZORPAY_WEBHOOK_SECRET') || '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const VALID_CYCLES = [1, 3, 6, 12];

// Add whole months to a date (handles month lengths / year rollover).
function addMonths(base: Date, months: number): Date {
  const d = new Date(base.getTime());
  d.setMonth(d.getMonth() + months);
  return d;
}

async function verifySignature(body: string, signature: string, secret: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === signature;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS' } });
  }

  try {
    const body = await req.text();
    const signature = req.headers.get('x-razorpay-signature') || '';

    if (RAZORPAY_WEBHOOK_SECRET && !await verifySignature(body, signature, RAZORPAY_WEBHOOK_SECRET)) {
      return new Response(JSON.stringify({error:'Invalid signature'}), {status:401, headers:{'Content-Type':'application/json'}});
    }

    const event = JSON.parse(body);
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    if (event.event === 'payment.captured') {
      const payment = event.payload.payment.entity;
      const orderId = payment.order_id;
      const paymentId = payment.id;
      const notes = payment.notes || {};
      const orgId = notes.org_id;
      const seats = parseInt(notes.seats || '0');
      const projects = parseInt(notes.projects || '0');

      // Paid term length. Prefer the order notes; fall back to the pending
      // subscription row; default to 12 months for older orders.
      let months = parseInt(notes.months || '0');
      if (!VALID_CYCLES.includes(months)) {
        const { data: sub } = await supabase.from('subscriptions')
          .select('billing_months').eq('razorpay_order_id', orderId).maybeSingle();
        months = VALID_CYCLES.includes(Number(sub?.billing_months)) ? Number(sub?.billing_months) : 12;
      }

      const starts = new Date();
      const ends = addMonths(starts, months);
      const startsIso = starts.toISOString();
      const endsIso = ends.toISOString();

      // Update subscription status (term-length validity)
      await supabase.from('subscriptions').update({
        razorpay_payment_id: paymentId,
        status: 'active',
        billing_months: months,
        starts_at: startsIso,
        ends_at: endsIso
      }).eq('razorpay_order_id', orderId);

      // Update organization seats/projects and plan
      if (orgId) {
        const { data: org } = await supabase.from('organizations').select('max_seats, max_projects, plan').eq('id', orgId).single();
        const planName = notes.plan || 'starter';
        const isPlanUpgrade = ['Solo','Starter','Business','Pro','Enterprise'].includes(planName);

        if (isPlanUpgrade) {
          await supabase.from('organizations').update({
            plan: planName.toLowerCase(),
            max_seats: seats,
            max_projects: projects || (org?.max_projects || 2),
            is_active: true,
            trial_ends_at: endsIso,
            updated_at: startsIso
          }).eq('id', orgId);
        } else {
          // Extra seats purchase
          const newSeats = (org?.max_seats || 3) + seats;
          await supabase.from('organizations').update({
            max_seats: newSeats,
            updated_at: startsIso
          }).eq('id', orgId);
        }
      }

      return new Response(JSON.stringify({status:'ok', message:'Payment processed'}), {headers:{'Content-Type':'application/json','Connection':'keep-alive'}});
    }

    return new Response(JSON.stringify({status:'ignored'}), {headers:{'Content-Type':'application/json','Connection':'keep-alive'}});
  } catch (e) {
    return new Response(JSON.stringify({error:(e as Error).message}), {status:500, headers:{'Content-Type':'application/json'}});
  }
});
