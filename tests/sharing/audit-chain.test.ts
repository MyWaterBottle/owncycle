import { describe, expect, it } from "vitest";
import type { AuditAction } from "@prisma/client";
import {
  AUDIT_GENESIS_PREV_HASH,
  computeAuditEventHash,
  verifyAuditChain,
  type AuditEventRow,
} from "@/features/sharing/audit";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PARTNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RELATIONSHIP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ACTIONS: AuditAction[] = [
  "INVITE_ACCEPTED",
  "PREFERENCES_UPDATED",
  "PARTNER_VIEWED_SUMMARY",
  "PARTNER_VIEWED_DETAIL",
  "PARTNER_REVOKED",
];

function buildChain(count: number): AuditEventRow[] {
  const events: AuditEventRow[] = [];
  let prevHash = AUDIT_GENESIS_PREV_HASH;

  for (let sequence = 1; sequence <= count; sequence += 1) {
    const createdAt = new Date(Date.UTC(2026, 11, 12, 9, 0, sequence));
    const action = ACTIONS[(sequence - 1) % ACTIONS.length];
    const actorId = sequence % 2 === 0 ? PARTNER : OWNER;
    const hash = computeAuditEventHash({
      ownerId: OWNER,
      actorId,
      relationshipId: RELATIONSHIP,
      action,
      sequence,
      createdAtIso: createdAt.toISOString(),
      prevHash,
    });

    events.push({
      id: `event-${sequence}`,
      ownerId: OWNER,
      actorId,
      relationshipId: RELATIONSHIP,
      action,
      sequence,
      prevHash,
      hash,
      createdAt,
    });
    prevHash = hash;
  }

  return events;
}

const BASE_INPUT = {
  ownerId: OWNER,
  actorId: PARTNER,
  relationshipId: RELATIONSHIP,
  action: "PARTNER_VIEWED_SUMMARY" as AuditAction,
  sequence: 3,
  createdAtIso: "2026-12-12T09:00:03.000Z",
  prevHash: AUDIT_GENESIS_PREV_HASH,
};

describe("computeAuditEventHash", () => {
  it("is deterministic sha-256 hex", () => {
    const first = computeAuditEventHash(BASE_INPUT);
    const second = computeAuditEventHash({ ...BASE_INPUT });

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ["owner", { ownerId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }],
    ["actor", { actorId: OWNER }],
    ["relationship", { relationshipId: null }],
    ["action", { action: "PARTNER_REVOKED" as AuditAction }],
    ["sequence", { sequence: 4 }],
    ["timestamp", { createdAtIso: "2026-12-12T09:00:04.000Z" }],
    ["prevHash", { prevHash: "a".repeat(64) }],
  ])("changes when the %s changes", (_label, patch) => {
    expect(computeAuditEventHash({ ...BASE_INPUT, ...patch })).not.toBe(
      computeAuditEventHash(BASE_INPUT),
    );
  });
});

describe("verifyAuditChain", () => {
  it("treats an empty chain as valid", () => {
    expect(verifyAuditChain([])).toEqual({
      valid: true,
      checkedCount: 0,
      brokenAtSequence: null,
      reason: null,
    });
  });

  it("accepts a valid multi-event chain", () => {
    const chain = buildChain(5);
    const result = verifyAuditChain(chain);

    expect(result.valid).toBe(true);
    expect(result.checkedCount).toBe(5);
    expect(result.brokenAtSequence).toBeNull();
    expect(result.reason).toBeNull();
  });

  it("accepts a single genesis event", () => {
    expect(verifyAuditChain(buildChain(1))).toMatchObject({
      valid: true,
      checkedCount: 1,
    });
  });

  it("verifies regardless of the order rows were loaded in", () => {
    const chain = buildChain(4);
    expect(verifyAuditChain([...chain].reverse()).valid).toBe(true);
  });

  it("does not mutate the rows it checks", () => {
    const chain = buildChain(3);
    const snapshot = JSON.stringify(chain);
    verifyAuditChain(chain);
    expect(JSON.stringify(chain)).toBe(snapshot);
  });

  it("rejects a chain whose first event is not sequence 1", () => {
    const chain = buildChain(3).slice(1);
    const result = verifyAuditChain(chain);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(2);
    expect(result.reason).toContain("sequence 1");
  });

  it("rejects a first event that is not anchored to GENESIS", () => {
    const chain = buildChain(2);
    chain[0].prevHash = "b".repeat(64);
    // Re-hash so the only remaining fault is the anchor itself.
    chain[0].hash = computeAuditEventHash({
      ownerId: chain[0].ownerId,
      actorId: chain[0].actorId,
      relationshipId: chain[0].relationshipId,
      action: chain[0].action,
      sequence: chain[0].sequence,
      createdAtIso: chain[0].createdAt.toISOString(),
      prevHash: chain[0].prevHash,
    });

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(1);
    expect(result.reason).toContain("GENESIS");
  });

  it("detects a tampered action on an older event", () => {
    const chain = buildChain(5);
    chain[2].action = "PARTNER_REVOKED";

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.checkedCount).toBe(2);
    expect(result.reason).toContain("hash does not match");
  });

  it("detects a tampered actor", () => {
    const chain = buildChain(4);
    chain[1].actorId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 2,
    });
  });

  it("detects a shifted timestamp", () => {
    const chain = buildChain(4);
    chain[3].createdAt = new Date(chain[3].createdAt.getTime() + 1_000);

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 4,
    });
  });

  it("detects a rewritten prevHash link", () => {
    const chain = buildChain(4);
    chain[2].prevHash = "c".repeat(64);

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(3);
    expect(result.reason).toContain("previous hash");
  });

  it("detects a gap where an event was deleted", () => {
    const chain = buildChain(5);
    const withGap = chain.filter((event) => event.sequence !== 3);

    const result = verifyAuditChain(withGap);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(4);
    expect(result.reason).toContain("sequence number is missing");
  });

  it("detects a re-hashed event whose later links were not rebuilt", () => {
    const chain = buildChain(5);
    chain[2].actorId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    chain[2].hash = computeAuditEventHash({
      ownerId: chain[2].ownerId,
      actorId: chain[2].actorId,
      relationshipId: chain[2].relationshipId,
      action: chain[2].action,
      sequence: chain[2].sequence,
      createdAtIso: chain[2].createdAt.toISOString(),
      prevHash: chain[2].prevHash,
    });

    const result = verifyAuditChain(chain);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe(4);
  });

  it("detects a hash that is not 64 lowercase hex characters", () => {
    const chain = buildChain(2);
    chain[1].hash = chain[1].hash.toUpperCase();

    expect(verifyAuditChain(chain)).toMatchObject({
      valid: false,
      brokenAtSequence: 2,
    });
  });
});
