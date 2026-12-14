# OwnCycle

Privacy-first period tracker where sharing is optional, tiered, revocable, and enforced on the server.

**Live:** https://owncycle.brandondam.dev

Log a cycle retroactively in one batch, see a clearly labelled estimate, and give a trusted person access to only the fields you switch on — with a tamper-evident log of every time they looked. The interesting part of this repository is not the calendar UI; it is the privacy model, the invariants that live in PostgreSQL instead of in TypeScript, and the audit trail.

## Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16.5 (App Router, Turbopack), React 19, TypeScript 5.9 (strict) |
| Data | PostgreSQL, Prisma 6.12 (10 hand-written migrations), `btree_gist` exclusion constraints |
| Auth | Better Auth 1.7 — email verification, Google OAuth, Postgres-backed sessions |
| Validation | Zod 4 at every route handler and client form boundary |
| UI | Tailwind 4, a small hand-built component set in `src/components/ui/` |
| Crypto | Node `crypto` — AES-256-GCM envelope encryption, versioned KEK keyring |
| Testing | Vitest 5 — unit + integration against a real, isolated Postgres database |
| Delivery | Docker Compose (local), GitHub Actions (9-step CI), Vercel + Neon, Cloudflare DNS, Resend |
| Mobile | Installable PWA with Web Push (VAPID), push-only service worker, no caching layer |

## Security & Data Integrity Highlights

1. **Envelope encryption with real key rotation.** A versioned KEK keyring in environment variables wraps a per-user DEK in `UserEncryptionKey`; owner-only private notes are encrypted with AES-256-GCM, a unique 96-bit IV per write, and AAD bound to `userId:periodId:privateNote`, so a swapped user or period fails the auth tag. `rotateKek()` re-wraps DEKs without re-encrypting a single `Period` row. → [Overview](docs/security.md) · [ADR 0011](docs/decisions/0011-envelope-encryption-for-private-notes.md)

2. **Overlapping periods are impossible at the database level.** A `btree_gist` exclusion constraint — `EXCLUDE USING gist ("userId" WITH =, daterange(start, end) WITH &&)` — makes the invalid state unrepresentable, alongside `CHECK` constraints (no self-invite, no self-accept, not accepted-and-revoked) and a partial unique index on active `(ownerId, partnerId)`. Bad input is rejected twice: Zod at the boundary, PostgreSQL as the authority. → [ADR 0010](docs/decisions/0010-integrity-and-audit-strategy.md) · [Overview](docs/security.md)

3. **Concurrency correctness under `READ COMMITTED`.** `count()` + `create()` inside a transaction is not serialized, and an early version let the viewer cap reach 6 with 7 pending invites. Fixed with per-owner `SELECT … FOR NO KEY UPDATE` serialization and conditional `updateMany`, so a simultaneous double-accept of one invite token cannot both succeed. Account deletion locks in ascending key order with a bounded retry loop, and every claim is pinned by a concurrency integration test. → [ADR 0015](docs/decisions/0015-partner-invites-and-multi-viewer.md) · [Overview](docs/security.md)

4. **Tamper-evident audit log.** Every partner read, accept, preference change and revoke is appended with a per-owner monotonic `sequence` and a SHA-256 `hash` chained over `prevHash` + actor + action + timestamp. `verifyAuditChain()` detects interior edits, row swaps, middle deletions and mixed-owner splices, and the docs state its limit plainly: without an external anchor, tail truncation is out of reach. The log carries zero health data. → [ADR 0016](docs/decisions/0016-per-viewer-sharing-and-audit-hash-chain.md)

5. **Tiered, server-enforced sharing plus privacy-preserving push.** Every partner field is an explicit opt-in checked on each request, not just painted by the UI; turning the master switch off clears its children, and a denied route returns HTTP `404` rather than a "not available" card. A real leak was found and fixed here: relative `dayNumber` offsets let a partner derive exact dates. Web Push keeps zero health data in payloads and lock-screen copy, validates endpoints against SSRF, caps 10 devices per user, and authenticates its hourly cron with `CRON_SECRET` + `timingSafeEqual`. → [ADR 0006](docs/decisions/0006-tiered-partner-sharing.md) · [ADR 0017](docs/decisions/0017-ux-polish-viewer-mode-and-pwa-push.md)

## Architecture

```mermaid
flowchart LR
  U["Browser / installed PWA"] --> R["Next.js App Router<br/>server components + route handlers"]
  R --> Z["Zod validation"]
  Z --> S["Service layer<br/>rules, ownership, sharing tiers"]
  S --> P["Prisma"]
  P --> DB[("PostgreSQL<br/>EXCLUDE USING gist<br/>partial unique indexes<br/>hash-chained AuditEvent")]
  S --> E["Envelope encryption<br/>KEK -> per-user DEK<br/>AES-256-GCM + AAD"]
  C["Vercel Cron / GitHub Actions<br/>hourly"] --> W["GET /api/cron/reminders<br/>CRON_SECRET + timingSafeEqual"]
  W --> S
  S --> V["Web Push (VAPID)<br/>zero health data in payload"]
```

Request path: UI → route handler → Zod → service (rules + permissions) → Prisma → PostgreSQL. Predictions are computed, never stored. Full detail in [`docs/architecture.md`](docs/architecture.md); the schema itself is [`prisma/schema.prisma`](prisma/schema.prisma).

## AI-Assisted Engineering Workflow

AI writes most of the code here; the decisions, the reviews and the verification are structured so that this stays auditable rather than vibes-based.

- **Four scoped subagents** in [`.opencode/agents/`](.opencode/agents/) — `scout-flash` (codebase reconnaissance), `worker-flash` (approved feature slices and check-fix loops), `edge-case-tester` (adversarial tests, `it.fails` pins for suspected bugs), `security-reviewer` (first-pass diff audit). Each carries an explicit permission block, so a shell-less reviewer cannot run `git diff` and a tester cannot spawn an unconstrained agent. Delegation rules live in [`.agents/skills/delegate-opencode/SKILL.md`](.agents/skills/delegate-opencode/SKILL.md).
- **An AI security review that runs in CI**, in [`.github/workflows/security-review.yml`](.github/workflows/security-review.yml). It extracts its own script from the trusted base branch with `git show`, so a fork PR cannot execute its own reviewer with the API key in the environment. Output is redacted and bounded before it reaches a PR comment, and the exit codes are distinct on purpose: **2 = blocking findings**, **1 = the reviewer could not run**. Collapsing those two into one code is how a crashed reviewer starts reporting "findings" — the repair is [ADR 0021](docs/decisions/0021-ai-review-gate-repair.md).
- **18 dated entries in [`docs/ai-log.md`](docs/ai-log.md)**, each naming a concrete AI defect, how it was caught, and what changed — an all-zero KEK accepted from `.env.example`, `P2022` 500s because production built without `prisma migrate deploy`, the `count` + `create` cap race, the `dayNumber` date leak, `redactValue()` walking a `Buffer` byte-by-byte, and quadratic email/JWT regexes at 387 ms on a 16 KB flood.
- **21 ADRs in [`docs/decisions/`](docs/decisions/)**, including the ones that record a rejected idea and why: no client-side E2EE, no fertility prediction, and a feature merged in PR #23 and deliberately reverted in PR #24.

The honest framing: this is a one-person project where the AI is a fast implementer and the owner is the reviewer, the decision-maker, and the person who has to explain every line. The workflow is documented so that claim is checkable.

## Local Quickstart

Requires Docker, Node 24 (`nvm use`), and PostgreSQL reachable through Docker Compose.

```bash
nvm use                  # Node 24 from .nvmrc — CI's version is the source of truth
npm ci                   # installs deps and runs `prisma generate`
docker compose up -d --wait
cp .env.example .env     # then fill in BETTER_AUTH_SECRET and ENCRYPTION_KEK_KEYS
npm run db:deploy        # apply migrations
npm run db:seed          # fake demo data only — never real health data
npm run dev              # http://localhost:3000
```

### Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Pooled Postgres connection used by the app at runtime |
| `DIRECT_URL` | Direct (non-pooled) connection used by `prisma migrate deploy` |
| `TEST_DATABASE_URL` | Isolated local database for `npm run test:integration` (must end in `_test`) |
| `BETTER_AUTH_SECRET` | 32-byte random secret; production fails closed without it |
| `BETTER_AUTH_URL` | Public origin — `http://localhost:3000` locally, the live URL in production |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional; required only for "Continue with Google" |
| `RESEND_API_KEY` / `EMAIL_FROM` | Verification email delivery; unset locally, links log to the terminal |
| `ENCRYPTION_KEK_ACTIVE_VERSION` / `ENCRYPTION_KEK_KEYS` | Versioned KEK keyring (JSON map). Blank in `.env.example` so copying it fails closed |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web Push keypair; missing keys fail closed on push routes |
| `CRON_SECRET` | Bearer secret for the hourly reminder dispatch endpoint |

## Quality Gates

```bash
npm run check            # eslint + tsc --noEmit + vitest unit tests
npm run test:integration # migrations + services against a real Postgres
npm run security:check   # deterministic secret / redaction audit
npm run build            # prisma generate + next build
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs nine steps against an ephemeral `postgres:17` service on Node 24 from `.nvmrc`: `prisma validate`, lint, typecheck, `security:check`, unit tests, integration tests, and a production build.

The current suite stands at **1,413 passing Vitest tests (0 failing)** across 70 test files — unit plus integration against a real, isolated PostgreSQL 17.

## Intentionally Not Built

Scope that was declined on purpose, from [`docs/product.md`](docs/product.md) and [`docs/security.md`](docs/security.md):

- **No end-to-end encryption.** Encryption is server-side, so whoever runs the server can read the data. The threat model is a database or backup leak, not a hostile operator, and the UI copy says exactly that.
- **No external anchor for the audit chain.** The hash chain detects interior tampering; a full-database operator could still truncate the tail.
- **No medical, fertility, ovulation or contraception advice.** Estimates are labelled estimates, computed from a median of up to six cycles with a MAD-derived window.
- **No native iOS/Android binaries, no offline sync, no messaging, no microservices, no chatbot.** An installable PWA instead.
- **No streaks, scores, or mood-guessing games.** No compliance certifications, and no legal claims.
- **No demo mode yet** (Task 10 in the roadmap): deferred rather than half-built.

## Documentation

| Document | What it holds |
|---|---|
| [`docs/product.md`](docs/product.md) | User stories, screens, and what is deliberately out of scope |
| [`docs/architecture.md`](docs/architecture.md) | Data model, the `YYYY-MM-DD` contract, API surface, prediction math |
| [`docs/security.md`](docs/security.md) | Threat table, required allowed/denied tests, honest limits |
| [`docs/decisions/`](docs/decisions/) | 21 ADRs, including rejected alternatives |
| [`docs/ai-log.md`](docs/ai-log.md) | Every AI defect caught in this project, and the fix |
| [`docs/status.md`](docs/status.md) | What is shipped, what is next, what is open |
| [`DESIGN.md`](DESIGN.md) | Design system and mobile interaction rules |
| [`SECURITY.md`](SECURITY.md) | How to report a vulnerability privately |

## License

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Brandon Dam.
