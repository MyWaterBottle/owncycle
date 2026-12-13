# Security

| Threat | Defence |
|---|---|
| Changing an ID to read others' data | Ownership check in every query |
| Leaked or reused invite | 256-bit random token, SHA-256 hash stored only, 48h expiry, single use, `no-store` + `Referrer-Policy: no-referrer`, zero GET side-effects (treat `/invite/<token>` URLs as bearer secrets in log redaction) |
| Two accepts at once / cap race | Atomic conditional `updateMany` + `SELECT ... FOR NO KEY UPDATE` per-owner serialization in a `$transaction`, backed by Postgres partial unique index & `CHECK` constraints (ADR 0015) |
| Revoked partner | Check the relationship on every request |
| Partner reads raw data without opt-in | Detail view off by default; every field an explicit toggle, checked on each request |
| Password guessing / API abuse | Persistent atomic PostgreSQL rate limits (`RateLimitBucket` via `RateLimitStore`, HMAC-hashed keys, Vercel-only `x-vercel-forwarded-for` trust, IPv6 `/64` collapse) covering Better Auth (`/api/auth/*`) and sensitive OwnCycle routes (`DELETE /api/account`, invites, partner audit-logging reads, periods, push tests; ADR 0019) |
| Data in logs or Sentry | Structured JSON logger + recursive redaction engine (`src/lib/redact.ts`, `src/lib/logger.ts`) scrubbing secrets, binary buffers, `/invite/<token>`, emails, DB URLs, and health fields; ESLint `no-console` + deterministic CI `npm run security:check` + base-branch OpenCode Go AI PR review gate (ADR 0019) |
| Database / backup leak or row-swap tampering | Store as little as possible; encrypt optional owner-only `privateNote` with Envelope Encryption (versioned `KEK` in Vercel env vars -> per-user `DEK` in `UserEncryptionKey` -> `AES-256-GCM` + unique IV + AAD `userId:periodId:privateNote`) |
| Push notification lock-screen leakage or SSRF via subscription endpoint | Discreet default push copy (zero dates/flow/notes even when descriptive copy opted in); strict `https://` non-private-IP endpoint validation + per-user subscription cap (10) + automatic `404`/`410` pruning; `/api/cron/reminders` authenticated via `CRON_SECRET` (`timingSafeEqual`, fail-closed) |

## Required tests
Allowed: owner reads own data (including decrypted `privateNote`); partner reads shared summary; partner reads detail with the owner's fields enabled (never `privateNote`); `rotateKek()` re-wraps `UserEncryptionKey` without re-encrypting `Period` rows.
Denied: partner reads unshared data or `privateNote`; stranger; revoked partner; changed ID; expired, used, or simultaneous double-accept invite; detail view with everything toggled off; tampered ciphertext or swapped `userId`/`periodId` AAD fails GCM auth tag verification.

## Limits
Not end-to-end encrypted: whoever runs the server can read the data. Similarly, the `AuditEvent` SHA-256 hash chain detects interior edits, swaps, and middle deletions, but without an external append-only anchor a compromised database admin could truncate tail rows or rewrite the entire chain (ADR 0010, ADR 0016). No legal compliance claims.
