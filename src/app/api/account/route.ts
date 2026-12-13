import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { deleteAccountSchema } from "@/features/users/account-delete-schemas";
import {
  AccountNotFoundError,
  AccountReauthError,
  deleteAccountForUser,
} from "@/features/users/delete-account";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function clearSessionCookies(response: NextResponse): void {
  // Better Auth prefixes the cookie with __Secure- behind HTTPS, so both names
  // have to be expired or the browser keeps a dead session after the delete.
  response.cookies.set("better-auth.session_token", "", {
    maxAge: 0,
    path: "/",
    httpOnly: true,
    sameSite: "lax",
  });
  response.cookies.set("__Secure-better-auth.session_token", "", {
    maxAge: 0,
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: true,
  });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  const limit = await enforceRateLimit({
    ...RATE_LIMITS.ACCOUNT_DELETE,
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

  const parsed = deleteAccountSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid confirmation payload" }, 400);
  }

  try {
    await deleteAccountForUser({
      userId: authResult.session.user.id,
      ...parsed.data,
    });
  } catch (error) {
    if (error instanceof AccountReauthError) {
      return jsonResponse({ error: error.message }, 403);
    }
    if (error instanceof AccountNotFoundError) {
      return jsonResponse({ error: "Account not found" }, 404);
    }
    logger.error("account.delete.failed", { error });
    return jsonResponse({ error: "Internal server error" }, 500);
  }

  // Log the event without any persistent user identifier.
  logger.info("account.deleted");

  const response = jsonResponse({ deleted: true }, 200);
  clearSessionCookies(response);
  return response;
}
