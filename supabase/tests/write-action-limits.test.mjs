import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isValidFutureExpiration,
  isValidVersion,
} from "../functions/_shared/cyvora-validation.ts";

const apiSource = readFileSync(
  new URL("../functions/cyvora-api/index.ts", import.meta.url),
  "utf8",
);
const writeLimitsMigration = readFileSync(
  new URL("../migrations/202612020008_write_action_limits.sql", import.meta.url),
  "utf8",
);
const adminMigration = readFileSync(
  new URL("../migrations/202612020009_admin_view_mfa_hardening.sql", import.meta.url),
  "utf8",
);

test("family consent expiration accepts only valid future ISO timestamps within one year", () => {
  assert.equal(
    isValidFutureExpiration(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()),
    true,
  );
  assert.equal(
    isValidFutureExpiration(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()),
    false,
  );
  assert.equal(
    isValidFutureExpiration(new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString()),
    false,
  );
  assert.equal(isValidFutureExpiration("2099-02-29T12:00:00Z"), false);
  assert.equal(isValidFutureExpiration("2099-01-01"), false);
});

test("consent and policy versions use bounded identifier syntax", () => {
  assert.equal(isValidVersion("2026.1", 40), true);
  assert.equal(isValidVersion("policy-v2", 40), true);
  assert.equal(isValidVersion("invalid version", 40), false);
  assert.equal(isValidVersion("x".repeat(41), 40), false);
});

test("cyvora-api validates consent keys, booleans, expiry, and response mappings", () => {
  assert.match(apiSource, /privacyConsentKeys = \["terms_of_service", "privacy_policy"\]/);
  assert.match(apiSource, /!privacyConsentKeys\.includes\(consentKey\)/);
  assert.match(apiSource, /typeof body\.granted !== "boolean"/);
  assert.match(
    apiSource,
    /if \(hasExpiration\) \{\s*if \(!isValidFutureExpiration\(body\.expiresAt\)\)/,
  );
  assert.match(apiSource, /error\.code === "P0001"[\s\S]*?jsonResponse\(429/);
  assert.match(apiSource, /error\.code === "23514"[\s\S]*?jsonResponse\(409/);
  assert.match(apiSource, /error\.code === "23505"[\s\S]*?jsonResponse\(409/);
  assert.doesNotMatch(apiSource, /Use the leave-family action/);
});

test("database migration limits all six write actions and caps device rows", () => {
  for (const action of [
    "create_incident",
    "grant_privacy_consent",
    "upsert_device",
    "register_notification_device",
    "request_data_export",
    "request_data_deletion",
  ]) {
    assert.match(writeLimitsMigration, new RegExp(`'${action}'`));
  }
  assert.match(writeLimitsMigration, /request_count < action_limit/);
  assert.match(writeLimitsMigration, /current_count >= 20/);
  assert.match(writeLimitsMigration, /data_export_requests_one_open_request/);
  assert.match(writeLimitsMigration, /data_deletion_requests_one_open_request/);
  assert.match(writeLimitsMigration, /privacy_consents_consent_key_allowed/);
});

test("admin policies require the MFA helper without breaking service-role view access", () => {
  assert.equal(
    (adminMigration.match(/private\.mfa_access_allowed\(\)/g) ?? []).length,
    5,
  );
  assert.equal(
    /security_invoker = true/.test(adminMigration),
    false,
  );
  assert.match(adminMigration, /\(\(select auth\.jwt\(\)\) -> 'app_metadata'/);
});

test("all Edge Functions use the exact pinned Supabase JS dependency", () => {
  for (const path of [
    "../functions/cyvora-api/index.ts",
    "../functions/family-invitations/index.ts",
    "../functions/scam-intelligence/index.ts",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /@supabase\/supabase-js@2\.49\.8/);
    assert.doesNotMatch(source, /@supabase\/supabase-js@2["']/);
  }
});
