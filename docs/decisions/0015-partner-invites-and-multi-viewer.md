# 0015: Multi-Viewer Partner Invites, Hashed Single-Use Tokens & Concurrency Serialization

Context:
Roadmap Task 7 introduces partner invitation and acceptance links with atomic double-accept concurrency protection. Early product notes described inviting "one trusted person," while real users may want to share selectively with more than one viewer (e.g., partner and family member) — and any user should be able to track their own cycles while also viewing another user's shared summary. At the same time, invite links are bearer credentials carried in URLs, vulnerable to link-preview prefetchers, database leaks, open redirects during sign-in/sign-up, PII harvesting, and PostgreSQL `READ COMMITTED` race conditions.

Options:
1. Single active partner per owner (`UNIQUE(ownerId) WHERE revokedAt IS NULL`), plaintext tokens in DB, and TypeScript read-then-write checks.
2. Multi-viewer relationships (`UNIQUE(ownerId, partnerId) WHERE revokedAt IS NULL`, capped at 5 active viewers and 5 pending invites per owner), 256-bit `base64url` tokens stored only as `SHA-256` hashes, public GET-safe `/invite/[token]` with allowlisted `next` redirects, masked partner emails, atomic conditional `updateMany` accept claim, and per-owner `SELECT ... FOR NO KEY UPDATE` cap serialization inside `db.$transaction`.

Decision:
Option 2.
- **Multi-viewer cardinality with DB invariants (`prisma/migrations/20261212235500_add_partner_invites/migration.sql`):** `PartnerRelationship` allows multiple active viewers per owner and bidirectional relationships between two users, backed by four PostgreSQL constraints:
  - Partial unique index `PartnerRelationship_active_owner_partner_key` on `("ownerId", "partnerId") WHERE "revokedAt" IS NULL` (blocks duplicate active links while preserving revoked history and allowing re-invites).
  - `invitationId @unique` on `PartnerRelationship` (second DB guarantee that one invite can never spawn two relationships).
  - `CHECK` constraints `PartnerRelationship_no_self_link`, `PartnerInvitation_no_self_accept`, and `PartnerInvitation_not_accepted_and_revoked`.
  - Forward implication for Task 8: `SharingPreferences` attaches per `PartnerRelationship` (default OFF), so each viewer gets independent toggles.
- **Hashed single-use expiring tokens (`src/features/sharing/invites.ts`):** `crypto.randomBytes(32).toString("base64url")` (256-bit entropy), `48h` TTL, only `SHA-256(token)` stored in `PartnerInvitation.tokenHash`. Raw invite URL is displayed once on creation; reloading `/sharing` never reveals it again.
- **Zero-side-effect public `/invite/[token]` + allowlisted redirects:** `GET /invite/[token]` makes zero DB queries and zero mutations (immune to iMessage/Slack link-preview bots burning single-use tokens, CSRF, and pre-auth owner/token enumeration), serves `Cache-Control: no-store` (`next.config.ts`) and `Referrer-Policy: no-referrer`, and threads `next=/invite/<token>` through an anchored allowlist `sanitizeNextPath()` into `/login`, `/signup`, verification emails, and Google OAuth. Acceptance requires an authenticated explicit `POST /api/invites/accept`.
- **Atomic accept & `READ COMMITTED` cap serialization:** `acceptInviteAsPartner()` claims the invite via a single conditional `updateMany({ where: { tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: now }, ownerId: { not: partnerId } } })` inside `db.$transaction`. Because `edge-case-tester` proved that `count()` + `create()` inside a default `READ COMMITTED` transaction still allows concurrent requests to exceed the 5-viewer / 5-pending caps, both `createInviteForUser()` and `acceptInviteAsPartner()` acquire `SELECT "id" FROM "User" WHERE "id" = $ownerId FOR NO KEY UPDATE`. `FOR NO KEY UPDATE` serializes per-owner cap checks deadlock-free without blocking `FOR KEY SHARE` foreign-key inserts into `Period` or `Session`. Throwing `InviteAlreadyLinkedError` / `InviteLimitError` inside `$transaction` after the claim rolls the claim back so unused links are not burned.
- **Partner PII minimization:** `ActivePartnerDto` exposes `partnerEmailMasked` (e.g., `a•••@example.com`) rather than raw `partner.email` so owners can recognize who accepted while preventing leaked or public invite links from harvesting full email addresses; `LinkedOwnerDto` exposes only `ownerDisplayName` (never owner email).

Consequences:
- Supports multiple viewers cleanly without weakening single-use concurrency or database integrity.
- Because Prisma schema syntax cannot represent partial unique indexes or `CHECK` constraints, the four SQL constraints live in `migration.sql` (documented in `prisma/schema.prisma` and verified by integration tests asserting `information_schema` / `pg_indexes`).
- Concurrent profile updates to the owner's `User` row briefly wait for an in-flight invite create/accept transaction (milliseconds); `Period` and `Session` writes are unaffected.
