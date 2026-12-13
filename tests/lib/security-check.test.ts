import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runSecurityChecks } from "../../scripts/security-check.mjs";

const FORCE_DYNAMIC = 'export const dynamic = "force-dynamic";';
const NO_STORE = 'const headers = { "Cache-Control": "no-store" };';
const SESSION_GUARD = "await requireApiSession();";
const ZERO_KEK = "0".repeat(64);
const FAKE_RESEND_KEY = `re_${"a".repeat(24)}`;

const temporaryRoots: string[] = [];

function createRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "owncycle-security-"));
  temporaryRoots.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return root;
}

function rulesFor(root: string): string[] {
  return runSecurityChecks(root).violations.map(
    (violation: { rule: string }) => violation.rule,
  );
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

describe("runSecurityChecks on the real repository", () => {
  it("passes with zero violations", () => {
    const result = runSecurityChecks(process.cwd());

    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe("api-force-dynamic", () => {
  it("flags a route without the force-dynamic export", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        "export async function GET() {",
        `  ${SESSION_GUARD}`,
        `  ${NO_STORE}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-force-dynamic"]);
  });

  it("accepts the single-quoted force-dynamic export", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        "export const dynamic = 'force-dynamic';",
        "export async function GET() {",
        `  ${SESSION_GUARD}`,
        `  ${NO_STORE}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("api-no-store", () => {
  it("flags a route that can be cached", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        "export async function GET() {",
        `  ${SESSION_GUARD}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-no-store"]);
  });

  it("does not require no-store on the Better Auth catch-all route", () => {
    const root = createRepo({
      "src/app/api/auth/[...all]/route.ts": `${FORCE_DYNAMIC}\nexport const { GET, POST } = handlers;\n`,
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("api-auth-guard", () => {
  it("flags a user-data route that skips requireApiSession()", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        "export async function GET() {",
        `  ${NO_STORE}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-auth-guard"]);
  });

  it("does not require a session guard on health or cron routes", () => {
    const root = createRepo({
      "src/app/api/health/route.ts": `${FORCE_DYNAMIC}\n${NO_STORE}\nexport function GET() {}\n`,
      "src/app/api/cron/reminders/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        'const secret = process.env.CRON_SECRET;',
        "timingSafeEqual(a, b);",
        "export function GET() {}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("cron-secret-timing-safe", () => {
  it("flags a cron route without CRON_SECRET", () => {
    const root = createRepo({
      "src/app/api/cron/reminders/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "timingSafeEqual(a, b);",
        "export function GET() {}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["cron-secret-timing-safe"]);
  });

  it("flags a cron route that compares the secret with ===", () => {
    const root = createRepo({
      "src/app/api/cron/reminders/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "const secret = process.env.CRON_SECRET;",
        "if (token === secret) return;",
        "export function GET() {}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["cron-secret-timing-safe"]);
  });
});

describe("partner-no-private-notes", () => {
  it("flags a partner module that reads private note or DEK identifiers", () => {
    const root = createRepo({
      "src/features/sharing/leak.ts": [
        "export function read(period: { privateNote: string | null }) {",
        "  return period.privateNote;",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["partner-no-private-notes"]);
  });

  it("flags partner API routes and partner pages too", () => {
    const root = createRepo({
      "src/app/api/partner/[relationshipId]/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        SESSION_GUARD,
        "const key = wrappedDek;",
        "export async function GET() {}",
      ].join("\n"),
      "src/app/(app)/partner/[relationshipId]/page.tsx": [
        "export default function Page() {",
        "  const users = UserEncryptionKey;",
        "  return null;",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([
      "partner-no-private-notes",
      "partner-no-private-notes",
    ]);
  });

  it("ignores identifiers that only appear in comments", () => {
    const root = createRepo({
      "src/features/sharing/partner.ts": [
        "// Deliberately excludes privateNoteEncrypted, wrappedDek and UserEncryptionKey.",
        "/* privateNote must never be selected in this module. */",
        'export const COPY = "Shared summary only.";',
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("partner-link-no-prefetch", () => {
  it("flags a Link to /partner/ without prefetch={false}", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        '    <Link href={`/partner/${ownerId}`} className="block">',
        "      Open",
        "    </Link>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["partner-link-no-prefetch"]);
  });

  it("accepts a multi-line Link that sets prefetch={false}", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        "    <Link",
        "      href={`/partner/${ownerId}`}",
        "      prefetch={false}",
        '      className={`${buttonClasses("secondary")} w-full`}',
        "      onClick={() => setOpen(true)}",
        "    >",
        "      Open",
        "    </Link>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("ignores non-partner links", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        'export default function Page() { return <Link href="/history">History</Link>; }',
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("no-stray-console", () => {
  it("flags an unguarded console call", () => {
    const root = createRepo({
      "src/app/(app)/page.tsx": 'export const log = () => console.log("leak");\n',
    });

    expect(rulesFor(root)).toEqual(["no-stray-console"]);
  });

  it("accepts a console call behind the ESLint disable comment", () => {
    const root = createRepo({
      "src/lib/email.ts": [
        "export function deliver() {",
        "  // eslint-disable-next-line no-console",
        '  console.info("dev only");',
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("accepts console calls inside the logger", () => {
    const root = createRepo({
      "src/lib/logger.ts": 'export const log = () => console.info("structured");\n',
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("no-hardcoded-secrets", () => {
  it("flags an all-zero KEK", () => {
    const root = createRepo({
      "src/lib/config.ts": `export const KEK = "${ZERO_KEK}";\n`,
    });

    expect(rulesFor(root)).toEqual(["no-hardcoded-secrets"]);
  });

  it("flags live-looking API key prefixes", () => {
    const root = createRepo({
      "src/lib/config.ts": `export const TOKEN = "${FAKE_RESEND_KEY}";\n`,
    });

    expect(rulesFor(root)).toEqual(["no-hardcoded-secrets"]);
  });

  it("scans .env.example and workflow files but not placeholder values", () => {
    const root = createRepo({
      ".env.example": 'RESEND_API_KEY=""\nENCRYPTION_KEK_KEYS=""\n',
      ".github/workflows/ci.yml": 'env:\n  ENCRYPTION_KEK_KEYS: \'{"v1":"0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20"}\'\n',
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("does not flag its own pattern definitions", () => {
    const root = createRepo({
      "scripts/security-check.mjs": `const sample = "${ZERO_KEK}";\n`,
    });

    expect(rulesFor(root)).toEqual([]);
  });
});
