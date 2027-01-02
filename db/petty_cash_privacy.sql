-- ============================================================================
-- True Site Sync — Petty cash privacy (server side)
-- Run in: Supabase Dashboard → SQL Editor → New query → Run  (idempotent)
--
-- Petty cash is stored like every module: one org-wide JSON array per key in
-- public.module_data (pettyCashCustodians, pettyCashTxns; binned petty records also sit
-- in recycleBin). RLS works per row, so it cannot hide part of an array. This script:
--
--   1. petty_scoped(org, module)  SECURITY DEFINER — returns only the part of that array the
--      caller may see (same rules as the app, js/modules/pettyAccess.js):
--        • owner / admin (org_members role, or Users & Roles role Admin / CEO / Owner): all
--        • "View Others' Petty Cash" ON (can_view_others_petty_cash): all
--        • the wallet holder, or whoever created the wallet / the entry
--        • a Supervisor: wallets of people on the same site(s) (projects[].teamMembers)
--   2. md_select policy — the full petty rows are readable only by users who may see all;
--      everyone else gets their part through petty_scoped() (the app calls it automatically
--      when the row is hidden — js/database/sync.js syncPullAll).
--
-- BEFORE STEP 2: the app saves through public.push_module_merged(). It must be
-- SECURITY DEFINER, or a restricted user's save cannot read the row it merges into.
-- Check:   select proname, prosecdef from pg_proc where proname = 'push_module_merged';
-- prosecdef must be true. If it is false, run only step 1 and tell the developer.
-- ============================================================================

-- 1a) The caller's Users & Roles entry in this org (matched by auth id, then email) ----------
create or replace function public.petty_caller(p_org uuid)
returns jsonb
language sql security definer stable
set search_path = public
as $$
  select u
  from public.module_data md,
       jsonb_array_elements(case when jsonb_typeof(md.payload) = 'array' then md.payload else '[]'::jsonb end) u
  where md.organization_id = p_org and md.module_name = 'rbacUsers' and md.record_id = 'rbacUsers'
    and coalesce((u->>'active')::boolean, true)
    and (u->>'supabaseId' = auth.uid()::text
         or lower(coalesce(u->>'email', u->>'username', '')) = lower(coalesce(auth.jwt()->>'email', '#')))
  order by (u->>'supabaseId' = auth.uid()::text) desc nulls last
  limit 1
$$;

-- 1b) Sees every wallet? ---------------------------------------------------------------------
create or replace function public.petty_sees_all(p_org uuid)
returns boolean
language plpgsql security definer stable
set search_path = public
as $$
declare me jsonb; org_role text;
begin
  select lower(coalesce(role, '')) into org_role from public.org_members
   where org_id = p_org and user_id = auth.uid() and coalesce(is_active, true) limit 1;
  if org_role is null then return false; end if;                 -- not a member
  if org_role in ('owner', 'admin') then return true; end if;
  me := public.petty_caller(p_org);
  if me is null then return false; end if;
  return coalesce(me->>'role', '') in ('Admin', 'CEO', 'Owner')
      or coalesce((me->>'can_view_others_petty_cash')::boolean, false)
      or coalesce((me->>'canViewOthersPettyCash')::boolean, false);
end $$;

-- 1c) The visible part of one petty key: {payload, updated_at} ------------------------------
create or replace function public.petty_scoped(p_org uuid, p_module text)
returns jsonb
language plpgsql security definer stable
set search_path = public
as $$
declare
  row_payload jsonb; row_ts timestamptz;
  me jsonb; me_id text; is_sup boolean;
  mates text[]; wallet_ids text[];
begin
  if p_module not in ('pettyCashCustodians', 'pettyCashTxns', 'recycleBin') then
    raise exception 'petty_scoped: unsupported module %', p_module;
  end if;
  if not exists (select 1 from public.org_members
                  where org_id = p_org and user_id = auth.uid() and coalesce(is_active, true)) then
    return null;
  end if;
  select payload, updated_at into row_payload, row_ts from public.module_data
   where organization_id = p_org and module_name = p_module and record_id = p_module;
  if row_payload is null then return null; end if;
  if public.petty_sees_all(p_org) then
    return jsonb_build_object('payload', row_payload, 'updated_at', row_ts);
  end if;

  me := public.petty_caller(p_org);
  me_id := coalesce(me->>'id', '#none#');
  is_sup := coalesce(me->>'role', '') ilike '%supervisor%';

  -- Users on the same site(s) as a supervisor
  select coalesce(array_agg(distinct tm), '{}') into mates
    from public.module_data md,
         jsonb_array_elements(case when jsonb_typeof(md.payload) = 'array' then md.payload else '[]'::jsonb end) p,
         jsonb_array_elements_text(case when jsonb_typeof(p->'teamMembers') = 'array' then p->'teamMembers' else '[]'::jsonb end) tm
   where is_sup and md.organization_id = p_org and md.module_name = 'projects' and md.record_id = 'projects'
     and (p->'teamMembers') ? me_id;

  -- Wallets this user may see
  select coalesce(array_agg(c->>'id'), '{}') into wallet_ids
    from public.module_data md,
         jsonb_array_elements(case when jsonb_typeof(md.payload) = 'array' then md.payload else '[]'::jsonb end) c
   where md.organization_id = p_org and md.module_name = 'pettyCashCustodians' and md.record_id = 'pettyCashCustodians'
     and (c->>'userId' = me_id or c->>'createdById' = me_id or (is_sup and c->>'userId' = any(mates)));

  return jsonb_build_object('updated_at', row_ts, 'payload', coalesce((
    select jsonb_agg(x order by ord)
      from jsonb_array_elements(case when jsonb_typeof(row_payload) = 'array' then row_payload else '[]'::jsonb end) with ordinality t(x, ord)
     where case p_module
       when 'pettyCashCustodians' then x->>'id' = any(wallet_ids)
       when 'pettyCashTxns'       then x->>'custodianId' = any(wallet_ids) or x->>'createdById' = me_id
       else  -- recycleBin: hide binned petty records the user may not see
         coalesce(x->>'key', '') not in ('pettyCashCustodians', 'pettyCashTxns')
         or (x->>'key' = 'pettyCashCustodians' and (x->'item'->>'id') = any(wallet_ids))
         or (x->>'key' = 'pettyCashTxns' and ((x->'item'->>'custodianId') = any(wallet_ids) or x->'item'->>'createdById' = me_id))
     end), '[]'::jsonb));
end $$;

grant execute on function public.petty_scoped(uuid, text) to authenticated;
revoke execute on function public.petty_caller(uuid) from public, anon;
revoke execute on function public.petty_sees_all(uuid) from public, anon;
grant execute on function public.petty_sees_all(uuid) to authenticated;

-- 2) Full petty rows only for users who may see all (others use petty_scoped) --------------
--    Realtime follows RLS, so restricted users stop receiving other people's petty cash live;
--    their own changes still reach them through the app's periodic pull.
drop policy if exists md_select on public.module_data;
create policy md_select on public.module_data
  for select to authenticated using (
    organization_id in (select public.user_org_ids())
    and (module_name not in ('pettyCashCustodians', 'pettyCashTxns', 'recycleBin')
         or public.petty_sees_all(organization_id))
  );
