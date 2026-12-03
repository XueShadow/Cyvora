# Cyvora Backend Security Audit

## Executive result

**Outcome: NOT VERIFIED.** The current repository includes the recorded backend
hardening and async scan lifecycle. Local migration replay, pgTAP, Node, Laravel,
and CI checks pass. Production release security acceptance is not established:
no hosted database, deployed Edge Function, live authenticated REST/RPC request,
or live Storage authorization test was performed.

The read-only review completed on 2026-12-03 found no additional confirmed
security vulnerabilities in the reviewed backend. This is not equivalent to a
production security pass.

## Scope and safety

- Reviewed the Flutter client, Supabase migrations/functions/worker, Laravel admin application, tests, and CI configuration.
- Catalog and migration evidence came from the isolated local Supabase audit project, not a hosted project.
- No production resources, policies, or data were accessed or changed.
- The prior security fixes are committed to `main` at `4b3f9e0`.
- No production credentials or hosted resources were used. A full historical Git secret scan was not performed.
- This report does not include credentials or local test keys.

## Security findings

No new confirmed access-control exploit was identified by the read-only reviews. DSA-004's cleanup-failure handling and DSA-005's all-bucket cleanup are fixed in the current worktree; the focused Node source-regression tests pass, but object cleanup was not reproduced in live Storage. The async scan queue was added after the initial review; a focused review found no confirmed vulnerability and 39 local database lifecycle assertions pass, but worker-to-Edge-Function runtime behavior has not been exercised. The acceptance status remains NOT VERIFIED.

The following medium-severity finding was reported and fixed in the current
repository. Live Storage behavior remains unverified:

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | [`scam-intelligence/index.ts`](/C:/Users/dakee/Desktop/Cyvora/supabase/functions/scam-intelligence/index.ts), [`storage-cleanup.ts`](/C:/Users/dakee/Desktop/Cyvora/supabase/functions/_shared/storage-cleanup.ts) | 1488-1495; 1-79 | Self-service account deletion previously removed only `profile-avatars`; it now recursively cleans the six buckets whose Storage policies scope objects to the caller's user-ID folder, and blocks Auth deletion on cleanup errors. | 8/10 |

The avatar-list/removal failure finding (DSA-004) was also remediated in the
current worktree and is described below as historical.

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
| DSA-003: legacy `scan_jobs` API actions had no complete worker lifecycle | Medium functional/data-integrity mismatch | Added a service-only async lifecycle for authenticated `create_scan`, owner-scoped status/cancel RPCs, worker dispatch/retry reconciliation, and transient-payload cleanup. No direct client write grant was added. | Implemented; 39 focused pgTAP assertions pass. GitHub CI passes migration replay/pgTAP, but worker-to-Edge runtime and hosted behavior remain unverified. |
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
8. Secret scanning of all Git history and released artifacts.
9. Verification that deployed account deletion removes every relevant object and record.

The Supabase project reference and pooler URL were previously committed in Git
history. Consider whether a coordinated history rewrite is warranted and rotate
any credential that was embedded in the pooler URL. This review does not
rewrite history or inspect live credentials.

Do not treat the application as security-accepted for production until the prioritized plan in [CYVORA_BACKEND_REMEDIATION_PLAN.md](./CYVORA_BACKEND_REMEDIATION_PLAN.md) is completed in an explicitly disposable staging environment.

## Related documents

- [Backend architecture](./CYVORA_BACKEND_ARCHITECTURE.md)
- [API endpoint inventory](./CYVORA_API_ENDPOINT_INVENTORY.md)
- [Backend test results](./CYVORA_BACKEND_TEST_RESULTS.md)
- [Remediation plan](./CYVORA_BACKEND_REMEDIATION_PLAN.md)
