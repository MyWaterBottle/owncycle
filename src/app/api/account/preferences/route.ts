import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireApiSession } from "@/lib/session";
import { updateAccountPreferencesSchema } from "@/features/users/preferences-schemas";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function PATCH(request: Request): Promise<NextResponse> {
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

  const parsed = updateAccountPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid account preferences" }, 400);
  }

  try {
    // Only the session's own row is touched: no id is accepted from the client.
    const user = await db.user.update({
      where: { id: authResult.session.user.id },
      data: { trackingEnabled: parsed.data.trackingEnabled },
      select: { trackingEnabled: true },
    });
    return jsonResponse({ trackingEnabled: user.trackingEnabled }, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
