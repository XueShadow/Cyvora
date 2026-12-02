drop policy if exists example_submissions_select_reviewer
  on public.example_submissions;
create policy example_submissions_select_reviewer
  on public.example_submissions for select to authenticated
  using (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role')
      in ('moderator', 'admin', 'super_admin')
    and private.mfa_access_allowed()
  );

drop policy if exists example_verifications_select_reviewer
  on public.example_verifications;
create policy example_verifications_select_reviewer
  on public.example_verifications for select to authenticated
  using (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role')
      in ('moderator', 'admin', 'super_admin')
    and private.mfa_access_allowed()
  );

drop policy if exists example_admin_overrides_select_admin
  on public.example_admin_overrides;
create policy example_admin_overrides_select_admin
  on public.example_admin_overrides for select to authenticated
  using (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role')
      in ('admin', 'super_admin')
    and private.mfa_access_allowed()
  );

drop policy if exists dataset_versions_select_reviewer
  on public.dataset_versions;
create policy dataset_versions_select_reviewer
  on public.dataset_versions for select to authenticated
  using (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role')
      in ('moderator', 'admin', 'super_admin')
    and private.mfa_access_allowed()
  );

drop policy if exists intelligence_audit_logs_select_admin
  on public.intelligence_audit_logs;
create policy intelligence_audit_logs_select_admin
  on public.intelligence_audit_logs for select to authenticated
  using (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role')
      in ('admin', 'super_admin')
    and private.mfa_access_allowed()
  );

notify pgrst, 'reload schema';
