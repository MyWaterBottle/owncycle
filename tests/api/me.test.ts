import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

import { GET } from "@/app/api/me/route";

describe("GET /api/me", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      ),
    });

    const res = await GET();

    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 200 with minimal safe user fields when authenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce({
      ok: true,
      session: {
        session: { id: "sess-1", token: "should-not-leak" },
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          name: "Demo User",
          email: "demo@example.com",
          emailVerified: true,
          image: null,
        },
      },
    });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        name: "Demo User",
        email: "demo@example.com",
        emailVerified: true,
      },
    });
    expect(JSON.stringify(body)).not.toContain("should-not-leak");
  });
});
