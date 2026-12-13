import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "@/proxy";

const PERIOD_ID = "11111111-1111-4111-8111-111111111111";
const RELATIONSHIP_ID = "22222222-2222-4222-8222-222222222222";

/** Every authenticated destination in the 4-tab app shell. */
const PROTECTED_ROUTES = [
  "/dashboard",
  "/history",
  "/periods/new",
  `/periods/${PERIOD_ID}/edit`,
  "/sharing",
  "/account",
  `/partner/${RELATIONSHIP_ID}`,
];

/**
 * Minimal stand-in for the Next.js matcher, limited to the `:path*` patterns
 * this app uses. Keeps the matcher list honest without booting Next.
 */
function matcherCovers(pattern: string, pathname: string): boolean {
  if (pattern.endsWith("/:path*")) {
    const base = pattern.slice(0, -"/:path*".length);
    return pathname === base || pathname.startsWith(`${base}/`);
  }
  return pattern === pathname;
}

describe("src/proxy.ts (Layer 1 UX guard)", () => {
  it("only matches protected UI pages, never API routes", () => {
    expect(config.matcher).toEqual([
      "/dashboard/:path*",
      "/history/:path*",
      "/periods/:path*",
      "/sharing/:path*",
      "/account/:path*",
      "/partner/:path*",
    ]);
  });

  it.each(PROTECTED_ROUTES)("covers %s", (route) => {
    expect(config.matcher.some((p) => matcherCovers(p, route))).toBe(true);
  });

  it("never covers API routes (they answer 401 JSON from requireApiSession)", () => {
    const apiRoutes = ["/api/periods", `/api/periods/${PERIOD_ID}`, "/api/me"];

    for (const route of apiRoutes) {
      expect(config.matcher.some((p) => matcherCovers(p, route))).toBe(false);
    }
  });

  it.each(PROTECTED_ROUTES)(
    "redirects unauthenticated visitors on %s to /login",
    (route) => {
      const req = new NextRequest(`http://localhost:3000${route}`);
      const res = proxy(req);

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("http://localhost:3000/login");
    },
  );

  it("passes through when a Better Auth session cookie is present (Layer 2 verifies against DB)", () => {
    const req = new NextRequest("http://localhost:3000/history", {
      headers: {
        cookie: "better-auth.session_token=opaque-token",
      },
    });
    const res = proxy(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
});
