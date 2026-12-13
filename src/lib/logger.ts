import { redactString, redactValue } from "@/lib/redact";

export type LogLevel = "info" | "warn" | "error";

export type LogMeta = Record<string, unknown>;

export function formatLogEntry(
  level: LogLevel,
  event: string,
  meta?: LogMeta,
): string {
  const entry: Record<string, unknown> = {};

  if (meta !== undefined) {
    const redactedMeta = redactValue(meta);
    if (
      typeof redactedMeta === "object" &&
      redactedMeta !== null &&
      !Array.isArray(redactedMeta)
    ) {
      Object.assign(entry, redactedMeta as Record<string, unknown>);
    } else {
      entry.meta = redactedMeta;
    }
  }

  // Pin envelope fields last so caller metadata can never spoof level/event/timestamp.
  entry.timestamp = new Date().toISOString();
  entry.level = level;
  entry.event = redactString(event);

  return JSON.stringify(entry);
}

export interface Logger {
  info(event: string, meta?: LogMeta): void;
  warn(event: string, meta?: LogMeta): void;
  error(event: string, meta?: LogMeta): void;
}

export const logger: Logger = {
  info(event, meta) {
    console.info(formatLogEntry("info", event, meta));
  },
  warn(event, meta) {
    console.warn(formatLogEntry("warn", event, meta));
  },
  error(event, meta) {
    console.error(formatLogEntry("error", event, meta));
  },
};
