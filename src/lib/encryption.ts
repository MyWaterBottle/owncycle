import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import type { PrismaClient } from "@prisma/client";

/**
 * Server-side Envelope Encryption (ADR 0011).
 *
 * KEK (versioned keyring in env vars) -> per-user DEK stored wrapped in
 * `UserEncryptionKey` -> AES-256-GCM with a unique 96-bit IV and AAD that
 * binds ciphertext to its owner and row. Environment variables are read
 * lazily inside functions so `next build` succeeds without a keyring.
 */

const KEK_VERSION_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const HEX_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const KEY_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 12;
const AUTH_TAG_BYTE_LENGTH = 16;
const ENVELOPE_VERSION = "v1";
const CIPHER_ALGORITHM = "aes-256-gcm";

const INVALID_KEYRING_MESSAGE = "Invalid encryption keyring configuration.";
const MISSING_KEYRING_MESSAGE = "Encryption keyring is not configured.";
const INVALID_PAYLOAD_MESSAGE = "Invalid encrypted payload.";
const DECRYPTION_FAILED_MESSAGE = "Decryption failed.";
const KEY_INIT_FAILED_MESSAGE = "Failed to initialize the user encryption key.";

export class EncryptionConfigError extends Error {
  constructor(message: string = INVALID_KEYRING_MESSAGE) {
    super(message);
    this.name = "EncryptionConfigError";
  }
}

export class EncryptionError extends Error {
  constructor(message: string = INVALID_PAYLOAD_MESSAGE) {
    super(message);
    this.name = "EncryptionError";
  }
}

export interface Keyring {
  activeVersion: string;
  keys: ReadonlyMap<string, Buffer>;
}

export type EncryptionDbClient = Pick<PrismaClient, "userEncryptionKey">;

export interface EncryptedNoteRecord {
  periodId: string;
  privateNoteEncrypted: string | null;
}

export interface KekRotationResult {
  rotatedCount: number;
  skippedCount: number;
  activeVersion: string;
}

/** AAD binds a private note to its exact owner + row, blocking row swaps. */
export function buildNoteAad(userId: string, periodId: string): string {
  return `${userId}:${periodId}:privateNote`;
}

/** AAD binds a wrapped DEK to its owner. */
export function buildDekAad(userId: string): string {
  return `${userId}:dek`;
}

function decodeStrictBase64(value: string): Buffer | null {
  if (!BASE64_PATTERN.test(value)) {
    return null;
  }
  const bytes = Buffer.from(value, "base64");
  // Re-encoding proves the input was canonical base64 rather than something
  // Node's permissive decoder silently accepted.
  return bytes.toString("base64") === value ? bytes : null;
}

/** An all-zero key is placeholder entropy, never a usable secret. */
function isAllZeroKey(bytes: Buffer): boolean {
  return bytes.every((byte) => byte === 0);
}

function decodeKeyMaterial(value: unknown): Buffer | null {
  if (typeof value !== "string") {
    return null;
  }
  const bytes = HEX_KEY_PATTERN.test(value)
    ? Buffer.from(value, "hex")
    : decodeStrictBase64(value);
  if (!bytes || bytes.length !== KEY_BYTE_LENGTH) {
    return null;
  }
  // A placeholder all-zero key (e.g. copied from an example) fails closed.
  if (isAllZeroKey(bytes)) {
    return null;
  }
  return bytes;
}

/**
 * Validates a versioned KEK keyring. Never echoes key material, the raw env
 * string, or which specific byte was invalid.
 */
export function parseKeyring(
  activeVersion: string | undefined,
  keysJson: string | undefined,
): Keyring {
  if (!activeVersion || !KEK_VERSION_PATTERN.test(activeVersion)) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }
  if (!keysJson) {
    throw new EncryptionConfigError(MISSING_KEYRING_MESSAGE);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(keysJson);
  } catch {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }

  const keys = new Map<string, Buffer>();
  for (const [version, material] of entries) {
    if (!KEK_VERSION_PATTERN.test(version)) {
      throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
    }
    const key = decodeKeyMaterial(material);
    if (!key) {
      throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
    }
    keys.set(version, key);
  }

  if (!keys.has(activeVersion)) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }

  return { activeVersion, keys };
}

/** Reads the keyring from env lazily, only when a crypto operation needs it. */
export function loadKeyringFromEnv(): Keyring {
  return parseKeyring(
    process.env.ENCRYPTION_KEK_ACTIVE_VERSION,
    process.env.ENCRYPTION_KEK_KEYS,
  );
}

function assertKeyLength(key: Buffer): void {
  if (key.length !== KEY_BYTE_LENGTH || isAllZeroKey(key)) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }
}

function resolveKeyring(keyring?: Keyring): Keyring {
  return keyring ?? loadKeyringFromEnv();
}

function kekForVersion(keyring: Keyring, version: string): Buffer {
  const kek = keyring.keys.get(version);
  if (!kek) {
    throw new EncryptionConfigError(INVALID_KEYRING_MESSAGE);
  }
  return kek;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

/**
 * Encrypts with AES-256-GCM and returns `v1:<iv_b64>:<tag_b64>:<ct_b64>`.
 * A fresh random IV is generated for every call.
 */
export function aesGcmEncrypt(
  plaintext: Buffer | string,
  key: Buffer,
  aad: string,
): string {
  assertKeyLength(key);

  const iv = randomBytes(IV_BYTE_LENGTH);
  const cipher = createCipheriv(CIPHER_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  cipher.setAAD(Buffer.from(aad, "utf8"));

  const data =
    typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext;
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/**
 * Decrypts an envelope payload. Any malformed structure, wrong-length IV/tag,
 * tampering, or AAD mismatch throws `EncryptionError` (never raw bytes).
 */
export function aesGcmDecrypt(
  payload: string,
  key: Buffer,
  aad: string,
): Buffer {
  assertKeyLength(key);

  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new EncryptionError(INVALID_PAYLOAD_MESSAGE);
  }

  const iv = decodeStrictBase64(parts[1]);
  const authTag = decodeStrictBase64(parts[2]);
  const ciphertext =
    parts[3] === "" ? Buffer.alloc(0) : decodeStrictBase64(parts[3]);

  if (!iv || iv.length !== IV_BYTE_LENGTH) {
    throw new EncryptionError(INVALID_PAYLOAD_MESSAGE);
  }
  if (!authTag || authTag.length !== AUTH_TAG_BYTE_LENGTH) {
    throw new EncryptionError(INVALID_PAYLOAD_MESSAGE);
  }
  if (!ciphertext) {
    throw new EncryptionError(INVALID_PAYLOAD_MESSAGE);
  }

  try {
    const decipher = createDecipheriv(CIPHER_ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new EncryptionError(DECRYPTION_FAILED_MESSAGE);
  }
}

function unwrapDek(wrappedDek: string, kek: Buffer, userId: string): Buffer {
  const dek = aesGcmDecrypt(wrappedDek, kek, buildDekAad(userId));
  if (dek.length !== KEY_BYTE_LENGTH) {
    dek.fill(0);
    throw new EncryptionError(DECRYPTION_FAILED_MESSAGE);
  }
  return dek;
}

/**
 * Returns the caller's unwrapped DEK, creating (and wrapping) one on first use.
 * Safe under a concurrent first write: a losing insert (P2002) zeroizes its
 * unused DEK and re-reads the winner.
 */
export async function getOrCreateUserDek(
  prisma: EncryptionDbClient,
  userId: string,
  keyring?: Keyring,
): Promise<Buffer> {
  const ring = resolveKeyring(keyring);

  const existing = await prisma.userEncryptionKey.findUnique({
    where: { userId },
  });
  if (existing) {
    return unwrapDek(
      existing.wrappedDek,
      kekForVersion(ring, existing.kekVersion),
      userId,
    );
  }

  const dek = randomBytes(KEY_BYTE_LENGTH);
  try {
    const wrappedDek = aesGcmEncrypt(
      dek,
      kekForVersion(ring, ring.activeVersion),
      buildDekAad(userId),
    );
    await prisma.userEncryptionKey.create({
      data: { userId, wrappedDek, kekVersion: ring.activeVersion },
    });
    return dek;
  } catch (error) {
    dek.fill(0);
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const winner = await prisma.userEncryptionKey.findUnique({
      where: { userId },
    });
    if (!winner) {
      throw new EncryptionError(KEY_INIT_FAILED_MESSAGE);
    }
    return unwrapDek(
      winner.wrappedDek,
      kekForVersion(ring, winner.kekVersion),
      userId,
    );
  }
}

/**
 * Returns the caller's unwrapped DEK for read-only paths. Never inserts a row:
 * a decrypt with no stored key means the ciphertext is unrecoverable, so it
 * fails closed instead of minting a DEK that could never decrypt it.
 */
export async function getUserDek(
  prisma: EncryptionDbClient,
  userId: string,
  keyring?: Keyring,
): Promise<Buffer> {
  const ring = resolveKeyring(keyring);

  const existing = await prisma.userEncryptionKey.findUnique({
    where: { userId },
  });
  if (!existing) {
    throw new EncryptionError(DECRYPTION_FAILED_MESSAGE);
  }
  return unwrapDek(
    existing.wrappedDek,
    kekForVersion(ring, existing.kekVersion),
    userId,
  );
}

export async function encryptPrivateNote(
  prisma: EncryptionDbClient,
  userId: string,
  periodId: string,
  plaintext: string,
  keyring?: Keyring,
): Promise<string> {
  const dek = await getOrCreateUserDek(prisma, userId, keyring);
  try {
    return aesGcmEncrypt(plaintext, dek, buildNoteAad(userId, periodId));
  } finally {
    dek.fill(0);
  }
}

export async function decryptPrivateNote(
  prisma: EncryptionDbClient,
  userId: string,
  periodId: string,
  encrypted: string,
  keyring?: Keyring,
): Promise<string> {
  const dek = await getUserDek(prisma, userId, keyring);
  try {
    return aesGcmDecrypt(
      encrypted,
      dek,
      buildNoteAad(userId, periodId),
    ).toString("utf8");
  } finally {
    dek.fill(0);
  }
}

/**
 * Decrypts a list of notes while unwrapping the DEK exactly once. Items with a
 * null ciphertext map to `null`; if no item has a note, no DEK is created.
 */
export async function decryptPrivateNotesBatch(
  prisma: EncryptionDbClient,
  userId: string,
  items: readonly EncryptedNoteRecord[],
  keyring?: Keyring,
): Promise<Map<string, string | null>> {
  const decrypted = new Map<string, string | null>();
  const encryptedItems: Array<{ periodId: string; encrypted: string }> = [];

  for (const item of items) {
    if (item.privateNoteEncrypted === null) {
      decrypted.set(item.periodId, null);
    } else {
      encryptedItems.push({
        periodId: item.periodId,
        encrypted: item.privateNoteEncrypted,
      });
    }
  }

  if (encryptedItems.length === 0) {
    return decrypted;
  }

  const dek = await getUserDek(prisma, userId, keyring);
  try {
    for (const item of encryptedItems) {
      decrypted.set(
        item.periodId,
        aesGcmDecrypt(
          item.encrypted,
          dek,
          buildNoteAad(userId, item.periodId),
        ).toString("utf8"),
      );
    }
    return decrypted;
  } finally {
    dek.fill(0);
  }
}

/**
 * Re-wraps every `UserEncryptionKey` row whose `kekVersion` differs from the
 * active KEK. `Period` ciphertext is never touched, so this is zero-downtime.
 */
export async function rotateKek(
  prisma: EncryptionDbClient,
  keyring?: Keyring,
): Promise<KekRotationResult> {
  const ring = resolveKeyring(keyring);
  const activeKek = kekForVersion(ring, ring.activeVersion);

  const rows = await prisma.userEncryptionKey.findMany();
  let rotatedCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    if (row.kekVersion === ring.activeVersion) {
      skippedCount += 1;
      continue;
    }

    const oldKek = kekForVersion(ring, row.kekVersion);
    const dek = unwrapDek(row.wrappedDek, oldKek, row.userId);
    let wrappedDek: string;
    try {
      wrappedDek = aesGcmEncrypt(dek, activeKek, buildDekAad(row.userId));
    } finally {
      dek.fill(0);
    }

    // Optimistic concurrency: only a row still on the version we unwrapped is
    // ours to rewrite. A concurrent rotation that already moved it is skipped.
    const result = await prisma.userEncryptionKey.updateMany({
      where: { id: row.id, kekVersion: row.kekVersion },
      data: {
        wrappedDek,
        kekVersion: ring.activeVersion,
        rotatedAt: new Date(),
      },
    });

    if (result.count === 1) {
      rotatedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  return { rotatedCount, skippedCount, activeVersion: ring.activeVersion };
}
