"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Activity, AlertTriangle, BarChart3, Boxes, ChevronRight, ClipboardList, Database,
  LayoutDashboard, LogOut, Menu, ShieldCheck, ShieldEllipsis, Users, X,
} from "lucide-react";
import { canRole, type AdminPermission, type AdminRole } from "@/lib/admin/types";

type Props = { email: string; role: AdminRole; children: React.ReactNode };
type NavigationItem = { href: string; label: string; icon: typeof Users; permission: AdminPermission };

const groups: { label: string; links: NavigationItem[] }[] = [
  {
    label: "Workspace",
    links: [
      { href: "/", label: "Overview", icon: LayoutDashboard, permission: "dashboard.view" },
      { href: "/users", label: "User accounts", icon: Users, permission: "users.view" },
      { href: "/deletion-requests", label: "Deletion review", icon: ShieldEllipsis, permission: "users.delete.review" },
      { href: "/families", label: "Families", icon: Boxes, permission: "families.view" },
      { href: "/scans", label: "Scan history", icon: Activity, permission: "scans.view" },
      { href: "/reports", label: "Scam reports", icon: AlertTriangle, permission: "scans.view" },
      { href: "/usage", label: "Usage analytics", icon: BarChart3, permission: "analytics.view" },
    ],
  },
  {
    label: "Trust & safety",
    links: [
      { href: "/intelligence", label: "Intelligence review", icon: ShieldCheck, permission: "intelligence.view" },
    ],
  },
  {
    label: "System",
    links: [
      { href: "/providers", label: "Provider history", icon: Activity, permission: "providers.view" },
      { href: "/security", label: "Security events", icon: ShieldEllipsis, permission: "audit.view" },
      { href: "/audit-logs", label: "Audit log", icon: ClipboardList, permission: "audit.view" },
      { href: "/admins", label: "Admin directory", icon: Database, permission: "admins.manage" },
    ],
  },
];

export function AdminShell({ email, role, children }: Props) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const pathname = usePathname();
  const router = useRouter();

  async function signOut() {
    setSigningOut(true);
    try {
      const result = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      });
      const payload = await result.json().catch(() => ({}));
      if (!result.ok) throw new Error(payload.error ?? "Sign-out failed.");
      router.replace(payload.warning ? "/login?signout=warning" : "/login");
      router.refresh();
    } catch (reason) {
      setSignOutError(reason instanceof Error ? reason.message : "Sign-out failed.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar${open ? " open" : ""}`}>
        <Link href="/" className="brand" onClick={() => setOpen(false)}>
          <span className="brand-mark">C.</span>
          <span><span className="brand-title">Cyvora</span><br /><span className="brand-caption">Operations console</span></span>
        </Link>
        <nav className="nav-list" aria-label="Administrator navigation">
          {groups.map((group) => {
            const links = group.links.filter((item) => canRole(role, item.permission));
            if (!links.length) return null;
            return (
              <div className="nav-group" key={group.label}>
                <div className="nav-label">{group.label}</div>
                {links.map(({ href, label, icon: Icon }) => {
                  const active = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link key={href} href={href} className={`nav-link${active ? " active" : ""}`} onClick={() => setOpen(false)}>
                      <Icon size={16} strokeWidth={1.8} />{label}{active && <ChevronRight className="nav-indicator" size={14} />}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="side-footer">
          {signOutError && <div role="alert" className="notice error">{signOutError}</div>}
          <div className="identity" title={email}>{email}</div>
          <span className="role-pill">{role.replaceAll("_", " ")}</span>
          <button type="button" className="signout" onClick={signOut} disabled={signingOut}>
            {signingOut ? <X size={15} /> : <LogOut size={15} />}
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="menu-toggle" aria-label={open ? "Close navigation" : "Open navigation"} onClick={() => setOpen(!open)}>
              {open ? <X size={17} /> : <Menu size={17} />}
            </button>
            <span className="topbar-label">Cyvora · Restricted access</span>
          </div>
          <span className="topbar-badge"><ShieldCheck size={13} /> MFA protected</span>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}
