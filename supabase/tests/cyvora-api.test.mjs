import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const functionSource = readFileSync(
  new URL("../functions/cyvora-api/index.ts", import.meta.url),
  "utf8",
);
const configSource = readFileSync(
  new URL("../config.toml", import.meta.url),
  "utf8",
);
const migrationSource = readFileSync(
  new URL("../migrations/202612020002_backend_api_rls.sql", import.meta.url),
  "utf8",
);
const securityMigrationSource = readFileSync(
  new URL("../migrations/202612020005_security_audit_remediations.sql", import.meta.url),
  "utf8",
);
const asyncScanMigrationSource = readFileSync(
  new URL("../migrations/202612030001_async_full_scan_jobs.sql", import.meta.url),
  "utf8",
);

test("cyvora-api requires JWT verification", () => {
  assert.match(
    configSource,
    /\[functions\.cyvora-api\][\s\S]*?verify_jwt\s*=\s*true/,
  );
});

test("cyvora-api validates the Supabase user session", () => {
  assert.match(functionSource, /userClient\.auth\.getUser\(accessToken\)/);
  assert.match(functionSource, /mfaBlockReason\(user, accessToken\)/);
});

test("cyvora-api binds normal actions to user JWT RLS operations", () => {
  assert.match(functionSource, /action === "get_dashboard"/);
  assert.match(functionSource, /action === "update_profile"/);
  assert.match(functionSource, /action === "upsert_device"/);
  assert.match(functionSource, /action === "mark_alert_read"/);
  assert.match(functionSource, /action === "create_incident"/);
  assert.match(functionSource, /action === "request_data_export"/);
  assert.match(functionSource, /action === "request_data_deletion"/);
});

test("cyvora-api exposes authenticated async scan enqueue, status, and cancel actions", () => {
  assert.match(functionSource, /action === "create_scan"/);
  assert.match(functionSource, /action === "get_scan_job"/);
  assert.match(functionSource, /action === "cancel_scan"/);
  assert.match(functionSource, /mfaBlockReason\(user, accessToken\)[\s\S]*?enqueue_full_scan_job/);
  assert.match(functionSource, /get_my_full_scan_job/);
  assert.match(functionSource, /cancel_full_scan_job/);
  assert.match(functionSource, /data\.status === "failed" \|\| data\.status === "cancelled"/);
  assert.match(functionSource, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(functionSource, /from\("scan_jobs"\)/);
  assert.match(asyncScanMigrationSource, /grant execute on function public\.enqueue_full_scan_job[\s\S]*to service_role/);
  assert.match(asyncScanMigrationSource, /create or replace function public\.record_full_scan_job_result/);
});

test("cyvora-api backend RLS migration covers incident and privacy rows", () => {
  assert.match(migrationSource, /incident_events_owner/);
  assert.match(migrationSource, /incident_evidence_owner/);
  assert.match(migrationSource, /privacy_exports_self/);
  assert.match(migrationSource, /privacy_deletion_self/);
  assert.match(migrationSource, /notification_delivery_attempts_owner/);
});

test("family consent withdrawal uses the caller-scoped database operation", () => {
  assert.match(functionSource, /userClient\.rpc\(\s*"withdraw_family_consent"/);
  assert.match(
    securityMigrationSource,
    /consent\.member_user_id = \(select auth\.uid\(\)\)/,
  );
  assert.match(
    securityMigrationSource,
    /consent\.status = 'GRANTED'[\s\S]*?consent\.withdrawn_at is null/,
  );
});

test("family reports and parental controls require active consent", () => {
  assert.match(
    securityMigrationSource,
    /create policy scam_reports_select_author_or_family[\s\S]*?has_active_family_consent[\s\S]*?'REPORT_SHARING'/,
  );
  assert.match(
    securityMigrationSource,
    /create policy mvp_parental_controls_owner_insert[\s\S]*?has_active_family_consent[\s\S]*?'PARENTAL_POLICY'/,
  );
});
