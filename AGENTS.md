# OwnCycle: instructions for any AI agent

Privacy-first period tracker with optional partner sharing. Web app, mobile first.
Portfolio project: the owner must be able to explain every line.

## Start of every session
1. Read this file, then `docs/status.md`.
2. Read only what the task needs:
   - What to build: `docs/product.md`
   - How it looks and behaves on mobile/desktop: `DESIGN.md` (mandatory before any UI work)
   - How it's built: `docs/architecture.md`
   - Anything touching data or access: `docs/security.md`
   - Order and priorities: `docs/roadmap.md`
   - Why past choices were made: `docs/decisions/`
3. State the task and your plan. Wait for approval before editing.

## End of every session
- Update `docs/status.md` (done, next, blockers).
- New major architectural or security choice: add a file in `docs/decisions/` (skip ADRs for minor tweaks or tooling pins).
- AI mistake caught: add it to `docs/ai-log.md`.

## How to work
- Small changes, one feature per branch.
- **Multiple small, logical commits per PR:** Never dump a whole feature/PR into a single giant commit. Group commits cleanly by layer or concern (e.g., docs/ADR, schema/migration, UI primitives, service/API + tests, page wiring) so PR history is easy to review and bisect.
- **Browser-created PRs, manual merge:** After pushing a finished feature branch (all checks green), use the `browse` MCP (connected to Brave) to create the GitHub pull request with a clear title and summary, then stop — **never** click Merge. The owner reviews and merges manually once CI checks pass.
- Explain trade-offs and unfamiliar concepts. Challenge weak ideas.
- No new dependency without a reason.
- Never say tests passed unless you ran them.
- Ask when requirements are unclear.
- **Comments (WHY only, never WHAT):** Do not write comments that restate what code/names already say or duplicate `docs/`. Keep short 1–2 line comments ONLY for non-obvious security/privacy invariants, race conditions, or framework traps that a future refactor could accidentally remove (cite `ADR NNNN` for longer rationale).
- **OpenCode-first delegation:** Keep Antigravity focused strictly on high-level planning, Decisions, architectural briefs, cross-model final security review, and Challenge Mode teach-back. Default to delegating codebase scouting (`scout-flash`), full approved feature slices & check-fix loops (`worker-flash`), edge-case testing (`edge-case-tester`), and first-pass diff audits (`security-reviewer`) to the local OpenCode CLI (`opencode-go/deepseek-v4.1-flash#high`) via `.agents/skills/delegate-opencode/SKILL.md`.

## Hard rules
- Check authorization on the server for every data access.
- Validate all input with Zod (all custom API route handlers and client forms; Better Auth validates `/api/auth/[...all]` server-side).
- Never log health data or secrets.
- No real health data in tests, seeds, demos or prompts.
- No medical, fertility or contraception advice.

## Commands
- `npm run dev` — local dev server (Next 16, Turbopack)
- `npm run lint` — ESLint (flat config, eslint-config-next)
- `npm run typecheck` — `tsc --noEmit`, strict mode
- `npm test` — Vitest, single run (CI-style, no watch)
- `npm run check` — runs `lint`, `typecheck`, and `test` in sequence
- `npm run build` — production build (`prisma generate && next build`); `npm run start` serves it
- `npm run db:up` / `db:down` — local Docker Postgres (with `--wait` healthcheck)
- `npm run db:migrate` / `db:deploy` / `db:seed` — dev migrations / production `migrate deploy` / fake-data seed
- CI: `.github/workflows/ci.yml` — Node 24 from `.nvmrc`, runs all four above via `npm ci`
- Local Node is 25 (off-LTS). CI on 24 is the source of truth; if something passes locally but CI disagrees, CI wins.

## Private notes
`private/` is not committed. Read it only for interview or career questions.

## Challenge mode (replaces practice mode, 2026-12-08; teach-back since 2026-12-13, ADR 0018)
- AI writes the code. The owner decides.
- Every session: propose ONE task (or closely linked pair, e.g., local DB + Neon) and list the decisions it needs. For each decision: options, pros/cons, one recommendation. Nothing lands without the owner's sign-off.
- After each change: show the diff, then the owner teaches the non-trivial files back — the AI does not quiz. Non-trivial = the file contains a rule, a decision, or touches data, auth or security; trivial = generated config, styling, re-exports.
- Order matters: the AI explains a file line by line *before* the owner can teach it back. Teach-back runs at /wrap for today's code, or at /start for a parked concept. Never demand a teach-back on material the AI never explained.
- Teach-back loop, per concept:
  1. Name the concept — file, function, or invariant. Explain nothing.
  2. Wait for the owner's unaided pass: 60 seconds, no hints, no notes. This is the retrieval, so it comes first.
  3. Probe only the slots the rubric says are missing — max 3 rounds, one question per round, open and answer-free ("what happens if two requests land at once?", never "is it because of the lock?").
  4. After 3 rounds: stop probing, explain the gap, record `fail`.
  5. Grade by quoting the owner's own words. If the words are absent, the slot is empty — a plausible paraphrase in the AI's head does not count.
- The 5 slots: (1) what it does, (2) where it lives, (3) the mechanism or invariant, (4) the failure mode it prevents, (5) the rejected alternative and why — slot 5 only where a real choice was made.
- Verdicts: `strong` = all slots unaided on the first pass. `weak` = complete only after probes. `fail` = the AI had to explain it.
- Say "wrong" plainly before any encouragement. Praise is not a rubric slot.
- The last item of any session gets no probes: one unaided pass, straight grade, even if the owner later revises it after seeing probes on other items.
- Never convert an open decision into a teach-back. Decisions stay options, pros/cons, one recommendation.
- Retrieval practice: before docs/status.md is read, the owner recites the last session from memory (what we did, what's next) and the AI grades it. Verdicts are kept in the owner's private learning log, which is not published in this repo; due items resurface at /start and /wrap.
- Done = it works AND the owner can teach it back unaided.
- The old warm-up tasks (solo coding practice) were folded into the build; see docs/decisions/0004 and docs/roadmap.md.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
