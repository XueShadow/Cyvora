import "server-only";
import { z } from "zod";
import { canRole } from "@/lib/admin/types";
import { recordAudit } from "@/lib/admin/audit";
import { callAdminFunction, insertRow, selectPage, SupabaseAdminError, supabaseRequest, updateRows } from "@/lib/admin/rest";
import type { AdminContext } from "@/lib/admin/auth";

const uuid = z.string().uuid();
const email = z.email().max(254);
const emailConfirmation = z.object({
  email_confirmation: email,
}).strict();
const directorySelect = "id,email,email_confirmed_at,admin_role,is_suspended";
const deletionSelect = "id,target_user_id,requester_id,requester_role,reason,status,reviewed_by,reviewed_at,created_at";
const storageBuckets = [
  "profile-avatars",
  "profile-images",
  "scan-evidence",
  "incident-evidence",
  "security-reports",
  "user-uploads",
] as const;

export class AdminMutationError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AdminMutationError";
  }
}

type DirectoryUser = {
  id: string;
  email: string;
  email_confirmed_at: string | null;
  admin_role: string | null;
  is_suspended: boolean;
};

type DeletionRequest = {
  id: string;
  target_user_id: string;
  requester_id: string;
  requester_role: string;
  reason: string;
  status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

async function getTargetUser(userId: string): Promise<DirectoryUser> {
  if (!uuid.safeParse(userId).success) throw new AdminMutationError(404, "User was not found.");
  const { data } = await selectPage<DirectoryUser>(
    "admin_user_directory",
    { select: directorySelect, id: `eq.${userId}` },
    1,
    1,
  );
  const target = data[0];
  if (!target) throw new AdminMutationError(404, "User was not found.");
  return target;
}

async function getDeletionRequest(requestId: string): Promise<DeletionRequest> {
  if (!uuid.safeParse(requestId).success) throw new AdminMutationError(404, "Deletion request was not found.");
  const { data } = await selectPage<DeletionRequest>(
    "admin_account_deletion_requests",
    { select: deletionSelect, id: `eq.${requestId}` },
    1,
    1,
  );
  const item = data[0];
  if (!item) throw new AdminMutationError(404, "Deletion request was not found.");
  return item;
}

function assertCanManageTarget(context: AdminContext, target: DirectoryUser): void {
  if (
    target.id === context.session.identity.id ||
    (target.admin_role !== null && context.session.identity.role !== "super_admin")
  ) throw new AdminMutationError(403, "This administrator is not allowed to manage the target account.");
}

function assertEmailConfirmation(expected: string, actual: string): void {
  if (expected.toLowerCase() !== actual.trim().toLowerCase()) {
    throw new AdminMutationError(422, "Email confirmation did not match.");
  }
}

async function audit(
  context: AdminContext,
  action: string,
  type: string,
  id: string | null,
  outcome: "started" | "succeeded" | "failed",
  metadata: Record<string, unknown> = {},
  requestId: string,
): Promise<void> {
  await recordAudit(context.session.identity, action, type, id, outcome, metadata, requestId);
}

function failureMetadata(error: unknown): Record<string, unknown> {
  return error instanceof SupabaseAdminError ? { http_status: error.status } : {};
}

async function suspendUser(
  context: AdminContext,
  userId: string,
  body: unknown,
  requestId: string,
): Promise<string> {
  const parsed = emailConfirmation.extend({
    ban_duration: z.enum(["24h", "168h", "720h", "876000h"]),
  }).strict().safeParse(body);
  if (!parsed.success) {
    throw new AdminMutationError(422, "Enter a valid email confirmation and suspension duration.");
  }
  const target = await getTargetUser(userId);
  assertCanManageTarget(context, target);
  assertEmailConfirmation(target.email, parsed.data.email_confirmation);
  const action = "user.suspend";
  await audit(context, action, "user", userId, "started", { duration: parsed.data.ban_duration }, requestId);
  try {
    await supabaseRequest(`auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: "PUT",
      serviceRole: true,
      body: { ban_duration: parsed.data.ban_duration },
    });
  } catch (error) {
    await audit(context, action, "user", userId, "failed", { ...failureMetadata(error), duration: parsed.data.ban_duration }, requestId);
    throw error;
  }
  await audit(context, action, "user", userId, "succeeded", { duration: parsed.data.ban_duration }, requestId);
  return "The account suspension was applied.";
}

async function requestDeletion(
  context: AdminContext,
  userId: string,
  body: unknown,
  requestId: string,
): Promise<string> {
  const parsed = emailConfirmation.extend({
    reason: z.string().trim().min(12).max(500),
  }).strict().safeParse(body);
  if (!parsed.success) throw new AdminMutationError(422, "Provide the matching email and a reason of 12 to 500 characters.");
  const target = await getTargetUser(userId);
  assertCanManageTarget(context, target);
  assertEmailConfirmation(target.email, parsed.data.email_confirmation);
  const deletionId = crypto.randomUUID();
  await audit(context, "user.deletion_request", "user", userId, "started", { workflow_request_id: deletionId }, requestId);
  try {
    await insertRow("admin_account_deletion_requests", {
      id: deletionId,
      target_user_id: userId,
      requester_id: context.session.identity.id,
      requester_role: context.session.identity.role,
      reason: parsed.data.reason,
      status: "pending",
    });
  } catch (error) {
    await audit(context, "user.deletion_request", "user", userId, "failed", { ...failureMetadata(error), workflow_request_id: deletionId }, requestId);
    throw error;
  }
  await audit(context, "user.deletion_request", "user", userId, "succeeded", { workflow_request_id: deletionId }, requestId);
  return "Deletion request recorded for independent review. No account data was deleted.";
}

async function reviewDeletion(
  context: AdminContext,
  requestId: string,
  body: unknown,
  auditId: string,
): Promise<string> {
  const parsed = z.object({
    decision: z.enum(["approved", "rejected"]),
    confirmation: z.enum(["APPROVE", "REJECT"]),
  }).strict().safeParse(body);
  if (!parsed.success || (parsed.data.decision === "approved") !== (parsed.data.confirmation === "APPROVE")) {
    throw new AdminMutationError(422, "Decision and confirmation phrase must match.");
  }
  const item = await getDeletionRequest(requestId);
  if (
    item.status !== "pending" ||
    item.requester_id === context.session.identity.id ||
    item.target_user_id === context.session.identity.id
  ) throw new AdminMutationError(409, "This request is not available for review by this administrator.");

  await audit(context, "user.deletion_request.review", "deletion_request", requestId, "started", { decision: parsed.data.decision }, auditId);
  let rows: { id: string }[];
  try {
    rows = await updateRows<{ id: string }>(
      "admin_account_deletion_requests",
      { id: `eq.${requestId}`, status: "eq.pending" },
      {
        status: parsed.data.decision,
        reviewed_by: context.session.identity.id,
        reviewed_at: new Date().toISOString(),
      },
    );
  } catch (error) {
    await audit(context, "user.deletion_request.review", "deletion_request", requestId, "failed", failureMetadata(error), auditId);
    throw error;
  }
  if (!rows.length) {
    await audit(context, "user.deletion_request.review", "deletion_request", requestId, "failed", {}, auditId);
    throw new AdminMutationError(409, "The request changed before it could be reviewed. Refresh and retry.");
  }
  await audit(context, "user.deletion_request.review", "deletion_request", requestId, "succeeded", { decision: parsed.data.decision }, auditId);
  return `The deletion request was ${parsed.data.decision}.`;
}

async function listStorageObjects(bucket: string, userId: string): Promise<string[]> {
  const directories = [`${userId}/`];
  const visited = new Set<string>();
  const paths: string[] = [];
  let scannedEntries = 0;
  while (directories.length) {
    const prefix = directories.shift();
    if (!prefix || visited.has(prefix)) continue;
    visited.add(prefix);
    for (let offset = 0; ; offset += 100) {
      const { data } = await supabaseRequest<unknown>(`storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        method: "POST",
        serviceRole: true,
        body: { prefix, limit: 100, offset, sortBy: { column: "name", order: "asc" } },
      });
      if (!Array.isArray(data)) throw new AdminMutationError(502, "Storage returned an invalid object listing.");
      for (const raw of data) {
        scannedEntries += 1;
        if (scannedEntries > 100_000) throw new AdminMutationError(413, "Storage cleanup exceeded the safe object limit.");
        if (typeof raw !== "object" || raw === null) throw new AdminMutationError(502, "Storage returned an invalid object listing.");
        const entry = raw as { name?: unknown; id?: unknown; metadata?: unknown };
        if (typeof entry.name !== "string") throw new AdminMutationError(502, "Storage returned an invalid object listing.");
        const name = entry.name.replace(/\/+$/, "");
        if (!name || name === "." || name === ".." || name.includes("/")) {
          throw new AdminMutationError(502, "Storage returned an invalid object path.");
        }
        const path = `${prefix}${name}`;
        if (typeof entry.id === "string" || (typeof entry.metadata === "object" && entry.metadata !== null)) {
          paths.push(path);
          if (paths.length > 100_000) throw new AdminMutationError(413, "Storage cleanup exceeded the safe object limit.");
        } else if (entry.id === null && entry.metadata === null) {
          directories.push(`${path}/`);
        } else {
          throw new AdminMutationError(502, "Storage returned an invalid object listing.");
        }
      }
      if (data.length < 100) break;
    }
  }
  return [...new Set(paths)];
}

async function removeUserStorageObjects(userId: string): Promise<void> {
  if (!uuid.safeParse(userId).success) throw new AdminMutationError(400, "Invalid target account.");
  for (const bucket of storageBuckets) {
    const objects = await listStorageObjects(bucket, userId);
    for (let index = 0; index < objects.length; index += 100) {
      await supabaseRequest(`storage/v1/object/${encodeURIComponent(bucket)}`, {
        method: "DELETE",
        serviceRole: true,
        body: { prefixes: objects.slice(index, index + 100) },
      });
    }
  }
}

async function executeDeletion(
  context: AdminContext,
  requestId: string,
  body: unknown,
  auditId: string,
): Promise<string> {
  const parsed = emailConfirmation.extend({
    confirmation: z.literal("DELETE ACCOUNT"),
  }).strict().safeParse(body);
  if (!parsed.success) throw new AdminMutationError(422, "Enter the target email and type DELETE ACCOUNT.");
  const item = await getDeletionRequest(requestId);
  if (
    item.status !== "approved" ||
    !item.reviewed_by ||
    item.requester_id === context.session.identity.id ||
    item.target_user_id === context.session.identity.id
  ) throw new AdminMutationError(409, "This request is not approved for independent execution.");
  const target = await getTargetUser(item.target_user_id);
  assertEmailConfirmation(target.email, parsed.data.email_confirmation);

  await audit(context, "user.deletion.execute", "user", item.target_user_id, "started", { deletion_request_id: requestId }, auditId);
  let claimed: { id: string }[];
  try {
    claimed = await updateRows<{ id: string }>(
      "admin_account_deletion_requests",
      { id: `eq.${requestId}`, status: "eq.approved" },
      { status: "executing" },
    );
  } catch (error) {
    await audit(context, "user.deletion.execute", "user", item.target_user_id, "failed", { phase: "claim", ...failureMetadata(error), deletion_request_id: requestId }, auditId);
    throw error;
  }
  if (!claimed.length) {
    await audit(context, "user.deletion.execute", "user", item.target_user_id, "failed", { phase: "claim" }, auditId);
    throw new AdminMutationError(409, "The request is no longer approved for execution.");
  }

  let phase: "storage_cleanup" | "auth_deletion" = "storage_cleanup";
  try {
    await removeUserStorageObjects(target.id);
    phase = "auth_deletion";
    await supabaseRequest(`auth/v1/admin/users/${encodeURIComponent(target.id)}`, {
      method: "DELETE",
      serviceRole: true,
    });
  } catch {
    await updateRows("admin_account_deletion_requests", { id: `eq.${requestId}`, status: "eq.executing" }, { status: "failed" });
    await audit(context, "user.deletion.execute", "user", target.id, "failed", { phase, deletion_request_id: requestId }, auditId);
    throw new AdminMutationError(503, phase === "storage_cleanup"
      ? "Storage cleanup failed. The account was not deleted; the request is marked failed."
      : "Supabase did not confirm account deletion; the request is marked failed.");
  }
  let completed: { id: string }[];
  try {
    completed = await updateRows<{ id: string }>(
      "admin_account_deletion_requests",
      { id: `eq.${requestId}`, status: "eq.executing" },
      { status: "completed" },
    );
  } catch (error) {
    await audit(context, "user.deletion.execute", "user", target.id, "failed", { phase: "completion_record", ...failureMetadata(error), deletion_request_id: requestId }, auditId);
    throw new AdminMutationError(503, "The account was deleted, but Supabase did not confirm the workflow status. Follow-up is required.");
  }
  if (!completed.length) {
    await audit(context, "user.deletion.execute", "user", target.id, "failed", { phase: "completion_record", deletion_request_id: requestId }, auditId);
    throw new AdminMutationError(503, "The account was deleted, but Supabase did not confirm the workflow status. Follow-up is required.");
  }
  await audit(context, "user.deletion.execute", "user", target.id, "succeeded", { deletion_request_id: requestId }, auditId);
  return "The independently approved account deletion was completed.";
}

async function assignAdminRole(
  context: AdminContext,
  body: unknown,
  auditId: string,
): Promise<string> {
  const parsed = z.object({
    email,
    email_confirmation: email,
    role: z.enum(["super_admin", "admin", "moderator", "support_admin"]),
  }).strict().safeParse(body);
  if (!parsed.success) throw new AdminMutationError(422, "Provide a valid email, matching confirmation, and administrator role.");
  assertEmailConfirmation(parsed.data.email, parsed.data.email_confirmation);
  const { data } = await selectPage<DirectoryUser>(
    "admin_user_directory",
    { select: directorySelect, email: `eq.${parsed.data.email}` },
    1,
    1,
  );
  const target = data[0];
  if (!target || !target.email_confirmed_at || target.email.toLowerCase() !== parsed.data.email.toLowerCase()) {
    throw new AdminMutationError(404, "No matching verified Supabase account was found.");
  }
  if (target.id === context.session.identity.id) throw new AdminMutationError(403, "Administrators cannot change their own role.");
  await audit(context, "admin.role_change", "admin_account", target.id, "started", { new_role: parsed.data.role }, auditId);
  try {
    await supabaseRequest(`auth/v1/admin/users/${encodeURIComponent(target.id)}`, {
      method: "PUT",
      serviceRole: true,
      body: { app_metadata: { role: parsed.data.role } },
    });
  } catch (error) {
    await audit(context, "admin.role_change", "admin_account", target.id, "failed", { ...failureMetadata(error), new_role: parsed.data.role }, auditId);
    throw error;
  }
  await audit(context, "admin.role_change", "admin_account", target.id, "succeeded", { new_role: parsed.data.role }, auditId);
  return "The server-assigned administrator role was updated.";
}

async function revokeInvitation(context: AdminContext, invitationId: string, body: unknown, auditId: string): Promise<string> {
  if (!uuid.safeParse(invitationId).success || !z.object({ confirmation: z.literal("REVOKE") }).strict().safeParse(body).success) {
    throw new AdminMutationError(422, "Type REVOKE to confirm this action.");
  }
  await audit(context, "family_invitation.revoke", "family_invitation", invitationId, "started", {}, auditId);
  let rows: { id: string }[];
  try {
    rows = await updateRows<{ id: string }>(
      "family_invites",
      { id: `eq.${invitationId}`, accepted_at: "is.null", expires_at: `gt.${new Date().toISOString()}` },
      { expires_at: new Date().toISOString() },
    );
  } catch (error) {
    await audit(context, "family_invitation.revoke", "family_invitation", invitationId, "failed", failureMetadata(error), auditId);
    throw error;
  }
  if (!rows.length) {
    await audit(context, "family_invitation.revoke", "family_invitation", invitationId, "failed", {}, auditId);
    throw new AdminMutationError(409, "This invitation is accepted, expired, or unavailable.");
  }
  await audit(context, "family_invitation.revoke", "family_invitation", invitationId, "succeeded", {}, auditId);
  return "The pending invitation was revoked.";
}

async function intelligenceAction(
  context: AdminContext,
  action: string,
  body: unknown,
  auditId: string,
): Promise<string> {
  const base = { submission_id: uuid };
  let schema: z.ZodType;
  let edgeBody: Record<string, unknown>;
  let targetType = "submission";
  let targetId: string;
  let permission: "intelligence.review" | "intelligence.manage";

  if (action === "review") {
    schema = z.object({
      ...base,
      decision: z.enum(["verified_scam", "verified_legitimate", "rejected", "disputed"]),
      verification_method: z.enum(["official_source", "direct_contact", "law_enforcement", "independent_fact_check", "other"]),
      evidence_reference: z.string().trim().min(12).max(2000),
      notes: z.string().max(1000).optional(),
    }).strict();
    permission = "intelligence.review";
  } else if (action === "resolve-dispute") {
    schema = z.object({
      ...base,
      decision: z.enum(["verified_scam", "verified_legitimate"]),
      evidence_reference: z.string().trim().min(12).max(2000),
      confirmation: z.literal("RESOLVE"),
    }).strict();
    permission = "intelligence.manage";
  } else {
    schema = z.object({
      dataset_version_id: uuid,
      confirmation: z.enum(["EVALUATE", "RELEASE"]),
    }).strict();
    permission = "intelligence.manage";
    targetType = "dataset_version";
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminMutationError(422, "The trusted-intelligence action contains invalid fields.");
  const data = parsed.data as Record<string, unknown>;
  if (action === "review") {
    targetId = data.submission_id as string;
    edgeBody = { action: "review_example", ...data };
  } else if (action === "resolve-dispute") {
    targetId = data.submission_id as string;
    edgeBody = {
      action: "resolve_dispute",
      submission_id: data.submission_id,
      decision: data.decision,
      evidence_reference: data.evidence_reference,
    };
  } else {
    targetId = data.dataset_version_id as string;
    edgeBody = {
      action: action === "evaluate-dataset" ? "evaluate_dataset" : "release_dataset",
      dataset_version_id: targetId,
    };
    if (data.confirmation !== (action === "evaluate-dataset" ? "EVALUATE" : "RELEASE")) {
      throw new AdminMutationError(422, `Type ${action === "evaluate-dataset" ? "EVALUATE" : "RELEASE"} to confirm.`);
    }
  }
  if (!canRole(context.session.identity.role, permission)) throw new AdminMutationError(403, "This action is not permitted.");

  const auditAction = `intelligence.${action.replaceAll("-", "_")}`;
  await audit(context, auditAction, targetType, targetId, "started", {}, auditId);
  let result: { message?: string };
  try {
    result = await callAdminFunction("scam-intelligence", edgeBody, context.accessToken);
  } catch {
    await audit(context, auditAction, targetType, targetId, "failed", {}, auditId);
    throw new AdminMutationError(502, "The trusted-intelligence service rejected the action.");
  }
  await audit(context, auditAction, targetType, targetId, "succeeded", {
    ...(action === "review" && typeof data.decision === "string" ? { decision: data.decision } : {}),
  }, auditId);
  return typeof result.message === "string" ? result.message : "The trusted-intelligence action completed.";
}

export async function executeAdminMutation(
  context: AdminContext,
  segments: string[],
  body: unknown,
  requestId: string,
): Promise<string> {
  if (segments.length === 3 && segments[0] === "users" && segments[2] === "suspend") {
    return suspendUser(context, segments[1], body, requestId);
  }
  if (segments.length === 3 && segments[0] === "users" && segments[2] === "reactivate") {
    const parsed = emailConfirmation.strict().safeParse(body);
    if (!parsed.success) throw new AdminMutationError(422, "Enter the matching account email.");
    const target = await getTargetUser(segments[1]);
    assertCanManageTarget(context, target);
    assertEmailConfirmation(target.email, parsed.data.email_confirmation);
    await audit(context, "user.reactivate", "user", segments[1], "started", {}, requestId);
    try {
      await supabaseRequest(`auth/v1/admin/users/${encodeURIComponent(segments[1])}`, {
        method: "PUT", serviceRole: true, body: { ban_duration: "none" },
      });
    } catch (error) {
      await audit(context, "user.reactivate", "user", segments[1], "failed", failureMetadata(error), requestId);
      throw error;
    }
    await audit(context, "user.reactivate", "user", segments[1], "succeeded", {}, requestId);
    return "The account was reactivated.";
  }
  if (segments.length === 3 && segments[0] === "users" && segments[2] === "deletion-requests") {
    return requestDeletion(context, segments[1], body, requestId);
  }
  if (segments.length === 3 && segments[0] === "deletion-requests" && segments[2] === "review") {
    return reviewDeletion(context, segments[1], body, requestId);
  }
  if (segments.length === 3 && segments[0] === "deletion-requests" && segments[2] === "execute") {
    return executeDeletion(context, segments[1], body, requestId);
  }
  if (segments.length === 3 && segments[0] === "family-invitations" && segments[2] === "revoke") {
    return revokeInvitation(context, segments[1], body, requestId);
  }
  if (segments.length === 2 && segments[0] === "intelligence" && ["review", "resolve-dispute", "evaluate-dataset", "release-dataset"].includes(segments[1])) {
    return intelligenceAction(context, segments[1], body, requestId);
  }
  if (segments.length === 2 && segments[0] === "admins" && segments[1] === "role") {
    return assignAdminRole(context, body, requestId);
  }
  throw new AdminMutationError(404, "Administrator action was not found.");
}

export function permissionForMutation(segments: string[]) {
  if (segments[0] === "users" && segments[2] === "suspend") return { permission: "users.manage" as const, sensitive: true };
  if (segments[0] === "users" && segments[2] === "reactivate") return { permission: "users.manage" as const, sensitive: true };
  if (segments[0] === "users" && segments[2] === "deletion-requests") return { permission: "users.delete.request" as const, sensitive: true };
  if (segments[0] === "deletion-requests" && segments[2] === "review") return { permission: "users.delete.review" as const, sensitive: true };
  if (segments[0] === "deletion-requests" && segments[2] === "execute") return { permission: "users.delete.review" as const, sensitive: true };
  if (segments[0] === "family-invitations" && segments[2] === "revoke") return { permission: "families.invites.revoke" as const, sensitive: true };
  if (segments[0] === "intelligence" && segments[1] === "review") return { permission: "intelligence.review" as const, sensitive: true };
  if (segments[0] === "intelligence" && ["resolve-dispute", "evaluate-dataset", "release-dataset"].includes(segments[1])) return { permission: "intelligence.manage" as const, sensitive: true };
  if (segments[0] === "admins" && segments[1] === "role") return { permission: "admins.manage" as const, sensitive: true };
  return null;
}
