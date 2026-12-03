# Cyvora Backend Test Results

## Result summary

Repository and disposable-local checks passed as listed below. Production security acceptance is still **NOT VERIFIED** because deployment-dependent authorization, Storage, and Edge Function tests were not run.

| Test area | Executed result | Scope and limitation |
|---|---|---|
| Supabase migrations | All 38 migrations replayed successfully on a fresh isolated local project. | No hosted database was accessed. |
| pgTAP | 163 assertions passed, 0 failed, across six SQL files. | Includes 39 async scan-job lifecycle assertions. Local database evidence only, not live API or hosted authorization evidence. |
| Supabase Node tests | 127 passed, 0 failed, 0 skipped. | Command: `node --experimental-strip-types --test supabase/tests/*.test.mjs`. Includes unit/source assertions and mocked behavior, not deployed service requests. |
| Worker syntax | `node --check supabase/worker/background-worker.mjs` passed. | Does not exercise Edge Function dispatch or a running worker. |
| Laravel tests | 30 tests passed; 135 assertions. | Command: `php artisan test`. PHPUnit uses local SQLite and faked Supabase HTTP responses; not a hosted admin integration test. |
| Backend CI coverage | Latest `main` run passed all three jobs: Node/worker, Laravel, and local Supabase database. | [Run 47021479211](https://github.com/XueShadow/Cyvora/actions/runs/47021479211), commit `4b3f9e0`. It does not deploy to hosted Supabase. |
| Flutter tests / analysis | Not run; the Flutter client was removed from this repository. | Historical Flutter results are not current verification. |
| Public-table RLS invariant | 110/110 public tables had RLS enabled in the isolated local catalog. | Does not prove hosted RLS deployment or effective HTTP grants. |
| Diff hygiene | `git diff --check` passed. | Local patch hygiene only. |

## Not executed

- No JWT/API integration test against a deployed Supabase project.
- No invalid, expired, absent, or cross-user JWT request against a deployed Edge Function.
- No authenticated live REST/RPC positive and negative authorization matrix for owner, guardian, adult member, child member, and unrelated family user.
- No deployed invitation expiry/reuse/role-escalation test.
- No deployed consent-revocation propagation test.
- No Storage upload, list, download, cross-user access, signed-URL reuse, or one-hour expiry request.
- No live Edge Function rate-limit test, external-provider call, or deployed worker/cron health check.
- No local end-to-end `cyvora-api` enqueue → worker → `scam-intelligence` execution test; the Edge Function/worker dispatch path is covered by source-contract checks and database lifecycle tests only.
- No runtime-injected Storage list/remove failure test or live account deletion test. A Node source-regression test verifies the function checks both errors, paginates cleanup, and returns before Auth deletion on failure.
- Deno was unavailable in the active shell; the changed Edge Function was not type-checked with `deno check`.
- No production release artifact or historical Git secret scan.

## Interpretation

The 163 pgTAP assertions and local catalog checks support the local migration/RLS and scan-job lifecycle design. The 127 Node tests support function input validation, source contracts, mocked behavior, Storage cleanup traversal, and analysis behavior. The 30 Laravel tests cover admin code paths. None independently verifies hosted policy deployment, role claims in production tokens, deployed worker health, or effective HTTP access.
