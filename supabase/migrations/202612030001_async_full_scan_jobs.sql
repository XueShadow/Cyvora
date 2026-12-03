alter table public.scan_jobs
  alter column scan_id drop not null,
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists scan_record_id uuid
    references public.scan_records(id) on delete set null,
  add column if not exists request_payload jsonb
    check (request_payload is null or jsonb_typeof(request_payload) = 'object'),
  add column if not exists request_fingerprint text;

drop index if exists public.scan_jobs_idempotency_key_unique;
create unique index scan_jobs_user_idempotency_key_unique
  on public.scan_jobs (user_id, idempotency_key)
  where user_id is not null and idempotency_key is not null;

create index if not exists scan_jobs_user_created
  on public.scan_jobs (user_id, created_at desc);
create index if not exists scan_jobs_scan_record_id
  on public.scan_jobs (scan_record_id);

drop policy if exists mvp_scan_jobs_owner on public.scan_jobs;
create policy scan_jobs_owner on public.scan_jobs
for select to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1
    from public.scans
    where scans.id = scan_jobs.scan_id
      and scans.user_id = (select auth.uid())
  )
);

drop policy if exists scan_job_attempts_owner on public.scan_job_attempts;
create policy scan_job_attempts_owner on public.scan_job_attempts
for select to authenticated
using (exists (
  select 1
  from public.scan_jobs job
  left join public.scans scan on scan.id = job.scan_id
  left join public.scan_records scan_record on scan_record.id = job.scan_record_id
  where job.id = scan_job_attempts.job_id
    and (
      job.user_id = (select auth.uid())
      or scan.user_id = (select auth.uid())
      or scan_record.user_id = (select auth.uid())
    )
));

revoke all on public.scan_jobs from public, anon, authenticated;
grant all on public.scan_jobs to service_role;

create or replace function public.enqueue_full_scan_job(
  target_user_id uuid,
  target_scan_type text,
  target_input text,
  target_use_ai boolean,
  target_use_url_reputation boolean,
  target_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  request_payload jsonb;
  request_fingerprint text;
  existing_job public.scan_jobs;
  created_job_id uuid;
  active_job_count integer;
begin
  if target_user_id is null
     or target_scan_type is null
     or target_scan_type not in ('message', 'url', 'screenshot')
     or target_input is null
     or pg_catalog.length(pg_catalog.btrim(target_input)) = 0
     or target_input ~ '[[:cntrl:]]'
     or pg_catalog.length(target_input) >
       (case when target_scan_type = 'url' then 2048 else 5000 end)
     or target_use_ai is null
     or target_use_url_reputation is null
     or (target_use_url_reputation and target_scan_type <> 'url')
     or target_idempotency_key is null
     or target_idempotency_key !~*
       '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return pg_catalog.jsonb_build_object('status', 'invalid');
  end if;

  request_payload := pg_catalog.jsonb_build_object(
    'type', target_scan_type,
    'input', target_input,
    'use_ai', target_use_ai,
    'use_url_reputation', target_use_url_reputation
  );
  request_fingerprint := pg_catalog.md5(request_payload::text);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'full_scan:' || target_user_id::text || ':' || target_idempotency_key,
      0
    )
  );

  select *
    into existing_job
    from public.scan_jobs
   where user_id = target_user_id
     and idempotency_key = target_idempotency_key
   for update;
  if found then
    if existing_job.request_fingerprint <> request_fingerprint then
      return pg_catalog.jsonb_build_object('status', 'conflict');
    end if;
    return pg_catalog.jsonb_build_object(
      'status', pg_catalog.lower(existing_job.status),
      'job_id', existing_job.id,
      'duplicate', true
    );
  end if;

  select pg_catalog.count(*)::integer
    into active_job_count
    from public.scan_jobs
   where user_id = target_user_id
     and status in ('PENDING', 'QUEUED', 'RUNNING');
  if active_job_count >= 3 then
    return pg_catalog.jsonb_build_object('status', 'concurrency_limited');
  end if;

  if not public.consume_scam_intelligence_quota(target_user_id) then
    return pg_catalog.jsonb_build_object('status', 'daily_limit');
  end if;
  if target_use_ai
     and not public.consume_edge_request_window(target_user_id, 600, 10) then
    return pg_catalog.jsonb_build_object('status', 'ai_rate_limited');
  end if;

  insert into public.scan_jobs (
    user_id,
    scan_id,
    status,
    scheduled_at,
    idempotency_key,
    request_payload,
    request_fingerprint,
    updated_at
  )
  values (
    target_user_id,
    null,
    'QUEUED',
    pg_catalog.clock_timestamp(),
    target_idempotency_key,
    request_payload,
    request_fingerprint,
    pg_catalog.clock_timestamp()
  )
  returning id into created_job_id;

  insert into public.background_jobs (
    job_type,
    payload,
    status,
    idempotency_key,
    max_attempts
  )
  values (
    'full_scan',
    pg_catalog.jsonb_build_object('scan_job_id', created_job_id),
    'PENDING',
    'full_scan:' || created_job_id::text,
    3
  );

  return pg_catalog.jsonb_build_object(
    'status', 'queued',
    'job_id', created_job_id,
    'duplicate', false
  );
end;
$function$;

revoke all on function public.enqueue_full_scan_job(uuid, text, text, boolean, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.enqueue_full_scan_job(uuid, text, text, boolean, boolean, text)
  to service_role;

create or replace function public.get_my_full_scan_job(
  target_user_id uuid,
  target_job_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'job_id', job.id,
    'status', pg_catalog.lower(job.status),
    'scan_id', coalesce(job.scan_record_id, job.scan_id),
    'error_code', job.error_code,
    'created_at', job.created_at,
    'started_at', job.started_at,
    'completed_at', job.completed_at
  )
  from public.scan_jobs job
  where job.id = target_job_id
    and job.user_id = target_user_id;
$function$;

revoke all on function public.get_my_full_scan_job(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_full_scan_job(uuid, uuid)
  to service_role;

create or replace function public.cancel_full_scan_job(
  target_user_id uuid,
  target_job_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  queue_status text;
  job_status text;
begin
  if target_user_id is null then
    return 'NOT_FOUND';
  end if;

  select background_job.status
    into queue_status
    from public.background_jobs background_job
   where background_job.job_type = 'full_scan'
     and background_job.payload ->> 'scan_job_id' = target_job_id::text
   for update;
  if not found then
    return 'NOT_FOUND';
  end if;
  if queue_status = 'RUNNING' then
    return 'TOO_LATE';
  end if;

  select job.status
    into job_status
    from public.scan_jobs job
   where job.id = target_job_id
     and job.user_id = target_user_id
   for update;
  if not found then
    return 'NOT_FOUND';
  end if;
  if job_status = 'CANCELLED' then
    return 'CANCELLED';
  end if;
  if job_status not in ('PENDING', 'QUEUED') or queue_status <> 'PENDING' then
    return 'TOO_LATE';
  end if;

  update public.background_jobs
     set status = 'CANCELLED',
         error_code = 'CANCELLED_BY_USER',
         updated_at = pg_catalog.clock_timestamp()
   where job_type = 'full_scan'
     and payload ->> 'scan_job_id' = target_job_id::text
     and status = 'PENDING';

  update public.scan_jobs
     set status = 'CANCELLED',
         request_payload = null,
         error_code = 'CANCELLED_BY_USER',
         completed_at = pg_catalog.clock_timestamp(),
         updated_at = pg_catalog.clock_timestamp()
   where id = target_job_id
     and user_id = target_user_id;

  return 'CANCELLED';
end;
$function$;

revoke all on function public.cancel_full_scan_job(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.cancel_full_scan_job(uuid, uuid)
  to service_role;

create or replace function public.get_full_scan_job_for_worker(target_job_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'job_id', job.id,
    'user_id', job.user_id,
    'status', job.status,
    'scan_id', coalesce(job.scan_record_id, job.scan_id),
    'request_payload', job.request_payload
  )
  from public.scan_jobs job
  where job.id = target_job_id;
$function$;

revoke all on function public.get_full_scan_job_for_worker(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_full_scan_job_for_worker(uuid)
  to service_role;

create or replace function public.mark_full_scan_job_running(
  target_job_id uuid,
  target_worker_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_attempt integer;
  target_status text;
begin
  select background_job.retry_count
    into target_attempt
    from public.background_jobs background_job
   where background_job.job_type = 'full_scan'
     and background_job.payload ->> 'scan_job_id' = target_job_id::text
     and background_job.worker_id = target_worker_id
     and background_job.status = 'RUNNING'
   for update;
  if not found then
    return false;
  end if;

  select job.status
    into target_status
    from public.scan_jobs job
   where job.id = target_job_id
   for update;
  if not found then
    return false;
  end if;
  if target_status = 'COMPLETED' then
    return true;
  end if;
  if target_status not in ('QUEUED', 'RUNNING') then
    return false;
  end if;

  update public.scan_jobs
     set status = 'RUNNING',
         started_at = coalesce(started_at, pg_catalog.clock_timestamp()),
         updated_at = pg_catalog.clock_timestamp()
   where id = target_job_id;

  insert into public.scan_job_attempts (job_id, attempt_number, status)
  values (target_job_id, target_attempt, 'RUNNING')
  on conflict (job_id, attempt_number) do nothing;

  return true;
end;
$function$;

revoke all on function public.mark_full_scan_job_running(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_full_scan_job_running(uuid, text)
  to service_role;

create or replace function public.record_full_scan_job_result(
  target_job_id uuid,
  target_user_id uuid,
  target_scan_type text,
  target_risk_level text,
  target_indicators text[],
  target_assessment jsonb,
  target_analysis_modules jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_status text;
  existing_scan_record_id uuid;
  created_scan_record_id uuid;
begin
  select job.status, job.scan_record_id, job.scan_id
    into target_status, existing_scan_record_id, created_scan_record_id
    from public.scan_jobs job
   where job.id = target_job_id
     and job.user_id = target_user_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'scan_job_not_found';
  end if;
  if target_status = 'COMPLETED' then
    return coalesce(existing_scan_record_id, created_scan_record_id);
  end if;
  if target_status <> 'RUNNING' then
    raise exception using errcode = 'P0001', message = 'scan_job_not_running';
  end if;

  created_scan_record_id := public.record_threat_scan(
    target_user_id,
    target_scan_type,
    target_risk_level,
    target_indicators,
    target_assessment,
    target_analysis_modules
  );

  update public.scan_jobs
     set scan_record_id = created_scan_record_id,
         status = 'COMPLETED',
         request_payload = null,
         error_code = null,
         completed_at = pg_catalog.clock_timestamp(),
         updated_at = pg_catalog.clock_timestamp()
   where id = target_job_id;

  update public.scan_job_attempts
     set status = 'SUCCEEDED',
         finished_at = pg_catalog.clock_timestamp()
   where job_id = target_job_id
     and attempt_number = (
       select max(attempt_number)
         from public.scan_job_attempts
        where job_id = target_job_id
          and status = 'RUNNING'
     );

  return created_scan_record_id;
end;
$function$;

revoke all on function public.record_full_scan_job_result(
  uuid, uuid, text, text, text[], jsonb, jsonb
) from public, anon, authenticated, service_role;
grant execute on function public.record_full_scan_job_result(
  uuid, uuid, text, text, text[], jsonb, jsonb
) to service_role;

create or replace function public.reconcile_full_scan_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  changed_count integer;
begin
  update public.background_jobs
     set status = 'FAILED',
         error_code = 'FULL_SCAN_JOB_EXPIRED',
         worker_id = null,
         lease_expires_at = null,
         updated_at = pg_catalog.clock_timestamp()
   where job_type = 'full_scan'
     and status in ('PENDING', 'RUNNING')
     and created_at < pg_catalog.clock_timestamp() - interval '24 hours'
     and (status = 'PENDING' or lease_expires_at < pg_catalog.clock_timestamp());

  update public.scan_job_attempts attempt
     set status = 'TIMED_OUT',
         error_code = 'FULL_SCAN_JOB_EXPIRED',
         finished_at = pg_catalog.clock_timestamp()
   where attempt.status = 'RUNNING'
     and exists (
       select 1
         from public.background_jobs background_job
        where background_job.job_type = 'full_scan'
          and background_job.status = 'FAILED'
          and background_job.error_code = 'FULL_SCAN_JOB_EXPIRED'
          and background_job.payload ->> 'scan_job_id' = attempt.job_id::text
     );

  update public.scan_job_attempts attempt
     set status = 'FAILED',
         error_code = background_job.error_code,
         finished_at = pg_catalog.clock_timestamp()
    from public.background_jobs background_job
   where attempt.status = 'RUNNING'
     and background_job.job_type = 'full_scan'
     and background_job.status = 'PENDING'
     and background_job.payload ->> 'scan_job_id' = attempt.job_id::text;

  update public.scan_jobs job
     set status = case background_job.status
           when 'PENDING' then 'QUEUED'
           when 'FAILED' then 'FAILED'
           when 'CANCELLED' then 'CANCELLED'
         end,
         request_payload = case
           when background_job.status in ('FAILED', 'CANCELLED') then null
           else job.request_payload
         end,
         error_code = background_job.error_code,
         completed_at = case
           when background_job.status in ('FAILED', 'CANCELLED')
             then pg_catalog.clock_timestamp()
           else job.completed_at
         end,
         updated_at = pg_catalog.clock_timestamp()
    from public.background_jobs background_job
   where background_job.job_type = 'full_scan'
     and background_job.payload ->> 'scan_job_id' = job.id::text
     and job.status in ('QUEUED', 'RUNNING')
     and background_job.status in ('PENDING', 'FAILED', 'CANCELLED');

  get diagnostics changed_count = row_count;
  return changed_count;
end;
$function$;

revoke all on function public.reconcile_full_scan_jobs()
  from public, anon, authenticated, service_role;
grant execute on function public.reconcile_full_scan_jobs()
  to service_role;

notify pgrst, 'reload schema';
