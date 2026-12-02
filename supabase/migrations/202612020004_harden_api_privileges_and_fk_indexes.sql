-- Remove inherited API grants from service-only tables and API-exposeable
-- SECURITY DEFINER helpers; add missing indexes for public foreign keys.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres
  revoke execute on functions from public;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

revoke all on table
  public.admin_permissions,
  public.admin_role_assignments,
  public.admin_roles,
  public.ai_model_versions,
  public.audit_logs,
  public.data_retention_policies,
  public.detection_rule_versions,
  public.family_activity_events,
  public.family_audit_logs,
  public.feature_flags,
  public.notification_templates,
  public.parental_control_events,
  public.parental_control_exceptions,
  public.parental_control_schedules,
  public.privacy_audit_events,
  public.service_health_events,
  public.system_settings,
  public.threat_campaign_indicators,
  public.threat_feed_imports,
  public.threat_indicator_sources,
  public.threat_observations,
  public.threat_sources
from authenticated;

do $migration$
declare
  sequence_row record;
begin
  for sequence_row in
    select
      sequence_schema.nspname as schema_name,
      sequence_table.relname as sequence_name
    from pg_catalog.pg_class table_row
    join pg_catalog.pg_namespace table_schema
      on table_schema.oid = table_row.relnamespace
    join pg_catalog.pg_depend dependency
      on dependency.classid = 'pg_catalog.pg_class'::regclass
     and dependency.refobjid = table_row.oid
     and dependency.refclassid = 'pg_catalog.pg_class'::regclass
     and dependency.deptype in ('a', 'i')
    join pg_catalog.pg_class sequence_table
      on sequence_table.oid = dependency.objid
     and sequence_table.relkind = 'S'
    join pg_catalog.pg_namespace sequence_schema
      on sequence_schema.oid = sequence_table.relnamespace
    where table_schema.nspname = 'public'
      and table_row.relname = any (array[
        'admin_permissions',
        'admin_role_assignments',
        'admin_roles',
        'ai_model_versions',
        'audit_logs',
        'data_retention_policies',
        'detection_rule_versions',
        'family_activity_events',
        'family_audit_logs',
        'feature_flags',
        'notification_templates',
        'parental_control_events',
        'parental_control_exceptions',
        'parental_control_schedules',
        'privacy_audit_events',
        'service_health_events',
        'system_settings',
        'threat_campaign_indicators',
        'threat_feed_imports',
        'threat_indicator_sources',
        'threat_observations',
        'threat_sources'
      ])
  loop
    execute format(
      'revoke all on sequence %I.%I from authenticated',
      sequence_row.schema_name,
      sequence_row.sequence_name
    );
  end loop;
end;
$migration$;

-- Private keeps these policy helpers out of PostgREST's default public API
-- schema while preserving their existing policy and trigger dependencies.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema private
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema private
  revoke execute on functions from anon, authenticated;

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
    end if;
  end loop;
end;
$function$;

alter function public.are_family_members(uuid, uuid) set schema private;
alter function public.can_assign_family_policy(uuid, uuid) set schema private;
alter function public.can_manage_family_policy(uuid) set schema private;
alter function public.can_view_alert(uuid) set schema private;
alter function public.is_family_member(uuid) set schema private;
alter function public.is_family_owner(uuid) set schema private;
alter function public.is_family_policy_assigned(uuid) set schema private;
alter function public.mfa_access_allowed() set schema private;
do $migration$
begin
  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'alter function public.rls_auto_enable() set schema private';
  end if;
end;
$migration$;

create or replace function private.can_view_alert(target_alert_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.alerts alert
    where alert.id = target_alert_id
      and (
        alert.user_id = (select auth.uid())
        or (
          alert.family_id is not null
          and private.is_family_member(alert.family_id)
        )
      )
  );
$$;

revoke all on function private.are_family_members(uuid, uuid)
  from public, anon;
revoke all on function private.can_assign_family_policy(uuid, uuid)
  from public, anon;
revoke all on function private.can_manage_family_policy(uuid)
  from public, anon;
revoke all on function private.can_view_alert(uuid)
  from public, anon;
revoke all on function private.is_family_member(uuid)
  from public, anon;
revoke all on function private.is_family_owner(uuid)
  from public, anon;
revoke all on function private.is_family_policy_assigned(uuid)
  from public, anon;
revoke all on function private.mfa_access_allowed()
  from public, anon;
revoke all on function private.rls_auto_enable()
  from public, anon, authenticated, service_role;

grant execute on function private.are_family_members(uuid, uuid)
  to authenticated, service_role;
grant execute on function private.can_assign_family_policy(uuid, uuid)
  to authenticated, service_role;
grant execute on function private.can_manage_family_policy(uuid)
  to authenticated, service_role;
grant execute on function private.can_view_alert(uuid)
  to authenticated, service_role;
grant execute on function private.is_family_member(uuid)
  to authenticated, service_role;
grant execute on function private.is_family_owner(uuid)
  to authenticated, service_role;
grant execute on function private.is_family_policy_assigned(uuid)
  to authenticated, service_role;
grant execute on function private.mfa_access_allowed()
  to authenticated, service_role;

do $migration$
declare
  foreign_key record;
  index_name text;
begin
  for foreign_key in
    select
      constraint_row.conrelid,
      constraint_row.conname,
      constraint_row.conkey,
      string_agg(
        format('%I', column_row.attname),
        ', ' order by key_column.ordinality
      ) as column_list
    from pg_catalog.pg_constraint constraint_row
    join pg_catalog.pg_class table_row
      on table_row.oid = constraint_row.conrelid
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = table_row.relnamespace
    cross join lateral unnest(constraint_row.conkey)
      with ordinality as key_column(attnum, ordinality)
    join pg_catalog.pg_attribute column_row
      on column_row.attrelid = constraint_row.conrelid
     and column_row.attnum = key_column.attnum
    where constraint_row.contype = 'f'
      and schema_row.nspname = 'public'
      and not exists (
        select 1
        from pg_catalog.pg_index index_row
        where index_row.indrelid = constraint_row.conrelid
          and index_row.indisvalid
          and index_row.indisready
          and index_row.indpred is null
          and index_row.indnkeyatts >= cardinality(constraint_row.conkey)
          and (
            select array_agg(
              index_column.attnum::smallint
              order by index_column.ordinality
            )
            from unnest(index_row.indkey)
              with ordinality as index_column(attnum, ordinality)
            where index_column.ordinality
              <= cardinality(constraint_row.conkey)
          ) @> constraint_row.conkey
      )
    group by
      constraint_row.conrelid,
      constraint_row.conname,
      constraint_row.conkey
  loop
    index_name :=
      left(foreign_key.conname, 50)
      || '_'
      || substr(pg_catalog.md5(foreign_key.conname), 1, 8)
      || '_idx';

    execute format(
      'create index if not exists %I on %s (%s)',
      index_name,
      foreign_key.conrelid::regclass,
      foreign_key.column_list
    );
  end loop;
end;
$migration$;

notify pgrst, 'reload schema';
