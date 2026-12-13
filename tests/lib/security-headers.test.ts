import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { metadata } from "@/app/layout";

describe("next.config.ts security baseline", () => {
  it("disables X-Powered-By header", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("applies all baseline OWASP security headers to every route", async () => {
    expect(nextConfig.headers).toBeTypeOf("function");
    const rules = await nextConfig.headers!();
    const catchAll = rules.find((rule) => rule.source === "/:path*");

    expect(catchAll).toBeDefined();

    const byKey = new Map(
      catchAll!.headers.map((header) => [header.key.toLowerCase(), header.value]),
    );

    expect(byKey.get("x-content-type-options")).toBe("nosniff");
    expect(byKey.get("x-frame-options")).toBe("DENY");
    expect(byKey.get("referrer-policy")).toBe("no-referrer");
    expect(byKey.get("permissions-policy")).toContain("camera=()");
    expect(byKey.get("permissions-policy")).toContain("microphone=()");
    expect(byKey.get("permissions-policy")).toContain("geolocation=()");
    expect(byKey.get("strict-transport-security")).toContain("max-age=63072000");
    expect(byKey.get("content-security-policy")).toBe(
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
  });
});

describe("RootLayout privacy metadata", () => {
  it("sets noindex/nofollow robots and no-referrer policy", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });
});
