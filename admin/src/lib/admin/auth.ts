import "server-only";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { canRole, type AdminPermission, type AdminSession, type PendingSession } from "@/lib/admin/types";
import { readSession } from "@/lib/admin/session";
import { createUserSupabaseClient } from "@/lib/admin/supabase";
import { supabaseRequest } from "@/lib/admin/rest";

export class AdminAuthError extends Error {
  constructor(
    public readonly status: 401 | 403 | 428 | 503,
    message = "Administrator authentication is required.",
  ) {
    super(message);
    this.name = "AdminAuthError";
  }
}

export type AdminContext = {
  session: AdminSession;
  accessToken: string;
};

function authErrorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  return typeof error.status === "number" ? error.status : undefined;
}

const directorySchema = z.object({
  id: z.string().uuid(),
  email: z.email(),
  admin_role: z.enum(["super_admin", "admin", "moderator", "support_admin"]),
  is_suspended: z.boolean(),
});

export function isAdminSession(value: AdminSession | PendingSession | null): value is AdminSession {
  return value?.kind === "authenticated";
}

export async function requireAdmin(
  permission?: AdminPermission,
  requireRecentMfa = false,
): Promise<AdminContext> {
  const session = await readSession();
  if (!isAdminSession(session)) throw new AdminAuthError(401);
  if (session.expiresAt <= Math.floor(Date.now() / 1000)) throw new AdminAuthError(401);

  let client;
  try {
    client = await createUserSupabaseClient(session.accessToken, session.refreshToken);
  } catch (error) {
    const status = authErrorStatus(error);
    if (status && [400, 401, 403].includes(status)) throw new AdminAuthError(401);
    throw new AdminAuthError(503, "Supabase authentication is temporarily unavailable.");
  }
  const { data: userResult, error: userError } = await client.auth.getUser(session.accessToken);
  const user = userResult.user;
  if (userError) {
    if (userError.status && [400, 401, 403].includes(userError.status)) throw new AdminAuthError(401);
    throw new AdminAuthError(503, "Supabase authentication is temporarily unavailable.");
  }
  if (
    !user ||
    user.id !== session.identity.id ||
    user.email?.toLowerCase() !== session.identity.email.toLowerCase() ||
    !user.email_confirmed_at ||
    user.app_metadata.role !== session.identity.role
  ) {
    throw new AdminAuthError(401);
  }

  const factors = await client.auth.mfa.listFactors();
  if (factors.error) {
    if (factors.error.status && [400, 401, 403].includes(factors.error.status)) throw new AdminAuthError(401);
    throw new AdminAuthError(503, "Multi-factor authentication could not be verified.");
  }
  const verifiedFactors = [...factors.data.totp, ...factors.data.phone].filter(
    (factor) => factor.status === "verified",
  );
  if (verifiedFactors.length === 0) throw new AdminAuthError(428, "A verified MFA factor is required.");

  const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance.error) throw new AdminAuthError(503, "MFA assurance could not be verified.");
  if (assurance.data.currentLevel !== "aal2") {
    throw new AdminAuthError(428, "A fresh MFA verification is required.");
  }

  const { data: rows } = await supabaseRequest<unknown>("rest/v1/admin_user_directory", {
    serviceRole: true,
    query: new URLSearchParams({
      select: "id,email,admin_role,is_suspended",
      id: `eq.${session.identity.id}`,
      limit: "1",
    }),
  });
  if (!Array.isArray(rows) || rows.length !== 1) throw new AdminAuthError(401);
  const parsedDirectory = directorySchema.safeParse(rows[0]);
  if (
    !parsedDirectory.success ||
    parsedDirectory.data.id !== user.id ||
    parsedDirectory.data.is_suspended ||
    parsedDirectory.data.admin_role !== session.identity.role ||
    parsedDirectory.data.email.toLowerCase() !== user.email.toLowerCase()
  ) {
    throw new AdminAuthError(401);
  }

  if (permission && !canRole(session.identity.role, permission)) {
    throw new AdminAuthError(403, "You do not have permission to access this administrator function.");
  }
  if (requireRecentMfa && session.mfaVerifiedAt < Math.floor(Date.now() / 1000) - 5 * 60) {
    throw new AdminAuthError(428, "Please reverify MFA before performing this sensitive action.");
  }

  return { session, accessToken: session.accessToken };
}

export async function requireAdminPage(
  permission?: AdminPermission,
  requireRecentMfa = false,
): Promise<AdminContext> {
  try {
    return await requireAdmin(permission, requireRecentMfa);
  } catch (error) {
    if (error instanceof AdminAuthError) {
      if (error.status === 403) redirect("/unauthorized");
      if (error.status === 503) throw error;
      redirect("/login?session=expired");
    }
    throw error;
  }
}

export async function requireAdminApi(
  request: NextRequest,
  permission?: AdminPermission,
  requireRecentMfa = false,
): Promise<AdminContext> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const { hasTrustedOrigin } = await import("@/lib/admin/origin");
    if (!hasTrustedOrigin(request)) throw new AdminAuthError(403, "Request origin was not accepted.");
  }
  return requireAdmin(permission, requireRecentMfa);
}
