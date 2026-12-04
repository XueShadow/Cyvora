import { AdminShell } from "@/components/admin-shell";
import { requireAdminPage } from "@/lib/admin/auth";

export default async function PanelLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { session } = await requireAdminPage();
  return <AdminShell email={session.identity.email} role={session.identity.role}>{children}</AdminShell>;
}
