# Cyvora production readiness

## Current assessment — 2026-12-03

**Branch/commit inspected:** `main` / `6488c280e460706c2be191944427d8879da7b987`
**Worktree:** current CI and documentation updates are local and uncommitted
**Verdict:** **NOT PRODUCTION READY**
**Production changes:** None

Cyvora is backend-only in this repository: Supabase Auth, PostgreSQL,
PostgREST, RLS, Storage, three Edge Functions, and a Node background worker;
Laravel is a separate Super Admin panel. The Flutter end-user client was
removed on 2026-12-03. Do not treat historical Flutter reports as current
architecture or restore Flutter code as part of this audit.

### Current evidence and verification level

| Area | Result | Verification |
|---|---|---|
| Repository baseline | `main` at `6488c280e460706c2be191944427d8879da7b987`; the current CI and documentation diff is uncommitted. | SOURCE VERIFIED |
| Supabase Node tests | 129 passed, 0 failed, 0 skipped: `node --experimental-strip-types --test supabase/tests/*.test.mjs`. | LOCALLY TESTED |
| Database | Clean isolated replay of 39 migrations; 172 pgTAP assertions passed across six SQL files. | LOCALLY TESTED |
| Public-table RLS | 110/110 public tables had RLS enabled in the isolated local catalog. | LOCALLY TESTED |
| Worker | `node --check supabase/worker/background-worker.mjs` passed. | LOCALLY TESTED |
| Edge Functions | Deno 2.9.6 `deno check` passed for all three entrypoints. This is static type-checking, not runtime invocation. | LOCALLY TESTED |
| Laravel | 30 tests passed with 135 assertions via `php artisan test`. | LOCALLY TESTED |
| CI | The three jobs at `6488c28` passed: [run 47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212). A Deno type-check job has since been added locally and is not CI-verified. | CI VERIFIED (baseline only) |
| Staging and production | No hosted authorization, Storage, Edge Function, worker, provider, or configuration checks were run. | NOT VERIFIED |

### Current backend assessment

- **Architecture — SOURCE VERIFIED:** Supabase-backed APIs and persistence
  remain independently consumable by a future external client. The repository
  has no end-user UI.
- **Database/RLS — LOCALLY TESTED:** The 39-migration replay and pgTAP suite
  pass; the local catalog confirms 110/110 public tables have RLS enabled.
  Effective hosted grants and hosted migration state remain unverified.
- **SECURITY DEFINER — SOURCE VERIFIED / LOCALLY TESTED:** The existing local
  inventory identified 11 private-schema and 29 public-schema SECURITY
  DEFINER functions. Privileged async-scan RPCs are service-role-only and use
  an empty `search_path`; local pgTAP verifies selected grants and access
  boundaries. This does not substitute for hosted effective-grant checks.
- **Full Scan — SOURCE VERIFIED / LOCALLY TESTED, NOT END-TO-END VERIFIED:**
  JWT-authenticated enqueue binds the user ID from the verified session.
  Database RPCs enforce input validation, idempotency/fingerprint conflicts,
  quota and three-active-job limits, and atomic queue creation. The worker
  claims a lease, marks the scan running, and calls the internal
  `scam-intelligence` processor. That processor accepts the service-role
  worker request only for a running job, derives the user from the stored job,
  and persists the result atomically/idempotently. Owner-scoped status reads
  and pending cancellation are database-tested; running cancellation is
  rejected. New local tests cover lease expiry/reclaim, attempt accounting,
  and refusing queue completion until a scan result is complete. There is no
  isolated runtime integration test exercising worker → Edge Function → result
  persistence, so Full Scan is **not** claimed end-to-end verified.
- **Worker — SOURCE VERIFIED / LOCALLY TESTED:** RPC and FCM calls have
  15-second timeouts; full-scan processing has a 120-second timeout. Failure
  logs use safe codes rather than raw response bodies. Completion checks the
  worker lease and, for full scans, requires a persisted completed scan.
  Process-crash and network-failure behavior is database/source-tested, not
  exercised through a running integration environment.
- **AI providers — SOURCE VERIFIED / LOCALLY TESTED:** Providers require an
  explicit allowlisted order, API key, and model; at most primary plus one
  configured fallback are used. Missing/invalid global, per-user, or provider
  request limits now fail closed; the prior implicit 50-request defaults were
  removed. These controls count requests, not money. Provider-side spending
  caps, real credentials, model availability, and provider terms remain
  unverified and must be configured separately before production enablement.
- **Credentials — LOCALLY TESTED (pattern-based audit):** A targeted scan of
  reachable tracked text blobs and historical environment/configuration
  records found the Supabase project reference and pooler host URL in Git
  history, but no password component in the recorded pooler URL and no
  confirmed private key, service-role token, or provider credential. Values
  were suppressed. This heuristic scan is not a guarantee against every
  secret format. No history rewrite or credential rotation was performed.
- **Laravel — SOURCE VERIFIED / LOCALLY TESTED:** Admin sessions are
  revalidated against Supabase Auth and the server-side admin directory;
  role/permission checks use server-assigned metadata/directory state;
  MFA/AAL2 and recent reauthentication gate sensitive actions; session payloads
  are encrypted and regenerated. The service-role key is used only server-side.
  The local Laravel suite passes, but hosted IDOR, CSRF, session-cookie, and
  role-provisioning behavior has not been tested against a deployed project.
- **Deno — LOCALLY TESTED:** All three Edge Function entrypoints pass Deno
  2.9.6 type-checking. A matching CI job has been added but has not run yet.
  Gateway JWT configuration, live JWT claims, runtime CORS and deployed
  function behavior remain unverified.

Production readiness remains unverified. No hosted database, deployed Edge
Function, live Storage authorization, provider credential, or worker-to-Edge
runtime path was tested. See the authoritative
[backend security audit](CYVORA_BACKEND_SECURITY_AUDIT.md),
[test evidence](CYVORA_BACKEND_TEST_RESULTS.md), and
[deployment status](DEPLOYMENT_STATUS.md).

## Historical assessment — 2026-11-23 (superseded)

**Assessment date:** 2026-11-23
**Branch/commit inspected:** `integration/production-hardening` / merge in progress
**Verdict:** **NOT PRODUCTION READY**
**Production changes:** None

### Historical summary

The historical Flutter + Supabase architecture was intact at that time, and
Laravel was the intended Super Admin application. The integration branch retained mandatory MFA
enrollment for privileged roles and AAL2 checks across Laravel, Edge
Functions, and RLS. Full Flutter and Supabase Node suites, release-policy
tests, and the Android debug build pass. PostgreSQL integration tests have not
been run after the branch merge.

These results do not establish production readiness. Supabase migrations and
RLS have not been run against an isolated database, deployed Edge Function
revisions and Auth settings have not been checked, and live provider behavior
has not been verified. Previous local Android artifact checks found an
APK/AAB signing identity mismatch against the release validator; the
authorized production signing identity must be confirmed by the owner.
iOS/device testing is unavailable on this Windows host.

### Historical status by area

| Area | Status | Evidence / remaining work |
|---|---|---|
| Flutter client and Auth | IMPLEMENTED; LOCALLY VERIFIED | Flutter analysis and 70 tests pass. Physical-device and iOS verification remain. |
| Laravel Super Admin | IMPLEMENTED; BASELINE LOCALLY VERIFIED | Separate Auth, four server-assigned roles, route permissions, mandatory MFA, reauthentication, privacy-limited views, audit/deletion workflows. The previously recorded Laravel test run has not been repeated after the merge. |
| Supabase role/MFA boundary | SOURCE IMPLEMENTED; NOT DATABASE-VERIFIED | Privileged enrollment and AAL2 checks remain in the Edge helper and RLS migration. SQL/RLS and hosted Auth behavior are not tested in this integration. |
| Database/RLS/migrations | NOT VERIFIED | Forward migration `202611170007` corrects initial reservations. PostgreSQL/pgTAP could not run because Docker's daemon is unavailable. |
| Edge Functions | SOURCE TESTED; DEPLOYMENT UNKNOWN | 102 Node tests pass, including MFA and idempotency regressions. Deno runtime, hosted function revisions, and live Auth/MFA claims were not verified. |
| AI and URL providers | PARTIALLY IMPLEMENTED; LIVE STATE UNKNOWN | Consent gates, server-side secrets, minimization, budgets, fallback, and failure handling exist in source. No provider keys, live connectivity, billing limits, or provider retention were checked. |
| Family Protection | IMPLEMENTED IN SOURCE; RLS NOT VERIFIED | Invitation lifecycle, family ownership boundaries, admin metadata views, and audit handling exist. Cross-account behavior needs staging database tests. |
| Scam intelligence | IMPLEMENTED IN SOURCE; RELEASE GATES NOT LIVE-VERIFIED | Existing reviewer separation and dataset release checks remain in the Edge Function/database path. Hosted policy/function state is unknown. |
| Android notification monitoring | IMPLEMENTED; DEVICE TESTING REQUIRED | Consent-gated encrypted local queue, event-scoped scan idempotency, and retention are in source. Permission revocation, key recovery, process death, reboot, and OEM behavior need device tests; the idempotency SQL/pgTAP test has not run. |
| Android release/signing | BLOCKED | 15 release-policy tests and the Android debug build pass. Prior local APK/AAB checks found a signer mismatch against the expected production identity. Protected CI signing secrets and GitHub environments were not accessed. |
| iOS | BLOCKED | Xcode/signing/provisioning are unavailable on Windows; no iOS device test was run. Existing `com.example` identifiers require owner confirmation before release. |
| Production configuration and operations | NOT VERIFIED | No live credentials or infrastructure settings were inspected or changed. |

The security branch's test documents contain earlier reports for Flutter,
Node, release policy, and disposable-database suites. They were not
independently reproduced in this integration pass; see
[current test results](CYVORA_TEST_RESULTS.md).

### Historical release blockers

1. **Validate in isolated Supabase staging.** Apply only migrations missing
   from the staging ledger, in timestamp order. Ensure `pg_cron` is available
   for notification-idempotency retention. Run the pgTAP security and
   notification-idempotency suites; verify RLS role isolation, admin MFA,
   audit immutability, family boundaries, invitation lifecycle, scan replay,
   and RPC grants.
2. **Verify hosted Auth and functions.** Confirm the Auth factor configuration,
   AAL2 claims, recovery redirects, function revisions, role checks, moderator
   separation, and dataset release behavior.
3. **Resolve Android signing ownership.** The owner must confirm the authorized
   certificate and supply matching protected signing configuration. Do not
   change the validator's expected identity to make artifacts pass.
4. **Complete supported-device testing.** Exercise notification consent,
   expiry/deletion, background execution, and permission revocation on Android;
   build/sign/test iOS on macOS/Xcode.
5. **Verify provider controls.** Confirm real model availability, spend caps,
   rate limits, privacy/retention terms, and failure behavior in staging.
   Request quotas are not a monetary cap.
6. **Use an MFA recovery runbook.** Keep recovery out-of-band and require
   re-enrollment; never create a temporary AAL1 administrator session.

## Safe deployment sequence

Follow the [Super Admin deployment guide](CYVORA_SUPER_ADMIN_DEPLOYMENT.md):
stage migrations and functions in an isolated project, test the exact role and
MFA boundaries, deploy Laravel with server-only secrets/HTTPS/secure sessions,
provision an existing verified Auth account through the trusted command, and
verify first-login factor enrollment before enabling production access.

The deployment guide is a procedure, not a record of a completed deployment.
No production database, account, provider, signing identity, or GitHub setting
was changed during this audit.

## Related documentation

- [Full security audit](CYVORA_FULL_SECURITY_AUDIT.md)
- [Complete security audit](CYVORA_COMPLETE_SECURITY_AUDIT.md)
- [Full code audit](CYVORA_FULL_CODE_AUDIT.md)
- [Security audit](CYVORA_SECURITY_AUDIT.md)
- [Architecture map](CYVORA_ARCHITECTURE.md)
- [Super Admin guide](CYVORA_SUPER_ADMIN_GUIDE.md)
- [Supabase integration](CYVORA_SUPABASE_INTEGRATION.md)
- [Test results](CYVORA_TEST_RESULTS.md)
- [Deployment guide](CYVORA_SUPER_ADMIN_DEPLOYMENT.md)
## 2026-11-23 integration snapshot

**Verdict:** **NOT READY — controlled staging and human approval remain
required.**

The current integration commit passes local source checks, but it does not meet
the definition of a production-ready or production-candidate release.

### Verified locally

| Check | Result |
|---|---|
| Flutter analysis | PASS |
| Flutter tests | PASS — 70 |
| Supabase Node tests | PASS — 102 |
| Laravel Composer validation | PASS |
| Laravel PHPUnit | PASS — 28 tests, 125 assertions |
| Android release policy tests | PASS — 16 |
| Android release APK build | PASS |
| Android release AAB build | PASS |

### Failed

- The Android release artifact validator rejects the locally built APK because
  its signer differs from the fixed production certificate. This must be
  resolved by the owner; the certificate fingerprint must not be weakened or
  changed without authorization.

### Blocked

- Disposable PostgreSQL migration and pgTAP execution.
- Hosted Supabase staging deployment and RLS verification.
- Live Edge Function/provider behavior.
- GitHub branch and Environment protection verification.
- Android physical-device/OEM validation.
- iOS build and device validation.
- Human approval of merge and publication.
