import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  deletePushSubscriptionSchema,
  pushSubscriptionInputSchema,
} from "@/features/reminders/reminder-schemas";
import {
  deletePushSubscriptionForUser,
  PushSubscriptionCapError,
  savePushSubscriptionForUser,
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
    ...RATE_LIMITS.REMINDERS_SUBSCRIBE,
    identifier: authResult.session.user.id,
  });
  if (!limit.ok) {
    return limit.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = pushSubscriptionInputSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid push subscription" }, 400);
  }

  try {
    const device = await savePushSubscriptionForUser(
      authResult.session.user.id,
      parsed.data,
    );
    return jsonResponse({ device }, 200);
  } catch (error) {
    if (error instanceof PushSubscriptionCapError) {
      return jsonResponse(
        { error: "Too many notification devices for this account" },
        409,
      );
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = deletePushSubscriptionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid push subscription" }, 400);
  }

  try {
    const deleted = await deletePushSubscriptionForUser(
      authResult.session.user.id,
      parsed.data,
    );
    return jsonResponse({ deleted }, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
