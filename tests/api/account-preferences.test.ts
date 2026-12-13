import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const dbMock = vi.hoisted(() => ({
  user: { update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ db: dbMock }));

import { PATCH } from "@/app/api/account/preferences/route";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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

function patchRequest(body: unknown): Request {
  return new Request("http://localhost/api/account/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("PATCH /api/account/preferences", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await PATCH(patchRequest({ trackingEnabled: false }));

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(dbMock.user.update).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await PATCH(patchRequest("{not json"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
    expect(dbMock.user.update).not.toHaveBeenCalled();
  });

  it("returns 400 for an extra key", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await PATCH(
      patchRequest({ trackingEnabled: false, email: "x@example.com" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid account preferences",
    });
    expect(dbMock.user.update).not.toHaveBeenCalled();
  });

  it("returns 400 for a non-boolean value", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await PATCH(patchRequest({ trackingEnabled: "no" }));

    expect(response.status).toBe(400);
    expect(dbMock.user.update).not.toHaveBeenCalled();
  });

  it("toggles Viewer-only on for the session's own row", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    dbMock.user.update.mockResolvedValueOnce({ trackingEnabled: false });

    const response = await PATCH(patchRequest({ trackingEnabled: false }));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ trackingEnabled: false });
    expect(dbMock.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { trackingEnabled: false },
      select: { trackingEnabled: true },
    });
  });

  it("toggles personal tracking back on", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    dbMock.user.update.mockResolvedValueOnce({ trackingEnabled: true });

    const response = await PATCH(patchRequest({ trackingEnabled: true }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ trackingEnabled: true });
    expect(dbMock.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { trackingEnabled: true },
      select: { trackingEnabled: true },
    });
  });

  it("returns a generic 500 without echoing the raw error", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    dbMock.user.update.mockRejectedValueOnce(
      new Error('relation "User" does not exist'),
    );

    const response = await PATCH(patchRequest({ trackingEnabled: false }));
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("relation");
  });
});
