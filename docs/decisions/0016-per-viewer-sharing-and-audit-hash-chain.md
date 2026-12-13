# 0016: Per-Viewer Tiered Sharing, Server-Side Projections & Hash-Chained Audit Log

Context:
Roadmap Task 8 implements tiered partner sharing (ADR 0006), partner revocation on the next request, and a tamper-evident SHA-256 hash-chained partner access log (ADR 0010) on top of Task 7's multi-viewer relationship model (ADR 0015). Because one owner can link up to 5 viewers and one viewer can be linked to multiple owners, sharing choices, read routes, and audit chains must isolate per relationship while preventing privacy side channels, stale child toggles, and concurrent hash-chain forks.

Options:
1. Global sharing toggles per owner, singleton `/api/partner/*` routes, unchained or unlocked audit writes, and returning `dayNumber` relative offsets when raw dates are off.
2. Per-viewer `SharingPreferences` (`1:1` with `PartnerRelationship`, all OFF by default), `relationshipId`-scoped routes (`/api/partner/[relationshipId]{,/summary,/detail}`, `/partner/[relationshipId]`), server-side strict DTO projections, cascading master-off clearing of child toggles, HTTP `404` on denied partner pages, and a per-owner monotonic SHA-256 `AuditEvent` hash chain serialized via `FOR NO KEY UPDATE`.

Decision:
Option 2.
- **Per-viewer tiered preferences (`SharingPreferences`):** Every `PartnerRelationship` gets its own `SharingPreferences` row (`all false` on invite accept, backfilled for pre-existing rows, and defaulted in code if absent). Tier 1 (`shareCycleTiming`, `shareHeavyFlowHeadsUp`) returns only derived signals (`inPeriod` + estimate window, or current-period heavy-flow flag). Tier 2 (`shareDetailView` master + `shareDetailDates` + `shareDetailFlow`) requires BOTH master and at least one field to be ON; turning `shareDetailView` OFF atomically clears `shareDetailDates` and `shareDetailFlow` to `false` so re-enabling never silently re-shares raw fields.
- **Zero-leak server projections:** Partner services never select `Period.privateNoteEncrypted`, `Period.id`, `Period.includeLongGap`, or `UserEncryptionKey`. When `shareDetailFlow` is ON and `shareDetailDates` is OFF, neither calendar dates nor relative `dayNumber` offsets are returned (closing the `today - (max dayNumber - 1)` start-date inference side channel). Denied `/partner/[relationshipId]` renders call `notFound()` (true HTTP `404` with a neutral `not-found.tsx` card, matching `DESIGN.md`), and `<Link prefetch={false}>` prevents Next.js prefetching from logging phantom `PARTNER_VIEWED_SUMMARY` events.
- **Tamper-evident `AuditEvent` hash chain:** Stores immutable snapshots (`ownerId`, `actorId` UUID string without `ON DELETE SET NULL`, `relationshipId` string, `action`, `sequence`, `prevHash`, `hash`, `createdAt`) with zero health data and 3 Postgres `CHECK` constraints (`sequence >= 1`, 64-hex `hash`, `GENESIS` or 64-hex `prevHash`). Partner account deletion leaves historical hashes intact and resolves as `"Former user"`.
- **Per-owner serialization:** Partner reads perform a cheap read-only probe before locking (so strangers never contend on any owner lock), then acquire `SELECT "id" FROM "User" WHERE "id" = $ownerId FOR NO KEY UPDATE` inside `db.$transaction`, re-verify `revokedAt IS NULL`, read projections, and append `AuditEvent`. This guarantees a strictly linear, fork-free chain under concurrent reads/writes and ensures a concurrent revoke never logs a view after `PARTNER_REVOKED`.
- **Owner-only full-chain verification (`GET /api/audit`):** Loads and verifies the entire chain (sequence contiguity, `GENESIS` anchor, single `ownerId`, `prevHash` links, and `timingSafeEqual` SHA-256 recomputation) before slicing the newest 50 entries for display.

Consequences:
- Supports independent trust levels per viewer with zero optimistic privacy UI and server-enforced denial on every request.
- Honest threat-model boundary (ADR 0010): the hash chain detects any interior edit, swap, or row deletion, while tail truncation (deleting only the newest rows) or a full chain rewrite by a compromised database admin remains undetectable without an external append-only anchor.
- Rate limiting on partner read endpoints is deferred to Task 9 (noted in `docs/security.md`).
