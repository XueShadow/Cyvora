# Cyvora Backend Security Audit

## Executive result

**Outcome: NOT PRODUCTION VERIFIED.** Read-only reviews found no new confirmed
exploitable vulnerability in the reviewed baseline or current uncommitted code
changes. This is not a production security pass: no hosted database, deployed
Edge Function, live authenticated REST/RPC request, hosted Storage
authorization test, or worker-to-Edge runtime integration was performed.

## Scope and safety

- Baseline inspected: `main` at `6488c280e460706c2be191944427d8879da7b987`; current CI and documentation updates are uncommitted.
- Current scope: Supabase migrations, three Edge Functions, Node background worker, Laravel Super Admin, tests, documentation, and CI configuration. The Flutter end-user client was removed on 2026-12-03; old Flutter audit notes are historical and superseded.
- Catalog and migration evidence came from an isolated local Supabase project, not a hosted project.
- No production resources, policies, or data were accessed or changed.
- The latest successful CI run is [47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212) for commit `6488c28`; it passed the three jobs present at that commit. The Deno CI job added in the current worktree has not run in CI.
- No production credentials or hosted resources were used.
- This report does not include credentials or local test keys.

## Security findings

No new confirmed access-control exploit was identified by the read-only
reviews. DSA-004's cleanup-failure handling and DSA-005's all-bucket cleanup
are remediated in the repository; focused Node source-regression tests pass,
but object cleanup was not reproduced against live Storage. The asynchronous
scan queue is database-tested; worker-to-Edge runtime behavior has not been
exercised. A focused security review of the uncommitted worker, Edge Function,
and AI-budget changes found no confirmed vulnerability. Acceptance remains
NOT PRODUCTION VERIFIED.

The following medium-severity finding is historical and remediated; live
Storage behavior remains unverified:

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | [`scam-intelligence/index.ts`](/C:/Users/dakee/Desktop/Cyvora/supabase/functions/scam-intelligence/index.ts), [`storage-cleanup.ts`](/C:/Users/dakee/Desktop/Cyvora/supabase/functions/_shared/storage-cleanup.ts) | 1488-1495; 1-79 | Self-service account deletion previously removed only `profile-avatars`; it now recursively cleans the six buckets whose Storage policies scope objects to the caller's user-ID folder, and blocks Auth deletion on cleanup errors. | 8/10 |

The avatar-list/removal failure finding (DSA-004) was also remediated in the
current worktree and is described below as historical.

## Current re-audit evidence

| Area | Finding | Verification level |
|---|---|---|
| Current architecture | Supabase Auth/PostgreSQL/PostgREST/RLS/Storage, three Edge Functions, a Node worker, and a separate Laravel admin panel; no end-user Flutter app. | SOURCE VERIFIED |
| Database | 39 migrations replay cleanly; 172 pgTAP assertions pass; 110/110 public tables have RLS enabled locally. | LOCALLY TESTED |
| `SECURITY DEFINER` functions | Existing local inventory reports 11 private-schema and 29 public-schema functions. Privileged async-scan RPCs are service-role-only and use an empty `search_path`; local tests check selected grants and policies. | SOURCE VERIFIED / LOCALLY TESTED |
| Full Scan | Authenticated enqueue, database idempotency/fingerprint, quota and active-job enforcement, lease claim, worker dispatch, processor authorization, idempotent result persistence, and owner-only status are present. Lease expiry, retry accounting, pending cancellation, and prevention of premature completion are covered by pgTAP. | SOURCE VERIFIED / LOCALLY TESTED; NOT END-TO-END VERIFIED |
| Worker | Worker ID and lease ownership are checked by RPCs. RPC/FCM calls have 15-second timeouts and processing has a 120-second timeout. Logs avoid raw response bodies; completion requires a completed scan record. | SOURCE VERIFIED / LOCALLY TESTED |
| AI providers | Provider order is allowlisted; provider/model/key must be explicit; fallback is bounded to one configured provider. Missing or invalid global, per-user, or provider request limits fail closed. These limits are counts, not spending caps. | SOURCE VERIFIED / LOCALLY TESTED |
| Credentials/history | Tracked text/history patterns and the historical pooler URL were inspected without printing values. The project reference and pooler host were committed; the recorded URL had no password component. No actual credential was confirmed. | LOCALLY TESTED (heuristic scan) |
| Laravel admin | Admin identity is revalidated against Supabase Auth and the server-side directory; permissions are role-backed; MFA/AAL2 and recent reauthentication gate sensitive actions; session payloads are encrypted. | SOURCE VERIFIED / LOCALLY TESTED |
| Edge Functions | Deno 2.9.6 type-check passed for all three entrypoints. This does not execute JWT/MFA/CORS/database/provider runtime paths. | LOCALLY TESTED |
| CI | Three jobs passed for baseline `6488c28`; a Deno type-check job has been added locally but is not yet CI-verified. | CI VERIFIED (baseline only) |
| Hosted environments | Hosted authorization, Storage, migration state, function settings, secrets, worker health, and provider limits were not inspected. | NOT VERIFIED |

### Full Scan lifecycle boundary

The current path is `cyvora-api` authenticated request → user-scoped
validation and service-role enqueue RPC → `scan_jobs` plus `background_jobs`
→ worker claim/lease → `mark_full_scan_job_running` → internal
`scam-intelligence` processing → worker-authorized job lookup → analysis →
atomic `record_full_scan_job_result` → owner-scoped status RPC. Idempotency
keys bind user and request fingerprint; quota and active-job checks run inside
the enqueue transaction. Result recording returns the existing scan ID after
completion, preventing duplicate records. The database refuses to complete a
full-scan queue row until its scan row is `COMPLETED`.

SQL tests simulate duplicate submission, mismatched idempotency reuse, owner
isolation, pending cancellation, retries, expired leases, attempt accounting,
result replay, and terminal expiry. They do not execute the worker→Edge path.
Actual process crashes, HTTP 401/403/429/500/timeouts, and network conditions
have not been integration-tested; do not claim end-to-end verification or that
all failure scenarios have been runtime exercised.

### AI configuration and budget

`parseDailyRequestLimit` accepts only an explicit positive integer up to
100,000. The former implicit default of 50 was inconsistent with the blank
required fields in `.env.example` and is removed; missing/invalid values block
AI calls. Primary/fallback provider selection remains explicit, keys do not
activate providers alone, and model IDs have no code defaults. There is no
application-level monetary spend cap. Production AI must remain disabled until
provider-side spending limits, model access, and privacy terms are separately
verified.

### Credential exposure assessment

A pattern-based scan of reachable tracked text blobs and targeted historical
inspection of `supabase/.temp/pooler-url` and related documentation found a
Supabase project reference and pooler host URL in Git history. The recorded
pooler URL contained no password component. No actual password, service-role
JWT, provider token, private key, or other credential was confirmed in the
scanned text. No raw values were emitted. This heuristic scan cannot guarantee
that every possible secret format was detected. No history rewrite or
credential rotation was performed.

### Laravel and Edge Function checks

The Laravel suite passes 30 tests/135 assertions. Source checks show admin
identity is derived from the verified Supabase user and compared with the
server-side admin directory; roles are not accepted from form input. Session
payloads are encrypted, sessions are regenerated during authentication/MFA,
and Supabase service-role access remains server-side. Tests use local SQLite
and fake HTTP responses; hosted CSRF/session-cookie behavior and real
cross-user requests remain unverified.

`deno check` passed locally for `family-invitations`, `cyvora-api`, and
`scam-intelligence` using Deno 2.9.6. The same check is now configured in CI,
but is pending a run on the updated workflow. Type-checking is not a substitute
for testing deployed gateway JWT verification, MFA claims, CORS, or provider
and database error paths.

### DSA-004 — Avatar cleanup failures do not block account deletion

- **Reproduction (static trace of the original code; not executed against Storage):** With a valid synthetic user's JWT, make `storage.from("profile-avatars").list(user.id)` fail, then submit `action: "delete_account"` with the required confirmation. The original code skipped cleanup and continued to `auth.admin.deleteUser`. A second variant made `.remove(avatarPaths)` fail; its returned error was ignored.
- **Expected:** Account deletion must not be reported complete while owned avatar cleanup is known to have failed. Failures should be surfaced or placed on a durable, retryable cleanup path.
- **Actual before fix:** The list error skipped cleanup; the remove result was not checked. Auth deletion proceeded and could produce a success response regardless.
- **Remediation:** The current worktree checks listing and removal results, paginates and batches object cleanup, and returns HTTP 503 before Auth deletion if cleanup fails. A focused Node source-regression test passes. Confidence in the source-level defect was 8/10; the impact of a Storage failure and signed-URL lifetime still require staging verification.

## Previously identified issues and remediation

| Finding | Original assessment | Remediation | Current status |
|---|---|---|---|
| DSA-001: MFA restriction coverage was a fixed historical table list | Potential high-severity authorization gap; static evidence | The forward hardening migration applies restrictive MFA protection to authenticated-accessible tables and extends the DDL helper for future public tables. | Fixed and covered by local catalog/pgTAP checks; hosted behavior not verified. |
| DSA-002: `family_checkins` had a broad participant policy with no application consumer found | Medium-severity potential cross-family/row-integrity gap | Direct API table access was removed; the table is not exposed to ordinary API roles. | Fixed in the local migration set; hosted grants not verified. |
| DSA-003: legacy `scan_jobs` API actions had no complete worker lifecycle | Medium functional/data-integrity mismatch | Added a service-only async lifecycle for authenticated `create_scan`, owner-scoped status/cancel RPCs, worker dispatch/retry reconciliation, and transient-payload cleanup. No direct client write grant was added. | Implemented; 48 focused pgTAP assertions pass. Worker-to-Edge runtime and hosted behavior remain unverified. |
| DSA-004: avatar cleanup errors did not block account deletion | Medium privacy/data-retention risk; static evidence | Checks list/remove results, paginates and batches cleanup, and returns 503 before deleting the Auth user on cleanup failure. | Fixed in the current worktree; local Node source regression passed; deployed Storage behavior remains unverified. |
| DSA-005: self-service deletion did not clean all user-owned Storage buckets | Medium privacy/data-retention risk; static evidence | Recursively lists and removes user-ID-scoped objects in all six private buckets; any list/removal error returns 503 before Auth deletion. | Fixed in the current worktree; focused Node behavior and endpoint-contract tests pass; live Storage behavior remains unverified. |

DSA-001 through DSA-005 are local remediations, not proof that the corresponding
production migration/configuration has been applied.

## Verified local controls

The latest recorded disposable-local catalog after migration replay showed:

- 110/110 public tables had RLS enabled.
- 38 tables had no policies and no grants to `anon` or `authenticated`.
- 42 public tables were service-only.
- The catalog listed 11 private-schema and 29 public-schema `SECURITY DEFINER` functions. Sensitive helper functions were moved to `private`; `anon` could not execute the tested helpers.
- The event-trigger helper was in the private schema, owned by the database owner, and not executable by API roles.
- Six Storage buckets were private, with eight Storage policies.
- No direct `anon` table grants were found in that local catalog.

These are local catalog facts only. RLS does not constrain `service_role`; service-role protection therefore depends on server-side key handling and the code paths that use it.

## Authorization and privacy observations

- `cyvora-api` validates the bearer session and uses a user-scoped client for ordinary operations, leaving row enforcement to RLS.
- `family-invitations` and `scam-intelligence` validate the caller and MFA state before privileged server-side operations. Invitation role and ownership checks are also enforced in database RPCs.
- Family invitation tokens are generated randomly, stored as hashes, expire after seven days, and are one-time consumed. The raw invitation code is returned to the inviter because email delivery is disabled; it is a bearer credential until consumed or expired.
- Family report and parental-control visibility/writes check current family membership and active consent. `withdraw_family_consent` is caller-scoped, requires MFA eligibility, marks consent withdrawn, and disables parental controls tied to a withdrawn parental-policy consent.
- Laravel admin actions are protected by authenticated admin sessions, server-assigned roles, permissions, and recent reauthentication for sensitive mutations. Admin role assignment is restricted to the `admins.manage` permission, held by `super_admin`.
- The former Flutter client requested one-hour avatar URLs. The client is no longer present; local tests do not establish hosted bucket policy behavior, signed URL expiration enforcement, or revocation effects for already-issued links.
- Self-service account deletion cleans the user's folder recursively in the six private buckets. Storage list/removal failures block Auth deletion; live behavior and already-issued signed URL lifetimes still require staging verification.
- Supabase Auth, PostgREST, Storage, and Edge Function routes remain direct external surfaces; the absence of an end-user UI is not an authorization boundary.

## Verification limitations and release blockers

The following were not executed against a deployed or dedicated staging environment:

1. Cross-user and cross-family authenticated HTTP requests using isolated real Auth identities.
2. Owner, guardian, adult-member, and child-member authorization through the deployed REST API and Edge Functions.
3. Invite acceptance, expiry, reuse, and privilege-escalation attempts over deployed endpoints.
4. Immediate consent-revocation effects through deployed API requests.
5. Storage upload, download, list, signed-URL access, and expired-URL behavior.
6. Invalid, expired, and valid JWT tests against deployed functions; deployed rate-limit behavior; asynchronous scan enqueue through a deployed worker and `scam-intelligence`.
7. Verification of production `verify_jwt`, deployed migration state, service-role key storage, function logs, and worker/cron health.
8. A dedicated secret scanner across all possible formats and released artifacts.
9. Verification that deployed account deletion removes every relevant object and record.

The Supabase project reference and pooler host URL were previously committed
in Git history. The recorded URL had no password component, so this audit
found no credential requiring rotation. Consider whether a coordinated
history rewrite is warranted under the repository's exposure policy. This
review does not rewrite history or inspect live credentials.

Do not treat the application as security-accepted for production until the prioritized plan in [CYVORA_BACKEND_REMEDIATION_PLAN.md](./CYVORA_BACKEND_REMEDIATION_PLAN.md) is completed in an explicitly disposable staging environment.

## Related documents

- [Backend architecture](./CYVORA_BACKEND_ARCHITECTURE.md)
- [API endpoint inventory](./CYVORA_API_ENDPOINT_INVENTORY.md)
- [Backend test results](./CYVORA_BACKEND_TEST_RESULTS.md)
- [Production readiness](./CYVORA_PRODUCTION_READINESS.md)
- [Remediation plan](./CYVORA_BACKEND_REMEDIATION_PLAN.md)
