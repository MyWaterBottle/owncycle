---
name: security-review
description: >-
  Read-only security audit of current changes against docs/security.md,
  hard rules, concurrency guarantees, and audit-log integrity.
---

# Security Review

Perform a **read-only** security audit of the files in scope (default: `git diff main...HEAD`, or the files specified by the user). Never modify files during the review.

## Checklist

Read `docs/security.md` and `AGENTS.md` hard rules, then inspect every changed file against:

1. **Authorization & IDOR:** Every database read/write checks ownership (`userId`) or an active, non-revoked `PartnerRelationship` + explicit `SharingPreferences` toggle on the server. Never trust client-supplied IDs or UI visibility.
2. **Input validation:** Every API route handler validates all inputs (body, params, query) with Zod before touching services or Prisma.
3. **Privacy & secrets:** Zero health data, tokens, passwords, or raw DB errors in `console.*`, Prisma logs, HTTP error responses, tests/seeds, or `AuditEvent` payloads. `.env` and credentials stay out of git.
4. **Concurrency & caching:**
   - Sensitive and partner endpoints set `Cache-Control: no-store` (and `dynamic = "force-dynamic"` where applicable) so revoked access is never served from cache.
   - Multi-step writes (e.g., invite acceptance) run inside an atomic `prisma.$transaction`.
   - Period date ranges respect database-level overlap constraints (`EXCLUDE USING gist`).
5. **Audit trail integrity (Task 8+):** Partner reads, accepts, and revokes append to the SHA-256 hash-chained `AuditEvent` log with zero health fields inside.

## Output Format

- Group findings by severity: **HIGH**, **MEDIUM**, **LOW** (or state **No findings** if clean).
- For each finding include: `file:line`, **how it could be abused**, and a **suggested automated test** to prove the fix.
- List **what could not be checked** (e.g., runtime env vars, external Vercel/Neon settings).
- Flag any real AI-introduced vulnerability caught so it can be logged in `docs/ai-log.md`.
