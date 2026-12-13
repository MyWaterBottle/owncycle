export const REDACTED = "[REDACTED]";
export const REDACTED_EMAIL = "[REDACTED_EMAIL]";
export const REDACTED_URL = "[REDACTED_URL]";
export const REDACTED_SECRET = "[REDACTED_SECRET]";

const CIRCULAR = "[CIRCULAR]";
const MAX_DEPTH_MARKER = "[MAX_DEPTH]";
const TRUNCATED_SUFFIX = "...[TRUNCATED]";
const MAX_INPUT_LENGTH = 16384;
const MAX_OUTPUT_LENGTH = 2048;
const DEFAULT_MAX_DEPTH = 8;

const SAFE_KEYS = new Set([
  "statuscode",
  "method",
  "path",
  "route",
  "event",
  "eventkey",
  "level",
  "timestamp",
  "scope",
  "action",
  "errorcode",
  "code",
  "name",
  "durationms",
  "count",
  "retryafterseconds",
  "bucketscope",
]);

const SENSITIVE_KEYS = new Set([
  // secrets, auth and network metadata
  "password",
  "passwd",
  "pass",
  "secret",
  "token",
  "tokenhash",
  "authorization",
  "cookie",
  "setcookie",
  "apikey",
  "xapikey",
  "sessiontoken",
  "refreshtoken",
  "accesstoken",
  "idtoken",
  "wrappeddek",
  "dek",
  "kek",
  "p256dh",
  "auth",
  "endpoint",
  "signature",
  "cronsecret",
  "vapidprivatekey",
  "databaseurl",
  "directurl",
  "ip",
  "ipaddress",
  "xforwardedfor",
  "xrealip",
  "xvercelforwardedfor",
  "body",
  "rawbody",
  "requestbody",
  "payload",
  // PII and health fields
  "email",
  "to",
  "privatenote",
  "privatenoteencrypted",
  "note",
  "notes",
  "flowlevel",
  "flow",
  "dayflow",
  "days",
  "day",
  "date",
  "periodday",
  "sessionid",
  "username",
  "displayname",
  "fullname",
  "startdate",
  "enddate",
  "periods",
  "period",
  "cycle",
  "cycles",
  "includelonggap",
  "estimatedstart",
  "estimatedend",
  "windowstart",
  "windowend",
  "health",
]);

const SENSITIVE_SUFFIXES = [
  "token",
  "secret",
  "password",
  "cookie",
  "email",
  "key",
  "note",
  "body",
];

function normalizeKey(key: string): string {
  return key.toLowerCase().replaceAll(/[_-]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_KEYS.has(normalized)) {
    return false;
  }
  if (SENSITIVE_KEYS.has(normalized)) {
    return true;
  }
  return SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

const DATABASE_URL_PATTERN = /postgres(?:ql)?:\/\/[^\s'"`]+/gi;
const INVITE_PATTERN = /\/invite\/[A-Za-z0-9_-]{8,}/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC_AUTH_PATTERN = /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi;
const QUERY_SECRET_PATTERN =
  /([?&;]|^)(token|code|state|secret|password|key|sig|signature|auth)=([^&\s#]+)/gi;
// Bounded quantifiers keep regex matching linear on adversarial 16KB "eyJ" floods.
const JWT_PATTERN =
  /eyJ[A-Za-z0-9_-]{10,200}\.[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,500}/g;
const LONG_HEX_PATTERN = /\b[0-9a-fA-F]{32,}\b/g;
const EMAIL_PATTERN =
  /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g;

export function redactString(input: string): string {
  // Cap before running regexes so an adversarial string cannot drive backtracking.
  const capped =
    input.length > MAX_INPUT_LENGTH ? input.slice(0, MAX_INPUT_LENGTH) : input;

  let redacted = capped;
  if (redacted.includes("://")) {
    redacted = redacted.replace(DATABASE_URL_PATTERN, REDACTED_URL);
  }
  if (redacted.includes("@")) {
    redacted = redacted.replace(EMAIL_PATTERN, REDACTED_EMAIL);
  }
  if (redacted.includes("/invite/")) {
    redacted = redacted.replace(INVITE_PATTERN, `/invite/${REDACTED}`);
  }
  redacted = redacted
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(BASIC_AUTH_PATTERN, `Basic ${REDACTED}`);
  if (redacted.includes("=")) {
    redacted = redacted.replace(QUERY_SECRET_PATTERN, `$1$2=${REDACTED}`);
  }
  if (redacted.includes("eyJ") && redacted.includes(".")) {
    redacted = redacted.replace(JWT_PATTERN, REDACTED_SECRET);
  }
  redacted = redacted.replace(LONG_HEX_PATTERN, REDACTED_SECRET);

  // Redact first, truncate second: a secret straddling the cut is already gone.
  if (redacted.length > MAX_OUTPUT_LENGTH) {
    return `${redacted.slice(0, MAX_OUTPUT_LENGTH)}${TRUNCATED_SUFFIX}`;
  }
  return redacted;
}

export interface RedactedError {
  name: string;
  message: string;
  code?: string;
}

export function redactError(error: unknown): RedactedError {
  if (typeof error === "string") {
    return { name: "Error", message: redactString(error) };
  }
  if (error === null || error === undefined) {
    return { name: "Error", message: "Unknown error" };
  }
  if (typeof error !== "object") {
    return { name: "Error", message: redactString(String(error)) };
  }

  const candidate = error as { name?: unknown; message?: unknown; code?: unknown };
  const name =
    typeof candidate.name === "string" && candidate.name.length > 0
      ? redactString(candidate.name)
      : "Error";
  const message =
    typeof candidate.message === "string"
      ? redactString(candidate.message)
      : "Unknown error";

  // Stack and cause stay out: both routinely embed tokens, emails and query strings.
  const redacted: RedactedError = { name, message };
  const code = candidate.code;
  if (typeof code === "string" && code.length > 0) {
    redacted.code = redactString(code);
  } else if (typeof code === "number" && Number.isFinite(code)) {
    redacted.code = String(code);
  }
  return redacted;
}

export interface RedactValueOptions {
  maxDepth?: number;
}

export function redactValue(
  value: unknown,
  options: RedactValueOptions = {},
): unknown {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  return redactAtDepth(value, 0, maxDepth, new WeakSet<object>());
}

function redactAtDepth(
  value: unknown,
  depth: number,
  maxDepth: number,
  seen: WeakSet<object>,
): unknown {
  if (depth > maxDepth) {
    return MAX_DEPTH_MARKER;
  }
  if (value === null || value === undefined) {
    return value;
  }

  switch (typeof value) {
    case "string":
      return redactString(value);
    case "number":
    case "boolean":
      return value;
    case "bigint":
      return value.toString();
    case "symbol":
      return value.toString();
    case "function":
      return "[FUNCTION]";
    default:
      break;
  }

  const container = value as object;
  if (seen.has(container)) {
    return CIRCULAR;
  }
  seen.add(container);
  try {
    return redactContainer(container, depth, maxDepth, seen);
  } finally {
    seen.delete(container);
  }
}

function redactContainer(
  container: object,
  depth: number,
  maxDepth: number,
  seen: WeakSet<object>,
): unknown {
  if (container instanceof Date) {
    return Number.isNaN(container.getTime())
      ? "Invalid Date"
      : container.toISOString();
  }
  if (container instanceof Error) {
    return redactError(container);
  }
  if (typeof Headers !== "undefined" && container instanceof Headers) {
    const headers: Record<string, unknown> = {};
    container.forEach((headerValue, headerName) => {
      headers[headerName] = isSensitiveKey(headerName)
        ? REDACTED
        : redactString(headerValue);
    });
    return headers;
  }
  if (container instanceof URL) {
    return redactString(container.toString());
  }
  // Never dump raw binary buffers (e.g. unwrapped DEK/IV bytes) byte-by-byte via Object.entries.
  if (
    Buffer.isBuffer(container) ||
    ArrayBuffer.isView(container) ||
    container instanceof ArrayBuffer
  ) {
    return REDACTED;
  }
  if (Array.isArray(container)) {
    return container.map((item) =>
      redactAtDepth(item, depth + 1, maxDepth, seen),
    );
  }
  if (container instanceof Map) {
    const mapped: Record<string, unknown> = {};
    container.forEach((mapValue, mapKey) => {
      const key = String(mapKey);
      mapped[key] = isSensitiveKey(key)
        ? REDACTED
        : redactAtDepth(mapValue, depth + 1, maxDepth, seen);
    });
    return mapped;
  }
  if (container instanceof Set) {
    return Array.from(container, (item) =>
      redactAtDepth(item, depth + 1, maxDepth, seen),
    );
  }

  const record: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(
    container as Record<string, unknown>,
  )) {
    // Deliberately no recursion under a sensitive key: nested values would slip
    // past the key-level redaction. defineProperty prevents `__proto__` from
    // invoking Object.prototype's setter and silently dropping the key.
    const nextValue = isSensitiveKey(key)
      ? REDACTED
      : redactAtDepth(entryValue, depth + 1, maxDepth, seen);
    Object.defineProperty(record, key, {
      value: nextValue,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return record;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function redactEvent<T extends Record<string, unknown>>(
  event: T,
): Record<string, unknown> {
  const redacted = redactValue(event);
  return isRecord(redacted) ? redacted : {};
}
