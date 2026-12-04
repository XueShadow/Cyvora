import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminTable, type TableColumn } from "@/components/admin-table";
import { ActionForm } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";
import { requireAdminPage } from "@/lib/admin/auth";
import { recordAudit } from "@/lib/admin/audit";
import { callAdminFunction, selectPage, supabaseRequest } from "@/lib/admin/rest";
import { adminRoles, canRole, type AdminPermission, type AdminRole } from "@/lib/admin/types";

type SearchParams = Record<string, string | string[] | undefined>;
type SectionConfig = {
  permission: AdminPermission;
  title: string;
  description: string;
  table?: string;
  columns?: TableColumn[];
  perPage?: number;
};

const sectionConfig: Record<string, SectionConfig> = {
  "deletion-requests": {
    permission: "users.delete.review", title: "Deletion review", description: "Independent approval is required before a separate administrator can execute account deletion.",
  },
  intelligence: {
    permission: "intelligence.view", title: "Trusted intelligence", description: "Moderate community-submitted examples and dataset releases using the existing authenticated Edge Function.",
  },
  usage: {
    permission: "analytics.view", title: "Usage analytics", description: "Recorded request counts only; no provider secrets or billing data.",
  },
  admins: {
    permission: "admins.manage", title: "Admin directory", description: "Server-assigned administrator roles and verified existing accounts.",
  },
  users: {
    permission: "users.view", title: "User accounts", description: "Account metadata only. Passwords, private messages, and original scan content are never available here.",
    table: "admin_user_directory", perPage: 25,
    columns: [
      { key: "email", label: "Email" }, { key: "admin_role", label: "Admin role", badge: true },
      { key: "is_suspended", label: "Suspended", badge: true }, { key: "created_at", label: "Joined" },
      { key: "last_sign_in_at", label: "Last sign in" }, { key: "id", label: "Account ID", mono: true },
    ],
  },
  families: {
    permission: "families.view", title: "Families", description: "Group-level membership counts and pending invitation counts, without exposing invitation tokens.",
    table: "admin_family_directory", perPage: 25,
    columns: [
      { key: "family_id", label: "Family ID", mono: true, linkPrefix: "/families" }, { key: "name", label: "Family name" },
      { key: "member_count", label: "Members" }, { key: "pending_invites", label: "Pending invites" },
      { key: "created_at", label: "Created" },
    ],
  },
  scans: {
    permission: "scans.view", title: "Scan history", description: "Metadata only. Original message contents and private family communications are excluded.",
    table: "scan_records", perPage: 50,
    columns: [
      { key: "id", label: "Scan ID", mono: true }, { key: "user_id", label: "Account ID", mono: true },
      { key: "scan_type", label: "Type" }, { key: "risk_level", label: "Risk", badge: true },
      { key: "created_at", label: "Created" },
    ],
  },
  reports: {
    permission: "scans.view", title: "Scam reports", description: "Privacy-conscious report metadata. Report descriptions and reporter identities are intentionally excluded.",
    table: "scam_reports", perPage: 50,
    columns: [
      { key: "id", label: "Report ID", mono: true }, { key: "category", label: "Category" },
      { key: "family_id", label: "Family ID", mono: true }, { key: "created_at", label: "Created" },
    ],
  },
  providers: {
    permission: "providers.view", title: "Provider history", description: "Historical attempts only—not a live connectivity check, configuration editor, billing view, or current health claim.",
    table: "provider_health_daily", perPage: 50,
    columns: [
      { key: "day", label: "Day" }, { key: "provider_type", label: "Type" },
      { key: "provider", label: "Provider" }, { key: "status", label: "Last recorded status", badge: true },
      { key: "attempt_count", label: "Attempts" }, { key: "average_duration_ms", label: "Average latency (ms)" },
    ],
  },
  security: {
    permission: "audit.view", title: "Security events", description: "Failed and denied administrative actions. Secret values are excluded from audit metadata.",
    table: "admin_audit_logs", perPage: 50,
    columns: [
      { key: "created_at", label: "Time" }, { key: "actor_id", label: "Administrator", mono: true },
      { key: "actor_role", label: "Role", badge: true }, { key: "action", label: "Action" },
      { key: "target_type", label: "Target type" }, { key: "target_id", label: "Target", mono: true },
      { key: "outcome", label: "Outcome", badge: true }, { key: "request_id", label: "Request ID", mono: true },
    ],
  },
  "audit-logs": {
    permission: "audit.view", title: "Administrative audit log", description: "Append-only record of privileged Super Admin operations.",
    table: "admin_audit_logs", perPage: 50,
    columns: [
      { key: "created_at", label: "Time" }, { key: "actor_id", label: "Administrator", mono: true },
      { key: "actor_role", label: "Role", badge: true }, { key: "action", label: "Action" },
      { key: "target_type", label: "Target type" }, { key: "target_id", label: "Target", mono: true },
      { key: "outcome", label: "Outcome", badge: true }, { key: "request_id", label: "Request ID", mono: true },
    ],
  },
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function pageNumber(value: string | string[] | undefined): number {
  const parsed = Number(firstParam(value));
  return Number.isInteger(parsed) && parsed >= 1 ? Math.min(parsed, 10_000) : 1;
}

async function loadStandardSection(
  section: string,
  config: SectionConfig,
  search: SearchParams,
) {
  const page = pageNumber(search.page);
  const query: Record<string, string> = {};
  if (config.table === "admin_user_directory") {
    query.select = "id,email,email_confirmed_at,created_at,last_sign_in_at,banned_until,admin_role,is_suspended";
    query.order = "created_at.desc";
    const status = firstParam(search.status);
    if (status === "active") query.is_suspended = "eq.false";
    if (status === "suspended") query.is_suspended = "eq.true";
    const searchText = firstParam(search.search).trim();
    if (searchText) {
      if (!/^[a-z0-9._+@-]{1,100}$/i.test(searchText)) {
        return { data: [], total: 0, page, perPage: config.perPage ?? 25, notice: "Search supports email characters only." };
      }
      query.email = `ilike.*${searchText}*`;
    }
  } else if (config.table === "admin_family_directory") {
    query.select = "family_id,name,created_at,member_count,pending_invites";
    query.order = "created_at.desc";
  } else if (config.table === "scan_records") {
    query.select = "id,user_id,scan_type,risk_level,created_at";
    query.order = "created_at.desc";
  } else if (config.table === "scam_reports") {
    query.select = "id,category,family_id,created_at";
    query.order = "created_at.desc";
  } else if (config.table === "provider_health_daily") {
    query.select = "day,provider_type,provider,status,attempt_count,average_duration_ms";
    query.order = "day.desc";
  } else if (config.table === "admin_audit_logs") {
    query.select = "id,actor_id,actor_role,action,target_type,target_id,outcome,request_id,created_at";
    query.order = "created_at.desc";
    if (section === "security") query.outcome = "in.(denied,failed)";
  }
  const result = await selectPage<Record<string, unknown>>(
    config.table as Parameters<typeof selectPage>[0],
    query,
    page,
    config.perPage ?? 25,
  );
  return { ...result, page, perPage: config.perPage ?? 25 };
}

export async function SectionPage({
  section,
  searchParams,
}: {
  section: string;
  searchParams: Promise<SearchParams>;
}) {
  const config = sectionConfig[section];
  if (!config) notFound();
  const admin = await requireAdminPage(config.permission);
  const search = await searchParams;

  if (config.table) {
    const result = await loadStandardSection(section, config, search);
    if (section === "families" || section === "users" || section === "scans" || section === "reports" || section === "providers" || section === "security") {
      await recordAudit(admin.session.identity, `${section.replaceAll("-", "_")}.view`, section, null, "succeeded");
    }
    const currentQuery: Record<string, string> = {};
    for (const key of ["search", "status"]) {
      const value = firstParam(search[key]);
      if (value) currentQuery[key] = value;
    }
    const isUsers = section === "users";
    return (
      <>
        <PageHeading eyebrow="Operations" title={config.title} description={config.description}>
          {isUsers && (
            <form className="toolbar-form" method="get">
              <input className="input" type="search" name="search" placeholder="Search email" maxLength={100} defaultValue={firstParam(search.search)} />
              <select className="select" name="status" defaultValue={firstParam(search.status)}>
                <option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option>
              </select>
              <button className="button-primary" type="submit">Apply filters</button>
            </form>
          )}
        </PageHeading>
        {"notice" in result && result.notice && <div className="notice warning">{result.notice}</div>}
        <AdminTable
          columns={config.columns ?? []}
          rows={result.data}
          page={result.page}
          total={result.total}
          perPage={result.perPage}
          basePath={`/${section}`}
          query={currentQuery}
        />
        {section === "families" && (
            <div className="notice">Open a family ID to inspect privacy-limited membership, invitation status, and security-event summaries.</div>
        )}
        {isUsers && (
          <div className="action-grid">
            {result.data.map((user) => {
              const userId = String(user.id);
              const emailValue = String(user.email);
              const suspended = user.is_suspended === true;
              return (
                <section className="action-card" key={userId}>
                  <h3 className="action-title">{emailValue}</h3>
                  <p className="action-description">ID <span className="mono">{userId}</span> · {typeof user.admin_role === "string" ? user.admin_role.replaceAll("_", " ") : "standard account"}</p>
                  <div className="field-stack">
                    {canRole(admin.session.identity.role, "users.manage") && (
                      <ActionForm
                        endpoint={`/api/admin/users/${userId}/${suspended ? "reactivate" : "suspend"}`}
                        title={suspended ? "Reactivate account" : "Suspend account"}
                        description={suspended ? "Confirm the account email before restoring access." : "Select a duration and confirm the account email. Other administrators require super-admin privileges."}
                        fields={[
                          { name: "email_confirmation", label: "Confirm account email", type: "email", placeholder: emailValue },
                          ...(!suspended ? [{
                            name: "ban_duration",
                            label: "Suspension duration",
                            type: "select" as const,
                            options: [
                              { label: "24 hours", value: "24h" },
                              { label: "7 days", value: "168h" },
                              { label: "30 days", value: "720h" },
                              { label: "Permanent", value: "876000h" },
                            ],
                          }] : []),
                        ]}
                        submitLabel={suspended ? "Reactivate" : "Suspend account"}
                        danger={!suspended}
                      />
                    )}
                    {canRole(admin.session.identity.role, "users.delete.request") && (
                      <ActionForm
                        endpoint={`/api/admin/users/${userId}/deletion-requests`}
                        title="Request account deletion"
                        description="Creates a pending request; it does not delete data. An independent administrator must review it."
                        fields={[
                          { name: "email_confirmation", label: "Confirm account email", type: "email", placeholder: emailValue },
                          { name: "reason", label: "Reason for review", type: "textarea", placeholder: "Provide at least 12 characters." },
                        ]}
                        submitLabel="Request independent review"
                        danger
                      />
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </>
    );
  }

  if (section === "usage") return <UsagePage />;
  if (section === "intelligence") return <IntelligencePage accessToken={admin.accessToken} role={admin.session.identity.role} />;
  if (section === "deletion-requests") return <DeletionRequestsPage role={admin.session.identity.role} />;
  if (section === "admins") return <AdminsPage page={pageNumber(search.page)} />;
  notFound();
}

async function UsagePage() {
  const admin = await requireAdminPage("analytics.view");
  const [providers, global] = await Promise.all([
    selectPage<Record<string, unknown>>("ai_provider_daily_usage", {
      select: "provider,usage_date,request_count", order: "usage_date.desc,provider.asc",
    }, 1, 100),
    selectPage<Record<string, unknown>>("ai_global_daily_usage", {
      select: "usage_date,request_count", order: "usage_date.desc",
    }, 1, 30),
  ]);
  await recordAudit(admin.session.identity, "usage.metrics.view", "usage_metrics", null, "succeeded");
  return (
    <>
      <PageHeading eyebrow="Analytics" title="Usage analytics" description="Recorded request counts only. No provider secrets, billing data, or live health claims are exposed." />
      <h2 className="panel-title">Global daily requests</h2>
      <AdminTable columns={[{ key: "usage_date", label: "Date" }, { key: "request_count", label: "Requests" }]} rows={global.data} />
      <h2 className="panel-title" style={{ marginTop: 24 }}>Provider daily usage</h2>
      <AdminTable columns={[{ key: "usage_date", label: "Date" }, { key: "provider", label: "Provider" }, { key: "request_count", label: "Requests" }]} rows={providers.data} />
    </>
  );
}

type QueueItem = {
  id: string;
  reporter_id: string;
  content_type: string;
  redacted_content: string;
  content_hash: string;
  submitted_label: string;
  status: string;
  created_at: string;
  reviewed_by_current_user: boolean;
  reviews: unknown[];
};

async function IntelligencePage({ accessToken, role }: { accessToken: string; role: AdminRole }) {
  const admin = await requireAdminPage("intelligence.view");
  const [queueResult, datasetsResult] = await Promise.all([
    callAdminFunction<{ submissions?: QueueItem[] }>("scam-intelligence", { action: "review_queue", limit: 30 }, accessToken),
    selectPage<Record<string, unknown>>("dataset_versions", {
      select: "id,version_label,example_count,evaluation_status,evaluation_metrics,release_status,created_at,evaluated_at,approved_at",
      order: "created_at.desc",
    }, 1, 25, accessToken),
  ]);
  const submissions = Array.isArray(queueResult.submissions) ? queueResult.submissions : [];
  await recordAudit(admin.session.identity, "intelligence.queue.view", "submissions", null, "succeeded");
  return (
    <>
      <PageHeading eyebrow="Trust & safety" title="Trusted intelligence" description="Review the Edge Function's redacted sample only. Original scan messages, reporter identities, and scan records remain hidden." />
      <section className="panel">
        <div className="panel-header"><div><h2 className="panel-title">Review queue</h2><p className="panel-subtitle">{submissions.length} pending or disputed submissions</p></div></div>
        {!submissions.length && <div className="empty">The review queue is clear.</div>}
        <div className="action-grid">
          {submissions.map((item) => {
            const ownSubmission = item.reporter_id === admin.session.identity.id;
            return (
              <article className="action-card" key={item.id}>
                <h3 className="action-title">Submission <span className="mono">{item.id}</span></h3>
                <p className="action-description">Type: {item.content_type} · Status: {item.status} · Label: {item.submitted_label} · Created: {new Date(item.created_at).toLocaleString()}</p>
                <p className="break-word">{item.redacted_content.slice(0, 500)}</p>
                <p className="action-description">Prior reviewers: {Array.isArray(item.reviews) ? item.reviews.length : 0}</p>
                <p className="mono break-word">Content hash: {item.content_hash}</p>
                {ownSubmission && <div className="notice warning">You cannot review an example that you submitted.</div>}
                {!ownSubmission && canRole(role, "intelligence.review") && !item.reviewed_by_current_user && (
                  <ActionForm
                    endpoint="/api/admin/intelligence/review"
                    title="Submit independent review"
                    fields={[
                      { name: "submission_id", label: "Submission ID", defaultValue: item.id },
                      { name: "decision", label: "Decision", type: "select", options: [
                        { label: "Verified scam", value: "verified_scam" },
                        { label: "Verified legitimate", value: "verified_legitimate" },
                        { label: "Reject", value: "rejected" },
                        { label: "Disputed", value: "disputed" },
                      ] },
                      { name: "verification_method", label: "Verification method", type: "select", options: [
                        { label: "Official source", value: "official_source" },
                        { label: "Direct contact", value: "direct_contact" },
                        { label: "Law enforcement", value: "law_enforcement" },
                        { label: "Independent fact-check", value: "independent_fact_check" },
                        { label: "Other", value: "other" },
                      ] },
                      { name: "evidence_reference", label: "Evidence reference", type: "textarea", placeholder: "Provide a reference of at least 12 characters." },
                      { name: "notes", label: "Notes (optional)", type: "textarea", required: false },
                    ]}
                    submitLabel="Submit review"
                  />
                )}
                {item.status === "disputed" && !ownSubmission && canRole(role, "intelligence.manage") && (
                  <ActionForm
                    endpoint="/api/admin/intelligence/resolve-dispute"
                    title="Resolve dispute"
                    fields={[
                      { name: "submission_id", label: "Submission ID", defaultValue: item.id },
                      { name: "decision", label: "Final decision", type: "select", options: [
                        { label: "Verified scam", value: "verified_scam" },
                        { label: "Verified legitimate", value: "verified_legitimate" },
                      ] },
                      { name: "evidence_reference", label: "Evidence reference", type: "textarea" },
                      { name: "confirmation", label: "Type RESOLVE", defaultValue: "RESOLVE" },
                    ]}
                    submitLabel="Resolve dispute"
                    danger
                  />
                )}
              </article>
            );
          })}
        </div>
      </section>
      <section style={{ marginTop: 22 }}>
        <h2 className="panel-title">Dataset versions</h2>
        <AdminTable
          columns={[
            { key: "version_label", label: "Version" }, { key: "example_count", label: "Examples" },
            { key: "evaluation_status", label: "Evaluation", badge: true }, { key: "release_status", label: "Release", badge: true },
            { key: "created_at", label: "Created" },
          ]}
          rows={datasetsResult.data}
        />
        {canRole(role, "intelligence.manage") && (
          <div className="action-grid">
            {datasetsResult.data.map((dataset) => (
              <article className="action-card" key={String(dataset.id)}>
                <h3 className="action-title">{String(dataset.version_label ?? dataset.id)}</h3>
                <p className="action-description">Evaluation metrics: {dataset.evaluation_metrics ? JSON.stringify(dataset.evaluation_metrics) : "Not available"}</p>
                <ActionForm
                  endpoint="/api/admin/intelligence/evaluate-dataset"
                  title="Evaluate dataset"
                  fields={[
                    { name: "dataset_version_id", label: "Dataset ID", defaultValue: String(dataset.id) },
                    { name: "confirmation", label: "Type EVALUATE", defaultValue: "EVALUATE" },
                  ]}
                  submitLabel="Evaluate"
                />
                {dataset.evaluation_status === "passed" && (
                  <ActionForm
                    endpoint="/api/admin/intelligence/release-dataset"
                    title="Release evaluated dataset"
                    description="The existing trusted-intelligence service enforces evaluation eligibility."
                    fields={[
                      { name: "dataset_version_id", label: "Dataset ID", defaultValue: String(dataset.id) },
                      { name: "confirmation", label: "Type RELEASE", defaultValue: "RELEASE" },
                    ]}
                    submitLabel="Release dataset"
                    danger
                  />
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

async function DeletionRequestsPage({ role }: { role: AdminRole }) {
  const admin = await requireAdminPage("users.delete.review");
  const requests = await selectPage<Record<string, unknown>>("admin_account_deletion_requests", {
    select: "id,target_user_id,requester_id,requester_role,reason,status,reviewed_by,reviewed_at,created_at",
    order: "created_at.desc",
  }, 1, 100);
  await recordAudit(admin.session.identity, "user.deletion_requests.view", "deletion_requests", null, "succeeded");
  return (
    <>
      <PageHeading eyebrow="Account lifecycle" title="Deletion review" description="A two-person workflow: the requester cannot approve, and a separate reviewer must approve before execution. Storage cleanup precedes Auth deletion." />
      <div className="action-grid">
        {requests.data.map((item) => {
          const requester = String(item.requester_id);
          const target = String(item.target_user_id);
          const state = String(item.status);
          const requestId = String(item.id);
          const eligibleReviewer = requester !== admin.session.identity.id && target !== admin.session.identity.id;
          return (
            <article className="action-card" key={requestId}>
              <div className="panel-header"><h3 className="action-title">Request <span className="mono">{requestId}</span></h3><span className="badge warning">{state}</span></div>
              <p className="action-description">Target: <span className="mono">{target}</span><br />Requested by: <span className="mono">{requester}</span> ({String(item.requester_role)})</p>
              <p className="break-word"><strong>Reason:</strong> {String(item.reason)}</p>
              {state === "pending" && eligibleReviewer && (
                <div className="action-grid">
                  <ActionForm endpoint={`/api/admin/deletion-requests/${requestId}/review`} title="Approve request" fields={[
                    { name: "decision", label: "Decision", defaultValue: "approved" },
                    { name: "confirmation", label: "Type APPROVE", defaultValue: "APPROVE" },
                  ]} submitLabel="Approve for independent execution" />
                  <ActionForm endpoint={`/api/admin/deletion-requests/${requestId}/review`} title="Reject request" fields={[
                    { name: "decision", label: "Decision", defaultValue: "rejected" },
                    { name: "confirmation", label: "Type REJECT", defaultValue: "REJECT" },
                  ]} submitLabel="Reject request" danger />
                </div>
              )}
              {state === "approved" && eligibleReviewer && role === "super_admin" && (
                <ActionForm endpoint={`/api/admin/deletion-requests/${requestId}/execute`} title="Execute approved deletion" description="Confirm the target email and type DELETE ACCOUNT. This removes user-owned files before deleting the Auth account." fields={[
                  { name: "email_confirmation", label: "Target account email", type: "email" },
                  { name: "confirmation", label: "Type DELETE ACCOUNT", defaultValue: "DELETE ACCOUNT" },
                ]} submitLabel="Permanently delete account" danger />
              )}
            </article>
          );
        })}
        {!requests.data.length && <div className="empty">There are no deletion requests.</div>}
      </div>
    </>
  );
}

async function AdminsPage({ page }: { page: number }) {
  const admin = await requireAdminPage("admins.manage");
  const result = await supabaseRequest<{ users?: unknown[]; nextPage?: number }>("auth/v1/admin/users", {
    serviceRole: true,
    query: new URLSearchParams({ page: String(page), per_page: "100" }),
  });
  const users = Array.isArray(result.data.users) ? result.data.users : [];
  const admins = users.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const user = entry as Record<string, unknown>;
    const metadata = typeof user.app_metadata === "object" && user.app_metadata !== null
      ? user.app_metadata as Record<string, unknown>
      : {};
    if (typeof metadata.role !== "string" || !adminRoles.includes(metadata.role as AdminRole)) return [];
    return [{
      id: user.id,
      email: user.email,
      role: metadata.role,
      created_at: user.created_at,
      email_confirmed_at: user.email_confirmed_at,
      banned_until: user.banned_until,
    }];
  });
  await recordAudit(admin.session.identity, "admin.directory.view", "admin_directory", null, "succeeded");
  return (
    <>
      <PageHeading eyebrow="Access control" title="Admin directory" description="Provision or change roles only for existing verified Supabase accounts. Role claims are set server-side; user-editable metadata is never trusted." />
      <div className="action-grid">
        <ActionForm endpoint="/api/admin/admins/role" title="Assign administrator role" description="A role change can elevate access. Confirm the same verified account email twice." fields={[
          { name: "email", label: "Existing verified account email", type: "email" },
          { name: "email_confirmation", label: "Confirm account email", type: "email" },
          { name: "role", label: "Role", type: "select", options: adminRoles.map((value) => ({ label: value.replaceAll("_", " "), value })) },
        ]} submitLabel="Update server-assigned role" danger />
      </div>
      <AdminTable columns={[
        { key: "email", label: "Email" }, { key: "role", label: "Role", badge: true },
        { key: "email_confirmed_at", label: "Verified" }, { key: "created_at", label: "Created" },
        { key: "banned_until", label: "Suspended until" }, { key: "id", label: "Account ID", mono: true },
      ]} rows={admins as Record<string, unknown>[]} />
      <div className="pagination">
        <span>Page {page}</span>
        <div className="toolbar-form">
          {page > 1 && <Link className="button-secondary" href={`/admins?page=${page - 1}`}>Previous administrators</Link>}
          {typeof result.data.nextPage === "number" && <Link className="button-secondary" href={`/admins?page=${result.data.nextPage}`}>Next administrators</Link>}
        </div>
      </div>
    </>
  );
}
