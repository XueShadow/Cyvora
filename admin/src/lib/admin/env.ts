import "server-only";
import { z } from "zod";

const urlSchema = z.string().url().refine((value) => {
  const parsed = new URL(value);
  return (
    !parsed.username &&
    !parsed.password &&
    parsed.pathname === "/" &&
    !parsed.search &&
    !parsed.hash &&
    (parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  );
}, "Supabase URL must use HTTPS outside localhost.");

export class AdminConfigurationError extends Error {
  constructor(message = "The Super Admin server configuration is incomplete.") {
    super(message);
    this.name = "AdminConfigurationError";
  }
}

export function getSupabaseConfig() {
  const parsed = z.object({
    url: urlSchema,
    anonKey: z.string().min(1),
    serviceRoleKey: z.string().min(1),
  }).safeParse({
    url: process.env.SUPABASE_URL,
    anonKey: process.env.SUPABASE_ANON_KEY,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  });
  if (!parsed.success) throw new AdminConfigurationError();
  return parsed.data;
}

export function getSessionSecret(): Uint8Array {
  const value = process.env.ADMIN_SESSION_SECRET?.trim();
  if (!value) throw new AdminConfigurationError("ADMIN_SESSION_SECRET is not configured.");
  const key = Buffer.from(value, "base64");
  if (key.byteLength !== 32) {
    throw new AdminConfigurationError("ADMIN_SESSION_SECRET must decode to exactly 32 bytes.");
  }
  return new Uint8Array(key);
}

export function getAdminOrigin(): string {
  const value = process.env.ADMIN_ORIGIN?.trim();
  if (!value) throw new AdminConfigurationError("ADMIN_ORIGIN is not configured.");
  try {
    const url = new URL(value);
    if (
      url.origin !== value.replace(/\/+$/, "") ||
      (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
    ) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new AdminConfigurationError("ADMIN_ORIGIN must be a clean HTTPS origin.");
  }
}
