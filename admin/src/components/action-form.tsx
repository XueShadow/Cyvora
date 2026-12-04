"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export type ActionField = {
  name: string;
  label: string;
  placeholder?: string;
  type?: "text" | "email" | "select" | "textarea";
  options?: { label: string; value: string }[];
  required?: boolean;
  defaultValue?: string;
};

type Props = {
  endpoint: string;
  title: string;
  description?: string;
  fields: ActionField[];
  submitLabel: string;
  danger?: boolean;
};

async function postJson(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
}

async function readJson(response: Response): Promise<{ error?: string; message?: string; status?: string }> {
  return response.json().catch(() => ({}));
}

export function ActionForm({ endpoint, title, description, fields, submitLabel, danger = false }: Props) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(fields.map((field) => [field.name, field.defaultValue ?? ""])),
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [code, setCode] = useState("");
  const router = useRouter();

  async function sendAction() {
    const response = await postJson(endpoint, values);
    const result = await readJson(response);
    if (response.status === 428) {
      const challengeResponse = await postJson("/api/auth/reauth-challenge", {});
      const challenge = await readJson(challengeResponse);
      if (!challengeResponse.ok) throw new Error(challenge.error ?? "MFA reauthentication could not be started.");
      if (challenge.status === "verified") return sendAction();
      setReauth(true);
      return;
    }
    if (!response.ok) throw new Error(result.error ?? "The action failed.");
    setMessage(result.message ?? "Action completed.");
    setError("");
    setValues(Object.fromEntries(fields.map((field) => [field.name, ""])));
    router.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await sendAction();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyAndContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await postJson("/api/auth/reauth-verify", { code });
      const payload = await readJson(result);
      if (!result.ok) throw new Error(payload.error ?? "MFA verification failed.");
      setReauth(false);
      setCode("");
      await sendAction();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "MFA verification failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="action-card">
      <h3 className="action-title">{title}</h3>
      {description && <p className="action-description">{description}</p>}
      {reauth ? (
        <form className="field-stack" onSubmit={verifyAndContinue}>
          <label>
            <span className="form-label">Authenticator code</span>
            <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={code} onChange={(event) => setCode(event.target.value)} required />
          </label>
          <button className="button-primary" disabled={busy}>{busy ? "Verifying…" : "Verify and continue"}</button>
        </form>
      ) : (
        <form className="field-stack" onSubmit={submit}>
          {fields.map((field) => (
            <label key={field.name}>
              <span className="form-label">{field.label}</span>
              {field.type === "select" ? (
                <select className="select" value={values[field.name] ?? ""} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} required={field.required !== false}>
                  <option value="" disabled>Select…</option>
                  {field.options?.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              ) : field.type === "textarea" ? (
                <textarea className="textarea" rows={3} maxLength={2000} placeholder={field.placeholder} value={values[field.name] ?? ""} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} required={field.required !== false} />
              ) : (
                <input className="input" type={field.type ?? "text"} maxLength={field.type === "email" ? 254 : undefined} placeholder={field.placeholder} value={values[field.name] ?? ""} onChange={(event) => setValues({ ...values, [field.name]: event.target.value })} required={field.required !== false} />
              )}
            </label>
          ))}
          <button className={danger ? "button-danger" : "button-primary"} disabled={busy}>{busy ? "Working…" : submitLabel}</button>
        </form>
      )}
      {error && <div role="alert" className="notice error">{error}</div>}
      {message && <div role="status" className="notice">{message}</div>}
    </section>
  );
}
