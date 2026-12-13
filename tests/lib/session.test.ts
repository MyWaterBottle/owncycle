import { describe, expect, it } from "vitest";
import { resolveApiSession } from "@/lib/session";
import type { AuthSession } from "@/lib/auth";

describe("resolveApiSession (Layer 2 API guard)", () => {
  it("returns 401 Unauthorized with Cache-Control: no-store when session is null", async () => {
    const result = resolveApiSession(null);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      expect(result.response.headers.get("Cache-Control")).toBe("no-store");
      expect(await result.response.json()).toEqual({ error: "Unauthorized" });
    }
  });

  it("returns { ok: true, session } when session is valid", () => {
    const fakeSession = {
      session: {
        id: "00000000-0000-4000-8000-000000000010",
        userId: "00000000-0000-4000-8000-000000000001",
      },
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "demo@example.com",
        name: "Demo User",
        emailVerified: true,
      },
    } as unknown as AuthSession;

    const result = resolveApiSession(fakeSession);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session).toBe(fakeSession);
    }
  });
});
