-- ============================================================================
-- True Site Sync — Staff Attendance privacy (server side)
-- Run in: Supabase Dashboard → SQL Editor → New query → Run  (idempotent)
--
-- RUN db/petty_cash_privacy.sql FIRST: this script reuses public.petty_caller() and
-- replaces the md_select policy with one that covers petty cash AND staff attendance.
--
-- Staff attendance lives in public.module_data like every module (one org-wide JSON array
-- per key): staffPunches, staffAttendance, staffFaces, staffLeaves. RLS works per row, so:
--
--   1. staff_sees_all(org)  — owner / admin (org_members), Users & Roles role Admin / CEO /
--      Owner, or "View & Approve Team Staff Attendance" (can_view_team_attendance) ON.
--   2. staff_scoped(org, module)  SECURITY DEFINER — the part of that array the caller may
--      see (same rules as js/modules/staffAttendanceCalc.js visibleStaffIds):
--        • only your own staff card (staffMaster.userId = your login / Users & Roles id, or email).
--          Engineers and supervisors included — the team board, approvals and monthly summary
--          are for management (owner / admin / "View & Approve Team Staff Attendance").
--        • staffFaces: ONLY your own enrolled face, never anyone else's
--   3. md_select policy — the full rows are readable only by users who may see all;
--      everyone else gets their part through staff_scoped() (the app calls it automatically
--      when the row is hidden — js/database/sync.js syncPullAll).
--
-- Same prerequisite as petty cash: public.push_module_merged() must be SECURITY DEFINER.
--   select proname, prosecdef from pg_proc where proname = 'push_module_merged';
-- ============================================================================

-- 1) Sees every staff member's attendance? -------------------------------------------------
create or replace function public.staff_sees_all(p_org uuid)
returns boolean
language plpgsql security definer stable
set search_path = public
as $$
declare me jsonb; org_role text;
begin
  select lower(coalesce(role, '')) into org_role from public.org_members
   where org_id = p_org and user_id = auth.uid() and coalesce(is_active, true) limit 1;
  if org_role is null then return false; end if;
  if org_role in ('owner', 'admin') then return true; end if;
  me := public.petty_caller(p_org);
  if me is null then return false; end if;
  return coalesce(me->>'role', '') in ('Admin', 'CEO', 'Owner')
      or coalesce((me->>'can_view_team_attendance')::boolean, false)
      or coalesce((me->>'canViewTeamAttendance')::boolean, false);
end $$;

-- 2) The visible part of one staff-attendance key: {payload, updated_at} --------------------
create or replace function public.staff_scoped(p_org uuid, p_module text)
returns jsonb
language plpgsql security definer stable
set search_path = public
as $$
declare
  row_payload jsonb; row_ts timestamptz;
  me jsonb; me_id text; me_email text;
  own_ids text[];
begin
  if p_module not in ('staffPunches', 'staffAttendance', 'staffFaces', 'staffLeaves') then
    raise exception 'staff_scoped: unsupported module %', p_module;
  end if;
  if not exists (select 1 from public.org_members
                  where org_id = p_org and user_id = auth.uid() and coalesce(is_active, true)) then
    return null;
  end if;
  select payload, updated_at into row_payload, row_ts from public.module_data
   where organization_id = p_org and module_name = p_module and record_id = p_module;
  if row_payload is null then return null; end if;
  if public.staff_sees_all(p_org) and p_module <> 'staffFaces' then
    return jsonb_build_object('payload', row_payload, 'updated_at', row_ts);
  end if;

  me := public.petty_caller(p_org);
  me_id := coalesce(me->>'id', '#none#');
  me_email := lower(coalesce(auth.jwt()->>'email', '#none#'));

  -- The caller's own staff card(s)
  select coalesce(array_agg(s->>'id'), '{}') into own_ids
    from public.module_data md,
         jsonb_array_elements(case when jsonb_typeof(md.payload) = 'array' then md.payload else '[]'::jsonb end) s
   where md.organization_id = p_org and md.module_name = 'staffMaster' and md.record_id = 'staffMaster'
     and (s->>'userId' in (auth.uid()::text, me_id) or lower(coalesce(s->>'userEmail', '')) = me_email);

  return jsonb_build_object('updated_at', row_ts, 'payload', coalesce((
    select jsonb_agg(x order by ord)
      from jsonb_array_elements(case when jsonb_typeof(row_payload) = 'array' then row_payload else '[]'::jsonb end) with ordinality t(x, ord)
     where x->>'staffId' = any(own_ids)), '[]'::jsonb));
end $$;

grant execute on function public.staff_scoped(uuid, text) to authenticated;
revoke execute on function public.staff_sees_all(uuid) from public, anon;
grant execute on function public.staff_sees_all(uuid) to authenticated;

-- 3) md_select: petty cash AND staff attendance rows only for users who may see all ---------
--    (staffFaces: nobody reads the full row from the app; each phone pulls only its own face)
drop policy if exists md_select on public.module_data;
create policy md_select on public.module_data
  for select to authenticated using (
    organization_id in (select public.user_org_ids())
    and (module_name not in ('pettyCashCustodians', 'pettyCashTxns', 'recycleBin')
         or public.petty_sees_all(organization_id))
    and (module_name not in ('staffPunches', 'staffAttendance', 'staffLeaves')
         or public.staff_sees_all(organization_id))
    and (module_name <> 'staffFaces'
         or exists (select 1 from public.org_members m
                     where m.org_id = organization_id and m.user_id = auth.uid()
                       and lower(coalesce(m.role, '')) in ('owner', 'admin')))
  );
