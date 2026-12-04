"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";

type Props = {
  initialMode?: "login" | "mfa" | "enrollment";
  initialUri?: string;
  initialSecret?: string;
  initialFactorType?: "totp" | "phone";
  sessionExpired?: boolean;
  signOutWarning?: boolean;
};

async function postJson(path: string, value: Record<string, string>) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  return {
    response,
    payload: payload as { error?: string; status?: string; uri?: string; secret?: string; factorType?: "totp" | "phone" },
  };
}

export function AuthPanel({
  initialMode = "login",
  initialUri,
  initialSecret,
  initialFactorType = "totp",
  sessionExpired = false,
  signOutWarning = false,
}: Props) {
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [uri, setUri] = useState(initialUri ?? "");
  const [secret, setSecret] = useState(initialSecret ?? "");
  const [factorType, setFactorType] = useState(initialFactorType);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { response, payload } = await postJson("/api/auth/login", { email, password });
      if (!response.ok) throw new Error(payload.error ?? "Sign-in could not be completed.");
      if (payload.status === "enrollment_required") {
        setUri(payload.uri ?? "");
        setSecret(payload.secret ?? "");
        setMode("enrollment");
      } else {
        setFactorType(payload.factorType ?? "totp");
        setMode("mfa");
      }
      setPassword("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign-in could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const path = mode === "enrollment" ? "/api/auth/mfa-enrollment-verify" : "/api/auth/mfa-verify";
      const { response, payload } = await postJson(path, { code });
      if (!response.ok) throw new Error(payload.error ?? "The code could not be verified.");
      router.replace("/");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The code could not be verified.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelEnrollment() {
    setBusy(true);
    setError("");
    try {
      const { response, payload } = await postJson("/api/auth/mfa-enrollment-cancel", {});
      if (!response.ok) throw new Error(payload.error ?? "MFA enrollment could not be cancelled.");
      setMode("login");
      setUri("");
      setSecret("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "MFA enrollment could not be cancelled.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "login" ? "Sign in to Cyvora" : mode === "enrollment" ? "Secure your account" : "Verify your identity";
  const subtitle = mode === "login"
    ? "Use your existing, provisioned administrator account."
    : mode === "enrollment"
      ? "Every administrator must enroll a verified authenticator before access is granted."
      : factorType === "phone"
        ? "Enter the one-time code sent to your verified phone."
        : "Enter the six-digit code from your verified authenticator app.";

  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <div className="auth-mark"><span>C.</span> Cyvora Admin</div>
        <div className="auth-copy">
          <p className="eyebrow" style={{ color: "#9ae5bf" }}>Trust operations</p>
          <h1>Protecting people starts with careful operations.</h1>
          <p>A restricted workspace for account support, security review, and trusted-intelligence moderation.</p>
        </div>
        <div className="auth-security">Encrypted session · MFA required · Privileged actions audited</div>
      </aside>
      <main className="auth-content">
        <section className="auth-card">
          <h2>{title}</h2>
          <p>{subtitle}</p>
          {sessionExpired && <div className="notice warning">Your administrator session expired or needs MFA. Sign in again to continue.</div>}
          {signOutWarning && <div className="notice warning">Your local session was cleared, but Supabase did not confirm sign-out.</div>}
          {error && <div role="alert" className="notice error">{error}</div>}
          {mode === "login" && (
            <form className="auth-form" onSubmit={submitLogin}>
              <label>
                <span className="form-label">Work email</span>
                <input className="input" type="email" autoComplete="username" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required />
              </label>
              <label>
                <span className="form-label">Password</span>
                <input className="input" type="password" autoComplete="current-password" maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} required />
              </label>
              <button className="button-primary" disabled={busy}>{busy ? "Signing in…" : "Continue securely"}</button>
              <div className="auth-foot"><Link className="text-link" href="/forgot-password">Forgot your password?</Link></div>
            </form>
          )}
          {mode === "enrollment" && (
            <>
              {uri.startsWith("otpauth://totp/") && <QRCodeSVG className="qr-image" value={uri} size={220} level="M" />}
              <div className="notice">{uri.startsWith("otpauth://totp/") ? "Scan the QR code with an authenticator app, or enter this setup key:" : "Enter this setup key in an authenticator app:"} <br /><strong className="mono break-word">{secret}</strong></div>
              <form className="auth-form" onSubmit={submitCode}>
                <label>
                  <span className="form-label">Authenticator code</span>
                  <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} required />
                </label>
                <button className="button-primary" disabled={busy}>{busy ? "Verifying…" : "Verify and finish setup"}</button>
                <button type="button" className="button-secondary" disabled={busy} onClick={cancelEnrollment}>Cancel setup and sign out</button>
              </form>
            </>
          )}
          {mode === "mfa" && (
            <form className="auth-form" onSubmit={submitCode}>
              <label>
                <span className="form-label">One-time code</span>
                <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} required />
              </label>
              <button className="button-primary" disabled={busy}>{busy ? "Verifying…" : "Verify and sign in"}</button>
              <button type="button" className="button-secondary" onClick={() => { setMode("login"); setCode(""); }}>Back to sign in</button>
            </form>
          )}
          <div className="auth-foot">Access is provisioned by an existing Super Admin. There is no public registration.</div>
        </section>
      </main>
    </div>
  );
}
