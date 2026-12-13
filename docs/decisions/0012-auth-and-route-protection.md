# 0012: Auth, Email Verification, Google OAuth, and Defense-in-Depth Route Protection

Context: Task 4 (2026-12-10) adds real user accounts to Cycle. Auth decisions are hard to unwind once production users exist, so key choices are recorded here.

Options and decisions, per choice:

- **Primary keys on auth tables (`User`, `Session`, `Account`, `Verification`):** Better Auth default random strings vs consistent UUIDs. Decision: keep UUID primary keys everywhere via `advanced.database.generateId: "uuid"`, with `onDelete: Cascade` from `Session` and `Account` to `User`.
- **Sign-in & verification model:** Unverified email/password vs email/password with verification only vs email/password with verification + Google OAuth (OAuth 2.0 / OIDC) vs passwordless OTP. Decision: Email + Password with `requireEmailVerification: true` (`autoSignInAfterVerification: true`, `sendOnSignIn: true`) delivered via Resend in production (fails closed if `RESEND_API_KEY` is missing; logs link to local terminal only in non-production) **plus** "Continue with Google" (conditional on `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`). This gives recruiters/strangers 1-click verified sign-in in production without requiring a custom sending domain for Resend's sandbox sender, while teaching both credential verification tokens and OAuth 2.0 `Account` linking.
- **Route protection pattern:** Server-only checks vs middleware-only checks vs Defense in Depth. Decision: Defense in Depth:
  - Layer 1 (`src/proxy.ts`, Next.js 16): optimistic cookie-presence redirect on protected UI pages (`/dashboard/:path*`) for UX only — never trusted for security and never matched on `/api/*`.
  - Layer 2 (`src/lib/session.ts` DAL): authoritative Postgres-backed `auth.api.getSession({ headers })` via `requireSession()` (redirects to `/login` in Server Components) and `requireApiSession()` (returns `401` JSON with `Cache-Control: no-store` in API routes). Prevents stale/revoked cookie reuse and middleware-bypass flaws (e.g., CVE-2025-29927).

Consequences: Every protected page and API route must call `requireSession()` / `requireApiSession()`. Production requires `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET` in Vercel, while CI uses a build-only dummy `BETTER_AUTH_SECRET` in `.github/workflows/ci.yml` so production stays fail-closed.
