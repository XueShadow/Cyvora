create or replace function private.has_active_family_consent(
  target_family_id uuid,
  target_user_id uuid,
  target_consent_type text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_consent_type in ('REPORT_SHARING', 'PARENTAL_POLICY')
    and exists (
      select 1
      from public.family_members viewer
      join public.family_members target
        on target.family_id = viewer.family_id
      join public.family_consents consent
        on consent.family_id = viewer.family_id
       and consent.member_user_id = target.user_id
      where viewer.family_id = target_family_id
        and viewer.user_id = (select auth.uid())
        and target.user_id = target_user_id
        and consent.consent_type = target_consent_type
        and consent.status = 'GRANTED'
        and consent.withdrawn_at is null
        and (
          consent.expires_at is null
          or consent.expires_at > (select pg_catalog.statement_timestamp())
        )
    );
$$;

revoke all on function private.has_active_family_consent(uuid, uuid, text)
  from public, anon;
grant execute on function private.has_active_family_consent(uuid, uuid, text)
  to authenticated, service_role;

drop policy if exists scam_reports_select_author_or_family
  on public.scam_reports;
create policy scam_reports_select_author_or_family
  on public.scam_reports
for select to authenticated
using (
  user_id = (select auth.uid())
  or (
    family_id is not null
    and private.is_family_member(family_id)
    and private.has_active_family_consent(
      family_id,
      user_id,
      'REPORT_SHARING'
    )
    and exists (
      select 1
      from public.families family
      where family.id = scam_reports.family_id
        and family.share_reports
    )
  )
);

drop policy if exists mvp_family_consents_member
  on public.family_consents;
drop policy if exists mvp_family_consents_member_select
  on public.family_consents;
drop policy if exists mvp_family_consents_member_insert
  on public.family_consents;
drop policy if exists mvp_family_consents_member_update
  on public.family_consents;
drop policy if exists mvp_family_consents_member_delete
  on public.family_consents;

create policy mvp_family_consents_member_select
  on public.family_consents
for select to authenticated
using (
  member_user_id = (select auth.uid())
  or private.is_family_owner(family_id)
);

create policy mvp_family_consents_member_insert
  on public.family_consents
for insert to authenticated
with check (
  member_user_id = (select auth.uid())
  and private.is_family_member(family_id)
);

create or replace function public.withdraw_family_consent(
  target_consent_id uuid
)
returns table (
  id uuid,
  status text,
  withdrawn_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_family_id uuid;
  target_consent_type text;
  withdrawal_time timestamptz := pg_catalog.clock_timestamp();
begin
  if (select auth.uid()) is null
     or not coalesce(private.mfa_access_allowed(), false) then
    raise exception 'Consent could not be withdrawn'
      using errcode = '42501';
  end if;

  select consent.family_id, consent.consent_type
    into target_family_id, target_consent_type
  from public.family_consents consent
  where consent.id = target_consent_id
    and consent.member_user_id = (select auth.uid())
  for update;

  if not found then
    return;
  end if;

  update public.family_consents consent
  set status = 'WITHDRAWN',
      withdrawn_at = withdrawal_time
  where consent.family_id = target_family_id
    and consent.member_user_id = (select auth.uid())
    and consent.consent_type = target_consent_type
    and consent.status = 'GRANTED';

  if target_consent_type = 'PARENTAL_POLICY' then
    update public.parental_controls control
    set enabled = false,
        enforcement_status = 'NOT_ENFORCED',
        updated_at = withdrawal_time
    where control.family_id = target_family_id
      and control.target_member_user_id = (select auth.uid())
      and control.enabled;
  end if;

  return query
  select consent.id, consent.status, consent.withdrawn_at
  from public.family_consents consent
  where consent.id = target_consent_id
    and consent.member_user_id = (select auth.uid());
end;
$$;

revoke all on function public.withdraw_family_consent(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.withdraw_family_consent(uuid)
  to authenticated;

drop policy if exists mvp_parental_controls_owner_manage
  on public.parental_controls;
drop policy if exists mvp_parental_controls_owner_insert
  on public.parental_controls;
drop policy if exists mvp_parental_controls_owner_update
  on public.parental_controls;
drop policy if exists mvp_parental_controls_owner_delete
  on public.parental_controls;

create policy mvp_parental_controls_owner_insert
  on public.parental_controls
for insert to authenticated
with check (
  owner_user_id = (select auth.uid())
  and private.is_family_owner(family_id)
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
  and private.has_active_family_consent(
    family_id,
    target_member_user_id,
    'PARENTAL_POLICY'
  )
);

create policy mvp_parental_controls_owner_update
  on public.parental_controls
for update to authenticated
using (
  private.is_family_owner(family_id)
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
)
with check (
  owner_user_id = (select auth.uid())
  and private.is_family_owner(family_id)
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
  and private.has_active_family_consent(
    family_id,
    target_member_user_id,
    'PARENTAL_POLICY'
  )
);

create policy mvp_parental_controls_owner_delete
  on public.parental_controls
for delete to authenticated
using (
  private.is_family_owner(family_id)
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
);

create or replace function private.rls_auto_enable()
returns event_trigger
language plpgsql
security definer
set search_path = 'pg_catalog'
as $function$
declare
  cmd record;
  tbl name;
begin
  for cmd in
    select *
    from pg_catalog.pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      and object_type in ('table', 'partitioned table')
  loop
    if cmd.schema_name is not null
       and cmd.schema_name = 'public'
       and cmd.schema_name not in ('pg_catalog', 'information_schema')
       and cmd.schema_name not like 'pg_toast%'
       and cmd.schema_name not like 'pg_temp%' then
      select relation.relname
        into tbl
      from pg_catalog.pg_class relation
      where relation.oid = cmd.objid;

      execute pg_catalog.format(
        'alter table if exists %I.%I enable row level security',
        cmd.schema_name,
        tbl
      );
      raise log 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
    else
      raise log
        'rls_auto_enable: skip % (either system schema or not in enforced list: %.)',
        cmd.object_identity,
        cmd.schema_name;
    end if;
  end loop;
end;
$function$;

alter function private.rls_auto_enable() owner to postgres;
revoke all on function private.rls_auto_enable()
  from public, anon, authenticated, service_role;

drop event trigger if exists ensure_rls;
create event trigger ensure_rls
on ddl_command_end
when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
execute function private.rls_auto_enable();

notify pgrst, 'reload schema';
