import { describe, expect, it } from "vitest";
import { resolveVercelBuildSteps } from "../../scripts/vercel-build.mjs";

describe("resolveVercelBuildSteps", () => {
  it("runs prisma migrate deploy before generate and next build in production", () => {
    const steps = resolveVercelBuildSteps({
      VERCEL_ENV: "production",
      DIRECT_URL: "postgresql://user:pass@ep-example.neon.tech/neondb",
    });

    expect(steps).toEqual([
      ["prisma", "migrate", "deploy"],
      ["prisma", "generate"],
      ["next", "build"],
    ]);
  });

  it("fails closed in production when DIRECT_URL is missing", () => {
    expect(() =>
      resolveVercelBuildSteps({
        VERCEL_ENV: "production",
      }),
    ).toThrow(/DIRECT_URL/);

    expect(() =>
      resolveVercelBuildSteps({
        VERCEL_ENV: "production",
        DIRECT_URL: "   ",
      }),
    ).toThrow(/DIRECT_URL/);
  });

  it("skips prisma migrate deploy on Vercel preview deployments", () => {
    const steps = resolveVercelBuildSteps({
      VERCEL_ENV: "preview",
      DIRECT_URL: "postgresql://user:pass@ep-example.neon.tech/neondb",
    });

    expect(steps).toEqual([
      ["prisma", "generate"],
      ["next", "build"],
    ]);
  });

  it("skips prisma migrate deploy on local and CI builds", () => {
    expect(resolveVercelBuildSteps({})).toEqual([
      ["prisma", "generate"],
      ["next", "build"],
    ]);

    expect(
      resolveVercelBuildSteps({
        VERCEL_ENV: "development",
        DIRECT_URL: "postgresql://cycle:cycle@127.0.0.1:5432/cycle",
      }),
    ).toEqual([
      ["prisma", "generate"],
      ["next", "build"],
    ]);
  });
});
