import { randomUUID } from "node:crypto";

const userId = process.env.ADMIN_USER_ID?.trim();
const role = process.env.ADMIN_ROLE?.trim();
const baseUrl = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const roles = new Set(["super_admin", "admin", "moderator", "support_admin"]);

if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
  throw new Error("Set ADMIN_USER_ID to the UUID of an existing Supabase account.");
}
if (!role || !roles.has(role)) {
  throw new Error("Set ADMIN_ROLE to super_admin, admin, moderator, or support_admin.");
}
if (!baseUrl || !serviceRoleKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in the server environment.");
}
const projectUrl = new URL(baseUrl);
if (projectUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(projectUrl.hostname)) {
  throw new Error("SUPABASE_URL must use HTTPS outside localhost.");
}

const base = projectUrl.origin;
const headers = {
  apikey: serviceRoleKey,
  Authorization: `Bearer ${serviceRoleKey}`,
  "Content-Type": "application/json",
  Accept: "application/json",
};

async function request(path, init = {}) {
  let response;
  try {
    response = await fetch(new URL(path, `${base}/`), {
      ...init,
      headers: { ...headers, ...init.headers },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new Error("Supabase could not be reached.");
  }
  if (!response.ok) throw new Error(`Supabase rejected the provisioning request (HTTP ${response.status}).`);
  return response.status === 204 ? null : response.json();
}

const result = await request(`auth/v1/admin/users/${encodeURIComponent(userId)}`);
const user = result?.user ?? result;
if (!user || user.id !== userId || !user.email || !user.email_confirmed_at) {
  throw new Error("The requested account does not exist or its email is not verified.");
}

const requestId = randomUUID();
await request("rest/v1/admin_audit_logs", {
  method: "POST",
  headers: { Prefer: "return=minimal" },
  body: JSON.stringify({
    actor_id: null,
    actor_role: null,
    action: "admin.role_provision",
    target_type: "admin_account",
    target_id: userId,
    outcome: "started",
    request_id: requestId,
    metadata: { new_role: role, provisioning_source: "server_cli" },
  }),
});

await request(`auth/v1/admin/users/${encodeURIComponent(userId)}`, {
  method: "PUT",
  body: JSON.stringify({ app_metadata: { role } }),
});

await request("rest/v1/admin_audit_logs", {
  method: "POST",
  headers: { Prefer: "return=minimal" },
  body: JSON.stringify({
    actor_id: null,
    actor_role: null,
    action: "admin.role_provision",
    target_type: "admin_account",
    target_id: userId,
    outcome: "succeeded",
    request_id: requestId,
    metadata: { new_role: role, provisioning_source: "server_cli" },
  }),
});

console.log(`Assigned ${role} to the verified account ${user.email}.`);
