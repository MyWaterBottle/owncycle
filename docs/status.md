# Status

Shipped and live at https://owncycle.brandondam.dev — Tasks 1–9 and UX-1 through UX-5b. Every item below is merged to `main`, covered by the checks in `AGENTS.md`, and running in production.

## Shipped

- **Tasks 1–3 & Prep A–B** (2026-12-11..12): user stories and screens (`docs/product.md`, `DESIGN.md`), scaffold + CI + Vercel deploy, Prisma schema and 10 migrations on Neon, isolated `cycle_test` Postgres harness, OWASP headers, the `YYYY-MM-DD` UTC date contract, and the 4-agent OpenCode delegation pipeline.
- **Task 4** (2026-12-12): Better Auth 1.7.30 live — email verification, Google OAuth, defense-in-depth route protection, anti-enumeration signup/login responses (ADRs 0012–0013).
- **Tasks 5–6** (2026-12-12, PRs #8–#12): `/api/periods` CRUD, envelope-encrypted `privateNote` with `rotateKek()`, PostgreSQL `EXCLUDE USING gist` overlap guard, MAD-adaptive `estimateNextCycle()`, data-minimized long-gap override, per-day flow (ADRs 0011, 0014).
- **Tasks 7–8** (2026-12-12, PRs #13–#14): multi-viewer single-use hashed invites with `FOR NO KEY UPDATE` caps, per-viewer `SharingPreferences`, zero-leak partner projections, HTTP-404-guarded partner route, SHA-256 hash-chained `AuditEvent` log (ADRs 0015–0016).
- **Task 9** (2026-12-13, PR #19): self-service `DELETE /api/account` with ordered locks and `PARTNER_REVOKED` audit appends, persistent atomic PostgreSQL rate limits, recursive log redaction, `npm run security:check` plus an AI PR review gate (ADR 0019).
- **UX-1 to UX-3** (2026-12-12, PRs #15–#17, ADR 0017): shared `src/components/ui/` primitives, interactive Cycle Arc with 1-tap flow, interactive History with SVG rhythm chart and two-way inspector, reversible viewer-only mode, server-gated Partner View.
- **UX-4** (2026-12-13, PR #18, ADR 0017): installable PWA and privacy-preserving Web Push — VAPID, hourly idempotent cron, SSRF-guarded endpoints, 10-device cap, discreet lock-screen copy.
- **UX-5** (2026-12-13, PR #20, ADR 0020): clarity and pending-state pass across every screen — `Disclosure`/`Skeleton`/shared `SwitchRow` primitives, per-field pending, chained writes, deterministic first paint from a server-resolved today, `loading.tsx` + `error.tsx` boundaries.
- **UX-5b** (2026-12-13, PR #21, ADR 0021): AI review-gate repair — session header and user agent, `reasoning_effort` retry, 300 s timeout, and exit code 2 (blocking findings) separated from exit code 1 (reviewer could not run), with fork PRs still isolated to the base-branch script.

## Next

- **Task 10 — demo mode with fake data: planned, deferred.** Nothing is built. Deliberate: a seeded public sandbox needs its own data-lifecycle and abuse story, and the product is already inspectable through the source and the docs.
- **Task 11 — README, diagram, decisions, short video:** the README rewrite that accompanies this mirror closes the first half of that task.
- Deferred to v2 by decision, not by omission: set/forgot password for OAuth-only accounts, `mood` and daily check-in, partner push notifications, email reminders, French, dark mode (see `docs/product.md`).

## Open

- GitHub `Protect main` ruleset (require PR + the `build` check, per ADR 0009) is not enabled yet — it waits on GitHub Student Pro. CI already runs on every pull request.
- The AI review gate trusts owner-authored PRs with their own reviewer script (ADR 0021, deliberate so a fix to the gate can be validated before merge). Revisit if the repo ever takes outside contributors. `AI_REVIEW_TIMEOUT_MS` and `AI_REVIEW_REASONING_EFFORT` are the knobs if reviews start timing out.
- DMARC is `p=quarantine`; watch Hotmail/Outlook junk placement while the domain builds sending reputation.
- The roadmap boxes for Tasks 5–9 and UX-1–UX-5b stay unticked **on purpose**: this project's completion bar is "it works *and* the owner can teach it back unaided", and the teach-back backlog is tracked in the owner's private learning log. The build, the tests and the production deploy are done; the boxes track a learning gate, not a shipping gate.

## Blockers

None.

## Notes

- TypeScript is pinned at ~5.9.3 (TS 7 exists; the Next toolchain is proven on 5.9 — revisit as its own task). Prisma is pinned at 6.12.0 for the same reason.
- Local Node is 25 (off-LTS); CI on Node 24 from `.nvmrc` is the source of truth.
- CI sets a build-only dummy `BETTER_AUTH_SECRET`; production fails closed without the real one.
- The upstream private repo slug and its local Docker database are still `cycle-tracker-app` / `cycle`; only the user-facing branding is OwnCycle.
