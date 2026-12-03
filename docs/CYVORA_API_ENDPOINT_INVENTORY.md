# Cyvora API Endpoint Inventory

## Conventions and evidence boundary

- Supabase functions are configured with `verify_jwt = true` and accept `POST` plus CORS `OPTIONS`.
- Unless otherwise noted, function operations require a valid Supabase bearer token and pass an explicit user/MFA check.
- `cyvora-api` uses the caller's user-scoped client for normal requests. `family-invitations` and `scam-intelligence` use server credentials after validating the caller and action authorization.
- The former Flutter client called Supabase Auth, PostgREST, RPC, and Storage directly. These are standard Supabase routes governed by Auth, grants, RLS, and Storage policies, not by client screen visibility; the Flutter client is no longer in this repository.
- The inventory reflects repository source. Live gateway, deployment, and HTTP behavior were not tested.

## Supabase Edge Functions

### `POST /functions/v1/cyvora-api`

**Common response:** JSON; success is generally HTTP 200. Invalid action/body uses 400; absent/invalid session uses 401; MFA block uses 403; duplicate requests/device-cap and active-job conflicts use 409; per-user write limits use 429; infrastructure and database errors use 500 or 503.

| `action` | Input fields | Authorization / effects |
|---|---|---|
| `get_dashboard` | None | Own profile/settings/devices/scans/alerts/incidents; bounded result sizes. |
| `update_profile` | `firstName`, `lastName` | Own profile only; names are length-bounded. |
| `upsert_device` | `platform`, `deviceIdentifier`, optional `applicationVersion` | Own device row; platform allowlist; 20 writes/hour and a 20-row per-user cap. |
| `revoke_device` | `deviceId` UUID | Own device only. |
| `mark_alert_read` | `alertId` UUID | Own recipient alert only. |
| `grant_privacy_consent` | `consentKey` (`terms_of_service` or `privacy_policy`), `consentVersion`, `granted` boolean | Inserts a caller-owned consent event; limited to 30 writes/hour. |
| `request_data_export` | None | Creates a caller-owned pending export request; one open request per user and 3 requests/hour. |
| `request_data_deletion` | Optional `reason` (up to 500 characters) | Creates a caller-owned pending deletion request; one open request per user and 3 requests/hour. |
| `create_incident` | `title` (up to 160 chars), `category` (up to 80 chars), `severity`, optional `description` (up to 5,000 chars) | Creates an incident owned by the caller; severity is allowlisted and writes are limited to 20/hour. |
| `get_incidents` | None | Lists caller-owned incidents. |
| `get_scan` | `scanId` UUID | Verifies the scan belongs to the caller before returning scan/module/recommendation data. |
| `register_notification_device` | `platform`, `pushToken` | Hashes the push token before storing it for the caller; limited to 20 writes/hour and 20 rows per user. |
| `get_family` | None | Reads caller membership and family rows through user-scoped RLS. |
| `create_family` | `name`, optional boolean `shareReports` | Caller becomes owner; rejects a caller already in a family. |
| `remove_family_member` | `memberUserId` UUID | Owner-only; cannot remove self through this action (there is no self-service leave action). |
| `grant_family_consent` | `familyId`, `memberUserId`, `consentType`, `policyVersion`, optional `expiresAt` | Caller must be the member granting their own consent; type is allowlisted; supplied expiry must be a future ISO-8601 timestamp no more than 365 days ahead. |
| `withdraw_family_consent` | `consentId` UUID | Calls caller-scoped `withdraw_family_consent` RPC. |
| `create_scan` | `type` (`message`, `url`, or `screenshot`), `input`, optional `useAi`, `useUrlReputation`, optional UUID `idempotencyKey` | Requires valid user session and MFA eligibility. Returns 202 with a queued job ID; the service-only database RPC enforces quota, idempotency, and at most three active jobs. Input limits are 2,048 characters for URLs and 5,000 otherwise. |
| `get_scan_job` | `jobId` UUID | Returns only the caller-owned scan job status, result ID, timestamps, and generic error code through a service-only owner-scoped RPC. |
| `cancel_scan` | `jobId` UUID | Cancels only a caller-owned pending job; returns 409 once work has started. |

### `POST /functions/v1/family-invitations`

Requires a valid session, verified caller email, and applicable MFA. Invitation operations use server-side database access only after caller identity and family role checks.

| `action` | Input fields | Authorization / behavior |
|---|---|---|
| `invite` | `familyId` UUID, `email`, optional `role` (`GUARDIAN`, `ADULT_MEMBER`, `CHILD_MEMBER`; default `ADULT_MEMBER`) | Owner/guardian may invite; only owner may assign guardian. Invitation expires in seven days, has a hashed token at rest, and is subject to the per-family hourly quota. Response includes the raw invitation code because email delivery is disabled. |
| `revoke` | `familyId` UUID, `email` | Owner/guardian may cancel a pending invitation. |
| `accept` | `token` (64 hex characters) | Requires the signed-in user and verified email as enforced by the consume RPC; expired or reused tokens are rejected. |

Known responses include 400 invalid input/expired invitation, 401 missing or invalid session, 403 role/MFA denial, 409 duplicate/already-member conflict, 429 invitation quota, and 500 service failure.

### `POST /functions/v1/scam-intelligence`

Requires a valid Supabase bearer token, explicit user validation, MFA eligibility, and a bounded JSON body (maximum 64 KiB). Privileged moderation actions use server-assigned roles, not client-controlled user metadata.

| Action / request shape | Authorization / behavior |
|---|---|
| Analysis: `{type, input, use_ai?, use_url_reputation?, notification_idempotency_key?}` | `type` is `message`, `url`, or `screenshot`; URL input is limited to 2,048 characters and other input to 5,000. URL reputation is URL-only. User quota is 30/day; optional AI also has a 10-request/10-minute user window and provider budgets. Idempotency key is accepted only for message scans. |
| Internal worker: `{action: "process_full_scan", scan_job_id}` | Service-role bearer only. Loads the running job and stored request from a service-only RPC, reuses the established analysis pipeline without consuming enqueue-time quotas twice, persists the result, and clears the stored request. Not a client action. |
| `delete_account`: `{confirmation: "DELETE MY ACCOUNT"}` | Authenticated user may delete their own Auth account. The function recursively paginates and batches cleanup of the user's folder in six private Storage buckets, and returns 503 before Auth deletion if listing or removal fails. Staging verification of real object cleanup and already-issued signed URLs remains outstanding. |
| `submit_example`: `{content_type, content, submitted_label, scan_record_id?}` | Authenticated user submits a redacted trusted-intelligence example; a related scan, if supplied, must belong to the caller. |
| `my_examples` | Returns the caller's own submission statuses. |
| `report_indicator`: `{indicator, category}` | Authenticated user; rate-limited to 30/day; report remains pending review. |
| `assistant_chat`: `{messages}` | Authenticated user; bounded conversation parser, daily quota, provider attempt/cooldown/concurrency controls. |
| `review_queue`: optional `{limit}` | Server-assigned moderator role required. |
| `review_example`: `{submission_id, decision, verification_method, evidence_reference, notes?}` | Server-assigned moderator role required. |
| `resolve_dispute`: `{submission_id, decision, evidence_reference}` | Server-assigned administrator role required. |
| `evaluate_dataset`: `{dataset_version_id}` | Server-assigned administrator role required. |
| `release_dataset`: `{dataset_version_id}` | Server-assigned administrator role required; release gate/evaluation is enforced server-side. |

Rate-limit responses use 429; invalid request input generally uses 400; missing/invalid JWT uses 401; role/MFA denial uses 403; provider or database unavailability may return 503. Exact response bodies are deliberately generic for several failure paths.

## Laravel admin web routes

All routes are under `/admin`, receive the admin security-header middleware, and use the Laravel web/session stack. Public sign-in/recovery/MFA routes are rate-limited as shown. Admin routes require a validated admin session; sensitive mutations additionally require their permission and recent reauthentication.

| Method and path | Purpose and request data | Access control |
|---|---|---|
| `GET /` | Redirect to admin login | Public redirect |
| `GET /admin/login`, `POST /admin/login` | Sign-in; POST `email`, `password` | Login is rate-limited; MFA required for admin session |
| `GET /admin/forgot-password`, `POST /admin/forgot-password` | Password recovery; POST `email` | Password-reset rate limit; generic account response |
| `GET /admin/password/reset`, `POST /admin/password/reset` | Recovery; POST `access_token`, `password`, `password_confirmation` | Password-reset rate limit; token validation |
| `GET /admin/mfa`, `POST /admin/mfa` | MFA challenge; POST six-digit `code` | MFA rate limit |
| `GET /admin/mfa/enroll`, `POST /admin/mfa/enroll` | MFA enrollment; POST six-digit `code` | MFA rate limit |
| `POST /admin/mfa/enroll/cancel` | Cancel incomplete enrollment | MFA rate limit |
| `POST /admin/logout` | Clear local session and request Supabase sign-out | Authenticated session |
| `GET /admin/reauthenticate`, `POST /admin/reauthenticate/challenge`, `POST /admin/reauthenticate` | Step-up challenge; challenge POST takes `factor_id`, verification POST takes six-digit `code` | Authenticated; MFA rate limit |
| `GET /admin/` | Dashboard; optional `days` in `7,30,90` | `dashboard.view` |
| `GET /admin/users` | User directory; optional `search`, `status`, `page` | `users.view` |
| `POST /admin/users/{userId}/suspend` | `email_confirmation`, `ban_duration` (`24h`, `168h`, `720h`, `876000h`) | `users.manage`, recent reauthentication; cannot suspend self |
| `POST /admin/users/{userId}/reactivate` | `email_confirmation` | `users.manage`, recent reauthentication; cannot reactivate self |
| `POST /admin/users/{userId}/deletion-requests` | `email_confirmation`, `reason` | `users.delete.request`, recent reauthentication |
| `GET /admin/deletion-requests` | Pending deletion requests | `users.delete.review` |
| `POST /admin/deletion-requests/{requestId}/review` | `decision` (`approved`/`rejected`), matching `confirmation` | `users.delete.review`, recent reauthentication; requester/target cannot approve |
| `POST /admin/deletion-requests/{requestId}/execute` | `email_confirmation`, `confirmation: DELETE ACCOUNT` | `users.delete.review`, recent reauthentication; approved independent request required |
| `GET /admin/families`, `GET /admin/families/{familyId}` | Family directory/details; family ID must be UUID | `families.view` |
| `POST /admin/family-invitations/{invitationId}/revoke` | `confirmation: REVOKE` | `families.invites.revoke`, recent reauthentication |
| `GET /admin/scans`, `GET /admin/reports` | Scan metadata and privacy-conscious report metadata | `scans.view` |
| `GET /admin/intelligence` | Trusted-example queue and datasets | `intelligence.view` |
| `POST /admin/intelligence/review` | `submission_id`, `decision`, `verification_method`, `evidence_reference`, optional `notes` | `intelligence.review`, recent reauthentication |
| `POST /admin/intelligence/resolve-dispute` | `submission_id`, decision, `evidence_reference`, `confirmation: RESOLVE` | `intelligence.manage`, recent reauthentication |
| `POST /admin/intelligence/evaluate-dataset` | `dataset_version_id`, `confirmation: EVALUATE` | `intelligence.manage`, recent reauthentication |
| `POST /admin/intelligence/release-dataset` | `dataset_version_id`, `confirmation: RELEASE` | `intelligence.manage`, recent reauthentication |
| `GET /admin/providers`, `GET /admin/usage` | Provider history and usage metrics | `providers.view` / `analytics.view` |
| `GET /admin/security`, `GET /admin/audit-logs` | Security events and administrative audit log | `audit.view` |
| `GET /admin/admins` | Administrator directory | `admins.manage` |
| `POST /admin/admins/role` | `email`, `role`, `email_confirmation` | `admins.manage` (Super Admin only), recent reauthentication; self-change denied |

Administrative route throttles: general admin access 30/minute/IP; login 5/minute/email+IP; MFA 5/minute/IP; password reset 3/minute/email+IP.

## Direct Supabase surfaces

- **Auth:** The former Flutter client used Supabase Auth for registration, sign-in, session refresh, password recovery, and MFA flows. Authentication service configuration was not live-tested.
- **PostgREST:** The former Flutter client directly read/wrote tables where grants and RLS permit. The policies and effective grants must be validated on the deployed project, not inferred from historical client code.
- **RPC:** Sensitive operations include invitation creation/consumption, consent withdrawal, quotas, notification idempotency, async scan enqueue/status/cancel/result persistence, and worker job claim/complete/fail. Scan lifecycle RPCs are service-role-only and receive a user ID only after function session validation; the caller-scoped consent withdrawal is granted to `authenticated`.
- **Storage:** The former Flutter client uploaded avatars to the private avatar bucket and requested signed URLs. The repository requested a 3,600-second lifetime. Other evidence buckets are private in the local catalog. Live object and signed-link enforcement remains unverified.
