import Link from "next/link";

export default function UnauthorizedPage() {
  return (
    <main className="auth-page">
      <section className="auth-content">
        <div className="auth-card">
          <p className="eyebrow">Access restricted</p>
          <h2>This section is not available to your role.</h2>
          <p>Access is limited to the permissions assigned to your administrator account.</p>
          <Link className="button-primary" href="/">Return to your workspace</Link>
        </div>
      </section>
    </main>
  );
}
