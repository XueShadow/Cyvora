# Cyvora Backend Architecture

## System context

Cyvora is a Flutter client backed by Supabase. The client uses Supabase Auth, PostgREST with RLS, Storage, and three Edge Functions. A separate Laravel web application provides a privileged operations/admin panel. A Node worker processes service-only background jobs.

```mermaid
flowchart LR
  person[App user] --> flutter[Flutter app]
  adminUser[Admin operator] --> laravel[Laravel admin panel]
  flutter --> auth[Supabase Auth]
  flutter --> rest[PostgREST + RLS]
  flutter --> storage[Private Storage buckets]
  flutter --> cyvora[cyvora-api]
  flutter --> invites[family-invitations]
  flutter --> intel[scam-intelligence]
  laravel --> auth
  laravel --> rest
  laravel --> intel
  cyvora --> db[(Supabase PostgreSQL)]
  invites --> db
  intel --> db
  rest --> db
  storage --> db
  worker[Node background worker] --> db
  intel --> providers[AI and URL reputation providers]
```

## Components and trust boundaries

| Component | Responsibility | Authentication / authorization boundary |
|---|---|---|
| Flutter app | Sign-in, profile, family features, scan submission/results, alerts, avatar handling, and direct client data access. | Supabase user session; database RLS is authoritative for direct PostgREST/Storage access. UI role checks improve UX but are not security controls. |
| Supabase Auth | User sessions, email confirmation, password recovery, and MFA factors. | Edge Functions independently validate the bearer token; privileged admin paths require verified MFA/AAL2 as applicable. |
| PostgREST and PostgreSQL | User data, family relationships and consents, scan records, reports, admin metadata, and background-job state. | RLS, SQL grants, private helper functions, and narrow RPC grants. Service-role access bypasses ordinary RLS and must remain server-side. |
| `cyvora-api` | User-scoped dashboard/profile/device/family/consent/report actions. | Gateway JWT verification, explicit session validation and MFA gate; normal operations use the caller's JWT and RLS. Legacy scan-queue actions fail closed with 503. |
| `family-invitations` | Invitation creation, cancellation, and acceptance. | JWT and MFA validation; server role is used only after identity checks; owner/guardian checks and invite constraints are enforced in the function and database RPCs. |
| `scam-intelligence` | Synchronous message/URL/screenshot analysis, assistant chat, account deletion, community reporting, trusted-example review, and dataset operations. | JWT and MFA validation; action-specific server-assigned role checks; service-role database operations remain in the Edge Function. |
| Laravel admin panel | Admin dashboard, user/family/scan/report/intelligence views, admin actions, and audit records. | Laravel session plus Supabase identity/role validation, MFA, permission middleware, reauthentication on sensitive mutations, and server-side Supabase clients. |
| Node background worker | Claims, dispatches, retries, and completes supported background jobs. | Server-side service-role key and worker RPC lifecycle. It processes `background_jobs`; it does not process `scan_jobs`. |
| External providers | Optional AI assistant/analysis and URL reputation lookups. | Server-side provider adapters and bounded configuration. Provider calls are optional and must not override validated scan classification. |

## Main data areas

- **Identity/profile:** Supabase Auth users, profiles, settings, devices, privacy preferences, notification devices, and private avatar objects.
- **Family:** families, memberships and roles, invitations, consent records, parental controls, shared alerts/reports, and family policies.
- **Analysis:** canonical `scans`/`scan_records`, modules, results, indicators, evidence metadata, recommendations, and scan feedback.
- **Threat intelligence:** curated indicators, community reports, trusted examples, moderation decisions, dataset versions, and provider evidence.
- **Operations:** incidents, export/deletion requests, security events, admin audit records, background jobs, idempotency state, and provider usage.

Row-level ownership and family sharing are distinct: a family relationship does not automatically make private scan content visible. Shared report and parental-control paths depend on active, unexpired consent.

## Principal request flows

### User data

1. Flutter obtains a Supabase user session.
2. Direct table and Storage operations use the session and are evaluated by grants and RLS.
3. For function actions, the gateway requires JWT verification; the function validates the user and, when applicable, MFA.
4. User-scoped actions use the caller identity. Privileged server operations are restricted to function code with server-side credentials.

### Scan analysis

1. Flutter calls `scam-intelligence` with `type` (`message`, `url`, or `screenshot`), input, and optional AI/reputation flags.
2. The function validates size/type, quota, user identity, and optional notification idempotency.
3. It runs local rules and threat lookups, then optional external checks/AI under bounded controls.
4. Results are stored in `scan_records`; a database trigger mirrors canonical history into `scans`.
5. The client retrieves only its own records through RLS.

The current analysis path is synchronous. The `scan_jobs` table is not the active scan worker queue; the separate worker handles `background_jobs`. There is no verified asynchronous full-scan lifecycle in the inspected code.

### Family invitations and consent

- Owners and guardians can create/cancel invitations; only owners can assign the guardian role.
- Invitation tokens are returned to the inviter for manual sharing, stored hashed, expire after seven days, and are consumed once through a database RPC.
- A member grants their own consent. Withdrawal is bound to the caller's user ID; withdrawal immediately changes consent state in the database and disables related parental-control enforcement.

### Admin operations

The Laravel panel authenticates through Supabase, requires MFA, maps server-assigned `app_metadata` roles to an explicit permission set, and requires recent reauthentication for sensitive writes. Deletion requests use an independent approval step and prevent requester/target self-approval. Server-side service credentials are not part of the Flutter runtime contract.

## Deployment and architecture gaps

- The repository's CI runs Flutter analysis/tests/builds and Supabase Node tests, but does not run Laravel PHPUnit or SQL pgTAP.
- Hosted deployment state, actual function secrets, worker/cron health, Auth settings, live grants, and Storage behavior were not inspected.
- `scan_jobs` API actions are intentionally unavailable (HTTP 503); the worker processes `background_jobs` only.
- Local catalog facts and source-level tests must not be interpreted as proof of production isolation.
