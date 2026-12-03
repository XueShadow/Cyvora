import crypto from "node:crypto";

const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const configuredWorkerId = process.env.CYVORA_WORKER_ID?.trim();
const workerId = configuredWorkerId ||
  `cyvora-worker-${crypto.randomUUID()}`;
const rpcTimeoutMs = 15_000;
const fullScanProcessingTimeoutMs = 120_000;
const externalRequestTimeoutMs = 15_000;
const fullScanMaintenanceMs = 60_000;

function positiveIntegerSetting(name, fallback, minimum, maximum) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = raw.trim();
  const parsed = Number(value);
  if (
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new Error(`${name} is outside its supported range.`);
  }
  return parsed;
}

const pollMs = positiveIntegerSetting(
  "CYVORA_WORKER_POLL_MS",
  5000,
  250,
  30_000,
);
const leaseSeconds = positiveIntegerSetting(
  "CYVORA_WORKER_LEASE_SECONDS",
  300,
  180,
  3600,
);

if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(workerId)) {
  throw new Error("CYVORA_WORKER_ID is invalid.");
}

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error(
    "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the background worker.",
  );
}

function headers(extra = {}) {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

function fetchWithTimeout(url, options, timeoutMs) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function safeFailureCode(error) {
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return "REQUEST_TIMEOUT";
  }
  const message = error instanceof Error ? error.message : "";
  const rpcFailure = /^([a-z0-9_]+) failed \((\d{3})\)\.$/i.exec(message);
  if (rpcFailure) {
    return `${rpcFailure[1].toUpperCase()}_HTTP_${rpcFailure[2]}`;
  }
  return /^[A-Z0-9_-]{1,80}$/.test(message)
    ? message
    : "JOB_EXECUTION_FAILED";
}

async function rpc(name, payload = {}) {
  const response = await fetchWithTimeout(
    `${supabaseUrl}/rest/v1/rpc/${name}`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(payload),
    },
    rpcTimeoutMs,
  );
  if (!response.ok) {
    throw new Error(`${name} failed (${response.status}).`);
  }
  return response.text();
}

async function getFcmAccessToken() {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  const account = JSON.parse(raw);
  if (
    typeof account.client_email !== "string" ||
    typeof account.private_key !== "string" ||
    typeof account.token_uri !== "string"
  ) {
    throw new Error("FCM_SERVICE_ACCOUNT_JSON is incomplete.");
  }
  const tokenUrl = new URL(account.token_uri);
  if (
    tokenUrl.origin !== "https://oauth2.googleapis.com" ||
    tokenUrl.pathname !== "/token" ||
    tokenUrl.search ||
    tokenUrl.hash
  ) {
    throw new Error("FCM_TOKEN_URI_UNSUPPORTED");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({
    alg: "RS256",
    typ: "JWT",
  })).toString("base64url");
  const claim = Buffer.from(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: account.token_uri,
    iat: now,
    exp: now + 3600,
  })).toString("base64url");
  const unsigned = `${header}.${claim}`;
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(unsigned), account.private_key)
    .toString("base64url");
  const jwt = `${unsigned}.${signature}`;
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: jwt,
  });
  const response = await fetchWithTimeout(
    account.token_uri,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    },
    externalRequestTimeoutMs,
  );
  if (!response.ok) {
    throw new Error(`FCM_AUTH_FAILED_${response.status}`);
  }
  const result = await response.json();
  if (typeof result.access_token !== "string") {
    throw new Error("FCM authentication returned no access token.");
  }
  return { accessToken: result.access_token, projectId: account.project_id };
}

async function executeJob(job) {
  const payload = job.payload ?? {};
  switch (job.job_type) {
    case "delete_expired_scan_history":
      await rpc("delete_expired_scan_history");
      return;
    case "delete_expired_notification_scan_idempotency":
      await rpc("delete_expired_notification_scan_idempotency");
      return;
    case "prune_threat_lookup_cache":
      await rpc("prune_threat_lookup_cache");
      return;
    case "prune_analysis_data":
      await rpc("prune_analysis_data");
      return;
    case "full_scan": {
      const scanJobId = payload.scan_job_id;
      if (
        typeof scanJobId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
          .test(scanJobId)
      ) {
        throw new Error("INVALID_FULL_SCAN_JOB");
      }
      const started = await rpc("mark_full_scan_job_running", {
        target_job_id: scanJobId,
        target_worker_id: workerId,
      });
      if (started.trim() !== "true") {
        throw new Error("FULL_SCAN_CLAIM_MISMATCH");
      }
      const response = await fetchWithTimeout(
        `${supabaseUrl}/functions/v1/scam-intelligence`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            action: "process_full_scan",
            scan_job_id: scanJobId,
          }),
        },
        fullScanProcessingTimeoutMs,
      );
      if (!response.ok) {
        throw new Error(`FULL_SCAN_PROCESSING_FAILED_${response.status}`);
      }
      const result = await response.json();
      if (
        !result ||
        result.status !== "completed" ||
        typeof result.scan_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
          .test(result.scan_id)
      ) {
        throw new Error("FULL_SCAN_RESULT_INVALID");
      }
      return;
    }
    case "notification_delivery": {
      const recipientToken =
        typeof payload.recipientToken === "string"
          ? payload.recipientToken
          : null;
      const title = typeof payload.title === "string" ? payload.title : null;
      const body = typeof payload.body === "string" ? payload.body : null;
      if (!recipientToken || !title || !body) {
        throw new Error("INVALID_NOTIFICATION_PAYLOAD");
      }
      const auth = await getFcmAccessToken();
      if (!auth) {
        throw new Error("FCM_NOT_CONFIGURED");
      }
      if (typeof auth.projectId !== "string") {
        throw new Error("FCM_PROJECT_ID_MISSING");
      }
      const response = await fetchWithTimeout(
        `https://fcm.googleapis.com/v1/projects/${auth.projectId}/messages:send`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: recipientToken,
              notification: { title, body },
              data: typeof payload.data === "object" ? payload.data : {},
            },
          }),
        },
        externalRequestTimeoutMs,
      );
      if (!response.ok) {
        throw new Error(`FCM_DELIVERY_FAILED_${response.status}`);
      }
      return;
    }
    default:
      throw new Error("UNSUPPORTED_JOB_TYPE");
  }
}

async function pollOnce() {
  let claimedText;
  try {
    claimedText = await rpc("claim_next_background_job", {
      target_worker_id: workerId,
      target_lease_seconds: leaseSeconds,
    });
  } catch (error) {
    console.error("Worker claim failed.", safeFailureCode(error));
    return;
  }
  let claimed;
  try {
    claimed = claimedText ? JSON.parse(claimedText) : null;
  } catch {
    claimed = null;
  }
  if (!claimed?.id) return;

  try {
    await executeJob(claimed);
    try {
      const completed = await rpc("complete_background_job", {
        target_job_id: claimed.id,
        target_worker_id: workerId,
      });
      if (completed.trim() !== "true") {
        console.error("Worker completion rejected; lease ownership changed.");
      }
    } catch (error) {
      console.error("Worker completion failed.", safeFailureCode(error));
    }
  } catch (error) {
    try {
      const accounted = await rpc("fail_background_job", {
        target_job_id: claimed.id,
        target_worker_id: workerId,
        target_error_code: safeFailureCode(error),
      });
      if (accounted.trim() !== "true") {
        console.error("Worker failure accounting rejected; lease ownership changed.");
        return;
      }
      await rpc("reconcile_full_scan_jobs");
    } catch (rpcError) {
      console.error("Worker failure accounting failed.", safeFailureCode(rpcError));
    }
  }
}

let stopping = false;
let lastFullScanMaintenanceAt = 0;
async function maintainFullScanJobs() {
  if (Date.now() - lastFullScanMaintenanceAt < fullScanMaintenanceMs) return;
  lastFullScanMaintenanceAt = Date.now();
  try {
    await rpc("reconcile_full_scan_jobs");
  } catch (error) {
    console.error("Worker scan-job reconciliation failed.", safeFailureCode(error));
  }
}

async function main() {
  console.log(`Cyvora background worker started: ${workerId}`);
  while (!stopping) {
    await maintainFullScanJobs();
    await pollOnce();
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

await main();
