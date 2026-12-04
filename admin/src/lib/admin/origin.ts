import "server-only";
import type { NextRequest } from "next/server";
import { getAdminOrigin } from "@/lib/admin/env";

export function hasTrustedOrigin(request: NextRequest): boolean {
  const expected = getAdminOrigin();
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === expected;
  } catch {
    return false;
  }
}
