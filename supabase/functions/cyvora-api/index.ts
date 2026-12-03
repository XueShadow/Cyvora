import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {
  isValidFutureExpiration,
  isValidVersion,
} from "../_shared/cyvora-validation.ts";
import { mfaBlockReason } from "../_shared/mfa-auth.ts";
import { readJsonObjectBody } from "../_shared/request-body.ts";

const privacyConsentKeys = ["terms_of_service", "privacy_policy"];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname.length > 0 &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > maxLength || /[\u0000-\u001f\u007f]/.test(text)) {
    return null;
  }
  return text;
}

function safeVersion(value: unknown, maxLength: number): string | null {
  const version = safeText(value, maxLength);
  return version && isValidVersion(version, maxLength)
    ? version
    : null;
}

function writeActionErrorResponse(
  error: { code?: string; message?: string },
  genericMessage: string,
  conflictMessage = "The request conflicts with an existing record.",
) {
  if (
    error.code === "P0001" &&
    error.message === "cyvora_api_rate_limit_exceeded"
  ) {
    return jsonResponse(429, { error: "Too many requests. Try again later." });
  }
  if (
    error.code === "23514" &&
    error.message === "cyvora_device_limit_reached"
  ) {
    return jsonResponse(409, { error: "The device limit has been reached." });
  }
  if (error.code === "23505") {
    return jsonResponse(409, { error: conflictMessage });
  }
  return jsonResponse(500, { error: genericMessage });
}

async function handleRequest(request: Request) {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey =
    Deno.env.get("SUPABASE_ANON_KEY") ??
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const authorization = request.headers.get("Authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!supabaseUrl || !anonKey) {
    return jsonResponse(500, { error: "Backend is not configured." });
  }
  if (!accessToken) {
    return jsonResponse(401, { error: "Sign in to continue." });
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser(accessToken);
  if (authError || !user) {
    return jsonResponse(401, { error: "Your session is invalid or expired." });
  }
  const mfaBlock = mfaBlockReason(user, accessToken);
  if (mfaBlock) {
    return jsonResponse(403, {
      error: mfaBlock === "enrollment_required"
        ? "Enroll a verified authenticator before using this action."
        : "Complete two-factor authentication before using this action.",
    });
  }

  const parsedBody = await readJsonObjectBody(request, 32 * 1024);
  if (!parsedBody.ok) {
    return jsonResponse(parsedBody.status, { error: parsedBody.error });
  }
  const body = parsedBody.value;
  const action = safeText(body.action, 80);
  if (!action) {
    return jsonResponse(400, { error: "Choose a valid action." });
  }

  try {
    if (action === "create_scan") {
      const type = safeText(body.type, 16)?.toLowerCase();
      const input = typeof body.input === "string" ? body.input.trim() : "";
      const useAi = body.useAi ?? false;
      const useUrlReputation = body.useUrlReputation ?? false;
      const idempotencyKey = body.idempotencyKey ?? crypto.randomUUID();
      if (
        !type ||
        !["message", "url", "screenshot"].includes(type) ||
        !input ||
        input.length > (type === "url" ? 2048 : 5000) ||
        /[\u0000-\u001f\u007f]/.test(input) ||
        (type === "url" && !isValidHttpUrl(input)) ||
        typeof useAi !== "boolean" ||
        typeof useUrlReputation !== "boolean" ||
        (useUrlReputation && type !== "url") ||
        !isUuid(idempotencyKey)
      ) {
        return jsonResponse(400, { error: "Scan details are invalid." });
      }

      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceRoleKey) {
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data, error } = await serviceClient.rpc("enqueue_full_scan_job", {
        target_user_id: user.id,
        target_scan_type: type,
        target_input: input,
        target_use_ai: useAi,
        target_use_url_reputation: useUrlReputation,
        target_idempotency_key: idempotencyKey,
      });
      if (error || !isRecord(data) || typeof data.status !== "string") {
        console.error("Cyvora API: scan job could not be queued.", error?.code);
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      if (data.status === "invalid") {
        return jsonResponse(400, { error: "Scan details are invalid." });
      }
      if (data.status === "conflict") {
        return jsonResponse(409, {
          error: "This idempotency key was already used for different scan content.",
        });
      }
      if (data.status === "daily_limit" || data.status === "ai_rate_limited") {
        return jsonResponse(429, { error: "The scan request limit has been reached." });
      }
      if (data.status === "concurrency_limited") {
        return jsonResponse(409, { error: "Too many scans are already queued." });
      }
      if (data.status === "failed" || data.status === "cancelled") {
        return jsonResponse(409, {
          error: "This scan request has ended. Use a new idempotency key to retry.",
        });
      }
      if (
        !["queued", "running", "completed"].includes(data.status) ||
        !isUuid(data.job_id)
      ) {
        console.error("Cyvora API: scan job response was invalid.");
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      return jsonResponse(202, {
        job_id: data.job_id,
        status: data.status,
        duplicate: data.duplicate === true,
        idempotency_key: idempotencyKey,
      });
    }

    if (action === "get_scan_job") {
      if (!isUuid(body.jobId)) {
        return jsonResponse(400, { error: "Choose a valid scan job." });
      }
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceRoleKey) {
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data, error } = await serviceClient.rpc("get_my_full_scan_job", {
        target_user_id: user.id,
        target_job_id: body.jobId,
      });
      if (error) {
        console.error("Cyvora API: scan job status could not be loaded.", error.code);
        return jsonResponse(503, { error: "Scan job status could not be loaded." });
      }
      if (!isRecord(data) || typeof data.status !== "string") {
        return jsonResponse(404, { error: "Scan job not found." });
      }
      return jsonResponse(200, {
        job_id: data.job_id,
        status: data.status,
        scan_id: data.scan_id,
        error_code: data.error_code,
        created_at: data.created_at,
        started_at: data.started_at,
        completed_at: data.completed_at,
      });
    }

    if (action === "cancel_scan") {
      if (!isUuid(body.jobId)) {
        return jsonResponse(400, { error: "Choose a valid scan job." });
      }
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceRoleKey) {
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data, error } = await serviceClient.rpc("cancel_full_scan_job", {
        target_user_id: user.id,
        target_job_id: body.jobId,
      });
      if (error) {
        console.error("Cyvora API: scan job could not be cancelled.", error.code);
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      if (data === "NOT_FOUND") {
        return jsonResponse(404, { error: "Scan job not found." });
      }
      if (data === "TOO_LATE") {
        return jsonResponse(409, { error: "A scan that has started cannot be cancelled." });
      }
      if (data !== "CANCELLED") {
        return jsonResponse(503, { error: "The scan queue is unavailable." });
      }
      return jsonResponse(200, { job_id: body.jobId, status: "cancelled" });
    }

    if (action === "get_dashboard") {
      const [profile, settings, devices, scans, alerts, incidents] =
        await Promise.all([
          userClient.from("profiles").select(
            "user_id, first_name, last_name, updated_at",
          ).eq("user_id", user.id).maybeSingle(),
          userClient.from("user_settings").select(
            "share_protection_status, share_scan_results, share_security_alerts, family_activity_notifications, push_notifications_enabled, scan_history_retention_days, updated_at",
          ).eq("user_id", user.id).maybeSingle(),
          userClient.from("user_devices").select(
            "id, platform, device_identifier, application_version, enrollment_status, last_synchronized_at, created_at",
          ).eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
          userClient.from("scans").select(
            "id, scan_type, status, risk_score, risk_level, confidence, verdict, started_at, completed_at, created_at",
          ).eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
          userClient.from("security_alerts").select(
            "id, alert_type, safe_summary, severity, read_at, delivery_status, created_at",
          ).eq("recipient_user_id", user.id).order("created_at", { ascending: false }).limit(30),
          userClient.from("incidents").select(
            "id, title, category, severity, status, created_at, updated_at",
          ).eq("owner_user_id", user.id).order("created_at", { ascending: false }).limit(20),
        ]);

      for (const result of [profile, settings, devices, scans, alerts, incidents]) {
        if (result.error) {
          console.error("Cyvora API: dashboard query failed.", result.error.code);
          return jsonResponse(500, { error: "Dashboard data could not be loaded." });
        }
      }
      return jsonResponse(200, {
        profile: profile.data,
        settings: settings.data,
        devices: devices.data ?? [],
        scans: scans.data ?? [],
        alerts: alerts.data ?? [],
        incidents: incidents.data ?? [],
      });
    }

    if (action === "update_profile") {
      const firstName = safeText(body.firstName, 80);
      const lastName = safeText(body.lastName, 80);
      if (firstName === null || lastName === null) {
        return jsonResponse(400, { error: "Provide valid first and last names." });
      }
      const { error } = await userClient.from("profiles").update({
        first_name: firstName,
        last_name: lastName,
      }).eq("user_id", user.id);
      if (error) {
        return jsonResponse(500, { error: "Profile could not be updated." });
      }
      return jsonResponse(200, { message: "Profile updated." });
    }

    if (action === "upsert_device") {
      const platform = safeText(body.platform, 16)?.toUpperCase();
      const deviceIdentifier = safeText(body.deviceIdentifier, 256);
      const applicationVersion = safeText(body.applicationVersion, 80);
      if (
        !platform ||
        !["ANDROID", "IOS", "WEB", "DESKTOP", "OTHER"].includes(platform) ||
        !deviceIdentifier ||
        (
          body.applicationVersion !== undefined &&
          body.applicationVersion !== null &&
          (
            typeof body.applicationVersion !== "string" ||
            body.applicationVersion.length > 80 ||
            /[\u0000-\u001f\u007f]/.test(body.applicationVersion)
          )
        )
      ) {
        return jsonResponse(400, { error: "Device details are invalid." });
      }
      const { data, error } = await userClient.from("user_devices").upsert({
        user_id: user.id,
        platform,
        device_identifier: deviceIdentifier,
        application_version: applicationVersion,
        enrollment_status: "ENROLLED",
        last_synchronized_at: new Date().toISOString(),
      }, { onConflict: "user_id,device_identifier" }).select(
        "id, platform, device_identifier, application_version, enrollment_status, last_synchronized_at",
      ).maybeSingle();
      if (error) {
        return writeActionErrorResponse(
          error,
          "Device could not be enrolled.",
        );
      }
      return jsonResponse(200, { device: data });
    }

    if (action === "revoke_device") {
      if (!isUuid(body.deviceId)) {
        return jsonResponse(400, { error: "Choose a valid device." });
      }
      const { error } = await userClient.from("user_devices").update({
        enrollment_status: "REVOKED",
      }).eq("id", body.deviceId).eq("user_id", user.id);
      if (error) {
        return jsonResponse(500, { error: "Device could not be revoked." });
      }
      return jsonResponse(200, { message: "Device revoked." });
    }

    if (action === "mark_alert_read") {
      if (!isUuid(body.alertId)) {
        return jsonResponse(400, { error: "Choose a valid alert." });
      }
      const { error } = await userClient.from("security_alerts").update({
        read_at: new Date().toISOString(),
      }).eq("id", body.alertId).eq("recipient_user_id", user.id);
      if (error) {
        return jsonResponse(500, { error: "Alert could not be updated." });
      }
      return jsonResponse(200, { message: "Alert marked as read." });
    }

    if (action === "grant_privacy_consent") {
      const consentKey = safeText(body.consentKey, 80);
      const consentVersion = safeVersion(body.consentVersion, 40);
      if (
        !consentKey ||
        !privacyConsentKeys.includes(consentKey) ||
        !consentVersion ||
        typeof body.granted !== "boolean"
      ) {
        return jsonResponse(400, { error: "Consent details are invalid." });
      }
      const granted = body.granted;
      const { error } = await userClient.from("privacy_consents").insert({
        user_id: user.id,
        consent_key: consentKey,
        consent_version: consentVersion,
        granted,
        granted_at: granted ? new Date().toISOString() : null,
        withdrawn_at: granted ? null : new Date().toISOString(),
      });
      if (error) {
        return writeActionErrorResponse(
          error,
          "Consent could not be saved.",
        );
      }
      return jsonResponse(200, { message: "Consent preference saved." });
    }

    if (action === "request_data_export") {
      const { data, error } = await userClient.from("data_export_requests").insert({
        user_id: user.id,
        status: "PENDING",
      }).select("id,status,requested_at").maybeSingle();
      if (error) {
        return writeActionErrorResponse(
          error,
          "Export request could not be created.",
          "A pending export request already exists.",
        );
      }
      return jsonResponse(200, { request: data });
    }

    if (action === "request_data_deletion") {
      if (
        body.reason !== undefined &&
        body.reason !== null &&
        (
          typeof body.reason !== "string" ||
          body.reason.length > 500 ||
          /[\u0000-\u001f\u007f]/.test(body.reason)
        )
      ) {
        return jsonResponse(400, { error: "Deletion request details are invalid." });
      }
      const reason = safeText(body.reason, 500);
      const { data, error } = await userClient.from("data_deletion_requests").insert({
        user_id: user.id,
        status: "PENDING",
        reason,
      }).select("id,status,requested_at").maybeSingle();
      if (error) {
        return writeActionErrorResponse(
          error,
          "Deletion request could not be created.",
          "A pending deletion request already exists.",
        );
      }
      return jsonResponse(200, { request: data });
    }

    if (action === "create_incident") {
      const title = safeText(body.title, 160);
      const category = safeText(body.category, 80);
      if (
        body.description !== undefined &&
        body.description !== null &&
        (
          typeof body.description !== "string" ||
          body.description.length > 5000 ||
          body.description.includes("\u0000")
        )
      ) {
        return jsonResponse(400, { error: "Incident details are invalid." });
      }
      const description = typeof body.description === "string"
        ? body.description.trim() || null
        : null;
      const severity = safeText(body.severity, 16)?.toUpperCase();
      if (
        !title ||
        !category ||
        !severity ||
        !["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(severity)
      ) {
        return jsonResponse(400, { error: "Incident details are invalid." });
      }
      const { data, error } = await userClient.from("incidents").insert({
        owner_user_id: user.id,
        title,
        description,
        category,
        severity,
        status: "OPEN",
      }).select("id,title,category,severity,status,created_at").maybeSingle();
      if (error) {
        return writeActionErrorResponse(
          error,
          "Incident could not be created.",
        );
      }
      return jsonResponse(200, { incident: data });
    }

    if (action === "get_incidents") {
      const { data, error } = await userClient.from("incidents").select(
        "id,title,description,category,severity,status,created_at,updated_at,resolved_at",
      ).eq("owner_user_id", user.id).order("created_at", { ascending: false }).limit(50);
      if (error) {
        return jsonResponse(500, { error: "Incidents could not be loaded." });
      }
      return jsonResponse(200, { incidents: data ?? [] });
    }

    if (action === "get_scan") {
      if (!isUuid(body.scanId)) {
        return jsonResponse(400, { error: "Choose a valid scan." });
      }
      const [scan, modules, recommendations] = await Promise.all([
        userClient.from("scans").select(
          "id,scan_type,target_reference,status,risk_score,risk_level,confidence,verdict,engine_version,rules_version,scoring_version,module_total,modules_completed,modules_failed,modules_skipped,modules_unsupported,failure_summary,started_at,completed_at,duration_ms,created_at,updated_at",
        ).eq("id", body.scanId).eq("user_id", user.id).maybeSingle(),
        userClient.from("scan_modules").select(
          "id,module_key,status,started_at,completed_at,failure_summary",
        ).eq("scan_id", body.scanId).order("module_key"),
        userClient.from("scan_recommendations").select(
          "id,recommendation,priority,dismissed_at,created_at",
        ).eq("scan_id", body.scanId).order("created_at"),
      ]);
      if (scan.error || modules.error || recommendations.error) {
        return jsonResponse(500, { error: "Scan status could not be loaded." });
      }
      if (!scan.data) {
        return jsonResponse(404, { error: "Scan was not found." });
      }
      return jsonResponse(200, {
        scan: scan.data,
        modules: modules.data ?? [],
        recommendations: recommendations.data ?? [],
      });
    }

    if (action === "register_notification_device") {
      const platform = safeText(body.platform, 16)?.toUpperCase();
      const pushToken = safeText(body.pushToken, 4096);
      if (
        !platform ||
        !["ANDROID", "IOS", "WEB"].includes(platform) ||
        !pushToken
      ) {
        return jsonResponse(400, { error: "Notification device details are invalid." });
      }
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(pushToken),
      );
      const pushTokenHash = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      const { data, error } = await userClient.from("notification_devices").upsert({
        user_id: user.id,
        platform,
        push_token_hash: pushTokenHash,
        enabled: true,
        last_seen_at: new Date().toISOString(),
      }, { onConflict: "user_id,push_token_hash" }).select(
        "id,platform,enabled,last_seen_at",
      ).maybeSingle();
      if (error) {
        return writeActionErrorResponse(
          error,
          "Notification device could not be registered.",
        );
      }
      return jsonResponse(200, { device: data });
    }

    if (action === "get_family") {
      const { data: membership, error: membershipError } = await userClient
        .from("family_members")
        .select("family_id,role")
        .eq("user_id", user.id)
        .maybeSingle();
      if (membershipError) {
        return jsonResponse(500, { error: "Family membership could not be loaded." });
      }
      if (!membership) {
        return jsonResponse(200, { family: null, members: [], invitations: [] });
      }
      const [family, members, invitations] = await Promise.all([
        userClient.from("families").select(
          "id,name,owner_id,share_reports,created_at",
        ).eq("id", membership.family_id).maybeSingle(),
        userClient.from("family_members").select(
          "family_id,user_id,role,joined_at",
        ).eq("family_id", membership.family_id),
        userClient.from("family_invites").select(
          "id,family_id,invited_email,created_at,expires_at,accepted_at",
        ).eq("family_id", membership.family_id).is("accepted_at", null),
      ]);
      if (family.error || members.error || invitations.error) {
        return jsonResponse(500, { error: "Family data could not be loaded." });
      }
      return jsonResponse(200, {
        family: family.data,
        members: members.data ?? [],
        invitations: invitations.data ?? [],
        membership,
      });
    }

    if (action === "create_family") {
      const name = safeText(body.name, 80);
      if (
        !name ||
        (
          body.shareReports !== undefined &&
          typeof body.shareReports !== "boolean"
        )
      ) {
        return jsonResponse(400, { error: "Family details are invalid." });
      }
      const { data: existing, error: existingError } = await userClient
        .from("family_members")
        .select("family_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (existingError) {
        return jsonResponse(500, { error: "Family membership could not be checked." });
      }
      if (existing) {
        return jsonResponse(409, { error: "You already belong to a family group." });
      }
      const { data, error } = await userClient.from("families").insert({
        name,
        owner_id: user.id,
        share_reports: body.shareReports === true,
      }).select("id,name,owner_id,share_reports,created_at").maybeSingle();
      if (error) {
        return jsonResponse(500, { error: "Family could not be created." });
      }
      return jsonResponse(200, { family: data });
    }

    if (action === "remove_family_member") {
      if (!isUuid(body.memberUserId)) {
        return jsonResponse(400, { error: "Choose a valid family member." });
      }
      const { data: family, error: familyError } = await userClient
        .from("families")
        .select("id")
        .eq("owner_id", user.id)
        .maybeSingle();
      if (familyError) {
        return jsonResponse(500, { error: "Family ownership could not be checked." });
      }
      if (!family) {
        return jsonResponse(403, { error: "Only the family owner can remove members." });
      }
      if (body.memberUserId === user.id) {
        return jsonResponse(400, { error: "You cannot remove yourself with this action." });
      }
      const { error } = await userClient.from("family_members")
        .delete()
        .eq("family_id", family.id)
        .eq("user_id", body.memberUserId);
      if (error) {
        return jsonResponse(500, { error: "Family member could not be removed." });
      }
      return jsonResponse(200, { message: "Family member removed." });
    }

    if (action === "grant_family_consent") {
      if (!isUuid(body.familyId) || !isUuid(body.memberUserId)) {
        return jsonResponse(400, { error: "Consent details are invalid." });
      }
      const consentType = safeText(body.consentType, 80)?.toUpperCase();
      const policyVersion = safeVersion(body.policyVersion, 40);
      const hasExpiration = Object.prototype.hasOwnProperty.call(
        body,
        "expiresAt",
      );
      let expiresAt: string | null = null;
      if (hasExpiration) {
        if (!isValidFutureExpiration(body.expiresAt)) {
          return jsonResponse(400, { error: "Consent details are invalid." });
        }
        expiresAt = body.expiresAt;
      }
      const validConsentTypes = [
        "SECURITY_ALERT_SHARING", "DEVICE_STATUS_SHARING",
        "SCAN_SUMMARY_SHARING", "BREACH_ALERT_SHARING", "REPORT_SHARING",
        "LOCATION_SHARING", "CHECKIN_SHARING", "DEVICE_MONITORING",
        "PARENTAL_POLICY",
      ];
      if (
        !consentType ||
        !validConsentTypes.includes(consentType) ||
        !policyVersion
      ) {
        return jsonResponse(400, { error: "Consent details are invalid." });
      }
      if (body.memberUserId !== user.id) {
        return jsonResponse(403, {
          error: "Members must grant their own family consent.",
        });
      }
      const { data, error } = await userClient.from("family_consents").insert({
        family_id: body.familyId,
        member_user_id: user.id,
        consent_type: consentType,
        policy_version: policyVersion,
        status: "GRANTED",
        granted_at: new Date().toISOString(),
        expires_at: expiresAt,
      }).select(
        "id,family_id,member_user_id,consent_type,policy_version,status,granted_at,expires_at",
      ).maybeSingle();
      if (error) {
        return jsonResponse(500, { error: "Family consent could not be saved." });
      }
      return jsonResponse(200, { consent: data });
    }

    if (action === "withdraw_family_consent") {
      if (!isUuid(body.consentId)) {
        return jsonResponse(400, { error: "Choose a valid consent." });
      }
      const { data, error } = await userClient.rpc(
        "withdraw_family_consent",
        { target_consent_id: body.consentId },
      );
      if (error) {
        return jsonResponse(500, { error: "Family consent could not be revoked." });
      }
      const consent = Array.isArray(data) ? data[0] : null;
      if (!consent) {
        return jsonResponse(404, { error: "Family consent was not found." });
      }
      return jsonResponse(200, { consent });
    }

    return jsonResponse(400, { error: "Unknown action." });
  } catch (error) {
    console.error("Cyvora API: unexpected action failure.", error instanceof Error
      ? error.name
      : "unknown");
    return jsonResponse(500, { error: "The request could not be completed." });
  }
}

Deno.serve(async (request) => {
  try {
    return await handleRequest(request);
  } catch (error) {
    console.error("Cyvora API: request failure.", error instanceof Error
      ? error.name
      : "unknown");
    return jsonResponse(500, { error: "The backend could not process the request." });
  }
});
