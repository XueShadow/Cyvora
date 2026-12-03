# Cyvora Backend Architecture

## System context

Cyvora's former Flutter client used Supabase Auth, PostgREST with RLS, Storage,
and Edge Functions. The client was removed from this repository on 2026-12-03.
A separate Laravel web application provides a privileged operations/admin
panel, and a Node worker processes service-only background jobs, including the
asynchronous full-scan queue.

```mermaid
flowchart LR
  person[App user] --> client[External API client]
  adminUser[Admin operator] --> laravel[Laravel admin panel]
  client --> auth[Supabase Auth]
  client --> rest[PostgREST + RLS]
  client --> storage[Private Storage buckets]
  client --> cyvora[cyvora-api]
  client --> invites[family-invitations]
  client --> intel[scam-intelligence]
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
| External client | Sign-in, profile, family features, scan submission/results, alerts, avatar handling, and direct data access. The former Flutter client is not in this repository. | Supabase user session; database RLS is authoritative for direct PostgREST/Storage access. UI role checks improve UX but are not security controls. |
| Supabase Auth | User sessions, email confirmation, password recovery, and MFA factors. | Edge Functions independently validate the bearer token; privileged admin paths require verified MFA/AAL2 as applicable. |
| PostgREST and PostgreSQL | User data, family relationships and consents, scan records, reports, admin metadata, and background-job state. | RLS, SQL grants, private helper functions, and narrow RPC grants. Service-role access bypasses ordinary RLS and must remain server-side. |
| `cyvora-api` | User-scoped dashboard/profile/device/family/consent/report actions and async scan enqueue/status/cancel. | Gateway JWT verification, explicit session validation and MFA gate; normal operations use the caller's JWT and RLS. Scan queue mutations use narrow service-only RPCs with the verified caller ID. |
| `family-invitations` | Invitation creation, cancellation, and acceptance. | JWT and MFA validation; server role is used only after identity checks; owner/guardian checks and invite constraints are enforced in the function and database RPCs. |
| `scam-intelligence` | Synchronous message/URL/screenshot analysis, assistant chat, account deletion, community reporting, trusted-example review, and dataset operations. | JWT and MFA validation; action-specific server-assigned role checks; service-role database operations remain in the Edge Function. |
| Laravel admin panel | Admin dashboard, user/family/scan/report/intelligence views, admin actions, and audit records. | Laravel session plus Supabase identity/role validation, MFA, permission middleware, reauthentication on sensitive mutations, and server-side Supabase clients. |
| Node background worker | Claims, dispatches, retries, and completes supported background jobs, including `full_scan`. | Server-side service-role key and worker RPC lifecycle. `scan_jobs` is private to service-role RPCs; clients do not write queue rows directly. |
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

1. The client obtains a Supabase user session.
2. Direct table and Storage operations use the session and are evaluated by grants and RLS.
3. For function actions, the gateway requires JWT verification; the function validates the user and, when applicable, MFA.
4. User-scoped actions use the caller identity. Privileged server operations are restricted to function code with server-side credentials.

### Synchronous scan analysis

1. The client calls `scam-intelligence` with `type` (`message`, `url`, or `screenshot`), input, and optional AI/reputation flags.
2. The function validates size/type, quota, user identity, and optional notification idempotency.
3. It runs local rules and threat lookups, then optional external checks/AI under bounded controls.
4. Results are stored in `scan_records`; a database trigger mirrors canonical history into `scans`.
5. The client retrieves only its own records through RLS.

### Asynchronous full scan

1. An authenticated client calls `cyvora-api` `create_scan`; the function validates the user, MFA state, input, and idempotency key.
2. The function calls `enqueue_full_scan_job` with the verified user ID. The database enforces quotas, idempotency, and a three-active-job cap, then atomically creates the private scan row and `background_jobs` item.
3. The worker claims the queue item, marks the scan job running, and calls the internal service-role-only `process_full_scan` path in `scam-intelligence`.
4. The Edge Function loads the stored request, runs the existing analysis pipeline without consuming enqueue-time quotas again, records the result in `scan_records`, links it through `scan_jobs.scan_record_id`, and clears the raw request payload.
5. The client polls `get_scan_job`; pending jobs may be cancelled. Worker failures are retried; reconciliation maps queue outcomes to scan status and expires stale requests.

The database lifecycle and API/worker source contracts are locally tested. No end-to-end worker-to-Edge-Function execution or hosted deployment has been verified.

### Family invitations and consent

- Owners and guardians can create/cancel invitations; only owners can assign the guardian role.
- Invitation tokens are returned to the inviter for manual sharing, stored hashed, expire after seven days, and are consumed once through a database RPC.
- A member grants their own consent. Withdrawal is bound to the caller's user ID; withdrawal immediately changes consent state in the database and disables related parental-control enforcement.

### Admin operations

The Laravel panel authenticates through Supabase, requires MFA, maps server-assigned `app_metadata` roles to an explicit permission set, and requires recent reauthentication for sensitive writes. Deletion requests use an independent approval step and prevent requester/target self-approval. Server-side service credentials are not part of the client runtime contract.

## Deployment and architecture gaps

- GitHub Actions runs the Supabase Node suite, worker syntax check, Laravel
  PHPUnit, and local Supabase migration replay plus pgTAP. The latest `main`
  run passed all three jobs. CI does not deploy database migrations or Edge
  Functions; the Flutter client is not in this repository.
- Hosted deployment state, actual function secrets, worker/cron health, Auth settings, live grants, and Storage behavior were not inspected.
- The asynchronous scan queue is implemented in repository code and locally database-tested, but deployed Edge Function/worker configuration and runtime health have not been verified.
- Local catalog facts and source-level tests must not be interpreted as proof of production isolation.
