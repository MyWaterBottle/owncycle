# 0019. Account Deletion, Persistent Rate Limiting, Log Redaction & Automated Security Gate

Date: 2026-12-13
Status: Accepted

## Context
OwnCycle is approaching launch (Task 9). Before opening the app to strangers and demos:
1. Users need a self-service `DELETE /api/account` flow that works for both email+password and Google OAuth-only accounts without breaking other owners' tamper-evident `AuditEvent` hash chains or leaving orphaned verification tokens.
2. Better Auth's default rate limiter stores counters in memory, which does not survive Vercel serverless cold starts or multi-instance concurrency, and custom sensitive endpoints (`/api/invites/accept`, `DELETE /api/account`, etc.) lacked persistent rate limiting.
3. Sensitive data (health fields, `/invite/<token>` bearer URLs, auth headers, emails, database URLs) must never leak into logs or future error monitors.
4. Security invariants documented in `docs/security.md` and `AGENTS.md` should be enforced automatically on every PR rather than relying solely on manual review.

## Decisions

### 1. Self-Service Account Deletion (`DELETE /api/account`)
- **Re-authentication:** Require typed `"DELETE"` confirmation for all users, plus password verification (via Better Auth's `verifyPassword`) whenever the account has a credential `Account` row; Google OAuth-only accounts confirm with `"DELETE"` plus their account email.
- **Deadlock-free cross-owner audit preservation:** Inside a single transaction, collect the deleting user's ID and every distinct `ownerId` from active viewer `PartnerRelationship` rows, sort all IDs lexicographically, lock them in ascending order (`FOR UPDATE` on the deleting user, `FOR NO KEY UPDATE` on each active owner), append `PARTNER_REVOKED` (`actorId = deletingUserId`) to each active owner's SHA-256 chain, remove matching `Verification` rows, and delete the `User` row so PostgreSQL `ON DELETE CASCADE` atomically wipes `Session`, `Account`, `Period`, `PeriodDay`, `UserEncryptionKey`, owned invites/relationships/audit logs, reminders, and push subscriptions.
- **Session cookie clearing:** The `200` response also clears Better Auth session cookies and returns `Cache-Control: no-store`.
- **Rejected alternatives:** Phrase-only deletion (weaker against unlocked-tab takeover for password users); Better Auth built-in email-link `deleteUser` (extra email round-trip and does not coordinate our sorted multi-owner audit chain lock cleanly).

### 2. Persistent PostgreSQL Rate Limiting (`RateLimitBucket` + `RateLimitStore`)
- **Storage & interface:** Add a `RateLimitBucket` table backed by a pluggable `RateLimitStore` interface (`src/lib/rate-limit.ts`). Each check executes one atomic `INSERT ... ON CONFLICT ("key") DO UPDATE` statement that resets expired windows or increments `LEAST("count" + 1, max + 1)` — eliminating TOCTOU read-then-write races and preventing integer overflow under sustained floods.
- **Privacy & IP extraction:** Keys are stored as HMAC-SHA256 digests (zero raw IP addresses or emails in the table). In Vercel production (`VERCEL=1`), `x-vercel-forwarded-for` is read first so client-spoofed `X-Forwarded-For` headers cannot bypass limits; IPv6 addresses are collapsed to `/64` prefixes.
- **Coverage:** Powers both Better Auth (`/api/auth/*` via `rateLimit.customStorage`) and custom abuse-sensitive endpoints (`DELETE /api/account`, `POST /api/invites/accept`, `POST /api/invites`, `POST /api/reminders/test`, `POST /api/reminders/subscriptions`, `POST /api/periods`). Expired buckets are pruned opportunistically and during the hourly reminders cron.
- **Rejected alternative:** Upstash Redis (industry standard at high QPS, but adds another external vendor, secret set, dependency, and CI setup at OwnCycle's current scale; the `RateLimitStore` abstraction keeps swapping to Redis a single-file change later).

### 3. Log Redaction & `no-console` Enforcement
- Provide a pure redaction module (`src/lib/redact.ts`) and structured JSON logger (`src/lib/logger.ts`) that scrub sensitive keys (`password`, `token`, `privateNote`, `startDate`, `endDate`, `flowLevel`, `email`, `cookie`, `authorization`, `p256dh`, `wrappedDek`, etc.) and sensitive string patterns (`/invite/<token>`, `Bearer ...`, `postgresql://...`, query tokens, emails, JWTs, long hex secrets) with circular-reference and depth protection, plus a Sentry-ready `redactEvent` helper for Task 13.
- Enforce ESLint `no-console: error` on `src/` outside `src/lib/logger.ts` (and the explicitly guarded local-dev email link fallback in `src/lib/email.ts`).

### 4. Two-Layer Automated Security-Reviewer Gate
- **Layer 1 (Always-blocking deterministic gate in CI):** `npm run security:check` (`scripts/security-check.mjs`) runs inside `.github/workflows/ci.yml` on every push/PR to enforce API `force-dynamic`, `Cache-Control: no-store`, `requireApiSession()` coverage, `CRON_SECRET` `timingSafeEqual`, zero `privateNote` leakage into partner modules, `prefetch={false}` on `/partner/` links, zero stray `console.*`, and zero placeholder KEKs/hardcoded secrets.
- **Layer 2 (Automated AI PR Security Reviewer via OpenCode Go):** `scripts/ai-security-review.mjs` and `.github/workflows/security-review.yml` diff each PR against `docs/security.md` and `AGENTS.md` Hard rules via OpenCode Go's OpenAI-compatible endpoint (`https://opencode.ai/zen/go/v1/chat/completions`, `deepseek-v4.1-flash`) using `secrets.OPENCODE_API_KEY`, posting a sticky PR comment and failing on `HIGH` findings while gracefully skipping when the secret is unset or a placeholder.

## Consequences
- Every deployment runs `20261213060000_add_rate_limit_buckets` automatically via `scripts/vercel-build.mjs` in production.
- Rate-limit counters survive serverless cold starts and concurrent lambdas without adding third-party infrastructure.
- Partner owners retain a verifiable, unbroken audit history when a linked viewer deletes their account.
- CI fails fast on deterministic security regressions and supports automated OpenCode Go AI diff reviews on PRs.
