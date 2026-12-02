# Cyvora Supabase Backend Implementation Plan

## Audit result

The Supabase backend contains:

- Supabase Auth and MFA-aware Edge Functions.
- 28 ordered SQL migration files.
- Legacy compatibility tables for profiles, families, scans, reports, and alerts.
- Canonical MVP tables for devices, scans, family controls, incidents, privacy,
  notifications, education, threat intelligence, and operations.
- Existing `scam-intelligence` and `family-invitations` functions.
- Server-side AI/provider guardrails, trusted-intelligence workflows, and
  notification idempotency.

The Flutter and Laravel source directories were not present during this
backend pass, so client integration and hosted deployment are not claimed.

## Implemented in this pass

- Added a JWT-authenticated `cyvora-api` Edge Function.
- Normal user operations use an anon/publishable-key client with the user's
  bearer JWT, not the service-role key.
- Session authentication and MFA challenge checks are applied before actions.
- Added dashboard, profile, device, alert, consent, export, deletion, and
  incident operations.
- Added RLS completion policies for incident, report, scan-job, notification,
  education, export, and deletion records.
- Registered `cyvora-api` with JWT verification in Supabase configuration.
- Added scan creation/status/cancellation actions and notification-device
  registration.
- Added family membership, consent, and owner-only policy RLS operations.
- Added a service-role background worker with queue leases, retries, and
  supported retention/FCM notification dispatch.

## Existing implementation retained

- `scam-intelligence` retains deterministic analysis, AI escalation, URL checks,
  provider quotas, trusted intelligence, and account deletion workflows.
- `family-invitations` retains secure invitation creation, revocation, and
  acceptance through server-authorized operations.
- Existing database triggers and RPCs remain compatibility boundaries.

## Remaining backend work

The following require dedicated implementation or external infrastructure:

- A deployed, heartbeat-aware background worker for full scans, OCR, feeds,
  reports, notifications, and retention.
- FCM provider integration and server-side device-token delivery.
- Full family policy and parental-control mutation APIs.
- Incident evidence signed-upload and assignment workflows.
- PDF report generation.
- Threat-feed scheduled ingestion and source-specific providers.
- Live provider credentials and staging verification.
- Full Flutter repository integration after source is restored.

## API method

The `cyvora-api` function accepts `POST` JSON with an `action` field.

Required header:

```text
Authorization: Bearer <user-access-token>
```

Supported actions:

- `get_dashboard`
- `update_profile`
- `upsert_device`
- `revoke_device`
- `mark_alert_read`
- `grant_privacy_consent`
- `request_data_export`
- `request_data_deletion`
- `create_incident`
- `get_incidents`

Errors use bounded JSON responses with HTTP status codes. No database stack
trace or secret is returned.

## Security boundaries

- Privileged work remains in existing service-role Edge Functions and
  administrative server components.
- Normal `cyvora-api` operations use RLS and bearer identity.
- MFA status is checked for privileged roles and for users with verified factors.
- RLS must be verified against separate test users and families.
- Storage signed URLs must remain short-lived and user-scoped.

## Validation status

- Static Node tests cover API session, MFA, action, and RLS contracts.
- PostgreSQL pgTAP and live Edge Function deployment require Docker or an
  isolated hosted staging project.
- No production migration or function deployment was performed.
