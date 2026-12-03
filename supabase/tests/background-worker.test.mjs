import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workerSource = readFileSync(
  new URL("../worker/background-worker.mjs", import.meta.url),
  "utf8",
);
const migrationSource = readFileSync(
  new URL("../migrations/202612020003_backend_jobs_family_policies.sql", import.meta.url),
  "utf8",
);

test("background worker uses explicit service-role environment", () => {
  assert.match(workerSource, /SUPABASE_URL/);
  assert.match(workerSource, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(workerSource, /SUPABASE_SERVICE_ROLE_KEY\s*\)\.toString/);
});

test("background worker supports lease and retry RPC lifecycle", () => {
  assert.match(workerSource, /claim_next_background_job/);
  assert.match(workerSource, /complete_background_job/);
  assert.match(workerSource, /fail_background_job/);
  assert.match(migrationSource, /claim_next_background_job/);
  assert.match(migrationSource, /complete_background_job/);
  assert.match(migrationSource, /fail_background_job/);
});

test("background worker has bounded supported dispatch", () => {
  assert.match(workerSource, /delete_expired_scan_history/);
  assert.match(workerSource, /notification_delivery/);
  assert.match(workerSource, /UNSUPPORTED_JOB_TYPE/);
});

test("background worker dispatches leased full scans to the authenticated Edge Function", () => {
  assert.match(workerSource, /case "full_scan"/);
  assert.match(workerSource, /mark_full_scan_job_running/);
  assert.match(workerSource, /functions\/v1\/scam-intelligence/);
  assert.match(workerSource, /reconcile_full_scan_jobs/);
});

test("worker network calls are bounded and failure logs exclude response bodies", () => {
  assert.match(workerSource, /rpcTimeoutMs = 15_000/);
  assert.match(workerSource, /fullScanProcessingTimeoutMs = 120_000/);
  assert.match(workerSource, /externalRequestTimeoutMs = 15_000/);
  assert.match(workerSource, /AbortSignal\.timeout\(timeoutMs\)/);
  assert.match(workerSource, /result\.status !== "completed"/);
  assert.match(workerSource, /safeFailureCode/);
  assert.doesNotMatch(workerSource, /text\.slice\(0,\s*500\)/);
});

test("worker does not terminate on accounting RPC failures", () => {
  assert.match(workerSource, /Worker completion failed/);
  assert.match(workerSource, /Worker failure accounting failed/);
});
