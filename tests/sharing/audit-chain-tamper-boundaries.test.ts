import { describe, expect, it } from "vitest";
import type { AuditAction } from "@prisma/client";
import {
  AUDIT_GENESIS_PREV_HASH,
  computeAuditEventHash,
  verifyAuditChain,
  type AuditEventRow,
} from "@/features/sharing/audit";

/**
 * Pure tamper-evidence probes for the owner audit chain. Every case here is
 * something a compromised database (not a compromised app) could do directly in
 * SQL, so the verifier is the only line of defence left.
 */
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_OWNER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const PARTNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RELATIONSHIP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

interface ChainOptions {
  /** Force one identical `createdAt` on every row (millisecond collision). */
  sameTimestamp?: boolean;
  relationshipId?: string | null;
}

function buildChain(count: number, options: ChainOptions = {}): AuditEventRow[] {
  const actions: AuditAction[] = [
    "INVITE_ACCEPTED",
    "PREFERENCES_UPDATED",
    "PARTNER_VIEWED_SUMMARY",
    "PARTNER_VIEWED_DETAIL",
    "PARTNER_REVOKED",
  ];
  const relationshipId =
    options.relationshipId === undefined
      ? RELATIONSHIP
      : options.relationshipId;

  const events: AuditEventRow[] = [];
  let prevHash = AUDIT_GENESIS_PREV_HASH;

  for (let sequence = 1; sequence <= count; sequence += 1) {
    const createdAt = options.sameTimestamp
      ? new Date(Date.UTC(2026, 11, 12, 9, 0, 0))
      : new Date(Date.UTC(2026, 11, 12, 9, 0, sequence));
    const actorId = sequence % 2 === 0 ? PARTNER : OWNER;
    const hash = computeAuditEventHash({
      ownerId: OWNER,
      actorId,
      relationshipId,
      action: actions[(sequence - 1) % actions.length],
      sequence,
      createdAtIso: createdAt.toISOString(),
      prevHash,
    });

    events.push({
      id: `event-${sequence}`,
      ownerId: OWNER,
      actorId,
      relationshipId,
      action: actions[(sequence - 1) % actions.length],
      sequence,
      prevHash,
      hash,
      createdAt,
    });
    prevHash = hash;
  }

  return events;
}

/** Re-hashes a row from its own current contents, as a careful attacker would. */
function rehash(row: AuditEventRow): void {
  row.hash = computeAuditEventHash({
    ownerId: row.ownerId,
    actorId: row.actorId,
    relationshipId: row.relationshipId,
    action: row.action,
    sequence: row.sequence,
    createdAtIso: row.createdAt.toISOString(),
    prevHash: row.prevHash,
  });
}

describe("verifyAuditChain: deletion and gap detection", () => {
  it("detects a deleted middle row (sequence 2 of 4) and names sequence 3", () => {
    const chain = buildChain(4).filter((event) => event.sequence !== 2);

    const result = verifyAuditChain(chain);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.checkedCount).toBe(1);
    expect(result.reason).toContain("sequence number is missing");
  });

  it("detects a deleted first row and refuses a chain that starts at 2", () => {
    const result = verifyAuditChain(buildChain(3).slice(1));

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.checkedCount).toBe(0);
    expect(result.reason).toContain("sequence 1");
  });

  it("detects two rows claiming the same sequence number", () => {
    const chain = buildChain(3);
    const duplicate: AuditEventRow = { ...chain[1], id: "event-2-duplicate" };
    const result = verifyAuditChain([...chain, duplicate]);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
  });

  it("does not verify an empty chain beyond the intact shape", () => {
    expect(verifyAuditChain([])).toEqual({
      valid: true,
      checkedCount: 0,
      brokenAtSequence: null,
      reason: null,
    });
  });

  it("treats a single genesis row as intact and a lone sequence 5 as broken", () => {
    const single = buildChain(1);
    expect(verifyAuditChain(single)).toMatchObject({
      valid: true,
      checkedCount: 1,
    });

    const [orphan] = buildChain(5).filter((event) => event.sequence === 5);
    const result = verifyAuditChain([orphan]);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(5);
    expect(result.reason).toContain("sequence 1");
  });
});

describe("verifyAuditChain: field tampering", () => {
  it("detects an altered action at the exact sequence", () => {
    const chain = buildChain(4);
    chain[1].action = "PARTNER_REVOKED";

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.checkedCount).toBe(1);
    expect(result.reason).toContain("hash does not match");
  });

  it("detects an altered actorId at the exact sequence", () => {
    const chain = buildChain(4);
    chain[2].actorId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 3,
      checkedCount: 2,
    });
  });

  it("detects an altered ownerId on a single row", () => {
    const chain = buildChain(3);
    chain[0].ownerId = OTHER_OWNER;

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 1,
    });
  });

  it("detects a createdAt shifted by exactly one millisecond", () => {
    const chain = buildChain(4);
    const original = chain[2].createdAt;
    chain[2].createdAt = new Date(original.getTime() + 1);

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 3,
      checkedCount: 2,
    });
  });

  it("accepts rows that share one identical timestamp (ms collision is not a fault)", () => {
    const chain = buildChain(4, { sameTimestamp: true });

    // Ordering is by sequence only, so equal timestamps must stay valid;
    // otherwise two events in the same millisecond would look like tampering.
    expect(verifyAuditChain(chain)).toMatchObject({
      valid: true,
      checkedCount: 4,
    });
  });

  it("accepts a chain whose relationshipId is null when it was hashed null", () => {
    const chain = buildChain(3, { relationshipId: null });

    expect(verifyAuditChain(chain).valid).toBe(true);
  });

  it("detects a relationshipId rewritten after hashing", () => {
    const chain = buildChain(3);
    chain[1].relationshipId = null;

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 2,
    });
  });

  it("ignores the row id, which is not part of the hash input", () => {
    const chain = buildChain(3);
    chain[1].id = "a-completely-different-row-id";

    expect(verifyAuditChain(chain).valid).toBe(true);
  });

  it("rejects a chain that splices in another owner's events", () => {
    const chain = buildChain(4);
    // A foreign row re-hashed and re-linked would pass every per-row check;
    // only the single-owner rule catches the splice.
    chain[2].ownerId = OTHER_OWNER;
    chain[2].hash = computeAuditEventHash({
      ownerId: chain[2].ownerId,
      actorId: chain[2].actorId,
      relationshipId: chain[2].relationshipId,
      action: chain[2].action,
      sequence: chain[2].sequence,
      createdAtIso: chain[2].createdAt.toISOString(),
      prevHash: chain[2].prevHash,
    });
    chain[3].prevHash = chain[2].hash;
    rehash(chain[3]);

    const result = verifyAuditChain(chain);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.checkedCount).toBe(2);
    expect(result.reason).toContain("multiple owners");
  });
});

describe("verifyAuditChain: hash-link tampering", () => {
  it("detects a swapped prevHash and names the row that points at nothing", () => {
    const chain = buildChain(4);
    chain[2].prevHash = "a".repeat(64);

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.checkedCount).toBe(2);
    expect(result.reason).toContain("previous hash");
  });

  it("detects the displaced GENESIS literal in the middle of a chain", () => {
    const chain = buildChain(3);
    // Passes the DB prevHash CHECK (GENESIS is a legal literal) but breaks the link.
    chain[1].prevHash = AUDIT_GENESIS_PREV_HASH;

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.reason).toContain("previous hash");
  });

  it("detects a re-hashed row whose successor link was not rebuilt", () => {
    const chain = buildChain(4);
    chain[1].action = "PARTNER_REVOKED";
    rehash(chain[1]);

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.reason).toContain("previous hash");
  });

  it("rejects a first row anchored to something that is not GENESIS", () => {
    const chain = buildChain(2);
    chain[0].prevHash = "b".repeat(64);
    rehash(chain[0]);

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(1);
    expect(result.reason).toContain("GENESIS");
  });

  it("rejects a near-miss GENESIS anchor such as a trailing space", () => {
    const chain = buildChain(1);
    chain[0].prevHash = `${AUDIT_GENESIS_PREV_HASH} `;
    rehash(chain[0]);

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(1);
    expect(result.reason).toContain("GENESIS");
  });
});

describe("verifyAuditChain: hash format probes", () => {
  it.each<[string, (hash: string) => string]>([
    ["uppercase hex", (hash: string) => hash.toUpperCase()],
    ["one character short", (hash: string) => hash.slice(0, -1)],
    ["one character long", (hash: string) => `${hash}a`],
    ["non-hex characters", () => "g".repeat(64)],
    ["empty", () => ""],
    ["whitespace padded", (hash: string) => ` ${hash}`],
    ["base64 instead of hex", () => Buffer.alloc(48).toString("base64")],
  ])("rejects a %s hash", (_label, mutate) => {
    const chain = buildChain(2);
    chain[1].hash = mutate(chain[1].hash);

    const result = verifyAuditChain(chain);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.reason).toContain("hash does not match");
  });

  it("does not throw on an absurdly long hash", () => {
    const chain = buildChain(2);
    chain[1].hash = "a".repeat(10_000);

    expect(() => verifyAuditChain(chain)).not.toThrow();
    expect(verifyAuditChain(chain).valid).toBe(false);
  });
});

describe("verifyAuditChain: ordering and purity", () => {
  it("verifies a shuffled row set by sequence", () => {
    const chain = buildChain(6);
    const shuffled = [chain[3], chain[0], chain[5], chain[2], chain[1], chain[4]];

    expect(verifyAuditChain(shuffled)).toMatchObject({
      valid: true,
      checkedCount: 6,
    });
  });

  it("does not mutate the supplied rows", () => {
    const chain = buildChain(4);
    chain[1].action = "PARTNER_REVOKED";
    const snapshot = JSON.stringify(chain);

    verifyAuditChain(chain);

    expect(JSON.stringify(chain)).toBe(snapshot);
  });

  it("never reports checkedCount above the number of rows supplied", () => {
    const chain = buildChain(5);
    chain[4].actorId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

    const result = verifyAuditChain(chain);
    expect(result.checkedCount).toBeLessThanOrEqual(chain.length);
    expect(result.checkedCount).toBe(4);
  });
});
