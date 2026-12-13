import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { createPeriodSchema } from "@/features/cycles/period-schemas";
import {
  createPeriodForUser,
  listPeriodsForUser,
  PeriodOverlapError,
  PeriodValidationError,
} from "@/features/cycles/periods";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const periods = await listPeriodsForUser(authResult.session.user.id);
    return jsonResponse({ periods }, 200);
  } catch {
    // Never log health data or raw database errors.
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  // After auth: a stranger must not be able to drain the owner's bucket.
  const limit = await enforceRateLimit({
    ...RATE_LIMITS.PERIOD_CREATE,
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

  const parsed = createPeriodSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid period payload" }, 400);
  }

  try {
    const period = await createPeriodForUser(
      authResult.session.user.id,
      parsed.data,
    );
    return jsonResponse({ period }, 201);
  } catch (error) {
    if (error instanceof PeriodOverlapError) {
      return jsonResponse(
        { error: "Period overlaps an existing period" },
        409,
      );
    }
    if (error instanceof PeriodValidationError) {
      return jsonResponse({ error: "Invalid period payload" }, 400);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
