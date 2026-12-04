import Link from "next/link";
import { ArrowUpRight, Users, Activity, ShieldAlert, House } from "lucide-react";
import { PageHeading } from "@/components/page-heading";
import { AdminTable } from "@/components/admin-table";
import { canRole, type AdminRole } from "@/lib/admin/types";
import { exactCount, selectPage } from "@/lib/admin/rest";
import { recordAudit } from "@/lib/admin/audit";
import { requireAdminPage } from "@/lib/admin/auth";

type DailyMetric = {
  day: string;
  registration_count: number;
  scan_count: number;
  low_risk_count: number;
  review_risk_count: number;
  high_risk_count: number;
};

function MetricCard({ label, value, note, icon: Icon }: { label: string; value: number; note: string; icon: typeof Users }) {
  return (
    <article className="stat-card">
      <div className="panel-header">
        <span className="stat-label">{label}</span>
        <Icon size={16} color="#168665" />
      </div>
      <div className="stat-number">{value.toLocaleString()}</div>
      <div className="stat-note">{note}</div>
    </article>
  );
}

export async function DashboardPage({ role }: { role: AdminRole }) {
  const { session } = await requireAdminPage("dashboard.view");
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - 29);
  const activeSince = start.toISOString();

  const [users, active, suspended, scans, highRisk, families, daily, recent] = await Promise.all([
    exactCount("admin_user_directory"),
    exactCount("admin_user_directory", { last_sign_in_at: `gte.${activeSince}`, is_suspended: "eq.false" }),
    exactCount("admin_user_directory", { is_suspended: "eq.true" }),
    exactCount("scan_records"),
    exactCount("scan_records", { risk_level: "eq.high" }),
    exactCount("families"),
    selectPage<DailyMetric>("admin_dashboard_daily", {
      select: "day,registration_count,scan_count,low_risk_count,review_risk_count,high_risk_count",
      day: `gte.${start.toISOString().slice(0, 10)}`,
      order: "day.asc",
    }, 1, 100),
    canRole(role, "audit.view")
      ? selectPage<Record<string, unknown>>("admin_audit_logs", {
          select: "id,actor_id,actor_role,action,target_type,target_id,outcome,created_at",
          order: "created_at.desc",
        }, 1, 6)
      : Promise.resolve({ data: [], total: 0 }),
  ]);
  if (canRole(role, "audit.view")) {
    await recordAudit(session.identity, "dashboard.view", "dashboard", null, "succeeded");
  }

  const maxScans = Math.max(1, ...daily.data.map((item) => item.scan_count || 0));
  const displayDaily = daily.data.slice(-14);
  return (
    <>
      <PageHeading eyebrow="Operations overview" title="Good day, team." description="A privacy-conscious snapshot of account activity, scan volume, and system health." />
      <div className="cards">
        <MetricCard label="Total accounts" value={users} note="All registered users" icon={Users} />
        <MetricCard label="Active accounts" value={active} note="Signed in within 30 days" icon={Activity} />
        <MetricCard label="Suspended" value={suspended} note="Currently restricted" icon={ShieldAlert} />
        <MetricCard label="Family groups" value={families} note="Active groups in Cyvora" icon={House} />
      </div>
      <div className="content-grid">
        <section className="panel">
          <div className="panel-header">
            <div><h2 className="panel-title">Scan activity</h2><p className="panel-subtitle">Daily volume over the last two weeks</p></div>
            <span className="badge success">{scans.toLocaleString()} total scans</span>
          </div>
          <div className="chart" role="img" aria-label="Daily scan activity chart">
            {displayDaily.map((day) => (
              <div className="chart-column" key={day.day} title={`${day.day}: ${day.scan_count} scans`}>
                <span className="chart-bar" style={{ height: `${Math.max(3, (day.scan_count / maxScans) * 78)}%` }} />
                <span className="chart-date">{day.day.slice(5)}</span>
              </div>
            ))}
            {!displayDaily.length && <div className="empty">No daily activity data yet.</div>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-header"><div><h2 className="panel-title">Risk activity</h2><p className="panel-subtitle">High-risk scans recorded</p></div></div>
          <div className="stat-number">{highRisk.toLocaleString()}</div>
          <p className="page-description">Risk levels help identify activity trends; they are not a substitute for individual review.</p>
          <div style={{ marginTop: 22 }}>
            <Link className="button-secondary" href="/scans">Review scan metadata <ArrowUpRight size={14} /></Link>
          </div>
        </section>
      </div>
      {canRole(role, "audit.view") && (
        <section style={{ marginTop: 18 }}>
          <div className="panel-header"><div><h2 className="panel-title">Recent administrator actions</h2><p className="panel-subtitle">Privileged actions, without sensitive content</p></div><Link className="text-link" href="/audit-logs">View audit log</Link></div>
          <AdminTable
            columns={[
              { key: "created_at", label: "Time" },
              { key: "actor_role", label: "Role", badge: true },
              { key: "action", label: "Action" },
              { key: "target_type", label: "Target" },
              { key: "outcome", label: "Outcome", badge: true },
            ]}
            rows={recent.data}
          />
        </section>
      )}
    </>
  );
}
