import { redirect } from "next/navigation";
import { canRole } from "@/lib/admin/types";

export default async function HomePage() {
  const { requireAdminPage } = await import("@/lib/admin/auth");
  const { session } = await requireAdminPage();
  if (!canRole(session.identity.role, "dashboard.view")) redirect("/intelligence");
  const { DashboardPage } = await import("@/components/dashboard-page");
  return <DashboardPage role={session.identity.role} />;
}
