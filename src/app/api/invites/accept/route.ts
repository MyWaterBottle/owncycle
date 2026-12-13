import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import {
  enforceRateLimit,
  RATE_LIMITS,
  resolveClientIp,
} from "@/lib/rate-limit";
import { acceptInviteSchema } from "@/features/sharing/invite-schemas";
import {
  acceptInviteAsPartner,
  InviteAlreadyLinkedError,
  InviteLimitError,
  InviteSelfAcceptError,
  InviteUnavailableError,
} from "@/features/sharing/invites";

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

  // Separate user and IP buckets (never one combined key): stops one account
  // rotating across many IPs AND stops one IP spraying across many accounts.
  const userLimit = await enforceRateLimit({
    ...RATE_LIMITS.INVITE_ACCEPT,
    identifier: authResult.session.user.id,
  });
  if (!userLimit.ok) {
    return userLimit.response;
  }

  const ipLimit = await enforceRateLimit({
    ...RATE_LIMITS.INVITE_ACCEPT_IP,
    identifier: resolveClientIp(request.headers),
  });
  if (!ipLimit.ok) {
    return ipLimit.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = acceptInviteSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid invite token" }, 400);
  }

  try {
    const relationship = await acceptInviteAsPartner(
      authResult.session.user.id,
      parsed.data.token,
    );
    return jsonResponse({ relationship }, 201);
  } catch (error) {
    if (error instanceof InviteSelfAcceptError) {
      return jsonResponse(
        { error: "You cannot accept your own invite link." },
        400,
      );
    }
    if (error instanceof InviteUnavailableError) {
      return jsonResponse(
        { error: "This invite link is no longer valid." },
        400,
      );
    }
    if (error instanceof InviteAlreadyLinkedError) {
      return jsonResponse(
        { error: "You are already linked with this account owner." },
        409,
      );
    }
    if (error instanceof InviteLimitError) {
      return jsonResponse(
        { error: "This owner has reached their sharing limit." },
        409,
      );
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
