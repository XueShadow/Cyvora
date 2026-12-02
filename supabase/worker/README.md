# Cyvora background worker

The worker polls `background_jobs` through Supabase RPCs using a service-role
credential. It must run outside Flutter and outside ordinary Edge Function
requests.

Supported job types:

- `delete_expired_scan_history`
- `delete_expired_notification_scan_idempotency`
- `prune_threat_lookup_cache`
- `prune_analysis_data`
- `notification_delivery`

The notification processor supports Firebase Cloud Messaging HTTP v1.

Required environment variables:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CYVORA_WORKER_ID` (optional)
- `CYVORA_WORKER_POLL_MS` (optional)
- `CYVORA_WORKER_LEASE_SECONDS` (optional)
- `FCM_SERVICE_ACCOUNT_JSON` (only for notification delivery)

Never place the service-role key or FCM service-account private key in Flutter,
Git, Edge Function source, or worker logs.

Build and run locally:

```powershell
docker build -t cyvora-background-worker ./supabase/worker
docker run --rm `
  -e SUPABASE_URL=$env:SUPABASE_URL `
  -e SUPABASE_SERVICE_ROLE_KEY=$env:SUPABASE_SERVICE_ROLE_KEY `
  cyvora-background-worker
```

Deploy one or more workers to a managed container platform with at least one
healthy replica. Monitor RPC failures, job lease expiry, retry counts, and
dead-letter/maximum-attempt rows.
