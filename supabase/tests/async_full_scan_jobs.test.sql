begin;

select plan(48);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at
)
values (
  '91000000-0000-0000-0000-000000000001',
  'authenticated',
  'authenticated',
  'async-scan@example.test',
  '',
  now()
), (
  '91000000-0000-0000-0000-000000000002',
  'authenticated',
  'authenticated',
  'async-scan-other@example.test',
  '',
  now()
);

create temporary table async_scan_test_state (
  label text primary key,
  job_id uuid,
  background_job_id uuid,
  scan_record_id uuid,
  response jsonb
);
grant all on async_scan_test_state to service_role;

select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'public.scan_jobs'::regclass),
  'scan job rows remain protected by RLS'
);
select ok(
  not has_table_privilege('authenticated', 'public.scan_jobs', 'select')
    and not has_table_privilege('authenticated', 'public.scan_jobs', 'insert')
    and not has_table_privilege('authenticated', 'public.scan_jobs', 'update'),
  'authenticated users cannot read or directly mutate scan job rows'
);
select ok(
  has_table_privilege('service_role', 'public.scan_jobs', 'select')
    and has_table_privilege('service_role', 'public.scan_jobs', 'insert'),
  'the service role retains scan job access'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.enqueue_full_scan_job(uuid,text,text,boolean,boolean,text)',
    'execute'
  )
    and has_function_privilege(
      'service_role',
      'public.enqueue_full_scan_job(uuid,text,text,boolean,boolean,text)',
      'execute'
    ),
  'only the service role can enqueue after the Edge Function authenticates the user'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.record_full_scan_job_result(uuid,uuid,text,text,text[],jsonb,jsonb)',
    'execute'
  ),
  'authenticated users cannot record worker scan results'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.get_full_scan_job_for_worker(uuid)',
    'execute'
  )
    and has_function_privilege(
      'service_role',
      'public.get_full_scan_job_for_worker(uuid)',
      'execute'
    ),
  'only the service role can read queued request payloads for a worker'
);

set local role service_role;

insert into async_scan_test_state (label, response, job_id)
select 'job_a', response, (response ->> 'job_id')::uuid
from (
  select public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'message',
    'This is a synthetic asynchronous scan request.',
    false,
    false,
    '91000000-0000-4000-8000-000000000001'
  ) as response
) queued;

select is(
  (select response ->> 'status' from async_scan_test_state where label = 'job_a'),
  'queued',
  'a valid request is queued'
);
select is(
  (select status from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_a')),
  'QUEUED',
  'the persisted scan job starts queued'
);
select ok(
  (select request_payload ->> 'input' =
      'This is a synthetic asynchronous scan request.'
    from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_a')),
  'the transient request payload is available for worker processing'
);
select is(
  (select count(*) from public.background_jobs
    where job_type = 'full_scan'
      and payload ->> 'scan_job_id' =
        (select job_id::text from async_scan_test_state where label = 'job_a')),
  1::bigint,
  'one background queue row is created for the scan job'
);

insert into async_scan_test_state (label, response, job_id)
select 'duplicate_a', response, (response ->> 'job_id')::uuid
from (
  select public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'message',
    'This is a synthetic asynchronous scan request.',
    false,
    false,
    '91000000-0000-4000-8000-000000000001'
  ) as response
) duplicate_request;

select is(
  (select response ->> 'status' from async_scan_test_state where label = 'duplicate_a'),
  'queued',
  'a repeated idempotency key returns the existing status'
);
select ok(
  (select response ->> 'duplicate' = 'true'
    from async_scan_test_state where label = 'duplicate_a'),
  'a repeated idempotency key is identified as a duplicate'
);
select is(
  (select job_id from async_scan_test_state where label = 'duplicate_a'),
  (select job_id from async_scan_test_state where label = 'job_a'),
  'a repeated idempotency key returns the same job'
);

select is(
  (public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'message',
    'Different content with the same idempotency key.',
    false,
    false,
    '91000000-0000-4000-8000-000000000001'
  ) ->> 'status'),
  'conflict',
  'an idempotency key cannot be reused for different content'
);

insert into async_scan_test_state (label, response, job_id)
select 'job_b', response, (response ->> 'job_id')::uuid
from (
  select public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'url',
    'https://example.test/path',
    false,
    false,
    '91000000-0000-4000-8000-000000000002'
  ) as response
) queued;
insert into async_scan_test_state (label, response, job_id)
select 'job_c', response, (response ->> 'job_id')::uuid
from (
  select public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'screenshot',
    'Synthetic screenshot text for a queued scan.',
    false,
    false,
    '91000000-0000-4000-8000-000000000003'
  ) as response
) queued;

select is(
  (public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'message',
    'A fourth synthetic scan request.',
    false,
    false,
    '91000000-0000-4000-8000-000000000004'
  ) ->> 'status'),
  'concurrency_limited',
  'a user cannot queue more than three active scans'
);

select is(
  public.cancel_full_scan_job(
    '91000000-0000-0000-0000-000000000002',
    (select job_id from async_scan_test_state where label = 'job_a')
  ),
  'NOT_FOUND',
  'another user cannot cancel the scan job'
);
select is(
  public.cancel_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    (select job_id from async_scan_test_state where label = 'job_a')
  ),
  'CANCELLED',
  'a user-owned pending scan can be cancelled'
);
select is(
  (select request_payload from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_a')),
  null,
  'cancelling a scan clears its raw request payload'
);
select is(
  (select status from public.background_jobs
    where payload ->> 'scan_job_id' =
      (select job_id::text from async_scan_test_state where label = 'job_a')),
  'CANCELLED',
  'cancelling the scan also cancels its pending queue row'
);

insert into async_scan_test_state (label, response)
select 'claimed', public.claim_next_background_job('async-scan-worker', 300);
update async_scan_test_state
   set background_job_id = (response ->> 'id')::uuid
 where label = 'claimed';

select is(
  (select background_job_id from async_scan_test_state where label = 'claimed'),
  (select id from public.background_jobs
    where payload ->> 'scan_job_id' =
      (select job_id::text from async_scan_test_state where label = 'job_b')),
  'the worker claims the next eligible scan job'
);
select ok(
  public.mark_full_scan_job_running(
    (select job_id from async_scan_test_state where label = 'job_b'),
    'async-scan-worker'
  ),
  'the worker lease marks the scan job as running'
);
select ok(
  not public.complete_background_job(
    (select background_job_id from async_scan_test_state where label = 'claimed'),
    'async-scan-worker'
  ),
  'a full-scan queue job cannot complete before its result is persisted'
);
select is(
  (select status from public.background_jobs
    where id = (select background_job_id from async_scan_test_state where label = 'claimed')),
  'RUNNING',
  'a rejected early completion keeps the queue job running'
);

update async_scan_test_state
   set scan_record_id = public.record_full_scan_job_result(
     (select job_id from async_scan_test_state where label = 'job_b'),
     '91000000-0000-0000-0000-000000000001',
     'url',
     'low',
     array[]::text[],
     pg_catalog.jsonb_build_object(
       'unified_result',
       pg_catalog.jsonb_build_object(
         'classification', 'UNKNOWN',
         'risk_level', 'LOW',
         'confidence', 50,
         'analysis_summary', 'Synthetic queued scan result.'
       )
     ),
     '[]'::jsonb
   )
 where label = 'job_b';
select is(
  (select scan_record_id from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_b')),
  (select scan_record_id from async_scan_test_state where label = 'job_b'),
  'recording a result links the async job to its scan record'
);
select is(
  (select scan_id from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_b')),
  null,
  'the result does not violate the legacy scans foreign key'
);
select is(
  (public.get_my_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    (select job_id from async_scan_test_state where label = 'job_b')
  ) ->> 'scan_id'),
  (select scan_record_id::text from async_scan_test_state where label = 'job_b'),
  'the owner status RPC returns the linked scan record id'
);
select is(
  (select status from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_b')),
  'COMPLETED',
  'a successful scan result completes the async job'
);
select is(
  (select request_payload from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_b')),
  null,
  'completion clears the raw request payload'
);
select is(
  public.record_full_scan_job_result(
    (select job_id from async_scan_test_state where label = 'job_b'),
    '91000000-0000-0000-0000-000000000001',
    'url',
    'low',
    array[]::text[],
    pg_catalog.jsonb_build_object(
      'unified_result',
      pg_catalog.jsonb_build_object(
        'classification', 'UNKNOWN',
        'risk_level', 'LOW',
        'confidence', 50,
        'analysis_summary', 'Synthetic queued scan result.'
      )
    ),
    '[]'::jsonb
  ),
  (select scan_record_id from async_scan_test_state where label = 'job_b'),
  'replaying result recording returns the existing scan record'
);
select ok(
  public.complete_background_job(
    (select background_job_id from async_scan_test_state where label = 'claimed'),
    'async-scan-worker'
  ),
  'the worker completes a successfully recorded scan'
);

insert into async_scan_test_state (label, response)
select 'claimed_failure', public.claim_next_background_job('async-scan-worker', 300);
update async_scan_test_state
   set background_job_id = (response ->> 'id')::uuid
 where label = 'claimed_failure';
select is(
  (select background_job_id from async_scan_test_state where label = 'claimed_failure'),
  (select id from public.background_jobs
    where payload ->> 'scan_job_id' =
      (select job_id::text from async_scan_test_state where label = 'job_c')),
  'the worker can then claim the next pending full scan'
);
select ok(
  public.mark_full_scan_job_running(
    (select job_id from async_scan_test_state where label = 'job_c'),
    'async-scan-worker'
  ),
  'the next leased scan job is marked running'
);
select is(
  (public.get_my_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    (select job_id from async_scan_test_state where label = 'job_c')
  ) ->> 'status'),
  'running',
  'the owner status RPC reports a running scan'
);
select ok(
  public.get_my_full_scan_job(
    '91000000-0000-0000-0000-000000000002',
    (select job_id from async_scan_test_state where label = 'job_c')
  ) is null,
  'another user cannot read the scan job status'
);
select ok(
  public.fail_background_job(
    (select background_job_id from async_scan_test_state where label = 'claimed_failure'),
    'async-scan-worker',
    'SYNTHETIC_RETRY'
  ),
  'a failed worker attempt is accounted for'
);
select is(
  (select status from public.scan_job_attempts
    where job_id = (select job_id from async_scan_test_state where label = 'job_c')
      and attempt_number = 1),
  'FAILED',
  'a failed queue attempt closes its scan attempt'
);
select is(
  public.reconcile_full_scan_jobs(),
  1,
  'queue reconciliation updates the retried scan job'
);
select is(
  (select status from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_c')),
  'QUEUED',
  'a retryable worker failure returns the scan job to queued'
);
select ok(
  (select request_payload is not null
    from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_c')),
  'a retryable failure retains the request payload'
);

update public.background_jobs
   set created_at = now() - interval '25 hours',
       scheduled_at = now()
 where id = (select background_job_id from async_scan_test_state where label = 'claimed_failure');
select is(
  public.reconcile_full_scan_jobs(),
  1,
  'expired queued scans are reconciled'
);
select is(
  (select status from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_c')),
  'FAILED',
  'an expired scan job reaches a terminal failure state'
);
select is(
  (select request_payload from public.scan_jobs
    where id = (select job_id from async_scan_test_state where label = 'job_c')),
  null,
  'terminal failure clears the raw request payload'
);

insert into async_scan_test_state (label, response, job_id)
select 'job_d', response, (response ->> 'job_id')::uuid
from (
  select public.enqueue_full_scan_job(
    '91000000-0000-0000-0000-000000000001',
    'message',
    'A lease-expiry recovery scan request.',
    false,
    false,
    '91000000-0000-4000-8000-000000000005'
  ) as response
) queued;
insert into async_scan_test_state (label, response)
select 'claimed_lease', public.claim_next_background_job('async-scan-worker', 300);
update async_scan_test_state
   set background_job_id = (response ->> 'id')::uuid
 where label = 'claimed_lease';
select ok(
  public.mark_full_scan_job_running(
    (select job_id from async_scan_test_state where label = 'job_d'),
    'async-scan-worker'
  ),
  'the first lease marks the scan as running'
);
update public.background_jobs
   set lease_expires_at = now() - interval '1 second'
 where id = (select background_job_id from async_scan_test_state where label = 'claimed_lease');
insert into async_scan_test_state (label, response)
select 'claimed_lease_retry',
       public.claim_next_background_job('async-scan-retry-worker', 300);
update async_scan_test_state
   set background_job_id = (response ->> 'id')::uuid
 where label = 'claimed_lease_retry';
select is(
  (select status from public.background_job_attempts
    where job_id = (select background_job_id from async_scan_test_state where label = 'claimed_lease')
      and attempt_number = 1),
  'TIMED_OUT',
  'lease reclaim closes the expired queue attempt'
);
select is(
  (select status from public.scan_job_attempts
    where job_id = (select job_id from async_scan_test_state where label = 'job_d')
      and attempt_number = 1),
  'TIMED_OUT',
  'lease reclaim closes the expired scan attempt'
);
select is(
  (select retry_count from public.background_jobs
    where id = (select background_job_id from async_scan_test_state where label = 'claimed_lease_retry')),
  2,
  'lease reclaim increments the attempt number exactly once'
);
select ok(
  public.mark_full_scan_job_running(
    (select job_id from async_scan_test_state where label = 'job_d'),
    'async-scan-retry-worker'
  ),
  'the reclaimed lease can resume the scan'
);
select is(
  (select status from public.scan_job_attempts
    where job_id = (select job_id from async_scan_test_state where label = 'job_d')
      and attempt_number = 2),
  'RUNNING',
  'the reclaimed scan has one active attempt'
);

reset role;
select * from finish();
rollback;
