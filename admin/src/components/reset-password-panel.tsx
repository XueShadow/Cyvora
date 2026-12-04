"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { AuthFrame } from "@/components/forgot-password-panel";

export function ResetPasswordPanel() {
  const hash = useSyncExternalStore(
    () => () => undefined,
    () => window.location.hash,
    () => "",
  );
  const tokens = useMemo(() => {
    const params = new URLSearchParams(hash.slice(1));
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    return accessToken && refreshToken ? { accessToken, refreshToken } : null;
  }, [hash]);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (hash) window.history.replaceState(null, "", window.location.pathname);
  }, [hash]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tokens) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          password,
          passwordConfirmation: confirmation,
        }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Password could not be updated.");
      setMessage("Password updated. Sign in with your new password.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Password could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Choose a new password" description="Use a strong password with at least 12 characters.">
      {message ? <div className="notice">{message}<br /><Link className="text-link" href="/login">Sign in</Link></div> : (
        <form className="auth-form" onSubmit={submit}>
          <label><span className="form-label">New password</span><input className="input" type="password" minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          <label><span className="form-label">Confirm new password</span><input className="input" type="password" minLength={12} maxLength={128} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required /></label>
          <button className="button-primary" disabled={busy || !tokens}>{busy ? "Updating…" : "Update password"}</button>
        </form>
      )}
      {!tokens && !message && <div className="notice warning">This recovery link is invalid or expired. Request a new one.</div>}
      {error && <div role="alert" className="notice error">{error}</div>}
    </AuthFrame>
  );
}
