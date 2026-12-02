begin;

select plan(23);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at
)
values (
  '90000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'write-limits@example.test',
  '',
  now()
);

select is(
  (select count(*) from pg_catalog.pg_indexes
    where schemaname = 'public'
      and indexname = 'data_export_requests_one_open_request'),
  1::bigint,
  'only one pending data export request is indexed per user'
);
select is(
  (select count(*) from pg_catalog.pg_indexes
    where schemaname = 'public'
      and indexname = 'data_deletion_requests_one_open_request'),
  1::bigint,
  'only one pending data deletion request is indexed per user'
);
select is(
  (select count(*) from pg_catalog.pg_constraint
    where conrelid = 'public.privacy_consents'::regclass
      and conname = 'privacy_consents_consent_key_allowed'),
  1::bigint,
  'privacy consent keys have a database allowlist constraint'
);
select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'private.cyvora_api_write_quota_buckets'::regclass),
  'write quota buckets have RLS enabled'
);
select ok(
  not has_table_privilege(
    'service_role', 'private.cyvora_api_write_quota_buckets', 'select'
  ),
  'service_role cannot read internal write quota buckets directly'
);
select ok(
  not has_table_privilege(
    'authenticated', 'private.cyvora_api_write_quota_buckets', 'select'
  ),
  'authenticated cannot read internal write quota buckets'
);
select ok(
  not has_function_privilege(
    'anon', 'private.enforce_cyvora_write_limits()', 'execute'
  ),
  'anon cannot execute the trigger helper directly'
);
select ok(
  not has_function_privilege(
    'authenticated', 'private.enforce_cyvora_write_limits()', 'execute'
  ),
  'authenticated cannot execute the trigger helper directly'
);

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '90000000-0000-0000-0000-000000000001',
  true
);
select set_config(
  'request.jwt.claims',
  '{"sub":"90000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);

select lives_ok(
  $$
    do $body$
    begin
      for i in 1..20 loop
        insert into public.incidents (
          owner_user_id, title, category, severity
        ) values (
          '90000000-0000-0000-0000-000000000001',
          'Rate test ' || i,
          'TEST',
          'LOW'
        );
      end loop;
    end;
    $body$;
  $$,
  'a user may create up to 20 incidents in an hour'
);
select throws_ok(
  $$
    insert into public.incidents (
      owner_user_id, title, category, severity
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'Rate test exceeded',
      'TEST',
      'LOW'
    )
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a 21st hourly incident is rejected'
);

select lives_ok(
  $$
    do $body$
    begin
      for i in 1..30 loop
        insert into public.privacy_consents (
          user_id, consent_key, consent_version, granted, granted_at
        ) values (
          '90000000-0000-0000-0000-000000000001',
          'privacy_policy',
          'test-' || i,
          true,
          now()
        );
      end loop;
    end;
    $body$;
  $$,
  'a user may create up to 30 privacy consents in an hour'
);
select throws_ok(
  $$
    insert into public.privacy_consents (
      user_id, consent_key, consent_version, granted
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'privacy_policy',
      'test-exceeded',
      true
    )
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a 31st hourly privacy consent is rejected'
);

select lives_ok(
  $$
    do $body$
    begin
      for i in 1..20 loop
        insert into public.user_devices (
          user_id, platform, device_identifier
        ) values (
          '90000000-0000-0000-0000-000000000001',
          'WEB',
          'write-limit-device-' || i
        );
      end loop;
    end;
    $body$;
  $$,
  'a user may upsert 20 distinct devices in an hour'
);
select throws_ok(
  $$
    insert into public.user_devices (
      user_id, platform, device_identifier
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'WEB',
      'write-limit-device-rate-exceeded'
    )
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a 21st hourly device upsert is rejected'
);

select lives_ok(
  $$
    do $body$
    begin
      for i in 1..20 loop
        insert into public.notification_devices (
          user_id, platform, push_token_hash
        ) values (
          '90000000-0000-0000-0000-000000000001',
          'WEB',
          lpad(i::text, 64, '0')
        );
      end loop;
    end;
    $body$;
  $$,
  'a user may register 20 distinct notification devices in an hour'
);
select throws_ok(
  $$
    insert into public.notification_devices (
      user_id, platform, push_token_hash
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'WEB',
      repeat('f', 64)
    )
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a 21st hourly notification-device registration is rejected'
);

insert into public.data_export_requests (user_id)
values ('90000000-0000-0000-0000-000000000001');
select throws_ok(
  $$
    insert into public.data_export_requests (user_id)
    values ('90000000-0000-0000-0000-000000000001')
  $$,
  '23505',
  null,
  'a second open data export request is rejected'
);
set local role service_role;
insert into public.data_export_requests (user_id, status)
values
  ('90000000-0000-0000-0000-000000000001', 'FAILED'),
  ('90000000-0000-0000-0000-000000000001', 'FAILED');
select throws_ok(
  $$
    insert into public.data_export_requests (user_id, status)
    values ('90000000-0000-0000-0000-000000000001', 'FAILED')
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a fourth hourly data export request is rejected'
);
reset role;
set local role authenticated;
insert into public.data_deletion_requests (user_id)
values ('90000000-0000-0000-0000-000000000001');
select throws_ok(
  $$
    insert into public.data_deletion_requests (user_id)
    values ('90000000-0000-0000-0000-000000000001')
  $$,
  '23505',
  null,
  'a second open data deletion request is rejected'
);
set local role service_role;
insert into public.data_deletion_requests (user_id, status)
values
  ('90000000-0000-0000-0000-000000000001', 'FAILED'),
  ('90000000-0000-0000-0000-000000000001', 'FAILED');
select throws_ok(
  $$
    insert into public.data_deletion_requests (user_id, status)
    values ('90000000-0000-0000-0000-000000000001', 'FAILED')
  $$,
  'P0001',
  'cyvora_api_rate_limit_exceeded',
  'a fourth hourly data deletion request is rejected'
);
reset role;

delete from private.cyvora_api_write_quota_buckets
 where user_id = '90000000-0000-0000-0000-000000000001'
   and action_key in ('upsert_device', 'register_notification_device');
set local role authenticated;
select throws_ok(
  $$
    insert into public.user_devices (
      user_id, platform, device_identifier
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'WEB',
      'write-limit-device-row-cap'
    )
  $$,
  '23514',
  'cyvora_device_limit_reached',
  'a 21st distinct device is rejected by the per-user row cap'
);
select throws_ok(
  $$
    insert into public.notification_devices (
      user_id, platform, push_token_hash
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'WEB',
      repeat('e', 64)
    )
  $$,
  '23514',
  'cyvora_device_limit_reached',
  'a 21st notification device is rejected by the per-user row cap'
);

reset role;
delete from private.cyvora_api_write_quota_buckets
 where user_id = '90000000-0000-0000-0000-000000000001'
   and action_key = 'grant_privacy_consent';
set local role authenticated;
select throws_ok(
  $$
    insert into public.privacy_consents (
      user_id, consent_key, consent_version, granted
    ) values (
      '90000000-0000-0000-0000-000000000001',
      'unknown_consent',
      'test',
      true
    )
  $$,
  '23514',
  null,
  'unknown privacy consent keys are rejected at the database boundary'
);

select * from finish();
rollback;
