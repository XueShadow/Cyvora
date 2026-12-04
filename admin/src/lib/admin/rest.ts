import "server-only";
import { getSupabaseConfig } from "@/lib/admin/env";

export class SupabaseAdminError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "SupabaseAdminError";
  }
}

export type AdminTable =
  | "admin_user_directory"
  | "admin_family_directory"
  | "admin_family_membership_directory"
  | "admin_family_invitation_directory"
  | "admin_family_security_events"
  | "admin_dashboard_daily"
  | "scan_records"
  | "scam_reports"
  | "provider_health_daily"
  | "admin_audit_logs"
  | "admin_account_deletion_requests"
  | "ai_provider_daily_usage"
  | "ai_global_daily_usage"
  | "families"
  | "family_invites"
  | "dataset_versions";

function assertAdminTable(table: string): asserts table is AdminTable {
  const allowed: readonly string[] = [
    "admin_user_directory", "admin_family_directory",
    "admin_family_membership_directory", "admin_family_invitation_directory",
    "admin_family_security_events", "admin_dashboard_daily", "scan_records",
    "scam_reports", "provider_health_daily", "admin_audit_logs",
    "admin_account_deletion_requests", "ai_provider_daily_usage",
    "ai_global_daily_usage", "families", "family_invites", "dataset_versions",
  ];
  if (!allowed.includes(table)) throw new Error("Unsupported administrator table.");
}

export async function supabaseRequest<T>(
  path: string,
  options: {
    method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
    serviceRole?: boolean;
    accessToken?: string;
    query?: URLSearchParams;
    body?: unknown;
    prefer?: string;
  } = {},
): Promise<{ data: T; response: Response }> {
  const { url, anonKey, serviceRoleKey } = getSupabaseConfig();
  const credential = options.serviceRole ? serviceRoleKey : anonKey;
  const headers = new Headers({
    apikey: credential,
    Accept: "application/json",
    "X-Client-Info": "cyvora-super-admin",
  });
  if (options.accessToken) headers.set("Authorization", `Bearer ${options.accessToken}`);
  else if (options.serviceRole) headers.set("Authorization", `Bearer ${serviceRoleKey}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.prefer) headers.set("Prefer", options.prefer);

  const target = new URL(path.replace(/^\/+/, ""), `${url.replace(/\/+$/, "")}/`);
  if (options.query) target.search = options.query.toString();
  let response: Response;
  try {
    response = await fetch(target, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new SupabaseAdminError("Supabase is temporarily unavailable.", 503);
  }
  if (!response.ok) {
    throw new SupabaseAdminError("Supabase rejected the administrator request.", response.status);
  }
  if (options.method === "HEAD" || response.status === 204) {
    return { data: undefined as T, response };
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new SupabaseAdminError("Supabase returned an invalid response.", 502);
  }
  return { data: data as T, response };
}

export async function selectPage<T>(
  table: AdminTable,
  query: Record<string, string>,
  page: number,
  perPage: number,
  accessToken?: string,
): Promise<{ data: T[]; total: number }> {
  assertAdminTable(table);
  const safePage = Math.max(1, Math.floor(page));
  const safePerPage = Math.max(1, Math.min(100, Math.floor(perPage)));
  const params = new URLSearchParams({
    ...query,
    limit: String(safePerPage),
    offset: String((safePage - 1) * safePerPage),
  });
  const { data, response } = await supabaseRequest<unknown>(`rest/v1/${table}`, {
    method: "GET",
    serviceRole: !accessToken,
    accessToken,
    query: params,
    prefer: "count=exact",
  });
  if (!Array.isArray(data)) throw new SupabaseAdminError("Supabase returned an invalid record list.", 502);
  const range = response.headers.get("content-range");
  const totalMatch = range?.match(/\/(\d+)$/);
  if (!totalMatch) throw new SupabaseAdminError("Supabase returned an invalid record count.", 502);
  return { data: data as T[], total: Number(totalMatch[1]) };
}

export async function exactCount(table: AdminTable, filters: Record<string, string> = {}): Promise<number> {
  assertAdminTable(table);
  const query = new URLSearchParams({ select: "id", ...filters });
  const { response } = await supabaseRequest<undefined>(`rest/v1/${table}`, {
    method: "HEAD",
    serviceRole: true,
    query,
    prefer: "count=exact",
  });
  const total = response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];
  if (!total) throw new SupabaseAdminError("Supabase returned an invalid record count.", 502);
  return Number(total);
}

export async function updateRows<T>(
  table: AdminTable,
  filters: Record<string, string>,
  values: Record<string, unknown>,
): Promise<T[]> {
  assertAdminTable(table);
  const query = new URLSearchParams({ select: "id", ...filters });
  const { data } = await supabaseRequest<unknown>(`rest/v1/${table}`, {
    method: "PATCH",
    serviceRole: true,
    query,
    body: values,
    prefer: "return=representation",
  });
  if (!Array.isArray(data)) throw new SupabaseAdminError("Supabase returned an invalid update response.", 502);
  return data as T[];
}

export async function insertRow(table: AdminTable, values: Record<string, unknown>): Promise<void> {
  assertAdminTable(table);
  await supabaseRequest<unknown>(`rest/v1/${table}`, {
    method: "POST",
    serviceRole: true,
    body: values,
    prefer: "return=minimal",
  });
}

export async function callAdminFunction<T>(
  name: "scam-intelligence" | "family-invitations",
  body: Record<string, unknown>,
  accessToken: string,
): Promise<T> {
  const { data } = await supabaseRequest<T>(`functions/v1/${name}`, {
    method: "POST",
    accessToken,
    body,
  });
  return data;
}
