# Cyvora Backend Test Results

## Result summary

This report records verification of `main` at
`6488c280e460706c2be191944427d8879da7b987` and the current local working tree.
Node, worker, Laravel, and Deno checks were rerun locally; the database checks
below were previously run on the same baseline but could not be repeated in
this environment because Docker is unavailable. Production security
acceptance is still **NOT VERIFIED** because hosted authorization, Storage,
and Edge Function runtime tests were not run.

| Test area | Executed result | Scope and limitation |
|---|---|---|
| Supabase migrations | All 39 migrations replayed successfully on a fresh isolated local project using `npx.cmd --yes supabase@3.1.0 db reset`. | No hosted database was accessed. |
| pgTAP | 172 assertions passed, 0 failed, across six SQL files. | Includes 48 async scan-job lifecycle assertions. Local database evidence only, not live API or hosted authorization evidence. |
| Supabase Node tests | 129 passed, 0 failed, 0 skipped. | Command: `node --experimental-strip-types --test supabase/tests/*.test.mjs`. Includes unit/source assertions and mocked behavior, not deployed service requests. |
| Worker syntax | `node --check supabase/worker/background-worker.mjs` passed. | Does not exercise Edge Function dispatch or a running worker. |
| Edge Function type-check | Deno 2.9.6 `deno check` passed for `family-invitations`, `cyvora-api`, and `scam-intelligence`. | Static checking only; not a deployed or Deno runtime integration test. |
| Laravel tests | 30 tests passed; 135 assertions. | Command: `php artisan test`. PHPUnit uses local SQLite and faked Supabase HTTP responses; not a hosted admin integration test. |
| Backend CI coverage | Latest successful run passed the three jobs then present: Node/worker, Laravel, and local Supabase database. A Deno type-check job has since been added locally and has not run in CI. | [Run 47030811212](https://github.com/XueShadow/Cyvora/actions/runs/47030811212), commit `6488c28`. Current local changes are not covered by that run. |
| Flutter tests / analysis | Not run; the Flutter client was removed from this repository. | Historical Flutter results are not current verification. |
| Public-table RLS invariant | 110/110 public tables had RLS enabled in the isolated local catalog after the 39-migration replay. | Does not prove hosted RLS deployment or effective HTTP grants. |
| Git secret audit | Pattern scan of tracked text history plus targeted inspection of the historical Supabase pooler URL found no confirmed credential. | Project-reference and pooler-host metadata were committed; no password component was present in the recorded pooler URL. Scan is heuristic, and no history rewrite or rotation was performed. |
| Diff hygiene | `git diff --check` passed. | Local patch hygiene only. |

## Not executed

- No JWT/API integration test against a deployed Supabase project.
- No invalid, expired, absent, or cross-user JWT request against a deployed Edge Function.
- No authenticated live REST/RPC positive and negative authorization matrix for owner, guardian, adult member, child member, and unrelated family user.
- No deployed invitation expiry/reuse/role-escalation test.
- No deployed consent-revocation propagation test.
- No Storage upload, list, download, cross-user access, signed-URL reuse, or one-hour expiry request.
- No live Edge Function rate-limit test, external-provider call, or deployed worker/cron health check.
- No local end-to-end `cyvora-api` enqueue → worker → `scam-intelligence` execution test; the Edge Function/worker dispatch path is covered by source-contract checks and database lifecycle tests only. Do not claim Full Scan is end-to-end verified.
- No runtime-injected Storage list/remove failure test or live account deletion test. A Node source-regression test verifies the function checks both errors, paginates cleanup, and returns before Auth deletion on failure.
- No Deno runtime invocation of the Edge Functions or live provider/API request.
- No production release artifact, hosted authorization matrix, hosted Storage check, or staging worker integration.

## Interpretation

The 172 pgTAP assertions and local catalog checks support the local migration/RLS and scan-job lifecycle design. The 129 Node tests support function input validation, source contracts, mocked behavior, Storage cleanup traversal, and analysis behavior. The 30 Laravel tests cover admin code paths. Deno type-checking establishes type correctness only. None independently verifies hosted policy deployment, role claims in production tokens, deployed worker health, or effective HTTP access.
