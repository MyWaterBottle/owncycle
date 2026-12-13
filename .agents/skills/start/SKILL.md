---
name: start
description: >-
  Start a Cycle work session: read project state, open one due teach-back,
  and propose the next task with explicit decisions before making any edits.
---

# Start Session

Follow Challenge Mode in `AGENTS.md` to kick off the next task cleanly.

## Steps

1. Read `AGENTS.md`, `docs/status.md`, and `docs/roadmap.md` (plus the owner's private learning log, if this skill runs in the private workspace).
2. Read only the extra docs the next unticked task needs (`docs/product.md`, `DESIGN.md` for any UI work, `docs/architecture.md`, `docs/security.md`, or relevant files in `docs/decisions/`). Use `scout-flash` via `.agents/skills/delegate-opencode/SKILL.md` if broad codebase scouting is needed.
3. Summarize **Where we are** in 2–3 bullets max.
4. Propose **ONE task** (or a closely linked pair, e.g. local DB + Neon) from the first unticked item in `docs/roadmap.md`:
   - Suggested feature branch name (`feat/<task>`).
   - Clear **Done when** criteria.
   - **Decisions needed** — for each decision, list options, pros/cons, and one clear recommendation.
5. In the same message, open **one** teach-back from the due `fail` or `weak` items in the owner's private learning log (not published here) so the owner can answer decisions and recall in one reply: name the concept and stop — no hints, no explanation, no sub-questions. Run the teach-back loop from `AGENTS.md` (5 slots, max 3 open probes, straight grade).

## Hard Guard

- **Do not edit any files** until the owner approves the task and decisions.
