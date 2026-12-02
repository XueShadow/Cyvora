import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { mfaBlockReason } from "../_shared/mfa-auth.ts";
import { readJsonObjectBody } from "../_shared/request-body.ts";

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

function safeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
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
        !deviceIdentifier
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
        return jsonResponse(500, { error: "Device could not be enrolled." });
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
      const consentVersion = safeText(body.consentVersion, 40);
      if (!consentKey || !consentVersion) {
        return jsonResponse(400, { error: "Consent details are invalid." });
      }
      const granted = body.granted === true;
      const { error } = await userClient.from("privacy_consents").insert({
        user_id: user.id,
        consent_key: consentKey,
        consent_version: consentVersion,
        granted,
        granted_at: granted ? new Date().toISOString() : null,
        withdrawn_at: granted ? null : new Date().toISOString(),
      });
      if (error) {
        return jsonResponse(500, { error: "Consent could not be saved." });
      }
      return jsonResponse(200, { message: "Consent preference saved." });
    }

    if (action === "request_data_export") {
      const { data, error } = await userClient.from("data_export_requests").insert({
        user_id: user.id,
        status: "PENDING",
      }).select("id,status,requested_at").maybeSingle();
      if (error) {
        return jsonResponse(500, { error: "Export request could not be created." });
      }
      return jsonResponse(200, { request: data });
    }

    if (action === "request_data_deletion") {
      const reason = safeText(body.reason, 500);
      const { data, error } = await userClient.from("data_deletion_requests").insert({
        user_id: user.id,
        status: "PENDING",
        reason,
      }).select("id,status,requested_at").maybeSingle();
      if (error) {
        return jsonResponse(500, { error: "Deletion request could not be created." });
      }
      return jsonResponse(200, { request: data });
    }

    if (action === "create_incident") {
      const title = safeText(body.title, 160);
      const category = safeText(body.category, 80);
      const description = typeof body.description === "string"
        ? body.description.trim().slice(0, 5000)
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
        return jsonResponse(500, { error: "Incident could not be created." });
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

    if (action === "create_scan") {
      const scanType = safeText(body.scanType, 40)?.toUpperCase();
      const targetReference = safeText(body.targetReference, 2048);
      const validTypes = [
        "QUICK_SCAN", "FULL_SCAN", "CUSTOM_SCAN", "SPECIALIZED_SCAN",
        "MESSAGE_SCAN", "URL_SCAN", "QR_SCAN", "SCREENSHOT_SCAN",
        "FILE_SCAN", "NETWORK_SCAN", "ACCOUNT_SCAN", "DEVICE_SCAN",
        "PRIVACY_SCAN", "THREAT_INTELLIGENCE_SCAN", "PASSWORD_ASSESSMENT",
        "BREACH_CHECK",
      ];
      if (!scanType || !validTypes.includes(scanType)) {
        return jsonResponse(400, { error: "Choose a valid scan type." });
      }
      if (
        body.idempotencyKey !== undefined &&
        (typeof body.idempotencyKey !== "string" ||
          body.idempotencyKey.length < 16 ||
          body.idempotencyKey.length > 128)
      ) {
        return jsonResponse(400, { error: "Idempotency key is invalid." });
      }

      if (typeof body.idempotencyKey === "string") {
        const { data: existingJob, error: existingJobError } =
          await userClient.from("scan_jobs").select(
            "id,scan_id,status,scheduled_at,started_at,completed_at",
          ).eq("idempotency_key", body.idempotencyKey).maybeSingle();
        if (existingJobError) {
          return jsonResponse(500, { error: "Scan state could not be checked." });
        }
        if (existingJob) {
          const { data: existingScan, error: existingScanError } =
            await userClient.from("scans").select(
              "id,user_id,scan_type,target_reference,status,created_at",
            ).eq("id", existingJob.scan_id).eq("user_id", user.id).maybeSingle();
          if (existingScanError) {
            return jsonResponse(500, { error: "Scan state could not be loaded." });
          }
          if (existingScan) {
            return jsonResponse(200, { scan: existingScan, existing: true });
          }
        }
      }

      const { data: scan, error: scanError } = await userClient.from("scans").insert({
        user_id: user.id,
        scan_type: scanType,
        target_reference: targetReference,
        status: "QUEUED",
        engine_version: "pending",
        rules_version: "pending",
        scoring_version: "pending",
        started_at: new Date().toISOString(),
      }).select(
        "id,user_id,scan_type,target_reference,status,created_at",
      ).maybeSingle();
      if (scanError || !scan) {
        return jsonResponse(500, { error: "Scan could not be queued." });
      }
      const { error: jobError } = await userClient.from("scan_jobs").insert({
        scan_id: scan.id,
        status: "QUEUED",
        scheduled_at: new Date().toISOString(),
        idempotency_key: typeof body.idempotencyKey === "string"
          ? body.idempotencyKey
          : null,
      });
      if (jobError) {
        await userClient.from("scans").delete().eq("id", scan.id).eq("user_id", user.id);
        return jsonResponse(500, { error: "Scan job could not be queued." });
      }
      return jsonResponse(202, { scan });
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

    if (action === "cancel_scan") {
      if (!isUuid(body.scanId)) {
        return jsonResponse(400, { error: "Choose a valid scan." });
      }
      const { data: scan, error: scanError } = await userClient.from("scans")
        .update({ status: "CANCELLED", completed_at: new Date().toISOString() })
        .eq("id", body.scanId)
        .eq("user_id", user.id)
        .in("status", ["PENDING", "QUEUED", "RUNNING"])
        .select("id,status")
        .maybeSingle();
      if (scanError) {
        return jsonResponse(500, { error: "Scan could not be cancelled." });
      }
      if (!scan) {
        return jsonResponse(409, { error: "Scan is no longer cancellable." });
      }
      await userClient.from("scan_jobs").update({ status: "CANCELLED" })
        .eq("scan_id", body.scanId);
      return jsonResponse(200, { scan });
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
        return jsonResponse(500, { error: "Notification device could not be registered." });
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
      if (!name) {
        return jsonResponse(400, { error: "Family name is invalid." });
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
        return jsonResponse(400, { error: "Use the leave-family action for yourself." });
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
      const policyVersion = safeText(body.policyVersion, 40);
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
        expires_at: typeof body.expiresAt === "string"
          ? body.expiresAt
          : null,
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
