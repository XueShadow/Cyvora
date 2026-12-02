-- Run only with the disposable local Supabase test database.
-- All fixture data is rolled back at the end of this file.
begin;

select plan(52);

create function public.security_boundary_default_rpc_test()
returns boolean
language sql
as 'select true';

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at
)
values
  (
    '10000000-0000-0000-0000-000000000001',
    'authenticated',
    'authenticated',
    'security-owner@example.test',
    '',
    now()
  ),
  (
    '10000000-0000-0000-0000-000000000002',
    'authenticated',
    'authenticated',
    'security-member@example.test',
    '',
    now()
  ),
  (
    '10000000-0000-0000-0000-000000000003',
    'authenticated',
    'authenticated',
    'security-outsider@example.test',
    '',
    now()
  ),
  (
    '10000000-0000-0000-0000-000000000004',
    'authenticated',
    'authenticated',
    'security-invitee@example.test',
    '',
    now()
  ),
  (
    '10000000-0000-0000-0000-000000000005',
    'authenticated',
    'authenticated',
    'security-audit-actor@example.test',
    '',
    now()
  ),
  (
    '10000000-0000-0000-0000-000000000006',
    'authenticated',
    'authenticated',
    'security-guardian@example.test',
    '',
    now()
  );

insert into public.families (id, name, owner_id)
values
  (
    '20000000-0000-0000-0000-000000000001',
    'Security test family',
    '10000000-0000-0000-0000-000000000001'
  ),
  (
    '20000000-0000-0000-0000-000000000002',
    'Isolated test family',
    '10000000-0000-0000-0000-000000000003'
  );

insert into public.family_members (family_id, user_id, role)
values
  (
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'ADULT_MEMBER'
  ),
  (
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000006',
    'GUARDIAN'
  );

insert into public.scan_records (id, user_id, scan_type, risk_level)
values
  (
    '30000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    'message',
    'low'
  ),
  (
    '30000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000002',
    'message',
    'low'
  );

insert into public.scam_reports (
  id, user_id, family_id, category, description
)
values (
  '30000000-0000-0000-0000-000000000003',
  '10000000-0000-0000-0000-000000000002',
  '20000000-0000-0000-0000-000000000001',
  'security-test',
  'Disposable report-sharing authorization fixture'
);

insert into public.family_consents (
  id, family_id, member_user_id, consent_type, policy_version, status
)
values
  (
    '50000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'REPORT_SHARING',
    'test-v1',
    'GRANTED'
  ),
  (
    '50000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'REPORT_SHARING',
    'test-v1',
    'GRANTED'
  );

delete from public.ai_request_deduplication
 where user_id = '10000000-0000-0000-0000-000000000002';
delete from public.ai_provider_attempt_leases
 where user_id = '10000000-0000-0000-0000-000000000002';
delete from public.ai_user_daily_usage
 where user_id = '10000000-0000-0000-0000-000000000002';
delete from public.ai_provider_daily_usage where provider = 'groq';
delete from public.ai_provider_runtime_state where provider = 'groq';
delete from public.ai_global_daily_usage;

select has_table('public', 'scan_records', 'scan history exists after migrations');
select ok(
  (
    select count(*) = 11
    from pg_catalog.pg_proc function_row
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = function_row.pronamespace
    where schema_row.nspname = 'private'
      and function_row.proname = any (array[
        'are_family_members',
        'can_assign_family_policy',
        'can_manage_family_policy',
        'can_view_alert',
        'has_active_family_consent',
        'is_family_manager',
        'is_family_member',
        'is_family_owner',
        'is_family_policy_assigned',
        'mfa_access_allowed',
        'rls_auto_enable'
      ])
  )
    and not exists (
      select 1
      from pg_catalog.pg_proc function_row
      join pg_catalog.pg_namespace schema_row
        on schema_row.oid = function_row.pronamespace
      where schema_row.nspname = 'public'
        and function_row.proname = any (array[
          'are_family_members',
          'can_assign_family_policy',
          'can_manage_family_policy',
          'can_view_alert',
          'has_active_family_consent',
          'is_family_manager',
          'is_family_member',
          'is_family_owner',
          'is_family_policy_assigned',
          'mfa_access_allowed',
          'rls_auto_enable'
        ])
    )
    and exists (
      select 1
      from pg_catalog.pg_event_trigger event_trigger
      where event_trigger.evtfoid =
        'private.rls_auto_enable()'::regprocedure
    ),
  'security-definer helpers are not exposed in the public schema'
);
select ok(
  not has_function_privilege(
    'anon',
    'private.mfa_access_allowed()',
    'execute'
  )
    and has_function_privilege(
      'authenticated',
      'private.mfa_access_allowed()',
      'execute'
    ),
  'the MFA helper is private while remaining callable by RLS users'
);
select ok(
  not has_function_privilege(
    'anon',
    'private.has_active_family_consent(uuid,uuid,text)',
    'execute'
  )
    and has_function_privilege(
      'authenticated',
      'private.has_active_family_consent(uuid,uuid,text)',
      'execute'
    ),
  'consent checks are callable by RLS while hidden from anonymous users'
);
select ok(
  not has_function_privilege(
    'anon',
    'private.is_family_manager(uuid)',
    'execute'
  )
    and has_function_privilege(
      'authenticated',
      'private.is_family_manager(uuid)',
      'execute'
    ),
  'family managers are checked by a private helper'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.withdraw_family_consent(uuid)',
    'execute'
  )
    and has_function_privilege(
      'authenticated',
      'public.withdraw_family_consent(uuid)',
      'execute'
    ),
  'authenticated users can withdraw only through the scoped consent RPC'
);
select ok(
  position(
    'WHEN OTHERS'
    in upper(pg_get_functiondef('private.rls_auto_enable()'::regprocedure))
  ) = 0,
  'RLS auto-enable errors are not swallowed'
);
select ok(
  not has_table_privilege('authenticated', 'public.admin_roles', 'select')
    and not has_table_privilege(
      'authenticated',
      'public.threat_sources',
      'insert'
    ),
  'authenticated users have no direct privileges on service-only tables'
);
select ok(
  not has_sequence_privilege(
    'authenticated',
    'public.audit_logs_id_seq',
    'usage'
  ),
  'authenticated users cannot consume service-only audit sequences'
);
select ok(
  not exists (
    select 1
    from pg_catalog.pg_default_acl defaults
    cross join lateral pg_catalog.aclexplode(defaults.defaclacl) acl
    where defaults.defaclrole = 'postgres'::regrole
      and defaults.defaclnamespace in (
        0::oid,
        'public'::regnamespace,
        'private'::regnamespace
      )
      and defaults.defaclobjtype in ('r', 'S', 'f')
      and acl.grantee in (
        0::oid,
        'anon'::regrole,
        'authenticated'::regrole
      )
  ),
  'new public objects do not inherit API-role grants by default'
);
create table public.security_mfa_ddl_probe (id integer primary key);
select ok(
  (
    select relation.relrowsecurity
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = relation.relnamespace
    where schema_row.nspname = 'public'
      and relation.relname = 'security_mfa_ddl_probe'
  )
    and exists (
      select 1
      from pg_catalog.pg_policies policy
      where policy.schemaname = 'public'
        and policy.tablename = 'security_mfa_ddl_probe'
        and policy.permissive = 'RESTRICTIVE'
        and coalesce(policy.qual, '') ||
          coalesce(policy.with_check, '') like '%mfa_access_allowed%'
    ),
  'new public tables receive RLS and the restrictive MFA policy'
);
drop table public.security_mfa_ddl_probe;
select ok(
  not exists (
    select 1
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
      and not exists (
        select 1
        from pg_catalog.pg_policies policy
        where policy.schemaname = 'public'
          and policy.tablename = relation.relname
          and policy.permissive = 'RESTRICTIVE'
          and coalesce(policy.qual, '') ||
            coalesce(policy.with_check, '') like '%mfa_access_allowed%'
      )
  ),
  'all authenticated-accessible public tables enforce opt-in MFA'
);
select ok(
  not has_table_privilege('anon', 'public.family_checkins', 'select')
    and not has_table_privilege('authenticated', 'public.family_checkins', 'select')
    and not has_table_privilege('anon', 'public.family_checkins', 'insert')
    and not has_table_privilege('authenticated', 'public.family_checkins', 'insert')
    and not has_table_privilege('anon', 'public.scan_jobs', 'select')
    and not has_table_privilege('authenticated', 'public.scan_jobs', 'select')
    and not has_table_privilege('anon', 'public.scan_jobs', 'insert')
    and not has_table_privilege('authenticated', 'public.scan_jobs', 'insert')
    and has_table_privilege('service_role', 'public.family_checkins', 'select')
    and has_table_privilege('service_role', 'public.family_checkins', 'insert')
    and has_table_privilege('service_role', 'public.scan_jobs', 'select')
    and has_table_privilege('service_role', 'public.scan_jobs', 'insert'),
  'check-ins and scan jobs are service-only while service access remains'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.security_boundary_default_rpc_test()',
    'execute'
  )
    and not has_function_privilege(
      'authenticated',
      'public.security_boundary_default_rpc_test()',
      'execute'
    ),
  'new public functions are not callable from the API by default'
);
drop function public.security_boundary_default_rpc_test();
select is(
  (select count(*) from public.family_members
    where family_id = '20000000-0000-0000-0000-000000000001'
      and role = 'ADULT_MEMBER'),
  1::bigint,
  'legacy member roles are represented as adult members'
);
select is(
  (
    select count(*)
    from pg_catalog.pg_constraint constraint_row
    join pg_catalog.pg_class table_row
      on table_row.oid = constraint_row.conrelid
    join pg_catalog.pg_namespace schema_row
      on schema_row.oid = table_row.relnamespace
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
  ),
  0::bigint,
  'every public foreign key has an index covering its columns'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.scan_records'::regclass),
  'scan history has row-level security enabled'
);

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select is(
  private.is_family_manager('20000000-0000-0000-0000-000000000001'),
  false,
  'adult members are not family managers'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000006',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000006","role":"authenticated"}',
  true
);
select is(
  private.is_family_manager('20000000-0000-0000-0000-000000000001'),
  true,
  'guardians are family managers'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);

select is(
  (select count(*) from public.scan_records),
  1::bigint,
  'a member cannot read another account scan history'
);
select is(
  (select count(*) from public.families),
  1::bigint,
  'a family member cannot read an unrelated family'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
select is(
  (select count(*) from public.scam_reports
    where id = '30000000-0000-0000-0000-000000000003'),
  1::bigint,
  'family members can read reports while REPORT_SHARING consent is active'
);
with deleted as (
  delete from public.family_consents
  where id = '50000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*) from deleted),
  0::bigint,
  'a family owner cannot delete another member consent'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
with updated as (
  update public.family_consents
  set status = 'WITHDRAWN'
  where id = '50000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*) from updated),
  0::bigint,
  'members must use the scoped RPC to withdraw consent'
);
with deleted as (
  delete from public.family_consents
  where id = '50000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*) from deleted),
  0::bigint,
  'members cannot delete consent and bypass revocation enforcement'
);
select is(
  (
    select consent.id
    from public.withdraw_family_consent(
      '50000000-0000-0000-0000-000000000001'
    ) consent
  ),
  '50000000-0000-0000-0000-000000000001'::uuid,
  'a member can withdraw their own report-sharing consent'
);
select is(
  (
    select count(*)
    from public.family_consents
    where family_id = '20000000-0000-0000-0000-000000000001'
      and member_user_id = '10000000-0000-0000-0000-000000000002'
      and consent_type = 'REPORT_SHARING'
      and status = 'WITHDRAWN'
  ),
  2::bigint,
  'withdrawal revokes duplicate active grants for the same consent'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
select is(
  (select count(*) from public.scam_reports
    where id = '30000000-0000-0000-0000-000000000003'),
  0::bigint,
  'family report access ends when the owner withdraws consent'
);
select throws_ok(
  $$
    insert into public.parental_controls (
      family_id, owner_user_id, target_member_user_id, category
    )
    values (
      '20000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000002',
      'WEB_SAFETY'
    )
  $$,
  '42501',
  null,
  'an owner cannot impose parental controls without active consent'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
with granted as (
  insert into public.family_consents (
    family_id, member_user_id, consent_type, policy_version, status
  )
  values (
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'PARENTAL_POLICY',
    'test-v1',
    'GRANTED'
  )
  returning id
)
select is(
  (select count(*) from granted),
  1::bigint,
  'a member can grant their own parental-policy consent'
);
select throws_ok(
  $$
    insert into public.parental_controls (
      family_id, owner_user_id, target_member_user_id, category
    )
    values (
      '20000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000002',
      'WEB_SAFETY'
    )
  $$,
  '42501',
  null,
  'adult members cannot manage parental controls after consent'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
with inserted as (
  insert into public.parental_controls (
    id, family_id, owner_user_id, target_member_user_id, category
  )
  values (
    '70000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'WEB_SAFETY'
  )
  returning id
)
select is(
  (select count(*) from inserted),
  1::bigint,
  'an owner can create parental controls after the member consents'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000006',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000006","role":"authenticated"}',
  true
);
with inserted as (
  insert into public.parental_controls (
    id, family_id, owner_user_id, target_member_user_id, category
  )
  values (
    '70000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'WEB_SAFETY'
  )
  returning id
)
select is(
  (select count(*) from inserted),
  1::bigint,
  'a guardian can create controls after member consent'
);
with updated as (
  update public.parental_controls
  set configuration = jsonb_build_object('managed_by', 'guardian')
  where id = '70000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*) from updated),
  1::bigint,
  'a guardian can update controls after member consent'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
with updated as (
  update public.parental_controls
  set configuration = jsonb_build_object('managed_by', 'member')
  where id = '70000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*) from updated),
  0::bigint,
  'adult members cannot update parental controls'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select is(
  (
    select consent.id
    from public.withdraw_family_consent(
      (
        select id from public.family_consents
        where family_id = '20000000-0000-0000-0000-000000000001'
          and member_user_id = '10000000-0000-0000-0000-000000000002'
          and consent_type = 'PARENTAL_POLICY'
      )
    ) consent
  ),
  (
    select id from public.family_consents
    where family_id = '20000000-0000-0000-0000-000000000001'
      and member_user_id = '10000000-0000-0000-0000-000000000002'
      and consent_type = 'PARENTAL_POLICY'
  ),
  'a member can withdraw their own parental-policy consent'
);
select is(
  (select count(*) from public.parental_controls
    where id in (
      '70000000-0000-0000-0000-000000000001',
      '70000000-0000-0000-0000-000000000002'
    )
      and not enabled
      and enforcement_status = 'NOT_ENFORCED'),
  2::bigint,
  'withdrawing parental-policy consent disables existing controls'
);
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
select is(
  private.mfa_access_allowed(),
  true,
  'regular accounts without MFA retain their existing access behavior'
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1","app_metadata":{"role":"super_admin"}}',
  true
);
select is(
  private.mfa_access_allowed(),
  false,
  'a privileged administrator without a verified factor is denied at AAL1'
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal2","app_metadata":{"role":"super_admin"}}',
  true
);
select is(
  private.mfa_access_allowed(),
  false,
  'AAL2 without a verified factor is not sufficient for privileged access'
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}',
  true
);
select throws_ok(
  $$
    insert into public.scan_records (user_id, scan_type, risk_level)
    values (
      '10000000-0000-0000-0000-000000000001',
      'message',
      'low'
    )
  $$,
  '42501',
  null,
  'a member cannot create a scan for another account'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.create_family_invite(uuid,text,text,uuid,timestamptz,text)',
    'execute'
  ),
  'authenticated users cannot call the privileged invite-creation RPC'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.reserve_ai_provider_attempt_v2(uuid,text,integer,integer,integer,text,integer,integer,integer,boolean)',
    'execute'
  ),
  'authenticated users cannot call the privileged AI quota RPC'
);

reset role;
insert into auth.mfa_factors (
  id,
  user_id,
  factor_type,
  status,
  created_at,
  updated_at,
  secret
)
values (
  '80000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000002',
  'totp',
  'verified',
  now(),
  now(),
  'disposable-test-secret'
);
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}',
  true
);
select is(
  (select count(*) from public.family_consents
    where id = '50000000-0000-0000-0000-000000000001'),
  0::bigint,
  'an opted-in member at AAL1 cannot read their protected consent row'
);
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal2"}',
  true
);
select is(
  (select count(*) from public.family_consents
    where id = '50000000-0000-0000-0000-000000000001'),
  1::bigint,
  'an opted-in member at AAL2 can read their permitted consent row'
);
reset role;
set local role service_role;

insert into public.family_invites (
  family_id, invited_email, token_hash, invited_by, expires_at
)
values (
  '20000000-0000-0000-0000-000000000001',
  'expired-member@example.test',
  'security-test-expired-invite',
  '10000000-0000-0000-0000-000000000001',
  now() - interval '1 minute'
);

select throws_ok(
  $$
    select public.consume_family_invite(
      'security-test-expired-invite',
      '10000000-0000-0000-0000-000000000003'
    )
  $$,
  'P0001',
  'Invitation is invalid or expired',
  'expired family invitations cannot be consumed'
);

insert into public.family_invites (
  family_id, invited_email, token_hash, invited_by, expires_at
)
values (
  '20000000-0000-0000-0000-000000000001',
  'security-invitee@example.test',
  'security-test-reusable-invite',
  '10000000-0000-0000-0000-000000000001',
  now() + interval '1 hour'
);
select is(
  public.consume_family_invite(
    'security-test-reusable-invite',
    '10000000-0000-0000-0000-000000000004'
  ),
  '20000000-0000-0000-0000-000000000001'::uuid,
  'a valid invitation can be accepted by its verified email account'
);
select throws_ok(
  $$
    select public.consume_family_invite(
      'security-test-reusable-invite',
      '10000000-0000-0000-0000-000000000004'
    )
  $$,
  'P0001',
  'Invitation is invalid or expired',
  'an accepted invitation token cannot be reused'
);
reset role;
delete from auth.users
 where id = '10000000-0000-0000-0000-000000000004';
select is(
  (select count(*) from public.family_members
    where user_id = '10000000-0000-0000-0000-000000000004'),
  0::bigint,
  'deleting a user cascades family membership'
);

set local role service_role;
insert into public.admin_audit_logs (
  actor_id, actor_role, action, target_type, target_id, outcome, request_id
)
values (
  '10000000-0000-0000-0000-000000000005',
  'admin',
  'test.account.delete',
  'admin_account',
  '10000000-0000-0000-0000-000000000005',
  'succeeded',
  '40000000-0000-0000-0000-000000000005'
);
reset role;
delete from auth.users
 where id = '10000000-0000-0000-0000-000000000005';
select is(
  (select actor_id from public.admin_audit_logs
    where request_id = '40000000-0000-0000-0000-000000000005'),
  '10000000-0000-0000-0000-000000000005'::uuid,
  'deleting an administrator does not mutate immutable audit records'
);
set local role service_role;

select matches(
  public.reserve_ai_provider_attempt_v2(
    '10000000-0000-0000-0000-000000000002',
    'groq',
    100,
    1,
    100,
    repeat('a', 64),
    10,
    300,
    10,
    true
  ),
  '^allowed:',
  'an eligible AI provider attempt reserves quota and a lease'
);
select is(
  public.reserve_ai_provider_attempt_v2(
    '10000000-0000-0000-0000-000000000002',
    'groq',
    100,
    1,
    100,
    repeat('b', 64),
    10,
    300,
    10,
    false
  ),
  'user_budget_exhausted',
  'a user over the daily quota cannot reserve another provider attempt'
);

select * from finish();
rollback;
