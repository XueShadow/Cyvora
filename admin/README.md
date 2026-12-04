# Cyvora Super Admin (TypeScript)

This is a separate Next.js application and deployment for the Super Admin panel. Laravel remains the current production panel; do not retire or redirect it until the replacement reaches validated feature parity and a cutover is explicitly approved.

## Requirements

- Node.js 22.x–24.x and npm 10+
- A dedicated admin origin (for example `https://admin.example.com`)
- The existing Supabase project and the `202611230002_super_admin_panel.sql` migration
- A shared HTTPS Redis REST store for production rate limits

## Local setup

```powershell
Copy-Item .env.example .env.local
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npm install
npm run dev
```

Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_ORIGIN` (`http://127.0.0.1:3001` locally), and a generated 32-byte base64 `ADMIN_SESSION_SECRET` in `.env.local`. The service-role key and session secret are server-only. Never use `NEXT_PUBLIC_` for either secret or expose them to the browser.

For production also configure `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `TRUSTED_PROXY_HOPS`. The ingress proxy must sanitize the incoming `X-Forwarded-For` header and ensure the address selected by the configured hop count is the actual client. Production requests fail closed if shared rate limiting or trusted proxy configuration is missing.

Configure Supabase Auth with the deployed admin origin and the exact recovery callback `https://admin.example.com/password/reset`. Do not enable public administrator signup. Each administrator must already have a verified Supabase account, be assigned a server-side `app_metadata.role`, and enroll a verified MFA factor. A verified TOTP or phone factor is supported.

## Provisioning a first administrator

After applying the admin migration, provision an existing verified Supabase account from a trusted operator environment:

```powershell
$env:ADMIN_USER_ID = "<verified Supabase user UUID>"
$env:ADMIN_ROLE = "super_admin"
npm run provision-admin
```

The script uses the service-role key only in the local/server process, checks the account and verified email, assigns only `app_metadata.role`, and writes append-only audit entries. Do not put credentials in the command line or commit them. The account must sign in and complete MFA enrollment before access is granted.

## Security boundaries

- Sessions are AES-GCM encrypted, HttpOnly, SameSite=Strict cookies. The browser never receives an access token or service-role key.
- Every protected request revalidates the Supabase user, confirmed email, trusted `app_metadata.role`, verified MFA factor, AAL2, admin-directory email/role, and suspension status.
- Sensitive mutations require MFA verification within five minutes and same-origin requests. Session and MFA transitions use bounded lifetimes and rate limits.
- Service-role access is restricted to operational views, Auth administration, append-only auditing, deletion workflows, and user-owned storage cleanup. Dataset reads and trusted-intelligence actions use the administrator JWT and existing RLS/Edge Function checks.
- Account deletion requires independent approval, a separate executor, target-email and phrase confirmation, storage cleanup before Auth deletion, and auditable workflow status. Self-review and self-deletion are rejected.
- Data views omit original scan text, private communications, report descriptions/identities, invitation tokens, provider secrets, and Auth/session tokens. Provider activity is historical only.
- Proxy generates a per-request CSP nonce for rendered pages; response data is marked no-store. Only style attributes are allowed inline for fixed layout/chart styles; inline scripts are not allowed in production.

## Included modules

Dashboard; user directory and suspend/reactivate/deletion-request actions; independent deletion review/execution; family directory/details/invitation revocation; scan and report metadata; trusted-intelligence review, dispute resolution and dataset evaluation/release; provider history; usage; security events; audit log; and role administration. The Supabase Edge Function remains the policy boundary for trusted-intelligence operations.

## Verification

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

Production deployment remains blocked until the callback URL and Supabase keys are configured, the admin migration is applied to staging, live MFA/AAL2 and RLS/Edge Function checks pass, and feature parity is verified against the Laravel panel.
