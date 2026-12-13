---
name: project-audit
description: >-
  Run a reusable deep whole-project alignment and gap audit: offload full-repo
  read-only scanning to OpenCode scout-flash (opencode-go/deepseek-v4.1-flash#high),
  then synthesize a cross-model P0/P1/P2 readiness report in Antigravity.
---

# Project Alignment Audit

Use this skill before major milestones (or whenever you want to verify docs, ADRs, schema, code, UI, CI, tests, and agent configs are 100% aligned with zero drift).

## Step 1 — Delegate full-repo read-only scan to `scout-flash`

Run via PowerShell (never include real health data or secrets; `scout-flash` is runtime-blocked from `.env*`, `private/*`, edits, and network):

```powershell
@'
Deep whole-project alignment & gap audit (read-only).
Inspect ALL tracked docs, ADRs, schema, migrations, seed, src/, tests/, CI, config, .agents/, and .opencode/ files. Never read .env or private/.

Check these 5 dimensions and report ONLY real discrepancies, contradictions, gaps, or risks with exact `file:line` citations:
1. Docs & ADRs alignment (`AGENTS.md`, `CLAUDE.md`, `README.md`, `DESIGN.md`, `docs/*.md`, `docs/decisions/*.md`).
2. Database, Prisma & Seed hygiene (`prisma/schema.prisma`, migrations, `prisma/seed.ts`, `docker-compose.yml`, `src/lib/db.ts`).
3. Auth, Security & API baseline (`src/proxy.ts`, `src/lib/*`, `src/app/api/**`, `src/features/**`, `next.config.ts`, `.env.example` vs `docs/security.md` & `AGENTS.md` Hard rules).
4. UI & `DESIGN.md` alignment (tokens, mobile `>= 16px` inputs, `44px` touch targets, `:focus-visible`, accessibility, metadata/robots/referrer).
5. Toolchain, CI, Tests & Agent Configs (`package.json`, `vitest.config.ts`, `.github/workflows/ci.yml`, `.agents/skills/**`, `.opencode/**`).

Group output into:
- P0 (fix before next feature: real bugs, safety/security holes, or agent-misleading contradictions)
- P1 (bundle into next cleanup: meaningful alignment/polish gaps)
- P2 (expected future roadmap items — do not over-build now)
- Solid / verified items
'@ | opencode run --standalone --model "opencode-go/deepseek-v4.1-flash#high" --agent scout-flash
```

## Step 2 — Cross-Model Synthesis (Antigravity)

1. Review `scout-flash`'s raw report critically: filter false positives, verify any P0 claim directly if ambiguous, and rank real risks vs expected future roadmap work.
2. Present a concise **Readiness Scorecard** (`Solid`, `P0`, `P1`, `P2`) with clickable file links and a clear proposed action plan.
3. **Do not edit any files** until the owner approves which findings to fix now.
