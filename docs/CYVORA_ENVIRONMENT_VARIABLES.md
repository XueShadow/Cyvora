# Cyvora backend environment variables

This inventory documents backend configuration only. It contains variable
names, not values. Use the checked-in templates as the authoritative list of
optional provider settings:

- [`supabase/.env.example`](../supabase/.env.example)
- [`laravel/.env.example`](../laravel/.env.example)

Never commit a populated `.env` file, service-role key, provider key, FCM
service-account JSON, or other credential. No end-user Flutter client is
present in this repository.

## Supabase Edge Functions

Supabase supplies platform variables to deployed functions:

| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | Yes | Project URL used by the function clients. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for privileged server-side operations | Service client for narrowly scoped RPCs and administrative Auth/Storage actions. Server-side only; never expose to a client. |
| `SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY` | Used by `cyvora-api` user-scoped client | Public project key paired with the caller's bearer token; grants are still enforced by RLS. Not a substitute for user authentication. |

### Optional AI and URL reputation providers

Configure only providers explicitly selected in `AI_PROVIDER_ORDER`. A
provider requires its API key and model setting; URL reputation keys are
optional and are used only when URL reputation is enabled for a request.
Provider variables and exact names are listed in `supabase/.env.example`.

AI request limits are server-side request-count limits, not currency budgets.
The global, per-user, and selected provider daily limits must be explicitly
configured as positive integers no greater than 100,000; missing or invalid
values fail closed and AI calls are not made. Configure separate provider-side
spend caps before enabling production AI. Cooldown, duplicate-window, and
concurrency settings have bounded defaults documented in the template and
provider status report.

## Background worker

| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | Yes | Supabase project endpoint. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Service-only queue RPC access. Store only in the worker's secret manager. |
| `CYVORA_WORKER_ID` | No | Stable operator-assigned ID matching `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`; otherwise generated at startup. |
| `CYVORA_WORKER_POLL_MS` | No | Poll interval; defaults to 5000 milliseconds, bounded to 250–30,000. |
| `CYVORA_WORKER_LEASE_SECONDS` | No | Queue lease duration; defaults to 300 seconds, bounded to 180–3600. |
| `FCM_SERVICE_ACCOUNT_JSON` | Only for Firebase push jobs | JSON service-account credential used to obtain an FCM access token. Keep out of source control and logs. |

Worker RPCs and FCM calls have 15-second timeouts; full-scan processing has a
120-second timeout. Lease expiration closes prior queue and scan attempt rows
before a retry is claimed.

## Laravel Super Admin

| Variable | Required | Purpose |
|---|---|---|
| `APP_KEY` | Yes | Laravel encryption key. Generate and store in the application secret manager. |
| `APP_ENV`, `APP_DEBUG`, `APP_URL` | Yes for deployment | Runtime mode, debug behavior, and canonical HTTPS URL. Production must disable debug. |
| `SUPABASE_URL` | Yes | Supabase API endpoint. |
| `SUPABASE_ANON_KEY` | Yes | Public project key for supported Auth operations. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for admin data operations | Server-side Supabase access for the admin panel; never render or expose it to browsers. |
| `SUPABASE_TIMEOUT`, `SUPABASE_CONNECT_TIMEOUT` | No | Outbound HTTP timeouts; defaults are 5 and 2 seconds. |
| `SUPER_ADMIN_PASSWORD_RESET_REDIRECT_URL` | When password recovery is enabled | Allowlisted recovery redirect for Supabase Auth. |
| `SESSION_*` | Deployment-dependent | Session lifetime, cookie encryption, secure flag, domain, and SameSite policy. Review `laravel/config/session.php`; use HTTPS and secure cookies in production. |

Laravel's other standard framework variables (database, cache, mail, logging,
and queue settings) are documented by [`laravel/.env.example`](../laravel/.env.example)
and the corresponding files in `laravel/config/`. Configure only services
actually used by the deployment.

## CI and local verification

The GitHub Actions backend workflow does not use production or hosted Supabase
secrets. It starts a disposable local Supabase stack for migration replay and
pgTAP, and runs Node, Laravel, worker syntax, and Deno Edge Function checks.
The Deno job was added after the latest successful run and remains pending CI
verification. CI does not deploy migrations, functions, or credentials.

## Deployment rule

Store secrets in the relevant platform's secret manager: Supabase Edge
Function Secrets, the worker runtime's secret store, and the Laravel host's
environment/secret store. Do not copy secret values into this document, issue
reports, build arguments, frontend variables, or logs. Verify configuration in
an isolated staging project before any production change.
