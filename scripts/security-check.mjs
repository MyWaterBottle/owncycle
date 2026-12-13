import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

const API_ROOT = "src/app/api";
const SRC_ROOT = "src";
const AUTH_ROUTE = "src/app/api/auth/[...all]/route.ts";
const HEALTH_ROUTE = "src/app/api/health/route.ts";
const CRON_PREFIX = "src/app/api/cron/";
const LOGGER_FILE = "src/lib/logger.ts";

const PARTNER_ROOTS = [
  "src/features/sharing",
  "src/app/api/partner",
  "src/app/(app)/partner",
];

const SECRET_SCAN_TARGETS = [
  SRC_ROOT,
  "scripts",
  "prisma",
  "docs",
  ".env.example",
  ".github/workflows",
];

// The detector's own pattern definitions live in these files, so scanning them is circular.
const SECRET_SCAN_EXCLUDED = new Set([
  "scripts/security-check.mjs",
  "scripts/ai-security-review.mjs",
]);

const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  ".next",
  ".vercel",
  "coverage",
  "dist",
]);

const API_ROUTE_FILE = /^route\.ts$/;
const CODE_FILE = /\.(?:ts|tsx)$/;
const TSX_FILE = /\.tsx$/;

const FORCE_DYNAMIC = /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/;
const PARTNER_IDENTIFIER =
  /\b(privateNoteEncrypted|privateNote|wrappedDek|UserEncryptionKey)\b/;
const HREF_ATTRIBUTE = /href\s*=\s*(?:\{([^}]*)\}|"([^"]*)"|'([^']*)')/;
const PARTNER_HREF = /\/partner\//;
const PREFETCH_DISABLED = /prefetch\s*=\s*\{\s*false\s*\}/;
const CONSOLE_CALL = /console\.(?:log|info|warn|error|debug)\(/;
const CONSOLE_ESLINT_DISABLE = "eslint-disable-next-line no-console";

const SECRET_PATTERNS = [
  {
    label: "all-zero 64-hex KEK",
    pattern: /(?<![0-9a-fA-F])0{64}(?![0-9a-fA-F])/,
  },
  { label: "Resend API key", pattern: /\bre_[A-Za-z0-9]{20,}\b/ },
  { label: "OpenAI-style API key", pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { label: "GitHub token", pattern: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { label: "Google API key", pattern: /\bAIza[A-Za-z0-9_-]{30,}\b/ },
  {
    label: "remote Postgres connection URL",
    pattern:
      /postgres(?:ql)?:\/\/[^:\s'"`]+:[^@\s'"`]+@(?!127\.0\.0\.1\b|localhost\b|HOST\b)[A-Za-z0-9.-]+/i,
  },
];

/**
 * @param {string} value
 * @returns {string}
 */
function toPosixPath(value) {
  return value.split(sep).join("/");
}

/**
 * Lists every file below `absoluteDir` as a repo-root-relative POSIX path.
 *
 * @param {string} absoluteDir
 * @param {string} repoRoot
 * @returns {string[]}
 */
function listFiles(absoluteDir, repoRoot) {
  const files = [];
  const pending = [absoluteDir];

  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) {
          pending.push(join(current, entry.name));
        }
        continue;
      }
      if (entry.isFile()) {
        files.push(toPosixPath(relative(repoRoot, join(current, entry.name))));
      }
    }
  }

  return files.sort();
}

/**
 * @param {string} root
 * @param {string} absoluteTarget
 * @returns {string[]}
 */
function listTargetFiles(root, absoluteTarget) {
  if (!existsSync(absoluteTarget)) {
    return [];
  }
  if (statSync(absoluteTarget).isDirectory()) {
    return listFiles(absoluteTarget, root);
  }
  return [toPosixPath(relative(root, absoluteTarget))];
}

/**
 * Removes `//` and block comments so explanatory privacy copy cannot trip an
 * identifier check, while `https://` inside string literals stays intact.
 *
 * @param {string} source
 * @returns {string}
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

/**
 * Finds the `>` that closes a JSX opening tag, ignoring `=>` arrows, strings
 * and `{...}` expressions.
 *
 * @param {string} source
 * @param {number} startIndex
 * @returns {number}
 */
function findTagEnd(source, startIndex) {
  let depth = 0;
  let quote = null;

  for (let index = startIndex; index < source.length; index += 1) {
    const character = source[index];

    if (quote !== null) {
      if (character === "\\") {
        index += 1;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === '"' || character === "'" || character === "`") {
      quote = character;
      continue;
    }
    if (character === "{") {
      depth += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      continue;
    }
    if (character === ">" && depth === 0) {
      return index;
    }
  }

  return -1;
}

/**
 * @param {string} source
 * @returns {string[]}
 */
function findLinkOpeningTags(source) {
  const tags = [];
  let index = source.indexOf("<Link");

  while (index !== -1) {
    const next = source[index + "<Link".length];
    if (next === undefined || !/[A-Za-z0-9_$]/.test(next)) {
      const end = findTagEnd(source, index + "<Link".length);
      if (end !== -1) {
        tags.push(source.slice(index, end + 1));
        index = source.indexOf("<Link", end);
        continue;
      }
    }
    index = source.indexOf("<Link", index + "<Link".length);
  }

  return tags;
}

/**
 * @param {string} tag
 * @returns {string | null}
 */
function readHref(tag) {
  const match = HREF_ATTRIBUTE.exec(tag);
  if (match === null) {
    return null;
  }
  return match[1] ?? match[2] ?? match[3] ?? null;
}

/**
 * Runs the deterministic security gate (ADR 0019, layer 1).
 *
 * @param {string} [repoRoot]
 * @returns {{ ok: boolean, violations: Array<{ rule: string, file: string, message: string }> }}
 */
export function runSecurityChecks(repoRoot = process.cwd()) {
  const root = repoRoot;
  const violations = [];

  /**
   * @param {string} rule
   * @param {string} file
   * @param {string} message
   */
  function record(rule, file, message) {
    violations.push({ rule, file, message });
  }

  /**
   * @param {string} file
   * @returns {string}
   */
  function read(file) {
    return readFileSync(join(root, file), "utf8");
  }

  const apiRoutes = listTargetFiles(root, join(root, API_ROOT)).filter((file) =>
    API_ROUTE_FILE.test(file.slice(file.lastIndexOf("/") + 1)),
  );

  for (const file of apiRoutes) {
    const source = stripComments(read(file));

    if (!FORCE_DYNAMIC.test(source)) {
      record(
        "api-force-dynamic",
        file,
        'Route must export `const dynamic = "force-dynamic"`.',
      );
    }

    if (file !== AUTH_ROUTE && !source.includes("no-store")) {
      record(
        "api-no-store",
        file,
        "Route must return `Cache-Control: no-store`.",
      );
    }

    const isCronRoute = file.startsWith(CRON_PREFIX);
    const needsSessionGuard =
      file !== HEALTH_ROUTE && file !== AUTH_ROUTE && !isCronRoute;
    if (needsSessionGuard && !source.includes("requireApiSession(")) {
      record(
        "api-auth-guard",
        file,
        "Route must call requireApiSession() before reading user data.",
      );
    }

    if (
      isCronRoute &&
      (!source.includes("CRON_SECRET") || !source.includes("timingSafeEqual"))
    ) {
      record(
        "cron-secret-timing-safe",
        file,
        "Cron route must verify CRON_SECRET with timingSafeEqual.",
      );
    }
  }

  for (const partnerRoot of PARTNER_ROOTS) {
    for (const file of listTargetFiles(root, join(root, partnerRoot))) {
      if (!CODE_FILE.test(file)) {
        continue;
      }
      if (PARTNER_IDENTIFIER.test(stripComments(read(file)))) {
        record(
          "partner-no-private-notes",
          file,
          "Partner-facing code must never reference private notes, DEKs, or KEKs.",
        );
      }
    }
  }

  for (const file of listTargetFiles(root, join(root, SRC_ROOT))) {
    if (!TSX_FILE.test(file)) {
      continue;
    }
    for (const tag of findLinkOpeningTags(read(file))) {
      const href = readHref(tag);
      if (href === null || !PARTNER_HREF.test(href)) {
        continue;
      }
      if (!PREFETCH_DISABLED.test(tag)) {
        record(
          "partner-link-no-prefetch",
          file,
          "Links to /partner/ must set `prefetch={false}` to avoid phantom audit events.",
        );
      }
    }
  }

  for (const file of listTargetFiles(root, join(root, SRC_ROOT))) {
    if (!CODE_FILE.test(file) || file === LOGGER_FILE) {
      continue;
    }
    const lines = read(file).split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (!CONSOLE_CALL.test(lines[index])) {
        continue;
      }
      const previousLine = index > 0 ? lines[index - 1] : "";
      if (previousLine.includes(CONSOLE_ESLINT_DISABLE)) {
        continue;
      }
      record(
        "no-stray-console",
        file,
        `console.* on line ${index + 1}; log through src/lib/logger.ts instead.`,
      );
    }
  }

  for (const target of SECRET_SCAN_TARGETS) {
    for (const file of listTargetFiles(root, join(root, target))) {
      if (SECRET_SCAN_EXCLUDED.has(file)) {
        continue;
      }
      const content = read(file);
      for (const { label, pattern } of SECRET_PATTERNS) {
        if (pattern.test(content)) {
          record(
            "no-hardcoded-secrets",
            file,
            `Possible hardcoded secret (${label}); read it from the environment.`,
          );
        }
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = runSecurityChecks(process.cwd());

  if (result.ok) {
    console.log("PASS: 8 security checks clean");
  } else {
    console.error(
      `FAIL: ${result.violations.length} security violation(s) found`,
    );
    for (const violation of result.violations) {
      console.error(
        `- [${violation.rule}] ${violation.file}: ${violation.message}`,
      );
    }
    process.exit(1);
  }
}
