# Security Policy

OwnCycle stores intimate health data. If you find a vulnerability, please report it privately and give me a chance to fix it before it is public.

## Reporting a vulnerability

Use GitHub's private reporting: **Security** tab → **Advisories** → **Report a vulnerability** on this repository.

- Do not open a public issue, pull request, or discussion for a security problem.
- Include what you did, what happened, and the smallest reproduction you can manage (URL, request, payload).
- I aim to acknowledge within 5 business days and to ship a fix or a mitigation plan within 30 days for confirmed issues.
- Please do not access, modify, or retain other people's data while testing. Use your own account, and if you stumble onto someone else's data, stop and tell me — do not download it.
- I will credit you in the advisory if you want credit. There is no paid bounty.

## Scope

In scope — this application's own code and configuration:

- Authentication and session handling (`src/lib/auth*`, `src/app/api/auth`, route protection).
- Authorization on every data path: periods, per-day flow, private notes, invites, partner relationships, sharing preferences, audit log, account deletion, reminders, push subscriptions.
- The envelope-encryption implementation (`src/lib/encryption.ts`): key handling, IV reuse, AAD binding, `rotateKek()`.
- Invite tokens (single use, hashed at rest, 48 h TTL), rate limiting, log redaction, security headers, the push endpoint validator.
- Database-level invariants in `prisma/migrations/` (overlap exclusion, partial unique indexes, `CHECK` constraints) and the audit hash chain.
- CI/CD supply-chain issues in `.github/workflows/` — for example a path where an untrusted pull request could reach a secret.

Out of scope:

- Findings that require the production database, Vercel, Neon, Cloudflare, or Resend credentials — a compromised infrastructure operator is an assumed threat, not a vulnerability (see Limits).
- Missing headers or "best practice" recommendations with no demonstrated impact.
- Rate-limit tuning, email deliverability, DMARC reports, and theoretical denial of service against a single-user personal deployment.
- Reports from automated scanners with no working proof of concept.
- Anything about the upstream private development repository.

## Security model, in one paragraph

Envelope encryption is applied at the application layer: a versioned KEK lives in environment variables, each user gets a wrapped per-user DEK in `UserEncryptionKey`, and optional owner-only `privateNote` values are encrypted with AES-256-GCM using a unique 96-bit IV and AAD bound to `${userId}:${periodId}:privateNote` (ADR 0011). Business invariants are enforced by PostgreSQL rather than by TypeScript: a `btree_gist` exclusion constraint makes overlapping periods impossible, partial unique indexes and `CHECK` constraints guard partner relationships, and concurrency-sensitive paths (`FOR NO KEY UPDATE`, atomic `updateMany`) are covered by dedicated integration tests. Partner sharing is tiered and server-enforced on every request, with a 404 for a denied route and projections that never carry an unshared field. Every partner action is appended to a per-owner SHA-256 hash-chained `AuditEvent` log with no health data inside it (ADR 0016). Push notifications carry zero health data.

## Honest limits

These are design decisions, not oversights. Do not report them as vulnerabilities; report a case where the behaviour is worse than described here.

1. **Not end-to-end encrypted.** Encryption happens on the server, so whoever operates the server — or holds the KEK from the environment — can decrypt `privateNote`. The threat model is a database or backup leak, not a hostile operator. That is why the UI says "encrypted at rest on the server", never "only you can read this" (ADR 0011).
2. **The audit hash chain has no external anchor.** Per-owner monotonic `sequence` plus `prevHash`/`hash` detects interior edits, row swaps, middle deletions and mixed-owner splices. Without an append-only anchor outside the database, an operator with full database access could still truncate the tail or rewrite the entire chain (ADRs 0010, 0016). `verifyAuditChain()` reports what it can and does not claim more.
3. **No compliance claims.** Nothing here is HIPAA-, GDPR-, or SOC 2-certified, and nothing in this repository is medical advice.
4. **Single-maintainer deployment.** This is a portfolio-grade personal project on Vercel + Neon. Availability, backup retention, and on-call response are best-effort.

Full detail: [`docs/security.md`](docs/security.md), [`docs/decisions/0010`](docs/decisions/0010-integrity-and-audit-strategy.md), [`0011`](docs/decisions/0011-envelope-encryption-for-private-notes.md), [`0016`](docs/decisions/0016-per-viewer-sharing-and-audit-hash-chain.md), [`0019`](docs/decisions/0019-account-deletion-rate-limits-and-security-gate.md).

## Secrets

No real credential has ever been committed to this repository. `.env` is ignored; `.env.example` ships every secret blank on purpose so that copying it fails closed instead of starting with a public key. If you believe a secret did leak, that is a vulnerability — report it privately, do not paste the value in an issue.
