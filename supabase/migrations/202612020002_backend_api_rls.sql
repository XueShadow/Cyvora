-- RLS completion for canonical MVP backend operations.
-- Normal user operations use the bearer JWT and must remain RLS-protected.

do $migration$
declare
  protected_table text;
begin
  foreach protected_table in array array[
    'incident_events','incident_evidence','incident_assignments',
    'incident_notes','incident_resolutions','report_generation_jobs',
    'scan_job_attempts','notification_deliveries',
    'notification_delivery_attempts','educational_quizzes',
    'educational_questions'
  ]
  loop
    execute format('alter table public.%I enable row level security', protected_table);
  end loop;
end;
$migration$;

drop policy if exists incident_events_owner on public.incident_events;
create policy incident_events_owner on public.incident_events
for select to authenticated
using (exists (
  select 1 from public.incidents i
  where i.id = incident_id and i.owner_user_id = (select auth.uid())
));

drop policy if exists incident_evidence_owner on public.incident_evidence;
create policy incident_evidence_owner on public.incident_evidence
for all to authenticated
using (exists (
  select 1 from public.incidents i
  where i.id = incident_id and i.owner_user_id = (select auth.uid())
))
with check (exists (
  select 1 from public.incidents i
  where i.id = incident_id and i.owner_user_id = (select auth.uid())
));

drop policy if exists incident_assignments_owner on public.incident_assignments;
create policy incident_assignments_owner on public.incident_assignments
for select to authenticated
using (exists (
  select 1 from public.incidents i
  where i.id = incident_id
    and (
      i.owner_user_id = (select auth.uid())
      or assignee_user_id = (select auth.uid())
    )
));

drop policy if exists incident_notes_owner on public.incident_notes;
create policy incident_notes_owner on public.incident_notes
for all to authenticated
using (exists (
  select 1 from public.incidents i
  where i.id = incident_id and i.owner_user_id = (select auth.uid())
))
with check (
  author_user_id = (select auth.uid())
  and exists (
    select 1 from public.incidents i
    where i.id = incident_id and i.owner_user_id = (select auth.uid())
  )
);

drop policy if exists incident_resolutions_owner on public.incident_resolutions;
create policy incident_resolutions_owner on public.incident_resolutions
for select to authenticated
using (exists (
  select 1 from public.incidents i
  where i.id = incident_id and i.owner_user_id = (select auth.uid())
));

drop policy if exists report_generation_jobs_owner on public.report_generation_jobs;
create policy report_generation_jobs_owner on public.report_generation_jobs
for select to authenticated
using (exists (
  select 1 from public.security_reports r
  where r.id = report_id and r.owner_user_id = (select auth.uid())
));

drop policy if exists scan_job_attempts_owner on public.scan_job_attempts;
create policy scan_job_attempts_owner on public.scan_job_attempts
for select to authenticated
using (exists (
  select 1
  from public.scan_jobs j
  join public.scans s on s.id = j.scan_id
  where j.id = job_id and s.user_id = (select auth.uid())
));

drop policy if exists notification_deliveries_owner on public.notification_deliveries;
create policy notification_deliveries_owner on public.notification_deliveries
for select to authenticated
using (exists (
  select 1 from public.security_alerts a
  where a.id = alert_id and a.recipient_user_id = (select auth.uid())
));

drop policy if exists notification_delivery_attempts_owner
  on public.notification_delivery_attempts;
create policy notification_delivery_attempts_owner
  on public.notification_delivery_attempts
for select to authenticated
using (exists (
  select 1
  from public.notification_deliveries d
  join public.security_alerts a on a.id = d.alert_id
  where d.id = delivery_id and a.recipient_user_id = (select auth.uid())
));

drop policy if exists educational_quizzes_read on public.educational_quizzes;
create policy educational_quizzes_read on public.educational_quizzes
for select to authenticated
using (true);

drop policy if exists educational_questions_read on public.educational_questions;
create policy educational_questions_read on public.educational_questions
for select to authenticated
using (true);

drop policy if exists privacy_exports_self on public.data_export_requests;
create policy privacy_exports_self on public.data_export_requests
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists privacy_deletion_self on public.data_deletion_requests;
create policy privacy_deletion_self on public.data_deletion_requests
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update, delete on
  public.incident_events,
  public.incident_evidence,
  public.incident_assignments,
  public.incident_notes,
  public.incident_resolutions,
  public.report_generation_jobs,
  public.scan_job_attempts,
  public.notification_deliveries,
  public.notification_delivery_attempts,
  public.educational_quizzes,
  public.educational_questions,
  public.data_export_requests,
  public.data_deletion_requests
to authenticated;

notify pgrst, 'reload schema';
