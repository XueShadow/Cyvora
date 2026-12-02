# Cyvora Backend Test Results

## Result summary

Repository and disposable-local checks passed as listed below. Production security acceptance is still **NOT VERIFIED** because deployment-dependent authorization, Storage, and Edge Function tests were not run.

| Test area | Executed result | Scope and limitation |
|---|---|---|
| Supabase migrations | 35 migrations replayed successfully in the disposable local project (recorded in the preceding audit run). | No hosted database was accessed. |
| pgTAP | 75 assertions passed in the preceding disposable-local run: 52 security-boundary, 9 architecture, and 14 notification-idempotency assertions. | The SQL is local-database evidence, not live API or hosted authorization evidence. A repeat was attempted during this continuation but could not start because the `supabase` CLI was unavailable on the current PowerShell PATH. |
| Supabase Node tests | 119 passed, 0 failed, 0 skipped after DSA-004 remediation. | Command: `node --experimental-strip-types --test supabase/tests/*.test.mjs`. Includes unit/source assertions and mocked behavior, not deployed service requests. |
| Flutter tests | 91 passed. | Command: `flutter test --no-pub`. UI/repository tests do not prove backend RLS or hosted Storage behavior. |
| Flutter analysis | Passed; no issues reported. | Command: `flutter analyze --fatal-infos`. |
| Laravel tests | 28 tests passed; 125 assertions. | Command: `composer test`. PHPUnit uses the configured local SQLite in-memory environment and faked Supabase HTTP responses; this is not a hosted admin integration test. |
| Diff hygiene | `git diff --check` passed for tracked changes; all five reports were separately checked for trailing whitespace. | Local patch hygiene only. |

## Not executed

- No JWT/API integration test against a deployed Supabase project.
- No invalid, expired, absent, or cross-user JWT request against a deployed Edge Function.
- No authenticated live REST/RPC positive and negative authorization matrix for owner, guardian, adult member, child member, and unrelated family user.
- No deployed invitation expiry/reuse/role-escalation test.
- No deployed consent-revocation propagation test.
- No Storage upload, list, download, cross-user access, signed-URL reuse, or one-hour expiry request.
- No live Edge Function rate-limit test, external-provider call, or deployed worker/cron health check.
- No runtime-injected Storage list/remove failure test or live account deletion test. A Node source-regression test verifies the function checks both errors, paginates cleanup, and returns before Auth deletion on failure.
- Deno was unavailable in the active shell; the changed Edge Function was not type-checked with `deno check`.
- No production release artifact or historical Git secret scan.

## Interpretation

The 75 pgTAP assertions and local catalog checks support the local migration/RLS design. The 119 Node tests support function input validation, mocked authorization logic, worker lifecycle, and analysis behavior. The 91 Flutter tests and 28 Laravel tests cover client/admin code paths. None independently verifies hosted policy deployment, role claims in production tokens, or effective HTTP access.

The pgTAP command could not be repeated in this continuation because the CLI command was not available in the active shell. The earlier 75/75 local run is retained as prior evidence and is not represented as a fresh rerun.
