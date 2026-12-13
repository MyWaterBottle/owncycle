import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const STICKY_COMMENT_MARKER = "<!-- owncycle-ai-security-review -->";
export const DEFAULT_BASE_URL = "https://opencode.ai/inference/go/openai/v1";
export const DEFAULT_MODEL = "deepseek-v4.1-flash";
export const DEFAULT_REASONING_EFFORT = "high";
export const DEFAULT_TIMEOUT_MS = 300000;

/** Clamp an override so a typo cannot make the gate wait for hours. */
export function resolveTimeoutMs(raw) {
  const parsed = Number.parseInt(String(raw ?? "").trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.min(Math.max(parsed, 10000), 600000);
}
export const REVIEW_USER_AGENT =
  "owncycle-ai-security-review/1.0 (+https://github.com/MyWaterBottle/cycle-tracker-app)";

const DEFAULT_MAX_DIFF_CHARS = 60000;
const SEVERITIES = new Set(["HIGH", "MEDIUM", "LOW"]);
const PLACEHOLDER_PREFIX =
  /^(?:PLACEHOLDER|REPLACE_ME|CHANGE_ME|TODO|DUMMY|YOUR_)/i;

const SYSTEM_INSTRUCTIONS = [
  "You are a strict application security reviewer for OwnCycle, a privacy-first period tracker.",
  "Review ONLY the supplied unified diff and report concrete security defects.",
  "- Focus on authorization, input validation, cached sensitive responses, secret handling,",
  "  private-note leakage, concurrency races, and audit-log integrity.",
  "- Ignore style, naming, formatting, comments and documentation.",
  "- Never invent files, lines, or behaviour that the diff does not show.",
  "- Never give medical, fertility or contraception advice.",
  "- Answer with JSON only, using exactly this shape:",
  '{"summary": string, "findings": [{"severity": "HIGH" | "MEDIUM" | "LOW", "file": string,',
  '"line": number | null, "title": string, "abuse": string, "fix": string, "test": string}]}',
  "- HIGH = exploitable data leak, missing authorization, or secret exposure.",
  "- MEDIUM = defence-in-depth gap. LOW = hardening note.",
  '- Return {"summary": "...", "findings": []} when the diff is safe.',
].join("\n");

/**
 * @param {string | undefined} value
 * @returns {boolean}
 */
export function isPlaceholderApiKey(value) {
  if (typeof value !== "string") {
    return true;
  }
  const trimmed = value.trim();
  if (trimmed.length < 8) {
    return true;
  }
  return PLACEHOLDER_PREFIX.test(trimmed);
}

/**
 * @param {string} rawDiff
 * @returns {string[]}
 */
function splitDiffSections(rawDiff) {
  if (typeof rawDiff !== "string" || rawDiff.trim() === "") {
    return [];
  }
  return rawDiff
    .split(/^(?=diff --git )/m)
    .filter((section) => section.startsWith("diff --git "));
}

/**
 * @param {string} section
 * @returns {string[]}
 */
function sectionFilePaths(section) {
  const lineBreak = section.indexOf("\n");
  const header = lineBreak === -1 ? section : section.slice(0, lineBreak);
  const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(header);
  return match === null ? [] : [match[1], match[2]];
}

/**
 * Security-critical code paths come first so a large doc or fixture change
 * cannot push API/auth/schema diffs past the truncation budget.
 *
 * @param {string} filePath
 * @returns {number}
 */
function sectionPriority(filePath) {
  if (
    /^(?:src\/app\/api\/|src\/lib\/|src\/features\/|prisma\/|\.github\/|scripts\/)/.test(
      filePath,
    )
  ) {
    return 0;
  }
  if (filePath.startsWith("src/")) {
    return 1;
  }
  return 2;
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isExcludedPath(filePath) {
  const lower = filePath.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);

  if (base === ".env" || (base.startsWith(".env.") && base !== ".env.example")) {
    return true;
  }
  if (/(^|\/)private\//.test(lower)) {
    return true;
  }
  if (base === "package-lock.json") {
    return true;
  }
  if (/\.(?:png|ico|svg)$/.test(lower) || /\.woff2?$/.test(lower)) {
    return true;
  }
  return false;
}

/**
 * @param {string} rawDiff
 * @param {number} [maxChars]
 * @returns {{ diff: string, excludedFiles: string[], truncated: boolean }}
 */
export function filterReviewDiff(rawDiff, maxChars = DEFAULT_MAX_DIFF_CHARS) {
  const excludedFiles = [];
  /** @type {Array<{ priority: number, section: string }>} */
  const keptSections = [];

  for (const section of splitDiffSections(rawDiff)) {
    const paths = sectionFilePaths(section);
    const excluded = paths.find((filePath) => isExcludedPath(filePath));
    if (excluded !== undefined) {
      if (!excludedFiles.includes(excluded)) {
        excludedFiles.push(excluded);
      }
      continue;
    }
    const targetPath = paths[1] ?? paths[0] ?? "";
    keptSections.push({ priority: sectionPriority(targetPath), section });
  }

  keptSections.sort((left, right) => left.priority - right.priority);

  const limit =
    Number.isFinite(maxChars) && maxChars > 0 ? maxChars : DEFAULT_MAX_DIFF_CHARS;
  const combined = keptSections.map((item) => item.section).join("");
  const truncated = combined.length > limit;

  return {
    diff: truncated ? combined.slice(0, limit) : combined,
    excludedFiles,
    truncated,
  };
}

/**
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
function readText(value, fallback) {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : fallback;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function readLine(value) {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

/**
 * @param {string} rawContent
 * @returns {{ summary: string, findings: Array<{ severity: "HIGH" | "MEDIUM" | "LOW", file: string, line: number | null, title: string, abuse: string, fix: string, test: string }> }}
 */
export function parseReviewResponse(rawContent) {
  const text = typeof rawContent === "string" ? rawContent : "";
  const unfenced = text.replace(/```(?:json)?/gi, "").trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");

  if (start === -1 || end <= start) {
    throw new Error("AI review response did not contain a JSON object");
  }

  let parsed;
  try {
    parsed = JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new Error("AI review response was not valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("AI review response was not a JSON object");
  }
  if (!Array.isArray(parsed.findings)) {
    throw new Error("AI review response was missing a findings array");
  }

  const findings = parsed.findings.map((finding, index) => {
    if (typeof finding !== "object" || finding === null) {
      throw new Error(`AI review finding ${index + 1} was not an object`);
    }
    const severity =
      typeof finding.severity === "string"
        ? finding.severity.trim().toUpperCase()
        : "";
    if (!SEVERITIES.has(severity)) {
      throw new Error(
        `AI review finding ${index + 1} had an invalid severity`,
      );
    }
    return {
      severity,
      file: readText(finding.file, "unknown"),
      line: readLine(finding.line),
      title: readText(finding.title, "(untitled finding)"),
      abuse: readText(finding.abuse, ""),
      fix: readText(finding.fix, ""),
      test: readText(finding.test, ""),
    };
  });

  return { summary: readText(parsed.summary, ""), findings };
}

/**
 * @param {{ summary?: string, findings?: Array<{ severity: string, file: string, line: number | null, title: string, abuse: string, fix: string, test: string }> }} review
 * @param {{ model?: string, truncated?: boolean }} [meta]
 * @returns {string}
 */
/**
 * Model output is untrusted: redact secrets (so a leaked credential caught in a
 * diff is never echoed publicly into a PR comment) and defang markdown images,
 * links, and @-mentions against prompt-injected phishing or pixel beacons.
 *
 * @param {string} text
 * @param {number} [maxLen]
 * @returns {string}
 */
export function sanitizeReviewText(text, maxLen = 600) {
  const clean = text
    .replace(/postgres(?:ql)?:\/\/[^\s'"`)]+/gi, "[REDACTED_URL]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\/invite\/[A-Za-z0-9_-]{8,}/g, "/invite/[REDACTED]")
    .replace(/\b(?:re_|sk-|ghp_)[A-Za-z0-9]{16,}\b/g, "[REDACTED_SECRET]")
    .replace(/\bAIza[A-Za-z0-9_-]{25,}\b/g, "[REDACTED_SECRET]")
    .replace(
      /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g,
      "[REDACTED_EMAIL]",
    )
    .replace(/\b[0-9a-fA-F]{32,}\b/g, "[REDACTED_SECRET]")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[image removed]")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, "$1")
    .replace(/(^|[\s(])@([A-Za-z0-9_-]+)/g, "$1`@$2`");
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export function formatReviewMarkdown(review, meta = {}) {
  const model = meta.model ?? DEFAULT_MODEL;
  const findings = Array.isArray(review?.findings) ? review.findings : [];
  const highCount = findings.filter(
    (finding) => finding.severity === "HIGH",
  ).length;
  const blocked = highCount > 0;

  const lines = [
    STICKY_COMMENT_MARKER,
    "## AI security review",
    "",
    `**Verdict: ${blocked ? "❌ BLOCKED" : "✅ PASSED"}**`,
    "",
    `Model: \`${model}\` · Findings: ${findings.length} · HIGH: ${highCount}`,
  ];

  if (meta.truncated) {
    lines.push(
      "",
      "> The diff was truncated before review, so findings may be incomplete.",
    );
  }

  lines.push(
    "",
    "### Summary",
    "",
    sanitizeReviewText(readText(review?.summary, "No summary was returned.")),
    "",
    "### Findings",
    "",
  );

  if (findings.length === 0) {
    lines.push("_No security findings._");
  } else {
    findings.forEach((finding, index) => {
      const safeFile = sanitizeReviewText(finding.file, 200).replaceAll("`", "");
      const location =
        finding.line === null
          ? `\`${safeFile}\``
          : `\`${safeFile}:${finding.line}\``;
      lines.push(
        `#### ${index + 1}. ${finding.severity} — ${sanitizeReviewText(finding.title, 200)}`,
        "",
        `- Location: ${location}`,
        `- Abuse: ${sanitizeReviewText(finding.abuse || "Not stated.")}`,
        `- Fix: ${sanitizeReviewText(finding.fix || "Not stated.")}`,
        `- Test: ${sanitizeReviewText(finding.test || "Not stated.")}`,
        "",
      );
    });
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * @param {unknown} error
 * @param {string} apiKey
 * @returns {string}
 */
function sanitizeError(error, apiKey) {
  const raw = error instanceof Error ? error.message : String(error);
  // The key must never reach logs, step summaries, or PR comments. Guard empty
  // apiKey because "".split("") would interleave [REDACTED] between every char.
  const withoutKey =
    apiKey.length > 0 ? raw.split(apiKey).join("[REDACTED]") : raw;
  return withoutKey.length > 300 ? `${withoutKey.slice(0, 300)}…` : withoutKey;
}

/**
 * @param {string} securityDocs
 * @param {{ diff: string, truncated: boolean }} filtered
 * @param {string} model
 * @returns {Array<{ role: string, content: string }>}
 */
function buildMessages(securityDocs, filtered, model) {
  const projectContext = securityDocs.trim() === ""
    ? "No project security document was supplied."
    : securityDocs.trim();

  const parts = [
    `Review this unified diff against the project security invariants (model: ${model}).`,
    "Only flag issues that the diff introduces or fails to fix.",
  ];
  if (filtered.truncated) {
    parts.push("Note: the diff was truncated, so state anything the cut may hide.");
  }
  parts.push("", "```diff", filtered.diff, "```");
  const userContent = parts.join("\n");

  return [
    {
      role: "system",
      content: `${SYSTEM_INSTRUCTIONS}\n\nProject security invariants:\n\n${projectContext}`,
    },
    { role: "user", content: userContent },
  ];
}

/**
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   env?: Record<string, string | undefined>,
 *   diffText?: string,
 *   securityDocs?: string,
 *   maxDiffChars?: number,
 * }} [options]
 * @returns {Promise<{ status: "skipped" | "completed" | "failed", exitCode: number, reason?: string, markdown?: string, review?: unknown, error?: string, excludedFiles?: string[] }>}
 */
/**
 * Stable per-PR id so OpenCode Go can route and cache across re-runs of the same
 * review. An explicit AI_REVIEW_SESSION always wins.
 */
export function resolveSessionId(env = process.env) {
  const explicit = (env.AI_REVIEW_SESSION ?? "").trim();
  if (explicit) return explicit;

  const repo = (env.GITHUB_REPOSITORY ?? "").trim();
  const ref = (env.GITHUB_REF ?? "").trim();
  if (repo && ref) return `${repo}@${ref}`;

  return `owncycle-ai-review-${crypto.randomUUID()}`;
}

export async function runAiSecurityReview(options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const diffText = typeof options.diffText === "string" ? options.diffText : "";
  const securityDocs =
    typeof options.securityDocs === "string" ? options.securityDocs : "";
  const apiKey =
    typeof env.OPENCODE_API_KEY === "string" ? env.OPENCODE_API_KEY.trim() : "";

  if (isPlaceholderApiKey(apiKey)) {
    return {
      status: "skipped",
      exitCode: 0,
      reason: "missing-or-placeholder-api-key",
    };
  }

  const filtered = filterReviewDiff(diffText, options.maxDiffChars);
  if (filtered.diff.trim() === "") {
    return {
      status: "skipped",
      exitCode: 0,
      reason: "empty-diff",
      excludedFiles: filtered.excludedFiles,
    };
  }

  const rawBaseUrl =
    (env.AI_REVIEW_BASE_URL ?? "").trim() ||
    (env.OPENCODE_BASE_URL ?? "").trim() ||
    DEFAULT_BASE_URL;
  const baseUrl = rawBaseUrl.replace(/\/+$/, "");
  const model =
    (env.AI_REVIEW_MODEL ?? "").trim() ||
    (env.OPENCODE_MODEL ?? "").trim() ||
    DEFAULT_MODEL;
  const reasoningEffort =
    (env.AI_REVIEW_REASONING_EFFORT ?? "").trim() || DEFAULT_REASONING_EFFORT;
  // High effort on a large prompt can legitimately take minutes; the old 120s
  // cap killed good requests mid-answer and looked like a failed review.
  const requestTimeoutMs = resolveTimeoutMs(env.AI_REVIEW_TIMEOUT_MS);

  const requestReview = async (withEffort) =>
    fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "User-Agent": REVIEW_USER_AGENT,
        // OpenCode Go routes and caches per conversation; without this header it
        // answers 400 missing_session_id. The PR ref keeps it stable across runs.
        "x-opencode-session": resolveSessionId(env),
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        ...(withEffort ? { reasoning_effort: reasoningEffort } : {}),
        messages: buildMessages(securityDocs, filtered, model),
      }),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });

  try {
    let response = await requestReview(true);
    if (response.status === 400) {
      // A gateway that does not know reasoning_effort answers 400; the review
      // still has to run, so drop that one field and try once more.
      const withoutEffort = await requestReview(false);
      if (withoutEffort.ok || withoutEffort.status !== 400) {
        response = withoutEffort;
      }
    }

    if (!response.ok) {
      throw new Error(`OpenCode API responded with status ${response.status}`);
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim() === "") {
      throw new Error("OpenCode API returned an empty review");
    }

    const review = parseReviewResponse(content);
    const hasHigh = review.findings.some(
      (finding) => finding.severity === "HIGH",
    );

    return {
      status: "completed",
      // 2 = blocking findings, so CI can tell a real finding from a crashed
      // reviewer (1); both used to be 1 and the gate message lied about which.
      exitCode: hasHigh ? 2 : 0,
      markdown: formatReviewMarkdown(review, {
        model,
        truncated: filtered.truncated,
      }),
      review,
    };
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      status: "failed",
      exitCode: 1,
      error: timedOut
        ? `The review request timed out after ${Math.round(requestTimeoutMs / 1000)}s. Raise AI_REVIEW_TIMEOUT_MS, or lower AI_REVIEW_REASONING_EFFORT.`
        : sanitizeError(error, apiKey),
    };
  }
}

/**
 * @param {string} markdown
 */
function writeOutputs(markdown) {
  const outputPath = (process.env.AI_REVIEW_OUTPUT_MD || "").trim();
  if (outputPath !== "") {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, markdown, "utf8");
  }

  const summaryPath = (process.env.GITHUB_STEP_SUMMARY || "").trim();
  if (summaryPath !== "") {
    appendFileSync(summaryPath, `${markdown}\n`, "utf8");
  }
}

/**
 * @param {string} markdown
 * @param {string} heading
 * @returns {string}
 */
function extractSection(markdown, heading) {
  const match = new RegExp(`^## ${heading}\\s*$`, "m").exec(markdown);
  if (match === null) {
    return "";
  }
  const rest = markdown.slice(match.index + match[0].length);
  const nextHeading = /^## /m.exec(rest);
  return (nextHeading === null ? rest : rest.slice(0, nextHeading.index)).trim();
}

/**
 * @param {string} repoRoot
 * @returns {string}
 */
function loadSecurityDocs(repoRoot) {
  const readIfPresent = (relativePath) => {
    try {
      return readFileSync(join(repoRoot, relativePath), "utf8");
    } catch {
      return "";
    }
  };

  const securityDoc = readIfPresent("docs/security.md");
  const hardRules = extractSection(readIfPresent("AGENTS.md"), "Hard rules");
  return [securityDoc, hardRules].filter((part) => part !== "").join("\n\n");
}

/**
 * @param {string} baseRef
 * @returns {string}
 */
function readGitDiff(baseRef) {
  const result = spawnSync("git", ["diff", "--unified=3", `${baseRef}...HEAD`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git diff failed for ${baseRef}: ${(result.stderr || "").trim()}`);
  }
  return result.stdout || "";
}

async function main() {
  const repoRoot = process.cwd();
  const baseRef = (process.env.AI_REVIEW_BASE_REF || "origin/main").trim();

  let diffText;
  try {
    diffText = readGitDiff(baseRef);
  } catch (error) {
    console.error(`AI security review could not read the diff: ${sanitizeError(error, "")}`);
    process.exitCode = 1;
    return;
  }

  const result = await runAiSecurityReview({
    env: process.env,
    diffText,
    securityDocs: loadSecurityDocs(repoRoot),
  });

  if (result.status === "completed") {
    writeOutputs(result.markdown ?? "");
    const findings = result.review?.findings ?? [];
    const highCount = findings.filter(
      (finding) => finding.severity === "HIGH",
    ).length;
    console.log(
      `AI security review: ${highCount > 0 ? "BLOCKED" : "PASSED"} (${findings.length} finding(s), ${highCount} HIGH)`,
    );
  } else if (result.status === "skipped") {
    console.log(`AI security review skipped: ${result.reason}`);
  } else {
    console.error(`AI security review failed: ${result.error}`);
  }

  process.exitCode = result.exitCode;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
