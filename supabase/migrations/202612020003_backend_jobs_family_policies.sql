-- Reliable background job state and family mutation/consent authorization.

alter table public.scan_jobs
  add column if not exists priority integer not null default 100
    check (priority between 1 and 1000),
  add column if not exists retry_count integer not null default 0
    check (retry_count >= 0),
  add column if not exists max_attempts integer not null default 3
    check (max_attempts between 1 and 20),
  add column if not exists idempotency_key text,
  add column if not exists worker_id text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists error_code text,
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists scan_jobs_idempotency_key_unique
  on public.scan_jobs (idempotency_key)
  where idempotency_key is not null;

create index if not exists scan_jobs_queue
  on public.scan_jobs (status, priority asc, scheduled_at asc, created_at asc);

create table if not exists public.background_jobs (
  id uuid primary key default gen_random_uuid(),
  job_type text not null,
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  status text not null default 'PENDING'
    check (status in ('PENDING','RUNNING','COMPLETED','FAILED','CANCELLED')),
  priority integer not null default 100 check (priority between 1 and 1000),
  idempotency_key text,
  retry_count integer not null default 0 check (retry_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 20),
  worker_id text,
  lease_expires_at timestamptz,
  error_code text,
  scheduled_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists background_jobs_idempotency_key_unique
  on public.background_jobs (idempotency_key)
  where idempotency_key is not null;

create index if not exists background_jobs_queue
  on public.background_jobs (status, priority asc, scheduled_at asc, created_at asc);

create table if not exists public.background_job_attempts (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.background_jobs(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  status text not null check (status in ('RUNNING','SUCCEEDED','FAILED','TIMED_OUT')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (job_id, attempt_number)
);

alter table public.background_jobs enable row level security;
alter table public.background_job_attempts enable row level security;

revoke all on public.background_jobs, public.background_job_attempts
  from public, anon, authenticated;
grant all on public.background_jobs, public.background_job_attempts to service_role;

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

revoke all on function public.claim_next_background_job(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_background_job(text, integer)
  to service_role;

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
  update public.background_jobs
     set status = 'COMPLETED',
         worker_id = null,
         lease_expires_at = null,
         completed_at = pg_catalog.now(),
         updated_at = pg_catalog.now()
   where id = target_job_id
     and worker_id = target_worker_id
     and status = 'RUNNING';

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

revoke all on function public.complete_background_job(uuid, text)
  from public, anon, authenticated;
grant execute on function public.complete_background_job(uuid, text)
  to service_role;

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
begin
  select retry_count, max_attempts
    into target_retry_count, target_max_attempts
  from public.background_jobs
  where id = target_job_id
    and worker_id = target_worker_id
    and status = 'RUNNING';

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

revoke all on function public.fail_background_job(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.fail_background_job(uuid, text, text)
  to service_role;

create or replace function public.is_family_policy_assigned(
  target_policy_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.family_policy_assignments assignment
    where assignment.policy_id = target_policy_id
      and assignment.member_user_id = (select auth.uid())
      and assignment.revoked_at is null
  );
$$;

create or replace function public.can_manage_family_policy(
  target_policy_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.family_policies policy
    join public.family_members member
      on member.family_id = policy.family_id
    where policy.id = target_policy_id
      and member.user_id = (select auth.uid())
      and member.role = 'owner'
  );
$$;

create or replace function public.can_assign_family_policy(
  target_policy_id uuid,
  target_member_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.family_policies policy
    join public.family_members owner_member
      on owner_member.family_id = policy.family_id
     and owner_member.user_id = (select auth.uid())
     and owner_member.role = 'owner'
    join public.family_members assigned_member
      on assigned_member.family_id = policy.family_id
     and assigned_member.user_id = target_member_user_id
    where policy.id = target_policy_id
  );
$$;

revoke all on function public.is_family_policy_assigned(uuid)
  from public, anon;
revoke all on function public.can_manage_family_policy(uuid)
  from public, anon;
revoke all on function public.can_assign_family_policy(uuid, uuid)
  from public, anon;
grant execute on function public.is_family_policy_assigned(uuid)
  to authenticated, service_role;
grant execute on function public.can_manage_family_policy(uuid)
  to authenticated, service_role;
grant execute on function public.can_assign_family_policy(uuid, uuid)
  to authenticated, service_role;

-- Family mutation and consent policies.
drop policy if exists mvp_family_consents_member on public.family_consents;
create policy mvp_family_consents_member on public.family_consents
for all to authenticated
using (
  member_user_id = (select auth.uid())
  or public.is_family_owner(family_id)
)
with check (
  member_user_id = (select auth.uid())
  and public.is_family_member(family_id)
);

drop policy if exists mvp_family_devices_member on public.family_devices;
create policy mvp_family_devices_member on public.family_devices
for all to authenticated
using (
  (
    member_user_id = (select auth.uid())
    and public.is_family_member(family_id)
  )
  or (
    public.is_family_owner(family_id)
    and exists (
      select 1
      from public.family_members member
      where member.family_id = public.family_devices.family_id
        and member.user_id = public.family_devices.member_user_id
    )
  )
)
with check (
  (
    member_user_id = (select auth.uid())
    and public.is_family_member(family_id)
  )
  or (
    public.is_family_owner(family_id)
    and exists (
      select 1
      from public.family_members member
      where member.family_id = public.family_devices.family_id
        and member.user_id = public.family_devices.member_user_id
    )
  )
);

drop policy if exists mvp_family_policies_member on public.family_policies;
create policy mvp_family_policies_member on public.family_policies
for select to authenticated
using (
  public.is_family_owner(family_id)
  or public.is_family_policy_assigned(id)
);

drop policy if exists mvp_family_policies_owner_manage
  on public.family_policies;
create policy mvp_family_policies_owner_manage
  on public.family_policies
for all to authenticated
using (public.is_family_owner(family_id))
with check (public.is_family_owner(family_id));

drop policy if exists mvp_family_policy_assignments_member
  on public.family_policy_assignments;
create policy mvp_family_policy_assignments_member
  on public.family_policy_assignments
for select to authenticated
using (
  member_user_id = (select auth.uid())
  or public.can_manage_family_policy(policy_id)
);

drop policy if exists mvp_family_policy_assignments_owner_manage
  on public.family_policy_assignments;
create policy mvp_family_policy_assignments_owner_manage
  on public.family_policy_assignments
for all to authenticated
using (public.can_assign_family_policy(policy_id, member_user_id))
with check (public.can_assign_family_policy(policy_id, member_user_id));

drop policy if exists mvp_parental_controls_family on public.parental_controls;
create policy mvp_parental_controls_family on public.parental_controls
for select to authenticated
using (
  (
    target_member_user_id = (select auth.uid())
    and public.is_family_member(family_id)
  )
  or public.is_family_owner(family_id)
);

drop policy if exists mvp_parental_controls_owner_manage
  on public.parental_controls;
create policy mvp_parental_controls_owner_manage
  on public.parental_controls
for all to authenticated
using (public.is_family_owner(family_id))
with check (
  public.is_family_owner(family_id)
  and exists (
    select 1
    from public.family_members member
    where member.family_id = public.parental_controls.family_id
      and member.user_id = public.parental_controls.target_member_user_id
  )
);

grant select, insert, update, delete on
  public.family_consents,
  public.family_devices,
  public.family_policies,
  public.family_policy_assignments,
  public.parental_controls,
  public.parental_control_schedules,
  public.parental_control_events,
  public.parental_control_exceptions
to authenticated;

notify pgrst, 'reload schema';
