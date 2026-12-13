# 0011: Industry-standard envelope encryption for private notes

Context: after Task 3 (2026-12-10), the owner wanted real, industry-standard cryptography in Cycle that can be demonstrated and explained deeply in interviews without breaking PostgreSQL overlap constraints (`EXCLUDE USING gist`), partner sharing, or the ship-to-apply timeline.

Options:
- Full client-side E2EE across all fields: breaks Postgres date indexing and `EXCLUDE USING gist` overlap checks, breaks server-computed partner summaries, and requires ECDH partner key exchange + key rotation/re-encryption on revoke + password-loss key recovery.
- Scoped client-side Web Crypto E2EE on notes only: protects notes even from the server, but introduces vault-passphrase UX and permanent note loss if the passphrase is forgotten.
- Server-side Envelope Encryption (`KEK -> per-user DEK -> AES-256-GCM + AAD`) on an optional, strictly owner-only `privateNote` field: exact pattern used by AWS KMS / GCP KMS, protects against DB/backup leaks and in-DB row swapping, enables zero-downtime KEK rotation without re-encrypting period rows, and keeps Postgres constraints and partner sharing intact.

Decision: Implement server-side **Envelope Encryption** in Task 5 for an optional, strictly owner-only `Period.privateNoteEncrypted` field:
- Master `KEK` keyring stored in Vercel Production Secrets (versioned env vars, e.g., `v1`, `v2`).
- Dedicated `UserEncryptionKey` table (`userId`, `wrappedDek`, `kekVersion`, `rotatedAt`) isolated from `User` and auth session queries.
- Node `crypto` `AES-256-GCM` with a unique 96-bit random IV per write and **AAD bound to `${userId}:${periodId}:privateNote`** to prevent ciphertext row-swapping.
- Unit-tested `rotateKek()` helper that re-wraps `UserEncryptionKey` rows without touching `Period` rows.
- Strictly owner-only: partner endpoints never query `UserEncryptionKey` or call `decrypt()`.
- On Delete Account (Task 9): delete `UserEncryptionKey` alongside cascading deletion (with honest threat-model note that full-DB point-in-time snapshots contain both tables unless keys live in an external KMS).

Consequences: Keeps the honest threat boundary in `docs/security.md` (defends against DB/backup leaks and row tampering; NOT end-to-end encrypted because Vercel holds `KEK` in memory). When implementing Task 5, walk through `KEK`, `DEK`, `IV`, `AuthTag`, `AAD`, and `rotateKek()` step by step in teacher mode so the owner can explain every line from memory.
