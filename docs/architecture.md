# Architecture

One modular app: Next.js (App Router), TypeScript, Tailwind (design system & mobile rules in `DESIGN.md`), PostgreSQL, Prisma, Better Auth, Zod,
Vitest, Docker Compose, GitHub Actions, Vercel + Neon. Planned for later tasks: Playwright (Task 12), Sentry (Task 13).

Product name: OwnCycle. Served at `owncycle.brandondam.dev` (Cloudflare DNS-only CNAME to Vercel, which issues TLS). Email sends from the same subdomain, verified in Resend with SPF, DKIM and DMARC (decision 0013).

Request path: UI -> route handler -> Zod -> service (rules + permissions) -> Prisma -> PostgreSQL

Code: `src/app` (pages, API, `manifest.ts`), `public/` (PWA icons, push-only `sw.js`), `src/components/ui` (shared `DESIGN.md` primitives), `src/features/{cycles,sharing,users,reminders,shell}`, `src/lib`, `tests/`.

## Data
Live in `prisma/schema.prisma`: `User` (including reversible `trackingEnabled`), `Session`, `Account`, `Verification`, `Period` (with `privateNoteEncrypted`, `includeLongGap`, `CHECK`, and `EXCLUDE USING gist` overlap constraint), `PeriodDay`, `UserEncryptionKey`, `PartnerInvitation` (SHA-256 `tokenHash`, 48h TTL, `CHECK` constraints), `PartnerRelationship` (multi-viewer, `invitationId @unique`, partial unique active `(ownerId, partnerId)` index, `no_self_link` `CHECK`; ADR 0015), `SharingPreferences` (1:1 per relationship, all OFF by default), `AuditEvent` (per-owner monotonic `sequence`, `prevHash`, SHA-256 `hash`, 3 `CHECK` constraints, zero health data; ADR 0016), `ReminderPreferences` (1:1 per user, opt-in, default 12:00 PM in user IANA timezone, window dedup keys, 2 `CHECK` constraints; ADR 0017), `PushSubscription` (per-device Web Push endpoint/keys, cap 10/user).
- **Date & Timezone contract (`YYYY-MM-DD`, enforced from Task 5 onward):**
  - All calendar dates (`Period.startDate`, `Period.endDate`, `PeriodDay.date`) travel across API payloads and React props strictly as `YYYY-MM-DD` strings (validated by Zod as real calendar dates, rejecting impossible dates like `2026-02-31`).
  - PostgreSQL stores them as `DATE` (no time-of-day, no timezone).
  - The Prisma boundary converts `YYYY-MM-DD` ↔ UTC midnight (`new Date(`${isoDate}T00:00:00.000Z`)`) and serializes back with `.toISOString().slice(0, 10)`. Never construct or format calendar dates in server/browser local time without `timeZone: "UTC"`, preventing off-by-one timezone shifts.
  - "Today" for one-tap **Started today** / **Ended today** actions is computed from the user's browser local calendar date (`YYYY-MM-DD`) and sent explicitly to the API, never derived from the server's UTC clock.
  - "Today" for **server-rendered layout** (which month the calendar opens on) is resolved on the server in the user's saved IANA timezone (`ReminderPreferences.timezone`, the same value the push scheduler reads) and passed down as the client date store's server snapshot. The server value makes the first paint deterministic; the browser clock still drives day-level meaning (today highlight, ongoing fill) and wins after hydration, so travelling to another zone re-anchors correctly instead of being pinned.
- Per-day details (`flowLevel` enum: `NO_FLOW` / `LIGHT` / `MEDIUM` / `HEAVY`, nullable where `null` = default `"Had flow"`; mood deferred to v2) live on `PeriodDay`, keyed to the period and the date.
- Optional strictly owner-only `Period.privateNoteEncrypted` uses Envelope Encryption (`KEK` keyring in env vars -> per-user wrapped `DEK` in `UserEncryptionKey` -> `AES-256-GCM` with unique 96-bit IV + AAD `${userId}:${periodId}:privateNote`); list paths, boolean-only `includeLongGap` toggles, and single-day `dayFlow` PATCHes return `PeriodSummaryDto` (`hasPrivateNote`) without touching `UserEncryptionKey` or `decrypt()`.
- Overlapping periods are prevented at the PostgreSQL layer via an `EXCLUDE USING gist` constraint on `daterange`.
- `AuditEvent` stores a per-owner SHA-256 hash chain (`sequence`, `prevHash`, `hash`, serialized via `FOR NO KEY UPDATE`) over actor/action/timestamp for partner accepts, preference updates, reads, and revokes (zero health data; immutable actor/relationship snapshots so partner deletion never breaks historical hashes; ADR 0016).
- Predictions are calculated, not stored.
- Prediction is a pure function (`src/features/cycles/median.ts`, ADR 0014): median of up to 6 recent eligible cycle lengths, MAD-derived adaptive window (`±2` to `±5` days for 3+ cycles, `±2` fallback for 1–2 cycles), and statistical long-gap flagging (`>= 60` days or `>= 1.75×` personal baseline) with owner-controlled `Period.includeLongGap` override.

## API
- GET, POST /api/periods; PATCH, DELETE /api/periods/:id (owner; single-day `dayFlow` & `includeLongGap` return summary projection without decrypting `privateNote`)
- GET, POST /api/invites; DELETE /api/invites/:id (owner); POST /api/invites/accept (signed-in recipient)
- PATCH, DELETE /api/partner/:relationshipId (owner); POST /api/partner/:relationshipId/leave (partner); GET /api/partner/:relationshipId/summary (partner); GET /api/partner/:relationshipId/detail (partner, only fields the owner enabled); GET /api/audit (owner-only chain + verification)
- PATCH /api/account/preferences (owner reversible `trackingEnabled`)
- GET, PATCH /api/reminders/preferences; POST, DELETE /api/reminders/subscriptions; POST /api/reminders/test (owner); GET /api/cron/reminders (`CRON_SECRET` Bearer auth, idempotent hourly-ready dispatch)
- DELETE /api/account
