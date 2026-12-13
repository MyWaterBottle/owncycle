---
name: wrap
description: >-
  End a Cycle work session: verify checks and git hygiene, update status and
  roadmap docs, log real AI catches or major ADRs, and run a 3-concept teach-back.
---

# Wrap Session

Close out the current task cleanly and verify the owner can defend every non-trivial change.

## Steps

1. **Verification gate:** Confirm all checks actually ran and passed on the latest code (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, plus any task-specific proof such as migration/CI/live check). Check `git status` to ensure `.env` and secrets are untracked. Never claim checks passed unless you ran them.
2. **Update docs:**
   - Update `docs/status.md` (`Done`, `Next`, `Open`, `Blockers`). Compress older `Done` entries to 1 line each so `status.md` stays lean across sessions.
   - Tick finished task(s) in `docs/roadmap.md` only when both working and explainable.
   - Add any real AI mistake caught during the session to `docs/ai-log.md`. Record only what actually happened.
   - Add an ADR in `docs/decisions/` **only** for a major architectural or security choice (skip ADRs for minor tweaks or tooling pins).
3. **Teach-back round (one batch, teach first):** Ask the owner to teach **3 concepts in one reply**, unaided and in under ~3 minutes total:
   - Pull due `fail` or `weak` items from the owner's private learning log first (not published here; at least 1 old item for every 2 new ones).
   - New concepts come from today's non-trivial files (rules, decisions, data, auth, security).
   - Name the concepts only. No hints, no scaffolding, no partial answers.
4. **Probe, then grade:** Run the teach-back loop from `AGENTS.md` (5 slots, open answer-free probes, max 3 rounds). Probe at most the first two concepts; the third is graded from the original reply with no probes, even if the owner revises it later. Grade `strong`/`weak`/`fail` by quoting what the owner did *not* say, note the probe count inside the verdict, correct the gaps concisely, append the verdicts to the owner's private learning log, and commit the wrap cleanly.
