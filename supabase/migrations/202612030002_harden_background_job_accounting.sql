create or replace function public.claim_next_background_job(
  target_worker_id text,
  target_lease_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_job public.background_jobs;
  claimed_payload jsonb;
begin
  if target_worker_id is null
     or char_length(target_worker_id) < 1
     or char_length(target_worker_id) > 128
     or target_lease_seconds < 30
     or target_lease_seconds > 3600 then
    return null;
  end if;

  select j.*
    into target_job
  from public.background_jobs j
  where (
       j.status = 'PENDING'
       and j.scheduled_at <= pg_catalog.now()
     )
     or (
       j.status = 'RUNNING'
       and j.lease_expires_at is not null
       and j.lease_expires_at < pg_catalog.now()
     )
  order by j.priority asc, j.scheduled_at asc, j.created_at asc
  for update skip locked
  limit 1;

  if target_job.id is null then
    return null;
  end if;

  if target_job.status = 'RUNNING' then
    update public.background_job_attempts
       set status = 'TIMED_OUT',
           error_code = 'LEASE_EXPIRED',
           finished_at = pg_catalog.now()
     where job_id = target_job.id
       and attempt_number = target_job.retry_count
       and status = 'RUNNING';

    if target_job.job_type = 'full_scan' then
      update public.scan_job_attempts
         set status = 'TIMED_OUT',
             error_code = 'LEASE_EXPIRED',
             finished_at = pg_catalog.now()
       where job_id::text = target_job.payload ->> 'scan_job_id'
         and attempt_number = target_job.retry_count
         and status = 'RUNNING';
    end if;
  end if;

  if target_job.status = 'RUNNING'
     and target_job.retry_count >= target_job.max_attempts then
    update public.background_jobs
       set status = 'FAILED',
           error_code = 'MAX_ATTEMPTS_EXCEEDED',
           worker_id = null,
           lease_expires_at = null,
           updated_at = pg_catalog.now()
     where id = target_job.id;
    return null;
  end if;

  update public.background_jobs
     set status = 'RUNNING',
         worker_id = target_worker_id,
         lease_expires_at = pg_catalog.now()
           + pg_catalog.make_interval(secs => target_lease_seconds),
         started_at = coalesce(started_at, pg_catalog.now()),
         retry_count = retry_count + 1,
         updated_at = pg_catalog.now()
   where id = target_job.id;

  insert into public.background_job_attempts (
    job_id, attempt_number, status
  )
  values (
    target_job.id,
    target_job.retry_count + 1,
    'RUNNING'
  );

  select pg_catalog.jsonb_build_object(
    'id', j.id,
    'job_type', j.job_type,
    'payload', j.payload,
    'attempt_number', j.retry_count,
    'max_attempts', j.max_attempts
  )
  into claimed_payload
  from public.background_jobs j
  where j.id = target_job.id;

  return claimed_payload;
end;
$$;

create or replace function public.complete_background_job(
  target_job_id uuid,
  target_worker_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_attempt integer;
begin
  update public.background_jobs background_job
     set status = 'COMPLETED',
         worker_id = null,
         lease_expires_at = null,
         completed_at = pg_catalog.now(),
         updated_at = pg_catalog.now()
   where background_job.id = target_job_id
     and background_job.worker_id = target_worker_id
     and background_job.status = 'RUNNING'
     and (
       background_job.job_type <> 'full_scan'
       or exists (
         select 1
         from public.scan_jobs scan_job
         where scan_job.id::text =
           background_job.payload ->> 'scan_job_id'
           and scan_job.status = 'COMPLETED'
       )
     );

  if not found then
    return false;
  end if;

  select attempt_number
    into target_attempt
  from public.background_job_attempts
  where job_id = target_job_id
  order by attempt_number desc
  limit 1;

  if target_attempt is not null then
    update public.background_job_attempts
       set status = 'SUCCEEDED',
           finished_at = pg_catalog.now()
     where job_id = target_job_id
       and attempt_number = target_attempt;
  end if;
  return true;
end;
$$;

create or replace function public.fail_background_job(
  target_job_id uuid,
  target_worker_id text,
  target_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_attempt integer;
  target_retry_count integer;
  target_max_attempts integer;
  target_job_type text;
  target_payload jsonb;
begin
  select retry_count, max_attempts, job_type, payload
    into target_retry_count, target_max_attempts, target_job_type,
      target_payload
  from public.background_jobs
  where id = target_job_id
    and worker_id = target_worker_id
    and status = 'RUNNING'
  for update;

  if not found then
    return false;
  end if;

  select attempt_number
    into target_attempt
  from public.background_job_attempts
  where job_id = target_job_id
  order by attempt_number desc
  limit 1;

  if target_attempt is not null then
    update public.background_job_attempts
       set status = 'FAILED',
           error_code = target_error_code,
           finished_at = pg_catalog.now()
     where job_id = target_job_id
       and attempt_number = target_attempt;
  end if;

  if target_job_type = 'full_scan' then
    update public.scan_job_attempts
       set status = 'FAILED',
           error_code = target_error_code,
           finished_at = pg_catalog.now()
     where job_id::text = target_payload ->> 'scan_job_id'
       and attempt_number = target_retry_count
       and status = 'RUNNING';
  end if;

  update public.background_jobs
     set status = case
           when target_retry_count >= target_max_attempts then 'FAILED'
           else 'PENDING'
         end,
         error_code = target_error_code,
         worker_id = null,
         lease_expires_at = null,
         scheduled_at = case
           when target_retry_count < target_max_attempts
             then pg_catalog.now() + interval '30 seconds'
           else scheduled_at
         end,
         updated_at = pg_catalog.now()
   where id = target_job_id;
  return true;
end;
$$;

notify pgrst, 'reload schema';
