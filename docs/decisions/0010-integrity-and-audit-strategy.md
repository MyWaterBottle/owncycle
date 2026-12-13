# 0010: Integrity and audit strategy (no E2EE in v1)

Context: before finishing Task 3 (2026-12-10), the owner considered adding end-to-end encryption (E2EE) to give the project a niche, technical differentiator before applying.

Options:
- End-to-end encryption (client-side keys + Web Crypto): strong headline privacy, but requires key backup/recovery, asymmetric partner key exchange (ECDH/envelope encryption), key rotation + re-encryption on partner revoke, and breaks server-computed partner summaries. High risk of timeline blow-up or shallow crypto claims in interviews.
- Database-enforced integrity + tamper-evident audit log + automated AI security review: keeps the threat model honest (server-trusted, see `docs/security.md`), reinforces the existing roadmap, and showcases deep Postgres, concurrency, cryptography basics (hash chains), and AI engineering guardrails.

Decision: Skip E2EE in v1. Build three concrete, defensible spikes instead:
1. PostgreSQL `EXCLUDE USING gist` constraint on `daterange` (Task 5) so overlapping periods are rejected by the database engine even under concurrent requests, paired with atomic-transaction concurrency tests on invite acceptance (Task 7).
2. Hash-chained `AuditEvent` log (`prevHash` + SHA-256) recording partner access, accepts, and revokes with zero health data, plus an owner-facing chain integrity verifier (Task 8).
3. Automated AI security-reviewer gate against `docs/security.md` rules, with real findings tracked in `docs/ai-log.md` (Task 9).

Consequences: Ship-to-apply timeline stays intact; every security claim is honest and testable. Trade-off remains explicit: because the server holds the database and hash chain, a fully compromised server could read health data or rewrite the entire chain.
