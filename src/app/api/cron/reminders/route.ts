import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isWebPushConfigured } from "@/lib/web-push";
import { pruneExpiredRateLimitBuckets } from "@/lib/rate-limit";
import { runDueRemindersDispatch } from "@/features/reminders/reminders";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

/**
 * SHA-256 first so `timingSafeEqual` always compares 32 fixed-length bytes:
 * no exception on a length mismatch and no length signal in the response time.
 */
function tokensMatch(provided: string, expected: string): boolean {
  const providedHash = createHash("sha256").update(provided).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    // Fail closed: a missing secret must never mean "no auth required".
    return jsonResponse({ error: "Cron is not configured" }, 503);
  }

  const header = request.headers.get("authorization") ?? "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const token = header.slice(prefix.length).trim();
  if (token.length === 0 || !tokensMatch(token, secret)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  // Best-effort housekeeping: a failed prune must never break the dispatch.
  await pruneExpiredRateLimitBuckets().catch(() => {});

  if (!isWebPushConfigured()) {
    return jsonResponse({ error: "Push notifications are not configured" }, 503);
  }

  try {
    const summary = await runDueRemindersDispatch();
    return jsonResponse({ ok: true, ...summary }, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
