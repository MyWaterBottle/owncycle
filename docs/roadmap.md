# Roadmap
Do tasks in order. No dates. A task is done when it works AND you can explain it.

> Public mirror note: Tasks 1–9 and UX-1 through UX-5b are built, tested, merged and live at https://owncycle.brandondam.dev. Their boxes stay unticked below because this list's completion bar also requires the owner's unaided teach-back, which is tracked privately and is not part of the shipped code. Task 10 (demo mode) is deferred.

Warm-up folded into the build (2026-12-08): the old solo tasks 1-4 (median function, period form, API route, SQL) now live inside tasks 3, 5 and 6. Refreshing happens through challenge mode: AI writes, you decide, you teach it back unaided.

## Build
- [x] 1. Confirm user stories with a tester, sketch screens. Done: product.md updated.
- [x] 2. Scaffold, CI, deploy. Done: blank page live, CI green. (Docker database folded into task 3, 2026-12-09.)
- [x] 3. Schema, migrations, Docker database, Prisma, Neon. Done: runs on a fresh database; Neon live via `/api/health`; you can explain a join, an index and a transaction.
- [x] 4. Sign up, log in, log out. Done: works in production at https://owncycle.brandondam.dev (Better Auth email verification + Google OAuth + Defense-in-Depth guards).
- [ ] 5. Period create, edit, delete: form, list, Zod-validated API + PostgreSQL `EXCLUDE USING gist` overlap constraint + server-side Envelope Encryption (`UserEncryptionKey` + `privateNoteEncrypted` AES-256-GCM/AAD + `rotateKek()`). Done: bad input and overlapping periods rejected by both Zod and Postgres; tests prove overlaps fail, others can't touch my records, and AAD tampering / KEK rotation work.
- [ ] 6. History, calendar, estimate: median cycle length. Done: shows a range or "not enough data"; median handles unsorted input and fewer than 2 entries, with tests.
- [ ] 7. Partner invite and accept (with concurrency test). Done: expired, used, and simultaneous double-accept links fail via atomic transaction.
- [ ] 8. Sharing choices, partner view, revoke + hash-chained partner access audit log. Done: all tests in security.md pass; owner can view partner access log and verify SHA-256 chain integrity.
- [ ] UX-1. Home experience redesign & shared UI primitives (`feat/ux-home-experience`, ADR 0017). Done: `src/components/ui/` primitives, interactive SVG Cycle Arc, 1-tap Today's Flow (`dayFlow` summary-projection PATCH), Home Mini-Calendar (confirmed vs dashed estimate + pre-filled `?start=`), toggleable in-app nudges, Rhythm Snapshot, 1-tap `Shared with you` (`prefetch={false}`), and first-run welcome state.
- [ ] UX-2. Interactive & scalable History (`feat/ux-history-interactive`, ADR 0017). Done: interactive SVG Cycle Rhythm Chart, derived insights strip, two-way Calendar ↔ Cycle Inspector, year/flow/note filters and grouping for 50+ cycles.
- [ ] UX-3. Reversible Viewer-Only Mode & Interactive Partner View (`feat/ux-viewer-mode-and-partner-view`, ADR 0017). Done: `User.trackingEnabled` toggle on `/signup` (auto-viewer from `/invite/[token]`) and `/account`, adaptive nav, viewer-side unlink, and server-gated interactive Partner View (Cycle Countdown Arc, Shared Calendar, Flow Pattern Bars).
- [ ] UX-4. Installable PWA & privacy-preserving mobile Web Push reminders (`feat/pwa-and-push-reminders`, ADR 0017). Done: `manifest.webmanifest`, icons, service worker, VAPID Web Push subscriptions, opt-in upcoming/late reminder toggles (or all off), and zero health data in push payloads/lock-screen previews.
- [ ] 9. Delete account, rate limits, log redaction, automated AI security-reviewer gate. Done: findings fixed and logged in `docs/ai-log.md`.
- [ ] UX-5. UI clarity and pending-state pass across every screen (`feat/ui-clarity-and-pending-states`, PR #20 merged, ADR 0020). Done: one scan path per screen (rare groups behind `Disclosure`), no control dims its siblings while saving, chained writes so a whole-object response cannot revert a field, refreshes keep the old data instead of dropping to a skeleton, deterministic first paint (server-resolved today in the user's saved timezone, so no hydration month jump and no arc flash), `loading.tsx` + `error.tsx` boundaries, and every save holds its busy label until the navigation lands. Unticked until the teach-back backlog is cleared.
- [ ] UX-5b. AI security-review gate repair (PR #21 merged, ADR 0021). Done: the reviewer sends the Go session header and user agent, retries without `reasoning_effort` on a 400, runs with a 300 s timeout, and reports findings (exit 2) separately from a reviewer that could not run (exit 1). Unticked until the teach-back backlog is cleared.
- [ ] 10. Demo mode with fake data. Done: a stranger can try it in 1 minute. (Owner declined for now.)
- [ ] 11. README, diagram, decisions, short video. Done: a stranger understands the project.

**Apply here. Don't wait for perfect.**

## Strengthen
- [ ] 12. Browser tests for log in, invite, revoke.
- [ ] 13. Error monitoring, backup and one restore.
- [ ] 14. Fix tester feedback, write one bug report.
- [ ] 15. Interview rehearsal and one take-home practice without AI.

## If stuck or short on energy
Deferred to post-apply (v2): mood logging, optional daily check-in, email reminders, French, dark mode. Never cut: auth, Postgres overlap constraint, envelope encryption tests, permission + concurrency tests, hash-chained audit log, CI, zero health data in push payloads.

## Skills this shows
Requirements (1), design and database (3), security (4-9), testing (5, 8, 12),
DevOps (2, 13), maintenance (14), AI use (ai-log.md, decisions/, security reviewer).
