# Cyvora Backend Remediation and Acceptance Plan

This plan closes verification gaps; it does not authorize changes to production policies, migrations, data, or secrets. Use a disposable staging project with synthetic accounts and records only. Obtain explicit approval before applying any production change.

## Priority 0 — Establish a safe acceptance environment

**Goal:** prove the deployed-equivalent controls without touching production.

1. Provision or identify a Supabase staging project explicitly separate from production. Record the project identity and confirm no production credentials are loaded.
2. Apply the reviewed migrations to staging and capture migration history/catalog output.
3. Create synthetic OWNER, GUARDIAN, ADULT_MEMBER, CHILD_MEMBER, unrelated-family, and unauthenticated identities.
4. Run positive and negative requests using those identities, recording status codes, response shape, and row effects.

**Exit evidence:** environment identity, migration versions, test identities/roles, executed request logs with secrets redacted, and no production resources modified.

## Priority 0 — Verify deployed database authorization

Test direct REST and RPC calls, not only Flutter UI behavior:

- Owner access to own family and denial of unrelated family data.
- Guardian permissions and owner-only guardian assignment.
- Adult-member privacy limits and child-member restrictions.
- Cross-family reads/writes for profiles, scans, reports, alerts, consent, invitations, and parental controls.
- Direct attempts to write service-only tables and execute privileged RPCs as `anon` and `authenticated`.
- MFA-required access at AAL1 versus AAL2, including accounts with no enrolled factor.
- Consent withdrawal followed immediately by report/parental-control access attempts.
- Invitation acceptance for wrong email, expired token, reused token, duplicate membership, and role escalation.

**Exit evidence:** every allowed and denied case has an actual HTTP/database result; no negative test is inferred from a policy definition alone.

## Priority 0 — Verify deployed Edge Function boundaries

For all three deployed functions, test missing, malformed, invalid, expired, and valid JWTs; malformed/oversized bodies; missing MFA; role denial; cross-user IDs; and quotas. Verify `verify_jwt=true` in deployed configuration and inspect only redacted logs.

Check `family-invitations` role, expiry, one-time consumption, and quota behavior; check `scam-intelligence` moderator/admin actions and analysis limits; verify `cyvora-api` user-scoped reads and the async scan enqueue/status/cancel lifecycle, including owner isolation and quota behavior.

**Exit evidence:** request/response evidence from staging, including status codes, no privileged response data on denial, and recorded rate-limit outcomes.

## Priority 0 — Verify Storage and signed URLs

Using synthetic objects and separate users, test upload, overwrite, list, download, delete, cross-user object access, and signed URL access. Verify avatar URLs fail after the configured 3,600-second lifetime and assess how already-issued signed URLs behave after consent or account changes.

**Exit evidence:** actual Storage API results for each identity, bucket, object, operation, and URL-expiry case. Do not treat local bucket definitions as runtime evidence.

## Priority 1 — Close test automation gaps

Laravel PHPUnit and a disposable local Supabase migration/pgTAP job are now
configured in `.github/workflows/ci.yml`. The existing Node suite remains in CI.
These jobs use synthetic/local test data and do not require hosted credentials.
GitHub Actions run 47021479211 passed all three jobs on `main` at commit
`4b3f9e0`; that run verifies runner setup for these tests, not hosted behavior.

**Exit evidence:** successful CI run showing migration replay, pgTAP assertion
totals, Laravel test totals, and the Supabase Node suite. The Flutter client
has been removed.

## Priority 1 — Verify account deletion cleanup

DSA-004 and DSA-005 are fixed in the current worktree. Self-service deletion
now recursively lists and removes objects in the six private buckets whose
Storage policies scope the first path segment to the user's ID. Listing or
removal failures return HTTP 503 before Auth deletion. The focused Node
regression tests cover bucket coverage, nested folders, pagination, batching,
and failure ordering.

The local source tests do not exercise live Storage behavior. Add/run
integration tests for list/removal failures and successful cleanup with
synthetic staging objects. Also assess the lifetime of already-issued signed
URLs; do not delete shared objects that are outside the user's ID folder.

**Exit evidence:** injected cleanup failures never reach Auth deletion; after
successful deletion, no objects remain in any covered user-ID folder, and
signed URL behavior is documented.

## Priority 1 — Audit credentials and runtime configuration

- Scan the full Git history and built Flutter web/mobile outputs for service-role credentials and provider secrets. Report matching paths/patterns only; never paste secret values into reports.
- Verify server secrets are configured only in the Supabase/Laravel/worker secret stores, and that logs redact tokens and request content.
- Verify the deployed worker and scheduled cleanup jobs are active and restricted to supported `background_jobs` dispatch types.
- Confirm function JWT verification, Auth MFA policy, Storage bucket privacy, and migration state in staging and production read-only.

**Exit evidence:** redacted scan report, deployed configuration evidence, and operational health status. Any production configuration change requires separate explicit approval.

## Priority 2 — Verify the asynchronous scan queue end to end

An authenticated async queue is now implemented in repository code. A new
migration adds owner-scoped job metadata, idempotent enqueue and quota
reservation, a service-only worker lifecycle, cancellation, retry
reconciliation, expiry handling, and raw-payload cleanup. The worker dispatches
`full_scan` jobs to the internal `scam-intelligence` processing path. Local
pgTAP tests cover enqueue, duplicate/conflict handling, concurrency limits,
owner status, cancellation, successful result recording, retry, and expiration.

Still verify the following in a disposable staging project before relying on
the feature:

- Exercise a real `cyvora-api` enqueue through worker claim, Edge Function
  execution, result recording, and completion.
- Verify client owner isolation for status/cancel and that direct writes to
  `scan_jobs` remain denied.
- Exercise timeout/retry behavior, worker lease expiry, and 24-hour raw-payload
  cleanup operationally.
- Confirm deployed service-role secrets and worker/Edge Function health.

Do not treat local database lifecycle tests as evidence of a deployed queue or
hosted API authorization.

## Release gate

Classify as **PASS** only when all required staging acceptance scenarios are executed and pass, production configuration is confirmed read-only, and no critical/high findings remain. Until then, retain **NOT VERIFIED** and do not claim that production authorization or Storage security has passed.
