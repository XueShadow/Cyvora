# Supabase backend

Cyvora uses Supabase Auth, PostgreSQL, Row-Level Security, and Edge Functions.
The Flutter regular-user client was removed on 2026-12-03; this directory
contains the backend migrations, functions, worker, and test suites.
Synchronous message/URL/screenshot analysis continues to use
`scam-intelligence`. The `cyvora-api` `create_scan`, `get_scan_job`, and
`cancel_scan` actions now use a service-only asynchronous `scan_jobs` lifecycle;
the background worker dispatches `full_scan` jobs to the internal
`scam-intelligence` processing path. This lifecycle was validated with local
database and contract tests, but has not been deployed or verified end-to-end
against a hosted worker.

## Local setup and secrets

The Supabase CLI is not installed globally; `npx.cmd --yes supabase@latest`
was used for local verification. Another local Supabase project occupied the
default database port, so verification used a temporary project ID and
alternate local ports; that other stack was left untouched. Follow the
[isolated local setup](../docs/SUPABASE_LOCAL_SETUP.md) when preparing a
separate local environment.

[`supabase/.env.example`](.env.example) lists optional provider variable names
with empty values. It is a reference only: do not put real keys in this file,
client configuration, Git, chat, or test fixtures. Configure Edge Function
secrets through the Supabase Dashboard or an authenticated CLI session. Keep
`SUPABASE_SERVICE_ROLE_KEY` server-side; never include it in client builds.
Any future client must use only the project URL and publishable/anon key.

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

Final repository-local verification:

```powershell
node --experimental-strip-types --test supabase/tests/*.test.mjs

npx.cmd --yes supabase@3.1.0 start
npx.cmd --yes supabase@3.1.0 db reset
npx.cmd --yes supabase@3.1.0 test db
npx.cmd --yes supabase@3.1.0 stop
```

The latest backend Node run passed 125 tests. A clean replay of all 38
migrations in a disposable local project passed all 163 pgTAP assertions across
six SQL files. The local catalog check found RLS enabled on all 110 public
tables. Tests include scan-job idempotency, ownership, cancellation, retry and
payload cleanup, write quotas, request deduplication, device caps, admin view
privileges, and admin MFA policy predicates. The tests use synthetic local
identities and do not verify hosted gateway behavior or live provider
behavior. Use only a disposable local or isolated staging project; never use
production credentials for automated tests.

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
