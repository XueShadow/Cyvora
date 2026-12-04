"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export function ForgotPasswordPanel() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/password-reset-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Password recovery is temporarily unavailable.");
      setDone(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Password recovery is temporarily unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Reset your password" description="Enter the work email associated with your administrator account.">
      {done ? <div className="notice">If an authorized account exists, password recovery instructions have been sent.</div> : (
        <form className="auth-form" onSubmit={submit}>
          <label><span className="form-label">Work email</span><input className="input" type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <button className="button-primary" disabled={busy}>{busy ? "Sending…" : "Send recovery link"}</button>
        </form>
      )}
      {error && <div className="notice error">{error}</div>}
      <div className="auth-foot"><Link className="text-link" href="/login">Return to sign in</Link></div>
    </AuthFrame>
  );
}

export function AuthFrame({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <div className="auth-mark"><span>C.</span> Cyvora Admin</div>
        <div className="auth-copy"><p className="eyebrow" style={{ color: "#9ae5bf" }}>Trust operations</p><h1>Secure access for trusted teams.</h1><p>Administrator accounts are provisioned privately and protected by verified multi-factor authentication.</p></div>
        <div className="auth-security">Encrypted session · MFA required · Privileged actions audited</div>
      </aside>
      <main className="auth-content">
        <section className="auth-card">
          <h2>{title}</h2>
          <p>{description}</p>
          {children}
        </section>
      </main>
    </div>
  );
}
