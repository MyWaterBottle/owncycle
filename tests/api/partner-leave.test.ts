import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const serviceMocks = vi.hoisted(() => ({
  leavePartnerRelationshipForViewer: vi.fn(),
  revokePartnerForOwner: vi.fn(),
}));

vi.mock("@/features/sharing/partner", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sharing/partner")>();
  return {
    ...actual,
    leavePartnerRelationshipForViewer:
      serviceMocks.leavePartnerRelationshipForViewer,
    revokePartnerForOwner: serviceMocks.revokePartnerForOwner,
  };
});

import { POST as leaveRelationship } from "@/app/api/partner/[relationshipId]/leave/route";
import { PartnerRelationshipNotFoundError } from "@/features/sharing/partner";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RELATIONSHIP_ID = "22222222-2222-4222-8222-222222222222";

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

function context(relationshipId: string = RELATIONSHIP_ID) {
  return { params: Promise.resolve({ relationshipId }) };
}

function postRequest(): Request {
  return new Request(
    `http://localhost/api/partner/${RELATIONSHIP_ID}/leave`,
    { method: "POST" },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /api/partner/[relationshipId]/leave", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await leaveRelationship(postRequest(), context());

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(
      serviceMocks.leavePartnerRelationshipForViewer,
    ).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid relationship id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await leaveRelationship(postRequest(), context("nope"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Invalid relationship id",
    });
    expect(
      serviceMocks.leavePartnerRelationshipForViewer,
    ).not.toHaveBeenCalled();
  });

  it("normalizes an uppercase uuid before calling the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.leavePartnerRelationshipForViewer.mockResolvedValueOnce(
      undefined,
    );

    const response = await leaveRelationship(
      postRequest(),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(
      serviceMocks.leavePartnerRelationshipForViewer,
    ).toHaveBeenCalledWith(USER_ID, RELATIONSHIP_ID);
  });

  it("returns 200 { left: true } with no-store and never the owner-only revoke", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.leavePartnerRelationshipForViewer.mockResolvedValueOnce(
      undefined,
    );

    const response = await leaveRelationship(postRequest(), context());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ left: true });
    expect(serviceMocks.revokePartnerForOwner).not.toHaveBeenCalled();
  });

  it("returns 404 for a stranger, the owner, or an already-revoked link", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.leavePartnerRelationshipForViewer.mockRejectedValueOnce(
      new PartnerRelationshipNotFoundError(),
    );

    const response = await leaveRelationship(postRequest(), context());

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Partner relationship not found",
    });
  });

  it("returns a generic 500 for unexpected failures", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.leavePartnerRelationshipForViewer.mockRejectedValueOnce(
      new Error("Database operation failed."),
    );

    const response = await leaveRelationship(postRequest(), context());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
