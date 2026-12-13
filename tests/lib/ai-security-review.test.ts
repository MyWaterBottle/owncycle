import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  DEFAULT_TIMEOUT_MS,
  REVIEW_USER_AGENT,
  STICKY_COMMENT_MARKER,
  filterReviewDiff,
  formatReviewMarkdown,
  isPlaceholderApiKey,
  parseReviewResponse,
  resolveTimeoutMs,
  runAiSecurityReview,
} from "../../scripts/ai-security-review.mjs";

const API_KEY = "opencode-test-key-1234567890";

function diffFor(path: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,1 +1,2 @@",
    " context",
    "+added line",
    "",
  ].join("\n");
}

function mockFetch(content: string | null) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content } }] }),
    };
  };
  return { impl: impl as unknown as typeof fetch, calls };
}

describe("isPlaceholderApiKey", () => {
  it("rejects missing, short, and placeholder values", () => {
    expect(isPlaceholderApiKey(undefined)).toBe(true);
    expect(isPlaceholderApiKey("")).toBe(true);
    expect(isPlaceholderApiKey("   ")).toBe(true);
    expect(isPlaceholderApiKey("abc123")).toBe(true);
    expect(isPlaceholderApiKey("PLACEHOLDER-key-value")).toBe(true);
    expect(isPlaceholderApiKey("replace_me_please")).toBe(true);
    expect(isPlaceholderApiKey("YOUR_OPENCODE_KEY")).toBe(true);
    expect(isPlaceholderApiKey("todo-set-this-later")).toBe(true);
  });

  it("accepts a real-looking key", () => {
    expect(isPlaceholderApiKey(API_KEY)).toBe(false);
  });
});

describe("filterReviewDiff", () => {
  it("drops env, private, lockfile, and asset diffs but keeps .env.example and src files", () => {
    const raw = [
      diffFor(".env"),
      diffFor("private/notes.md"),
      diffFor("package-lock.json"),
      diffFor("public/logo.png"),
      diffFor("public/font.woff2"),
      diffFor(".env.example"),
      diffFor("src/app/page.tsx"),
    ].join("");

    const result = filterReviewDiff(raw);

    expect(result.excludedFiles).toEqual([
      ".env",
      "private/notes.md",
      "package-lock.json",
      "public/logo.png",
      "public/font.woff2",
    ]);
    expect(result.diff).toContain("b/.env.example");
    expect(result.diff).toContain("b/src/app/page.tsx");
    expect(result.diff).not.toContain("package-lock.json");
    expect(result.diff).not.toContain("private/notes.md");
    expect(result.truncated).toBe(false);
  });

  it("caps the diff at maxChars and reports truncation", () => {
    const result = filterReviewDiff(diffFor("src/app/page.tsx"), 20);

    expect(result.truncated).toBe(true);
    expect(result.diff).toHaveLength(20);
  });

  it("returns an empty diff for an empty input", () => {
    expect(filterReviewDiff("")).toEqual({
      diff: "",
      excludedFiles: [],
      truncated: false,
    });
  });
});

describe("parseReviewResponse", () => {
  const review = {
    summary: "One issue",
    findings: [
      {
        severity: "HIGH",
        file: "src/app/api/periods/route.ts",
        line: 12,
        title: "Missing session guard",
        abuse: "Any visitor could read a period.",
        fix: "Call requireApiSession() before the query.",
        test: "Assert a 401 for a signed-out request.",
      },
    ],
  };

  it("parses plain JSON", () => {
    expect(parseReviewResponse(JSON.stringify(review))).toEqual(review);
  });

  it("parses JSON wrapped in a markdown fence", () => {
    const fenced = `\`\`\`json\n${JSON.stringify(review)}\n\`\`\``;

    expect(parseReviewResponse(fenced)).toEqual(review);
  });

  it("normalises numeric strings and missing optional fields", () => {
    const parsed = parseReviewResponse(
      JSON.stringify({
        findings: [{ severity: "low", file: "src/a.ts", line: "7" }],
      }),
    );

    expect(parsed.summary).toBe("");
    expect(parsed.findings).toEqual([
      {
        severity: "LOW",
        file: "src/a.ts",
        line: 7,
        title: "(untitled finding)",
        abuse: "",
        fix: "",
        test: "",
      },
    ]);
  });

  it("throws on invalid JSON", () => {
    expect(() => parseReviewResponse("the model refused")).toThrow(/JSON/);
    expect(() => parseReviewResponse("{ not json }")).toThrow(/JSON/);
  });

  it("throws on an unknown severity so a HIGH finding cannot be dropped", () => {
    expect(() =>
      parseReviewResponse(
        JSON.stringify({ summary: "", findings: [{ severity: "URGENT" }] }),
      ),
    ).toThrow(/severity/);
  });

  it("throws when findings is missing", () => {
    expect(() => parseReviewResponse('{"summary":"ok"}')).toThrow(/findings/);
  });
});

describe("formatReviewMarkdown", () => {
  it("blocks on HIGH findings and includes the sticky marker", () => {
    const markdown = formatReviewMarkdown(
      {
        summary: "Missing authorization",
        findings: [
          {
            severity: "HIGH",
            file: "src/app/api/periods/route.ts",
            line: 12,
            title: "Missing session guard",
            abuse: "Reads another user's periods.",
            fix: "Add requireApiSession().",
            test: "Assert 401.",
          },
        ],
      },
      { model: DEFAULT_MODEL },
    );

    expect(markdown).toContain(STICKY_COMMENT_MARKER);
    expect(markdown).toContain("BLOCKED");
    expect(markdown).toContain("Missing session guard");
    expect(markdown).toContain("src/app/api/periods/route.ts:12");
  });

  it("passes when only MEDIUM or LOW findings exist", () => {
    const markdown = formatReviewMarkdown(
      {
        summary: "Defence in depth only",
        findings: [
          {
            severity: "MEDIUM",
            file: "src/lib/cache.ts",
            line: null,
            title: "Cache header",
            abuse: "Stale data",
            fix: "Add no-store",
            test: "Assert header",
          },
        ],
      },
      { truncated: true },
    );

    expect(markdown).toContain("PASSED");
    expect(markdown).not.toContain("BLOCKED");
    expect(markdown).toContain("truncated");
  });

  it("renders an empty findings list cleanly", () => {
    const markdown = formatReviewMarkdown({ summary: "All good", findings: [] });

    expect(markdown).toContain("PASSED");
    expect(markdown).toContain("_No security findings._");
  });
});

describe("runAiSecurityReview", () => {
  it("skips without calling the API when the key is missing", async () => {
    const fetchImpl = vi.fn();

    const result = await runAiSecurityReview({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      env: {},
      diffText: diffFor("src/app/page.tsx"),
    });

    expect(result).toEqual({
      status: "skipped",
      exitCode: 0,
      reason: "missing-or-placeholder-api-key",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips when the key is a placeholder", async () => {
    const fetchImpl = vi.fn();

    const result = await runAiSecurityReview({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: "TODO-add-me-later" },
      diffText: diffFor("src/app/page.tsx"),
    });

    expect(result.exitCode).toBe(0);
    expect(result.status).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips without calling the API when only excluded files changed", async () => {
    const fetchImpl = vi.fn();

    const result = await runAiSecurityReview({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor(".env") + diffFor("package-lock.json"),
    });

    expect(result.status).toBe("skipped");
    expect(result.reason).toBe("empty-diff");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts the diff to OpenCode Go and passes on MEDIUM findings", async () => {
    const review = {
      summary: "One hardening note",
      findings: [
        {
          severity: "MEDIUM",
          file: "src/lib/cache.ts",
          line: 3,
          title: "Missing no-store",
          abuse: "Shared cache could serve stale private data.",
          fix: "Add Cache-Control: no-store.",
          test: "Assert the header.",
        },
      ],
    };
    const { impl, calls } = mockFetch(JSON.stringify(review));

    const result = await runAiSecurityReview({
      fetchImpl: impl,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/page.tsx"),
      securityDocs: "Never log health data.",
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.markdown).toContain(STICKY_COMMENT_MARKER);
    expect(result.markdown).toContain("PASSED");

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${DEFAULT_BASE_URL}/chat/completions`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers["User-Agent"]).toBe(REVIEW_USER_AGENT);
    expect(headers["x-opencode-session"]).toMatch(/^owncycle-ai-review-/);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe(DEFAULT_MODEL);
    expect(body.temperature).toBe(0);
    expect(body.reasoning_effort).toBe(DEFAULT_REASONING_EFFORT);
    expect(body.messages[0].content).toContain("Never log health data.");
  });

  it("retries once without the effort field when the gateway rejects it", async () => {
    const review = { summary: "Nothing found", findings: [] };
    const calls: Array<{ url: unknown; init: { body?: unknown } }> = [];
    const impl = vi.fn(async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return new Response("unsupported reasoning_effort", { status: 400 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(review) } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await runAiSecurityReview({
      fetchImpl: impl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/page.tsx"),
      securityDocs: "Never log health data.",
    });

    expect(result.status).toBe("completed");
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[0].init.body)).reasoning_effort).toBe(
      DEFAULT_REASONING_EFFORT,
    );
    expect(JSON.parse(String(calls[1].init.body))).not.toHaveProperty(
      "reasoning_effort",
    );
  });

  it("clamps the timeout override so a typo cannot hang the gate", () => {
    expect(resolveTimeoutMs(undefined)).toBe(DEFAULT_TIMEOUT_MS);
    expect(resolveTimeoutMs("")).toBe(DEFAULT_TIMEOUT_MS);
    expect(resolveTimeoutMs("not-a-number")).toBe(DEFAULT_TIMEOUT_MS);
    expect(resolveTimeoutMs("1000")).toBe(10000);
    expect(resolveTimeoutMs("900000")).toBe(600000);
    expect(resolveTimeoutMs("240000")).toBe(240000);
  });

  it("sends a stable session id for the same PR and honours the overrides", async () => {
    const review = { summary: "Nothing found", findings: [] };
    const { impl, calls } = mockFetch(JSON.stringify(review));

    await runAiSecurityReview({
      fetchImpl: impl,
      env: {
        OPENCODE_API_KEY: API_KEY,
        GITHUB_REPOSITORY: "MyWaterBottle/cycle-tracker-app",
        GITHUB_REF: "refs/pull/20/merge",
      },
      diffText: diffFor("src/app/page.tsx"),
      securityDocs: "Never log health data.",
    });
    await runAiSecurityReview({
      fetchImpl: impl,
      env: {
        OPENCODE_API_KEY: API_KEY,
        GITHUB_REPOSITORY: "MyWaterBottle/cycle-tracker-app",
        GITHUB_REF: "refs/pull/20/merge",
        AI_REVIEW_SESSION: "explicit-session",
        AI_REVIEW_REASONING_EFFORT: "max",
      },
      diffText: diffFor("src/app/page.tsx"),
      securityDocs: "Never log health data.",
    });

    const first = calls[0].init.headers as Record<string, string>;
    const second = calls[1].init.headers as Record<string, string>;
    expect(first["x-opencode-session"]).toBe(
      "MyWaterBottle/cycle-tracker-app@refs/pull/20/merge",
    );
    expect(second["x-opencode-session"]).toBe("explicit-session");
    expect(JSON.parse(String(calls[1].init.body)).reasoning_effort).toBe("max");
  });

  it("fails with exit code 1 on a HIGH finding", async () => {
    const review = {
      summary: "Missing authorization",
      findings: [
        {
          severity: "HIGH",
          file: "src/app/api/periods/route.ts",
          line: 12,
          title: "Missing session guard",
          abuse: "Any visitor can read a period.",
          fix: "Call requireApiSession().",
          test: "Assert 401.",
        },
      ],
    };
    const { impl } = mockFetch(JSON.stringify(review));

    const result = await runAiSecurityReview({
      fetchImpl: impl,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/api/periods/route.ts"),
    });

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(2);
    expect(result.markdown).toContain("BLOCKED");
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it("fails closed when the API responds with an error status", async () => {
    const impl = async () => ({ ok: false, status: 401, json: async () => ({}) });

    const result = await runAiSecurityReview({
      fetchImpl: impl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/page.tsx"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error).toContain("401");
  });

  it("fails closed when the model returns unparseable output", async () => {
    const { impl } = mockFetch("I could not review this diff.");

    const result = await runAiSecurityReview({
      fetchImpl: impl,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/page.tsx"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
  });

  it("never exposes the API key in error output", async () => {
    const leaky = async () => {
      throw new Error(`network exploded with ${API_KEY}`);
    };

    const result = await runAiSecurityReview({
      fetchImpl: leaky as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/app/page.tsx"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error).not.toContain(API_KEY);
    expect(result.error).toContain("[REDACTED]");
  });

  it("redacts secrets and defangs markdown images/links/mentions in formatted output", () => {
    const markdown = formatReviewMarkdown(
      {
        summary:
          "Ping @everyone with ![pixel](https://evil.example/p.png) and [click](https://evil.example/phish)",
        findings: [
          {
            severity: "HIGH",
            file: "prisma/seed.ts",
            line: 12,
            title: "Leaked postgresql://alice:hunter2@db.neon.tech/prod",
            abuse: "Bearer supersecret1234567890 and /invite/abcdefghijklmnop",
            fix: "Remove sk-1234567890abcdefghij123456",
            test: "Check demo@example.com",
          },
        ],
      },
      { model: DEFAULT_MODEL },
    );

    expect(markdown).not.toContain("hunter2");
    expect(markdown).not.toContain("supersecret1234567890");
    expect(markdown).not.toContain("abcdefghijklmnop");
    expect(markdown).not.toContain("sk-1234567890abcdefghij123456");
    expect(markdown).not.toContain("demo@example.com");
    expect(markdown).not.toContain("https://evil.example/p.png");
    expect(markdown).not.toContain("https://evil.example/phish");
    expect(markdown).toContain("[image removed]");
    expect(markdown).toContain("`@everyone`");
  });

  it("prioritizes security-critical code ahead of large doc diffs when truncating", () => {
    const bigDoc = [
      "diff --git a/docs/AAA-large.md b/docs/AAA-large.md",
      "--- a/docs/AAA-large.md",
      "+++ b/docs/AAA-large.md",
      "@@ -1 +1 @@",
      `+${"x".repeat(500)}`,
      "",
    ].join("\n");
    const apiDiff = [
      "diff --git a/src/app/api/secret/route.ts b/src/app/api/secret/route.ts",
      "--- a/src/app/api/secret/route.ts",
      "+++ b/src/app/api/secret/route.ts",
      "@@ -1 +1 @@",
      "+export async function GET() {}",
      "",
    ].join("\n");

    const filtered = filterReviewDiff(bigDoc + apiDiff, 250);
    expect(filtered.truncated).toBe(true);
    expect(filtered.diff).toContain("src/app/api/secret/route.ts");
  });
});
