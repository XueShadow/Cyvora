begin;

select plan(26);

set local role anon;
select throws_ok(
  $$ select * from public.admin_user_directory limit 0 $$,
  '42501',
  null,
  'anon cannot select the user admin view'
);
select throws_ok(
  $$ select * from public.admin_family_directory limit 0 $$,
  '42501',
  null,
  'anon cannot select the family admin view'
);
select throws_ok(
  $$ select * from public.admin_dashboard_daily limit 0 $$,
  '42501',
  null,
  'anon cannot select the dashboard admin view'
);
select throws_ok(
  $$ select * from public.admin_family_security_events limit 0 $$,
  '42501',
  null,
  'anon cannot select the security-events admin view'
);
select throws_ok(
  $$ select * from public.admin_family_membership_directory limit 0 $$,
  '42501',
  null,
  'anon cannot select the membership admin view'
);
select throws_ok(
  $$ select * from public.admin_family_invitation_directory limit 0 $$,
  '42501',
  null,
  'anon cannot select the invitation admin view'
);

reset role;
set local role authenticated;
select throws_ok(
  $$ select * from public.admin_user_directory limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the user admin view'
);
select throws_ok(
  $$ select * from public.admin_family_directory limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the family admin view'
);
select throws_ok(
  $$ select * from public.admin_dashboard_daily limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the dashboard admin view'
);
select throws_ok(
  $$ select * from public.admin_family_security_events limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the security-events admin view'
);
select throws_ok(
  $$ select * from public.admin_family_membership_directory limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the membership admin view'
);
select throws_ok(
  $$ select * from public.admin_family_invitation_directory limit 0 $$,
  '42501',
  null,
  'authenticated cannot select the invitation admin view'
);

reset role;
set local role service_role;
select lives_ok(
  $$ select * from public.admin_user_directory limit 0 $$,
  'service_role can select the user admin view'
);
select lives_ok(
  $$ select * from public.admin_family_directory limit 0 $$,
  'service_role can select the family admin view'
);
select lives_ok(
  $$ select * from public.admin_dashboard_daily limit 0 $$,
  'service_role can select the dashboard admin view'
);
select lives_ok(
  $$ select * from public.admin_family_security_events limit 0 $$,
  'service_role can select the security-events admin view'
);
select lives_ok(
  $$ select * from public.admin_family_membership_directory limit 0 $$,
  'service_role can select the membership admin view'
);
select lives_ok(
  $$ select * from public.admin_family_invitation_directory limit 0 $$,
  'service_role can select the invitation admin view'
);

reset role;
select is(
  (
    select count(*)::bigint
    from pg_catalog.pg_class view_row
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = view_row.relnamespace
    where schema_row.nspname = 'public'
      and view_row.relkind = 'v'
      and pg_catalog.left(view_row.relname, 6) = 'admin_'
      and (
        has_table_privilege('anon', view_row.oid, 'select')
        or has_table_privilege('authenticated', view_row.oid, 'select')
      )
  ),
  0::bigint,
  'no public admin view is selectable by anon or authenticated'
);
select is(
  (
    select count(*)::bigint
    from pg_catalog.pg_class table_row
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'public'
      and table_row.relkind in ('r', 'p')
      and not table_row.relrowsecurity
  ),
  0::bigint,
  'RLS remains enabled on every public table'
);
select is(
  (
    select count(*)::bigint
    from pg_catalog.pg_class view_row
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = view_row.relnamespace
    where schema_row.nspname = 'public'
      and view_row.relkind = 'v'
      and view_row.relname in (
        'admin_user_directory',
        'admin_family_directory',
        'admin_dashboard_daily',
        'admin_family_security_events',
        'admin_family_membership_directory',
        'admin_family_invitation_directory'
      )
      and view_row.reloptions @> array['security_invoker=true']
  ),
  0::bigint,
  'admin views retain definer privileges because service_role lacks auth.users SELECT'
);

select ok(
  (select position('mfa_access_allowed' in coalesce(qual, '')) > 0
      and position('auth.jwt()' in coalesce(qual, '')) > 0
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'example_submissions'
      and policyname = 'example_submissions_select_reviewer'),
  'reviewer submissions policy checks role and MFA'
);
select ok(
  (select position('mfa_access_allowed' in coalesce(qual, '')) > 0
      and position('auth.jwt()' in coalesce(qual, '')) > 0
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'example_verifications'
      and policyname = 'example_verifications_select_reviewer'),
  'reviewer verifications policy checks role and MFA'
);
select ok(
  (select position('mfa_access_allowed' in coalesce(qual, '')) > 0
      and position('auth.jwt()' in coalesce(qual, '')) > 0
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'example_admin_overrides'
      and policyname = 'example_admin_overrides_select_admin'),
  'admin overrides policy checks role and MFA'
);
select ok(
  (select position('mfa_access_allowed' in coalesce(qual, '')) > 0
      and position('auth.jwt()' in coalesce(qual, '')) > 0
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'dataset_versions'
      and policyname = 'dataset_versions_select_reviewer'),
  'reviewer dataset policy checks role and MFA'
);
select ok(
  (select position('mfa_access_allowed' in coalesce(qual, '')) > 0
      and position('auth.jwt()' in coalesce(qual, '')) > 0
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'intelligence_audit_logs'
      and policyname = 'intelligence_audit_logs_select_admin'),
  'admin audit policy checks role and MFA'
);

select * from finish();
rollback;
