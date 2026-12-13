import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  buildDekAad,
  buildNoteAad,
  decryptPrivateNote,
  decryptPrivateNotesBatch,
  encryptPrivateNote,
  EncryptionConfigError,
  EncryptionError,
  getOrCreateUserDek,
  loadKeyringFromEnv,
  parseKeyring,
  type EncryptionDbClient,
  type Keyring,
} from "@/lib/encryption";

// Synthetic test key material only — never real secrets.
const HEX_KEY =
  "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const BASE64_KEY = Buffer.from(HEX_KEY, "hex").toString("base64");
const KEK_A = Buffer.from(HEX_KEY, "hex");

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PERIOD_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PERIOD_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeKeyring(activeVersion = "v1"): Keyring {
  return { activeVersion, keys: new Map([["v1", KEK_A]]) };
}

function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error("Expected the function to throw");
}

function tamperPart(payload: string, partIndex: 1 | 2 | 3): string {
  const parts = payload.split(":");
  const bytes = Buffer.from(parts[partIndex], "base64");
  bytes[0] = bytes[0] ^ 0xff;
  parts[partIndex] = bytes.toString("base64");
  return parts.join(":");
}

function createMockEncryptionDb() {
  const userEncryptionKey = {
    findUnique: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  };
  return {
    userEncryptionKey,
    client: { userEncryptionKey } as unknown as EncryptionDbClient,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseKeyring", () => {
  it("accepts a 64-char hex key and exposes the active version", () => {
    const keyring = parseKeyring("v1", JSON.stringify({ v1: HEX_KEY }));
    expect(keyring.activeVersion).toBe("v1");
    expect(keyring.keys.get("v1")?.equals(KEK_A)).toBe(true);
  });

  it("accepts a canonical base64 key that decodes to 32 bytes", () => {
    const keyring = parseKeyring("v1", JSON.stringify({ v1: BASE64_KEY }));
    expect(keyring.keys.get("v1")?.equals(KEK_A)).toBe(true);
  });

  it("supports multiple versions as long as the active one exists", () => {
    const otherKey = "ab".repeat(32);
    const keyring = parseKeyring(
      "v2",
      JSON.stringify({ v1: HEX_KEY, v2: otherKey }),
    );
    expect(keyring.activeVersion).toBe("v2");
    expect(keyring.keys.size).toBe(2);
  });

  it("rejects an invalid active version", () => {
    expect(() => parseKeyring("bad version!", "{}")).toThrow(
      EncryptionConfigError,
    );
    expect(() => parseKeyring(undefined, "{}")).toThrow(EncryptionConfigError);
    expect(() => parseKeyring("a".repeat(33), "{}")).toThrow(
      EncryptionConfigError,
    );
  });

  it("rejects missing, malformed, or non-object keyring JSON", () => {
    expect(() => parseKeyring("v1", undefined)).toThrow(EncryptionConfigError);
    expect(() => parseKeyring("v1", "not-json")).toThrow(EncryptionConfigError);
    expect(() => parseKeyring("v1", "[]")).toThrow(EncryptionConfigError);
    expect(() => parseKeyring("v1", JSON.stringify({}))).toThrow(
      EncryptionConfigError,
    );
  });

  it("rejects keys that are not exactly 32 bytes", () => {
    const sixteenBytes = "00".repeat(16);
    const sixtyThreeChars = "aa".repeat(31) + "a";
    const shortBase64 = Buffer.alloc(16, 7).toString("base64");

    expect(() =>
      parseKeyring("v1", JSON.stringify({ v1: sixteenBytes })),
    ).toThrow(EncryptionConfigError);
    expect(() =>
      parseKeyring("v1", JSON.stringify({ v1: sixtyThreeChars })),
    ).toThrow(EncryptionConfigError);
    expect(() =>
      parseKeyring("v1", JSON.stringify({ v1: shortBase64 })),
    ).toThrow(EncryptionConfigError);
    expect(() => parseKeyring("v1", JSON.stringify({ v1: 42 }))).toThrow(
      EncryptionConfigError,
    );
  });

  it("rejects a keyring whose active version is absent", () => {
    expect(() =>
      parseKeyring("v2", JSON.stringify({ v1: HEX_KEY })),
    ).toThrow(EncryptionConfigError);
  });

  it("rejects all-zero placeholder keys in hex and base64 form", () => {
    const zeroHex = "00".repeat(32);
    const zeroBase64 = Buffer.alloc(32, 0).toString("base64");

    expect(() => parseKeyring("v1", JSON.stringify({ v1: zeroHex }))).toThrow(
      EncryptionConfigError,
    );
    expect(() =>
      parseKeyring("v1", JSON.stringify({ v1: zeroBase64 })),
    ).toThrow(EncryptionConfigError);
    // A valid key elsewhere does not save an all-zero active key.
    expect(() =>
      parseKeyring("v2", JSON.stringify({ v1: HEX_KEY, v2: zeroHex })),
    ).toThrow(EncryptionConfigError);
  });

  it("rejects an all-zero key passed directly to AES-GCM", () => {
    expect(() => aesGcmEncrypt("x", Buffer.alloc(32, 0), "aad")).toThrow(
      EncryptionConfigError,
    );
  });

  it("never leaks key material or the raw env string in errors", () => {
    const invalidKeyError = captureError(() =>
      parseKeyring("v1", JSON.stringify({ v1: "deadbeef" })),
    );
    expect(invalidKeyError.message).not.toContain("deadbeef");
    expect(invalidKeyError.message).not.toContain(HEX_KEY);

    const invalidJsonError = captureError(() =>
      parseKeyring("v1", "{secret-key-material"),
    );
    expect(invalidJsonError.message).not.toContain("secret-key-material");
  });
});

describe("loadKeyringFromEnv", () => {
  it("reads env vars lazily at call time", () => {
    vi.stubEnv("ENCRYPTION_KEK_ACTIVE_VERSION", "v1");
    vi.stubEnv("ENCRYPTION_KEK_KEYS", JSON.stringify({ v1: HEX_KEY }));

    const keyring = loadKeyringFromEnv();
    expect(keyring.activeVersion).toBe("v1");
    expect(keyring.keys.get("v1")?.equals(KEK_A)).toBe(true);
  });

  it("fails closed when the keyring is missing", () => {
    vi.stubEnv("ENCRYPTION_KEK_ACTIVE_VERSION", undefined);
    vi.stubEnv("ENCRYPTION_KEK_KEYS", undefined);

    expect(() => loadKeyringFromEnv()).toThrow(EncryptionConfigError);
  });
});

describe(".env.example", () => {
  it("ships no usable KEK", () => {
    const envExample = readFileSync(
      new URL("../../.env.example", import.meta.url),
      "utf8",
    );
    const line = envExample
      .split(/\r?\n/)
      .find((entry) => entry.startsWith("ENCRYPTION_KEK_KEYS="));

    expect(line).toBeDefined();
    const raw = (line as string).slice("ENCRYPTION_KEK_KEYS=".length).trim();
    const value = raw.replace(/^["']/, "").replace(/["']$/, "");

    expect(() => parseKeyring("v1", value)).toThrow(EncryptionConfigError);
  });
});

describe("AES-256-GCM envelope", () => {
  it("round-trips strings and buffers", () => {
    const payload = aesGcmEncrypt("hello world", KEK_A, "aad");
    expect(aesGcmDecrypt(payload, KEK_A, "aad").toString("utf8")).toBe(
      "hello world",
    );

    const buffer = Buffer.from([0, 1, 2, 3, 255]);
    const bufferPayload = aesGcmEncrypt(buffer, KEK_A, "aad");
    expect(aesGcmDecrypt(bufferPayload, KEK_A, "aad").equals(buffer)).toBe(
      true,
    );
  });

  it("round-trips an empty plaintext", () => {
    const payload = aesGcmEncrypt("", KEK_A, "aad");
    expect(aesGcmDecrypt(payload, KEK_A, "aad").toString("utf8")).toBe("");
  });

  it("uses a unique IV per encryption and emits the v1 envelope shape", () => {
    const first = aesGcmEncrypt("same text", KEK_A, "aad");
    const second = aesGcmEncrypt("same text", KEK_A, "aad");

    expect(first).not.toBe(second);
    expect(first.split(":")[0]).toBe("v1");
    expect(first.split(":")).toHaveLength(4);

    const [, firstIv, firstTag] = first.split(":");
    const [, secondIv] = second.split(":");
    expect(firstIv).not.toBe(secondIv);
    expect(Buffer.from(firstIv, "base64")).toHaveLength(12);
    expect(Buffer.from(firstTag, "base64")).toHaveLength(16);
  });

  it("rejects tampered ciphertext, IV, and auth tag", () => {
    const payload = aesGcmEncrypt("sensitive", KEK_A, "aad");

    expect(() => aesGcmDecrypt(tamperPart(payload, 3), KEK_A, "aad")).toThrow(
      EncryptionError,
    );
    expect(() => aesGcmDecrypt(tamperPart(payload, 1), KEK_A, "aad")).toThrow(
      EncryptionError,
    );
    expect(() => aesGcmDecrypt(tamperPart(payload, 2), KEK_A, "aad")).toThrow(
      EncryptionError,
    );
  });

  it("rejects the wrong key", () => {
    const payload = aesGcmEncrypt("sensitive", KEK_A, "aad");
    expect(() =>
      aesGcmDecrypt(payload, Buffer.alloc(32, 9), "aad"),
    ).toThrow(EncryptionError);
  });

  it("rejects malformed envelope payloads", () => {
    const valid = aesGcmEncrypt("sensitive", KEK_A, "aad");
    const [, iv, tag, ciphertext] = valid.split(":");
    const shortBase64 = Buffer.alloc(8, 1).toString("base64");

    expect(() =>
      aesGcmDecrypt(valid.replace("v1", "v2"), KEK_A, "aad"),
    ).toThrow(EncryptionError);
    expect(() => aesGcmDecrypt("v1:missing:parts", KEK_A, "aad")).toThrow(
      EncryptionError,
    );
    expect(() =>
      aesGcmDecrypt(`v1:${shortBase64}:${tag}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
    expect(() =>
      aesGcmDecrypt(`v1:${iv}:${shortBase64}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
    expect(() => aesGcmDecrypt("v1:!!!!:!!!!:!!!!", KEK_A, "aad")).toThrow(
      EncryptionError,
    );
  });

  it("rejects non-canonical base64, truncated IV/tag, and a wrong version", () => {
    const valid = aesGcmEncrypt("sensitive", KEK_A, "aad");
    const [, iv, tag, ciphertext] = valid.split(":");
    const eightBytes = Buffer.alloc(8, 1).toString("base64");
    // "AB==" carries non-zero padding bits (0x1) that a canonical encoder
    // drops, so strict decoding must reject it rather than accept the bytes.
    const nonCanonicalIv = `${"A".repeat(16)}AB==`;
    expect(Buffer.from(nonCanonicalIv, "base64").toString("base64")).not.toBe(
      nonCanonicalIv,
    );

    expect(() => aesGcmDecrypt(`v2:${iv}:${tag}:${ciphertext}`, KEK_A, "aad")).toThrow(
      EncryptionError,
    );
    expect(() =>
      aesGcmDecrypt(`v1:${nonCanonicalIv}:${tag}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
    expect(() =>
      aesGcmDecrypt(`v1:${eightBytes}:${tag}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
    expect(() =>
      aesGcmDecrypt(`v1:${iv}:${eightBytes}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
  });

  it("rejects a truncated auth tag on an otherwise authentic payload", () => {
    const valid = aesGcmEncrypt("sensitive", KEK_A, "aad");
    const [version, iv, tag, ciphertext] = valid.split(":");
    const shortTag = Buffer.from(tag, "base64").subarray(0, 8).toString("base64");

    expect(() =>
      aesGcmDecrypt(`${version}:${iv}:${shortTag}:${ciphertext}`, KEK_A, "aad"),
    ).toThrow(EncryptionError);
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => aesGcmEncrypt("x", Buffer.alloc(16), "aad")).toThrow(
      EncryptionConfigError,
    );
  });

  it("fails when the note AAD swaps userId or periodId", () => {
    const payload = aesGcmEncrypt(
      "owner note",
      KEK_A,
      buildNoteAad(USER_A, PERIOD_A),
    );

    expect(() =>
      aesGcmDecrypt(payload, KEK_A, buildNoteAad(USER_A, PERIOD_B)),
    ).toThrow(EncryptionError);
    expect(() =>
      aesGcmDecrypt(payload, KEK_A, buildNoteAad(USER_B, PERIOD_A)),
    ).toThrow(EncryptionError);
  });

  it("fails when the DEK AAD is swapped between users", () => {
    const dek = randomBytes(32);
    const wrapped = aesGcmEncrypt(dek, KEK_A, buildDekAad(USER_A));

    expect(() => aesGcmDecrypt(wrapped, KEK_A, buildDekAad(USER_B))).toThrow(
      EncryptionError,
    );
  });
});

describe("user DEK helpers", () => {
  it("unwraps an existing DEK using its stored KEK version", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    const dek = randomBytes(32);
    userEncryptionKey.findUnique.mockResolvedValue({
      id: "key-1",
      userId: USER_A,
      wrappedDek: aesGcmEncrypt(dek, KEK_A, buildDekAad(USER_A)),
      kekVersion: "v1",
    });

    const result = await getOrCreateUserDek(client, USER_A, makeKeyring());
    expect(result.equals(dek)).toBe(true);
  });

  it("creates and wraps a DEK on first use", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    userEncryptionKey.findUnique.mockResolvedValue(null);
    userEncryptionKey.create.mockResolvedValue({});

    const dek = await getOrCreateUserDek(client, USER_A, makeKeyring());
    expect(dek).toHaveLength(32);

    const createArgs = userEncryptionKey.create.mock.calls[0][0] as {
      data: { userId: string; wrappedDek: string; kekVersion: string };
    };
    expect(createArgs.data.userId).toBe(USER_A);
    expect(createArgs.data.kekVersion).toBe("v1");
    expect(
      aesGcmDecrypt(
        createArgs.data.wrappedDek,
        KEK_A,
        buildDekAad(USER_A),
      ).equals(dek),
    ).toBe(true);
  });

  it("re-reads the winning row after a concurrent create (P2002)", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    const winnerDek = randomBytes(32);

    userEncryptionKey.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "key-winning",
        userId: USER_A,
        wrappedDek: aesGcmEncrypt(winnerDek, KEK_A, buildDekAad(USER_A)),
        kekVersion: "v1",
      });
    userEncryptionKey.create.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );

    const result = await getOrCreateUserDek(client, USER_A, makeKeyring());
    expect(result.equals(winnerDek)).toBe(true);
  });

  it("encrypts and decrypts a private note with the note AAD", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    const dek = randomBytes(32);
    userEncryptionKey.findUnique.mockResolvedValue({
      id: "key-1",
      userId: USER_A,
      wrappedDek: aesGcmEncrypt(dek, KEK_A, buildDekAad(USER_A)),
      kekVersion: "v1",
    });

    const encrypted = await encryptPrivateNote(
      client,
      USER_A,
      PERIOD_A,
      "owner note",
      makeKeyring(),
    );
    expect(encrypted.startsWith("v1:")).toBe(true);

    await expect(
      decryptPrivateNote(client, USER_A, PERIOD_A, encrypted, makeKeyring()),
    ).resolves.toBe("owner note");

    await expect(
      decryptPrivateNote(client, USER_A, PERIOD_B, encrypted, makeKeyring()),
    ).rejects.toBeInstanceOf(EncryptionError);
  });

  it("batch-decrypts notes with one DEK lookup and preserves nulls", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    const dek = randomBytes(32);
    userEncryptionKey.findUnique.mockResolvedValue({
      id: "key-1",
      userId: USER_A,
      wrappedDek: aesGcmEncrypt(dek, KEK_A, buildDekAad(USER_A)),
      kekVersion: "v1",
    });

    const first = aesGcmEncrypt("first note", dek, buildNoteAad(USER_A, PERIOD_A));
    const second = aesGcmEncrypt(
      "second note",
      dek,
      buildNoteAad(USER_A, PERIOD_B),
    );

    const notes = await decryptPrivateNotesBatch(client, USER_A, [
      { periodId: PERIOD_A, privateNoteEncrypted: first },
      { periodId: PERIOD_B, privateNoteEncrypted: second },
      { periodId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", privateNoteEncrypted: null },
    ], makeKeyring());

    expect(notes.get(PERIOD_A)).toBe("first note");
    expect(notes.get(PERIOD_B)).toBe("second note");
    expect(notes.get("cccccccc-cccc-4ccc-8ccc-cccccccccccc")).toBeNull();
    expect(userEncryptionKey.findUnique).toHaveBeenCalledTimes(1);
  });

  it("fails closed without inserting a DEK when no key row exists", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();
    userEncryptionKey.findUnique.mockResolvedValue(null);

    await expect(
      decryptPrivateNote(
        client,
        USER_A,
        PERIOD_A,
        aesGcmEncrypt("note", Buffer.alloc(32, 1), "aad"),
        makeKeyring(),
      ),
    ).rejects.toBeInstanceOf(EncryptionError);

    expect(userEncryptionKey.findUnique).toHaveBeenCalledTimes(1);
    expect(userEncryptionKey.create).not.toHaveBeenCalled();
  });

  it("does not create a DEK when no note needs decrypting", async () => {
    const { client, userEncryptionKey } = createMockEncryptionDb();

    const notes = await decryptPrivateNotesBatch(client, USER_A, [
      { periodId: PERIOD_A, privateNoteEncrypted: null },
    ]);

    expect(notes.get(PERIOD_A)).toBeNull();
    expect(userEncryptionKey.findUnique).not.toHaveBeenCalled();
    expect(userEncryptionKey.create).not.toHaveBeenCalled();
  });
});
