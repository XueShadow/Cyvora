import "server-only";
import { insertRow } from "@/lib/admin/rest";
import type { AdminRole } from "@/lib/admin/types";

const blockedKey = /password|token|secret|credential|api.?key|service.?role.?key|private.?key|authorization|bearer|jwt|qr/i;

function safeMetadata(input: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (blockedKey.test(key)) continue;
    if (typeof value === "string") output[key] = value.slice(0, 1000);
    else if (typeof value === "number" || typeof value === "boolean" || value === null) output[key] = value;
    else if (Array.isArray(value)) output[key] = value.slice(0, 20).map((item) => {
      if (typeof item === "string") return item.slice(0, 250);
      if (typeof item === "number" || typeof item === "boolean" || item === null) return item;
      return "[omitted]";
    });
  }
  return output;
}

export async function recordAudit(
  actor: { id: string; role: AdminRole } | null,
  action: string,
  targetType: string,
  targetId: string | null,
  outcome: "started" | "succeeded" | "failed" | "denied",
  metadata: Record<string, unknown> = {},
  requestId = crypto.randomUUID(),
): Promise<void> {
  await insertRow("admin_audit_logs", {
    actor_id: actor?.id ?? null,
    actor_role: actor?.role ?? null,
    action,
    target_type: targetType,
    target_id: targetId,
    outcome,
    request_id: requestId,
    metadata: safeMetadata(metadata),
  });
}
