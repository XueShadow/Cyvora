import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHmac } from "node:crypto";
import { AdminAuthError, isAdminSession, requireAdmin } from "@/lib/admin/auth";
import { getAdminOrigin, getSessionSecret } from "@/lib/admin/env";
import { recordAudit } from "@/lib/admin/audit";
import { enforceRateLimit } from "@/lib/admin/rate-limit";
import { clearSession, readSession, writeSession } from "@/lib/admin/session";
import { createPublicSupabaseClient, createUserSupabaseClient } from "@/lib/admin/supabase";
import { supabaseRequest, SupabaseAdminError } from "@/lib/admin/rest";
import { adminRoles, type AdminRole, type AdminSession, type PendingSession } from "@/lib/admin/types";
import { readLimitedJson, RequestBodyError } from "@/lib/admin/request-body";

type RouteContext = { params: Promise<{ action: string }> };
type AuthSessionData = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  user: {
    id: string;
    email?: string;
    email_confirmed_at?: string;
    app_metadata: Record<string, unknown>;
  };
};

const emailSchema = z.email().max(254);
const uuidSchema = z.string().uuid();
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(1024),
}).strict();
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const resetRequestSchema = z.object({ email: emailSchema }).strict();
const resetPasswordSchema = z.object({
  accessToken: z.string().min(1).max(8192),
  refreshToken: z.string().min(1).max(8192),
  password: z.string().min(12).max(128),
  passwordConfirmation: z.string().min(12).max(128),
}).strict();

function response(data: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function requestIdentifier(request: NextRequest): string {
  const supplied = request.headers.get("x-request-id");
  return supplied && uuidSchema.safeParse(supplied).success ? supplied : crypto.randomUUID();
}

function sessionFromAuth(data: AuthSessionData, identity: AdminSession["identity"]): AdminSession {
  const now = Math.floor(Date.now() / 1000);
  return {
    kind: "authenticated",
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at ?? now + (data.expires_in ?? 3600),
    identity,
    mfaVerifiedAt: now,
  };
}

function pendingFromAuth(
  data: AuthSessionData,
  identity: AdminSession["identity"],
  kind: PendingSession["kind"],
  factorId: string,
  challengeId: string,
  factorType: PendingSession["factorType"],
  extras: Partial<PendingSession> = {},
): PendingSession {
  const now = Math.floor(Date.now() / 1000);
  return {
    kind,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at ?? now + (data.expires_in ?? 3600),
    identity,
    factorId,
    challengeId,
    factorType,
    expiresAtPending: now + 10 * 60,
    ...extras,
  };
}

async function findActiveAdmin(user: AuthSessionData["user"]): Promise<AdminSession["identity"] | null> {
  const role = user.app_metadata.role;
  const email = user.email;
  if (
    !email ||
    !user.email_confirmed_at ||
    typeof role !== "string" ||
    !adminRoles.includes(role as AdminRole)
  ) return null;

  const result = await supabaseRequest<unknown>("rest/v1/admin_user_directory", {
    serviceRole: true,
    query: new URLSearchParams({
      select: "id,email,admin_role,is_suspended",
      id: `eq.${user.id}`,
      limit: "1",
    }),
  });
  if (!Array.isArray(result.data) || result.data.length !== 1) return null;
  const row = result.data[0] as Record<string, unknown>;
  if (
    row.id !== user.id ||
    typeof row.email !== "string" ||
    row.email.toLowerCase() !== email.toLowerCase() ||
    row.admin_role !== role ||
    row.is_suspended !== false
  ) return null;
  return { id: user.id, email, role: role as AdminRole };
}

async function deniedLogin(request: NextRequest, id: string): Promise<NextResponse> {
  const ipHash = createHmac("sha256", getSessionSecret())
    .update(request.headers.get("x-forwarded-for") ?? "local-development")
    .digest("hex");
  await recordAudit(null, "admin.login", "admin_account", null, "denied", { source_ip_hash: ipHash }, id);
  return response({ error: "The sign-in details are invalid or the account is not authorized." }, 401);
}

async function beginLogin(request: NextRequest): Promise<NextResponse> {
  const checked = loginSchema.safeParse(await readLimitedJson(request, 16 * 1024));
  if (!checked.success) return response({ error: "Enter a valid email address and password." }, 422);

  const supabase = createPublicSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword(checked.data);
  if (error) {
    if (error.status && [400, 401, 403].includes(error.status)) {
      return deniedLogin(request, requestIdentifier(request));
    }
    if (error.status === 429) return response({ error: "Too many sign-in attempts. Try again later." }, 429);
    throw new SupabaseAdminError("Supabase authentication is temporarily unavailable.", 503);
  }
  if (!data.session || !data.user) return deniedLogin(request, requestIdentifier(request));
  const identity = await findActiveAdmin(data.user);
  if (!identity) return deniedLogin(request, requestIdentifier(request));

  const { data: factorData, error: factorError } = await supabase.auth.mfa.listFactors();
  if (factorError) throw new SupabaseAdminError("Multi-factor authentication is unavailable.", 503);
  const verifiedFactors = [...factorData.totp, ...factorData.phone]
    .filter((factor) => factor.status === "verified");

  if (verifiedFactors.length === 0) {
    for (const factor of [...factorData.totp, ...factorData.phone]) {
      const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (removeError) throw new SupabaseAdminError("Incomplete MFA setup could not be safely reset.", 503);
    }
    const { data: enrolled, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Cyvora Super Admin",
    });
    if (enrollError || !enrolled?.id || !enrolled.totp?.secret || !enrolled.totp.uri) {
      throw new SupabaseAdminError("MFA enrollment could not be started.", 503);
    }
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
      factorId: enrolled.id,
    });
    if (challengeError || !challenge?.id) throw new SupabaseAdminError("MFA challenge could not be started.", 503);
    const pending = pendingFromAuth(
      data.session as AuthSessionData,
      identity,
      "enrollment",
      enrolled.id,
      challenge.id,
      "totp",
      { totpSecret: enrolled.totp.secret, totpUri: enrolled.totp.uri },
    );
    await writeSession(pending);
    await recordAudit(identity, "admin.mfa.enrollment", "admin_account", identity.id, "started", {}, requestIdentifier(request));
    return response({
      status: "enrollment_required",
      secret: enrolled.totp.secret,
      uri: enrolled.totp.uri,
    });
  }

  const factor = verifiedFactors.find((item) => item.factor_type === "totp") ?? verifiedFactors[0];
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId: factor.id,
  });
  if (challengeError || !challenge?.id) throw new SupabaseAdminError("MFA challenge could not be started.", 503);
  await writeSession(pendingFromAuth(
    data.session as AuthSessionData,
    identity,
    "mfa",
    factor.id,
    challenge.id,
    factor.factor_type,
  ));
  await recordAudit(identity, "admin.login.mfa", "admin_account", identity.id, "started", {}, requestIdentifier(request));
  return response({ status: "mfa_required", factorType: factor.factor_type });
}

async function verifyMfa(request: NextRequest): Promise<NextResponse> {
  const checked = codeSchema.safeParse(await readLimitedJson(request, 8 * 1024));
  if (!checked.success) return response({ error: "Enter a valid six-digit authenticator code." }, 422);
  const pending = await readSession();
  if (!pending || pending.kind === "authenticated" || pending.expiresAtPending <= Math.floor(Date.now() / 1000)) {
    return response({ error: "The MFA challenge expired. Sign in again." }, 401);
  }
  const id = requestIdentifier(request);
  const client = await createUserSupabaseClient(pending.accessToken, pending.refreshToken);
  const { data, error } = await client.auth.mfa.verify({
    factorId: pending.factorId,
    challengeId: pending.challengeId,
    code: checked.data.code,
  });
  if (error) {
    if (error.status === 429) return response({ error: "Too many MFA attempts. Try again later." }, 429);
    if (!error.status || ![400, 401, 403, 404].includes(error.status)) {
      throw new SupabaseAdminError("MFA verification is temporarily unavailable.", 503);
    }
    await recordAudit(pending.identity, `admin.mfa.${pending.kind}`, "admin_account", pending.identity.id, "denied", {}, id);
    return response({ error: "The authenticator code was rejected. Try again." }, 401);
  }
  if (!data.access_token || !data.refresh_token || data.user.id !== pending.identity.id) {
    await recordAudit(pending.identity, `admin.mfa.${pending.kind}`, "admin_account", pending.identity.id, "denied", {}, id);
    return response({ error: "The authenticator code was rejected. Try again." }, 401);
  }

  const identity = await findActiveAdmin(data.user);
  if (!identity || identity.id !== pending.identity.id || identity.role !== pending.identity.role) {
    await clearSession();
    return response({ error: "Administrator access is no longer authorized." }, 403);
  }
  const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance.error) throw new SupabaseAdminError("MFA assurance could not be verified.", 503);
  if (assurance.data.currentLevel !== "aal2") {
    return response({ error: "MFA verification was not accepted at the required assurance level." }, 403);
  }

  const active = sessionFromAuth({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: data.expires_in,
    user: data.user,
  }, identity);
  if (pending.kind === "reauth") {
    await recordAudit(identity, "admin.reauthentication", "admin_account", identity.id, "started", { mfa: "verified" }, id);
  } else {
    await recordAudit(identity, "admin.login", "admin_account", identity.id, "started", { mfa: "verified" }, id);
  }
  await writeSession(active);
  await recordAudit(identity, `admin.mfa.${pending.kind}`, "admin_account", identity.id, "succeeded", {}, id);
  await recordAudit(
    identity,
    pending.kind === "reauth" ? "admin.reauthentication" : "admin.login",
    "admin_account",
    identity.id,
    "succeeded",
    { mfa: "verified" },
    id,
  );
  return response({ status: "authenticated", redirectTo: "/" });
}

async function cancelEnrollment(request: NextRequest): Promise<NextResponse> {
  const pending = await readSession();
  if (!pending || pending.kind !== "enrollment") return response({ error: "No enrollment is pending." }, 409);
  const client = await createUserSupabaseClient(pending.accessToken, pending.refreshToken);
  const { error } = await client.auth.mfa.unenroll({ factorId: pending.factorId });
  if (error) throw new SupabaseAdminError("The incomplete MFA factor could not be removed.", 503);
  await recordAudit(pending.identity, "admin.mfa.enrollment.cancelled", "admin_account", pending.identity.id, "succeeded", {}, requestIdentifier(request));
  await clearSession();
  return response({ status: "cancelled", redirectTo: "/login" });
}

async function beginReauthentication(): Promise<NextResponse> {
  const current = await requireAdmin();
  const now = Math.floor(Date.now() / 1000);
  if (current.session.mfaVerifiedAt >= now - 5 * 60) return response({ status: "verified" });
  const client = await createUserSupabaseClient(current.session.accessToken, current.session.refreshToken);
  const { data: factors, error: factorsError } = await client.auth.mfa.listFactors();
  if (factorsError) throw new SupabaseAdminError("MFA factors could not be verified.", 503);
  const verified = [...factors.totp, ...factors.phone].find((factor) => factor.status === "verified");
  if (!verified) throw new AdminAuthError(428, "A verified MFA factor is required.");
  const { data: challenge, error: challengeError } = await client.auth.mfa.challenge({ factorId: verified.id });
  if (challengeError || !challenge?.id) throw new SupabaseAdminError("MFA challenge could not be started.", 503);
  await writeSession(pendingFromAuth(
    {
      access_token: current.session.accessToken,
      refresh_token: current.session.refreshToken,
      expires_at: current.session.expiresAt,
      user: {
        id: current.session.identity.id,
        email: current.session.identity.email,
        email_confirmed_at: new Date().toISOString(),
        app_metadata: { role: current.session.identity.role },
      },
    },
    current.session.identity,
    "reauth",
    verified.id,
    challenge.id,
    verified.factor_type,
    { activeUserId: current.session.identity.id },
  ));
  return response({ status: "challenge_required", factorType: verified.factor_type });
}

async function resetPasswordRequest(request: NextRequest): Promise<NextResponse> {
  const checked = resetRequestSchema.safeParse(await readLimitedJson(request, 8 * 1024));
  if (!checked.success) return response({ status: "sent" });
  const { data } = await supabaseRequest<unknown>("rest/v1/admin_user_directory", {
    serviceRole: true,
    query: new URLSearchParams({
      select: "id,email,admin_role,is_suspended",
      email: `eq.${checked.data.email}`,
      limit: "1",
    }),
  });
  if (Array.isArray(data) && data.length === 1) {
    const row = data[0] as Record<string, unknown>;
    if (typeof row.admin_role === "string" && adminRoles.includes(row.admin_role as AdminRole) && row.is_suspended === false) {
      const client = createPublicSupabaseClient();
      const { error } = await client.auth.resetPasswordForEmail(checked.data.email, {
        redirectTo: `${getAdminOrigin()}/password/reset`,
      });
      if (error) throw new SupabaseAdminError("Password recovery is temporarily unavailable.", 503);
    }
  }
  return response({ status: "sent" });
}

async function completePasswordReset(request: NextRequest): Promise<NextResponse> {
  const checked = resetPasswordSchema.safeParse(await readLimitedJson(request, 24 * 1024));
  if (!checked.success || checked.data.password !== checked.data.passwordConfirmation) {
    return response({ error: "Use a matching password of at least 12 characters." }, 422);
  }
  const client = createPublicSupabaseClient();
  const { data: authData, error: sessionError } = await client.auth.setSession({
    access_token: checked.data.accessToken,
    refresh_token: checked.data.refreshToken,
  });
  if (sessionError) {
    if (sessionError.status && [400, 401, 403].includes(sessionError.status)) {
      return response({ error: "This recovery link is invalid or expired." }, 401);
    }
    throw new SupabaseAdminError("Password recovery is temporarily unavailable.", 503);
  }
  if (!authData.user || !authData.session) return response({ error: "This recovery link is invalid or expired." }, 401);
  const identity = await findActiveAdmin(authData.user);
  if (!identity) return response({ error: "This recovery link is not authorized for an administrator." }, 403);
  const { error } = await client.auth.updateUser({ password: checked.data.password });
  if (error) {
    if (error.status === 400) throw new SupabaseAdminError("The password did not satisfy the configured account policy.", 422);
    if (error.status === 401 || error.status === 403) return response({ error: "This recovery link is invalid or expired." }, 401);
    throw new SupabaseAdminError("The password could not be updated.", 503);
  }
  await recordAudit(identity, "admin.password.reset", "admin_account", identity.id, "succeeded", {}, requestIdentifier(request));
  await clearSession();
  return response({ status: "updated", redirectTo: "/login" });
}

async function logout(request: NextRequest): Promise<NextResponse> {
  const session = await readSession();
  let revoked = true;
  if (session && isAdminSession(session)) {
    const client = await createUserSupabaseClient(session.accessToken, session.refreshToken).catch(() => null);
    if (!client) revoked = false;
    else {
      try {
        const { error } = await client.auth.signOut({ scope: "local" });
        revoked = !error;
      } catch {
        revoked = false;
      }
    }
  }
  await clearSession();
  if (session && isAdminSession(session)) {
    await recordAudit(
      session.identity,
      "admin.logout",
      "admin_account",
      session.identity.id,
      revoked ? "succeeded" : "failed",
      { local_session_cleared: true },
      requestIdentifier(request),
    );
  }
  return response({
    status: revoked ? "signed_out" : "local_session_cleared",
    warning: revoked ? undefined : "Supabase did not confirm sign-out; the local session was cleared.",
    redirectTo: "/login",
  });
}

async function actionHandler(request: NextRequest, action: string): Promise<NextResponse> {
  const rateLimits: Record<string, [number, number]> = {
    login: [5, 15 * 60],
    "mfa-verify": [8, 10 * 60],
    "mfa-enrollment-verify": [8, 10 * 60],
    "mfa-enrollment-cancel": [8, 10 * 60],
    "reauth-verify": [8, 10 * 60],
    "reauth-challenge": [5, 10 * 60],
    "password-reset-request": [3, 60 * 60],
    "password-reset": [5, 60 * 60],
    logout: [30, 60],
  };
  const limit = rateLimits[action];
  if (limit) {
    const result = await enforceRateLimit(request, action, limit[0], limit[1]);
    if (!result.allowed) {
      const limited = response({ error: "Too many attempts. Try again later." }, 429);
      limited.headers.set("Retry-After", String(result.retryAfterSeconds));
      return limited;
    }
  }
  switch (action) {
    case "login": return beginLogin(request);
    case "mfa-verify":
    case "mfa-enrollment-verify":
    case "reauth-verify": return verifyMfa(request);
    case "mfa-enrollment-cancel": return cancelEnrollment(request);
    case "reauth-challenge": return beginReauthentication();
    case "password-reset-request": return resetPasswordRequest(request);
    case "password-reset": return completePasswordReset(request);
    case "logout": return logout(request);
    default: return response({ error: "Unknown authentication action." }, 404);
  }
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    if (request.headers.get("origin") !== getAdminOrigin()) {
      return response({ error: "Request origin was not accepted." }, 403);
    }
    const { action } = await context.params;
    return await actionHandler(request, action);
  } catch (error) {
    if (error instanceof RequestBodyError) return response({ error: error.message }, error.status);
    if (error instanceof AdminAuthError) return response({ error: error.message }, error.status);
    if (error instanceof SupabaseAdminError) {
      return response({ error: error.message }, error.status >= 400 && error.status < 600 ? error.status : 503);
    }
    return response({ error: "The administrator request could not be completed." }, 503);
  }
}
