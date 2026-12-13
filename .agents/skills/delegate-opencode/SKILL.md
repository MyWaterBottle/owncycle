---
name: delegate-opencode
description: >-
  OpenCode-first delegation workflow: offload codebase scouting, full vertical
  implementation slices, check/lint/TS fix loops, edge-case testing, and
  first-pass audits to local OpenCode CLI (opencode-go/deepseek-v4.1-flash#high)
  while keeping Antigravity focused strictly on high-level architecture,
  cross-model final security review, and Challenge Mode teach-back.
---

# OpenCode-First Delegation (`opencode-go/deepseek-v4.1-flash#high`)

**Default Rule:** Maximize delegation to OpenCode CLI to conserve high-tier Antigravity tokens. Before Antigravity reads many files, writes multi-file implementation code, or iterates on TypeScript/ESLint/test failures directly, delegate that execution work to the appropriate OpenCode subagent below.

## Role Split

### Antigravity stays strictly high-level:
1. **Planning & Architecture:** Frame Decisions (options, pros/cons, recommendation), lock contracts/invariants, and write unambiguous briefs for OpenCode.
2. **Cross-Model Final Security Sign-off:** Inspect `git diff` on every non-trivial file and audit auth, ownership, partner privacy, crypto (`KEK`/`DEK`/GCM/AAD), Postgres constraints, and concurrency (never rely on a same-model audit as the sole gate).
3. **Challenge Mode Teach-Back:** Walk the owner through non-trivial files line by line, then make the owner teach each one back unaided against the 5 slots.

### OpenCode CLI (`opencode-go/deepseek-v4.1-flash#high`) does the execution lift:
1. **`scout-flash` (Read-only Research):** Broad file scans, symbol tracing, `node_modules/` inspection (`next`, `better-auth`, `prisma`, `zod`), and returning compact `file:line` summaries + suggested allowlists before Antigravity plans.
2. **`worker-flash` (Full Vertical Slices & Fix Loops):** Implements entire approved feature slices (schemas, services, API routes, UI following `DESIGN.md`, tests, refactors, seeds/docs) and iterates on `npm run check` (lint/typecheck/test) until green.
3. **`edge-case-tester` (Edge-Case Discovery & Tests):** Probes real boundaries and writes Vitest suites strictly under `tests/**` (runtime-blocked from editing `src/`).
4. **`security-reviewer` (First-Pass Read-Only Audit):** Audits the piped `git diff` against `docs/security.md` and `AGENTS.md` Hard rules before Antigravity's final cross-model review.

*(Never include real health data or secrets in any brief or prompt — `AGENTS.md` Hard rules.)*

## Runtime Permission Safety
All 4 agents in `.opencode/agents/` are `mode: subagent` with explicit OpenCode v2 `permissions:` blocks (`deny` on `*.env*` except `*.env.example`, `private/*`, `external_directory`, `webfetch`, `websearch`, plus strict `edit`/`shell` allowlists). Because `--auto` only approves `ask` and never overrides `deny`, the sandbox holds in non-interactive runs. Verify after any agent edit with `"" | opencode debug agents`.

## How to Invoke (Windows PowerShell Verified)

Default model: `opencode-go/deepseek-v4.1-flash#high`

> **Important (Windows PowerShell):** Always pipe the brief via stdin (`@' ... '@ | opencode run ...`). Calling `opencode run` without closing/piping stdin hangs waiting for EOF in non-interactive shells. Single-quoted here-strings (`@' ... '@`) also prevent PowerShell variable/quoting bugs.

### 1. Codebase scouting (`scout-flash`)
```powershell
@'
Scout the codebase for <task>.
Inspect relevant files in src/, prisma/, docs/, and node_modules/ as needed.
Return: relevant file:line map, existing contracts/types, gotchas, and a minimal file allowlist for worker-flash.
'@ | opencode run --standalone --model "opencode-go/deepseek-v4.1-flash#high" --agent scout-flash
```

### 2. Full vertical-slice implementation or fix loop (`worker-flash`)
Include in every brief:
- **Goal:** 1–2 sentences.
- **Read:** minimal required files (`DESIGN.md` for UI, `docs/security.md` for data/auth).
- **Allowed files to create/edit:** explicit allowlist.
- **Locked contract:** exact types, Zod schemas, route shapes, HTTP status codes, `Cache-Control: no-store` / `force-dynamic`, `YYYY-MM-DD` date rules, and security/SQL/crypto invariants.
- **Verification:** `npm run check` (iterate until clean; report compact pass/fail counts only — no raw passing logs or wide tables).

```powershell
@'
Goal: ...
Read: ...
Allowed files: ...
Contract: ...
Verification: run `npm run check` and iterate until lint, typecheck, and tests pass.
'@ | opencode run --standalone --auto --model "opencode-go/deepseek-v4.1-flash#high" --agent worker-flash
```

### 3. Edge-case discovery & tests (`edge-case-tester`)
```powershell
@'
Inspect src/... and write Vitest edge-case tests in tests/....
Run `npm test` and report exact results plus any real bugs uncovered.
'@ | opencode run --standalone --auto --model "opencode-go/deepseek-v4.1-flash#high" --agent edge-case-tester
```

### 4. First-pass read-only security audit (`security-reviewer`)
Because `security-reviewer` denies `shell`, pipe the actual `git diff` into stdin:
```powershell
@(
  "Audit the following git diff against docs/security.md and AGENTS.md hard rules."
  "If the diff is empty, say so and stop."
  ""
  (git diff)
) -join "`n" | opencode run --standalone --model "opencode-go/deepseek-v4.1-flash#high" --agent security-reviewer
```

## Mandatory Post-Delegation Gate (Antigravity)
Never trust delegated output blindly:
1. Run `git status --short` and `git diff` to verify OpenCode stayed inside its allowlist and introduced no stray files, secrets, or unapproved dependencies.
2. Perform **cross-model final security review** on every non-trivial file against `AGENTS.md` Hard rules, `docs/security.md`, and `DESIGN.md`.
3. Run final verification (`npm run check` and `npm run build` / integration tests when applicable) before stating checks passed.
4. Preserve Challenge Mode: show the diff, ask the owner to guess the job of non-trivial files before explaining line by line, then make the owner teach each file back unaided — never accept a vague or partial explanation because it is roughly right.
