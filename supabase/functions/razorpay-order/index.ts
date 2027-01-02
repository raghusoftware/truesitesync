import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const RAZORPAY_KEY_ID = Deno.env.get('RAZORPAY_KEY_ID') || '';
const RAZORPAY_KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET') || '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

// Shared CORS headers — must allow every header the browser sends
// (apikey + x-client-info are sent by the supabase-js / fetch client).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const JSON_HEADERS = { ...CORS, 'Content-Type': 'application/json' };

// Per-cycle plan pricing. Amounts are in PAISE (INR * 100). The 12-month column
// equals the legacy annual price; shorter cycles cost more per month so a longer
// commitment saves money. These MUST match CYCLE_PRICES in the web app
// (js/modules/organization.js) — they are what the customer is charged.
const VALID_CYCLES = [1, 3, 6, 12];
const PLANS: Record<string, {name:string, seats:number, projects:number, prices:Record<number,number>}> = {
  solo:       { name:'Solo',       seats:1,  projects:3,   prices:{ 1:24000,  3:68500,   6:129500,  12:240000  } },
  starter:    { name:'Starter',    seats:5,  projects:5,   prices:{ 1:51000,  3:145000,  6:275000,  12:510000  } },
  business:   { name:'Business',   seats:12, projects:20,  prices:{ 1:120000, 3:342000,  6:648000,  12:1200000 } },
  pro:        { name:'Pro',        seats:25, projects:50,  prices:{ 1:240000, 3:684000,  6:1296000, 12:2400000 } },
  enterprise: { name:'Enterprise', seats:50, projects:100, prices:{ 1:500000, 3:1425000, 6:2700000, 12:5000000 } },
};

function cycleLabel(months: number): string {
  return months === 12 ? '12 months' : `${months} month${months > 1 ? 's' : ''}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: CORS });
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Verify JWT
    const token = authHeader.replace('Bearer ','');
    const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !user) return new Response(JSON.stringify({error:'Unauthorized'}), {status:401, headers:JSON_HEADERS});

    const { plan_id, org_id, extra_seats, cycle } = await req.json();

    // Billing cycle in months — only 1 / 3 / 6 / 12 are allowed; default yearly.
    const months = VALID_CYCLES.includes(Number(cycle)) ? Number(cycle) : 12;

    let amount = 0;
    let seats = 0;
    let projects = 0;
    let planName = '';            // base name — used by the webhook/verify to match the plan
    let planLabel = '';           // shown on the Razorpay checkout
    let billingMonths = 12;

    if (extra_seats && org_id) {
      // Buying extra seats at Rs 500/seat/year (always a 12-month add-on)
      amount = extra_seats * 50000;
      seats = extra_seats;
      planName = `${extra_seats} Extra Seats`;
      planLabel = planName;
      billingMonths = 12;
    } else if (plan_id && PLANS[plan_id]) {
      const plan = PLANS[plan_id];
      amount = plan.prices[months];
      if (!amount) return new Response(JSON.stringify({error:'Invalid billing cycle'}), {status:400, headers:JSON_HEADERS});
      seats = plan.seats;
      projects = plan.projects;
      planName = plan.name;
      planLabel = `${plan.name} \u00b7 ${cycleLabel(months)}`;
      billingMonths = months;
    } else {
      return new Response(JSON.stringify({error:'Invalid plan'}), {status:400, headers:JSON_HEADERS});
    }

    if (!org_id) return new Response(JSON.stringify({error:'Missing workspace (org_id)'}), {status:400, headers:JSON_HEADERS});

    // Razorpay receipt must be <= 40 chars. UUID(36)+prefix overflows, so use
    // a short org fragment + base36 timestamp (full org_id is kept in notes).
    const receipt = `tss_${String(org_id).replace(/-/g,'').slice(0,12)}_${Date.now().toString(36)}`.slice(0, 40);

    // Create Razorpay order
    const rzpAuth = btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`);
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Authorization': `Basic ${rzpAuth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount,
        currency: 'INR',
        receipt,
        notes: { org_id, plan: planName, seats: String(seats), projects: String(projects), months: String(billingMonths), user_id: user.id }
      })
    });
    const order = await rzpRes.json();
    if (order.error) return new Response(JSON.stringify({error:order.error.description}), {status:400, headers:JSON_HEADERS});

    // Save pending subscription (records the paid term so the verify/webhook
    // activation can set the correct validity window).
    await supabase.from('subscriptions').insert({
      org_id,
      plan: planName,
      amount_inr: amount / 100,
      seats,
      billing_months: billingMonths,
      razorpay_order_id: order.id,
      status: 'pending'
    });

    return new Response(JSON.stringify({
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      key_id: RAZORPAY_KEY_ID,
      plan: planLabel,
      months: billingMonths
    }), { headers: JSON_HEADERS });
  } catch (e) {
    return new Response(JSON.stringify({error:(e as Error).message}), {status:500, headers:JSON_HEADERS});
  }
});
