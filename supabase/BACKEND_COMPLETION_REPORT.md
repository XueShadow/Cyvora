# Cyvora backend hardening report

## Change summary

| Issue | What changed | Files touched | Tests added |
|---|---|---|---|
| 1. Supabase CLI state | Removed `.temp` and `.branches` from the Git index while retaining local files; added ignore rules. The project reference and pooler URL were present in Git history. | `.gitignore`; tracked `supabase/.temp/` and `supabase/.branches/` entries | Verified ignored paths and local-file retention; no automated test |
| 2. Write abuse protection | Added open-request uniqueness, atomic database hourly quotas for all six write actions, per-user device row caps, and generic 409/429 mappings. | `supabase/migrations/202612020008_write_action_limits.sql`; `supabase/functions/cyvora-api/index.ts`; `supabase/tests/write_action_limits.test.sql`; `supabase/tests/write-action-limits.test.mjs` | pgTAP quota, deduplication, and cap tests; Node contract tests |
| 3. Edge dependency pin | Pinned every Edge Function Supabase JS import to `2.49.8`. No JavaScript lockfile was present, so an exact stable release was selected. | `supabase/functions/cyvora-api/index.ts`; `supabase/functions/family-invitations/index.ts`; `supabase/functions/scam-intelligence/index.ts` | Node test checks all imports are pinned |
| 4. API validation | Added strict future ISO-8601 family-consent expiry checks, bounded version syntax, boolean validation, privacy-consent key allowlist, and checks for related optional strings. Replaced the nonexistent leave-family instruction with an accurate self-removal error. | `supabase/functions/_shared/cyvora-validation.ts`; `supabase/functions/cyvora-api/index.ts`; `docs/CYVORA_API_ENDPOINT_INVENTORY.md` | Node tests exercise timestamp/version validators and API contracts |
| 5. Admin MFA policies | Recreated reviewer/admin policies with scalar-subquery JWT access and `private.mfa_access_allowed()`. This existing helper already requires a verified factor and AAL2 for privileged roles. | `supabase/migrations/202612020009_admin_view_mfa_hardening.sql`; `supabase/tests/admin_view_security.test.sql` | pgTAP checks the five policies include role and MFA predicates |
| 6. Admin view access | Added tests for anon/authenticated denial, service-role access, future `public.admin_*` views, and RLS on all public tables. | `supabase/tests/admin_view_security.test.sql`; `supabase/tests/write-action-limits.test.mjs` | 26 pgTAP assertions and Node migration-contract checks |
| 7. Documentation | Updated the endpoint inventory, this report, and the Supabase README to reflect implemented behavior and measured verification. | `docs/CYVORA_API_ENDPOINT_INVENTORY.md`; `supabase/BACKEND_COMPLETION_REPORT.md`; `supabase/README.md` | Documentation verified against final test output |
| 8. Scan actions | Kept `create_scan` and `cancel_scan` disabled with HTTP 503 and documented that scan creation is performed by `scam-intelligence`, which writes `scan_records` and relies on the database mirror into `scans`. | `supabase/functions/cyvora-api/index.ts` | Existing Node contract test confirms the 503 behavior remains |

## Final verification

| Suite/check | Result |
|---|---:|
| `flutter pub get --enforce-lockfile` | Passed |
| `flutter analyze --fatal-infos` | Passed; no issues |
| `flutter test --no-pub` | 91 passed |
| `node --experimental-strip-types --test supabase/tests/*.test.mjs` | 125 passed |
| Local `supabase start`, `supabase db reset`, `supabase test db`, `supabase stop` | All commands exited successfully |
| pgTAP | 124 passed, 0 failed, 0 skipped |
| Public-table RLS invariant | Passed; no public table lacked RLS |
| `git diff --check` | Passed |

The 124 pgTAP assertions were executed across five files: security boundaries
(52), notification scan idempotency (14), MVP database architecture (9), admin
view security (26), and write action limits (23). The clean local reset replayed
all migrations, including both new migrations.

The default local database port was occupied by a different running local
Supabase stack. That stack was not stopped or modified. Verification used a
temporary local project ID and alternate ports; the local Supabase stack used
for this run was stopped afterward, and `supabase/config.toml` was restored.
No hosted project, production credentials, deployment, or production data was
used.

## Decisions and limitations

- The repository did not contain a `grant_privacy_consent` call site or a
  canonical consent-key enum. The allowlist is `terms_of_service` and
  `privacy_policy`, matching the two consent categories recorded by Flutter
  signup. The database check is `NOT VALID` so pre-existing values do not block
  migration; new invalid values are rejected. Inspect legacy values before
  validating that constraint in a hosted environment.
- Export and deletion requests use a conservative 3-per-hour quota in addition
  to the one-open-`PENDING` unique indexes. Incidents are limited to 20/hour,
  privacy consent to 30/hour, and each device-registration action to 20/hour.
  Device tables are capped at 20 rows per user.
- `security_invoker=true` was tested and not retained: it made the user-directory
  and daily-dashboard views fail for `service_role` because that role lacks
  `SELECT` on `auth.users`. No grant on `auth.users` was added. The existing
  definer-view behavior remains, with API roles denied and `service_role`
  allowed by the existing view grants; local pgTAP verifies all six views.
- `create_scan` and `cancel_scan` remain unavailable. This change documents the
  supported scan path and does not add a competing scan queue.
- The hosted project has not been migrated or production-verified. Local tests
  do not prove hosted gateway behavior, Edge Function deployment state, or
  existing hosted grants/data.

## Manual checks before any hosted migration

1. Check for duplicate open requests before creating the unique indexes:

   ```sql
   select user_id, count(*)
   from public.data_export_requests
   where status = 'PENDING'
   group by user_id
   having count(*) > 1;

   select user_id, count(*)
   from public.data_deletion_requests
   where status = 'PENDING'
   group by user_id
   having count(*) > 1;
   ```

2. Inspect consent keys before validating the new constraint:

   ```sql
   select distinct consent_key
   from public.privacy_consents
   where consent_key not in ('terms_of_service', 'privacy_policy');
   ```

   After resolving any legacy values in an approved environment, validate with
   `ALTER TABLE public.privacy_consents VALIDATE CONSTRAINT privacy_consents_consent_key_allowed`.

3. Check effective grants for the admin views and confirm `anon` and
   `authenticated` have no `SELECT`, while `service_role` retains it:

   ```sql
   select grantee, table_name, privilege_type
   from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name like 'admin_%'
     and grantee in ('anon', 'authenticated', 'service_role')
   order by table_name, grantee, privilege_type;
   ```

4. The Supabase CLI state files containing the project reference and pooler URL
   are now ignored and untracked locally, but were committed in Git history.
   Consider a coordinated history rewrite and rotate any credential embedded in
   the pooler URL; neither action was performed here.

No commit or push was made.
