-- Cyvora MVP database architecture
-- Preserves existing scan_records/families/alerts models and adds the normalized
-- MVP modules defined in the database architecture review.

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(preferences) = 'object'),
  notification_preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(notification_preferences) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_security_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  account_status text not null default 'ACTIVE'
    check (account_status in ('ACTIVE', 'SUSPENDED', 'DELETED', 'LOCKED')),
  mfa_required boolean not null default false,
  deletion_requested_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ANDROID', 'IOS', 'WEB', 'DESKTOP', 'OTHER')),
  device_identifier text not null,
  application_version text,
  enrollment_status text not null default 'PENDING'
    check (enrollment_status in ('PENDING', 'ENROLLED', 'REVOKED')),
  last_synchronized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, device_identifier)
);

create table if not exists public.device_security_status (
  device_id uuid primary key references public.user_devices(id) on delete cascade,
  status text not null default 'UNKNOWN'
    check (status in ('UNKNOWN', 'PROTECTED', 'AT_RISK', 'COMPROMISED')),
  os_version text,
  patch_level text,
  threat_count integer not null default 0 check (threat_count >= 0),
  last_checked_at timestamptz,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object')
);

create table if not exists public.user_sessions_metadata (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_session_id_hash text,
  ip_hash text,
  user_agent text,
  platform text,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table if not exists public.user_login_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('LOGIN', 'LOGOUT', 'FAILED_LOGIN', 'MFA_CHALLENGE', 'TOKEN_REVOKED')),
  outcome text not null check (outcome in ('SUCCEEDED', 'FAILED', 'CANCELLED')),
  ip_hash text,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.user_devices(id) on delete set null,
  scan_type text not null check (scan_type in (
    'QUICK_SCAN', 'FULL_SCAN', 'CUSTOM_SCAN', 'SPECIALIZED_SCAN',
    'MESSAGE_SCAN', 'URL_SCAN', 'QR_SCAN', 'SCREENSHOT_SCAN',
    'FILE_SCAN', 'NETWORK_SCAN', 'ACCOUNT_SCAN', 'DEVICE_SCAN',
    'PRIVACY_SCAN', 'THREAT_INTELLIGENCE_SCAN', 'PASSWORD_ASSESSMENT',
    'BREACH_CHECK'
  )),
  target_reference text,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'QUEUED', 'RUNNING', 'COMPLETED',
                      'PARTIALLY_COMPLETED', 'FAILED', 'CANCELLED')),
  risk_score integer check (risk_score between 0 and 100),
  risk_level text check (risk_level in ('LOW', 'GUARDED', 'MODERATE', 'HIGH', 'CRITICAL')),
  confidence integer check (confidence between 0 and 100),
  verdict text,
  scoring_version text,
  engine_version text,
  rules_version text,
  module_total integer not null default 0,
  modules_completed integer not null default 0,
  modules_failed integer not null default 0,
  modules_skipped integer not null default 0,
  modules_unsupported integer not null default 0,
  failure_summary text,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (risk_score is null and risk_level is null)
    or (
      risk_score is not null
      and risk_level = case
        when risk_score <= 19 then 'LOW'
        when risk_score <= 39 then 'GUARDED'
        when risk_score <= 59 then 'MODERATE'
        when risk_score <= 79 then 'HIGH'
        else 'CRITICAL'
      end
    )
  )
);

create table if not exists public.scan_modules (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  module_key text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED',
                      'SKIPPED', 'UNSUPPORTED', 'NOT_AVAILABLE', 'CANCELLED')),
  started_at timestamptz,
  completed_at timestamptz,
  failure_summary text,
  unique (scan_id, module_key)
);

create table if not exists public.scan_results (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  module_id uuid references public.scan_modules(id) on delete set null,
  classification text not null,
  confidence integer check (confidence between 0 and 100),
  verdict text,
  evidence jsonb not null default '[]'::jsonb
    check (jsonb_typeof(evidence) = 'array'),
  detection_reasons jsonb not null default '[]'::jsonb
    check (jsonb_typeof(detection_reasons) = 'array'),
  recommended_actions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(recommended_actions) = 'array'),
  created_at timestamptz not null default now()
);

create table if not exists public.scan_indicators (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  result_id uuid references public.scan_results(id) on delete cascade,
  indicator_type text not null,
  normalized_value text not null,
  indicator_hash text,
  evidence jsonb not null default '{}'::jsonb
    check (jsonb_typeof(evidence) = 'object')
);

create table if not exists public.scan_evidence_metadata (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  storage_bucket text not null,
  storage_path text not null,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  sha256 text,
  created_at timestamptz not null default now()
);

create table if not exists public.scan_recommendations (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  recommendation text not null,
  priority text not null default 'MEDIUM'
    check (priority in ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  dismissed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.scan_jobs (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.scan_job_attempts (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.scan_jobs(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  status text not null check (status in ('RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (job_id, attempt_number)
);

create table if not exists public.scan_feedback (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  helpful boolean,
  incorrect_verdict boolean,
  comment text,
  created_at timestamptz not null default now(),
  unique (scan_id, user_id)
);

create table if not exists public.threat_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  source_type text not null,
  reliability_score integer check (reliability_score between 0 and 100),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.threat_feed_imports (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.threat_sources(id) on delete restrict,
  feed_version text,
  status text not null check (status in ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
  records_received integer not null default 0,
  records_added integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.threat_indicators (
  id uuid primary key default gen_random_uuid(),
  indicator_type text not null check (indicator_type in (
    'URL', 'DOMAIN', 'IP_ADDRESS', 'FILE_HASH', 'EMAIL_ADDRESS'
  )),
  normalized_value text not null,
  secure_value_hash text,
  threat_classification text not null,
  confidence integer check (confidence between 0 and 100),
  severity text not null check (severity in ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'EXPIRED', 'INACTIVE', 'REVIEW')),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  expires_at timestamptz,
  review_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (indicator_type, normalized_value)
);

create table if not exists public.threat_indicator_sources (
  indicator_id uuid not null references public.threat_indicators(id) on delete cascade,
  source_id uuid not null references public.threat_sources(id) on delete cascade,
  source_reference text,
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  primary key (indicator_id, source_id)
);

create table if not exists public.threat_observations (
  id uuid primary key default gen_random_uuid(),
  indicator_id uuid not null references public.threat_indicators(id) on delete cascade,
  source_id uuid references public.threat_sources(id) on delete set null,
  observed_at timestamptz not null default now(),
  confidence integer check (confidence between 0 and 100),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object')
);

create table if not exists public.threat_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  threat_classification text,
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.threat_campaign_indicators (
  campaign_id uuid not null references public.threat_campaigns(id) on delete cascade,
  indicator_id uuid not null references public.threat_indicators(id) on delete cascade,
  primary key (campaign_id, indicator_id)
);

create table if not exists public.threat_brand_impersonations (
  id uuid primary key default gen_random_uuid(),
  brand_name text not null,
  impersonated_domain text not null,
  indicator_id uuid references public.threat_indicators(id) on delete set null,
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE', 'EXPIRED', 'INACTIVE', 'REVIEW')),
  evidence jsonb not null default '{}'::jsonb
    check (jsonb_typeof(evidence) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.threat_feedback (
  id uuid primary key default gen_random_uuid(),
  indicator_id uuid not null references public.threat_indicators(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  feedback_type text not null check (feedback_type in ('FALSE_POSITIVE', 'CONFIRMATION', 'OUTDATED')),
  comment text,
  created_at timestamptz not null default now(),
  unique (indicator_id, user_id)
);

create table if not exists public.family_invitations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  invited_by uuid not null references auth.users(id) on delete cascade,
  invited_user_id uuid references auth.users(id) on delete cascade,
  invited_email text,
  token_hash text not null unique,
  role text not null default 'ADULT_MEMBER'
    check (role in ('GUARDIAN', 'ADULT_MEMBER', 'CHILD_MEMBER')),
  status text not null default 'INVITED'
    check (status in ('INVITED', 'ACTIVE', 'SUSPENDED', 'REMOVED', 'DECLINED')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.family_consents (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_user_id uuid not null references auth.users(id) on delete cascade,
  consent_type text not null check (consent_type in (
    'SECURITY_ALERT_SHARING', 'DEVICE_STATUS_SHARING',
    'SCAN_SUMMARY_SHARING', 'BREACH_ALERT_SHARING', 'REPORT_SHARING',
    'LOCATION_SHARING', 'CHECKIN_SHARING', 'DEVICE_MONITORING',
    'PARENTAL_POLICY'
  )),
  policy_version text not null,
  status text not null default 'GRANTED'
    check (status in ('GRANTED', 'WITHDRAWN', 'EXPIRED')),
  granted_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  expires_at timestamptz
);

create table if not exists public.family_devices (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.user_devices(id) on delete set null,
  authorized_at timestamptz,
  revoked_at timestamptz,
  unique (family_id, device_id)
);

create table if not exists public.family_policies (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category text not null check (category in (
    'WEB_SAFETY', 'APP_SAFETY', 'SCREEN_TIME', 'APP_RESTRICTIONS',
    'SECURITY_ALERTS', 'EDUCATION', 'DEVICE_PROTECTION'
  )),
  configuration jsonb not null default '{}'::jsonb
    check (jsonb_typeof(configuration) = 'object'),
  enabled boolean not null default true,
  timezone text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.family_policy_assignments (
  policy_id uuid not null references public.family_policies(id) on delete cascade,
  member_user_id uuid not null references auth.users(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (policy_id, member_user_id)
);

create table if not exists public.family_alerts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  alert_type text not null,
  summary text not null,
  severity text not null check (severity in ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  scan_id uuid references public.scans(id) on delete set null,
  read_at timestamptz,
  deduplication_key text,
  created_at timestamptz not null default now()
);

create table if not exists public.family_reports (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  subject_member_user_id uuid references auth.users(id) on delete set null,
  report_type text not null,
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object'),
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.family_checkins (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  requester_user_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'RESPONDED', 'EXPIRED', 'CANCELLED')),
  message text,
  response text,
  expires_at timestamptz,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.family_activity_events (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.family_audit_logs (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  outcome text not null check (outcome in ('SUCCEEDED', 'FAILED', 'DENIED')),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.parental_controls (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  target_member_user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in (
    'WEB_SAFETY', 'APP_SAFETY', 'SCREEN_TIME', 'APP_RESTRICTIONS',
    'SECURITY_ALERTS', 'EDUCATION', 'DEVICE_PROTECTION'
  )),
  enabled boolean not null default true,
  configuration jsonb not null default '{}'::jsonb
    check (jsonb_typeof(configuration) = 'object'),
  timezone text,
  enforcement_status text not null default 'NOT_ENFORCED'
    check (enforcement_status in ('NOT_ENFORCED', 'ACTIVE', 'FAILED', 'EXPIRED')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.parental_control_schedules (
  id uuid primary key default gen_random_uuid(),
  control_id uuid not null references public.parental_controls(id) on delete cascade,
  schedule jsonb not null check (jsonb_typeof(schedule) = 'object'),
  timezone text not null,
  enabled boolean not null default true
);

create table if not exists public.parental_control_events (
  id bigint generated always as identity primary key,
  control_id uuid not null references public.parental_controls(id) on delete cascade,
  event_type text not null,
  outcome text,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.parental_control_exceptions (
  id uuid primary key default gen_random_uuid(),
  control_id uuid not null references public.parental_controls(id) on delete cascade,
  reason text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  approved_by uuid references auth.users(id) on delete set null,
  check (ends_at > starts_at)
);

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  push_enabled boolean not null default true,
  email_enabled boolean not null default true,
  preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(preferences) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.security_alerts (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  scan_id uuid references public.scans(id) on delete set null,
  incident_id uuid,
  alert_type text not null,
  safe_summary text not null,
  severity text not null check (severity in ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  read_at timestamptz,
  deduplication_key text,
  delivery_status text not null default 'PENDING'
    check (delivery_status in ('PENDING', 'QUEUED', 'DELIVERED', 'FAILED', 'CANCELLED')),
  retry_count integer not null default 0 check (retry_count >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.notification_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ANDROID', 'IOS', 'WEB')),
  push_token_hash text not null,
  enabled boolean not null default true,
  last_seen_at timestamptz,
  unique (user_id, push_token_hash)
);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.security_alerts(id) on delete cascade,
  notification_device_id uuid references public.notification_devices(id) on delete set null,
  provider text,
  status text not null check (status in ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'EXPIRED')),
  provider_message_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_delivery_attempts (
  id bigint generated always as identity primary key,
  delivery_id uuid not null references public.notification_deliveries(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  outcome text not null check (outcome in ('SUCCEEDED', 'FAILED', 'RETRYING')),
  error_code text,
  created_at timestamptz not null default now(),
  unique (delivery_id, attempt_number)
);

create table if not exists public.notification_templates (
  id uuid primary key default gen_random_uuid(),
  template_key text not null unique,
  severity text not null check (severity in ('INFORMATIONAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  title text not null,
  body_template text not null,
  enabled boolean not null default true
);

create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  title text not null,
  description text,
  category text not null,
  severity text not null check (severity in ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  status text not null default 'OPEN'
    check (status in ('OPEN', 'INVESTIGATING', 'CONTAINMENT', 'RESOLVING', 'RESOLVED', 'CLOSED')),
  scan_id uuid references public.scans(id) on delete set null,
  resolution_summary text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'security_alerts_incident_id_fkey'
      and conrelid = 'public.security_alerts'::regclass
  ) then
    alter table public.security_alerts
      add constraint security_alerts_incident_id_fkey
      foreign key (incident_id) references public.incidents(id) on delete set null;
  end if;
end;
$migration$;

create table if not exists public.incident_events (
  id bigint generated always as identity primary key,
  incident_id uuid not null references public.incidents(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.incident_evidence (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  storage_bucket text not null,
  storage_path text not null,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  sha256 text,
  created_at timestamptz not null default now()
);

create table if not exists public.incident_assignments (
  incident_id uuid not null references public.incidents(id) on delete cascade,
  assignee_user_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  released_at timestamptz,
  primary key (incident_id, assignee_user_id)
);

create table if not exists public.incident_notes (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete cascade,
  note text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.incident_resolutions (
  incident_id uuid primary key references public.incidents(id) on delete cascade,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_type text not null,
  summary text,
  resolved_at timestamptz not null default now()
);

create table if not exists public.security_reports (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  report_type text not null check (report_type in ('WEEKLY', 'MONTHLY', 'INCIDENT', 'CUSTOM')),
  status text not null default 'QUEUED'
    check (status in ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
  period_start timestamptz,
  period_end timestamptz,
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.report_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.security_reports(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  error_summary text
);

create table if not exists public.educational_content (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  content jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object'),
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.educational_lessons (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.educational_content(id) on delete cascade,
  title text not null,
  lesson_order integer not null check (lesson_order >= 0),
  body text,
  unique (content_id, lesson_order)
);

create table if not exists public.educational_quizzes (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid references public.educational_lessons(id) on delete cascade,
  title text not null,
  passing_score integer not null check (passing_score between 0 and 100)
);

create table if not exists public.educational_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.educational_quizzes(id) on delete cascade,
  prompt text not null,
  answers jsonb not null check (jsonb_typeof(answers) = 'array'),
  correct_answer_index integer not null check (correct_answer_index >= 0),
  question_order integer not null check (question_order >= 0)
);

create table if not exists public.educational_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.educational_quizzes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  score integer not null check (score between 0 and 100),
  passed boolean not null,
  answers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(answers) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.educational_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.educational_lessons(id) on delete cascade,
  status text not null default 'NOT_STARTED'
    check (status in ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED')),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

create table if not exists public.educational_achievements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_key text not null,
  awarded_at timestamptz not null default now(),
  unique (user_id, achievement_key)
);

create table if not exists public.privacy_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  consent_key text not null,
  consent_version text not null,
  granted boolean not null,
  granted_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.data_export_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED', 'CANCELLED')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz
);

create table if not exists public.data_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'VERIFIED', 'PROCESSING', 'COMPLETED', 'CANCELLED', 'FAILED')),
  reason text,
  requested_at timestamptz not null default now(),
  scheduled_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.data_retention_policies (
  id uuid primary key default gen_random_uuid(),
  policy_key text not null unique,
  retention_days integer not null check (retention_days > 0),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.connected_services (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  provider_account_id_hash text,
  status text not null default 'CONNECTED'
    check (status in ('CONNECTED', 'DISCONNECTED', 'REVOKED', 'ERROR')),
  connected_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists public.privacy_audit_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  action text not null,
  outcome text not null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.detection_rule_versions (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  description text,
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'ACTIVE', 'RETIRED')),
  activated_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_model_versions (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  model text not null,
  status text not null default 'DISABLED'
    check (status in ('DISABLED', 'ENABLED', 'RETIRED')),
  unique (provider, model)
);

create table if not exists public.feature_flags (
  key text primary key,
  enabled boolean not null default false,
  configuration jsonb not null default '{}'::jsonb
    check (jsonb_typeof(configuration) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb
    check (jsonb_typeof(value) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.service_health_events (
  id bigint generated always as identity primary key,
  service_name text not null,
  status text not null check (status in ('HEALTHY', 'DEGRADED', 'OUTAGE', 'UNKNOWN')),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  message text,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_roles (
  id uuid primary key default gen_random_uuid(),
  role_key text not null unique
    check (role_key in ('super_admin', 'admin', 'moderator', 'support_admin')),
  description text
);

create table if not exists public.admin_permissions (
  id uuid primary key default gen_random_uuid(),
  permission_key text not null unique,
  description text
);

create table if not exists public.admin_role_assignments (
  role_id uuid not null references public.admin_roles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (role_id, user_id)
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  outcome text not null check (outcome in ('SUCCEEDED', 'FAILED', 'DENIED')),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists user_devices_user_created
  on public.user_devices (user_id, created_at desc);
create index if not exists user_login_events_user_created
  on public.user_login_events (user_id, created_at desc);
create index if not exists scans_user_created
  on public.scans (user_id, created_at desc);
create index if not exists scans_status_created
  on public.scans (status, created_at desc);
create index if not exists scans_type_created
  on public.scans (scan_type, created_at desc);
create index if not exists scan_modules_scan_status
  on public.scan_modules (scan_id, status);
create index if not exists scan_results_scan_created
  on public.scan_results (scan_id, created_at desc);
create index if not exists scan_indicators_scan
  on public.scan_indicators (scan_id);
create index if not exists scan_indicators_normalized
  on public.scan_indicators (indicator_type, normalized_value);
create index if not exists scan_jobs_status_scheduled
  on public.scan_jobs (status, scheduled_at);
create index if not exists threat_indicators_type_value
  on public.threat_indicators (indicator_type, normalized_value);
create index if not exists threat_indicators_status_expiry
  on public.threat_indicators (status, expires_at);
create index if not exists threat_observations_indicator_time
  on public.threat_observations (indicator_id, observed_at desc);
create index if not exists family_consents_member_status
  on public.family_consents (member_user_id, status);
create index if not exists family_consents_family_status
  on public.family_consents (family_id, status);
create index if not exists family_alerts_recipient_created
  on public.family_alerts (recipient_user_id, created_at desc);
create index if not exists family_alerts_family_created
  on public.family_alerts (family_id, created_at desc);
create index if not exists family_checkins_target_status
  on public.family_checkins (target_user_id, status);
create index if not exists security_alerts_recipient_created
  on public.security_alerts (recipient_user_id, created_at desc);
create index if not exists security_alerts_recipient_unread
  on public.security_alerts (recipient_user_id, created_at desc)
  where read_at is null;
create index if not exists notification_devices_user
  on public.notification_devices (user_id);
create index if not exists incidents_owner_status
  on public.incidents (owner_user_id, status);
create index if not exists security_reports_owner_created
  on public.security_reports (owner_user_id, created_at desc);
create index if not exists privacy_consents_user
  on public.privacy_consents (user_id, created_at desc);
create index if not exists data_export_requests_user
  on public.data_export_requests (user_id, requested_at desc);
create index if not exists data_deletion_requests_user
  on public.data_deletion_requests (user_id, requested_at desc);
create index if not exists audit_logs_actor_created
  on public.audit_logs (actor_user_id, created_at desc);

create or replace function public.touch_mvp_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.touch_mvp_updated_at()
  from public, anon, authenticated;
grant execute on function public.touch_mvp_updated_at() to service_role;

drop trigger if exists user_preferences_touch_updated_at on public.user_preferences;
create trigger user_preferences_touch_updated_at
before update on public.user_preferences
for each row execute function public.touch_mvp_updated_at();

drop trigger if exists user_security_settings_touch_updated_at on public.user_security_settings;
create trigger user_security_settings_touch_updated_at
before update on public.user_security_settings
for each row execute function public.touch_mvp_updated_at();

drop trigger if exists user_devices_touch_updated_at on public.user_devices;
create trigger user_devices_touch_updated_at
before update on public.user_devices
for each row execute function public.touch_mvp_updated_at();

drop trigger if exists scans_touch_updated_at on public.scans;
create trigger scans_touch_updated_at
before update on public.scans
for each row execute function public.touch_mvp_updated_at();

create or replace function public.sync_legacy_scan_to_mvp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mapped_type text;
  mapped_score integer;
begin
  mapped_type := case new.scan_type
    when 'message' then 'MESSAGE_SCAN'
    when 'url' then 'URL_SCAN'
    when 'screenshot' then 'SCREENSHOT_SCAN'
    else 'CUSTOM_SCAN'
  end;
  mapped_score := case new.risk_level
    when 'low' then 10
    when 'review' then 40
    when 'high' then 70
    else null
  end;

  insert into public.scans (
    id, user_id, scan_type, status, risk_score, risk_level,
    verdict, engine_version, started_at, completed_at,
    created_at, updated_at
  )
  values (
    new.id, new.user_id, mapped_type, 'COMPLETED',
    mapped_score,
    case
      when mapped_score <= 19 then 'LOW'
      when mapped_score <= 39 then 'GUARDED'
      when mapped_score <= 59 then 'MODERATE'
      when mapped_score <= 79 then 'HIGH'
      else 'CRITICAL'
    end,
    new.risk_level,
    'legacy-scan-record',
    new.created_at,
    new.created_at,
    new.created_at,
    new.created_at
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.sync_legacy_scan_to_mvp()
  from public, anon, authenticated;
grant execute on function public.sync_legacy_scan_to_mvp() to service_role;

drop trigger if exists scan_records_sync_mvp on public.scan_records;
create trigger scan_records_sync_mvp
after insert on public.scan_records
for each row execute function public.sync_legacy_scan_to_mvp();

insert into public.scans (
  id, user_id, scan_type, status, risk_score, risk_level,
  verdict, engine_version, started_at, completed_at,
  created_at, updated_at
)
select
  sr.id,
  sr.user_id,
  case sr.scan_type
    when 'message' then 'MESSAGE_SCAN'
    when 'url' then 'URL_SCAN'
    when 'screenshot' then 'SCREENSHOT_SCAN'
    else 'CUSTOM_SCAN'
  end,
  'COMPLETED',
  case sr.risk_level
    when 'low' then 10
    when 'review' then 40
    when 'high' then 70
  end,
  case sr.risk_level
    when 'low' then 'LOW'
    when 'review' then 'MODERATE'
    when 'high' then 'HIGH'
  end,
  sr.risk_level,
  'legacy-scan-record',
  sr.created_at,
  sr.created_at,
  sr.created_at,
  sr.created_at
from public.scan_records sr
on conflict (id) do nothing;

insert into public.user_preferences (user_id)
select id from auth.users
on conflict (user_id) do nothing;

insert into public.user_security_settings (user_id)
select id from auth.users
on conflict (user_id) do nothing;

insert into public.notification_preferences (user_id)
select id from auth.users
on conflict (user_id) do nothing;

-- Enable RLS for every protected table in this MVP extension.
do $migration$
declare
  protected_table text;
begin
  foreach protected_table in array array[
    'user_preferences','user_security_settings','user_devices','device_security_status',
    'user_sessions_metadata','user_login_events','scans','scan_modules','scan_results',
    'scan_indicators','scan_evidence_metadata','scan_recommendations','scan_jobs',
    'scan_job_attempts','scan_feedback','threat_sources','threat_feed_imports',
    'threat_indicators','threat_indicator_sources','threat_observations','threat_campaigns',
    'threat_campaign_indicators','threat_brand_impersonations','threat_feedback',
    'family_invitations','family_consents','family_devices','family_policies',
    'family_policy_assignments','family_alerts','family_reports','family_checkins',
    'family_activity_events','family_audit_logs','parental_controls',
    'parental_control_schedules','parental_control_events','parental_control_exceptions',
    'notification_preferences','security_alerts','notification_devices','notification_deliveries',
    'notification_delivery_attempts','notification_templates','incidents','incident_events',
    'incident_evidence','incident_assignments','incident_notes','incident_resolutions',
    'security_reports','report_generation_jobs','educational_content','educational_lessons',
    'educational_quizzes','educational_questions','educational_attempts',
    'educational_progress','educational_achievements','privacy_consents',
    'data_export_requests','data_deletion_requests','data_retention_policies',
    'connected_services','privacy_audit_events','detection_rule_versions','ai_model_versions',
    'feature_flags','system_settings','service_health_events','admin_roles',
    'admin_permissions','admin_role_assignments','audit_logs'
  ]
  loop
    execute format('alter table public.%I enable row level security', protected_table);
  end loop;
end;
$migration$;

-- Users may read and update their own preference, identity and privacy records.
do $migration$
declare
  policy_target text;
begin
  foreach policy_target in array array[
    'user_preferences|mvp_user_preferences_self',
    'user_security_settings|mvp_user_security_settings_self',
    'user_devices|mvp_user_devices_self',
    'device_security_status|mvp_device_status_self',
    'user_sessions_metadata|mvp_sessions_self',
    'user_login_events|mvp_login_events_self',
    'notification_preferences|mvp_notification_preferences_self',
    'privacy_consents|mvp_privacy_consents_self',
    'data_export_requests|mvp_data_export_self',
    'data_deletion_requests|mvp_data_deletion_self',
    'connected_services|mvp_connected_services_self',
    'scans|mvp_scans_self',
    'scan_modules|mvp_scan_modules_owner',
    'scan_results|mvp_scan_results_owner',
    'scan_indicators|mvp_scan_indicators_owner',
    'scan_evidence_metadata|mvp_scan_evidence_owner',
    'scan_recommendations|mvp_scan_recommendations_owner',
    'scan_jobs|mvp_scan_jobs_owner',
    'scan_feedback|mvp_scan_feedback_owner',
    'threat_indicators|mvp_threat_indicators_read',
    'threat_campaigns|mvp_threat_campaigns_read',
    'threat_brand_impersonations|mvp_threat_brand_read',
    'threat_feedback|mvp_threat_feedback_self',
    'family_invitations|mvp_family_invitations_member',
    'family_consents|mvp_family_consents_member',
    'family_devices|mvp_family_devices_member',
    'family_policies|mvp_family_policies_member',
    'family_alerts|mvp_family_alerts_recipient',
    'family_reports|mvp_family_reports_member',
    'family_checkins|mvp_family_checkins_participant',
    'parental_controls|mvp_parental_controls_family',
    'security_alerts|mvp_security_alerts_owner',
    'notification_devices|mvp_notification_devices_self',
    'incidents|mvp_incidents_owner',
    'security_reports|mvp_security_reports_owner',
    'educational_content|mvp_education_content_read',
    'educational_lessons|mvp_education_lessons_read',
    'educational_progress|mvp_education_progress_self',
    'educational_attempts|mvp_education_attempts_self',
    'educational_achievements|mvp_education_achievements_self'
  ]
  loop
    execute format(
      'drop policy if exists %I on public.%I',
      split_part(policy_target, '|', 2),
      split_part(policy_target, '|', 1)
    );
  end loop;
end;
$migration$;

create policy mvp_user_preferences_self on public.user_preferences
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_user_security_settings_self on public.user_security_settings
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_user_devices_self on public.user_devices
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_device_status_self on public.device_security_status
for all to authenticated
using (exists (
  select 1 from public.user_devices d
  where d.id = device_id and d.user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.user_devices d
  where d.id = device_id and d.user_id = (select auth.uid())
));

create policy mvp_sessions_self on public.user_sessions_metadata
for select to authenticated using (user_id = (select auth.uid()));

create policy mvp_login_events_self on public.user_login_events
for select to authenticated using (user_id = (select auth.uid()));

create policy mvp_notification_preferences_self on public.notification_preferences
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_privacy_consents_self on public.privacy_consents
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_data_export_self on public.data_export_requests
for select to authenticated using (user_id = (select auth.uid()));

create policy mvp_data_deletion_self on public.data_deletion_requests
for select to authenticated using (user_id = (select auth.uid()));

create policy mvp_connected_services_self on public.connected_services
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Canonical scan records and module evidence are private to the owner.
create policy mvp_scans_self on public.scans
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_scan_modules_owner on public.scan_modules
for all to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_results_owner on public.scan_results
for select to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_indicators_owner on public.scan_indicators
for select to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_evidence_owner on public.scan_evidence_metadata
for all to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_recommendations_owner on public.scan_recommendations
for select to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_jobs_owner on public.scan_jobs
for select to authenticated
using (exists (
  select 1 from public.scans s
  where s.id = scan_id and s.user_id = (select auth.uid())
));

create policy mvp_scan_feedback_owner on public.scan_feedback
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Intelligence is read-only for ordinary authenticated users.
create policy mvp_threat_indicators_read on public.threat_indicators
for select to authenticated using (true);
create policy mvp_threat_campaigns_read on public.threat_campaigns
for select to authenticated using (true);
create policy mvp_threat_brand_read on public.threat_brand_impersonations
for select to authenticated using (true);

create policy mvp_threat_feedback_self on public.threat_feedback
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Family records require existing active family membership.
create policy mvp_family_invitations_member on public.family_invitations
for select to authenticated
using (public.is_family_owner(family_id));

create policy mvp_family_consents_member on public.family_consents
for select to authenticated
using (
  member_user_id = (select auth.uid())
  or public.is_family_owner(family_id)
);

create policy mvp_family_devices_member on public.family_devices
for select to authenticated
using (
  member_user_id = (select auth.uid())
  or public.is_family_owner(family_id)
);

create policy mvp_family_policies_member on public.family_policies
for select to authenticated
using (
  public.is_family_owner(family_id)
  or exists (
    select 1
    from public.family_policy_assignments a
    where a.policy_id = id
      and a.member_user_id = (select auth.uid())
      and a.revoked_at is null
  )
);

create policy mvp_family_alerts_recipient on public.family_alerts
for all to authenticated
using (recipient_user_id = (select auth.uid()))
with check (recipient_user_id = (select auth.uid()));

create policy mvp_family_reports_member on public.family_reports
for select to authenticated
using (
  subject_member_user_id = (select auth.uid())
  or public.is_family_owner(family_id)
);

create policy mvp_family_checkins_participant on public.family_checkins
for all to authenticated
using (
  requester_user_id = (select auth.uid())
  or target_user_id = (select auth.uid())
)
with check (
  requester_user_id = (select auth.uid())
  or target_user_id = (select auth.uid())
);

create policy mvp_parental_controls_family on public.parental_controls
for select to authenticated
using (
  target_member_user_id = (select auth.uid())
  or public.is_family_owner(family_id)
);

create policy mvp_security_alerts_owner on public.security_alerts
for all to authenticated
using (recipient_user_id = (select auth.uid()))
with check (recipient_user_id = (select auth.uid()));

create policy mvp_notification_devices_self on public.notification_devices
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_incidents_owner on public.incidents
for all to authenticated
using (owner_user_id = (select auth.uid()))
with check (owner_user_id = (select auth.uid()));

create policy mvp_security_reports_owner on public.security_reports
for all to authenticated
using (owner_user_id = (select auth.uid()))
with check (owner_user_id = (select auth.uid()));

create policy mvp_education_content_read on public.educational_content
for select to authenticated using (published);

create policy mvp_education_lessons_read on public.educational_lessons
for select to authenticated using (exists (
  select 1 from public.educational_content c
  where c.id = content_id and c.published
));

create policy mvp_education_progress_self on public.educational_progress
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_education_attempts_self on public.educational_attempts
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy mvp_education_achievements_self on public.educational_achievements
for select to authenticated using (user_id = (select auth.uid()));

-- Private evidence buckets.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('profile-images', 'profile-images', false, 5242880,
   array['image/jpeg','image/png','image/webp']),
  ('scan-evidence', 'scan-evidence', false, 10485760,
   array['image/jpeg','image/png','image/webp','application/pdf','text/plain']),
  ('incident-evidence', 'incident-evidence', false, 10485760,
   array['image/jpeg','image/png','image/webp','application/pdf','text/plain','application/zip']),
  ('security-reports', 'security-reports', false, 10485760,
   array['application/pdf','text/csv','application/json']),
  ('user-uploads', 'user-uploads', false, 10485760,
   array['image/jpeg','image/png','image/webp','application/pdf','text/plain'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists mvp_private_evidence_read on storage.objects;
create policy mvp_private_evidence_read on storage.objects
for select to authenticated
using (
  bucket_id in ('profile-images', 'scan-evidence', 'incident-evidence', 'security-reports', 'user-uploads')
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists mvp_private_evidence_insert on storage.objects;
create policy mvp_private_evidence_insert on storage.objects
for insert to authenticated
with check (
  bucket_id in ('profile-images', 'scan-evidence', 'incident-evidence', 'security-reports', 'user-uploads')
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists mvp_private_evidence_delete on storage.objects;
create policy mvp_private_evidence_delete on storage.objects
for delete to authenticated
using (
  bucket_id in ('profile-images', 'scan-evidence', 'incident-evidence', 'security-reports', 'user-uploads')
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Table privileges are intentionally narrow even though RLS is the primary
-- authorization boundary. Privileged mutations remain Edge Function/service-role work.
do $migration$
declare
  protected_table text;
begin
  foreach protected_table in array array[
    'user_preferences','user_security_settings','user_devices','device_security_status',
    'user_sessions_metadata','user_login_events','scans','scan_modules','scan_results',
    'scan_indicators','scan_evidence_metadata','scan_recommendations','scan_jobs',
    'scan_job_attempts','scan_feedback','threat_sources','threat_feed_imports',
    'threat_indicators','threat_indicator_sources','threat_observations','threat_campaigns',
    'threat_campaign_indicators','threat_brand_impersonations','threat_feedback',
    'family_invitations','family_consents','family_devices','family_policies',
    'family_policy_assignments','family_alerts','family_reports','family_checkins',
    'family_activity_events','family_audit_logs','parental_controls',
    'parental_control_schedules','parental_control_events','parental_control_exceptions',
    'notification_preferences','security_alerts','notification_devices','notification_deliveries',
    'notification_delivery_attempts','notification_templates','incidents','incident_events',
    'incident_evidence','incident_assignments','incident_notes','incident_resolutions',
    'security_reports','report_generation_jobs','educational_content','educational_lessons',
    'educational_quizzes','educational_questions','educational_attempts',
    'educational_progress','educational_achievements','privacy_consents',
    'data_export_requests','data_deletion_requests','data_retention_policies',
    'connected_services','privacy_audit_events','detection_rule_versions','ai_model_versions',
    'feature_flags','system_settings','service_health_events','admin_roles',
    'admin_permissions','admin_role_assignments','audit_logs'
  ]
  loop
    execute format('revoke all on public.%I from public, anon', protected_table);
    execute format('grant all on public.%I to service_role', protected_table);
  end loop;
end;
$migration$;

-- Authenticated users receive table privilege only where a matching RLS policy
-- exists. These privileges do not bypass RLS.
grant select, insert, update, delete on
  public.user_preferences,
  public.user_security_settings,
  public.user_devices,
  public.device_security_status,
  public.user_sessions_metadata,
  public.user_login_events,
  public.scans,
  public.scan_modules,
  public.scan_results,
  public.scan_indicators,
  public.scan_evidence_metadata,
  public.scan_recommendations,
  public.scan_jobs,
  public.scan_job_attempts,
  public.scan_feedback,
  public.notification_preferences,
  public.privacy_consents,
  public.data_export_requests,
  public.data_deletion_requests,
  public.connected_services,
  public.family_consents,
  public.family_devices,
  public.family_alerts,
  public.family_checkins,
  public.parental_controls,
  public.security_alerts,
  public.notification_devices,
  public.incidents,
  public.security_reports,
  public.educational_attempts,
  public.educational_progress,
  public.educational_achievements,
  public.threat_indicators,
  public.threat_campaigns,
  public.threat_brand_impersonations,
  public.threat_feedback,
  public.educational_content,
  public.educational_lessons
to authenticated;

notify pgrst, 'reload schema';
