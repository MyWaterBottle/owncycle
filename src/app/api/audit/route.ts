import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { getAuditLogForOwner } from "@/features/sharing/audit";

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
    // Strictly the caller's own chain: the owner id is never taken from input.
    const audit = await getAuditLogForOwner(authResult.session.user.id);
    return jsonResponse({ audit }, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
