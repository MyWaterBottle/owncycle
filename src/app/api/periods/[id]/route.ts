import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import {
  periodIdParamSchema,
  updatePeriodSchema,
} from "@/features/cycles/period-schemas";
import {
  deletePeriodForUser,
  getPeriodForUser,
  PeriodNotFoundError,
  PeriodOverlapError,
  PeriodValidationError,
  setPeriodIncludeLongGapForUser,
  updatePeriodForUser,
  upsertPeriodDayFlowForUser,
} from "@/features/cycles/periods";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  // Next.js 16: route params are async.
  params: Promise<{ id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function serviceErrorResponse(error: unknown): NextResponse {
  if (error instanceof PeriodNotFoundError) {
    return jsonResponse({ error: "Period not found" }, 404);
  }
  if (error instanceof PeriodOverlapError) {
    return jsonResponse({ error: "Period overlaps an existing period" }, 409);
  }
  if (error instanceof PeriodValidationError) {
    return jsonResponse({ error: "Invalid period payload" }, 400);
  }
  return jsonResponse({ error: "Internal server error" }, 500);
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  const { id } = await params;
  const parsedId = periodIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid period id" }, 400);
  }

  try {
    const period = await getPeriodForUser(
      authResult.session.user.id,
      parsedId.data,
    );
    return jsonResponse({ period }, 200);
  } catch (error) {
    return serviceErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  const { id } = await params;
  const parsedId = periodIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid period id" }, 400);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = updatePeriodSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid period payload" }, 400);
  }

  try {
    const userId = authResult.session.user.id;
    const input = parsed.data;

    // A single-day flow tap is answered from a summary projection: the owner
    // never asked for the note, so its plaintext must not be decrypted or sent.
    // The schema guarantees `dayFlow` arrives alone.
    if (input.dayFlow !== undefined) {
      const period = await upsertPeriodDayFlowForUser(
        userId,
        parsedId.data,
        input.dayFlow,
      );
      return jsonResponse({ period }, 200);
    }

    // A flag-only PATCH is answered from a summary projection: the owner never
    // asked for the note, so its plaintext must not be decrypted or sent.
    if (
      input.includeLongGap !== undefined &&
      input.startDate === undefined &&
      input.endDate === undefined &&
      input.days === undefined &&
      input.privateNote === undefined &&
      input.dayFlow === undefined
    ) {
      const period = await setPeriodIncludeLongGapForUser(
        userId,
        parsedId.data,
        input.includeLongGap,
      );
      return jsonResponse({ period }, 200);
    }

    const period = await updatePeriodForUser(userId, parsedId.data, input);
    return jsonResponse({ period }, 200);
  } catch (error) {
    return serviceErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  const { id } = await params;
  const parsedId = periodIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid period id" }, 400);
  }

  try {
    await deletePeriodForUser(authResult.session.user.id, parsedId.data);
    return jsonResponse({ deleted: true }, 200);
  } catch (error) {
    return serviceErrorResponse(error);
  }
}
