import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { inviteIdParamSchema } from "@/features/sharing/invite-schemas";
import {
  cancelInviteForUser,
  InviteNotFoundError,
} from "@/features/sharing/invites";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  // Next.js 16: route params are async.
  params: Promise<{ id: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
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
  const parsedId = inviteIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid invite id" }, 400);
  }

  try {
    await cancelInviteForUser(authResult.session.user.id, parsedId.data);
    return jsonResponse({ cancelled: true }, 200);
  } catch (error) {
    if (error instanceof InviteNotFoundError) {
      return jsonResponse({ error: "Invite not found" }, 404);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
