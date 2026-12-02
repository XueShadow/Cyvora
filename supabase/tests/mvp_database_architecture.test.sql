-- Run only against a disposable local Supabase test database.
begin;

select plan(9);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
values
  ('40000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated',
   'mvp-owner@example.test', '', now()),
  ('40000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated',
   'mvp-member@example.test', '', now()),
  ('40000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated',
   'mvp-outsider@example.test', '', now());

select has_table('public', 'scans', 'canonical scans table exists');
select has_table('public', 'scan_modules', 'canonical scan modules table exists');
select has_table('public', 'threat_indicators', 'threat indicators table exists');
select has_table('public', 'family_consents', 'family consents table exists');
select has_table('public', 'security_alerts', 'security alerts table exists');

insert into public.families (id, name, owner_id)
values ('50000000-0000-0000-0000-000000000001',
        'MVP test family',
        '40000000-0000-0000-0000-000000000001');

insert into public.family_members (family_id, user_id, role)
values ('50000000-0000-0000-0000-000000000001',
        '40000000-0000-0000-0000-000000000002',
        'ADULT_MEMBER');

insert into public.scans (
  id, user_id, scan_type, status, risk_score, risk_level,
  engine_version, scoring_version
) values (
  '60000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001',
  'MESSAGE_SCAN', 'COMPLETED', 40, 'MODERATE',
  'test-engine', 'test-rules-v1'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
  '40000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select is(
  (select count(*) from public.scans),
  0::bigint,
  'a member cannot read another member private scan'
);

select throws_ok(
  $$
    insert into public.scans (
      user_id, scan_type, status, risk_score, risk_level
    ) values (
      '40000000-0000-0000-0000-000000000001',
      'MESSAGE_SCAN', 'COMPLETED', 40, 'MODERATE'
    )
  $$,
  '42501',
  null,
  'a member cannot create a scan for another account'
);

select throws_ok(
  $$
    insert into public.scans (
      user_id, scan_type, status, risk_score, risk_level
    ) values (
      '40000000-0000-0000-0000-000000000002',
      'MESSAGE_SCAN', 'COMPLETED', 101, 'CRITICAL'
    )
  $$,
  '23514',
  null,
  'invalid risk scores are rejected'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',
  '40000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims',
  '{"sub":"40000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select is(
  (select count(*) from public.scans),
  1::bigint,
  'the scan owner can read own canonical scan'
);

select * from finish();
rollback;
