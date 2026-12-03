# Cyvora Database Security Audit

## Current database status — 2026-12-03

The current `main` commit is `4b3f9e0`. The latest documented local validation
replayed all 38 migrations, passed 163 pgTAP assertions, and found RLS enabled
on 110/110 public tables. GitHub Actions run 47021479211 also passed migration
replay and pgTAP. These results do not establish hosted grants or policies.

The earlier DSA-001 and DSA-002 remediations remain present. DSA-003's original
disabled scan-queue action has been superseded by the asynchronous full-scan
lifecycle in `202612030001_async_full_scan_jobs.sql`, locally covered by 39
pgTAP assertions. Account deletion cleanup findings DSA-004 and DSA-005 are
tracked in the [current backend security audit](CYVORA_BACKEND_SECURITY_AUDIT.md).

Production status remains **NOT VERIFIED**. No hosted database or production
credentials were accessed. Current test details are in
[CYVORA_BACKEND_TEST_RESULTS.md](CYVORA_BACKEND_TEST_RESULTS.md).

## Historical baseline — 2026-12-02 (superseded below)

**Result:** Local source and database remediation verified; hosted security
acceptance remains **NOT VERIFIED**.
**Baseline:** `main` at `e93e1094c0e4f3ba5881b9ebf815a12dc57091eb`.
**Branch:** `security/database-hardening-20261202`.
**Target:** Disposable local Supabase project `cyvora-db-audit-20261202`
(`127.0.0.1:55822`).
**Safety:** No hosted Supabase project, production database, or live
credentials were accessed. No migration or function was deployed.

### Historical summary

Three source-level findings were remediated on this branch. A clean local
migration replay and database regression suite passed. These results validate
the checked-in schema and tested authorization paths only; they do not prove
the configuration or behavior of any hosted deployment.

### Historical findings and remediation

### DSA-001 — Authenticated tables lacked consistent opt-in MFA enforcement

- **Severity / confidence:** HIGH / 9 of 10.
- **Affected area:** Public tables directly accessible to `authenticated`.
- **Before:** `202611150005_mfa_enforcement.sql` attached restrictive policies
  to a fixed table list. Local catalog review found 52 additional
  authenticated-accessible tables without that policy.
- **Fix:** [`202612020007_database_security_audit_fixes.sql`](../supabase/migrations/202612020007_database_security_audit_fixes.sql)
  attaches the restrictive MFA predicate to every currently
  authenticated-accessible public table. It also extends the RLS DDL event
  trigger so future public tables receive RLS and the MFA restriction.
- **Evidence:** pgTAP verifies complete policy coverage, a newly created table
  receives the policy, and a synthetic user with a verified factor is denied
  at AAL1 and allowed at AAL2 for an otherwise-authorized consent row.
- **Status:** Fixed and verified on the disposable local database.

### DSA-002 — Family check-ins allowed unsafe participant-controlled rows

- **Severity / confidence:** MEDIUM / 8 of 10.
- **Affected object:** `public.family_checkins`.
- **Before:** The participant policy did not establish that both participants
  belonged to the referenced family and did not protect participant fields
  from updates.
- **Fix:** Repository searches found no Flutter, Edge Function, worker, or
  Laravel consumer. The migration revokes all `anon` and `authenticated`
  privileges instead of shipping an unused, weakly constrained client API.
  `service_role` retains its existing server-side access.
- **Evidence:** pgTAP checks the API roles have no select/insert access and
  that `service_role` retains access.
- **Status:** Direct client access removed and verified locally.

### DSA-003 — Scan enqueue/cancel actions used a queue with no worker lifecycle

- **Severity / confidence:** MEDIUM / 10 of 10 (functional/data-integrity).
- **Affected objects:** `public.scan_jobs` and `cyvora-api`.
- **Before:** `cyvora-api` inserted and updated `scan_jobs` with the caller JWT;
  the worker processes `background_jobs`, not `scan_jobs`. Cancellation also
  ignored queue-update errors. No repository client uses these legacy actions;
  current Flutter scan calls use `scam-intelligence`.
- **Fix:** `cyvora-api` now returns HTTP 503 for legacy `create_scan` and
  `cancel_scan` actions rather than creating incomplete queue state. The
  migration revokes direct `anon` and `authenticated` access to `scan_jobs`;
  server-side `service_role` access remains.
- **Evidence:** Node regression test checks the explicit 503 behavior and
  absence of client queue operations. pgTAP checks API-role denial and
  retained service access.
- **Status:** Fixed locally. The queue remains unavailable until a complete
  server-side worker lifecycle is implemented.

### Historical local inventory

| Check | Result |
|---|---:|
| Checked-in migrations replayed from an empty disposable database | 35 |
| Public tables with RLS enabled | 110 / 110 |
| Public tables without policies | 38 |
| Policy-free tables with any `anon` or `authenticated` table privilege | 0 |
| Authenticated-accessible tables missing restrictive MFA policy | 0 |
| Public tables with any direct `anon` table privilege | 0 |
| Service-only public tables by catalog grants | 42 |
| Private security-definer functions | 11 |
| Private buckets | 6 / 6 |
| Storage policies | 8 |

Catalog inspection found the private security-definer access helpers owned by
`postgres`, with empty `search_path`; `anon` cannot execute them. The
`rls_auto_enable` event-trigger function is also owned by `postgres`, uses
`pg_catalog`, has no API-role execute grants, and is attached to the local
`ensure_rls` event trigger. Public security-definer functions were also
inspected for owner, search path, and execute grants. These are local catalog
results, not hosted grants.

All six Storage buckets are marked private. Catalog policies scope authenticated
file access by bucket and user/family folder. No actual Storage API
upload/download/list request or signed-URL expiry test was executed.

### Historical test evidence

| Validation | Exit code | Result |
|---|---:|---|
| `supabase db reset` against the disposable local project | 0 | All 35 migrations applied |
| `supabase test db` against the same project | 0 | 75 passed, 0 failed, 0 skipped |
| `node --test supabase/tests/*.test.mjs` | 0 | 118 passed, 0 failed, 0 skipped |
| `git diff --check` | 0 | Passed |

The pgTAP suite exercised positive and negative role/family access, private
scan isolation, invitation expiry and reuse, consent withdrawal effects,
MFA AAL1/AAL2 enforcement, service-only grants, and RLS/MFA policy creation.
Fixtures were synthetic and rolled back. The Node test asserts the API source
returns 503 for legacy queue actions; it does not execute the Edge Function.
No live REST/JWT authorization test or deployed Edge Function request was run.

### Historical remaining verification gaps

- Hosted database migration state, effective grants, and RLS behavior.
- Deployed Edge Function authentication, rate limiting, and cross-user requests.
- Real Storage upload/download/list behavior, signed URL scope, and expiration.
- Flutter release UI behavior, avatar URL lifetime, logs, and client caches.
- Production service-role secret placement and deployed worker configuration.

**Release recommendation:** **NOT VERIFIED** for production security
acceptance. The three recorded source findings are fixed locally, but the
remaining hosted/API/Storage/client checks require a separate isolated staging
environment and must not be inferred from these local tests.
