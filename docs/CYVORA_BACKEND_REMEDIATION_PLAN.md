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

Check `family-invitations` role, expiry, one-time consumption, and quota behavior; check `scam-intelligence` moderator/admin actions and analysis limits; verify `cyvora-api` user-scoped reads and that legacy scan actions fail closed.

**Exit evidence:** request/response evidence from staging, including status codes, no privileged response data on denial, and recorded rate-limit outcomes.

## Priority 0 — Verify Storage and signed URLs

Using synthetic objects and separate users, test upload, overwrite, list, download, delete, cross-user object access, and signed URL access. Verify avatar URLs fail after the configured 3,600-second lifetime and assess how already-issued signed URLs behave after consent or account changes.

**Exit evidence:** actual Storage API results for each identity, bucket, object, operation, and URL-expiry case. Do not treat local bucket definitions as runtime evidence.

## Priority 1 — Close test automation gaps

1. Add Laravel PHPUnit to CI.
2. Add a disposable local Supabase job that replays migrations and runs all pgTAP suites.
3. Keep test credentials synthetic and scoped to CI; do not inject production service-role keys.
4. Preserve current Flutter analyze/tests/build and Supabase Node tests.

**Exit evidence:** successful CI run showing migration replay, pgTAP assertion totals, Laravel test totals, and existing mobile/backend suites.

## Priority 1 — Verify account deletion cleanup

Finding DSA-004 was fixed in the current worktree: avatar listing/removal failures now return HTTP 503 before Auth deletion, and cleanup is paginated and batched. Keep the operation idempotent and avoid logging tokens or file contents.

The focused Node regression test checks the source-level failure paths. Add/run an integration test for Storage list failure, Storage removal failure, Auth deletion failure, and successful deletion. Then run a staging test with synthetic avatars and confirm both object cleanup and the response status.

**Exit evidence:** injected cleanup failures never reach Auth deletion; staging verifies no owned avatar objects remain after successful completion and tests the lifetime of already-issued signed URLs.

## Priority 1 — Audit credentials and runtime configuration

- Scan the full Git history and built Flutter web/mobile outputs for service-role credentials and provider secrets. Report matching paths/patterns only; never paste secret values into reports.
- Verify server secrets are configured only in the Supabase/Laravel/worker secret stores, and that logs redact tokens and request content.
- Verify the deployed worker and scheduled cleanup jobs are active and restricted to supported `background_jobs` dispatch types.
- Confirm function JWT verification, Auth MFA policy, Storage bucket privacy, and migration state in staging and production read-only.

**Exit evidence:** redacted scan report, deployed configuration evidence, and operational health status. Any production configuration change requires separate explicit approval.

## Priority 2 — Decide scan queue product behavior

The current analysis path is synchronous through `scam-intelligence`; `scan_jobs` is not processed by the background worker and the legacy actions return 503. Keep the fail-closed behavior unless an asynchronous workflow is explicitly required. If required, design and implement a complete authorized enqueue/claim/retry/cancel lifecycle with dedicated tests; do not restore broad client writes to `scan_jobs`.

**Exit evidence:** product decision and, if implemented, positive/negative lifecycle tests plus a worker integration test.

## Release gate

Classify as **PASS** only when all required staging acceptance scenarios are executed and pass, production configuration is confirmed read-only, and no critical/high findings remain. Until then, retain **NOT VERIFIED** and do not claim that production authorization or Storage security has passed.
