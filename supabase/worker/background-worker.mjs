import crypto from "node:crypto";

const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const workerId = process.env.CYVORA_WORKER_ID ??
  `cyvora-worker-${crypto.randomUUID()}`;
const pollMs = Number(process.env.CYVORA_WORKER_POLL_MS ?? "5000");
const leaseSeconds = Number(process.env.CYVORA_WORKER_LEASE_SECONDS ?? "300");
const fullScanMaintenanceMs = 60_000;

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

async function rpc(name, payload = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${name} failed (${response.status}): ${text.slice(0, 500)}`);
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
  const response = await fetch(account.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) {
    throw new Error(`FCM authentication failed (${response.status}).`);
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
      const response = await fetch(
        `${supabaseUrl}/functions/v1/scam-intelligence`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            action: "process_full_scan",
            scan_job_id: scanJobId,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(`FULL_SCAN_PROCESSING_FAILED_${response.status}`);
      }
      const result = await response.json();
      if (
        !result ||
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
      const response = await fetch(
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
    console.error("Worker claim failed.", error instanceof Error
      ? error.message
      : "Unknown error");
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
      await rpc("complete_background_job", {
        target_job_id: claimed.id,
        target_worker_id: workerId,
      });
    } catch (error) {
      console.error("Worker completion failed.", error instanceof Error
        ? error.message
        : "Unknown error");
    }
  } catch (error) {
    try {
      await rpc("fail_background_job", {
        target_job_id: claimed.id,
        target_worker_id: workerId,
        target_error_code: error instanceof Error
          ? error.message.slice(0, 80)
          : "UNKNOWN_JOB_ERROR",
      });
      await rpc("reconcile_full_scan_jobs");
    } catch (rpcError) {
      console.error("Worker failure accounting failed.", rpcError instanceof Error
        ? rpcError.message
        : "Unknown error");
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
    console.error("Worker scan-job reconciliation failed.", error instanceof Error
      ? error.message
      : "Unknown error");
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
