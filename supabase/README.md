# Supabase backend

Cyvora uses Supabase Auth, PostgreSQL, Row-Level Security, and Edge Functions.
Migrations and functions are kept in this directory; the Flutter client calls
the centralized `scam-intelligence` and `family-invitations` functions.
The current scan flow uses `scam-intelligence`; legacy `cyvora-api`
`create_scan` and `cancel_scan` actions return HTTP 503 until a matching
server-side `scan_jobs` worker lifecycle is available.

## Local setup and secrets

Docker Desktop 4.90.0, Engine 29.7.2, Compose 5.5.1, and Ubuntu WSL 2
integration were verified on 2026-11-17. The Supabase CLI is not global, but
`npx.cmd --yes supabase@3.1.0` works. The local stack is stopped: its project
volumes/network remain, but the CLI reports the database container missing.
No reset, volume deletion, or stack startup was performed because that project
may contain local data and host memory was low. Follow the
[isolated local setup](../docs/SUPABASE_LOCAL_SETUP.md); see the
[Docker environment audit](../docs/DOCKER_ENVIRONMENT_AUDIT.md).

Repository migrations and both pgTAP suites were previously executed via
direct `psql` against a disposable Supabase PostgreSQL 17.11.0.018 container;
27 assertions passed. This verifies those tested migrations, RLS, and
notification idempotency paths, but not the currently stopped stack,
CLI orchestration, Auth/Storage service integration, Edge Function runtime,
hosted staging, or production. The base database image needed test-only Auth
and Storage schema helpers. See the [test results](../docs/CYVORA_TEST_RESULTS.md).

[`supabase/.env.example`](.env.example) lists optional provider variable names
with empty values. It is a reference only: do not put real keys in this file,
Flutter, Git, chat, or test fixtures. Configure Edge Function secrets through
the Supabase Dashboard or an authenticated CLI session. Keep
`SUPABASE_SERVICE_ROLE_KEY` server-side; never include it in mobile builds.
The Flutter app uses only the existing project URL and publishable/anon key.

AI providers remain disabled unless explicitly selected with a provider order,
model ID, API key, and enabled flag. Configure at most one primary and one
fallback. Verify current model availability, account terms, and pricing before
enabling a provider. Ollama is intentionally excluded.
AI calls also fail closed unless positive global, per-user, and per-provider
daily request limits are configured (up to 100,000 per limit). These are
request-count limits, not currency/billing caps; configure provider-side spend
controls separately. The guardrail migration must be applied to an approved
staging environment before enabling budgeted AI.

See [provider and capability status](PROVIDER_STATUS.md) for what is mocked,
configured, or still unverified, and
[trusted intelligence](TRUSTED_INTELLIGENCE.md) for the reviewed-example
workflow.

## Tests

Run the backend's Node tests from the repository root:

```powershell
$testFiles = Get-ChildItem .\supabase\tests\*.test.mjs | ForEach-Object { $_.FullName }
node --experimental-strip-types --test $testFiles
```

These are local unit tests using synthetic examples, mocked providers, and
static migration-contract checks; they do not test live provider behavior or
verify concurrent requests against PostgreSQL. The SQL suites under
`supabase/tests/` use pgTAP and roll back their fixtures. For the standard
workflow, run them with `supabase test db` against a disposable local stack.
The latest local PostgreSQL run used direct `psql` as described above. Use
only a disposable local or isolated staging project with separate test
accounts. Never use production credentials for automated tests.

## Database and function deployment

Do not run `supabase db push` or deploy functions against production as part of
local development or CI. Review migration history and the target project
carefully, and validate changes in an isolated staging project first. A
production migration or secret change requires explicit authorization and an
independently reviewed deployment plan. No production migration or function
deployment was performed in this audit.

See [the production readiness report](../docs/CYVORA_PRODUCTION_READINESS.md)
and [security notes](../docs/SECURITY.md) for outstanding verification and
operational risks.
The current security re-audit and staging procedures are documented in
[`docs/CYVORA_COMPLETE_SECURITY_AUDIT.md`](../docs/CYVORA_COMPLETE_SECURITY_AUDIT.md)
and [`docs/CYVORA_STAGING_VALIDATION.md`](../docs/CYVORA_STAGING_VALIDATION.md).
