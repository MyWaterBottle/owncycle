import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const serviceMocks = vi.hoisted(() => ({
  getAuditLogForOwner: vi.fn(),
}));

vi.mock("@/features/sharing/audit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sharing/audit")>();
  return {
    ...actual,
    getAuditLogForOwner: serviceMocks.getAuditLogForOwner,
  };
});

import { GET as getAudit } from "@/app/api/audit/route";
import type { AuditLogResponseDto } from "@/features/sharing/audit";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const SAMPLE_AUDIT: AuditLogResponseDto = {
  events: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      sequence: 2,
      action: "PARTNER_VIEWED_SUMMARY",
      actorRole: "partner",
      actorDisplayName: "Partner",
      createdAt: "2026-12-12T09:05:00.000Z",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      sequence: 1,
      action: "INVITE_ACCEPTED",
      actorRole: "partner",
      actorDisplayName: "Partner",
      createdAt: "2026-12-12T09:00:00.000Z",
    },
  ],
  integrity: {
    valid: true,
    checkedCount: 2,
    brokenAtSequence: null,
    reason: null,
  },
  totalCount: 2,
};

function authorized(): unknown {
  return { ok: true, session: { user: { id: USER_ID } } };
}

function unauthorized(): unknown {
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    ),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("GET /api/audit", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await getAudit();

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.getAuditLogForOwner).not.toHaveBeenCalled();
  });

  it("reads strictly the caller's own chain", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getAuditLogForOwner.mockResolvedValueOnce(SAMPLE_AUDIT);

    const response = await getAudit();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ audit: SAMPLE_AUDIT });
    expect(serviceMocks.getAuditLogForOwner).toHaveBeenCalledWith(USER_ID);
    expect(serviceMocks.getAuditLogForOwner).toHaveBeenCalledTimes(1);
  });

  it("passes a broken-chain verdict through without rewriting it", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getAuditLogForOwner.mockResolvedValueOnce({
      ...SAMPLE_AUDIT,
      integrity: {
        valid: false,
        checkedCount: 1,
        brokenAtSequence: 2,
        reason: "The event hash does not match its contents.",
      },
    });

    const body = await (await getAudit()).json();

    expect(body.audit.integrity.valid).toBe(false);
    expect(body.audit.integrity.brokenAtSequence).toBe(2);
  });

  it("returns a generic 500 without echoing the raw error", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getAuditLogForOwner.mockRejectedValueOnce(
      new Error('column "health" does not exist'),
    );

    const response = await getAudit();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("health");
  });
});
