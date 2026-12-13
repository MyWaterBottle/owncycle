import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { emptyReminderBodySchema } from "@/features/reminders/reminder-schemas";
import {
  NoPushSubscriptionsError,
  PushNotConfiguredError,
  sendTestNotificationForUser,
} from "@/features/reminders/reminders";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  // After auth: a stranger must not be able to drain the owner's bucket.
  const limit = await enforceRateLimit({
    ...RATE_LIMITS.REMINDERS_TEST,
    identifier: authResult.session.user.id,
  });
  if (!limit.ok) {
    return limit.response;
  }

  const text = await request.text();
  if (text.trim().length > 0) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }
    if (!emptyReminderBodySchema.safeParse(body).success) {
      return jsonResponse({ error: "Invalid test notification request" }, 400);
    }
  }

  try {
    const result = await sendTestNotificationForUser(
      authResult.session.user.id,
    );
    return jsonResponse(result, 200);
  } catch (error) {
    if (error instanceof PushNotConfiguredError) {
      return jsonResponse(
        { error: "Push notifications are not configured" },
        503,
      );
    }
    if (error instanceof NoPushSubscriptionsError) {
      return jsonResponse(
        { error: "No notification devices are enabled" },
        400,
      );
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
