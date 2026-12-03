# Cyvora backend hardening report

## Verification snapshot

This report covers the backend hardening present on `main` at
`6488c280e460706c2be191944427d8879da7b987`. The latest successful CI run for
that commit is [47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212);
it passed the three jobs present at the time. Deno type-checking has since
been added to CI and is pending a run. See the current
[security audit](../docs/CYVORA_BACKEND_SECURITY_AUDIT.md),
[production-readiness report](../docs/CYVORA_PRODUCTION_READINESS.md), and
[test results](../docs/CYVORA_BACKEND_TEST_RESULTS.md) for updated status.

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
| 8. Scan actions | Added authenticated async enqueue/status/cancel actions with idempotency, quota reservation, a service-only worker lifecycle, retry reconciliation, and transient-payload cleanup. The worker calls the internal `scam-intelligence` path; results link to `scan_records` without violating the legacy `scans` foreign key. | `supabase/migrations/202612030001_async_full_scan_jobs.sql`; `supabase/functions/cyvora-api/index.ts`; `supabase/functions/scam-intelligence/index.ts`; `supabase/worker/background-worker.mjs`; `supabase/functions/_shared/database.types.ts` | 48 focused pgTAP assertions and Node API/worker contract tests; no hosted worker integration |
| 9. Worker timeout and lease accounting | Added bounded worker network calls, safe failure codes, explicit result validation, rejection of premature full-scan completion, and closure of expired queue/scan attempts during lease reclaim. AI request quotas now fail closed unless explicit bounded settings are present. | `supabase/migrations/202612030002_harden_background_job_accounting.sql`; `supabase/worker/background-worker.mjs`; `supabase/functions/_shared/ai-provider-analysis.ts`; `supabase/functions/scam-intelligence/index.ts` | Focused pgTAP lease-recovery/completion checks and Node timeout, logging, and quota-parser tests |

## Final verification

| Suite/check | Result |
|---|---:|
| `node --experimental-strip-types --test supabase/tests/*.test.mjs` | 129 passed |
| `node --check supabase/worker/background-worker.mjs` | Passed |
| `npx.cmd --yes deno check` for all three Edge Function entrypoints | Passed with Deno 2.9.6 |
| Laravel `php artisan test` | 30 passed; 135 assertions |
| Local clean migration replay | All 39 migrations applied on an isolated local database |
| Local `supabase test db` | 172 passed, 0 failed, 0 skipped |
| Flutter tests / analysis | Not run in this verification; the Flutter client has been removed from the repository |
| Public-table RLS invariant | Passed; all 110 public tables had RLS enabled |
| `git diff --check` | Passed |

CI is configured to run the Supabase Node suite and worker syntax check, Deno
type-checking for all three Edge Functions, Laravel tests, and a disposable
local Supabase migration replay plus pgTAP. The latest successful workflow at
the recorded baseline passed the three jobs present in commit `6488c28`
(GitHub Actions run
[47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212)).
The Deno job was added afterward and is not included in that run. CI does not
deploy to hosted Supabase.

The 172 pgTAP assertions were executed across six files: async full-scan jobs
(48), security boundaries (52), notification scan idempotency (14), MVP
database architecture (9), admin view security (26), and write action limits
(23). A focused source security review of the async scan changes found no
confirmed vulnerabilities. The expired-lease tests exercise database state
recovery; no Edge Function-to-worker runtime integration was performed.

The default local database port was occupied by a different running local
Supabase stack. That stack was not stopped or modified. Verification used a
temporary local project ID and alternate ports. No hosted project, production
credentials, deployment, or production data was used.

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
- The asynchronous scan lifecycle is implemented and locally database-tested,
  but the Edge Function/worker dispatch path, deployed worker health, and
  hosted configuration remain unverified. It must not be treated as deployed
  or production-ready.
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

4. The Supabase CLI state files containing a project reference and pooler URL
   are now ignored and untracked locally, but were committed in Git history.
   A targeted historical inspection found no password component in the
   recorded pooler URL and no confirmed credential in the scanned tracked text.
   The project reference and host are metadata. No history rewrite or
   credential rotation was performed; decide separately whether rewriting
   history is warranted by the repository's exposure policy.

The latest committed baseline covered by this report is `6488c28` on `main`.
The current CI and documentation updates are uncommitted and have not been
pushed; the newly added Deno CI job has not run yet.
