import { redirect } from "next/navigation";
import { AuthPanel } from "@/components/auth-panel";
import { readSession } from "@/lib/admin/session";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string | string[]; signout?: string | string[] }>;
}) {
  const params = await searchParams;
  const sessionExpired = params.session === "expired";
  const session = await readSession();
  if (session?.kind === "authenticated" && !sessionExpired) redirect("/");
  const pending = session?.kind === "mfa" || session?.kind === "reauth" ? session : null;
  const enrolling = session?.kind === "enrollment" ? session : null;
  return (
    <AuthPanel
      initialMode={enrolling ? "enrollment" : pending ? "mfa" : "login"}
      initialSecret={enrolling?.totpSecret}
      initialUri={enrolling?.totpUri}
      initialFactorType={pending?.factorType}
      sessionExpired={sessionExpired}
      signOutWarning={params.signout === "warning"}
    />
  );
}
