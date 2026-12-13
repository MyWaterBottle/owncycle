import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { createInviteSchema } from "@/features/sharing/invite-schemas";
import {
  createInviteForUser,
  getSharingOverviewForUser,
  InviteLimitError,
} from "@/features/sharing/invites";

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
    const sharing = await getSharingOverviewForUser(authResult.session.user.id);
    return jsonResponse({ sharing }, 200);
  } catch {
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
    ...RATE_LIMITS.INVITE_CREATE,
    identifier: authResult.session.user.id,
  });
  if (!limit.ok) {
    return limit.response;
  }

  // An empty body is a valid "no label" create; anything else must be JSON.
  const rawBody = await request.text();
  let body: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }
  }

  const parsed = createInviteSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid invite payload" }, 400);
  }

  try {
    const { invite, token, invitePath } = await createInviteForUser(
      authResult.session.user.id,
      { label: parsed.data.label ?? null },
    );
    return jsonResponse({ invite, token, invitePath }, 201);
  } catch (error) {
    if (error instanceof InviteLimitError) {
      return jsonResponse(
        {
          error:
            "Sharing limit reached. Cancel a pending invite or revoke a viewer first.",
        },
        409,
      );
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
