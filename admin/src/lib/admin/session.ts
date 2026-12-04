import "server-only";
import { cookies } from "next/headers";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";
import { getSessionSecret } from "@/lib/admin/env";
import type { AdminSession, PendingSession } from "@/lib/admin/types";

const SESSION_COOKIE = process.env.NODE_ENV === "production"
  ? "__Host-cyvora_admin_session"
  : "cyvora_admin_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60;

const roleSchema = z.enum(["super_admin", "admin", "moderator", "support_admin"]);
const identitySchema = z.object({
  id: z.string().uuid(),
  email: z.email(),
  role: roleSchema,
});
const tokenSessionSchema = z.object({
  accessToken: z.string().min(1).max(8192),
  refreshToken: z.string().min(1).max(8192),
  expiresAt: z.number().int().positive(),
  identity: identitySchema,
});
const activeSessionSchema = tokenSessionSchema.extend({
  kind: z.literal("authenticated"),
  mfaVerifiedAt: z.number().int().positive(),
});
const pendingSessionSchema = tokenSessionSchema.extend({
  kind: z.enum(["mfa", "enrollment", "reauth"]),
  factorId: z.string().min(1).max(255),
  challengeId: z.string().min(1).max(255),
  factorType: z.enum(["totp", "phone"]),
  expiresAtPending: z.number().int().positive(),
  totpSecret: z.string().max(512).optional(),
  totpUri: z.string().max(2048).optional(),
  activeUserId: z.string().uuid().optional(),
});

export async function readSession(): Promise<AdminSession | PendingSession | null> {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!cookie) return null;
  try {
    const { payload } = await jwtDecrypt(cookie, getSessionSecret(), {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      clockTolerance: 5,
    });
    const parsed = payload.kind === "authenticated"
      ? activeSessionSchema.safeParse(payload)
      : pendingSessionSchema.safeParse(payload);
    if (!parsed.success) return null;
    if (parsed.data.expiresAt <= Math.floor(Date.now() / 1000)) return null;
    if (
      parsed.data.kind !== "authenticated" &&
      parsed.data.expiresAtPending <= Math.floor(Date.now() / 1000)
    ) return null;
    return parsed.data as AdminSession | PendingSession;
  } catch {
    return null;
  }
}

export async function writeSession(
  session: AdminSession | PendingSession,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const tokenTtl = Math.max(0, session.expiresAt - now);
  const pendingTtl = session.kind === "authenticated"
    ? SESSION_MAX_AGE_SECONDS
    : Math.max(0, session.expiresAtPending - now);
  const maxAge = Math.min(SESSION_MAX_AGE_SECONDS, tokenTtl, pendingTtl);
  if (maxAge <= 0) throw new Error("Cannot store an expired admin session.");

  const encrypted = await new EncryptJWT(session)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .encrypt(getSessionSecret());

  (await cookies()).set(SESSION_COOKIE, encrypted, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge,
    priority: "high",
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
    priority: "high",
  });
}
