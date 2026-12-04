import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { AdminTable } from "@/components/admin-table";
import { PageHeading } from "@/components/page-heading";
import { requireAdminPage } from "@/lib/admin/auth";
import { recordAudit } from "@/lib/admin/audit";
import { selectPage } from "@/lib/admin/rest";

type Props = { params: Promise<{ familyId: string }> };
type FamilyMember = { user_id: string; role: string; joined_at: string };
type Invitation = { id: string; family_id: string; created_at: string; expires_at: string; accepted_at: string | null };
type SecurityEvent = { day: string; severity: string; event_count: number };

export default async function FamilyDetailsPage({ params }: Props) {
  const admin = await requireAdminPage("families.view");
  const { familyId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(familyId)) notFound();
  const [members, invitations, securityEvents] = await Promise.all([
    selectPage<FamilyMember>("admin_family_membership_directory", {
      select: "user_id,role,joined_at", family_id: `eq.${familyId}`, order: "joined_at.asc",
    }, 1, 100),
    selectPage<Invitation>("admin_family_invitation_directory", {
      select: "id,family_id,created_at,expires_at,accepted_at", family_id: `eq.${familyId}`, order: "created_at.desc",
    }, 1, 100),
    selectPage<SecurityEvent>("admin_family_security_events", {
      select: "day,severity,event_count", family_id: `eq.${familyId}`, order: "day.desc",
    }, 1, 30),
  ]);
  if (members.data.length === 0) notFound();
  await recordAudit(admin.session.identity, "family.security.view", "family", familyId, "succeeded");
  return (
    <>
      <PageHeading eyebrow="Family security" title="Family details" description="Membership IDs, invitation lifecycle timestamps, and aggregated security events. Invitation tokens and private communications are not available." />
      <p className="mono break-word">Family ID: {familyId}</p>
      <section style={{ marginTop: 22 }}>
        <h2 className="panel-title">Members</h2>
        <AdminTable columns={[
          { key: "user_id", label: "Account ID", mono: true }, { key: "role", label: "Family role", badge: true },
          { key: "joined_at", label: "Joined" },
        ]} rows={members.data as unknown as Record<string, unknown>[]} />
      </section>
      <section style={{ marginTop: 22 }}>
        <h2 className="panel-title">Invitations</h2>
        <AdminTable columns={[
          { key: "id", label: "Invitation ID", mono: true }, { key: "created_at", label: "Created" },
          { key: "expires_at", label: "Expires" }, { key: "accepted_at", label: "Accepted" },
        ]} rows={invitations.data as unknown as Record<string, unknown>[]} />
        {invitations.data.filter((invite) => !invite.accepted_at && new Date(invite.expires_at) > new Date()).map((invite) => (
          <div className="action-grid" key={invite.id}>
            <ActionForm endpoint={`/api/admin/family-invitations/${invite.id}/revoke`} title="Revoke pending invitation" description="This expires the pending invitation; no token is exposed." fields={[
              { name: "confirmation", label: "Type REVOKE", defaultValue: "REVOKE" },
            ]} submitLabel="Revoke invitation" danger />
          </div>
        ))}
      </section>
      <section style={{ marginTop: 22 }}>
        <h2 className="panel-title">Aggregated security events</h2>
        <AdminTable columns={[
          { key: "day", label: "Day" }, { key: "severity", label: "Severity", badge: true },
          { key: "event_count", label: "Events" },
        ]} rows={securityEvents.data as unknown as Record<string, unknown>[]} />
      </section>
    </>
  );
}
