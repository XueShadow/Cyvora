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

test("cyvora-api requires JWT verification", () => {
  assert.match(
    configSource,
    /\[functions\.cyvora-api\][\s\S]*?verify_jwt\s*=\s*true/,
  );
});

test("cyvora-api validates the Supabase user session", () => {
  assert.match(functionSource, /userClient\.auth\.getUser\(accessToken\)/);
  assert.match(functionSource, /mfaBlockReason\(user, accessToken\)/);
  assert.doesNotMatch(functionSource, /SUPABASE_SERVICE_ROLE_KEY/);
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

test("cyvora-api rejects scan queue actions without a worker lifecycle", () => {
  assert.match(
    functionSource,
    /action === "create_scan" \|\| action === "cancel_scan"[\s\S]*?jsonResponse\(503/,
  );
  assert.doesNotMatch(functionSource, /from\("scan_jobs"\)/);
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
