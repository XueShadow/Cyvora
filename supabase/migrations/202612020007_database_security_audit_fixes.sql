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
    if cmd.schema_name = 'public' then
      select relation.relname
        into tbl
      from pg_catalog.pg_class relation
      where relation.oid = cmd.objid;

      if tbl is not null then
        execute pg_catalog.format(
          'alter table if exists %I.%I enable row level security',
          cmd.schema_name,
          tbl
        );
        execute pg_catalog.format(
          'drop policy if exists mfa_required_for_opted_in_users on %I.%I',
          cmd.schema_name,
          tbl
        );
        execute pg_catalog.format(
          'create policy mfa_required_for_opted_in_users on %I.%I '
          'as restrictive for all to authenticated '
          'using (private.mfa_access_allowed()) '
          'with check (private.mfa_access_allowed())',
          cmd.schema_name,
          tbl
        );
        raise log
          'rls_auto_enable: enabled RLS and MFA enforcement on %',
          cmd.object_identity;
      end if;
    else
      raise log
        'rls_auto_enable: skip % (schema is not public)',
        cmd.object_identity;
    end if;
  end loop;
end;
$function$;

do $migration$
declare
  table_name name;
begin
  for table_name in
    select relation.relname
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = relation.relnamespace
    where schema_row.nspname = 'public'
      and relation.relkind in ('r', 'p')
      and (
        pg_catalog.has_table_privilege(
          'authenticated',
          relation.oid,
          'select'
        )
        or pg_catalog.has_table_privilege(
          'authenticated',
          relation.oid,
          'insert'
        )
        or pg_catalog.has_table_privilege(
          'authenticated',
          relation.oid,
          'update'
        )
        or pg_catalog.has_table_privilege(
          'authenticated',
          relation.oid,
          'delete'
        )
      )
  loop
    execute pg_catalog.format(
      'drop policy if exists mfa_required_for_opted_in_users on public.%I',
      table_name
    );
    execute pg_catalog.format(
      'create policy mfa_required_for_opted_in_users on public.%I '
      'as restrictive for all to authenticated '
      'using (private.mfa_access_allowed()) '
      'with check (private.mfa_access_allowed())',
      table_name
    );
  end loop;
end;
$migration$;

revoke all on table public.family_checkins from anon, authenticated;
revoke all on table public.scan_jobs from anon, authenticated;
