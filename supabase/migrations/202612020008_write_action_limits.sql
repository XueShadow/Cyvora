create unique index if not exists data_export_requests_one_open_request
  on public.data_export_requests (user_id)
  where status = 'PENDING';

create unique index if not exists data_deletion_requests_one_open_request
  on public.data_deletion_requests (user_id)
  where status = 'PENDING';

alter table public.privacy_consents
  add constraint privacy_consents_consent_key_allowed
  check (consent_key in ('terms_of_service', 'privacy_policy'))
  not valid;

create table if not exists private.cyvora_api_write_quota_buckets (
  user_id uuid not null references auth.users(id) on delete cascade,
  action_key text not null check (action_key in (
    'create_incident',
    'grant_privacy_consent',
    'upsert_device',
    'register_notification_device',
    'request_data_export',
    'request_data_deletion'
  )),
  bucket_start timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (user_id, action_key)
);

alter table private.cyvora_api_write_quota_buckets enable row level security;
revoke all on private.cyvora_api_write_quota_buckets
  from public, anon, authenticated, service_role;

create or replace function private.enforce_cyvora_write_limits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_user_id uuid;
  action_limit integer;
  quota_bucket_start timestamptz;
  current_count integer;
begin
  target_user_id := (pg_catalog.to_jsonb(new) ->> tg_argv[1])::uuid;
  if target_user_id is null then
    raise exception using
      errcode = '23502',
      message = 'cyvora_write_limit_user_required';
  end if;

  case tg_argv[0]
    when 'create_incident' then action_limit := 20;
    when 'grant_privacy_consent' then action_limit := 30;
    when 'upsert_device' then action_limit := 20;
    when 'register_notification_device' then action_limit := 20;
    when 'request_data_export' then action_limit := 3;
    when 'request_data_deletion' then action_limit := 3;
    else
      raise exception using
        errcode = '22023',
        message = 'cyvora_write_limit_action_invalid';
  end case;

  quota_bucket_start := pg_catalog.date_bin(
    '1 hour'::interval,
    pg_catalog.clock_timestamp(),
    '2000-01-01 00:00:00+00'::timestamptz
  );

  insert into private.cyvora_api_write_quota_buckets (
    user_id, action_key, bucket_start, request_count
  )
  values (target_user_id, tg_argv[0], quota_bucket_start, 1)
  on conflict (user_id, action_key)
  do update
    set bucket_start = excluded.bucket_start,
        request_count = case
          when private.cyvora_api_write_quota_buckets.bucket_start
            < excluded.bucket_start then 1
          else private.cyvora_api_write_quota_buckets.request_count + 1
        end
    where private.cyvora_api_write_quota_buckets.bucket_start
        < excluded.bucket_start
       or (
         private.cyvora_api_write_quota_buckets.bucket_start
           = excluded.bucket_start
         and private.cyvora_api_write_quota_buckets.request_count < action_limit
       )
  returning request_count into current_count;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'cyvora_api_rate_limit_exceeded';
  end if;

  if tg_table_name in ('user_devices', 'notification_devices') then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'cyvora_device_row_cap:' || tg_table_schema || '.' || tg_table_name
          || ':' || target_user_id::text,
        0
      )
    );

    if tg_table_name = 'user_devices' then
      if exists (
        select 1
        from public.user_devices device
        where device.user_id = target_user_id
          and device.device_identifier = new.device_identifier
      ) then
        return new;
      end if;

      select pg_catalog.count(*)::integer
        into current_count
        from public.user_devices device
       where device.user_id = target_user_id;
    else
      if exists (
        select 1
        from public.notification_devices device
        where device.user_id = target_user_id
          and device.push_token_hash = new.push_token_hash
      ) then
        return new;
      end if;

      select pg_catalog.count(*)::integer
        into current_count
        from public.notification_devices device
       where device.user_id = target_user_id;
    end if;

    if current_count >= 20 then
      raise exception using
        errcode = '23514',
        message = 'cyvora_device_limit_reached';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_cyvora_write_limits()
  from public, anon, authenticated, service_role;

create trigger cyvora_incident_write_limit
  before insert on public.incidents
  for each row
  execute function private.enforce_cyvora_write_limits(
    'create_incident', 'owner_user_id'
  );

create trigger cyvora_privacy_consent_write_limit
  before insert on public.privacy_consents
  for each row
  execute function private.enforce_cyvora_write_limits(
    'grant_privacy_consent', 'user_id'
  );

create trigger cyvora_user_device_write_limit
  before insert on public.user_devices
  for each row
  execute function private.enforce_cyvora_write_limits(
    'upsert_device', 'user_id'
  );

create trigger cyvora_notification_device_write_limit
  before insert on public.notification_devices
  for each row
  execute function private.enforce_cyvora_write_limits(
    'register_notification_device', 'user_id'
  );

create trigger cyvora_data_export_write_limit
  before insert on public.data_export_requests
  for each row
  execute function private.enforce_cyvora_write_limits(
    'request_data_export', 'user_id'
  );

create trigger cyvora_data_deletion_write_limit
  before insert on public.data_deletion_requests
  for each row
  execute function private.enforce_cyvora_write_limits(
    'request_data_deletion', 'user_id'
  );
